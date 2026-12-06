import localforage from "localforage";
import { nanoid } from "nanoid";

import { currentCloudUserId, getCloudMediaUrls, isCloudEnabled, objectKeyFor, recordObjectKey, trackCloudUpload, uploadToCloud } from "@/services/canvas-cloud";
import { withLocalProxy } from "@/stores/use-config-store";

export type UploadedFile = { url: string; storageKey: string; bytes: number; mimeType: string; width?: number; height?: number; durationMs?: number };

const store = localforage.createInstance({ name: "infinite-canvas", storeName: "media_files" });
const videoPreviewStore = localforage.createInstance({ name: "infinite-canvas", storeName: "video_previews" });
const taskVideoPreviewStore = localforage.createInstance({ name: "infinite-canvas", storeName: "task_video_previews" });
const objectUrls = new Map<string, string>();
const videoPreviewUrls = new Map<string, string>();
const taskVideoPreviewUrls = new Map<string, string>();
const videoPreviewInflight = new Map<string, Promise<string | null>>();
const taskVideoPreviewInflight = new Map<string, Promise<string | null>>();

const VIDEO_PREVIEW_VERSION = 1;
const VIDEO_PREVIEW_MAX_EDGE = 480;
const VIDEO_PREVIEW_TIMEOUT_MS = 15_000;
const TASK_VIDEO_PREVIEW_MAX_ITEMS = 240;
const VIDEO_POSTER_CONCURRENCY = 3;

type StoredVideoPreview = { version: number; blob?: Blob };
type StoredTaskVideoPreview = { version: number; blob: Blob; updatedAt: number };
type VideoPosterWaiter = {
    resolve: (url: string | null) => void;
    signal?: AbortSignal;
    onAbort?: () => void;
};
type VideoPosterQueueEntry = {
    key: string;
    storageKey?: string;
    url: string;
    started: boolean;
    controller: AbortController;
    waiters: Set<VideoPosterWaiter>;
};

const videoPosterFailed = new Set<string>();
const videoPosterQueueByKey = new Map<string, VideoPosterQueueEntry>();
const videoPosterPendingQueue: VideoPosterQueueEntry[] = [];
let videoPosterActiveCount = 0;

export async function uploadMediaFile(input: string | Blob, prefix = "file"): Promise<UploadedFile> {
    const blob = typeof input === "string" ? await (await fetch(withLocalProxy(input))).blob() : input;
    const storageKey = `${prefix}:${nanoid()}`;
    await store.setItem(storageKey, blob);
    const url = URL.createObjectURL(blob);
    objectUrls.set(storageKey, url);
    const meta = blob.type.startsWith("video/") ? await readVideoMeta(url) : blob.type.startsWith("audio/") ? await readAudioMeta(url) : {};
    if (blob.type.startsWith("video/")) {
        void seedLocalVideoPreview(storageKey, url);
    }
    // 云端同步是 fire-and-forget：本地 blob 已经秒回显，上传在后台进行，失败静默。
    // 但要登记成「进行中的上传」，推送画布文档前会等它落地，否则会存成本地键。
    trackCloudUpload(syncMediaToCloud(storageKey, blob, prefix, meta));
    return { url, storageKey, bytes: blob.size, mimeType: blob.type || "application/octet-stream", ...meta };
}


/**
 * 把一份已经存在本地的 blob 补传云端（导入画布时用）。
 * 导入只把素材写进 IndexedDB，不补传的话文档里永远存成本地键，换设备就是空白。
 */
export async function syncStoredBlob(storageKey: string, blob: Blob) {
    const prefix = storageKey.split(":")[0] || "file";
    const meta = blob.type.startsWith("video/") ? await readVideoMeta(URL.createObjectURL(blob)) : {};
    trackCloudUpload(syncMediaToCloud(storageKey, blob, prefix, meta));
}

