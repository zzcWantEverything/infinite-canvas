import { nanoid } from "nanoid";

import { NODE_DEFAULT_SIZE } from "@/constant/canvas";
import { clampSecondsToModel, defaultVideoRatioForModel, defaultVideoSecondsForModel, videoModelCapability, videoModelDefaultResolution } from "@/config/video-models";
import { getGroupWrapRect, GROUP_WRAP_PADDING, GROUP_WRAP_TOP_PADDING, nodeBounds } from "@/lib/canvas/canvas-node-geometry";
import { nodeSizeFromRatio } from "@/lib/canvas/canvas-node-size";
import { analyzePromptAutoMentions, applyAutoMentionReplacements, type AutoMentionAnalysis, type AutoMentionCandidate } from "@/lib/canvas/canvas-prompt-auto-mention";
import { buildNodeMentionReferences } from "@/lib/canvas/canvas-resource-references";
import { computeVideoSize } from "@/lib/media-size";
import { CanvasNodeType, type CanvasConnection, type CanvasNodeData, type Position } from "@/types/canvas";

export type ParsedStoryboardSegment = {
    /** 1-based index in the parsed markdown file. */
    index: number;
    /** Section heading from the markdown (e.g. "剧情1｜制止喂养并留存奶瓶"). */
    heading: string;
    /** Fallback sequential title ("分镜1", "分镜2", ...). */
    shortTitle: string;
    /** Exact prompt body extracted from the markdown block. */
    rawPrompt: string;
    /** Optional ratio detected from header metadata (e.g. "9:16"). */
    ratio?: string;
    /** Optional duration (seconds) detected from header metadata (e.g. 15). */
    seconds?: number;
    /** Optional model hint detected from header metadata. */
    modelHint?: string;
};

export type ParsedStoryboardDocument = {
    documentTitle: string;
    segments: ParsedStoryboardSegment[];
};

export type StoryboardMentionAssetSummary = {
    mentionKey: string;
    displayName: string;
    candidates: AutoMentionCandidate[];
    isDuplicate: boolean;
    segmentCount: number;
};

export type StoryboardUnmatchedAssetSummary = {
    name: string;
    segmentCount: number;
    firstSegmentIndex: number;
};

export type StoryboardMentionSummary = {
    perSegment: AutoMentionAnalysis[];
    matchedAssets: StoryboardMentionAssetSummary[];
    duplicateAssets: StoryboardMentionAssetSummary[];
    unmatchedAssets: StoryboardUnmatchedAssetSummary[];
    totalMatchedOccurrences: number;
};

export type StoryboardTitleMode = "heading" | "sequence";

export type StoryboardImportOptions = {
    groupTitle: string;
    segments: ParsedStoryboardSegment[];
    existingNodes: CanvasNodeData[];
    existingConnections: CanvasConnection[];
    selectedNodeIdByKey?: Record<string, string>;
    columns?: number;
    titleMode?: StoryboardTitleMode;
    defaultVideoModel?: string;
    defaultVquality?: string;
    videoSize?: string;
    videoSeconds?: string;
    videoGenerateAudio?: string;
    videoWatermark?: string;
    videoMode?: string;
    viewportCenter: Position;
};

export type StoryboardImportResult = {
    groupNode: CanvasNodeData;
    videoNodes: CanvasNodeData[];
    connections: CanvasConnection[];
    totalConnectedEdges: number;
    matchedSegmentCount: number;
    unmatchedMentionCount: number;
};

const SUPPORTED_RATIOS = new Set(["9:16", "16:9", "3:4", "4:3", "1:1", "21:9"]);
const HEADING_RE = /^#{2,3}\s+(.+?)\s*$/;
const FENCE_OPEN_RE = /^```([a-zA-Z0-9_-]*)\s*$/;
const FENCE_CLOSE_RE = /^```\s*$/;
const H1_RE = /^#\s+(.+?)\s*$/;
const MODEL_META_RE = /模型[：:]\s*([^｜|\n】\]]+)/;
const DURATION_META_RE = /(?:生成时长|时长)[：:][^\d\n]*?(\d{1,2})\s*秒/;
const RATIO_META_RE = /画幅[：:]\s*(9:16|16:9|3:4|4:3|1:1|21:9)/;
const DECLARED_ASSETS_LINE_RE = /^\[(?:出镜角色[^\]]*|参考素材[^\]]*)\]\s*(.+)$/m;
const DECLARED_MENTION_TOKEN_RE = /@([^\s@，。！？、；：（）【】《》“”‘’,.!?;:()\[\]{}｜|]+)/g;

