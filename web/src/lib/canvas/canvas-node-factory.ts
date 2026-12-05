import { getNodeSpec, NODE_DEFAULT_SIZE } from "@/constant/canvas";
import { nodeSizeFromRatio } from "@/lib/canvas/canvas-node-size";
import { computeVideoSize, inferVideoRatio } from "@/lib/media-size";
import { defaultVideoRatioForModel, videoModelCapability, videoModelDefaultResolution } from "@/config/video-models";
import type { AiConfig } from "@/stores/use-config-store";
import type { UploadedImage } from "@/services/image-storage";
import type { UploadedFile } from "@/services/file-storage";
import type { ReferenceImage } from "@/types/image";
import { CanvasNodeType, type CanvasImageGenerationType, type CanvasNodeData, type CanvasNodeMetadata, type CanvasNodeTypeId, type Position } from "@/types/canvas";

export function createCanvasNode(type: CanvasNodeTypeId, position: Position, metadata?: CanvasNodeMetadata): CanvasNodeData {
    const spec = getNodeSpec(type);
    const id = `${type}-${Date.now()}-${Math.random().toString(36).slice(2, 7)}`;

    return {
        id,
        type,
        title: spec.title,
        position: {
            x: position.x - spec.width / 2,
            y: position.y - spec.height / 2,
        },
        width: spec.width,
        height: spec.height,
        metadata: { ...spec.metadata, ...metadata },
    };
}

export function imageMetadata(image: UploadedImage): CanvasNodeMetadata {
    return { content: image.url, storageKey: image.storageKey, status: "success", naturalWidth: image.width, naturalHeight: image.height, bytes: image.bytes, mimeType: image.mimeType };
}

export function videoMetadata(video: UploadedFile): CanvasNodeMetadata {
    return { content: video.url, storageKey: video.storageKey, status: "success", naturalWidth: video.width, naturalHeight: video.height, bytes: video.bytes, mimeType: video.mimeType || "video/mp4", durationMs: video.durationMs };
}

export function audioMetadata(audio: UploadedFile): CanvasNodeMetadata {
    return { content: audio.url, storageKey: audio.storageKey, status: "success", bytes: audio.bytes, mimeType: audio.mimeType || "audio/mpeg", durationMs: audio.durationMs };
}

export function referenceUrl(image: ReferenceImage) {
    return image.storageKey || image.url || (!image.dataUrl.startsWith("data:") ? image.dataUrl : undefined);
}

export function buildImageGenerationMetadata(type: CanvasImageGenerationType, config: AiConfig, count: number, references: ReferenceImage[]): CanvasNodeMetadata {
    return {
        generationType: type,
        model: config.model,
        size: config.size,
        quality: config.quality,
        ...(config.background ? { background: config.background } : {}),
        count,
        references: references.map(referenceUrl).filter((url): url is string => Boolean(url)),
    };
}

export function buildAudioGenerationMetadata(config: AiConfig): CanvasNodeMetadata {
    return {
        model: config.model,
        audioVoice: config.audioVoice,
        audioFormat: config.audioFormat,
        audioSpeed: config.audioSpeed,
        audioInstructions: config.audioInstructions,
    };
}

export function applyNodeConfigPatch(node: CanvasNodeData, patch: Partial<CanvasNodeData["metadata"]>) {
    const safePatch = { ...(patch || {}) };
    // 选中「按分辨率分档计价」的模型时，一并落到它的默认分辨率档。
    // 不落档的话，模型下拉报的是低档价、真正提交却按当前高档扣费。
    if (node.type === CanvasNodeType.Video && typeof safePatch.model === "string" && safePatch.vquality === undefined) {
        const bare = safePatch.model.includes("::") ? safePatch.model.slice(safePatch.model.indexOf("::") + 2) : safePatch.model;
        const preferred = videoModelDefaultResolution(bare);
        const cap = videoModelCapability(bare);
        const rawRatio = inferVideoRatio(safePatch.size || node.metadata?.size || defaultVideoRatioForModel(bare));
        const ratio = cap && cap.ratios.length && !cap.ratios.includes(rawRatio) ? defaultVideoRatioForModel(bare) : rawRatio;
        if (preferred) {
            safePatch.vquality = preferred;
            safePatch.size = computeVideoSize(preferred, ratio);
        } else if (safePatch.size === undefined && node.metadata?.size && cap && cap.ratios.length && !cap.ratios.includes(rawRatio)) {
            safePatch.size = computeVideoSize(node.metadata?.vquality || "720", ratio);
        }
    }
    const next = { ...node, metadata: { ...node.metadata, ...safePatch } };
    const spec = node.type === CanvasNodeType.Video ? NODE_DEFAULT_SIZE[CanvasNodeType.Video] : NODE_DEFAULT_SIZE[CanvasNodeType.Image];
    const size = typeof safePatch.size === "string" && !node.metadata?.content ? nodeSizeFromRatio(safePatch.size, spec.width, spec.height) : null;
    return size && (node.type === CanvasNodeType.Image || node.type === CanvasNodeType.Video) ? { ...next, ...size, position: { x: node.position.x + node.width / 2 - size.width / 2, y: node.position.y + node.height / 2 - size.height / 2 } } : next;
}

const STORYBOARD_TITLE_PREFIX = "分镜";
const STORYBOARD_TITLE_RE = /^分镜(\d+)$/;

export function isDefaultVideoNodeTitle(title: string | undefined): boolean {
    const trimmed = (title || "").trim();
    if (!trimmed) return true;
    return (
        trimmed === "视频" ||
        trimmed === "Video" ||
        trimmed === "Generated Video" ||
        trimmed.endsWith(" Copy")
    );
}

export function nextVideoStoryboardTitle(nodes: CanvasNodeData[], excludeNodeId?: string): string {
    let maxIndex = 0;
    for (const node of nodes) {
        if (node.type !== CanvasNodeType.Video || node.id === excludeNodeId) continue;
        const match = (node.title || "").trim().match(STORYBOARD_TITLE_RE);
        if (match) {
            const num = Number(match[1]);
            if (Number.isFinite(num) && num > maxIndex) maxIndex = num;
        }
    }
    return `${STORYBOARD_TITLE_PREFIX}${maxIndex + 1}`;
}
