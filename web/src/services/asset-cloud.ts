import axios from "axios";

import { awaitCloudUploads, currentCloudUserId, isCloudEnabled, resolveLocalStorageKeysToCloud } from "@/services/canvas-cloud";
import { uploadImage } from "@/services/image-storage";
import { useUserStore } from "@/stores/use-user-store";
import type { Asset } from "@/stores/use-asset-store";

export type CloudUserAsset = {
    user_id: number;
    id: string;
    kind: "text" | "image" | "video";
    title: string;
    storage_key: string;
    cover_storage_key: string;
    doc: string;
    doc_bytes: number;
    created_at: number;
    updated_at: number;
    deleted_at: number;
};

export type CloudUserAssetUpsertPayload = {
    id: string;
    kind: "text" | "image" | "video";
    title: string;
    storage_key: string;
    cover_storage_key: string;
    doc: string;
    created_at: number;
};

export type SerializedCloudAsset = {
    payload: CloudUserAssetUpsertPayload;
    resolvedStorageKey: string;
    resolvedCoverStorageKey: string;
};

const INLINE_COVER_FALLBACK_MAX_CHARS = 120_000;

function apiUrl(path: string) {
    const base = useUserStore.getState().session?.baseUrl || "";
    return base ? `${base.trim().replace(/\/+$/, "")}${path}` : path;
}

async function assetApi<T>(method: "GET" | "PUT" | "POST" | "DELETE", path: string, body?: unknown): Promise<T> {
    const res = await axios.request({ method, url: apiUrl(path), data: body, requiresAuth: true });
    const payload = res.data as { success?: boolean; message?: string; data?: T };
    if (payload?.success === false) {
        throw new Error(payload.message || "请求失败");
    }
    return payload?.data as T;
}

export async function listCloudAssets(): Promise<CloudUserAsset[]> {
    const data = await assetApi<{ items: CloudUserAsset[] }>("GET", "/api/user/assets");
    return Array.isArray(data?.items) ? data.items : [];
}

export async function upsertCloudAsset(payload: CloudUserAssetUpsertPayload): Promise<CloudUserAsset> {
    const data = await assetApi<{ asset: CloudUserAsset }>("PUT", `/api/user/assets/${encodeURIComponent(payload.id)}`, payload);
    return data.asset;
}

export async function batchUpsertCloudAssets(items: CloudUserAssetUpsertPayload[]): Promise<CloudUserAsset[]> {
    if (!items.length) return [];
    const data = await assetApi<{ items: CloudUserAsset[] }>("POST", "/api/user/assets/batch", { items });
    return Array.isArray(data?.items) ? data.items : [];
}

export async function deleteCloudAsset(id: string): Promise<void> {
    await assetApi("DELETE", `/api/user/assets/${encodeURIComponent(id)}`);
}

function isOwnedMediaKey(key: string | undefined, uid: number): boolean {
    return Boolean(key && key.startsWith(`media/${uid}/`));
}

/**
 * 把本地 Asset 序列化为云端可持久化的文档：
 * - 等待正在上传的 COS 文件落地；
 * - 若图像或自定义封面仍是 inline data:image/，先转为文件上传 COS；
 * - 将本地 storageKey / coverStorageKey 替换为 COS object_key；
 * - 剥离只在当前标签页有效的 blob: URL，及可由 COS key 现场签名的临时 URL。
 */
