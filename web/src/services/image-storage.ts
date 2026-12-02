import localforage from "localforage";

import { nanoid } from "nanoid";
import i18n from "@/i18n";
import { currentCloudUserId, getCloudMediaUrls, isCloudEnabled, objectKeyFor, recordObjectKey, trackCloudUpload, uploadToCloud } from "@/services/canvas-cloud";
import { withLocalProxy } from "@/stores/use-config-store";
import { createImageThumbnail } from "@/lib/image-thumbnail";

export type UploadedImage = {
    url: string;
    storageKey?: string;
    width: number;
    height: number;
    bytes: number;
    mimeType: string;
};

const store = localforage.createInstance({ name: "infinite-canvas", storeName: "image_files" });
const cloudImageStore = localforage.createInstance({ name: "infinite-canvas", storeName: "cloud_image_cache" });
const previewStore = localforage.createInstance({ name: "infinite-canvas", storeName: "image_previews" });
const imageLogStore = localforage.createInstance({ name: "infinite-canvas", storeName: "image_generation_logs" });
const videoLogStore = localforage.createInstance({ name: "infinite-canvas", storeName: "video_generation_logs" });
const objectUrls = new Map<string, string>();
const previewUrls = new Map<string, string>();
const previewListeners = new Set<() => void>();
const cloudImageInflight = new Map<string, Promise<string | null>>();
const cloudImageFailed = new Set<string>();
const cloudFetchWaiters: Array<() => void> = [];
let activeCloudFetches = 0;
let previewRevision = 0;
let previewQueue: Promise<unknown> = Promise.resolve();
let cloudPruneTimer: ReturnType<typeof setTimeout> | null = null;
const IMAGE_PREVIEW_VERSION = 1;
const CLOUD_IMAGE_CACHE_VERSION = 1;
const CLOUD_IMAGE_CACHE_MAX_ITEMS = 300;
const CLOUD_IMAGE_CACHE_MAX_BYTES = 250 * 1024 * 1024;
const CLOUD_IMAGE_FETCH_CONCURRENCY = 4;
const CLOUD_IMAGE_TOUCH_INTERVAL_MS = 10 * 60_000;
const IMAGE_DOWNLOAD_TIMEOUT_MS = 10 * 60_000;
const IMAGE_REMOTE_LOAD_TIMEOUT_MS = 10 * 60_000;
const IMAGE_DECODE_TIMEOUT_MS = 10_000;
const IMAGE_RESPONSE_ERROR = "ImageResponseError";
const IMAGE_TIMEOUT_ERROR = "ImageTimeoutError";

type StoredImagePreview = { version: number; blob?: Blob };
type CachedCloudImage = { version: number; blob: Blob; bytes: number; lastAccessed: number };

type ImageReadOptions = { signal?: AbortSignal };

