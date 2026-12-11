import {
    buildCanvasResourceReferences,
    endsWithDisplayName,
    getGroupResourceNodes,
    normalizeCanvasAssetName,
    type CanvasResourceKind,
    type CanvasResourceReference,
} from "@/lib/canvas/canvas-resource-references";
import { CanvasNodeType, type CanvasNodeData } from "@/types/canvas";

export { normalizeCanvasAssetName };

export type AutoMentionCandidate = {
    nodeId: string;
    kind: CanvasResourceKind;
    title: string;
    normalizedTitle: string;
    previewUrl?: string;
    storageKey?: string;
    text?: string;
    naturalWidth?: number;
    naturalHeight?: number;
    alreadyConnected: boolean;
    /** 同名候选在画布中的序号（1-based），便于重名时区分。 */
    canvasOrder: number;
};

export type AutoMentionSpan = {
    start: number;
    end: number;
    rawText: string;
    mentionKey: string;
    displayName: string;
    candidates: AutoMentionCandidate[];
};

export type AutoMentionGroup = {
    mentionKey: string;
    displayName: string;
    candidates: AutoMentionCandidate[];
    occurrences: number;
    isDuplicate: boolean;
};

export type AutoMentionAnalysis = {
    spans: AutoMentionSpan[];
    groups: AutoMentionGroup[];
    uniqueGroups: AutoMentionGroup[];
    duplicateGroups: AutoMentionGroup[];
    unmatchedNames: string[];
    hasActionable: boolean;
    signature: string;
};

const CONFIG_TOKEN_PREFIX = "@[node:";
const ASCII_WORD_CHAR = /[A-Za-z0-9_]/;
const EMAIL_LOCAL_PREV_CHAR = /[A-Za-z0-9._-]/;
const UNMATCHED_TOKEN_PATTERN = /^([^\s@，。！？、；：（）【】《》“”‘’,.!?;:()\[\]{}]{1,24})/;

function collectConnectedResourceIds(connectedNodes: CanvasNodeData[], allNodes: CanvasNodeData[]): Set<string> {
    const ids = new Set<string>();
    for (const source of connectedNodes) {
        if (source.type === CanvasNodeType.Group) {
            for (const member of getGroupResourceNodes(source.id, allNodes)) {
                ids.add(member.id);
            }
        } else {
            ids.add(source.id);
        }
    }
    return ids;
}

function buildCandidateIndex(
    currentNodeId: string,
    nodes: CanvasNodeData[],
    connectedNodes: CanvasNodeData[],
): { keys: string[]; byKey: Map<string, AutoMentionCandidate[]> } {
    const connectedIds = collectConnectedResourceIds(connectedNodes, nodes);
    const nodeById = new Map(nodes.map((node) => [node.id, node]));
    const resources = buildCanvasResourceReferences(nodes.filter((node) => node.id !== currentNodeId));

    const byKey = new Map<string, AutoMentionCandidate[]>();
    const addToKey = (key: string, candidate: AutoMentionCandidate) => {
        if (!key) return;
        const list = byKey.get(key);
        if (!list) {
            byKey.set(key, [candidate]);
            return;
        }
        if (!list.some((item) => item.nodeId === candidate.nodeId)) {
            list.push(candidate);
        }
    };

    resources.forEach((ref: CanvasResourceReference, idx: number) => {
        const node = nodeById.get(ref.nodeId);
        if (!node) return;
        const rawTitle = (node.title || "").trim();
        if (!rawTitle) return;
        const normalizedTitle = normalizeCanvasAssetName(rawTitle);
        if (!normalizedTitle) return;

        const candidate: AutoMentionCandidate = {
            nodeId: node.id,
            kind: ref.kind,
            title: rawTitle,
            normalizedTitle,
            previewUrl: ref.previewUrl,
            storageKey: node.metadata?.storageKey,
            text: ref.text,
            naturalWidth: node.metadata?.naturalWidth,
            naturalHeight: node.metadata?.naturalHeight,
            alreadyConnected: connectedIds.has(node.id),
            canvasOrder: idx + 1,
        };

        const normKey = normalizedTitle.toLowerCase();
        const rawKey = rawTitle.toLowerCase();
        addToKey(normKey, candidate);
        if (rawKey !== normKey) {
            addToKey(rawKey, candidate);
        }
    });

    // 长名称优先匹配，避免 `@李时珍三视图` 被 `@李时珍` 提前截断。
    const keys = Array.from(byKey.keys()).sort((a, b) => b.length - a.length);
    return { keys, byKey };
}

/**
 * 扫描提示词中的 `@素材名`（仅匹配当前画布已有素材节点）。
 * - 自动忽略 `@[node:...]` 令牌与邮箱地址中的 `@`；
 * - 同名多个节点归入 `duplicateGroups`，供 UI 显式提示并让用户选择。
 */
