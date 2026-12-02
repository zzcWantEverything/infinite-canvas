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

/**
 * 在引用节点被删除/断开或顺序变化后，把提示词里旧的编号标签（如「图片1」「图片2」）
 * 单遍映射到新的编号；已被移除的引用则从提示词中连同多余空白一并清理，
 * 防止剩余节点补位后语义错位或退化成纯文本标签。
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

    const isSpace = (ch: string) => ch === " " || ch === "\u00A0";
    const isBoundaryOrCjkPunct = (ch: string) => !ch || /[\s，。！？、；：（）【】《》“”‘’,.!?;:()\[\]]/.test(ch);
    const isClosingOrTrailingPunct = (ch: string) => !ch || ch === "\n" || /[，。！？、；：（）【】《》“”‘’,.!?;:)\]]/.test(ch);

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

        // 被移除的引用：顺手收掉相邻多余的一个普通空格（保留换行与标点结构）。
        const prevChar = out[out.length - 1] || "";
        const nextChar = prompt[end] || "";
        if (isSpace(nextChar) && (!out || isBoundaryOrCjkPunct(prevChar))) {
            lastIndex = end + 1;
        } else if (out.length > 0 && isSpace(prevChar) && isClosingOrTrailingPunct(nextChar)) {
            out = out.slice(0, -1);
            lastIndex = end;
        } else if (out.length > 0 && isSpace(prevChar) && isSpace(nextChar)) {
            lastIndex = end + 1;
        } else {
            lastIndex = end;
        }
    }

    out += prompt.slice(lastIndex);
    return out;
}

/**
 * 节点连线/分组关系变化时，同步重写受影响节点提示词里的引用编号。
 * 配置节点已使用稳定的 `@[node:id]` 令牌，不依赖顺序编号，直接跳过。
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
        if (node.type === CanvasNodeType.Config) return node;
        const prevNode = prevNodeById.get(node.id);
        if (!prevNode) return node;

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
