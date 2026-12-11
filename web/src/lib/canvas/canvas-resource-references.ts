import { imageReferenceLabel } from "@/lib/image-reference-prompt";
import i18n from "@/i18n";
import { getNodeDefinition } from "@/lib/canvas/node-registry";
import { getDataUrlByteSize, readImageMeta } from "@/lib/image-utils";
import { imageToDataUrl } from "@/services/image-storage";
import { CanvasNodeType, type CanvasConnection, type CanvasNodeData } from "@/types/canvas";

export type CanvasResourceKind = "image" | "video" | "audio" | "text";

export type CanvasResourceReference = {
    id: string;
    nodeId: string;
    kind: CanvasResourceKind;
    label: string;
    title: string;
    previewUrl?: string;
    text?: string;
    active: boolean;
};

export function buildNodeMentionReferences(node: CanvasNodeData, nodes: CanvasNodeData[], connections: CanvasConnection[]) {
    return labelResourceNodes(getMentionResourceNodes(node.id, nodes, connections), true);
}

export function buildCanvasResourceReferences(nodes: CanvasNodeData[]) {
    return labelResourceNodes(nodes, true);
}

export async function resolveCanvasReferenceImages(references: CanvasResourceReference[], nodes: CanvasNodeData[]) {
    const nodesById = new Map(nodes.map((node) => [node.id, node]));
    return Promise.all(references.filter((reference) => reference.kind === "image").map(async (reference) => {
        const node = nodesById.get(reference.nodeId);
        if (!node) throw new Error(i18n.t("agent.composer.mentions.resourceMissing", { title: reference.title }));
        const metadata = node.metadata;
        const dataUrl = await imageToDataUrl({ storageKey: metadata?.storageKey, url: reference.previewUrl });
        if (!dataUrl.startsWith("data:image/")) throw new Error(i18n.t("agent.composer.mentions.imageReadFailed", { title: reference.title }));
        const meta = metadata?.naturalWidth && metadata.naturalHeight
            ? { width: metadata.naturalWidth, height: metadata.naturalHeight, mimeType: metadata.mimeType || dataUrl.match(/^data:([^;]+)/)?.[1] || "image/png" }
            : await readImageMeta(dataUrl);
        return {
            id: `canvas:${node.id}`,
            name: reference.title,
            type: metadata?.mimeType || meta.mimeType,
            size: metadata?.bytes || getDataUrlByteSize(dataUrl),
            width: meta.width,
            height: meta.height,
            url: reference.previewUrl || dataUrl,
            dataUrl,
        };
    }));
}

export function getMentionResourceNodes(nodeId: string, nodes: CanvasNodeData[], connections: CanvasConnection[]) {
    const configInputs = expandGroupResourceNodes(getConnectedConfigInputNodes(nodeId, nodes, connections), nodes);
    if (configInputs.length) return configInputs;
    const ownInputs = expandGroupResourceNodes(getContextInputNodes(nodeId, nodes, connections), nodes);
    if (ownInputs.length) return ownInputs;
    const node = nodes.find((item) => item.id === nodeId);
    return node && isResourceNode(node) ? [node] : [];
}

export function getGenerationResourceNodes(nodeId: string, nodes: CanvasNodeData[], connections: CanvasConnection[]) {
    const configInputs = getConnectedConfigInputNodes(nodeId, nodes, connections);
    if (configInputs.length) return configInputs;
    const ownInputs = getContextInputNodes(nodeId, nodes, connections);
    if (ownInputs.length) return ownInputs;
    return [];
}

function getContextInputNodes(nodeId: string, nodes: CanvasNodeData[], connections: CanvasConnection[]) {
    return connections
        .filter((connection) => connection.toNodeId === nodeId)
        .map((connection) => nodes.find((node) => node.id === connection.fromNodeId))
        .filter((node): node is CanvasNodeData => Boolean(node && isCanvasReferenceNode(node, nodes)));
}

