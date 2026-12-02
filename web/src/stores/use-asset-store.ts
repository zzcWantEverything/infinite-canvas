import localforage from "localforage";
import { create } from "zustand";
import { nanoid } from "nanoid";

import { localForageStorage } from "@/lib/localforage-storage";
import {
    cachedImageUrlFor,
    cleanupUnusedImages,
    ensureCloudImageCached,
    ensureImagePreview,
    previewUrlFor,
    resolveImageUrl,
    uploadImage,
} from "@/services/image-storage";
import { cleanupUnusedMedia, resolveMediaUrl, resolveVideoPreview } from "@/services/file-storage";

export type AssetKind = "text" | "image" | "video";
export type TextAsset = AssetBase<"text"> & { data: { content: string } };
export type ImageAsset = AssetBase<"image"> & {
    data: { dataUrl: string; storageKey?: string; width: number; height: number; bytes: number; mimeType: string };
};
export type VideoAsset = AssetBase<"video"> & {
    data: { url: string; storageKey?: string; width: number; height: number; bytes: number; mimeType: string };
};
export type Asset = TextAsset | ImageAsset | VideoAsset;

type AssetBase<T extends AssetKind> = {
    id: string;
    kind: T;
    title: string;
    coverUrl: string;
    coverStorageKey?: string;
    tags: string[];
    source?: string;
    note?: string;
    createdAt: string;
    updatedAt: string;
    metadata?: Record<string, unknown>;
};

export type AssetSyncHooks = {
    onUpsert?: (userId: number, asset: Asset) => void;
    onDelete?: (userId: number, id: string) => void;
    onReplace?: (userId: number, assets: Asset[]) => void;
};

export type NewAssetInput =
    | Omit<TextAsset, "id" | "createdAt" | "updatedAt">
    | Omit<ImageAsset, "id" | "createdAt" | "updatedAt">
    | Omit<VideoAsset, "id" | "createdAt" | "updatedAt">;

type AssetStore = {
    activeUserId: number | null;
    hydrated: boolean;
    assets: Asset[];
    addAsset: (asset: NewAssetInput) => string;
    updateAsset: (id: string, patch: Partial<Omit<Asset, "id" | "createdAt">>) => void;
    removeAsset: (id: string) => void;
    replaceAssets: (assets: Asset[]) => void;
    cleanupImages: (extra?: unknown) => void;
};

export const LEGACY_ASSET_STORE_KEY = "infinite-canvas:asset_store";
export const ASSET_STORE_USER_PREFIX = "infinite-canvas:asset_store:u:";
export const ASSET_LEGACY_CLAIMED_KEY = "infinite-canvas:asset_legacy_claimed";

export function assetStoreKeyForUser(userId: number | null): string {
    return userId ? `${ASSET_STORE_USER_PREFIX}${userId}` : "infinite-canvas:asset_store:guest";
}

type PersistedAssetState = { assets: Asset[] };
type StoredAssetEnvelope = { state?: Partial<PersistedAssetState>; version?: number };

let syncHooks: AssetSyncHooks | null = null;
let saveTimer: ReturnType<typeof setTimeout> | null = null;
let dirtyUserId: number | null = null;
let dirtyState: PersistedAssetState | null = null;
let listenersRegistered = false;

export function registerAssetSyncHooks(hooks: AssetSyncHooks) {
    syncHooks = hooks;
}

function serializeAssetState(state: PersistedAssetState): string {
    return JSON.stringify({ state, version: 0 });
}

function parsePersistedAssetEnvelope(raw: string | null): PersistedAssetState | null {
    if (!raw) return null;
    try {
        const parsed = JSON.parse(raw) as StoredAssetEnvelope;
        const assets = Array.isArray(parsed?.state?.assets) ? parsed.state.assets : [];
        return { assets };
    } catch {
        return null;
    }
}

function ensureFlushListeners() {
    if (listenersRegistered || typeof window === "undefined") return;
    listenersRegistered = true;
    window.addEventListener("pagehide", () => {
        void flushAssetLocalPersistence();
    });
    document.addEventListener("visibilitychange", () => {
        if (document.visibilityState === "hidden") {
            void flushAssetLocalPersistence();
        }
    });
}