export async function resolveMediaUrl(storageKey?: string, fallback = "") {
    if (!storageKey) return fallback;
    // 云端对象键：换设备加载后 doc 里的 storageKey 直接就是 objectKey。
    if (storageKey.startsWith("media/")) {
        const urls = (await getCloudMediaUrls([storageKey]).catch(() => null)) ?? {};
        return urls[storageKey] || fallback;
    }
    const cached = objectUrls.get(storageKey);
    if (cached) return cached;
    const blob = await store.getItem<Blob>(storageKey);
    if (blob) {
        const url = URL.createObjectURL(blob);
        objectUrls.set(storageKey, url);
        return url;
    }
    // 本地没有 blob：换设备 / 清缓存后，靠 objectKey 换签名地址回放。
    const objectKey = await objectKeyFor(storageKey);
    if (objectKey) {
        const urls = (await getCloudMediaUrls([objectKey]).catch(() => null)) ?? {};
        const url = urls[objectKey];
        if (url) return url;
    }
    return fallback;
}

export async function getMediaBlob(storageKey: string) {
    return store.getItem<Blob>(storageKey);
}

export async function setMediaBlob(storageKey: string, blob: Blob) {
    await store.setItem(storageKey, blob);
    const url = URL.createObjectURL(blob);
    objectUrls.set(storageKey, url);
    return url;
}

async function deleteVideoPreview(key: string) {
    videoPosterFailed.delete(key);
    const url = videoPreviewUrls.get(key);
    if (url) URL.revokeObjectURL(url);
    videoPreviewUrls.delete(key);
    await videoPreviewStore.removeItem(key).catch(() => undefined);
}