function getConnectedConfigInputNodes(nodeId: string, nodes: CanvasNodeData[], connections: CanvasConnection[]) {
    const configConnection = connections.find((connection) => connection.fromNodeId === nodeId && nodes.find((node) => node.id === connection.toNodeId)?.type === CanvasNodeType.Config);
    if (!configConnection) return [];
    return getContextInputNodes(configConnection.toNodeId, nodes, connections).filter((node) => node.id !== nodeId);
}

function hasGroupResources(node: CanvasNodeData, nodes: CanvasNodeData[]) {
    return node.type === CanvasNodeType.Group && getGroupResourceNodes(node.id, nodes).length > 0;
}

export function isCanvasReferenceNode(node: CanvasNodeData, nodes: CanvasNodeData[]) {
    return isResourceNode(node) || hasGroupResources(node, nodes);
}

function expandGroupResourceNodes(inputNodes: CanvasNodeData[], nodes: CanvasNodeData[]) {
    const resources = inputNodes.flatMap((node) => (node.type === CanvasNodeType.Group ? getGroupResourceNodes(node.id, nodes) : [node]));
    return [...new Map(resources.map((node) => [node.id, node])).values()];
}

export function getGroupResourceNodes(groupId: string, nodes: CanvasNodeData[]) {
    return nodes.filter((node) => node.metadata?.groupId === groupId && isResourceNode(node));
}

function labelResourceNodes(nodes: CanvasNodeData[], active: boolean) {
    const counts: Record<CanvasResourceKind, number> = { image: 0, video: 0, audio: 0, text: 0 };
    return nodes.flatMap((node): CanvasResourceReference[] => {
        const kind = resourceKind(node);
        if (!kind) return [];
        const resource = getNodeDefinition(node.type)?.resource?.(node);
        const index = counts[kind]++;
        const label = labelForKind(kind, index);
        return [
            {
                id: node.id,
                nodeId: node.id,
                kind,
                label,
                title: node.title || label,
                previewUrl: node.metadata?.content || resource?.url,
                text: resourceText(node),
                active,
            },
        ];
    });
}

function labelForKind(kind: CanvasResourceKind, index: number) {
    if (kind === "image") return imageReferenceLabel(index);
    if (kind === "video") return i18n.t("canvas.configNode.videoReferences") + ` ${index + 1}`;
    if (kind === "audio") return i18n.t("canvas.configNode.audioReferences") + ` ${index + 1}`;
    return i18n.t("canvas.composer.resources.text", { index: index + 1 });
}

function isResourceNode(node: CanvasNodeData) {
    return Boolean(resourceKind(node));
}

function resourceText(node: CanvasNodeData): string | undefined {
    if (node.type === CanvasNodeType.Text) return node.metadata?.content || node.metadata?.prompt;
    const resource = getNodeDefinition(node.type)?.resource?.(node);
    return resource?.kind === "text" ? resource.text : undefined;
}

function resourceKind(node: CanvasNodeData): CanvasResourceKind | null {
    if (node.type === CanvasNodeType.Image && node.metadata?.content) return "image";
    if (node.type === CanvasNodeType.Video && node.metadata?.content) return "video";
    if (node.type === CanvasNodeType.Audio && node.metadata?.content) return "audio";
    if (node.type === CanvasNodeType.Text && (node.metadata?.content || node.metadata?.prompt)) return "text";
    // Plugin nodes declare their input eligibility through definition.resource.
    return getNodeDefinition(node.type)?.resource?.(node)?.kind || null;
}

const MEDIA_EXTENSION_PATTERN =
    /\.(?:png|jpe?g|webp|gif|bmp|svg|avif|heic|heif|mp4|mov|webm|mkv|avi|m4v|mp3|wav|m4a|aac|ogg|flac|txt|md)$/i;

const GENERIC_ASSET_TITLES = new Set([
    "图片",
    "空图片节点",
    "图片节点",
    "参考图",
    "视频",
    "空视频节点",
    "视频节点",
    "参考视频",
    "音频",
    "空音频节点",
    "音频节点",
    "参考音频",
    "文本",
    "文本节点",
    "未命名节点",
    "组",
    "image",
    "empty image node",
    "reference images",
    "video",
    "empty video node",
    "reference videos",
    "audio",
    "empty audio node",
    "reference audio",
    "text",
    "untitled node",
    "group",
]);

