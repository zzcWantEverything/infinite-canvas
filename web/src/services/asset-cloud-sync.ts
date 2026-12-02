import localforage from "localforage";

import { localForageStorage } from "@/lib/localforage-storage";
import {
    batchUpsertCloudAssets,
    deleteCloudAsset,
    deserializeCloudAsset,
    listCloudAssets,
    serializeAssetForCloud,
    upsertCloudAsset,
    type CloudUserAssetUpsertPayload,
} from "@/services/asset-cloud";
import { currentCloudUserId, isCloudEnabled } from "@/services/canvas-cloud";
import {
    applySilentAssetUpdateForUser,
    ASSET_LEGACY_CLAIMED_KEY,
    flushAssetLocalPersistence,
    hydrateAssetList,
    hydrateAssetMedia,
    hydrateAssetStoreForUser,
    loadPersistedAssetStateForUser,
    readLegacyAssets,
    registerAssetSyncHooks,
    resetAssetStoreForLogout,
    useAssetStore,
    type Asset,
} from "@/stores/use-asset-store";

/**
 * 「我的资产」云端同步与跨标签页实时同步：
 * - 按 userId 严格隔离（切换/退出账号立即切换存储槽位与清理同步队列）；
 * - 任何增删改查实时通过 BroadcastChannel 广播同域其他标签页，打开资产库/选择弹窗即刻可见；
 * - 云端逐条 upsert / soft-delete，避免单文档全量覆盖引发跨设备并发丢失。
 */

const ASSET_SYNC_CHANNEL = "infinite-canvas:asset_sync";
const RECENT_LOCAL_GRACE_MS = 15_000;
const PULL_MIN_INTERVAL_MS = 2_000;
const FOCUS_PULL_MIN_INTERVAL_MS = 10_000;
const BATCH_CHUNK_SIZE = 50;

type BroadcastEvent =
    | { type: "upsert"; tabId: string; userId: number; asset: Asset }
    | { type: "delete"; tabId: string; userId: number; id: string }
    | { type: "replace"; tabId: string; userId: number };

const assetMetaStore = localforage.createInstance({ name: "infinite-canvas", storeName: "cloud_asset_meta" });
const tabId = `${Date.now().toString(36)}-${Math.random().toString(36).slice(2, 10)}`;

let switchEpoch = 0;
let broadcastChannel: BroadcastChannel | null = null;
let listenersInitialized = false;
let lastFocusPullAt = 0;

const syncedIdsCache = new Map<number, Set<string>>();
const pullInFlightByUser = new Map<number, Promise<void>>();
const lastPullAtByUser = new Map<number, number>();
const pushInFlight = new Set<string>();
const pushQueued = new Map<string, Asset>();
const pendingPushIds = new Set<string>();
const pendingDeleteIds = new Set<string>();
const recentLocalUpserts = new Map<string, number>();
const lastPushedPayload = new Map<string, string>();

function syncedMetaKey(userId: number) {
    return `u:${userId}:synced_ids`;
}

function opKey(userId: number, assetId: string) {
    return `${userId}:${assetId}`;
}

async function getSyncedIds(userId: number): Promise<Set<string>> {
    const cached = syncedIdsCache.get(userId);
    if (cached) return cached;
    const raw = await assetMetaStore.getItem<string[]>(syncedMetaKey(userId)).catch(() => null);
    const set = new Set(Array.isArray(raw) ? raw : []);
    syncedIdsCache.set(userId, set);
    return set;
}

async function addSyncedIds(userId: number, ids: string[]): Promise<void> {
    if (!ids.length) return;
    const set = await getSyncedIds(userId);
    let changed = false;
    for (const id of ids) {
        if (!set.has(id)) {
            set.add(id);
            changed = true;
        }
    }
    if (changed) {
        await assetMetaStore.setItem(syncedMetaKey(userId), [...set]).catch(() => undefined);
    }
}

async function removeSyncedId(userId: number, id: string): Promise<void> {
    const set = await getSyncedIds(userId);
    if (!set.delete(id)) return;
    await assetMetaStore.setItem(syncedMetaKey(userId), [...set]).catch(() => undefined);
}