function normalizeUnmatchedNames(rawPrompt: string, unmatchedNames: string[]): string[] {
    if (!unmatchedNames.length) return [];
    const declaredLine = DECLARED_ASSETS_LINE_RE.exec(rawPrompt);
    const declaredTokens: string[] = [];
    if (declaredLine) {
        for (const match of declaredLine[1].matchAll(DECLARED_MENTION_TOKEN_RE)) {
            const token = match[1].trim();
            if (token) declaredTokens.push(token);
        }
    }

    // Put shorter / explicitly declared asset names first so longer narrative fragments
    // like `乔宁护士C01冲过去` collapse cleanly into `乔宁护士C01`.
    const declaredLower = new Set(declaredTokens.map((t) => t.toLowerCase()));
    const ordered = [...unmatchedNames].sort((a, b) => {
        const aDecl = declaredLower.has(a.toLowerCase()) ? 0 : 1;
        const bDecl = declaredLower.has(b.toLowerCase()) ? 0 : 1;
        if (aDecl !== bDecl) return aDecl - bDecl;
        return a.length - b.length;
    });

    const kept: string[] = [];
    const keptLower: string[] = [];
    for (const candidate of ordered) {
        const lower = candidate.toLowerCase();
        if (keptLower.some((base) => lower === base || lower.startsWith(base))) {
            continue;
        }
        kept.push(candidate);
        keptLower.push(lower);
    }
    return kept;
}

const GRID_COL_GAP = 48;
const GRID_ROW_GAP = 88;
const CANVAS_RIGHT_MARGIN = 160;

function stripFileExtension(fileName?: string): string {
    const trimmed = (fileName || "").trim();
    if (!trimmed) return "";
    return trimmed.replace(/\.(?:md|markdown|txt)$/i, "").trim();
}

function parseSegmentMetadata(rawPrompt: string): { ratio?: string; seconds?: number; modelHint?: string } {
    // Only inspect the header lines of each segment so dialogue mentioning "15秒" doesn't override metadata.
    const headerSlice = rawPrompt.split(/\r?\n/).slice(0, 8).join("\n");
    const modelMatch = MODEL_META_RE.exec(headerSlice);
    const durationMatch = DURATION_META_RE.exec(headerSlice);
    const ratioMatch = RATIO_META_RE.exec(headerSlice);

    const parsedSeconds = durationMatch ? Number(durationMatch[1]) : NaN;
    const seconds = Number.isInteger(parsedSeconds) && parsedSeconds >= 1 && parsedSeconds <= 60 ? parsedSeconds : undefined;
    const ratio = ratioMatch && SUPPORTED_RATIOS.has(ratioMatch[1]) ? ratioMatch[1] : undefined;
    const modelHint = modelMatch ? modelMatch[1].trim() : undefined;

    return { ratio, seconds, modelHint };
}

function firstNonEmptyLine(text: string): string {
    for (const line of text.split(/\r?\n/)) {
        const trimmed = line.trim();
        if (trimmed) return trimmed;
    }
    return "";
}

function makeSegment(index: number, heading: string, rawPrompt: string): ParsedStoryboardSegment {
    const cleanedPrompt = rawPrompt.trim();
    const cleanedHeading = heading.trim() || firstNonEmptyLine(cleanedPrompt).slice(0, 48) || `分镜${index}`;
    const meta = parseSegmentMetadata(cleanedPrompt);
    return {
        index,
        heading: cleanedHeading,
        shortTitle: `分镜${index}`,
        rawPrompt: cleanedPrompt,
        ...meta,
    };
}

/**
 * 解析固定格式的分镜 Markdown 文件：
 * - 优先按 `## 标题` + 下方代码块（```text ... ```）逐段提取，完整保留提示词原文；
 * - 若文件有 `## 标题` 但未使用代码块，则取各标题下的正文；
 * - 若文件无 `## 标题`，则按所有代码块依次提取。
 */