const CONFIG_NODE_TOKEN_PATTERN = /@\[node:([^\]]+)\]/g;

/** 去掉常见图片/视频/音频/文本扩展名，便于 `@李时珍` 自动命中 `李时珍.png`，并在提示词里保留干净素材名。 */
export function normalizeCanvasAssetName(title: string): string {
    const trimmed = title.trim();
    if (!trimmed) return "";
    const stripped = trimmed.replace(MEDIA_EXTENSION_PATTERN, "").trim();
    return stripped || trimmed;
}

/** 返回值得在提示词中保留展示的素材名称；若是“空图片节点/图片1”这类泛化占位名则返回空串。 */
export function meaningfulAssetDisplayName(title: string | undefined, label = ""): string {
    const cleaned = normalizeCanvasAssetName(title || "");
    if (!cleaned) return "";
    const lower = cleaned.toLowerCase();
    if (label && lower === label.trim().toLowerCase()) return "";
    if (GENERIC_ASSET_TITLES.has(lower)) return "";
    return cleaned;
}

/** 判断提示词前文末尾（忽略末尾空白）是否已经紧挨着指定素材名称，避免重复插入同名文字。 */
export function endsWithDisplayName(text: string, displayName: string): boolean {
    const trimmedName = displayName.trim();
    if (!trimmedName) return false;
    const trimmedText = text.replace(/[\s\u00A0]+$/, "");
    if (!trimmedText || trimmedText.length < trimmedName.length) return false;
    const tail = trimmedText.slice(trimmedText.length - trimmedName.length);
    if (tail.toLowerCase() !== trimmedName.toLowerCase()) return false;
    if (/^[A-Za-z0-9_]/.test(trimmedName) && trimmedText.length > trimmedName.length) {
        const prevChar = trimmedText[trimmedText.length - trimmedName.length - 1];
        if (/[A-Za-z0-9_]/.test(prevChar)) return false;
    }
    return true;
}

/**
 * 在引用节点被删除/断开或顺序变化后，把提示词里旧的编号标签（如「图片1」「参考视频 1」）
 * 单遍映射到新的编号；已被移除的引用不再连带抹掉文字：
 * - 若标签前已经保留了对应素材文字（如「乔宁护士C01 图片1」），只去掉失效标签并整理多余空格，保持原文字完好；
 * - 若旧提示词里仅有孤立标签（如「图片1」），则回退还原为素材名称文字，避免删图后字也丢了。
 */
export function remapPromptReferences(
    prompt: string,
    previousReferences: CanvasResourceReference[],
    nextReferences: CanvasResourceReference[],
): string {
    if (!prompt) return prompt;
    const activePrev = previousReferences.filter((item) => item.active && item.label);
    const activeNext = nextReferences.filter((item) => item.active && item.label);
    if (!activePrev.length) return prompt;

    const nextLabelByNodeId = new Map(activeNext.map((item) => [item.nodeId, item.label]));
    const prevByLabel = new Map(activePrev.map((item) => [item.label, item]));
    const replacements = new Map<string, string | null>();
    for (const prev of activePrev) {
        const nextLabel = nextLabelByNodeId.get(prev.nodeId) ?? null;
        if (nextLabel !== prev.label) replacements.set(prev.label, nextLabel);
    }
    if (!replacements.size) return prompt;

    const labels = Array.from(new Set(activePrev.map((item) => item.label))).sort((a, b) => b.length - a.length);
    const pattern = new RegExp(
        labels.map((label) => `${escapeRegExp(label)}${/\d$/.test(label) ? "(?!\\d)" : ""}`).join("|"),
        "g",
    );

    let out = "";
    let lastIndex = 0;

    for (const match of prompt.matchAll(pattern)) {
        if (match.index === undefined) continue;
        const start = match.index;
        if (start < lastIndex) continue;
        const matched = match[0];
        const end = start + matched.length;
        out += prompt.slice(lastIndex, start);

        if (!replacements.has(matched)) {
            out += matched;
            lastIndex = end;
            continue;
        }

        const replacement = replacements.get(matched);
        if (replacement !== null && replacement !== undefined) {
            out += replacement;
            lastIndex = end;
            continue;
        }

        const prevRef = prevByLabel.get(matched);
        const rawTitle = (prevRef?.title || "").trim();
        const fallbackName = meaningfulAssetDisplayName(rawTitle, matched);
        const alreadyPresent =
            (fallbackName && endsWithDisplayName(out, fallbackName)) ||
            (rawTitle && endsWithDisplayName(out, rawTitle));
        if (fallbackName && !alreadyPresent) {
            out += fallbackName;
            lastIndex = end;
            continue;
        }

        // 前文已保留对应文字（或无可用名称）：只清理失效引用标签并顺手收掉多余空格。
        const stripped = stripRemovedTokenSpaces(out, prompt, end);
        out = stripped.out;
        lastIndex = stripped.nextIndex;
    }

    out += prompt.slice(lastIndex);
    return out;
}