function sanitizeAssetForBroadcast(asset: Asset): Asset {
    const coverUrl = asset.coverUrl?.startsWith("blob:") ? "" : asset.coverUrl || "";
    if (asset.kind === "image") {
        const dataUrl = asset.data.dataUrl?.startsWith("blob:") ? "" : asset.data.dataUrl || "";
        return { ...asset, coverUrl, data: { ...asset.data, dataUrl } };
    }
    if (asset.kind === "video") {
        const url = asset.data.url?.startsWith("blob:") ? "" : asset.data.url || "";
        return { ...asset, coverUrl, data: { ...asset.data, url } };
    }
    return { ...asset, coverUrl };
}

function postBroadcast(event: BroadcastEvent) {
    ensureCrossTabSync();
    try {
        broadcastChannel?.postMessage(event);
    } catch {
        // Ignore broadcast failure in restricted environments.
    }
}

function handleBroadcastMessage(rawEvent: MessageEvent<BroadcastEvent>) {
    const msg = rawEvent.data;
    if (!msg || msg.tabId === tabId) return;
    const uid = useAssetStore.getState().activeUserId;
    if (!uid || msg.userId !== uid || currentCloudUserId() !== uid) return;

    if (msg.type === "upsert" && msg.asset?.id) {
        recentLocalUpserts.set(opKey(uid, msg.asset.id), Date.now());
        void (async () => {
            const existing = useAssetStore.getState().assets.find((item) => item.id === msg.asset.id);
            const hydrated = await hydrateAssetMedia(sanitizeAssetForBroadcast(msg.asset), existing);
            applySilentAssetUpdateForUser(uid, (assets) => {
                const exists = assets.some((item) => item.id === hydrated.id);
                return exists
                    ? assets.map((item) => (item.id === hydrated.id ? hydrated : item))
                    : [hydrated, ...assets];
            });
        })();
        return;
    }

    if (msg.type === "delete" && msg.id) {
        recentLocalUpserts.delete(opKey(uid, msg.id));
        applySilentAssetUpdateForUser(uid, (assets) => assets.filter((item) => item.id !== msg.id));
        return;
    }

    if (msg.type === "replace") {
        void pullCloudAssetsToLocal(uid, { force: true });
    }
}

function ensureCrossTabSync() {
    if (typeof window === "undefined") return;
    if (!broadcastChannel && "BroadcastChannel" in window) {
        broadcastChannel = new BroadcastChannel(ASSET_SYNC_CHANNEL);
        broadcastChannel.addEventListener("message", handleBroadcastMessage);
    }
    if (!listenersInitialized) {
        listenersInitialized = true;
        const triggerFocusPull = () => {
            if (typeof document !== "undefined" && document.visibilityState === "hidden") return;
            const now = Date.now();
            if (now - lastFocusPullAt < FOCUS_PULL_MIN_INTERVAL_MS) return;
            lastFocusPullAt = now;
            void pullCloudAssetsToLocal();
        };
        window.addEventListener("focus", triggerFocusPull);
        document.addEventListener("visibilitychange", () => {
            if (document.visibilityState === "visible") triggerFocusPull();
        });
    }
}

function resetAssetSyncRuntime() {
    lastPullAtByUser.clear();
    pushQueued.clear();
    pendingPushIds.clear();
    pendingDeleteIds.clear();
    recentLocalUpserts.clear();
    lastPushedPayload.clear();
}

function applyResolvedKeysToStore(uid: number, id: string, resolvedStorageKey: string, resolvedCoverStorageKey: string) {
    if (!resolvedStorageKey && !resolvedCoverStorageKey) return;
    applySilentAssetUpdateForUser(uid, (assets) => {
        let changed = false;
        const next = assets.map((item) => {
            if (item.id !== id) return item;
            let nextItem = item;
            if (resolvedCoverStorageKey && resolvedCoverStorageKey !== item.coverStorageKey) {
                nextItem = { ...nextItem, coverStorageKey: resolvedCoverStorageKey };
                changed = true;
            }
            if ((nextItem.kind === "image" || nextItem.kind === "video") && resolvedStorageKey && resolvedStorageKey !== nextItem.data.storageKey) {
                nextItem = {
                    ...nextItem,
                    data: { ...nextItem.data, storageKey: resolvedStorageKey },
                } as Asset;
                changed = true;
            }
            return nextItem;
        });
        return changed ? next : assets;
    });
}