export function parseStoryboardMarkdown(content: string, fileName?: string): ParsedStoryboardDocument {
    const normalized = content.replace(/^\uFEFF/, "").replace(/\r\n?/g, "\n");
    const lines = normalized.split("\n");

    let documentTitle = "";
    for (const line of lines) {
        const h1 = H1_RE.exec(line);
        if (h1) {
            documentTitle = h1[1].trim();
            break;
        }
    }
    if (!documentTitle) {
        documentTitle = stripFileExtension(fileName) || "分镜导入";
    }

    type RawSection = { heading: string; blocks: string[]; bodyLines: string[] };
    const sections: RawSection[] = [];
    const looseBlocks: string[] = [];

    let currentSection: RawSection | null = null;
    let inFence = false;
    let fenceLines: string[] = [];

    for (const line of lines) {
        if (inFence) {
            if (FENCE_CLOSE_RE.test(line)) {
                const block = fenceLines.join("\n").trim();
                if (block) {
                    if (currentSection) currentSection.blocks.push(block);
                    else looseBlocks.push(block);
                }
                inFence = false;
                fenceLines = [];
            } else {
                fenceLines.push(line);
            }
            continue;
        }

        const headingMatch = HEADING_RE.exec(line);
        if (headingMatch) {
            currentSection = { heading: headingMatch[1].trim(), blocks: [], bodyLines: [] };
            sections.push(currentSection);
            continue;
        }

        if (FENCE_OPEN_RE.test(line)) {
            inFence = true;
            fenceLines = [];
            continue;
        }

        if (currentSection) {
            currentSection.bodyLines.push(line);
        }
    }

    // Tolerate an unclosed trailing code fence at EOF.
    if (inFence && fenceLines.length) {
        const block = fenceLines.join("\n").trim();
        if (block) {
            if (currentSection) currentSection.blocks.push(block);
            else looseBlocks.push(block);
        }
    }

    const segments: ParsedStoryboardSegment[] = [];
    const hasFencedSections = sections.some((section) => section.blocks.length > 0);

    if (hasFencedSections) {
        for (const section of sections) {
            if (!section.blocks.length) continue;
            section.blocks.forEach((block, blockIdx) => {
                const heading = section.blocks.length > 1 ? `${section.heading}-${blockIdx + 1}` : section.heading;
                segments.push(makeSegment(segments.length + 1, heading, block));
            });
        }
    } else if (sections.length > 0) {
        for (const section of sections) {
            const body = section.bodyLines.join("\n").trim();
            if (!body) continue;
            segments.push(makeSegment(segments.length + 1, section.heading, body));
        }
    } else if (looseBlocks.length > 0) {
        for (const block of looseBlocks) {
            segments.push(makeSegment(segments.length + 1, "", block));
        }
    }

    return { documentTitle, segments };
}

/**
 * 批量分析所有分镜里的 `@素材名`，汇总已匹配、重名和未在画布中找到的素材。
 */
export function analyzeStoryboardMentions(
    segments: ParsedStoryboardSegment[],
    canvasNodes: CanvasNodeData[],
): StoryboardMentionSummary {
    const perSegment: AutoMentionAnalysis[] = [];
    const matchedMap = new Map<string, StoryboardMentionAssetSummary>();
    const unmatchedMap = new Map<string, StoryboardUnmatchedAssetSummary>();
    let totalMatchedOccurrences = 0;

    for (const segment of segments) {
        const analysis = analyzePromptAutoMentions(segment.rawPrompt, "", canvasNodes, []);
        const cleanedUnmatched = normalizeUnmatchedNames(segment.rawPrompt, analysis.unmatchedNames);
        perSegment.push(
            cleanedUnmatched.length === analysis.unmatchedNames.length
                ? analysis
                : { ...analysis, unmatchedNames: cleanedUnmatched },
        );
        totalMatchedOccurrences += analysis.spans.length;

        for (const group of analysis.groups) {
            const existing = matchedMap.get(group.mentionKey);
            if (existing) {
                existing.segmentCount += 1;
            } else {
                matchedMap.set(group.mentionKey, {
                    mentionKey: group.mentionKey,
                    displayName: group.displayName,
                    candidates: group.candidates,
                    isDuplicate: group.isDuplicate,
                    segmentCount: 1,
                });
            }
        }

        for (const name of cleanedUnmatched) {
            const key = name.toLowerCase();
            const existing = unmatchedMap.get(key);
            if (existing) {
                existing.segmentCount += 1;
            } else {
                unmatchedMap.set(key, {
                    name,
                    segmentCount: 1,
                    firstSegmentIndex: segment.index,
                });
            }
        }
    }

    const matchedAssets = Array.from(matchedMap.values()).sort((a, b) => b.segmentCount - a.segmentCount);
    const duplicateAssets = matchedAssets.filter((item) => item.isDuplicate);
    const unmatchedAssets = Array.from(unmatchedMap.values()).sort((a, b) => b.segmentCount - a.segmentCount);

    return {
        perSegment,
        matchedAssets,
        duplicateAssets,
        unmatchedAssets,
        totalMatchedOccurrences,
    };
}