/**
 * 配置节点使用 `@[node:id]` 令牌：当引用的素材节点被删除或断开连线时，
 * 清理失效令牌并保持原文字不丢失（若前文已有同名文字则只去令牌，否则还原素材名称）。
 */
export function reconcileConfigComposerReferences(
    composerContent: string,
    previousInputNodes: CanvasNodeData[],
    nextInputNodes: CanvasNodeData[],
): string {
    if (!composerContent || !composerContent.includes("@[node:")) return composerContent;
    const prevById = new Map(previousInputNodes.map((node) => [node.id, node]));
    const nextIds = new Set(nextInputNodes.map((node) => node.id));
    let hasRemoved = false;
    for (const prev of previousInputNodes) {
        if (!nextIds.has(prev.id)) {
            hasRemoved = true;
            break;
        }
    }
    if (!hasRemoved) return composerContent;

    let out = "";
    let lastIndex = 0;

    for (const match of composerContent.matchAll(CONFIG_NODE_TOKEN_PATTERN)) {
        if (match.index === undefined) continue;
        const start = match.index;
        if (start < lastIndex) continue;
        const refNodeId = match[1];
        const end = start + match[0].length;
        out += composerContent.slice(lastIndex, start);

        if (nextIds.has(refNodeId) || !prevById.has(refNodeId)) {
            out += match[0];
            lastIndex = end;
            continue;
        }

        const prevRefNode = prevById.get(refNodeId);
        const rawTitle = (prevRefNode?.title || "").trim();
        const fallbackName = meaningfulAssetDisplayName(rawTitle, "");
        const alreadyPresent =
            (fallbackName && endsWithDisplayName(out, fallbackName)) ||
            (rawTitle && endsWithDisplayName(out, rawTitle));
        if (fallbackName && !alreadyPresent) {
            out += fallbackName;
            lastIndex = end;
            continue;
        }

        const stripped = stripRemovedTokenSpaces(out, composerContent, end);
        out = stripped.out;
        lastIndex = stripped.nextIndex;
    }

    out += composerContent.slice(lastIndex);
    return out;
}

function stripRemovedTokenSpaces(out: string, source: string, end: number) {
    const isSpace = (ch: string) => ch === " " || ch === "\u00A0";
    const isBoundaryOrCjkPunct = (ch: string) => !ch || /[\s，。！？、；：（）【】《》“”‘’,.!?;:()\[\]]/.test(ch);
    const isClosingOrTrailingPunct = (ch: string) => !ch || ch === "\n" || /[，。！？、；：（）【】《》“”‘’,.!?;:)\]]/.test(ch);
    const prevChar = out[out.length - 1] || "";
    const nextChar = source[end] || "";
    if (isSpace(nextChar) && (!out || isBoundaryOrCjkPunct(prevChar))) {
        return { out, nextIndex: end + 1 };
    }
    if (out.length > 0 && isSpace(prevChar) && isClosingOrTrailingPunct(nextChar)) {
        return { out: out.slice(0, -1), nextIndex: end };
    }
    if (out.length > 0 && isSpace(prevChar) && isSpace(nextChar)) {
        return { out, nextIndex: end + 1 };
    }
    return { out, nextIndex: end };
}

