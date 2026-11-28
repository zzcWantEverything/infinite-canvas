import type { CanvasProject } from "@/stores/canvas/use-canvas-store";
import { CanvasNodeType, type CanvasNodeStatus } from "@/types/canvas";

export type CanvasProjectCover = {
    kind: "image" | "video";
    storageKey?: string;
    fallbackUrl?: string;
};

function isUnavailableStatus(status?: CanvasNodeStatus): boolean {
    return status === "error" || status === "loading" || status === "pending";
}

function cleanStorageKey(key?: string): string | undefined {
    const trimmed = key?.trim();
    return trimmed || undefined;
}

function usableFallbackUrl(url?: string): string | undefined {
    const trimmed = url?.trim();
    // Refreshing invalidates prior-session blob: URLs, so rely on storageKey instead.
    if (!trimmed || trimmed.startsWith("blob:")) return undefined;
    return trimmed;
}

/**
 * 优先选第一个有效图片节点作为画布封面（体积极小且可走本地 WebP 缩略图缓存）；
 * 整个画布都没有图片节点时，才回退到第一个有效视频节点，避免列表页无谓拉取视频流。
 */
export function pickProjectCover(project: Pick<CanvasProject, "nodes">): CanvasProjectCover | null {
    let firstVideo: CanvasProjectCover | null = null;
    for (const node of project.nodes || []) {
        if (node.type === CanvasNodeType.Image) {
            const images = node.metadata?.images;
            if (Array.isArray(images) && images.length > 0) {
                const primaryId = node.metadata?.primaryImageId;
                const primary = primaryId ? images.find((item) => item.id === primaryId) : undefined;
                const ordered = primary ? [primary, ...images.filter((item) => item.id !== primary.id)] : images;
                for (const item of ordered) {
                    if (isUnavailableStatus(item.status)) continue;
                    const storageKey = cleanStorageKey(item.storageKey);
                    const fallbackUrl = usableFallbackUrl(item.content);
                    if (storageKey || fallbackUrl) return { kind: "image", storageKey, fallbackUrl };
                }
            }
            if (!isUnavailableStatus(node.metadata?.status)) {
                const storageKey = cleanStorageKey(node.metadata?.storageKey);
                const fallbackUrl = usableFallbackUrl(node.metadata?.content);
                if (storageKey || fallbackUrl) return { kind: "image", storageKey, fallbackUrl };
            }
        } else if (!firstVideo && node.type === CanvasNodeType.Video) {
            if (!isUnavailableStatus(node.metadata?.status)) {
                const storageKey = cleanStorageKey(node.metadata?.storageKey);
                const fallbackUrl = usableFallbackUrl(node.metadata?.content);
                if (storageKey || fallbackUrl) firstVideo = { kind: "video", storageKey, fallbackUrl };
            }
        }
    }
    return firstVideo;
}
