import i18n from "@/i18n";

export const MAX_REFERENCE_MEDIA_MB = 50;
export const MAX_REFERENCE_MEDIA_BYTES = MAX_REFERENCE_MEDIA_MB * 1024 * 1024;
export const MAX_VIDEO_REQUEST_TOTAL_MB = 50;
export const MAX_VIDEO_REQUEST_TOTAL_BYTES = MAX_VIDEO_REQUEST_TOTAL_MB * 1024 * 1024;
export const MAX_CANVAS_MEDIA_MB = 200;
export const MAX_CANVAS_MEDIA_BYTES = MAX_CANVAS_MEDIA_MB * 1024 * 1024;

export type MediaKind = "video" | "audio" | "image";

function isEnglishLocale() {
    return (i18n.language || "").toLowerCase().startsWith("en");
}

function shortenMediaLabel(name: string | undefined, maxLength = 32): string {
    const trimmed = (name || "").trim();
    if (!trimmed) return "";
    return trimmed.length <= maxLength ? trimmed : `${trimmed.slice(0, maxLength - 3)}...`;
}

function mediaKindLabel(kind: MediaKind, english: boolean): string {
    if (kind === "video") return english ? "video" : "视频";
    if (kind === "audio") return english ? "audio" : "音频";
    return english ? "image" : "图片";
}

function referenceKindLabel(kind: MediaKind, english: boolean): string {
    if (kind === "video") return english ? "Reference video" : "参考视频";
    if (kind === "audio") return english ? "Reference audio" : "参考音频";
    return english ? "Reference image" : "参考图";
}

/** Formats a byte count in megabytes with one decimal digit (e.g. "62.3"). */
export function formatSizeMB(bytes: number): string {
    return (Math.max(0, bytes) / (1024 * 1024)).toFixed(1);
}

/** Returns a user-facing message explaining the 50MB reference media upload cap. */
export function payloadTooLargeMessage(limitMB = MAX_REFERENCE_MEDIA_MB): string {
    if (isEnglishLocale()) {
        return `Reference media exceeds the ${limitMB}MB limit. Compress or remove files and try again.`;
    }
    return `参考素材超过 ${limitMB}MB 上限，请压缩或减少参考文件后重试`;
}

/** Returns a user-facing message explaining which reference media formats are supported. */
export function unsupportedMediaFormatMessage(): string {
    if (isEnglishLocale()) {
        return "Unsupported media format. Use MP4 video, MP3/WAV audio, or PNG/JPG/WebP images.";
    }
    return "参考素材格式不支持，请使用 MP4 视频、MP3/WAV 音频或 PNG/JPG/WebP 图片";
}

/** Rejects canvas media files above the 200MB cloud storage cap before reading or uploading. */
export function assertCanvasMediaSize(file: Blob, kind: MediaKind, name?: string): void {
    if (file.size <= MAX_CANVAS_MEDIA_BYTES) return;
    const english = isEnglishLocale();
    const label = shortenMediaLabel(name);
    const actualMB = formatSizeMB(file.size);
    if (english) {
        const prefix = label ? `"${label}"` : `Selected ${mediaKindLabel(kind, true)}`;
        throw new Error(`${prefix} is ${actualMB}MB, exceeding the ${MAX_CANVAS_MEDIA_MB}MB upload limit.`);
    }
    const prefix = label ? `${mediaKindLabel(kind, false)}「${label}」` : `所选${mediaKindLabel(kind, false)}`;
    throw new Error(`${prefix}大小 ${actualMB}MB，超过 ${MAX_CANVAS_MEDIA_MB}MB 上传上限，请压缩后再试`);
}

/** Rejects single reference files above the 50MB generation API cap before uploading. */
export function assertReferenceMediaSize(file: Blob, kind: MediaKind, name?: string): void {
    if (file.size <= MAX_REFERENCE_MEDIA_BYTES) return;
    const english = isEnglishLocale();
    const label = shortenMediaLabel(name);
    const actualMB = formatSizeMB(file.size);
    if (english) {
        const prefix = label ? `${referenceKindLabel(kind, true)} "${label}"` : referenceKindLabel(kind, true);
        throw new Error(`${prefix} is ${actualMB}MB, exceeding the ${MAX_REFERENCE_MEDIA_MB}MB limit. Compress before uploading.`);
    }
    const prefix = label ? `${referenceKindLabel(kind, false)}「${label}」` : referenceKindLabel(kind, false);
    throw new Error(`${prefix}大小 ${actualMB}MB，超过单文件 ${MAX_REFERENCE_MEDIA_MB}MB 上限，请压缩后再上传`);
}

/** Rejects combined multipart reference attachments exceeding the 50MB generation request cap. */
export function assertVideoRequestTotalSize(files: Blob[]): void {
    const totalBytes = files.reduce((sum, file) => sum + (file?.size || 0), 0);
    if (totalBytes <= MAX_VIDEO_REQUEST_TOTAL_BYTES) return;
    const actualMB = formatSizeMB(totalBytes);
    if (isEnglishLocale()) {
        throw new Error(`Total reference media size is ${actualMB}MB, exceeding the ${MAX_VIDEO_REQUEST_TOTAL_MB}MB limit. Remove or compress files.`);
    }
    throw new Error(`本次参考素材总大小 ${actualMB}MB，超过 ${MAX_VIDEO_REQUEST_TOTAL_MB}MB 上限，请删减或压缩素材后重试`);
}

/** Fails fast when reference videos or audio exceed or are unsupported by the selected model. */
export function assertReferenceMediaCapability(
    capability: { maxVideos: number; maxAudios: number } | null | undefined,
    videoCount: number,
    audioCount: number,
): void {
    const english = isEnglishLocale();
    if (videoCount > 0) {
        if (!capability) {
            throw new Error(english ? "Could not load model capabilities. Refresh the page and try again." : "未能获取当前模型的能力配置，请刷新页面后重试");
        }
        if (capability.maxVideos <= 0) {
            throw new Error(english ? "Current model does not support reference videos. Remove them or switch models." : "当前模型不支持参考视频，请移除参考视频或切换支持视频参考的模型");
        }
        if (videoCount > capability.maxVideos) {
            throw new Error(
                english
                    ? `Current model supports at most ${capability.maxVideos} reference videos (${videoCount} attached). Remove extra clips.`
                    : `当前模型最多支持 ${capability.maxVideos} 个参考视频（当前已连接 ${videoCount} 个），请删减后重试`,
            );
        }
    }
    if (audioCount > 0) {
        if (!capability) {
            throw new Error(english ? "Could not load model capabilities. Refresh the page and try again." : "未能获取当前模型的能力配置，请刷新页面后重试");
        }
        if (capability.maxAudios <= 0) {
            throw new Error(english ? "Current model does not support reference audio. Remove it or switch models." : "当前模型不支持参考音频，请移除参考音频或切换支持音频参考的模型");
        }
        if (audioCount > capability.maxAudios) {
            throw new Error(
                english
                    ? `Current model supports at most ${capability.maxAudios} reference audio clips (${audioCount} attached). Remove extra clips.`
                    : `当前模型最多支持 ${capability.maxAudios} 个参考音频（当前已连接 ${audioCount} 个），请删减后重试`,
            );
        }
    }
}