/**
 * 节点连线/分组关系变化时，同步重写受影响节点提示词里的引用编号与配置节点的失效引用令牌。
 */
export function reconcileNodePromptsOnReferenceChange(
    prevNodes: CanvasNodeData[],
    prevConnections: CanvasConnection[],
    nextNodes: CanvasNodeData[],
    nextConnections: CanvasConnection[],
): CanvasNodeData[] {
    const prevNodeById = new Map(prevNodes.map((node) => [node.id, node]));
    let changed = false;

    const updatedNodes = nextNodes.map((node) => {
        const prevNode = prevNodeById.get(node.id);
        if (!prevNode) return node;

        if (node.type === CanvasNodeType.Config) {
            const composerContent = node.metadata?.composerContent;
            if (!composerContent || !composerContent.includes("@[node:")) return node;
            const prevInputs = getContextInputNodes(prevNode.id, prevNodes, prevConnections);
            if (!prevInputs.length) return node;
            const nextInputs = getContextInputNodes(node.id, nextNodes, nextConnections);
            const remapped = reconcileConfigComposerReferences(composerContent, prevInputs, nextInputs);
            if (remapped === composerContent) return node;
            changed = true;
            return { ...node, metadata: { ...node.metadata, composerContent: remapped } };
        }

        const isTextNode = node.type === CanvasNodeType.Text;
        const meta = node.metadata;
        const hasPrompt = typeof meta?.prompt === "string" && meta.prompt.length > 0;
        const hasComposer = typeof meta?.composerContent === "string" && meta.composerContent.length > 0;
        const hasTextContent = isTextNode && typeof meta?.content === "string" && meta.content.length > 0;
        const hasTexts = isTextNode && Array.isArray(meta?.texts) && meta.texts.some((item) => Boolean(item.content));
        if (!hasPrompt && !hasComposer && !hasTextContent && !hasTexts) return node;

        const prevRefs = buildNodeMentionReferences(prevNode, prevNodes, prevConnections);
        if (!prevRefs.length) return node;
        const nextRefs = buildNodeMentionReferences(node, nextNodes, nextConnections);

        let nodeChanged = false;
        const nextMeta = { ...meta };

        if (hasPrompt && meta?.prompt) {
            const remapped = remapPromptReferences(meta.prompt, prevRefs, nextRefs);
            if (remapped !== meta.prompt) {
                nextMeta.prompt = remapped;
                nodeChanged = true;
            }
        }
        if (hasComposer && meta?.composerContent) {
            const remapped = remapPromptReferences(meta.composerContent, prevRefs, nextRefs);
            if (remapped !== meta.composerContent) {
                nextMeta.composerContent = remapped;
                nodeChanged = true;
            }
        }
        if (hasTextContent && meta?.content) {
            const remapped = remapPromptReferences(meta.content, prevRefs, nextRefs);
            if (remapped !== meta.content) {
                nextMeta.content = remapped;
                nodeChanged = true;
            }
        }
        if (hasTexts && Array.isArray(meta?.texts)) {
            let textsChanged = false;
            const nextTexts = meta.texts.map((item) => {
                if (!item.content) return item;
                const remapped = remapPromptReferences(item.content, prevRefs, nextRefs);
                if (remapped !== item.content) {
                    textsChanged = true;
                    return { ...item, content: remapped };
                }
                return item;
            });
            if (textsChanged) {
                nextMeta.texts = nextTexts;
                nodeChanged = true;
            }
        }

        if (!nodeChanged) return node;
        changed = true;
        return { ...node, metadata: nextMeta };
    });

    return changed ? updatedNodes : nextNodes;
}

function escapeRegExp(value: string) {
    return value.replace(/[.*+?^${}()|[\]\\]/g, "\\$&");
}