export function videoPosterCacheKey(storageKey?: string, videoUrl?: string): string {
    const trimmedKey = storageKey?.trim();
    if (trimmedKey) return trimmedKey;
    const trimmedUrl = videoUrl?.trim();
    if (!trimmedUrl) return "";
    if (/^https?:\/\//i.test(trimmedUrl)) {
        return trimmedUrl.split(/[?#]/, 1)[0] || trimmedUrl;
    }
    return trimmedUrl;
}

export function getCachedVideoPreviewUrlSync(cacheKey: string): string | null {
    return cacheKey ? (videoPreviewUrls.get(cacheKey) ?? null) : null;
}

export async function getStoredVideoPreviewUrl(storageKey: string): Promise<string | null> {
    if (!storageKey) return null;
    const cached = videoPreviewUrls.get(storageKey);
    if (cached) return cached;
    const stored = await videoPreviewStore.getItem<StoredVideoPreview>(storageKey).catch(() => null);
    if (stored?.version === VIDEO_PREVIEW_VERSION && stored.blob) {
        const existing = videoPreviewUrls.get(storageKey);
        if (existing) return existing;
        const url = URL.createObjectURL(stored.blob);
        videoPreviewUrls.set(storageKey, url);
        return url;
    }
    return null;
}

async function cacheVideoPreviewBlob(cacheKey: string, blob: Blob, storageKey?: string): Promise<string> {
    const existing = videoPreviewUrls.get(cacheKey);
    const posterUrl = existing || URL.createObjectURL(blob);
    if (!existing) videoPreviewUrls.set(cacheKey, posterUrl);
    if (storageKey) {
        if (storageKey !== cacheKey && !videoPreviewUrls.has(storageKey)) {
            videoPreviewUrls.set(storageKey, posterUrl);
        }
        await videoPreviewStore.setItem<StoredVideoPreview>(storageKey, { version: VIDEO_PREVIEW_VERSION, blob }).catch(() => undefined);
    }
    return posterUrl;
}

function pumpVideoPosterQueue() {
    while (videoPosterActiveCount < VIDEO_POSTER_CONCURRENCY && videoPosterPendingQueue.length > 0) {
        const entry = videoPosterPendingQueue.shift()!;
        if (entry.waiters.size === 0) {
            if (videoPosterQueueByKey.get(entry.key) === entry) {
                videoPosterQueueByKey.delete(entry.key);
            }
            continue;
        }
        entry.started = true;
        videoPosterActiveCount += 1;
        void (async () => {
            let resolvedUrl: string | null = null;
            try {
                const blob = await captureVideoThumbnailBlob(entry.url, VIDEO_PREVIEW_MAX_EDGE, entry.controller.signal);
                if (blob && !entry.controller.signal.aborted) {
                    resolvedUrl = await cacheVideoPreviewBlob(entry.key, blob, entry.storageKey);
                } else if (!entry.controller.signal.aborted) {
                    videoPosterFailed.add(entry.key);
                }
            } catch {
                if (!entry.controller.signal.aborted) {
                    videoPosterFailed.add(entry.key);
                }
            } finally {
                if (videoPosterQueueByKey.get(entry.key) === entry) {
                    videoPosterQueueByKey.delete(entry.key);
                }
                videoPosterActiveCount -= 1;
                const remainingWaiters = [...entry.waiters];
                entry.waiters.clear();
                for (const waiter of remainingWaiters) {
                    waiter.resolve(resolvedUrl);
                }
                pumpVideoPosterQueue();
            }
        })();
    }
}

export async function ensureCanvasVideoPoster({
    storageKey,
    videoUrl,
    signal,
}: {
    storageKey?: string;
    videoUrl: string;
    signal?: AbortSignal;
}): Promise<string | null> {
    const cacheKey = videoPosterCacheKey(storageKey, videoUrl);
    if (!cacheKey || !videoUrl) return null;

    const mem = getCachedVideoPreviewUrlSync(cacheKey);
    if (mem) return mem;

    if (storageKey) {
        const stored = await getStoredVideoPreviewUrl(storageKey);
        if (stored) return stored;
    }

    if (signal?.aborted || videoPosterFailed.has(cacheKey)) return null;
    const memAfterStored = getCachedVideoPreviewUrlSync(cacheKey);
    if (memAfterStored) return memAfterStored;

    let sourceUrl = withLocalProxy(videoUrl);
    if (storageKey && !storageKey.startsWith("media/")) {
        const cachedLocal = objectUrls.get(storageKey);
        if (cachedLocal) {
            sourceUrl = cachedLocal;
        } else {
            const localBlob = await store.getItem<Blob>(storageKey).catch(() => null);
            if (signal?.aborted) return null;
            if (localBlob) {
                const localUrl = URL.createObjectURL(localBlob);
                objectUrls.set(storageKey, localUrl);
                sourceUrl = localUrl;
            }
        }
    }

    let entry = videoPosterQueueByKey.get(cacheKey);
    if (!entry) {
        entry = {
            key: cacheKey,
            storageKey,
            url: sourceUrl,
            started: false,
            controller: new AbortController(),
            waiters: new Set(),
        };
        videoPosterQueueByKey.set(cacheKey, entry);
        videoPosterPendingQueue.push(entry);
    }

    return new Promise<string | null>((resolve) => {
        const waiter: VideoPosterWaiter = {
            resolve: (url) => {
                if (waiter.signal && waiter.onAbort) {
                    waiter.signal.removeEventListener("abort", waiter.onAbort);
                }
                resolve(url);
            },
            signal,
        };
        if (signal) {
            const onAbort = () => {
                if (!entry.waiters.delete(waiter)) return;
                resolve(null);
                if (entry.waiters.size === 0) {
                    if (!entry.started) {
                        const idx = videoPosterPendingQueue.indexOf(entry);
                        if (idx >= 0) videoPosterPendingQueue.splice(idx, 1);
                        if (videoPosterQueueByKey.get(entry.key) === entry) {
                            videoPosterQueueByKey.delete(entry.key);
                        }
                    } else {
                        if (videoPosterQueueByKey.get(entry.key) === entry) {
                            videoPosterQueueByKey.delete(entry.key);
                        }
                        entry.controller.abort();
                    }
                }
            };
            waiter.onAbort = onAbort;
            signal.addEventListener("abort", onAbort, { once: true });
        }
        entry.waiters.add(waiter);
        pumpVideoPosterQueue();
    });
}

async function seedLocalVideoPreview(storageKey: string, videoUrl: string): Promise<void> {
    if (!storageKey || !videoUrl || videoPreviewUrls.has(storageKey)) return;
    const stored = await videoPreviewStore.getItem<StoredVideoPreview>(storageKey).catch(() => null);
    if (stored?.version === VIDEO_PREVIEW_VERSION && stored.blob) {
        if (!videoPreviewUrls.has(storageKey)) {
            videoPreviewUrls.set(storageKey, URL.createObjectURL(stored.blob));
        }
        return;
    }
    const blob = await captureVideoThumbnailBlob(videoUrl);
    if (!blob) return;
    await cacheVideoPreviewBlob(storageKey, blob, storageKey);
}

/** 上传或补传云端后顺手写入视频首帧持久化缓存，后续云端加载 0 流量直出封面。 */
export async function seedCloudVideoPreview(objectKey: string, videoBlob: Blob, sourceLocalKey?: string): Promise<void> {
    if (!objectKey.startsWith("media/") || videoBlob.size <= 0) return;
    if (videoPreviewUrls.has(objectKey)) return;
    const existingCloud = await videoPreviewStore.getItem<StoredVideoPreview>(objectKey).catch(() => null);
    if (existingCloud?.version === VIDEO_PREVIEW_VERSION && existingCloud.blob) {
        if (!videoPreviewUrls.has(objectKey)) {
            videoPreviewUrls.set(objectKey, URL.createObjectURL(existingCloud.blob));
        }
        return;
    }

    if (sourceLocalKey) {
        const storedLocal = await videoPreviewStore.getItem<StoredVideoPreview>(sourceLocalKey).catch(() => null);
        if (storedLocal?.version === VIDEO_PREVIEW_VERSION && storedLocal.blob) {
            const localUrl = videoPreviewUrls.get(sourceLocalKey);
            if (localUrl) {
                videoPreviewUrls.set(objectKey, localUrl);
            } else {
                const url = URL.createObjectURL(storedLocal.blob);
                videoPreviewUrls.set(sourceLocalKey, url);
                videoPreviewUrls.set(objectKey, url);
            }
            await videoPreviewStore.setItem<StoredVideoPreview>(objectKey, { version: VIDEO_PREVIEW_VERSION, blob: storedLocal.blob }).catch(() => undefined);
            return;
        }
    }

    const blobUrl = URL.createObjectURL(videoBlob);
    try {
        const blob = await captureVideoThumbnailBlob(blobUrl);
        if (!blob) return;
        await cacheVideoPreviewBlob(objectKey, blob, objectKey);
        if (sourceLocalKey) {
            const existingLocal = await videoPreviewStore.getItem<StoredVideoPreview>(sourceLocalKey).catch(() => null);
            if (!(existingLocal?.version === VIDEO_PREVIEW_VERSION && existingLocal.blob)) {
                await cacheVideoPreviewBlob(objectKey, blob, sourceLocalKey);
            }
        }
    } finally {
        URL.revokeObjectURL(blobUrl);
    }
}

/**
 * 解析视频卡片缩略图：
 * - 优先命中本地 IndexedDB 首帧 WebP 缓存（0 流量）；
 * - 若本机 media_files 有本地 blob，直接从本地 blob 抽首帧并缓存（0 流量）；
 * - 对远程云端视频默认不触发网络拉流（allowRemote=false），彻底杜绝 /canvas 列表页偷跑视频流量。
 */
export async function resolveVideoPreview(
    storageKey?: string,
    fallbackUrl = "",
    options?: { allowRemote?: boolean },
): Promise<{ posterUrl: string | null; videoUrl: string | null }> {
    if (storageKey) {
        const cached = videoPreviewUrls.get(storageKey);
        if (cached) return { posterUrl: cached, videoUrl: null };
        const stored = await videoPreviewStore.getItem<StoredVideoPreview>(storageKey).catch(() => null);
        if (stored?.version === VIDEO_PREVIEW_VERSION && stored.blob) {
            const url = URL.createObjectURL(stored.blob);
            videoPreviewUrls.set(storageKey, url);
            return { posterUrl: url, videoUrl: null };
        }
    }

    let videoUrl = "";
    if (storageKey && !storageKey.startsWith("media/")) {
        const cachedLocal = objectUrls.get(storageKey);
        if (cachedLocal) {
            videoUrl = cachedLocal;
        } else {
            const localBlob = await store.getItem<Blob>(storageKey).catch(() => null);
            if (localBlob) {
                videoUrl = URL.createObjectURL(localBlob);
                objectUrls.set(storageKey, videoUrl);
            }
        }
    }

    if (!videoUrl) {
        if (!options?.allowRemote) {
            return { posterUrl: null, videoUrl: null };
        }
        videoUrl = storageKey ? await resolveMediaUrl(storageKey, fallbackUrl) : fallbackUrl;
    }
    if (!videoUrl) return { posterUrl: null, videoUrl: null };

    const inflightKey = storageKey || videoUrl;
    let task = videoPreviewInflight.get(inflightKey);
    if (!task) {
        task = (async () => {
            const blob = await captureVideoThumbnailBlob(videoUrl);
            if (!blob) return null;
            const posterUrl = URL.createObjectURL(blob);
            if (storageKey) {
                videoPreviewUrls.set(storageKey, posterUrl);
                await videoPreviewStore.setItem<StoredVideoPreview>(storageKey, { version: VIDEO_PREVIEW_VERSION, blob }).catch(() => undefined);
            }
            return posterUrl;
        })().finally(() => {
            videoPreviewInflight.delete(inflightKey);
        });
        videoPreviewInflight.set(inflightKey, task);
    }

    const posterUrl = await task;
    if (posterUrl) return { posterUrl, videoUrl: null };
    return { posterUrl: null, videoUrl: videoUrl.startsWith("blob:") ? videoUrl : null };
}

export async function getCachedTaskVideoPreview(taskId: string): Promise<string | null> {
    if (!taskId) return null;
    const cached = taskVideoPreviewUrls.get(taskId);
    if (cached) return cached;
    const stored = await taskVideoPreviewStore.getItem<StoredTaskVideoPreview>(taskId).catch(() => null);
    if (stored?.version === VIDEO_PREVIEW_VERSION && stored.blob) {
        const existing = taskVideoPreviewUrls.get(taskId);
        if (existing) return existing;
        const url = URL.createObjectURL(stored.blob);
        taskVideoPreviewUrls.set(taskId, url);
        return url;
    }
    return null;
}

async function pruneTaskVideoPreviews() {
    const entries: Array<{ key: string; updatedAt: number }> = [];
    await taskVideoPreviewStore
        .iterate<StoredTaskVideoPreview, void>((value, key) => {
            entries.push({ key, updatedAt: value?.updatedAt || 0 });
        })
        .catch(() => undefined);
    if (entries.length <= TASK_VIDEO_PREVIEW_MAX_ITEMS) return;
    entries.sort((a, b) => a.updatedAt - b.updatedAt);
    const excess = entries.slice(0, entries.length - TASK_VIDEO_PREVIEW_MAX_ITEMS);
    await Promise.all(
        excess.map(async ({ key }) => {
            const url = taskVideoPreviewUrls.get(key);
            if (url) URL.revokeObjectURL(url);
            taskVideoPreviewUrls.delete(key);
            await taskVideoPreviewStore.removeItem(key).catch(() => undefined);
        }),
    );
}

export async function ensureTaskVideoPreview(
    taskId: string,
    resolveVideoUrl: () => Promise<string>,
    signal?: AbortSignal,
): Promise<string | null> {
    if (!taskId) return null;
    const cached = await getCachedTaskVideoPreview(taskId);
    if (cached) return cached;
    if (signal?.aborted) return null;

    let task = taskVideoPreviewInflight.get(taskId);
    if (!task) {
        task = (async () => {
            const rawUrl = await resolveVideoUrl();
            if (!rawUrl || signal?.aborted) return null;
            const blob = await captureVideoThumbnailBlob(withLocalProxy(rawUrl), VIDEO_PREVIEW_MAX_EDGE, signal);
            if (!blob || signal?.aborted) return null;
            const existing = taskVideoPreviewUrls.get(taskId);
            if (existing) return existing;
            const posterUrl = URL.createObjectURL(blob);
            taskVideoPreviewUrls.set(taskId, posterUrl);
            await taskVideoPreviewStore
                .setItem<StoredTaskVideoPreview>(taskId, {
                    version: VIDEO_PREVIEW_VERSION,
                    blob,
                    updatedAt: Date.now(),
                })
                .catch(() => undefined);
            void pruneTaskVideoPreviews();
            return posterUrl;
        })().finally(() => {
            taskVideoPreviewInflight.delete(taskId);
        });
        taskVideoPreviewInflight.set(taskId, task);
    }

    return task;
}

export async function deleteStoredMedia(keys: Iterable<string>) {
    await Promise.all(
        Array.from(new Set(keys)).map(async (key) => {
            const url = objectUrls.get(key);
            if (url) URL.revokeObjectURL(url);
            objectUrls.delete(key);
            await deleteVideoPreview(key);
            await store.removeItem(key);
        }),
    );
}

export async function cleanupUnusedMedia(usedData: unknown) {
    const usedKeys = collectMediaStorageKeys(usedData);
    const allUsedKeys = collectAllStorageKeys(usedData);
    const unused: string[] = [];
    await store.iterate((_value, key) => {
        if (!usedKeys.has(key)) unused.push(key);
    });
    const orphanPreviews: string[] = [];
    await videoPreviewStore.iterate((_value, key) => {
        if (!allUsedKeys.has(key)) orphanPreviews.push(key);
    });
    await Promise.all([
        ...unused.map((key) => store.removeItem(key)),
        ...orphanPreviews.map((key) => deleteVideoPreview(key)),
    ]);
}

export function collectMediaStorageKeys(value: unknown, keys = new Set<string>()) {
    if (!value || typeof value !== "object") return keys;
    if ("storageKey" in value && typeof value.storageKey === "string" && value.storageKey.includes(":")) keys.add(value.storageKey);
    Object.values(value).forEach((item) => (Array.isArray(item) ? item.forEach((child) => collectMediaStorageKeys(child, keys)) : collectMediaStorageKeys(item, keys)));
    return keys;
}

function collectAllStorageKeys(value: unknown, keys = new Set<string>()) {
    if (!value || typeof value !== "object") return keys;
    if ("storageKey" in value && typeof value.storageKey === "string" && value.storageKey) keys.add(value.storageKey);
    Object.values(value).forEach((item) => (Array.isArray(item) ? item.forEach((child) => collectAllStorageKeys(child, keys)) : collectAllStorageKeys(item, keys)));
    return keys;
}

async function captureVideoThumbnailBlob(url: string, maxEdge = VIDEO_PREVIEW_MAX_EDGE, signal?: AbortSignal): Promise<Blob | null> {
    if (typeof document === "undefined" || signal?.aborted) return null;
    const video = document.createElement("video");
    if (!url.startsWith("blob:") && !url.startsWith("data:")) {
        video.crossOrigin = "anonymous";
    }
    video.muted = true;
    video.playsInline = true;
    video.preload = "metadata";

    let timeoutId = 0;
    let onAbort: (() => void) | null = null;
    try {
        const timeoutPromise = new Promise<never>((_resolve, reject) => {
            timeoutId = window.setTimeout(() => reject(new Error("Video preview timeout")), VIDEO_PREVIEW_TIMEOUT_MS);
        });
        const abortPromise = signal
            ? new Promise<never>((_resolve, reject) => {
                  onAbort = () => reject(new DOMException("Aborted", "AbortError"));
                  signal.addEventListener("abort", onAbort, { once: true });
              })
            : null;

        await Promise.race([
            (async () => {
                const metadataLoaded = waitForVideoEvent(video, "loadedmetadata");
                video.src = url;
                video.load();
                await metadataLoaded;

                if (Number.isFinite(video.duration) && video.duration > 0.15) {
                    const seeked = waitForVideoEvent(video, "seeked");
                    video.currentTime = Math.min(0.25, video.duration * 0.1);
                    await seeked;
                } else if (video.readyState < HTMLMediaElement.HAVE_CURRENT_DATA) {
                    const loadedData = waitForVideoEvent(video, "loadeddata");
                    video.preload = "auto";
                    video.currentTime = 0.001;
                    await loadedData;
                }
            })(),
            timeoutPromise,
            ...(abortPromise ? [abortPromise] : []),
        ]);

        if (signal?.aborted || !video.videoWidth || !video.videoHeight) return null;
        const scale = Math.min(1, maxEdge / Math.max(video.videoWidth, video.videoHeight));
        const width = Math.max(1, Math.round(video.videoWidth * scale));
        const height = Math.max(1, Math.round(video.videoHeight * scale));
        const canvas = document.createElement("canvas");
        canvas.width = width;
        canvas.height = height;
        const context = canvas.getContext("2d");
        if (!context) return null;
        context.drawImage(video, 0, 0, width, height);
        return await new Promise<Blob | null>((resolve) => {
            canvas.toBlob((result) => resolve(result), "image/webp", 0.82);
        });
    } catch {
        return null;
    } finally {
        if (timeoutId) window.clearTimeout(timeoutId);
        if (signal && onAbort) signal.removeEventListener("abort", onAbort);
        video.removeAttribute("src");
        video.load();
    }
}

function waitForVideoEvent(video: HTMLVideoElement, eventName: "loadedmetadata" | "loadeddata" | "seeked") {
    return new Promise<void>((resolve, reject) => {
        const finish = () => {
            video.removeEventListener(eventName, finish);
            video.removeEventListener("error", fail);
            resolve();
        };
        const fail = () => {
            video.removeEventListener(eventName, finish);
            video.removeEventListener("error", fail);
            reject(new Error("Video preview load failed"));
        };
        video.addEventListener(eventName, finish);
        video.addEventListener("error", fail);
    });
}

function mediaKindFromPrefix(prefix: string) {
    if (prefix === "image") return "image";
    if (prefix === "audio") return "audio";
    if (prefix === "video") return "video";
    return "file";
}

// 上传成功后把 storageKey -> objectKey 的映射落盘，供跨设备回放。
async function syncMediaToCloud(storageKey: string, blob: Blob, prefix: string, meta: { width?: number; height?: number; durationMs?: number }) {
    const uid = currentCloudUserId();
    if (!uid || !isCloudEnabled()) return;
    try {
        const objectKey = await uploadToCloud(blob, mediaKindFromPrefix(prefix), blob.type || "application/octet-stream", {
            width: meta.width,
            height: meta.height,
            duration_ms: meta.durationMs,
            local_key: storageKey,
        });
        await recordObjectKey(storageKey, objectKey, uid);
        if (mediaKindFromPrefix(prefix) === "video" || blob.type.startsWith("video/")) {
            await seedCloudVideoPreview(objectKey, blob, storageKey).catch(() => undefined);
        }
    } catch {
        // 上传失败不打断使用：本地 blob 仍在，下次上传新素材时再补传。
    }
}

function readVideoMeta(url: string) {
    return new Promise<{ width: number; height: number; durationMs?: number }>((resolve) => {
        const video = document.createElement("video");
        const done = () => resolve({ width: video.videoWidth || 1280, height: video.videoHeight || 720, durationMs: Number.isFinite(video.duration) ? Math.round(video.duration * 1000) : undefined });
        video.onloadedmetadata = done;
        video.onerror = done;
        video.src = url;
    });
}

function readAudioMeta(url: string) {
    return new Promise<{ durationMs?: number }>((resolve) => {
        const audio = document.createElement("audio");
        const done = () => resolve({ durationMs: Number.isFinite(audio.duration) ? Math.round(audio.duration * 1000) : undefined });
        audio.onloadedmetadata = done;
        audio.onerror = done;
        audio.src = url;
    });
}