export function analyzePromptAutoMentions(
    prompt: string,
    currentNodeId: string,
    nodes: CanvasNodeData[],
    connectedNodes: CanvasNodeData[],
): AutoMentionAnalysis {
    if (!prompt || !prompt.includes("@")) {
        return {
            spans: [],
            groups: [],
            uniqueGroups: [],
            duplicateGroups: [],
            unmatchedNames: [],
            hasActionable: false,
            signature: "",
        };
    }

    const { keys, byKey } = buildCandidateIndex(currentNodeId, nodes, connectedNodes);
    const spans: AutoMentionSpan[] = [];
    const unmatchedSet = new Set<string>();
    const unmatchedNames: string[] = [];

    for (let i = 0; i < prompt.length; i++) {
        if (prompt[i] !== "@") continue;

        // 跳过配置节点已序列化的 `@[node:xxx]` 令牌。
        if (prompt.startsWith(CONFIG_TOKEN_PREFIX, i)) {
            const closeIdx = prompt.indexOf("]", i + CONFIG_TOKEN_PREFIX.length);
            if (closeIdx > i) {
                i = closeIdx;
                continue;
            }
        }

        // 跳过邮箱（例如 foo@bar.com）。
        if (i > 0 && EMAIL_LOCAL_PREV_CHAR.test(prompt[i - 1])) continue;

        const rest = prompt.slice(i + 1);
        if (!rest) continue;

        let matchedKey: string | null = null;
        for (const key of keys) {
            if (rest.length < key.length) continue;
            if (rest.slice(0, key.length).toLowerCase() !== key) continue;
            // 若名称以 ASCII 字母/数字结尾，要求后面不能紧接 ASCII 字母/数字，避免 @cat 误命中 @category。
            const lastChar = key[key.length - 1];
            const nextChar = rest[key.length] || "";
            if (ASCII_WORD_CHAR.test(lastChar) && nextChar && ASCII_WORD_CHAR.test(nextChar)) {
                continue;
            }
            matchedKey = key;
            break;
        }

        if (matchedKey) {
            const candidates = byKey.get(matchedKey) || [];
            const end = i + 1 + matchedKey.length;
            spans.push({
                start: i,
                end,
                rawText: prompt.slice(i, end),
                mentionKey: matchedKey,
                displayName: prompt.slice(i + 1, end),
                candidates,
            });
            i = end - 1;
            continue;
        }

        const unmatchedMatch = UNMATCHED_TOKEN_PATTERN.exec(rest);
        if (unmatchedMatch) {
            const token = unmatchedMatch[1];
            const lower = token.toLowerCase();
            if (!unmatchedSet.has(lower)) {
                unmatchedSet.add(lower);
                unmatchedNames.push(token);
            }
        }
    }

    const groupMap = new Map<string, AutoMentionGroup>();
    for (const span of spans) {
        const existing = groupMap.get(span.mentionKey);
        if (existing) {
            existing.occurrences += 1;
        } else {
            groupMap.set(span.mentionKey, {
                mentionKey: span.mentionKey,
                displayName: span.displayName,
                candidates: span.candidates,
                occurrences: 1,
                isDuplicate: span.candidates.length > 1,
            });
        }
    }

    const groups = Array.from(groupMap.values());
    const uniqueGroups = groups.filter((group) => !group.isDuplicate);
    const duplicateGroups = groups.filter((group) => group.isDuplicate);
    const hasActionable = groups.length > 0;

    const signature = hasActionable
        ? groups
              .map((g) => `${g.mentionKey}:${g.candidates.map((c) => `${c.nodeId}${c.alreadyConnected ? "*" : ""}`).join(",")}`)
              .join("|")
        : "";

    return {
        spans,
        groups,
        uniqueGroups,
        duplicateGroups,
        unmatchedNames,
        hasActionable,
        signature,
    };
}

/**
 * 按用户确认的映射表把提示词里的 `@素材名` 单遍转换为「原文字 + 引用标签」
 * （例如 `@乔宁护士C01` → `乔宁护士C01 图片1` 或 `乔宁护士C01 @[node:id]`）：
 * 既让原文字和图片/视频缩略图同时展示，也在后续删除或断开素材时完整保留原文字。
 */
export function applyAutoMentionReplacements(
    prompt: string,
    spans: AutoMentionSpan[],
    selectedNodeIdByKey: Record<string, string>,
    replacementByNodeId: Map<string, string>,
): string {
    if (!prompt || !spans.length) return prompt;
    const sorted = [...spans].sort((a, b) => a.start - b.start);
    let out = "";
    let lastIndex = 0;

    for (const span of sorted) {
        if (span.start < lastIndex) continue;
        const selectedId =
            selectedNodeIdByKey[span.mentionKey] || (span.candidates.length === 1 ? span.candidates[0].nodeId : "");
        const replacement = selectedId ? replacementByNodeId.get(selectedId) : undefined;

        out += prompt.slice(lastIndex, span.start);
        if (!replacement) {
            out += span.rawText;
        } else {
            const displayText = span.displayName.trim();
            const isSameAsLabel = displayText.toLowerCase() === replacement.trim().toLowerCase();
            if (displayText && !isSameAsLabel && !endsWithDisplayName(out, displayText)) {
                out += `${displayText} ${replacement}`;
            } else {
                const needLeadingSpace = out.length > 0 && !/[\s\u00A0]$/.test(out) && endsWithDisplayName(out, displayText);
                out += needLeadingSpace ? ` ${replacement}` : replacement;
            }
            const nextChar = prompt[span.end] || "";
            // 若替换后的标签以数字结尾（如「图片1」），后面紧跟数字时补一个空格，防止粘连成「图片10」。
            if (/\d$/.test(replacement) && /^\d/.test(nextChar)) {
                out += " ";
            }
        }
        lastIndex = span.end;
    }

    out += prompt.slice(lastIndex);
    return out;
}