export async function serializeAssetForCloud(asset: Asset, expectedUid: number): Promise<SerializedCloudAsset | null> {
    if (!isCloudEnabled() || currentCloudUserId() !== expectedUid) return null;

    await awaitCloudUploads(10_000);
    if (currentCloudUserId() !== expectedUid) return null;

    let storageKey = asset.kind === "image" || asset.kind === "video" ? asset.data.storageKey || "" : "";
    let coverStorageKey = asset.coverStorageKey || "";
    let width = asset.kind !== "text" ? asset.data.width : 0;
    let height = asset.kind !== "text" ? asset.data.height : 0;
    let bytes = asset.kind !== "text" ? asset.data.bytes : 0;
    let mimeType = asset.kind !== "text" ? asset.data.mimeType : "";

    if (asset.kind === "image" && !storageKey && asset.data.dataUrl?.startsWith("data:image/")) {
        try {
            const uploaded = await uploadImage(asset.data.dataUrl);
            storageKey = uploaded.storageKey || "";
            width = uploaded.width || width;
            height = uploaded.height || height;
            bytes = uploaded.bytes || bytes;
            mimeType = uploaded.mimeType || mimeType;
            await awaitCloudUploads(10_000);
        } catch {
            // Keep existing fields if offline/failed.
        }
    }

    if (!coverStorageKey && asset.coverUrl?.startsWith("data:image/")) {
        if (asset.kind === "image" && storageKey && (asset.coverUrl === asset.data.dataUrl || !asset.data.dataUrl)) {
            coverStorageKey = storageKey;
        } else {
            try {
                const uploadedCover = await uploadImage(asset.coverUrl);
                coverStorageKey = uploadedCover.storageKey || "";
                await awaitCloudUploads(10_000);
            } catch {
                // Keep inline fallback only when small enough below.
            }
        }
    }

    if (currentCloudUserId() !== expectedUid) return null;

    const keysToResolve = [storageKey, coverStorageKey].filter(Boolean);
    const resolvedMap = keysToResolve.length
        ? await resolveLocalStorageKeysToCloud(keysToResolve, expectedUid)
        : new Map<string, string>();

    if (currentCloudUserId() !== expectedUid) return null;

    const finalStorageKey = storageKey ? resolvedMap.get(storageKey) || storageKey : "";
    const finalCoverStorageKey = coverStorageKey ? resolvedMap.get(coverStorageKey) || coverStorageKey : "";

    let safeCoverUrl = asset.coverUrl || "";
    if (isOwnedMediaKey(finalCoverStorageKey, expectedUid)) {
        safeCoverUrl = "";
    } else if (safeCoverUrl.startsWith("blob:")) {
        safeCoverUrl = "";
    } else if (safeCoverUrl.startsWith("data:image/")) {
        if (
            asset.kind === "image" &&
            isOwnedMediaKey(finalStorageKey, expectedUid) &&
            (safeCoverUrl === asset.data.dataUrl || safeCoverUrl.length > INLINE_COVER_FALLBACK_MAX_CHARS)
        ) {
            safeCoverUrl = "";
        } else if (safeCoverUrl.length > INLINE_COVER_FALLBACK_MAX_CHARS) {
            safeCoverUrl = "";
        }
    } else if (asset.kind === "image" && isOwnedMediaKey(finalStorageKey, expectedUid) && safeCoverUrl === asset.data.dataUrl) {
        safeCoverUrl = "";
    }

    let cloudDocObj: Record<string, unknown>;
    if (asset.kind === "text") {
        cloudDocObj = {
            id: asset.id,
            kind: "text",
            title: asset.title,
            coverUrl: safeCoverUrl,
            ...(finalCoverStorageKey ? { coverStorageKey: finalCoverStorageKey } : {}),
            tags: asset.tags || [],
            ...(asset.source ? { source: asset.source } : {}),
            ...(asset.note ? { note: asset.note } : {}),
            createdAt: asset.createdAt,
            updatedAt: asset.updatedAt,
            ...(asset.metadata ? { metadata: asset.metadata } : {}),
            data: { content: asset.data.content },
        };
    } else if (asset.kind === "image") {
        let safeDataUrl = asset.data.dataUrl || "";
        if (isOwnedMediaKey(finalStorageKey, expectedUid) || safeDataUrl.startsWith("blob:")) {
            safeDataUrl = "";
        }
        cloudDocObj = {
            id: asset.id,
            kind: "image",
            title: asset.title,
            coverUrl: safeCoverUrl,
            ...(finalCoverStorageKey ? { coverStorageKey: finalCoverStorageKey } : {}),
            tags: asset.tags || [],
            ...(asset.source ? { source: asset.source } : {}),
            ...(asset.note ? { note: asset.note } : {}),
            createdAt: asset.createdAt,
            updatedAt: asset.updatedAt,
            ...(asset.metadata ? { metadata: asset.metadata } : {}),
            data: {
                dataUrl: safeDataUrl,
                ...(finalStorageKey ? { storageKey: finalStorageKey } : {}),
                width,
                height,
                bytes,
                mimeType,
            },
        };
    } else {
        let safeVideoUrl = asset.data.url || "";
        if (isOwnedMediaKey(finalStorageKey, expectedUid) || safeVideoUrl.startsWith("blob:")) {
            safeVideoUrl = "";
        }
        cloudDocObj = {
            id: asset.id,
            kind: "video",
            title: asset.title,
            coverUrl: safeCoverUrl,
            ...(finalCoverStorageKey ? { coverStorageKey: finalCoverStorageKey } : {}),
            tags: asset.tags || [],
            ...(asset.source ? { source: asset.source } : {}),
            ...(asset.note ? { note: asset.note } : {}),
            createdAt: asset.createdAt,
            updatedAt: asset.updatedAt,
            ...(asset.metadata ? { metadata: asset.metadata } : {}),
            data: {
                url: safeVideoUrl,
                ...(finalStorageKey ? { storageKey: finalStorageKey } : {}),
                width,
                height,
                bytes,
                mimeType,
            },
        };
    }

    const doc = JSON.stringify(cloudDocObj);
    const createdAtMs = Date.parse(asset.createdAt);
    const createdAtSec = Number.isFinite(createdAtMs) && createdAtMs > 0 ? Math.floor(createdAtMs / 1000) : Math.floor(Date.now() / 1000);

    return {
        payload: {
            id: asset.id,
            kind: asset.kind,
            title: asset.title,
            storage_key: finalStorageKey,
            cover_storage_key: finalCoverStorageKey,
            doc,
            created_at: createdAtSec,
        },
        resolvedStorageKey: finalStorageKey,
        resolvedCoverStorageKey: finalCoverStorageKey,
    };
}