function schedulePersist(userId: number | null, state: PersistedAssetState) {
    if (userId === null) return;
    ensureFlushListeners();
    dirtyUserId = userId;
    dirtyState = state;
    if (saveTimer) clearTimeout(saveTimer);
    saveTimer = setTimeout(() => {
        saveTimer = null;
        void flushAssetLocalPersistence();
    }, 300);
}

/** 立即将当前账号尚未落盘的资产库快照写入 IndexedDB（切换账号/关页时调用）。 */
export async function flushAssetLocalPersistence(): Promise<void> {
    if (saveTimer) {
        clearTimeout(saveTimer);
        saveTimer = null;
    }
    if (dirtyUserId === null || !dirtyState) return;
    const key = assetStoreKeyForUser(dirtyUserId);
    const payload = serializeAssetState(dirtyState);
    dirtyUserId = null;
    dirtyState = null;
    await localForageStorage.setItem(key, payload);
}

/** 根据资产记录与本地缩略图/原图缓存解析卡片封面地址。 */
export function assetCoverUrl(asset: Asset): string {
    if (asset.coverStorageKey) {
        return previewUrlFor(asset.coverStorageKey) || cachedImageUrlFor(asset.coverStorageKey) || asset.coverUrl || "";
    }
    if (asset.kind === "image") {
        const own = asset.data.dataUrl || "";
        const cover = asset.coverUrl || own;
        if (!asset.coverUrl || cover === own || cover.startsWith("blob:")) {
            return previewUrlFor(asset.data.storageKey) || cachedImageUrlFor(asset.data.storageKey) || own || cover;
        }
        return cover;
    }
    return asset.coverUrl || "";
}

/** 对资产引用的存储键（本地 IndexedDB / 云端 media/...）重新解析回放 URL，并补齐本地缩略图缓存。 */
export async function hydrateAssetMedia(asset: Asset, existing?: Asset): Promise<Asset> {
    let nextCoverUrl = asset.coverUrl || "";
    const coverKey = asset.coverStorageKey || "";

    if (coverKey) {
        if (existing?.coverStorageKey === coverKey && existing.coverUrl && !existing.coverUrl.startsWith("http")) {
            nextCoverUrl = existing.coverUrl;
        } else {
            const fallbackCover = nextCoverUrl.startsWith("blob:") ? "" : nextCoverUrl;
            const resolvedCover = await resolveImageUrl(coverKey, fallbackCover);
            if (coverKey.startsWith("media/") && resolvedCover.startsWith("http")) {
                void ensureCloudImageCached(coverKey, resolvedCover);
            } else {
                void ensureImagePreview(coverKey);
            }
            nextCoverUrl = resolvedCover;
        }
    } else if (nextCoverUrl.startsWith("blob:") && asset.kind === "text") {
        nextCoverUrl = "";
    }

    if (asset.kind === "video") {
        let nextUrl = asset.data.url || "";
        const storageKey = asset.data.storageKey || "";
        if (storageKey) {
            if (
                existing?.kind === "video" &&
                existing.data.storageKey === storageKey &&
                existing.data.url &&
                (!existing.data.url.startsWith("blob:") || !storageKey.startsWith("media/"))
            ) {
                nextUrl = existing.data.url;
            } else {
                const fallbackUrl = nextUrl.startsWith("blob:") ? "" : nextUrl;
                nextUrl = await resolveMediaUrl(storageKey, fallbackUrl);
            }
            if (!nextCoverUrl || nextCoverUrl.startsWith("blob:")) {
                const preview = await resolveVideoPreview(storageKey, nextUrl, { allowRemote: false }).catch(() => ({
                    posterUrl: null,
                    videoUrl: null,
                }));
                if (preview.posterUrl) nextCoverUrl = preview.posterUrl;
                else if (nextCoverUrl.startsWith("blob:")) nextCoverUrl = "";
            }
        } else if (nextUrl.startsWith("blob:")) {
            nextUrl = "";
        }
        return {
            ...asset,
            coverUrl: nextCoverUrl,
            data: { ...asset.data, url: nextUrl },
        };
    }

    if (asset.kind === "image") {
        let storageKey = asset.data.storageKey || "";
        let dataUrl = asset.data.dataUrl || "";
        let width = asset.data.width;
        let height = asset.data.height;
        let bytes = asset.data.bytes;
        let mimeType = asset.data.mimeType;

        if (!storageKey && dataUrl.startsWith("data:image/")) {
            try {
                const uploaded = await uploadImage(dataUrl);
                storageKey = uploaded.storageKey || "";
                dataUrl = uploaded.url;
                width = uploaded.width || width;
                height = uploaded.height || height;
                bytes = uploaded.bytes || bytes;
                mimeType = uploaded.mimeType || mimeType;
            } catch {
                // Keep inline fallback if conversion fails.
            }
        }

        if (storageKey) {
            if (existing?.kind === "image" && existing.data.storageKey === storageKey && existing.data.dataUrl) {
                dataUrl = existing.data.dataUrl;
            } else {
                const fallbackDataUrl = dataUrl.startsWith("blob:") ? "" : dataUrl;
                const resolvedDataUrl = await resolveImageUrl(storageKey, fallbackDataUrl);
                if (storageKey.startsWith("media/") && resolvedDataUrl.startsWith("http")) {
                    void ensureCloudImageCached(storageKey, resolvedDataUrl);
                } else {
                    void ensureImagePreview(storageKey);
                }
                dataUrl = resolvedDataUrl;
            }
            if (!coverKey && (!nextCoverUrl || nextCoverUrl.startsWith("blob:"))) {
                nextCoverUrl = dataUrl;
            }
        } else if (dataUrl.startsWith("blob:")) {
            dataUrl = "";
        }

        return {
            ...asset,
            coverUrl: nextCoverUrl,
            data: {
                ...asset.data,
                storageKey: storageKey || undefined,
                dataUrl,
                width,
                height,
                bytes,
                mimeType,
            },
        };
    }

    return { ...asset, coverUrl: nextCoverUrl };
}