/**
 * 根据解析结果批量构建排列整齐、互不遮挡的视频节点、所属分组以及自动素材连线，
 * 并把每个视频节点提示词里的 `@素材名` 精确替换为对应的画布引用标签（如 `图片1`、`图片2`）。
 */
export function buildStoryboardImportBatch(options: StoryboardImportOptions): StoryboardImportResult {
    const {
        groupTitle,
        segments,
        existingNodes,
        existingConnections,
        selectedNodeIdByKey = {},
        titleMode = "heading",
        defaultVideoModel = "",
        defaultVquality = "720",
        videoSize,
        videoSeconds,
        videoGenerateAudio,
        videoWatermark,
        videoMode,
        viewportCenter,
    } = options;

    const cols = Math.max(1, Math.min(20, Math.floor(options.columns || 10)));
    const videoSpec = NODE_DEFAULT_SIZE[CanvasNodeType.Video];
    const bareModel = defaultVideoModel.includes("::")
        ? defaultVideoModel.slice(defaultVideoModel.lastIndexOf("::") + 2)
        : defaultVideoModel;
    const capability = bareModel ? videoModelCapability(bareModel) : null;
    const preferredResolution = defaultVquality || (bareModel ? videoModelDefaultResolution(bareModel) : undefined) || "720";
    const fallbackRatio = bareModel ? defaultVideoRatioForModel(bareModel) : "9:16";
    const fallbackSeconds = bareModel ? defaultVideoSecondsForModel(bareModel) : "30";

    const prepared = segments.map((segment) => {
        const requestedRatio = segment.ratio && (!capability?.ratios.length || capability.ratios.includes(segment.ratio))
            ? segment.ratio
            : fallbackRatio;
        const size = videoSize || computeVideoSize(preferredResolution, requestedRatio);
        const box = nodeSizeFromRatio(size, videoSpec.width, videoSpec.height) || { width: videoSpec.width, height: videoSpec.height };
        const rawSeconds = videoSeconds || (segment.seconds !== undefined ? String(segment.seconds) : fallbackSeconds);
        const seconds = bareModel ? clampSecondsToModel(bareModel, rawSeconds) : rawSeconds;
        const analysis = analyzePromptAutoMentions(segment.rawPrompt, "", existingNodes, []);
        return { segment, size, box, seconds, analysis };
    });

    const rowCount = Math.ceil(prepared.length / cols);
    const colWidths = new Array<number>(Math.min(cols, prepared.length)).fill(videoSpec.width);
    const rowHeights = new Array<number>(rowCount).fill(videoSpec.height);

    prepared.forEach((item, idx) => {
        const row = Math.floor(idx / cols);
        const col = idx % cols;
        colWidths[col] = Math.max(colWidths[col], item.box.width);
        rowHeights[row] = Math.max(rowHeights[row], item.box.height);
    });

    const colOffsets: number[] = [];
    let cursorX = 0;
    for (let c = 0; c < colWidths.length; c++) {
        colOffsets.push(cursorX);
        cursorX += colWidths[c] + GRID_COL_GAP;
    }
    const totalGridWidth = Math.max(0, cursorX - GRID_COL_GAP);

    const rowOffsets: number[] = [];
    let cursorY = 0;
    for (let r = 0; r < rowHeights.length; r++) {
        rowOffsets.push(cursorY);
        cursorY += rowHeights[r] + GRID_ROW_GAP;
    }
    const totalGridHeight = Math.max(0, cursorY - GRID_ROW_GAP);

    let originX: number;
    let originY: number;
    if (existingNodes.length > 0) {
        const bounds = nodeBounds(existingNodes);
        originX = Math.round(bounds.right + CANVAS_RIGHT_MARGIN + GROUP_WRAP_PADDING);
        originY = Math.round(bounds.top + GROUP_WRAP_TOP_PADDING);
    } else {
        originX = Math.round(viewportCenter.x - totalGridWidth / 2);
        originY = Math.round(viewportCenter.y - Math.min(totalGridHeight, 900) / 2);
    }

    const batchTimestamp = Date.now();
    const groupId = `${CanvasNodeType.Group}-${batchTimestamp}-${nanoid(6)}`;
    const videoNodes: CanvasNodeData[] = [];
    const createdConnections: CanvasConnection[] = [];
    let matchedSegmentCount = 0;
    let unmatchedMentionCount = 0;

    prepared.forEach((item, idx) => {
        const row = Math.floor(idx / cols);
        const col = idx % cols;
        const nodeId = `${CanvasNodeType.Video}-${batchTimestamp + idx + 1}-${nanoid(6)}`;
        const title = titleMode === "sequence" ? item.segment.shortTitle : item.segment.heading;

        const orderedSourceIds: string[] = [];
        const resolvedSelectedByKey: Record<string, string> = { ...selectedNodeIdByKey };
        for (const group of item.analysis.groups) {
            const targetId =
                selectedNodeIdByKey[group.mentionKey] ||
                (group.candidates.length > 0 ? group.candidates[0].nodeId : "");
            if (targetId) {
                resolvedSelectedByKey[group.mentionKey] = targetId;
                if (!orderedSourceIds.includes(targetId)) {
                    orderedSourceIds.push(targetId);
                }
            }
        }

        const nodeConnections: CanvasConnection[] = orderedSourceIds.map((fromNodeId) => ({
            id: nanoid(),
            fromNodeId,
            toNodeId: nodeId,
        }));

        const draftNode: CanvasNodeData = {
            id: nodeId,
            type: CanvasNodeType.Video,
            title,
            position: {
                x: originX + colOffsets[col],
                y: originY + rowOffsets[row],
            },
            width: item.box.width,
            height: item.box.height,
            metadata: {
                status: "idle",
                prompt: item.segment.rawPrompt,
                size: item.size,
                vquality: preferredResolution,
                seconds: item.seconds,
                groupId,
                ...(defaultVideoModel ? { model: defaultVideoModel } : {}),
                ...(videoGenerateAudio !== undefined ? { generateAudio: videoGenerateAudio } : {}),
                ...(videoWatermark !== undefined ? { watermark: videoWatermark } : {}),
                ...(videoMode !== undefined ? { videoMode } : {}),
            },
        };

        let finalPrompt = item.segment.rawPrompt;
        if (orderedSourceIds.length > 0) {
            matchedSegmentCount += 1;
            const refs = buildNodeMentionReferences(
                draftNode,
                [...existingNodes, draftNode],
                [...existingConnections, ...nodeConnections],
            );
            const replacementByNodeId = new Map(refs.map((ref) => [ref.nodeId, ref.label]));
            finalPrompt = applyAutoMentionReplacements(
                item.segment.rawPrompt,
                item.analysis.spans,
                resolvedSelectedByKey,
                replacementByNodeId,
            );
        }
        unmatchedMentionCount += normalizeUnmatchedNames(item.segment.rawPrompt, item.analysis.unmatchedNames).length;

        videoNodes.push({
            ...draftNode,
            metadata: {
                ...draftNode.metadata,
                prompt: finalPrompt,
            },
        });
        createdConnections.push(...nodeConnections);
    });

    const wrapRect = getGroupWrapRect(videoNodes);
    const groupNode: CanvasNodeData = {
        id: groupId,
        type: CanvasNodeType.Group,
        title: groupTitle.trim() || "分镜组",
        position: { x: wrapRect.x, y: wrapRect.y },
        width: wrapRect.width,
        height: wrapRect.height,
        metadata: { status: "idle" },
    };

    return {
        groupNode,
        videoNodes,
        connections: createdConnections,
        totalConnectedEdges: createdConnections.length,
        matchedSegmentCount,
        unmatchedMentionCount,
    };
}