/**
 * 推送单条资产到云端（同 id 串行排队，防止连续编辑互相覆盖）。
 */
export async function pushAssetToCloud(asset: Asset, expectedUid = currentCloudUserId()): Promise<void> {
    if (!isCloudEnabled() || !expectedUid) return;
    if (useAssetStore.getState().activeUserId !== expectedUid || currentCloudUserId() !== expectedUid) return;

    const key = opKey(expectedUid, asset.id);
    pendingPushIds.add(key);
    if (pushInFlight.has(key)) {
        pushQueued.set(key, asset);
        return;
    }
    pushInFlight.add(key);
    try {
        const serialized = await serializeAssetForCloud(asset, expectedUid);
        if (!serialized) return;
        const stillValid = () =>
            currentCloudUserId() === expectedUid && useAssetStore.getState().activeUserId === expectedUid;
        if (!stillValid()) return;

        const signature = `${serialized.payload.title}\0${serialized.payload.storage_key}\0${serialized.payload.cover_storage_key}\0${serialized.payload.doc}`;
        if (lastPushedPayload.get(key) === signature) {
            await addSyncedIds(expectedUid, [asset.id]);
            return;
        }

        await upsertCloudAsset(serialized.payload);
        if (!stillValid()) return;
        lastPushedPayload.set(key, signature);
        await addSyncedIds(expectedUid, [asset.id]);
        applyResolvedKeysToStore(expectedUid, asset.id, serialized.resolvedStorageKey, serialized.resolvedCoverStorageKey);
    } catch {
        // Preserve local asset & retry on next pull/sync pass.
    } finally {
        pushInFlight.delete(key);
        const queued = pushQueued.get(key);
        pushQueued.delete(key);
        if (queued && currentCloudUserId() === expectedUid && useAssetStore.getState().activeUserId === expectedUid) {
            const latest = useAssetStore.getState().assets.find((item) => item.id === queued.id) || queued;
            void pushAssetToCloud(latest, expectedUid);
        } else {
            pendingPushIds.delete(key);
        }
    }
}

/** 批量上传多条资产到云端（用于历史数据迁移或导入资产包）。 */
export async function pushAssetsBatchToCloud(assets: Asset[], expectedUid = currentCloudUserId()): Promise<void> {
    if (!isCloudEnabled() || !expectedUid || !assets.length) return;
    if (currentCloudUserId() !== expectedUid) return;

    const payloads: CloudUserAssetUpsertPayload[] = [];
    const metaById = new Map<string, { storageKey: string; coverStorageKey: string; signature: string }>();

    for (const asset of assets) {
        if (currentCloudUserId() !== expectedUid) return;
        const serialized = await serializeAssetForCloud(asset, expectedUid).catch(() => null);
        if (!serialized) continue;
        const signature = `${serialized.payload.title}\0${serialized.payload.storage_key}\0${serialized.payload.cover_storage_key}\0${serialized.payload.doc}`;
        payloads.push(serialized.payload);
        metaById.set(asset.id, {
            storageKey: serialized.resolvedStorageKey,
            coverStorageKey: serialized.resolvedCoverStorageKey,
            signature,
        });
    }

    for (let i = 0; i < payloads.length; i += BATCH_CHUNK_SIZE) {
        if (currentCloudUserId() !== expectedUid) return;
        const chunk = payloads.slice(i, i + BATCH_CHUNK_SIZE);
        try {
            await batchUpsertCloudAssets(chunk);
            const uploadedIds: string[] = [];
            for (const entry of chunk) {
                uploadedIds.push(entry.id);
                const meta = metaById.get(entry.id);
                if (meta) {
                    lastPushedPayload.set(opKey(expectedUid, entry.id), meta.signature);
                    applyResolvedKeysToStore(expectedUid, entry.id, meta.storageKey, meta.coverStorageKey);
                }
            }
            await addSyncedIds(expectedUid, uploadedIds);
        } catch {
            // Keep unsynced for later individual retry.
        }
    }
}