export async function hydrateAssetList(assets: Asset[], existingById?: Map<string, Asset>): Promise<Asset[]> {
    return Promise.all(assets.map((asset) => hydrateAssetMedia(asset, existingById?.get(asset.id))));
}

/** 按 userId 读取该账号独立的本地资产缓存。 */
export async function loadPersistedAssetStateForUser(
    userId: number,
): Promise<{ exists: boolean; assets: Asset[] }> {
    const raw = await localForageStorage.getItem(assetStoreKeyForUser(userId));
    const parsed = parsePersistedAssetEnvelope(raw);
    if (!parsed) return { exists: false, assets: [] };
    const hydratedAssets = await hydrateAssetList(parsed.assets);
    return { exists: true, assets: hydratedAssets };
}

/** 只读读取历史未分区的 asset_store（用于一次性迁移，不清空历史键）。 */
export async function readLegacyAssets(): Promise<Asset[]> {
    const raw = await localForageStorage.getItem(LEGACY_ASSET_STORE_KEY);
    const parsed = parsePersistedAssetEnvelope(raw);
    if (!parsed?.assets.length) return [];
    return hydrateAssetList(parsed.assets);
}

/** 将指定账号的资产列表加载到内存并写回该账号专属 IndexedDB 槽位。 */
export async function hydrateAssetStoreForUser(userId: number, assets: Asset[]): Promise<void> {
    ensureFlushListeners();
    if (dirtyUserId === userId) {
        if (saveTimer) {
            clearTimeout(saveTimer);
            saveTimer = null;
        }
        dirtyUserId = null;
        dirtyState = null;
    }
    useAssetStore.setState({
        activeUserId: userId,
        hydrated: true,
        assets,
    });
    await localForageStorage.setItem(assetStoreKeyForUser(userId), serializeAssetState({ assets }));
}

/** 退出登录前刷盘并清空内存资产，防止下一账号看到上一账号资产。 */
export async function resetAssetStoreForLogout(): Promise<void> {
    await flushAssetLocalPersistence();
    dirtyUserId = null;
    dirtyState = null;
    useAssetStore.setState({
        activeUserId: null,
        hydrated: false,
        assets: [],
    });
}

/** 供后台 sync/broadcast 静默更新当前账号内存与本地缓存，不触发回推云端。 */
export function applySilentAssetUpdateForUser(userId: number, updater: (assets: Asset[]) => Asset[]): boolean {
    const state = useAssetStore.getState();
    if (state.activeUserId !== userId) return false;
    const nextAssets = updater(state.assets);
    useAssetStore.setState({ assets: nextAssets });
    schedulePersist(userId, { assets: nextAssets });
    return true;
}