function stripDeadBlobUrl(url: unknown): string {
    if (typeof url !== "string") return "";
    return url.startsWith("blob:") ? "" : url;
}

export function deserializeCloudAsset(row: CloudUserAsset): Asset | null {
    if (!row?.id) return null;
    let parsed: Record<string, unknown> = {};
    try {
        parsed = JSON.parse(row.doc || "{}") as Record<string, unknown>;
    } catch {
        return null;
    }

    const kind = parsed.kind === "text" || parsed.kind === "image" || parsed.kind === "video" ? parsed.kind : row.kind;
    if (kind !== "text" && kind !== "image" && kind !== "video") return null;

    const createdAt =
        typeof parsed.createdAt === "string" && parsed.createdAt
            ? parsed.createdAt
            : new Date((row.created_at || row.updated_at || Math.floor(Date.now() / 1000)) * 1000).toISOString();
    const updatedAt =
        typeof parsed.updatedAt === "string" && parsed.updatedAt
            ? parsed.updatedAt
            : new Date((row.updated_at || row.created_at || Math.floor(Date.now() / 1000)) * 1000).toISOString();

    const base = {
        id: row.id,
        title: typeof parsed.title === "string" && parsed.title ? parsed.title : row.title || "未命名资产",
        coverUrl: stripDeadBlobUrl(parsed.coverUrl),
        coverStorageKey:
            (typeof parsed.coverStorageKey === "string" && parsed.coverStorageKey) || row.cover_storage_key || undefined,
        tags: Array.isArray(parsed.tags) ? parsed.tags.filter((item): item is string => typeof item === "string") : [],
        source: typeof parsed.source === "string" ? parsed.source : undefined,
        note: typeof parsed.note === "string" ? parsed.note : undefined,
        createdAt,
        updatedAt,
        metadata:
            parsed.metadata && typeof parsed.metadata === "object" && !Array.isArray(parsed.metadata)
                ? (parsed.metadata as Record<string, unknown>)
                : undefined,
    };

    const rawData =
        parsed.data && typeof parsed.data === "object" && !Array.isArray(parsed.data)
            ? (parsed.data as Record<string, unknown>)
            : {};

    if (kind === "text") {
        return {
            ...base,
            kind: "text",
            data: { content: typeof rawData.content === "string" ? rawData.content : "" },
        };
    }

    const storageKey =
        (typeof rawData.storageKey === "string" && rawData.storageKey) || row.storage_key || undefined;

    if (kind === "image") {
        return {
            ...base,
            kind: "image",
            data: {
                dataUrl: stripDeadBlobUrl(rawData.dataUrl),
                ...(storageKey ? { storageKey } : {}),
                width: typeof rawData.width === "number" ? rawData.width : 0,
                height: typeof rawData.height === "number" ? rawData.height : 0,
                bytes: typeof rawData.bytes === "number" ? rawData.bytes : 0,
                mimeType: typeof rawData.mimeType === "string" ? rawData.mimeType : "image/png",
            },
        };
    }

    return {
        ...base,
        kind: "video",
        data: {
            url: stripDeadBlobUrl(rawData.url),
            ...(storageKey ? { storageKey } : {}),
            width: typeof rawData.width === "number" ? rawData.width : 0,
            height: typeof rawData.height === "number" ? rawData.height : 0,
            bytes: typeof rawData.bytes === "number" ? rawData.bytes : 0,
            mimeType: typeof rawData.mimeType === "string" ? rawData.mimeType : "video/mp4",
        },
    };
}