export async function deleteAssetFromCloud(id: string, expectedUid = currentCloudUserId()): Promise<void> {
    if (!isCloudEnabled() || !expectedUid) return;
    const key = opKey(expectedUid, id);
    pushQueued.delete(key);
    pendingPushIds.delete(key);
    pendingDeleteIds.add(key);
    lastPushedPayload.delete(key);
    try {
        await deleteCloudAsset(id);
        await removeSyncedId(expectedUid, id);
    } catch {
        // Ignore if missing remotely; keep tombstoned for next sync.
    } finally {
        pendingDeleteIds.delete(key);
    }
}

function assetTimestampMs(asset: Pick<Asset, "updatedAt" | "createdAt">): number {
    const updated = Date.parse(asset.updatedAt || "");
    if (Number.isFinite(updated) && updated > 0) return updated;
    const created = Date.parse(asset.createdAt || "");
    return Number.isFinite(created) && created > 0 ? created : 0;
}

/**
 * 账号会话切换入口（登录 / 切号 / 退出登录 / 页面初始化）。
 */
export async function switchAssetSessionUser(userId: number | null): Promise<void> {
    ensureCrossTabSync();
    const epoch = ++switchEpoch;
    await flushAssetLocalPersistence();
    resetAssetSyncRuntime();

    if (!userId) {
        await resetAssetStoreForLogout();
        return;
    }

    useAssetStore.setState({
        activeUserId: userId,
        hydrated: false,
        assets: [],
    });

    const saved = await loadPersistedAssetStateForUser(userId);
    if (epoch !== switchEpoch || currentCloudUserId() !== userId) return;

    if (saved.exists) {
        await hydrateAssetStoreForUser(userId, saved.assets);
        if (epoch !== switchEpoch || currentCloudUserId() !== userId) return;
        void pullCloudAssetsToLocal(userId, { force: true });
        return;
    }

    await pullCloudAssetsToLocal(userId, { migrateLegacy: true, expectedEpoch: epoch, force: true });
    if (epoch === switchEpoch && currentCloudUserId() === userId && !useAssetStore.getState().hydrated) {
        useAssetStore.setState({
            activeUserId: userId,
            hydrated: true,
            assets: [],
        });
    }
}

/**
 * 从云端拉取最新资产列表并安全合并本地缓存/在途修改；
 * 首次迁移时仅将未认领的旧版共享缓存认领一次并补传至云端，严格防止跨号串号。
 */
export async function pullCloudAssetsToLocal(
    expectedUid?: number,
    options?: { force?: boolean; migrateLegacy?: boolean; expectedEpoch?: number },
): Promise<void> {
    ensureCrossTabSync();
    if (!isCloudEnabled()) return;
    const uid = expectedUid ?? currentCloudUserId();
    if (!uid) return;

    if (!options?.force && !options?.migrateLegacy) {
        const lastPull = lastPullAtByUser.get(uid) || 0;
        if (Date.now() - lastPull < PULL_MIN_INTERVAL_MS) return;
    }

    if (options?.migrateLegacy) {
        return runPullCloudAssetsToLocal(uid, options);
    }

    const existing = pullInFlightByUser.get(uid);
    if (existing) return existing;
    const task = runPullCloudAssetsToLocal(uid, options).finally(() => {
        if (pullInFlightByUser.get(uid) === task) pullInFlightByUser.delete(uid);
    });
    pullInFlightByUser.set(uid, task);
    return task;
}