/** 汇总所有已持久化账号和历史缓存的资产，避免跨账号清理时误删他人的本地素材文件。 */
export async function collectAllPersistedAssets(): Promise<Asset[]> {
    const collected: Asset[] = [...useAssetStore.getState().assets];
    const keysToRead = new Set<string>([LEGACY_ASSET_STORE_KEY]);
    try {
        const allKeys = await localforage.keys();
        for (const key of allKeys) {
            if (key === LEGACY_ASSET_STORE_KEY || key.startsWith(ASSET_STORE_USER_PREFIX)) {
                keysToRead.add(key);
            }
        }
    } catch {
        if (typeof window !== "undefined") {
            for (let i = 0; i < window.localStorage.length; i += 1) {
                const key = window.localStorage.key(i);
                if (key && (key === LEGACY_ASSET_STORE_KEY || key.startsWith(ASSET_STORE_USER_PREFIX))) {
                    keysToRead.add(key);
                }
            }
        }
    }
    await Promise.all(
        [...keysToRead].map(async (key) => {
            const raw = await localForageStorage.getItem(key);
            const parsed = parsePersistedAssetEnvelope(raw);
            if (parsed?.assets.length) collected.push(...parsed.assets);
        }),
    );
    return collected;
}

function normalizeAddedAsset(raw: NewAssetInput, id: string, now: string): Asset {
    if (raw.kind === "image") {
        const storageKey = raw.data.storageKey;
        const resolvedUrl =
            raw.data.dataUrl ||
            (storageKey ? cachedImageUrlFor(storageKey) || "" : "") ||
            (!raw.coverStorageKey && raw.coverUrl && !raw.coverUrl.startsWith("data:") ? raw.coverUrl : "") ||
            raw.coverUrl ||
            "";
        if (storageKey && storageKey.startsWith("image:")) {
            void ensureImagePreview(storageKey);
        }
        return {
            ...raw,
            id,
            createdAt: now,
            updatedAt: now,
            coverUrl: raw.coverUrl || resolvedUrl,
            data: {
                ...raw.data,
                dataUrl: resolvedUrl,
            },
        };
    }
    return { ...raw, id, createdAt: now, updatedAt: now };
}

export const useAssetStore = create<AssetStore>((set, get) => ({
    activeUserId: null,
    hydrated: false,
    assets: [],
    addAsset: (asset) => {
        const now = new Date().toISOString();
        const id = nanoid();
        const created = normalizeAddedAsset(asset, id, now);
        const uid = get().activeUserId;
        set((state) => {
            const nextAssets = [created, ...state.assets];
            schedulePersist(state.activeUserId, { assets: nextAssets });
            return { assets: nextAssets };
        });
        if (uid) syncHooks?.onUpsert?.(uid, created);
        return id;
    },
    updateAsset: (id, patch) => {
        let updated: Asset | null = null;
        const uid = get().activeUserId;
        set((state) => {
            const nextAssets = state.assets.map((asset) => {
                if (asset.id !== id) return asset;
                updated = { ...asset, ...patch, updatedAt: new Date().toISOString() } as Asset;
                return updated;
            });
            schedulePersist(state.activeUserId, { assets: nextAssets });
            return { assets: nextAssets };
        });
        if (uid && updated) syncHooks?.onUpsert?.(uid, updated);
    },
    removeAsset: (id) => {
        const uid = get().activeUserId;
        set((state) => {
            const nextAssets = state.assets.filter((asset) => asset.id !== id);
            schedulePersist(state.activeUserId, { assets: nextAssets });
            return { assets: nextAssets };
        });
        get().cleanupImages();
        if (uid) syncHooks?.onDelete?.(uid, id);
    },
    replaceAssets: (assets) => {
        const uid = get().activeUserId;
        set((state) => {
            schedulePersist(state.activeUserId, { assets });
            return { assets };
        });
        if (uid) syncHooks?.onReplace?.(uid, assets);
    },
    cleanupImages: (extra) => {
        window.setTimeout(async () => {
            const { collectAllPersistedCanvasProjects } = await import("@/stores/canvas/use-canvas-store");
            const [allProjects, allAssets] = await Promise.all([
                collectAllPersistedCanvasProjects(),
                collectAllPersistedAssets(),
            ]);
            await cleanupUnusedImages({ assets: allAssets, projects: allProjects, extra });
            await cleanupUnusedMedia({ assets: allAssets, projects: allProjects, extra });
        }, 0);
    },
}));