export async function uploadImage(input: string | Blob, options?: ImageReadOptions): Promise<UploadedImage> {
    if (typeof input !== "string") return storeImage(input, options);

    let blob: Blob;
    try {
        blob = await fetchImageBlob(input, options);
    } catch (error) {
        if (options?.signal?.aborted || isNamedError(error, IMAGE_RESPONSE_ERROR) || isNamedError(error, IMAGE_TIMEOUT_ERROR) || !/^https?:\/\//i.test(input)) throw error;
        const meta = await loadImageMeta(input, options, IMAGE_REMOTE_LOAD_TIMEOUT_MS);
        if (!meta) throw error;
        return { url: input, width: meta.width, height: meta.height, bytes: 0, mimeType: "" };
    }
    return storeImage(blob, options);
}

async function storeImage(blob: Blob, options?: ImageReadOptions): Promise<UploadedImage> {
    const storageKey = `image:${nanoid()}`;
    const url = URL.createObjectURL(blob);
    try {
        const meta = await loadImageMeta(url, options);
        if (!meta) throw new Error(i18n.t("common.imageReadFailed"));
        throwIfAborted(options?.signal);
        await store.setItem(storageKey, blob);
        throwIfAborted(options?.signal);
        objectUrls.set(storageKey, url);
        await storeImagePreview(storageKey, blob);
        trackCloudUpload(syncImageToCloud(storageKey, blob, meta));
        return { url, storageKey, width: meta.width, height: meta.height, bytes: blob.size, mimeType: blob.type.startsWith("image/") ? blob.type : "" };
    } catch (error) {
        URL.revokeObjectURL(url);
        await store.removeItem(storageKey).catch(() => undefined);
        throw error;
    }
}

async function fetchImageBlob(url: string, options?: ImageReadOptions) {
    const controller = new AbortController();
    let timedOut = false;
    const abort = () => controller.abort();
    if (options?.signal?.aborted) abort();
    else options?.signal?.addEventListener("abort", abort, { once: true });
    const timer = window.setTimeout(() => {
        timedOut = true;
        controller.abort();
    }, IMAGE_DOWNLOAD_TIMEOUT_MS);
    try {
        const response = await fetch(withLocalProxy(url), { signal: controller.signal });
        if (!response.ok) throw namedError(IMAGE_RESPONSE_ERROR);
        return await response.blob();
    } catch (error) {
        if (timedOut) throw namedError(IMAGE_TIMEOUT_ERROR);
        if (options?.signal?.aborted) throw abortReason(options.signal);
        throw error;
    } finally {
        window.clearTimeout(timer);
        options?.signal?.removeEventListener("abort", abort);
    }
}

function loadImageMeta(url: string, options?: ImageReadOptions, timeoutMs = IMAGE_DECODE_TIMEOUT_MS) {
    return new Promise<{ width: number; height: number } | null>((resolve, reject) => {
        if (options?.signal?.aborted) return reject(abortReason(options.signal));
        const image = new Image();
        let settled = false;
        const finish = (value: { width: number; height: number } | null) => {
            if (settled) return;
            settled = true;
            window.clearTimeout(timer);
            options?.signal?.removeEventListener("abort", abort);
            image.onload = null;
            image.onerror = null;
            resolve(value);
        };
        const abort = () => {
            if (settled) return;
            settled = true;
            window.clearTimeout(timer);
            image.onload = null;
            image.onerror = null;
            reject(abortReason(options!.signal!));
        };
        const timer = window.setTimeout(() => finish(null), timeoutMs);
        options?.signal?.addEventListener("abort", abort, { once: true });
        image.onload = () => finish(image.naturalWidth && image.naturalHeight ? { width: image.naturalWidth, height: image.naturalHeight } : null);
        image.onerror = () => finish(null);
        image.src = url;
    });
}

function namedError(name: string) {
    const error = new Error(i18n.t("common.imageReadFailed"));
    error.name = name;
    return error;
}

function isNamedError(error: unknown, name: string) {
    return error instanceof Error && error.name === name;
}

function abortReason(signal: AbortSignal) {
    return signal.reason instanceof Error ? signal.reason : new DOMException("Aborted", "AbortError");
}

function throwIfAborted(signal?: AbortSignal) {
    if (signal?.aborted) throw abortReason(signal);
}

/**
 * 取一份「上游能抓到的」公网地址，给任务化提交用。
 *
 * 上游只认能抓取的图片地址（data URL 会被判「参考图不是有效图片文件」），
 * 所以参考图必须先在 COS 上；本地还没对象键的，这里补传一次再换签名 URL。
 */
export async function imagePublicUrl(storageKey?: string): Promise<string> {
    if (!storageKey) return "";
    if (storageKey.startsWith("media/")) {
        const urls = (await getCloudMediaUrls([storageKey]).catch(() => null)) ?? {};
        return urls[storageKey] || "";
    }
    let objectKey = await objectKeyFor(storageKey);
    if (!objectKey && isCloudEnabled()) {
        const uid = currentCloudUserId();
        const blob = await store.getItem<Blob>(storageKey);
        if (blob && uid) {
            objectKey = await uploadToCloud(blob, "image", blob.type || "image/png", { local_key: storageKey });
            await recordObjectKey(storageKey, objectKey, uid);
        }
    }
    if (!objectKey) return "";
    const urls = (await getCloudMediaUrls([objectKey]).catch(() => null)) ?? {};
    return urls[objectKey] || "";
}

export function cachedImageUrlFor(storageKey?: string) {
    return storageKey ? objectUrls.get(storageKey) : undefined;
}

export function hasCloudImageFetchFailed(storageKey?: string) {
    return Boolean(storageKey && cloudImageFailed.has(storageKey));
}

function notifyPreviewListeners() {
    previewRevision += 1;
    previewListeners.forEach((listener) => listener());
}

async function withCloudFetchSlot<T>(task: () => Promise<T>): Promise<T> {
    if (activeCloudFetches >= CLOUD_IMAGE_FETCH_CONCURRENCY) {
        await new Promise<void>((resolve) => cloudFetchWaiters.push(resolve));
    }
    activeCloudFetches += 1;
    try {
        return await task();
    } finally {
        activeCloudFetches -= 1;
        const next = cloudFetchWaiters.shift();
        if (next) next();
    }
}

async function readCloudImageCache(storageKey: string): Promise<Blob | null> {
    const entry = await cloudImageStore.getItem<CachedCloudImage>(storageKey).catch(() => null);
    if (!entry || entry.version !== CLOUD_IMAGE_CACHE_VERSION || !(entry.blob instanceof Blob) || entry.blob.size <= 0) {
        return null;
    }
    const now = Date.now();
    if (now - (entry.lastAccessed || 0) > CLOUD_IMAGE_TOUCH_INTERVAL_MS) {
        void cloudImageStore.setItem<CachedCloudImage>(storageKey, { ...entry, lastAccessed: now }).catch(() => undefined);
    }
    return entry.blob;
}

function scheduleCloudImageCachePrune() {
    if (cloudPruneTimer) return;
    cloudPruneTimer = setTimeout(() => {
        cloudPruneTimer = null;
        void pruneCloudImageCache();
    }, 3000);
}

async function pruneCloudImageCache() {
    const entries: Array<{ key: string; bytes: number; lastAccessed: number }> = [];
    let totalBytes = 0;
    await cloudImageStore
        .iterate<CachedCloudImage, void>((value, key) => {
            const bytes = value?.bytes || value?.blob?.size || 0;
            totalBytes += bytes;
            entries.push({ key, bytes, lastAccessed: value?.lastAccessed || 0 });
        })
        .catch(() => undefined);

    if (entries.length <= CLOUD_IMAGE_CACHE_MAX_ITEMS && totalBytes <= CLOUD_IMAGE_CACHE_MAX_BYTES) return;
    entries.sort((a, b) => a.lastAccessed - b.lastAccessed);

    let remainingCount = entries.length;
    let remainingBytes = totalBytes;
    for (const item of entries) {
        if (remainingCount <= CLOUD_IMAGE_CACHE_MAX_ITEMS && remainingBytes <= CLOUD_IMAGE_CACHE_MAX_BYTES) break;
        const url = objectUrls.get(item.key);
        if (url) URL.revokeObjectURL(url);
        objectUrls.delete(item.key);
        await cloudImageStore.removeItem(item.key).catch(() => undefined);
        await deleteImagePreview(item.key);
        remainingCount -= 1;
        remainingBytes -= item.bytes;
    }
}

async function persistCloudImageBlob(objectKey: string, blob: Blob, sourceLocalKey?: string): Promise<string> {
    if (!objectKey.startsWith("media/") || blob.size <= 0) return "";
    cloudImageFailed.delete(objectKey);
    const existingUrl = objectUrls.get(objectKey);
    const url = existingUrl || URL.createObjectURL(blob);
    if (!existingUrl) objectUrls.set(objectKey, url);

    await cloudImageStore
        .setItem<CachedCloudImage>(objectKey, {
            version: CLOUD_IMAGE_CACHE_VERSION,
            blob,
            bytes: blob.size,
            lastAccessed: Date.now(),
        })
        .catch(() => undefined);

    // 复用同源本地缩略图或后台生成 768px WebP 缩略图，避免画布缩放/侧边栏重复解码大图。
    if (!previewUrls.has(objectKey)) {
        const existingLocalPreview = sourceLocalKey
            ? await previewStore.getItem<StoredImagePreview>(sourceLocalKey).catch(() => null)
            : null;
        if (existingLocalPreview?.version === IMAGE_PREVIEW_VERSION && existingLocalPreview.blob) {
            await previewStore.setItem<StoredImagePreview>(objectKey, existingLocalPreview).catch(() => undefined);
            cacheImagePreview(objectKey, existingLocalPreview.blob);
        } else {
            queueImagePreview(objectKey);
            notifyPreviewListeners();
        }
    } else {
        notifyPreviewListeners();
    }
    scheduleCloudImageCachePrune();
    return url;
}

/** 上传或补传云端后顺手写入 media/... 本地持久化缓存，避免后续跨 6 小时窗口再从 COS 拉回。 */
export async function seedCloudImageCache(objectKey: string, blob: Blob, sourceLocalKey?: string) {
    if (!objectKey.startsWith("media/") || blob.size <= 0) return;
    await persistCloudImageBlob(objectKey, blob, sourceLocalKey);
}

/**
 * 为可视区域内的云端图片（media/...）做一次性持久化缓存：
 * - 先查内存和 IndexedDB（命中即 0 流量）；
 * - 未命中时按并发上限拉取一次并落盘到 cloud_image_cache + 生成 WebP 缩略图；
 * - 若拉取失败（如跨域/网络异常）记入失败集合，调用方立刻回退直接用签名 URL 渲染。
 */
export function ensureCloudImageCached(storageKey: string, remoteUrl: string): Promise<string | null> {
    if (!storageKey.startsWith("media/") || !remoteUrl || !/^https?:\/\//i.test(remoteUrl)) {
        return Promise.resolve(null);
    }
    const mem = objectUrls.get(storageKey);
    if (mem) return Promise.resolve(mem);
    if (cloudImageFailed.has(storageKey)) return Promise.resolve(null);

    const inflight = cloudImageInflight.get(storageKey);
    if (inflight) return inflight;

    const task = (async () => {
        const stored = await readCloudImageCache(storageKey);
        if (stored) {
            const url = URL.createObjectURL(stored);
            objectUrls.set(storageKey, url);
            void ensureImagePreview(storageKey);
            notifyPreviewListeners();
            return url;
        }
        try {
            const blob = await withCloudFetchSlot(() => fetchImageBlob(remoteUrl));
            if (!blob || blob.size <= 0) throw new Error("empty image blob");
            return await persistCloudImageBlob(storageKey, blob);
        } catch {
            cloudImageFailed.add(storageKey);
            notifyPreviewListeners();
            return null;
        }
    })().finally(() => {
        if (cloudImageInflight.get(storageKey) === task) {
            cloudImageInflight.delete(storageKey);
        }
    });

    cloudImageInflight.set(storageKey, task);
    return task;
}

export async function resolveImageUrl(storageKey?: string, fallback = "") {
    if (!storageKey) return fallback;
    // 云端对象键：优先命中本机持久化 IndexedDB 缓存（跨 6 小时签名窗口 0 流量）；
    // 未缓存时仅换签名 URL，不在此处主动全量 fetch，交给可视区域节点按需拉取一次并落盘。
    if (storageKey.startsWith("media/")) {
        const cached = objectUrls.get(storageKey);
        if (cached) return cached;
        const stored = await readCloudImageCache(storageKey);
        if (stored) {
            const url = URL.createObjectURL(stored);
            objectUrls.set(storageKey, url);
            return url;
        }
        const urls = (await getCloudMediaUrls([storageKey]).catch(() => null)) ?? {};
        return urls[storageKey] || fallback;
    }
    const cached = objectUrls.get(storageKey);
    if (cached) return cached;
    const blob =
        (await store.getItem<Blob>(storageKey)) ||
        (storageKey.startsWith("image:")
            ? await (await import("@/services/file-storage")).getMediaBlob(storageKey).catch(() => null)
            : null);
    if (blob) {
        const url = URL.createObjectURL(blob);
        objectUrls.set(storageKey, url);
        return url;
    }
    // 本地没有 blob：换设备 / 清缓存后，靠 objectKey 换签名地址回放（同样优先查云端图本地缓存）。
    const objectKey = await objectKeyFor(storageKey);
    if (objectKey) {
        const cachedCloud = objectUrls.get(objectKey);
        if (cachedCloud) return cachedCloud;
        const storedCloud = await readCloudImageCache(objectKey);
        if (storedCloud) {
            const url = URL.createObjectURL(storedCloud);
            objectUrls.set(objectKey, url);
            return url;
        }
        const urls = (await getCloudMediaUrls([objectKey]).catch(() => null)) ?? {};
        const url = urls[objectKey];
        if (url) return url;
    }
    return fallback;
}

// 上传成功后把 storageKey -> objectKey 的映射落盘，供跨设备回放，并顺手把 blob 写入云端图缓存。
async function syncImageToCloud(storageKey: string, blob: Blob, meta: { width?: number; height?: number }) {
    const uid = currentCloudUserId();
    if (!uid || !isCloudEnabled()) return;
    try {
        const objectKey = await uploadToCloud(blob, "image", blob.type || "image/png", { width: meta.width, height: meta.height, local_key: storageKey });
        await recordObjectKey(storageKey, objectKey, uid);
        await seedCloudImageCache(objectKey, blob, storageKey);
    } catch {
        // 失败静默，本地图片照常可用。
    }
}

export async function getImageBlob(storageKey: string) {
    if (storageKey.startsWith("media/")) {
        return readCloudImageCache(storageKey);
    }
    const imageBlob = await store.getItem<Blob>(storageKey);
    if (imageBlob) return imageBlob;
    if (storageKey.startsWith("image:")) {
        const { getMediaBlob } = await import("@/services/file-storage");
        return getMediaBlob(storageKey).catch(() => null);
    }
    return null;
}

// 缩略图按图片的 storageKey 另存一份 WebP，只放在本地 IndexedDB 里，不写进节点数据，也不参与导出和 WebDAV 同步。
export function previewUrlFor(storageKey?: string) {
    return storageKey ? previewUrls.get(storageKey) : undefined;
}

// 缩略图在后台补，生成完成后再让用到它的界面重渲染一次。
export function subscribeImagePreviews(listener: () => void) {
    previewListeners.add(listener);
    return () => {
        previewListeners.delete(listener);
    };
}

export function getImagePreviewRevision() {
    return previewRevision;
}

export async function ensureImagePreview(storageKey?: string) {
    if (!storageKey) return undefined;
    const cached = previewUrls.get(storageKey);
    if (cached) return cached;
    const stored = await previewStore.getItem<StoredImagePreview>(storageKey).catch(() => null);
    if (stored?.version === IMAGE_PREVIEW_VERSION) return stored.blob ? cacheImagePreview(storageKey, stored.blob) : undefined;
    queueImagePreview(storageKey);
    return undefined;
}

// 缩略图生成排成一队，避免一次打开大量图片时同时解码。
function queueImagePreview(storageKey: string) {
    previewQueue = previewQueue
        .then(async () => {
            const original = await getImageBlob(storageKey);
            if (original) await storeImagePreview(storageKey, original);
        })
        .catch(() => undefined);
}

async function storeImagePreview(storageKey: string, original: Blob) {
    const preview = await createImageThumbnail(original).catch(() => undefined);
    await previewStore.setItem<StoredImagePreview>(storageKey, { version: IMAGE_PREVIEW_VERSION, blob: preview }).catch(() => undefined);
    return preview ? cacheImagePreview(storageKey, preview) : undefined;
}

function cacheImagePreview(storageKey: string, preview: Blob) {
    const url = URL.createObjectURL(preview);
    previewUrls.set(storageKey, url);
    notifyPreviewListeners();
    return url;
}

async function deleteImagePreview(storageKey: string) {
    const url = previewUrls.get(storageKey);
    if (url) URL.revokeObjectURL(url);
    previewUrls.delete(storageKey);
    await previewStore.removeItem(storageKey).catch(() => undefined);
}

export async function setImageBlob(storageKey: string, blob: Blob) {
    await store.setItem(storageKey, blob);
    await deleteImagePreview(storageKey);
    await storeImagePreview(storageKey, blob);
    const url = URL.createObjectURL(blob);
    objectUrls.set(storageKey, url);
    return url;
}

export async function imageToDataUrl(image: { url?: string; dataUrl?: string; storageKey?: string }, options?: ImageReadOptions) {
    const url = image.dataUrl || (await resolveImageUrl(image.storageKey, image.url || ""));
    if (!url || url.startsWith("data:")) return url;
    return blobToDataUrl(await fetchImageBlob(url, options));
}

export async function deleteStoredImages(keys: Iterable<string>) {
    await Promise.all(
        Array.from(new Set(keys)).map(async (key) => {
            const url = objectUrls.get(key);
            if (url) URL.revokeObjectURL(url);
            objectUrls.delete(key);
            await deleteImagePreview(key);
            await store.removeItem(key);
        }),
    );
}

export async function cleanupUnusedImages(usedData: unknown) {
    const usedKeys = collectImageStorageKeys(usedData);
    await Promise.all([
        imageLogStore.iterate((value) => {
            collectImageStorageKeys(value, usedKeys);
        }),
        videoLogStore.iterate((value) => {
            collectImageStorageKeys(value, usedKeys);
        }),
    ]);
    // 仍在云端缓存里的 media/... 缩略图由 LRU 统一淘汰，避免被本地清理误删。
    const cachedCloudKeys = new Set<string>();
    await cloudImageStore
        .iterate((_value, key) => {
            cachedCloudKeys.add(key);
        })
        .catch(() => undefined);
    const unused: string[] = [];
    await store.iterate((_value, key) => {
        if (!usedKeys.has(key)) unused.push(key);
    });
    const orphanPreviews: string[] = [];
    await previewStore.iterate((_value, key) => {
        if (!usedKeys.has(key) && !cachedCloudKeys.has(key)) orphanPreviews.push(key);
    });
    await Promise.all([deleteStoredImages(unused), ...orphanPreviews.map(deleteImagePreview)]);
}

export function collectImageStorageKeys(value: unknown, keys = new Set<string>()) {
    if (!value || typeof value !== "object") return keys;
    if ("storageKey" in value && typeof value.storageKey === "string" && (value.storageKey.startsWith("image:") || value.storageKey.startsWith("media/"))) keys.add(value.storageKey);
    Object.values(value).forEach((item) => (Array.isArray(item) ? item.forEach((child) => collectImageStorageKeys(child, keys)) : collectImageStorageKeys(item, keys)));
    return keys;
}

function blobToDataUrl(blob: Blob) {
    return new Promise<string>((resolve, reject) => {
        const reader = new FileReader();
        reader.onload = () => resolve(String(reader.result || ""));
        reader.onerror = () => reject(new Error(i18n.t("common.imageReadFailed")));
        reader.readAsDataURL(blob);
    });
}