async function runPullCloudAssetsToLocal(
    uid: number,
    options?: { force?: boolean; migrateLegacy?: boolean; expectedEpoch?: number },
): Promise<void> {
    const stillValid = () =>
        currentCloudUserId() === uid && (options?.expectedEpoch === undefined || options.expectedEpoch === switchEpoch);

    try {
        lastPullAtByUser.set(uid, Date.now());
        const cloudRows = await listCloudAssets();
        if (!stillValid()) return;

        const syncedIds = await getSyncedIds(uid);
        if (!stillValid()) return;

        const storeState = useAssetStore.getState();
        const localAssets = storeState.activeUserId === uid ? storeState.assets : [];
        const existingById = new Map(localAssets.map((item) => [item.id, item]));
        const localById = new Map(localAssets.map((item) => [item.id, item]));
        const mergedById = new Map<string, Asset>();
        const unsyncedToPush: Asset[] = [];
        const now = Date.now();

        if (options?.migrateLegacy) {
            const legacyAssets = await readLegacyAssets();
            if (!stillValid()) return;
            const claimedBy = await localForageStorage.getItem(ASSET_LEGACY_CLAIMED_KEY);
            const canClaimLegacy = !claimedBy || claimedBy === String(uid);
            if (legacyAssets.length && canClaimLegacy) {
                for (const item of legacyAssets) {
                    if (!item?.id || localById.has(item.id)) continue;
                    localById.set(item.id, item);
                    if (!existingById.has(item.id)) existingById.set(item.id, item);
                }
                if (!claimedBy) {
                    await localForageStorage.setItem(ASSET_LEGACY_CLAIMED_KEY, String(uid));
                }
            }
        }

        const cloudAssetsById = new Map<string, Asset>();
        for (const row of cloudRows) {
            const parsed = deserializeCloudAsset(row);
            if (parsed) cloudAssetsById.set(parsed.id, parsed);
        }

        // 1) Process cloud items (protecting any recently added/edited local items still in-flight).
        for (const [id, remote] of cloudAssetsById) {
            const key = opKey(uid, id);
            if (pendingDeleteIds.has(key)) continue;

            const local = localById.get(id);
            const recentLocalAt = recentLocalUpserts.get(key) || 0;
            const hasFreshLocal =
                pendingPushIds.has(key) ||
                (recentLocalAt > 0 && now - recentLocalAt < RECENT_LOCAL_GRACE_MS);

            if (local && hasFreshLocal && assetTimestampMs(local) >= assetTimestampMs(remote)) {
                mergedById.set(id, local);
                continue;
            }
            mergedById.set(id, remote);
        }

        // 2) Keep purely local unsynced assets & upload them; drop synced items deleted remotely.
        for (const [id, local] of localById) {
            if (cloudAssetsById.has(id) || mergedById.has(id)) continue;
            const key = opKey(uid, id);
            if (pendingDeleteIds.has(key)) continue;

            const recentLocalAt = recentLocalUpserts.get(key) || 0;
            const protectedLocal =
                pendingPushIds.has(key) ||
                (recentLocalAt > 0 && now - recentLocalAt < RECENT_LOCAL_GRACE_MS);

            if (!syncedIds.has(id) || protectedLocal) {
                mergedById.set(id, local);
                unsyncedToPush.push(local);
            }
        }

        const mergedList = [...mergedById.values()].sort((a, b) => assetTimestampMs(b) - assetTimestampMs(a));
        const hydrated = await hydrateAssetList(mergedList, existingById);
        if (!stillValid()) return;

        await hydrateAssetStoreForUser(uid, hydrated);
        await addSyncedIds(uid, [...cloudAssetsById.keys()]);

        if (unsyncedToPush.length && stillValid()) {
            void pushAssetsBatchToCloud(unsyncedToPush, uid);
        }
    } catch {
        // Offline / transient network error: preserve current local cache so user can keep working.
    }
}

// Register store -> cloud/broadcast hooks immediately when module loads.
registerAssetSyncHooks({
    onUpsert: (userId, asset) => {
        recentLocalUpserts.set(opKey(userId, asset.id), Date.now());
        postBroadcast({ type: "upsert", tabId, userId, asset: sanitizeAssetForBroadcast(asset) });
        void pushAssetToCloud(asset, userId);
    },
    onDelete: (userId, id) => {
        recentLocalUpserts.delete(opKey(userId, id));
        postBroadcast({ type: "delete", tabId, userId, id });
        void deleteAssetFromCloud(id, userId);
    },
    onReplace: (userId, assets) => {
        const now = Date.now();
        for (const item of assets) {
            recentLocalUpserts.set(opKey(userId, item.id), now);
        }
        postBroadcast({ type: "replace", tabId, userId });
        void (async () => {
            const currentCloud = await listCloudAssets().catch(() => []);
            const nextIds = new Set(assets.map((item) => item.id));
            await pushAssetsBatchToCloud(assets, userId);
            await Promise.all(
                currentCloud.filter((row) => !nextIds.has(row.id)).map((row) => deleteAssetFromCloud(row.id, userId)),
            );
        })();
    },
});
