import { useCallback, useEffect, useLayoutEffect, useMemo, useRef, useState } from "react";
import type { ChangeEvent as ReactChangeEvent, DragEvent as ReactDragEvent, MouseEvent as ReactMouseEvent, PointerEvent as ReactPointerEvent } from "react";
import { useNavigate, useParams, useSearchParams } from "react-router-dom";
import { Group, LoaderCircle, MousePointerClick, Square, Video } from "lucide-react";
import { saveAs } from "file-saver";
import { useTranslation } from "react-i18next";

import { downloadTaskImageBlob, isImageTaskFailed, requestEdit, requestGeneration, requestImageQuestion, waitForImageTask } from "@/services/api/image";
import { requestAudioGeneration, storeGeneratedAudio } from "@/services/api/audio";
import { VIDEO_POLL_INTERVAL, createVideoGenerationTask, isVideoMediaPending, isVideoTaskFailed, pollVideoGenerationTask, storeGeneratedVideo, waitForVideoGenerationTask } from "@/services/api/video";
import { defaultConfig, resolveModelForCapability, useConfigStore, useEffectiveConfig } from "@/stores/use-config-store";
import { ensureImagePreview, imageToDataUrl, uploadImage } from "@/services/image-storage";
import { getMediaBlob, resolveMediaUrl, uploadMediaFile, type UploadedFile } from "@/services/file-storage";
import { fetchMediaBlob, extensionFromMimeOrUrl } from "@/services/api/tasks";
import { deleteProjectsFromCloud, ensureProjectLoadedFromCloud, pushProjectKeepalive, pushProjectToCloud, repairProjectMediaKeysByLocalId } from "@/services/canvas-cloud-sync";
import { useCanvasSyncStore } from "@/stores/canvas/use-canvas-sync-store";
import { nanoid } from "nanoid";
import { getDataUrlByteSize, readImageMeta } from "@/lib/image-utils";
import { imageReferenceLabel } from "@/lib/image-reference-prompt";
import { assertCanvasMediaSize } from "@/lib/media-upload-limits";
import { canvasThemes, type CanvasBackgroundMode } from "@/lib/canvas-theme";
import { useAssetStore } from "@/stores/use-asset-store";
import { useThemeStore } from "@/stores/use-theme-store";
import { cropDataUrl, splitDataUrl, upscaleDataUrl } from "@/lib/canvas/canvas-image-data";
import { NODE_MIN_WIDTH, fitNodeSize, nodeSizeByWidth, nodeSizeFromRatio } from "@/lib/canvas/canvas-node-size";
import { captureVideoFrame, type VideoFramePosition } from "@/lib/canvas/canvas-video-frame";
import { App, Button, Modal } from "antd";
import { NODE_DEFAULT_SIZE, getNodeSpec } from "@/constant/canvas";
import { ActiveConnectionPath, ConnectionPath } from "@/components/canvas/canvas-connections";
import { CanvasConfigComposer } from "@/components/canvas/canvas-config-composer";
import { CanvasConfigNodePanel } from "@/components/canvas/canvas-config-node-panel";
import { CanvasNodeContextMenu } from "@/components/canvas/canvas-context-menu";
import { CanvasNodeAngleDialog, type CanvasImageAngleParams } from "@/components/canvas/canvas-node-angle-dialog";
import { CanvasNodeCropDialog, type CanvasImageCropRect } from "@/components/canvas/canvas-node-crop-dialog";
import { CanvasNodeMaskEditDialog, type CanvasImageMaskEditPayload } from "@/components/canvas/canvas-node-mask-edit-dialog";
import { CanvasNodeSplitDialog, type CanvasImageSplitParams } from "@/components/canvas/canvas-node-split-dialog";
import { CanvasNodeUpscaleDialog, type CanvasImageUpscaleParams } from "@/components/canvas/canvas-node-upscale-dialog";
import { buildNodeGenerationContext, buildNodeGenerationInputs, buildNodeResponseMessages, hydrateNodeGenerationContext, type NodeGenerationInput } from "@/components/canvas/canvas-node-generation";
import { CanvasNodeHoverToolbar, CanvasNodeInfoModal } from "@/components/canvas/canvas-node-hover-toolbar";
import { CanvasSelectionToolbar } from "@/components/canvas/canvas-selection-toolbar";
import { InfiniteCanvas } from "@/components/canvas/infinite-canvas";
import { Minimap } from "@/components/canvas/canvas-mini-map";
import { CanvasNode } from "@/components/canvas/canvas-node";
import { CanvasNodePromptPanel, type CanvasNodeGenerationMode } from "@/components/canvas/canvas-node-prompt-panel";
import { CanvasToolbar } from "@/components/canvas/canvas-toolbar";
import { CanvasGroupBatchGenerateModal, type GroupBatchGeneratePayload } from "@/components/canvas/canvas-group-batch-generate-modal";
import { CanvasGroupBatchRenameModal, type GroupBatchRenamePayload } from "@/components/canvas/canvas-group-batch-rename-modal";
import { CanvasStoryboardImportModal, type StoryboardImportConfirmPayload } from "@/components/canvas/canvas-storyboard-import-modal";
import { buildStoryboardImportBatch } from "@/lib/canvas/storyboard-markdown";
import { AssetPickerModal, type InsertAssetPayload } from "@/components/canvas/asset-picker-modal";
import { BatchDownloadModal, type BatchDownloadItem } from "@/components/batch-download-modal";
import { CanvasSidePanel } from "@/components/canvas/canvas-side-panel";
import { CanvasZoomControls } from "@/components/canvas/canvas-zoom-controls";
import { useAgentStore } from "@/stores/use-agent-store";
import { flushCanvasLocalPersistence, useCanvasStore } from "@/stores/canvas/use-canvas-store";
import { useAgentBridge } from "@/pages/canvas/hooks/use-agent-bridge";
import { usePluginHost } from "@/pages/canvas/hooks/use-plugin-host";
import { buildNodeMentionReferences, getGroupResourceNodes, isCanvasReferenceNode, reconcileNodePromptsOnReferenceChange, type CanvasResourceReference } from "@/lib/canvas/canvas-resource-references";
import { BATCH_DROP_COL_GAP, layoutBatchNodesGrid } from "@/lib/canvas/canvas-batch-layout";
import { exportCanvasProjects } from "@/lib/canvas/canvas-export";
import { applyNodeConfigPatch, audioMetadata, buildAudioGenerationMetadata, buildImageGenerationMetadata, createCanvasNode, imageMetadata, isDefaultVideoNodeTitle, nextVideoStoryboardTitle, videoMetadata } from "@/lib/canvas/canvas-node-factory";
import { applyGroupSelection, applyUngroupSelection, canGroupSelectedNodes, canUngroupSelectedNodes, collectGroupMemberNodes, findContainingGroupId, findGroupDropTarget, getConnectionTargetAnchor, getGroupWrapRect, normalizeConnection, snapNodesIntoGroup } from "@/lib/canvas/canvas-node-geometry";
import {
    audioExtension,
    buildAngleLabel,
    buildAnglePrompt,
    buildGenerationConfig,
    findRetrySourceNode,
    generationReferenceUrls,
    getGenerationCount,
    getInputSummary,
    hasResumableImageTask,
    hasResumableVideoTask,
    hydrateAssistantImages,
    hydrateCanvasImages,
    imageExtension,
    isAudioFile,
    isGenerationCanceled,
    resetInterruptedGeneration,
    resolveMetadataReferences,
    sourceNodeReferenceImages,
} from "@/lib/canvas/canvas-generation-helpers";
import { getNodeDefinition, isBuiltinNodeType as isBuiltinType, useNodeRegistryVersion } from "@/lib/canvas/node-registry";
import { formatContentSafetyToast, isContentSafetyBlock } from "@/lib/content-safety";
import { registerBuiltinNodes } from "@/components/canvas/nodes/builtin-nodes";
import { CanvasPluginManagerModal } from "@/components/canvas/canvas-plugin-manager-modal";
import { CanvasRefreshShell } from "@/components/canvas/canvas-refresh-shell";
import { CanvasTopBar } from "@/components/canvas/canvas-top-bar";
import { ConnectionCreateMenu, NodeCreateMenu, type PendingConnectionCreate } from "@/components/canvas/canvas-create-menus";
import {
    CanvasNodeType,
    type CanvasAssistantImage,
    type CanvasAssistantSession,
    type CanvasConnection,
    type CanvasNodeData,
    type CanvasNodeImage,
    type CanvasNodeText,
    type CanvasNodeMetadata,
    type CanvasNodeTypeId,
    type ConnectionHandle,
    type ContextMenuState,
    type Position,
    type SelectionBox,
    type ViewportTransform,
} from "@/types/canvas";
import type { ReferenceImage } from "@/types/image";
import type { ReferenceAudio, ReferenceVideo } from "@/types/media";

// Register built-in nodes in the shared registry once when the module loads.
registerBuiltinNodes();

type CanvasClipboard = {
    nodes: CanvasNodeData[];
    connections: CanvasConnection[];
};

/**
 * 复制节点时把「参考」一起带过去。
 *
 * 画布上的参考就是连线：图片/视频/音频/文本节点连进来即成为该节点的参考；
 * 节点再连到一个 Config 节点时，Config 的输入才是它的设置与参考来源。
 * 所以复制单个节点时，这两类连线都要重建到新节点上，否则新节点是「空壳」。
 *
 * copiedIds 用于批量粘贴：另一端也在复制范围内的连线由调用方整体重建，这里跳过避免重复。
 */
function carriedReferenceConnections(
    sourceNodeId: string,
    nextNodeId: string,
    nodes: CanvasNodeData[],
    connections: CanvasConnection[],
    copiedIds?: ReadonlySet<string>,
): CanvasConnection[] {
    return connections.flatMap((connection) => {
        const id = `conn-${Date.now()}-${Math.random().toString(36).slice(2, 9)}`;
        if (connection.toNodeId === sourceNodeId) {
            if (copiedIds?.has(connection.fromNodeId)) return [];
            // 上游来源一律保留（图片/视频/音频/文本，含还没出图或来自分组的节点），
            // 宁可多带一条边，也不要漏掉用户眼里的「参考」。
            return [{ ...connection, id, toNodeId: nextNodeId }];
        }
        if (connection.fromNodeId === sourceNodeId) {
            if (copiedIds?.has(connection.toNodeId)) return [];
            const target = nodes.find((item) => item.id === connection.toNodeId);
            if (target?.type !== CanvasNodeType.Config) return [];
            return [{ ...connection, id, fromNodeId: nextNodeId }];
        }
        return [];
    });
}

type ConnectionDropTarget = {
    nodeId: string | null;
    isNearNode: boolean;
};

type CanvasHistoryEntry = Pick<CanvasClipboard, "nodes" | "connections"> & {
    chatSessions: CanvasAssistantSession[];
    activeChatId: string | null;
    backgroundMode: CanvasBackgroundMode;
    showImageInfo: boolean;
};

type CanvasGenerationRequest = {
    targetNodeId: string;
    originNodeId: string;
    runningNodeId: string;
    controller: AbortController;
};
// Stable empty reference array prevents `... || []` from invalidating CanvasNode's React.memo on every render.
const EMPTY_REFERENCES: CanvasResourceReference[] = [];
const CONNECTION_HANDLE_HIT_RADIUS = 40;
const CONNECTION_NODE_HIT_PADDING = 32;
const NODE_STATUS_IDLE = "idle" as const;
const NODE_STATUS_LOADING = "loading" as const;
const NODE_STATUS_SUCCESS = "success" as const;
const NODE_STATUS_ERROR = "error" as const;
const NODE_STATUS_PENDING = "pending" as const;

/**
 * 复制节点时把「生成中」的临时状态静态化：
 * - images/texts 里只保留已经生成好的（success），去掉还在转圈的 loading/pending；
 * - 节点 status 是 loading/pending 时，有结果归一成 success，没有就变 idle；
 * - 清掉 videoTaskId 等生成中才用的字段，避免副本被当成还在跑的任务继续轮询。
 */
function staticizeNodeMetadata(metadata?: CanvasNodeData["metadata"]): CanvasNodeData["metadata"] {
    if (!metadata) return metadata;
    const next: CanvasNodeData["metadata"] = { ...metadata };

    if (Array.isArray(next.images)) {
        const images = next.images.filter((image) => image.status === NODE_STATUS_SUCCESS);
        if (images.length > 0) {
            next.images = images;
            if (!images.some((image) => image.id === next.primaryImageId)) {
                // 主图还在生成，切到第一张已经好的图，并同步 content / 尺寸。
                next.primaryImageId = images[0].id;
                next.content = images[0].content;
                next.storageKey = images[0].storageKey;
                next.naturalWidth = images[0].naturalWidth;
                next.naturalHeight = images[0].naturalHeight;
                next.bytes = images[0].bytes;
                next.mimeType = images[0].mimeType;
            }
        } else {
            // 全部都在生成中，副本退化成空节点，等用户重新生成。
            delete next.images;
            delete next.primaryImageId;
            delete next.content;
            delete next.storageKey;
        }
    }
    if (Array.isArray(next.texts)) {
        const texts = next.texts.filter((text) => text.status === NODE_STATUS_SUCCESS);
        if (texts.length > 0) next.texts = texts;
        else delete next.texts;
    }
    if (next.status === NODE_STATUS_LOADING || next.status === NODE_STATUS_PENDING) {
        next.status = next.content ? NODE_STATUS_SUCCESS : NODE_STATUS_IDLE;
    }
    delete next.videoTaskId;
    delete next.errorDetails;
    return next;
}

const BATCH_POLL_CONCURRENCY = 3;
let batchPollActive = 0;
const batchPollWaiters: Array<() => void> = [];

async function withBatchPollSlot<T>(fn: () => Promise<T>): Promise<T> {
    if (batchPollActive >= BATCH_POLL_CONCURRENCY) {
        await new Promise<void>((resolve) => batchPollWaiters.push(resolve));
    }
    batchPollActive += 1;
    try {
        return await fn();
    } finally {
        batchPollActive -= 1;
        const next = batchPollWaiters.shift();
        if (next) next();
    }
}

function waitAbortableMs(ms: number, signal?: AbortSignal): Promise<void> {
    if (signal?.aborted) return Promise.reject(new DOMException("Aborted", "AbortError"));
    return new Promise((resolve, reject) => {
        const timer = window.setTimeout(() => {
            signal?.removeEventListener("abort", onAbort);
            resolve();
        }, ms);
        const onAbort = () => {
            window.clearTimeout(timer);
            reject(new DOMException("Aborted", "AbortError"));
        };
        signal?.addEventListener("abort", onAbort, { once: true });
    });
}

function isQuotaExhaustedMessage(msg: string): boolean {
    return /余额不足|额度不足|quota|insufficient/i.test(msg);
}

function applyGeneratedVideo(item: CanvasNodeData, video: UploadedFile, extra: CanvasNodeData["metadata"] = {}): CanvasNodeData {
    const requestedSize = extra.size || item.metadata?.size || "";
    const videoSize =
        video.width && video.height
            ? nodeSizeByWidth(video.width, video.height)
            : nodeSizeFromRatio(requestedSize, NODE_DEFAULT_SIZE[CanvasNodeType.Video].width, NODE_DEFAULT_SIZE[CanvasNodeType.Video].height) ||
              nodeSizeByWidth(item.width, item.height);
    return {
        ...item,
        width: videoSize.width,
        height: videoSize.height,
        position: { x: item.position.x + item.width / 2 - videoSize.width / 2, y: item.position.y + item.height / 2 - videoSize.height / 2 },
        // 拿到成品就把任务标记清掉：留着会让刷新后的节点被当成「还有后台任务」，
        // 工具栏一直显示「查询进度」而不是「重新生成」。
        metadata: { ...item.metadata, videoTaskId: undefined, videoTaskProvider: undefined, mediaPending: undefined, ...videoMetadata(video), ...extra },
    };
}

/**
 * 生成失败的统一提示。审核拦截不是系统故障：重试改变不了结果，所以用轻提示
 * 告诉用户改提示词或换素材，而不是甩一条红色报错让他再点一次。
 */
function notifyGenerationFailure(notice: { error: (content: string) => void; warning: (content: string) => void }, errorDetails: string, blockedText: string, genericBlockedText?: string) {
    if (isContentSafetyBlock(errorDetails)) notice.warning(formatContentSafetyToast(errorDetails, blockedText, genericBlockedText));
    else notice.error(errorDetails);
}

function buildCanvasNodeDownloadBaseName(node: CanvasNodeData, fallback: string): string {
    const rawTitle = (node.title?.trim() || node.metadata?.prompt?.trim().slice(0, 16) || fallback)
        .replace(/[\\/:*?"<>|]/g, "_")
        .trim();
    return rawTitle || fallback;
}

export default function CanvasPage() {
    const [mounted, setMounted] = useState(false);

    useEffect(() => {
        setMounted(true);
    }, []);

    if (!mounted) return <CanvasRefreshShell />;

    return <InfiniteCanvasPage />;
}

function InfiniteCanvasPage() {
    const { message, modal } = App.useApp();
    const { t } = useTranslation();
    // Subscribe to the registry version so plugin registration changes rerender the canvas.
    const nodeRegistryVersion = useNodeRegistryVersion((state) => state.version);
    const params = useParams<{ id: string }>();
    const navigate = useNavigate();
    const [searchParams] = useSearchParams();
    const projectId = params.id || "";
    const localAgentConnected = useAgentStore((state) => state.connected);
    const localAgentActivity = useAgentStore((state) => state.activity);
    const localAgentEnabled = useAgentStore((state) => state.enabled);
    const fragmentBootstrap = useAgentStore((state) => state.fragmentBootstrap);
    const toggleAgentPanel = useAgentStore((state) => state.togglePanel);
    const openAgentPanel = useAgentStore((state) => state.openPanel);
    const containerRef = useRef<HTMLDivElement>(null);
    const imageInputRef = useRef<HTMLInputElement>(null);
    const uploadTargetRef = useRef<{ nodeId?: string; position?: Position } | null>(null);
    const clipboardRef = useRef<CanvasClipboard | null>(null);
    const historyRef = useRef<{ past: CanvasHistoryEntry[]; future: CanvasHistoryEntry[] }>({ past: [], future: [] });
    const lastHistoryRef = useRef<CanvasHistoryEntry | null>(null);
    const historyCommitTimerRef = useRef<ReturnType<typeof setTimeout> | null>(null);
    const viewportSaveTimerRef = useRef<ReturnType<typeof setTimeout> | null>(null);
    const cloudPushTimerRef = useRef<ReturnType<typeof setTimeout> | null>(null);
    /**
     * 下一轮 nodes 落定后立刻推云，不等 1.5s 防抖。
     * 视频任务提交成功时要把 videoTaskId 尽快写进库里：如果用户在这 1.5 秒内刷新/关页，
     * 库里没这个 id，节点就会被当成「从没生成过」，再点一次就是第二个上游任务。
     */
    const forceCloudPushRef = useRef(false);
    const applyingHistoryRef = useRef(false);
    const historyPausedRef = useRef(false);
    // 上次成功排推送的时间：防抖会被高频节点更新（任务轮询）无限重置，这里兜一个 10 秒上限
    const lastCloudPushAtRef = useRef(0);
    // 视频「任务已完成、文件下载失败」的自动重试计数：nodeId → { 次数, 下次可试时间 }
    const mediaRetryRef = useRef(new Map<string, { count: number; nextAt: number }>());
    const didInitialCenterRef = useRef(false);
    const rafRef = useRef<number | null>(null);
    const nodeDraggingRef = useRef(false);
    const dragRef = useRef<{
        isDraggingNode: boolean;
        hasMoved: boolean;
        startX: number;
        startY: number;
        // Keyed by node id so drag frames look positions up in O(1) instead of scanning the array per node.
        initialSelectedNodes: Map<string, { x: number; y: number }>;
        movedIds: Set<string>;
    }>({
        isDraggingNode: false,
        hasMoved: false,
        startX: 0,
        startY: 0,
        initialSelectedNodes: new Map(),
        movedIds: new Set(),
    });

    const config = useConfigStore((state) => state.config);
    const effectiveConfig = useEffectiveConfig();
    const isAiConfigReady = useConfigStore((state) => state.isAiConfigReady);
    const openConfigDialog = useConfigStore((state) => state.openConfigDialog);
    const addAsset = useAssetStore((state) => state.addAsset);
    const cleanupAssetImages = useAssetStore((state) => state.cleanupImages);
    const hydrated = useCanvasStore((state) => state.hydrated);
    const createProject = useCanvasStore((state) => state.createProject);
    const openProject = useCanvasStore((state) => state.openProject);
    const updateProject = useCanvasStore((state) => state.updateProject);
    const renameProject = useCanvasStore((state) => state.renameProject);
    const deleteProjects = useCanvasStore((state) => state.deleteProjects);
    const currentProject = useCanvasStore((state) => state.projects.find((project) => project.id === projectId));
    const theme = canvasThemes[useThemeStore((state) => state.theme)];
    const [nodes, setNodes] = useState<CanvasNodeData[]>([]);
    const [connections, setConnections] = useState<CanvasConnection[]>([]);
    const [chatSessions, setChatSessions] = useState<CanvasAssistantSession[]>([]);
    const [activeChatId, setActiveChatId] = useState<string | null>(null);
    const [viewport, setViewport] = useState<ViewportTransform>({ x: 0, y: 0, k: 1 });
    const [canvasTool, setCanvasTool] = useState<"select" | "pan">("pan");
    const [size, setSize] = useState({ width: 1200, height: 720 });
    const [selectedNodeIds, setSelectedNodeIds] = useState<Set<string>>(new Set());
    const [selectedConnectionId, setSelectedConnectionId] = useState<string | null>(null);
    const [hoveredNodeId, setHoveredNodeId] = useState<string | null>(null);
    const [connectingParams, setConnectingParams] = useState<ConnectionHandle | null>(null);
    const [connectionTargetNodeId, setConnectionTargetNodeId] = useState<string | null>(null);
    const [pendingConnectionCreate, setPendingConnectionCreate] = useState<PendingConnectionCreate | null>(null);
    const [mouseWorld, setMouseWorld] = useState<Position>({ x: 0, y: 0 });
    const [selectionBox, setSelectionBox] = useState<SelectionBox | null>(null);
    const [contextMenu, setContextMenu] = useState<ContextMenuState | null>(null);
    const [nodeCreatePosition, setNodeCreatePosition] = useState<Position | null>(null);
    const [runningNodeId, setRunningNodeId] = useState<string | null>(null);
    const [isMiniMapOpen, setIsMiniMapOpen] = useState(false);
    const [backgroundMode, setBackgroundMode] = useState<CanvasBackgroundMode>("lines");
    const [showImageInfo, setShowImageInfo] = useState(false);
    const [showAllConnections, setShowAllConnections] = useState(false);
    const [clearConfirmOpen, setClearConfirmOpen] = useState(false);
    const [assetPickerOpen, setAssetPickerOpen] = useState(false);
    const [batchDownloadItems, setBatchDownloadItems] = useState<BatchDownloadItem[] | null>(null);
    const [projectLoaded, setProjectLoaded] = useState(false);
    const syncStatus = useCanvasSyncStore((state) => state.status);
    const syncError = useCanvasSyncStore((state) => state.error);
    const [toolbarNodeId, setToolbarNodeId] = useState<string | null>(null);
    const [nodeImageSettingsOpen, setNodeImageSettingsOpen] = useState(false);
    const [dialogNodeId, setDialogNodeId] = useState<string | null>(null);
    const [infoNodeId, setInfoNodeId] = useState<string | null>(null);
    const [renamingNodeId, setRenamingNodeId] = useState<string | null>(null);
    const [pluginManagerOpen, setPluginManagerOpen] = useState(false);
    const [storyboardImportOpen, setStoryboardImportOpen] = useState(false);
    const [batchGenerateGroupId, setBatchGenerateGroupId] = useState<string | null>(null);
    const [batchRenameGroupId, setBatchRenameGroupId] = useState<string | null>(null);
    const batchSubmitCancelRef = useRef(false);
    const batchSubmitRunningRef = useRef(false);
    const [batchSubmitProgress, setBatchSubmitProgress] = useState<{
        kind: "video" | "image";
        groupTitle: string;
        total: number;
        done: number;
        submitted: number;
        failed: number;
    } | null>(null);
    const [cropNodeId, setCropNodeId] = useState<string | null>(null);
    const [maskEditNodeId, setMaskEditNodeId] = useState<string | null>(null);
    const [splitNodeId, setSplitNodeId] = useState<string | null>(null);
    const [upscaleNodeId, setUpscaleNodeId] = useState<string | null>(null);
    const [superResolveNodeId, setSuperResolveNodeId] = useState<string | null>(null);
    const [angleNodeId, setAngleNodeId] = useState<string | null>(null);
    const [previewNodeId, setPreviewNodeId] = useState<string | null>(null);
    const [previewImageId, setPreviewImageId] = useState<string | null>(null);
    const [titleEditing, setTitleEditing] = useState(false);
    const [titleDraft, setTitleDraft] = useState("");
    const [historyState, setHistoryState] = useState({ canUndo: false, canRedo: false });
    const [expandedBatchNodeIds, setExpandedBatchNodeIds] = useState<Set<string>>(new Set());
    const [isNodeDragging, setIsNodeDragging] = useState(false);
    const [isNodeResizing, setIsNodeResizing] = useState(false);
    const [dropTargetGroupId, setDropTargetGroupId] = useState<string | null>(null);
    const [referencePickerNodeId, setReferencePickerNodeId] = useState<string | null>(null);

    const nodesRef = useRef(nodes);
    const connectionsRef = useRef(connections);
    const selectedNodeIdsRef = useRef(selectedNodeIds);
    const viewportRef = useRef(viewport);
    const focusAnimRef = useRef<number | null>(null);
    const generateNodeRef = useRef<((nodeId: string, mode: CanvasNodeGenerationMode, prompt: string) => Promise<void>) | null>(null);
    const connectingParamsRef = useRef(connectingParams);
    const connectionTargetNodeIdRef = useRef(connectionTargetNodeId);
    const selectionBoxRef = useRef(selectionBox);
    const pendingConnectionCreateRef = useRef(pendingConnectionCreate);
    const generationRequestsRef = useRef(new Map<string, CanvasGenerationRequest>());
    const videoPollIdsRef = useRef(new Set<string>());

    const createHistoryEntry = useCallback(
        (): CanvasHistoryEntry => ({
            nodes: nodesRef.current,
            connections: connectionsRef.current,
            chatSessions,
            activeChatId,
            backgroundMode,
            showImageInfo,
        }),
        [activeChatId, backgroundMode, chatSessions, showImageInfo],
    );

    const cleanupCanvasFiles = useCallback(
        (extra?: unknown) => {
            cleanupAssetImages({ extra, history: historyRef.current, lastHistory: lastHistoryRef.current });
        },
        [cleanupAssetImages],
    );

    const startGenerationRequest = useCallback((targetNodeId: string, originNodeId: string, runningId = originNodeId, controller = new AbortController()) => {
        const previous = generationRequestsRef.current.get(targetNodeId);
        if (previous?.controller !== controller) previous?.controller.abort();
        generationRequestsRef.current.set(targetNodeId, { targetNodeId, originNodeId, runningNodeId: runningId, controller });
        return controller;
    }, []);

    const finishGenerationRequest = useCallback((targetNodeId: string, controller: AbortController) => {
        const request = generationRequestsRef.current.get(targetNodeId);
        if (request?.controller === controller) generationRequestsRef.current.delete(targetNodeId);
    }, []);

    const completeVideoNodeTask = useCallback(
        async (nodeId: string, config: Parameters<typeof buildGenerationConfig>[0], prompt: string, images: Parameters<typeof createVideoGenerationTask>[2], signal: AbortSignal, extra: CanvasNodeData["metadata"] = {}, videos: ReferenceVideo[] = [], audios: ReferenceAudio[] = []) => {
            const task = await createVideoGenerationTask(config, prompt, images, { signal, videos, audios });
            // 所有 provider 都要落 taskId：plugin 的任务结果只在内存里（刷新即失效），
            // 但记下来节点才知道「这里有个后台任务」，不会在刷新后被当成从未生成过而静默重发。
            const taskProvider = task.provider;
            if (taskProvider) {
                // 拿到 taskId 的这一帧立刻推云：防抖 1.5s 里刷新页面会把这个 id 丢掉，
                // 节点就会被当成从没生成过，再点一次等于第二个上游任务。
                forceCloudPushRef.current = true;
                setNodes((prev) => prev.map((item) => (item.id === nodeId ? { ...item, metadata: { ...item.metadata, videoTaskId: task.id, videoTaskProvider: taskProvider, model: config.model } } : item)));
            }
            const video = await storeGeneratedVideo(await waitForVideoGenerationTask(config, task, { signal }));
            setNodes((prev) => prev.map((item) => (item.id === nodeId ? applyGeneratedVideo(item, video, { prompt, model: config.model, ...extra }) : item)));
        },
        [],
    );

    const pollVideoNodeTask = useCallback(
        async (node: CanvasNodeData, silent = false) => {
            const taskId = node.metadata?.videoTaskId;
            if (!taskId || node.metadata?.content || generationRequestsRef.current.has(node.id) || videoPollIdsRef.current.has(node.id)) return;
            videoPollIdsRef.current.add(node.id);
            let controller: AbortController | undefined;
            try {
                const generationConfig = buildGenerationConfig(effectiveConfig, node, "video");
                if (!isAiConfigReady(generationConfig, generationConfig.model)) {
                    if (silent) {
                        setNodes((prev) => prev.map((item) => (item.id === node.id ? { ...item, metadata: { ...item.metadata, status: NODE_STATUS_ERROR, errorDetails: t("workbench.configFirst") } } : item)));
                        return;
                    }
                    openConfigDialog(true);
                    return;
                }
                setRunningNodeId(node.id);
                // 续查已有任务：节点显示「后台运行中」而不是「生成中」，避免让人以为又开了一条新任务。
                setNodes((prev) => prev.map((item) => (item.id === node.id ? { ...item, metadata: { ...item.metadata, status: NODE_STATUS_PENDING, errorDetails: undefined } } : item)));
                controller = startGenerationRequest(node.id, node.id, node.id);
                const video = await storeGeneratedVideo(await waitForVideoGenerationTask(generationConfig, { id: taskId, provider: node.metadata?.videoTaskProvider || "openai", model: generationConfig.model }, { signal: controller.signal }));
                setNodes((prev) =>
                    prev.map((item) =>
                        item.id === node.id
                            ? applyGeneratedVideo(item, video, {
                                  prompt: item.metadata?.prompt,
                                  model: generationConfig.model,
                                  size: generationConfig.size,
                                  seconds: generationConfig.videoSeconds,
                                  vquality: generationConfig.vquality,
                                  generateAudio: generationConfig.videoGenerateAudio,
                                  watermark: generationConfig.videoWatermark,
                                  videoMode: generationConfig.videoMode,
                              })
                            : item,
                    ),
                );
            } catch (error) {
                if (isGenerationCanceled(error)) return;
                // 上游任务已成功、只是视频文件没下下来（网络拥堵）：不报失败，节点显示「获取中」+ 重试。
                const mediaPending = isVideoMediaPending(error);
                // 还能继续查的情况（有任务 ID 且上游没判失败）一律保持「生成中」：
                // 兜底轮询会接着查，不能让一次网络抖动把节点变成失败态。
                const liveTaskId = nodesRef.current.find((item) => item.id === node.id)?.metadata?.videoTaskId;
                const keepPolling = !mediaPending && !isVideoTaskFailed(error) && Boolean(liveTaskId);
                const errorDetails = error instanceof Error ? error.message : t("canvas.projectPage.generationFailed");
                // 兜底轮询（silent）失败时不弹 toast，避免每 10 秒弹一次；用户主动触发才提示。
                if (!mediaPending && !keepPolling && !silent) notifyGenerationFailure(message, errorDetails, t("contentSafety.blockedToast"), t("apiErrors.contentBlocked"));
                setNodes((prev) =>
                    prev.map((item) =>
                        item.id === node.id
                            ? {
                                  ...item,
                                  metadata: {
                                      ...item.metadata,
                                      status: mediaPending || keepPolling ? NODE_STATUS_PENDING : item.metadata?.content ? NODE_STATUS_SUCCESS : NODE_STATUS_ERROR,
                                      // mediaPending 要保留具体原因（下载超时等），节点上会展示
                                      errorDetails: keepPolling || item.metadata?.content ? undefined : errorDetails,
                                      mediaPending: mediaPending || undefined,
                                      ...(isVideoTaskFailed(error) ? { videoTaskId: undefined } : {}),
                                  },
                              }
                            : item,
                    ),
                );
            } finally {
                videoPollIdsRef.current.delete(node.id);
                if (controller) {
                    finishGenerationRequest(node.id, controller);
                    setRunningNodeId((current) => (current === node.id ? null : current));
                }
            }
        },
        [effectiveConfig, finishGenerationRequest, isAiConfigReady, message, openConfigDialog, startGenerationRequest, t],
    );

    /**
     * 手动点「查询进度」：立刻向上游查一次，把结果直接落到节点上。
     * 不走 pollVideoNodeTask —— 那里既受 15 秒节奏节流，又会在已有轮询时直接早退，
     * 点下去等于什么都没发生。这里改成一次性查询，并明确告诉用户查到什么。
     */
    const queryVideoNodeTask = useCallback(
        async (node: CanvasNodeData, silent = false) => {
            const taskId = node.metadata?.videoTaskId;
            if (!taskId) return;
            const generationConfig = buildGenerationConfig(effectiveConfig, node, "video");
            if (!isAiConfigReady(generationConfig, generationConfig.model)) {
                openConfigDialog(true);
                return;
            }
            try {
                const state = await pollVideoGenerationTask(generationConfig, { id: taskId, provider: node.metadata?.videoTaskProvider || "openai", model: generationConfig.model });
                if (state.status === "completed") {
                    const video = await storeGeneratedVideo(state.result);
                    setNodes((prev) =>
                        prev.map((item) =>
                            item.id === node.id
                                ? applyGeneratedVideo(item, video, {
                                      prompt: item.metadata?.prompt,
                                      model: generationConfig.model,
                                      size: generationConfig.size,
                                      seconds: generationConfig.videoSeconds,
                                      vquality: generationConfig.vquality,
                                      generateAudio: generationConfig.videoGenerateAudio,
                                      watermark: generationConfig.videoWatermark,
                                      videoMode: generationConfig.videoMode,
                                  })
                                : item,
                        ),
                    );
                    if (!silent) message.success(t("canvas.node.queryTaskDone"));
                    return;
                }
                if (state.status === "failed") {
                    const errorDetails = state.error || t("canvas.projectPage.generationFailed");
                    notifyGenerationFailure(message, errorDetails, t("contentSafety.blockedToast"), t("apiErrors.contentBlocked"));
                    setNodes((prev) => prev.map((item) => (item.id === node.id ? { ...item, metadata: { ...item.metadata, status: NODE_STATUS_ERROR, errorDetails, videoTaskId: undefined } } : item)));
                    return;
                }
                if (state.status === "media_pending") {
                    // 上游任务已成功，只是文件还在下载（网络拥堵）：保持「获取中」，让用户再点一次重试。
                    setNodes((prev) => prev.map((item) => (item.id === node.id ? { ...item, metadata: { ...item.metadata, status: NODE_STATUS_PENDING, errorDetails: state.error, mediaPending: true } } : item)));
                    if (!silent) message.info(state.error);
                    return;
                }
                setNodes((prev) => prev.map((item) => (item.id === node.id ? { ...item, metadata: { ...item.metadata, status: NODE_STATUS_PENDING, errorDetails: undefined } } : item)));
                if (!silent) message.info(t("canvas.node.queryTaskStillRunning"));
            } catch (error) {
                if (isGenerationCanceled(error)) return;
                if (!silent) message.error(error instanceof Error ? error.message : t("canvas.node.queryTaskFailed"));
            }
        },
        [effectiveConfig, isAiConfigReady, message, openConfigDialog, setNodes, t],
    );

    /**
     * 「视频已生成，网络拥堵，正在获取视频文件，稍后会自动重试」这句文案以前是空头支票：
     * 只打了 mediaPending 标记，没有任何重试代码。这里补上真正的自动重试：
     * 每 12 秒扫一次持有 videoTaskId 的 mediaPending 节点，指数退避最多试 5 次。
     */
    useEffect(() => {
        if (!projectLoaded) return;
        const MAX_ATTEMPTS = 5;
        const tick = () => {
            const now = Date.now();
            nodesRef.current.forEach((node) => {
                if (!node.metadata?.mediaPending || !node.metadata?.videoTaskId) return;
                const state = mediaRetryRef.current.get(node.id) ?? { count: 0, nextAt: 0 };
                if (state.count >= MAX_ATTEMPTS || now < state.nextAt) return;
                // 退避：8s → 16s → 32s → 64s → 128s
                const nextCount = state.count + 1;
                mediaRetryRef.current.set(node.id, { count: nextCount, nextAt: now + Math.min(180000, 8000 * 2 ** state.count) });
                void queryVideoNodeTask(node, true);
                if (nextCount >= MAX_ATTEMPTS) {
                    // 试到头了就把话说清楚，别一直挂着「正在重试」
                    setNodes((prev) => prev.map((item) => (item.id === node.id ? { ...item, metadata: { ...item.metadata, errorDetails: t("canvas.node.mediaRetryExhausted") } } : item)));
                }
            });
        };
        const first = window.setTimeout(tick, 3000);
        const timer = window.setInterval(tick, 12000);
        return () => {
            window.clearTimeout(first);
            window.clearInterval(timer);
        };
    }, [projectLoaded, queryVideoNodeTask, setNodes, t]);

    const stopGenerationByRunningId = useCallback((runningId: string) => {
        const affectedNodeIds = new Set<string>();
        generationRequestsRef.current.forEach((request) => {
            if (request.runningNodeId !== runningId) return;
            request.controller.abort();
            generationRequestsRef.current.delete(request.targetNodeId);
            affectedNodeIds.add(request.targetNodeId);
            affectedNodeIds.add(request.originNodeId);
        });
        setRunningNodeId((current) => (current === runningId ? null : current));
        if (!affectedNodeIds.size) return;
        setNodes((prev) =>
            prev.map((node) =>
                affectedNodeIds.has(node.id) && node.metadata?.status === NODE_STATUS_LOADING
                    ? {
                          ...node,
                          metadata: {
                              ...node.metadata,
                              status: NODE_STATUS_IDLE,
                              errorDetails: undefined,
                              images: node.metadata.images?.map((image) => (image.status === NODE_STATUS_LOADING ? { ...image, status: NODE_STATUS_ERROR, errorDetails: t("common.requestCanceled") } : image)),
                              texts: node.metadata.texts?.map((text) => (text.status === NODE_STATUS_LOADING ? { ...text, status: NODE_STATUS_ERROR, errorDetails: t("common.requestCanceled") } : text)),
                          },
                      }
                    : node,
            ),
        );
    }, [t]);

    const confirmStopGeneration = useCallback(
        (nodeId: string) => {
            modal.confirm({
                title: t("canvas.projectPage.stopTitle"),
                content: t("canvas.projectPage.stopDescription"),
                okText: t("canvas.projectPage.stop"),
                cancelText: t("canvas.projectPage.continue"),
                okButtonProps: { danger: true },
                onOk: () => stopGenerationByRunningId(nodeId),
            });
        },
        [modal, stopGenerationByRunningId, t],
    );

    useEffect(() => {
        if (!hydrated) return;
        let cancelled = false;
        setProjectLoaded(false);

        const restore = async () => {
            let project = openProject(projectId);
            if (!project) {
                project = (await ensureProjectLoadedFromCloud(projectId)) ?? null;
            }
            if (cancelled) return;
            if (!project) {
                navigate("/canvas", { replace: true });
                return;
            }
            // 打开画布时顺手修复云端文档里残留的本地键（历史 doc 存的是 video:xxx），
            // 换设备后靠服务端映射改回 object_key，不阻塞本地渲染。
            void repairProjectMediaKeysByLocalId(projectId);
            const restoredNodes = await hydrateCanvasImages(resetInterruptedGeneration(project.nodes));
            if (cancelled) return;
            const restoredSessions = await hydrateAssistantImages(project.chatSessions || []);
            if (cancelled) return;
            setNodes(restoredNodes);
            setConnections(project.connections);
            setChatSessions(restoredSessions);
            setActiveChatId(project.activeChatId || null);
            setBackgroundMode(project.backgroundMode);
            setShowImageInfo(project.showImageInfo || false);
            setViewport(project.viewport);
            historyRef.current = { past: [], future: [] };
            if (historyCommitTimerRef.current) {
                clearTimeout(historyCommitTimerRef.current);
                historyCommitTimerRef.current = null;
            }
            lastHistoryRef.current = {
                nodes: restoredNodes,
                connections: project.connections,
                chatSessions: restoredSessions,
                activeChatId: project.activeChatId || null,
                backgroundMode: project.backgroundMode,
                showImageInfo: project.showImageInfo || false,
            };
            setHistoryState({ canUndo: false, canRedo: false });
            setProjectLoaded(true);
        };
        void restore();
        return () => {
            cancelled = true;
        };
    }, [hydrated, navigate, openProject, projectId]);

    useEffect(() => {
        if (!projectLoaded) return;
        nodesRef.current.filter(hasResumableVideoTask).forEach((node) => void pollVideoNodeTask(node, true));
        nodesRef.current.filter(hasResumableImageTask).forEach((node) => {
            void resumeImageTaskById(node);
            void resumeImageTasks(node);
        });
        // Resume once after the current canvas is restored, not on later config identity changes.
        // eslint-disable-next-line react-hooks/exhaustive-deps
    }, [projectLoaded]);

    /**
     * 兜底续查：只要上游没判失败就继续轮询。
     *
     * 刷新、切走回来、请求超时、某个轮询循环被取消，都会让「正在查」这件事中断，
     * 但节点上的 videoTaskId 一直在。这里每 10 秒扫一次：有任务 ID、还没有结果、
     * 当前又没在轮询的视频节点，重新挂上去查，直到上游返回成功或失败。
     */
    /**
     * 图片任务续查：节点里存着 taskId 的图，说明提交过、还没拿到结果。
     * 刷新、切页、断网回来都会走到这里，把任务重新接上轮询并回填。
     */
    const resumingImageTasksRef = useRef(new Set<string>());
    const resumeImageTasks = useCallback(
        async (node: CanvasNodeData) => {
            if (node.type !== CanvasNodeType.Image) return;
            if (generationRequestsRef.current.has(node.id)) return;
            const pending = (node.metadata?.images || []).filter((item) => item.taskId && item.status === NODE_STATUS_LOADING);
            if (!pending.length) return;
            const generationConfig = buildGenerationConfig(effectiveConfig, node, "image");
            for (const item of pending) {
                const key = `${node.id}:${item.id}`;
                if (resumingImageTasksRef.current.has(key)) continue;
                resumingImageTasksRef.current.add(key);
                try {
                    const urls = await waitForImageTask(generationConfig, item.taskId as string);
                    const blob = await downloadTaskImageBlob(generationConfig, item.taskId as string, urls);
                    const uploaded = await uploadImage(blob);
                    const size = nodeSizeByWidth(uploaded.width, uploaded.height);
                    forceCloudPushRef.current = true;
                    setNodes((prev) =>
                        prev.map((current) => {
                            if (current.id !== node.id) return current;
                            const images =
                                current.metadata?.images?.map((image) =>
                                    image.id === item.id
                                        ? { ...image, status: NODE_STATUS_SUCCESS, content: uploaded.url, storageKey: uploaded.storageKey, naturalWidth: uploaded.width, naturalHeight: uploaded.height, bytes: uploaded.bytes, mimeType: uploaded.mimeType, taskId: undefined, errorDetails: undefined }
                                        : image,
                                ) || [];
                            const isPrimary = !current.metadata?.primaryImageId && !current.metadata?.content;
                            const stillLoading = images.some((image) => image.status === NODE_STATUS_LOADING);
                            return {
                                ...current,
                                ...(isPrimary ? size : {}),
                                metadata: {
                                    ...current.metadata,
                                    ...(isPrimary
                                        ? { content: uploaded.url, storageKey: uploaded.storageKey, naturalWidth: uploaded.width, naturalHeight: uploaded.height, bytes: uploaded.bytes, mimeType: uploaded.mimeType, primaryImageId: item.id }
                                        : {}),
                                    ...(stillLoading ? {} : { status: NODE_STATUS_SUCCESS, errorDetails: undefined }),
                                    images,
                                },
                            };
                        }),
                    );
                } catch (error) {
                    if (isImageTaskFailed(error)) {
                        const errorDetails = error.message || t("canvas.projectPage.generationFailed");
                        forceCloudPushRef.current = true;
                        setNodes((prev) =>
                            prev.map((current) => {
                                if (current.id !== node.id) return current;
                                const images =
                                    current.metadata?.images?.map((image) =>
                                        image.id === item.id
                                            ? { ...image, status: NODE_STATUS_ERROR, errorDetails, taskId: undefined }
                                            : image,
                                    ) || [];
                                const stillLoading = images.some((image) => image.status === NODE_STATUS_LOADING);
                                const hasAnySuccess = Boolean(current.metadata?.content) || images.some((image) => image.status === NODE_STATUS_SUCCESS);
                                return {
                                    ...current,
                                    metadata: {
                                        ...current.metadata,
                                        images,
                                        ...(stillLoading
                                            ? {}
                                            : {
                                                  status: hasAnySuccess ? NODE_STATUS_SUCCESS : NODE_STATUS_ERROR,
                                                  errorDetails: hasAnySuccess ? undefined : errorDetails,
                                              }),
                                    },
                                };
                            }),
                        );
                    }
                } finally {
                    resumingImageTasksRef.current.delete(key);
                }
            }
        },
        [effectiveConfig, setNodes, t],
    );

    /** 图片任务续查：和视频同一套——节点上有 imageTaskId、还没内容，就一直查到出图。 */
    const resumeImageTaskById = useCallback(
        async (node: CanvasNodeData) => {
            const taskId = node.metadata?.imageTaskId;
            if (!taskId || node.metadata?.content || generationRequestsRef.current.has(node.id)) return;
            const key = `task:${node.id}`;
            if (resumingImageTasksRef.current.has(key)) return;
            resumingImageTasksRef.current.add(key);
            try {
                const generationConfig = buildGenerationConfig(effectiveConfig, node, "image");
                const urls = await waitForImageTask(generationConfig, taskId);
                const blob = await downloadTaskImageBlob(generationConfig, taskId, urls);
                const uploaded = await uploadImage(blob);
                const size = nodeSizeByWidth(uploaded.width, uploaded.height);
                forceCloudPushRef.current = true;
                setNodes((prev) =>
                    prev.map((current) =>
                        current.id === node.id
                            ? {
                                  ...current,
                                  ...size,
                                  metadata: {
                                      ...current.metadata,
                                      content: uploaded.url,
                                      storageKey: uploaded.storageKey,
                                      naturalWidth: uploaded.width,
                                      naturalHeight: uploaded.height,
                                      bytes: uploaded.bytes,
                                      mimeType: uploaded.mimeType,
                                      status: NODE_STATUS_SUCCESS,
                                      errorDetails: undefined,
                                      imageTaskId: undefined,
                                  },
                              }
                            : current,
                    ),
                );
            } catch (error) {
                if (isImageTaskFailed(error)) {
                    const errorDetails = error.message || t("canvas.projectPage.generationFailed");
                    forceCloudPushRef.current = true;
                    setNodes((prev) =>
                        prev.map((current) =>
                            current.id === node.id
                                ? {
                                      ...current,
                                      metadata: {
                                          ...current.metadata,
                                          status: NODE_STATUS_ERROR,
                                          errorDetails,
                                          imageTaskId: undefined,
                                      },
                                  }
                                : current,
                        ),
                    );
                }
            } finally {
                resumingImageTasksRef.current.delete(key);
            }
        },
        [effectiveConfig, setNodes, t],
    );

    useEffect(() => {
        if (!projectLoaded) return;
        const timer = window.setInterval(() => {
            for (const node of nodesRef.current) {
                if (generationRequestsRef.current.has(node.id)) continue;
                if (node.type === CanvasNodeType.Image) {
                    void resumeImageTaskById(node);
                    void resumeImageTasks(node);
                }
                if (!hasResumableVideoTask(node)) continue;
                if (videoPollIdsRef.current.has(node.id)) continue;
                void pollVideoNodeTask(node, true);
            }
        }, 10000);
        return () => window.clearInterval(timer);
    }, [pollVideoNodeTask, projectLoaded, resumeImageTaskById, resumeImageTasks]);

    useEffect(() => {
        if (!projectLoaded || !["new", "recent", "choose"].includes(searchParams.get("mode") || "")) return;
        if (!searchParams.has("agentUrl") && !localAgentEnabled && !fragmentBootstrap) openAgentPanel();
    }, [fragmentBootstrap, localAgentEnabled, openAgentPanel, projectLoaded, searchParams]);

    useEffect(() => {
        if (!projectLoaded || applyingHistoryRef.current || historyPausedRef.current) return;
        const next = createHistoryEntry();
        const previous = lastHistoryRef.current;
        if (
            previous?.nodes === next.nodes &&
            previous.connections === next.connections &&
            previous.chatSessions === next.chatSessions &&
            previous.activeChatId === next.activeChatId &&
            previous.backgroundMode === next.backgroundMode &&
            previous.showImageInfo === next.showImageInfo
        )
            return;

        if (historyCommitTimerRef.current) clearTimeout(historyCommitTimerRef.current);
        historyCommitTimerRef.current = setTimeout(() => {
            const current = createHistoryEntry();
            const last = lastHistoryRef.current;
            if (!last) return;
            historyRef.current.past = [...historyRef.current.past.slice(-49), last];
            historyRef.current.future = [];
            setHistoryState({ canUndo: true, canRedo: false });
            lastHistoryRef.current = current;
            historyCommitTimerRef.current = null;
        }, 180);

        return () => {
            if (historyCommitTimerRef.current) {
                clearTimeout(historyCommitTimerRef.current);
                historyCommitTimerRef.current = null;
            }
        };
    }, [activeChatId, backgroundMode, chatSessions, connections, createHistoryEntry, nodes, projectLoaded, showImageInfo]);

    useEffect(() => {
        // 注意：这里不看 historyPausedRef。那个标记是给「撤销历史」用的，
        // 早前顺手加在保存上，一旦拖拽没正常收尾就会永久阻断云端保存。
        if (!projectLoaded) return;
        updateProject(projectId, { nodes, connections, chatSessions, activeChatId, backgroundMode, showImageInfo });
        // 视频任务刚拿到 taskId：立刻推一次云，别让 id 卡在防抖窗口里。
        const forcePush = forceCloudPushRef.current;
        forceCloudPushRef.current = false;
        if (cloudPushTimerRef.current) clearTimeout(cloudPushTimerRef.current);
        if (forcePush) {
            cloudPushTimerRef.current = null;
            lastCloudPushAtRef.current = Date.now();
            const project = useCanvasStore.getState().openProject(projectId);
            if (project) void pushProjectToCloud(project);
            return;
        }
        // 云端保存防抖 1.5s：等用户停手再推，避免每个节点拖一下都打一次接口。
        // 但不能无限等：视频任务轮询会让 nodes 每 1~2 秒变一次，防抖永远等不到空闲，
        // 期间一次都不保存，用户刷新就丢内容。所以超过 10 秒没推过就立刻推一次。
        const now = Date.now();
        if (now - lastCloudPushAtRef.current >= 10000) {
            lastCloudPushAtRef.current = now;
            const project = useCanvasStore.getState().openProject(projectId);
            if (project) void pushProjectToCloud(project);
            return;
        }
        cloudPushTimerRef.current = setTimeout(() => {
            cloudPushTimerRef.current = null;
            lastCloudPushAtRef.current = Date.now();
            const project = useCanvasStore.getState().openProject(projectId);
            if (project) void pushProjectToCloud(project);
        }, 1500);
    }, [activeChatId, backgroundMode, chatSessions, connections, nodes, projectId, projectLoaded, showImageInfo, updateProject]);

    useEffect(() => {
        if (!dialogNodeId) setNodeImageSettingsOpen(false);
    }, [dialogNodeId]);

    useEffect(() => {
        if (!projectLoaded) return;
        if (viewportSaveTimerRef.current) clearTimeout(viewportSaveTimerRef.current);
        viewportSaveTimerRef.current = setTimeout(() => {
            updateProject(projectId, { viewport: viewportRef.current });
            viewportSaveTimerRef.current = null;
        }, 500);
        return () => {
            if (viewportSaveTimerRef.current) clearTimeout(viewportSaveTimerRef.current);
        };
    }, [projectId, projectLoaded, updateProject, viewport]);

    const flushPendingCloudPush = useCallback(
        (useKeepalive = false) => {
            void flushCanvasLocalPersistence();
            if (!cloudPushTimerRef.current) return;
            clearTimeout(cloudPushTimerRef.current);
            cloudPushTimerRef.current = null;
            const project = useCanvasStore.getState().openProject(projectId);
            if (!project) return;
            lastCloudPushAtRef.current = Date.now();
            if (useKeepalive) {
                pushProjectKeepalive(project);
            } else {
                void pushProjectToCloud(project);
            }
        },
        [projectId],
    );

    // 切后台、刷新或关页前把防抖中的保存立即兜底发出；仍在上传/保存时弹出关闭拦截提示。
    useEffect(() => {
        const onVisibilityChange = () => {
            if (document.visibilityState === "hidden") {
                flushPendingCloudPush(false);
            }
        };
        const onPageHide = () => {
            flushPendingCloudPush(true);
        };
        const onBeforeUnload = (event: BeforeUnloadEvent) => {
            const hasPendingTimer = cloudPushTimerRef.current !== null;
            const isSaving = useCanvasSyncStore.getState().status === "saving";
            if (hasPendingTimer || isSaving) {
                flushPendingCloudPush(true);
                event.preventDefault();
                event.returnValue = "";
            }
        };
        document.addEventListener("visibilitychange", onVisibilityChange);
        window.addEventListener("pagehide", onPageHide);
        window.addEventListener("beforeunload", onBeforeUnload);
        return () => {
            document.removeEventListener("visibilitychange", onVisibilityChange);
            window.removeEventListener("pagehide", onPageHide);
            window.removeEventListener("beforeunload", onBeforeUnload);
        };
    }, [flushPendingCloudPush]);

    // 离开画布时把尚未触发的云端保存补发一次，避免最后几笔编辑被防抖吞掉。
    useEffect(() => {
        return () => {
            flushPendingCloudPush(false);
        };
    }, [flushPendingCloudPush]);

    useLayoutEffect(() => {
        nodesRef.current = nodes;
        connectionsRef.current = connections;
        selectedNodeIdsRef.current = selectedNodeIds;
        viewportRef.current = viewport;
        connectingParamsRef.current = connectingParams;
        connectionTargetNodeIdRef.current = connectionTargetNodeId;
        pendingConnectionCreateRef.current = pendingConnectionCreate;
    }, [nodes, connections, selectedNodeIds, viewport, connectingParams, connectionTargetNodeId, pendingConnectionCreate]);

    useLayoutEffect(() => {
        selectionBoxRef.current = selectionBox;
    }, [selectionBox]);

    useEffect(() => {
        const el = containerRef.current;
        if (!el) return;

        const updateSize = () => {
            const rect = el.getBoundingClientRect();
            setSize({ width: rect.width, height: rect.height });
            if (!didInitialCenterRef.current) {
                didInitialCenterRef.current = true;
                setViewport({ x: rect.width / 2, y: rect.height / 2, k: 1 });
            }
        };

        updateSize();
        const resizeObserver = new ResizeObserver(updateSize);
        resizeObserver.observe(el);
        return () => resizeObserver.disconnect();
    }, []);

    const screenToCanvas = useCallback((clientX: number, clientY: number) => {
        const rect = containerRef.current?.getBoundingClientRect();
        const currentViewport = viewportRef.current;
        const localX = clientX - (rect?.left || 0);
        const localY = clientY - (rect?.top || 0);

        return {
            x: (localX - currentViewport.x) / currentViewport.k,
            y: (localY - currentViewport.y) / currentViewport.k,
        };
    }, []);

    const getCanvasCenter = useCallback(() => {
        const rect = containerRef.current?.getBoundingClientRect();
        return screenToCanvas((rect?.left || 0) + (rect?.width || size.width) / 2, (rect?.top || 0) + (rect?.height || size.height) / 2);
    }, [screenToCanvas, size.height, size.width]);

    const setConnecting = useCallback((next: ConnectionHandle | null) => {
        connectingParamsRef.current = next;
        setConnectingParams(next);
        if (!next) {
            connectionTargetNodeIdRef.current = null;
            setConnectionTargetNodeId(null);
        }
    }, []);

    const keepNodeToolbar = useCallback(
        (nodeId: string) => {
            if (nodeDraggingRef.current || nodeImageSettingsOpen || !selectedNodeIdsRef.current.has(nodeId)) return;
            setToolbarNodeId(nodeId);
        },
        [nodeImageSettingsOpen],
    );

    const hideNodeToolbar = useCallback(() => {}, []);

    const connectNodes = useCallback(
        (current: ConnectionHandle, targetNodeId: string) => {
            if (current.nodeId === targetNodeId) return;

            const connection = normalizeConnection(current.nodeId, targetNodeId, nodesRef.current, current.handleType);
            if (!connection) {
                message.warning(t("canvas.projectPage.configConnection"));
                return;
            }
            const { fromNodeId, toNodeId } = connection;
            const exists = connectionsRef.current.some((conn) => conn.fromNodeId === fromNodeId && conn.toNodeId === toNodeId);
            if (!exists) {
                setConnections((prev) => [...prev, { id: `conn-${Date.now()}`, fromNodeId, toNodeId }]);
            }
            setContextMenu(null);
        },
        [message, t],
    );

    const createConnectedNode = useCallback(
        (type: CanvasNodeType.Image | CanvasNodeType.Text | CanvasNodeType.Config | CanvasNodeType.Video | CanvasNodeType.Audio, pending: PendingConnectionCreate) => {
            const metadata = type === CanvasNodeType.Config ? { model: effectiveConfig.imageModel || effectiveConfig.model, size: effectiveConfig.size, count: getGenerationCount(effectiveConfig.canvasImageCount || effectiveConfig.count) } : undefined;
            const createdNode = createCanvasNode(type, pending.position, metadata);
            const newNode = type === CanvasNodeType.Video ? { ...createdNode, title: nextVideoStoryboardTitle(nodesRef.current) } : createdNode;
            const connection = normalizeConnection(pending.connection.nodeId, newNode.id, [...nodesRef.current, newNode], pending.connection.handleType);
            if (!connection) {
                message.warning(t("canvas.projectPage.configConnection"));
                return;
            }
            setNodes((prev) => [...prev, newNode]);
            setConnections((prev) => [...prev, { id: nanoid(), ...connection }]);
            setSelectedNodeIds(new Set([newNode.id]));
            setSelectedConnectionId(null);
            if (type !== CanvasNodeType.Text && type !== CanvasNodeType.Audio) setDialogNodeId(newNode.id);
            setPendingConnectionCreate(null);
            setConnecting(null);
        },
        [effectiveConfig.canvasImageCount, effectiveConfig.count, effectiveConfig.imageModel, effectiveConfig.model, effectiveConfig.size, message, setConnecting, t],
    );

    const cancelPendingConnectionCreate = useCallback(() => {
        setPendingConnectionCreate(null);
        setConnecting(null);
    }, [setConnecting]);

    const getConnectionDropTarget = useCallback(
        (clientX: number, clientY: number, current: ConnectionHandle): ConnectionDropTarget => {
            const world = screenToCanvas(clientX, clientY);
            const scale = Math.max(viewportRef.current.k, 0.05);
            const padding = CONNECTION_NODE_HIT_PADDING / scale;
            const handleRadius = CONNECTION_HANDLE_HIT_RADIUS / scale;
            let isNearNode = false;
            let bestNodeId: string | null = null;
            let bestPriority = Number.POSITIVE_INFINITY;

            [...nodesRef.current]
                .reverse()
                .forEach((node) => {
                    const anchor = getConnectionTargetAnchor(node, current);
                    const dx = world.x - anchor.x;
                    const dy = world.y - anchor.y;
                    const hitsHandle = dx * dx + dy * dy <= handleRadius * handleRadius;
                    const hitsInside = world.x >= node.position.x && world.x <= node.position.x + node.width && world.y >= node.position.y && world.y <= node.position.y + node.height;
                    const hitsExpanded = world.x >= node.position.x - padding && world.x <= node.position.x + node.width + padding && world.y >= node.position.y - padding && world.y <= node.position.y + node.height + padding;

                    if (!hitsHandle && !hitsInside && !hitsExpanded) return;
                    isNearNode = true;
                    if (node.id === current.nodeId || !normalizeConnection(current.nodeId, node.id, nodesRef.current, current.handleType)) return;

                    const priority = hitsInside ? 0 : hitsHandle ? 1 : 2;
                    if (priority < bestPriority) {
                        bestNodeId = node.id;
                        bestPriority = priority;
                    }
                });

            return { nodeId: bestNodeId, isNearNode };
        },
        [screenToCanvas],
    );

    const viewBounds = useMemo(() => {
        const padding = 280;
        const rect = containerRef.current?.getBoundingClientRect();
        const width = rect?.width || size.width;
        const height = rect?.height || size.height;
        const left = -viewport.x / viewport.k - padding;
        const top = -viewport.y / viewport.k - padding;
        return { left, top, right: left + width / viewport.k + padding * 2, bottom: top + height / viewport.k + padding * 2 };
        // `nodes` keeps the container rect re-read on node changes, matching the previous behaviour when the container resizes without a size update.
    }, [nodes, size.height, size.width, viewport.k, viewport.x, viewport.y]);

    const visibleNodes = useMemo(
        () => nodes.filter((node) => node.position.x + node.width > viewBounds.left && node.position.x < viewBounds.right && node.position.y + node.height > viewBounds.top && node.position.y < viewBounds.bottom),
        [nodes, viewBounds],
    );

    const nodeById = useMemo(() => new Map(nodes.map((node) => [node.id, node])), [nodes]);

    // Connections are culled like nodes; a cubic curve stays inside its control-point hull, so endpoint bounds widened by the curvature is a safe test.
    const visibleConnections = useMemo(
        () =>
            connections.flatMap((connection) => {
                const isRelatedToSelection =
                    selectedNodeIds.has(connection.fromNodeId) ||
                    selectedNodeIds.has(connection.toNodeId) ||
                    selectedConnectionId === connection.id ||
                    Boolean(connectingParams && (connection.fromNodeId === connectingParams.nodeId || connection.toNodeId === connectingParams.nodeId)) ||
                    Boolean(referencePickerNodeId && (connection.fromNodeId === referencePickerNodeId || connection.toNodeId === referencePickerNodeId));
                if (!showAllConnections && !isRelatedToSelection) return [];
                const from = nodeById.get(connection.fromNodeId);
                const to = nodeById.get(connection.toNodeId);
                if (!from || !to) return [];
                const startX = from.position.x + from.width;
                const startY = from.position.y + from.height / 2;
                const endX = to.position.x;
                const endY = to.position.y + to.height / 2;
                const curvature = Math.max(Math.abs(endX - startX) * 0.5, 50);
                const inView =
                    Math.max(startX + curvature, endX) > viewBounds.left && Math.min(startX, endX - curvature) < viewBounds.right && Math.max(startY, endY) > viewBounds.top && Math.min(startY, endY) < viewBounds.bottom;
                return inView ? [{ connection, from, to }] : [];
            }),
        [connectingParams, connections, nodeById, referencePickerNodeId, selectedConnectionId, selectedNodeIds, showAllConnections, viewBounds],
    );
    // The toolbar follows a single selected node selected by click, creation, marquee, or keyboard.
    // It stays hidden for multi-selection and while isNodeDragging is true.
    const singleSelectedNodeId = selectedNodeIds.size === 1 ? Array.from(selectedNodeIds)[0] : null;
    const toolbarNode = (toolbarNodeId ? nodeById.get(toolbarNodeId) || null : null) || (singleSelectedNodeId ? nodeById.get(singleSelectedNodeId) || null : null);
    const infoNode = infoNodeId ? nodeById.get(infoNodeId) || null : null;
    const cropNode = cropNodeId ? nodeById.get(cropNodeId) || null : null;
    const maskEditNode = maskEditNodeId ? nodeById.get(maskEditNodeId) || null : null;
    const splitNode = splitNodeId ? nodeById.get(splitNodeId) || null : null;
    const upscaleNode = upscaleNodeId ? nodeById.get(upscaleNodeId) || null : null;
    const superResolveNode = superResolveNodeId ? nodeById.get(superResolveNodeId) || null : null;
    const angleNode = angleNodeId ? nodeById.get(angleNodeId) || null : null;
    const contextMenuNode = contextMenu?.type === "node" ? nodeById.get(contextMenu.nodeId) || null : null;
    const batchGenerateGroup = batchGenerateGroupId ? nodeById.get(batchGenerateGroupId) || null : null;
    const batchRenameGroup = batchRenameGroupId ? nodeById.get(batchRenameGroupId) || null : null;
    const toolbarGroupVideoCount = useMemo(() => {
        if (toolbarNode?.type !== CanvasNodeType.Group) return 0;
        let count = 0;
        for (const item of nodes) {
            if (item.type === CanvasNodeType.Video && item.metadata?.groupId === toolbarNode.id) count += 1;
        }
        return count;
    }, [nodes, toolbarNode]);
    const toolbarGroupImageCount = useMemo(() => {
        if (toolbarNode?.type !== CanvasNodeType.Group) return 0;
        let count = 0;
        for (const item of nodes) {
            if (item.type === CanvasNodeType.Image && item.metadata?.groupId === toolbarNode.id) count += 1;
        }
        return count;
    }, [nodes, toolbarNode]);
    const toolbarGroupMemberCount = useMemo(() => {
        if (toolbarNode?.type !== CanvasNodeType.Group) return 0;
        let count = 0;
        for (const item of nodes) {
            if (item.type !== CanvasNodeType.Group && item.metadata?.groupId === toolbarNode.id) count += 1;
        }
        return count;
    }, [nodes, toolbarNode]);
    const contextMenuGroupVideoCount = useMemo(() => {
        if (contextMenuNode?.type !== CanvasNodeType.Group) return 0;
        let count = 0;
        for (const item of nodes) {
            if (item.type === CanvasNodeType.Video && item.metadata?.groupId === contextMenuNode.id) count += 1;
        }
        return count;
    }, [contextMenuNode, nodes]);
    const contextMenuGroupImageCount = useMemo(() => {
        if (contextMenuNode?.type !== CanvasNodeType.Group) return 0;
        let count = 0;
        for (const item of nodes) {
            if (item.type === CanvasNodeType.Image && item.metadata?.groupId === contextMenuNode.id) count += 1;
        }
        return count;
    }, [contextMenuNode, nodes]);
    const contextMenuGroupMemberCount = useMemo(() => {
        if (contextMenuNode?.type !== CanvasNodeType.Group) return 0;
        let count = 0;
        for (const item of nodes) {
            if (item.type !== CanvasNodeType.Group && item.metadata?.groupId === contextMenuNode.id) count += 1;
        }
        return count;
    }, [contextMenuNode, nodes]);
    const previewNode = previewNodeId ? nodeById.get(previewNodeId) || null : null;
    const previewContent = previewImageId ? previewNode?.metadata?.images?.find((image) => image.id === previewImageId)?.content : previewNode?.metadata?.content;
    const hasMultipleSelectedNodes = selectedNodeIds.size > 1;
    const selectedNodes = useMemo(() => nodes.filter((node) => selectedNodeIds.has(node.id)), [nodes, selectedNodeIds]);
    const selectedDownloadableVideos = useMemo(() => {
        const candidates = selectedNodes.filter(
            (node) => node.type === CanvasNodeType.Video && Boolean(node.metadata?.content || node.metadata?.storageKey),
        );
        return [...candidates].sort((a, b) => {
            if (Math.abs(a.position.y - b.position.y) > 100) return a.position.y - b.position.y;
            return a.position.x - b.position.x;
        });
    }, [selectedNodes]);
    const openBatchDownloadVideos = useCallback(() => {
        if (!selectedDownloadableVideos.length) return;
        const items: BatchDownloadItem[] = selectedDownloadableVideos.map((node, index) => {
            const storageKey = node.metadata?.storageKey || "";
            const fallbackContent = node.metadata?.content || "";
            const baseName = buildCanvasNodeDownloadBaseName(node, `video-${index + 1}`);
            const initialExt = extensionFromMimeOrUrl(node.metadata?.mimeType || "video/mp4", fallbackContent, "video");
            return {
                id: node.id,
                kind: "video",
                filename: `${baseName}.${initialExt}`,
                resolveBlob: async (signal) => {
                    if (storageKey && !storageKey.startsWith("media/")) {
                        const localBlob = await getMediaBlob(storageKey);
                        if (localBlob?.size) {
                            const ext = extensionFromMimeOrUrl(localBlob.type || node.metadata?.mimeType || "", fallbackContent, "video");
                            return { blob: localBlob, filename: `${baseName}.${ext}` };
                        }
                    }
                    const mediaUrl = await resolveMediaUrl(storageKey || undefined, fallbackContent);
                    if (!mediaUrl) throw new Error(t("apiErrors.noPlayableVideo"));
                    const blob = await fetchMediaBlob(mediaUrl, signal);
                    const ext = extensionFromMimeOrUrl(blob.type || node.metadata?.mimeType || "", mediaUrl, "video");
                    return { blob, filename: `${baseName}.${ext}` };
                },
            };
        });
        setBatchDownloadItems(items);
    }, [selectedDownloadableVideos, t]);
    const canGroupSelection = canGroupSelectedNodes(selectedNodeIds, nodes);
    const canUngroupSelection = canUngroupSelectedNodes(selectedNodeIds, nodes);
    const activeNodeId = hasMultipleSelectedNodes ? null : hoveredNodeId || (selectedNodeIds.size === 1 ? Array.from(selectedNodeIds)[0] : null);
    const groupChildCountById = useMemo(() => {
        const map = new Map<string, number>();
        nodes.forEach((node) => {
            const groupId = node.metadata?.groupId;
            if (groupId) map.set(groupId, (map.get(groupId) || 0) + 1);
        });
        return map;
    }, [nodes]);
    const relatedHighlight = useMemo(() => {
        const nodeIds = new Set<string>();
        const connectionIds = new Set<string>();

        if (!activeNodeId) return { nodeIds, connectionIds };

        const addNode = (nodeId: string) => {
            nodeIds.add(nodeId);
            if (nodeById.get(nodeId)?.type === CanvasNodeType.Group) nodes.forEach((node) => node.metadata?.groupId === nodeId && nodeIds.add(node.id));
        };
        addNode(activeNodeId);
        connections.forEach((connection) => {
            if (connection.fromNodeId !== activeNodeId && connection.toNodeId !== activeNodeId) return;
            connectionIds.add(connection.id);
            addNode(connection.fromNodeId);
            addNode(connection.toNodeId);
        });

        return { nodeIds, connectionIds };
    }, [activeNodeId, connections, nodeById, nodes]);

    const configInputsById = useMemo(() => {
        const map = new Map<string, NodeGenerationInput[]>();
        nodes.forEach((node) => {
            if (node.type !== CanvasNodeType.Config) return;
            map.set(node.id, buildNodeGenerationInputs(node.id, nodes, connections));
        });
        return map;
    }, [connections, nodes]);
    const mentionReferencesByNodeId = useMemo(() => {
        const map = new Map<string, ReturnType<typeof buildNodeMentionReferences>>();
        nodes.forEach((node) => map.set(node.id, buildNodeMentionReferences(node, nodes, connections)));
        return map;
    }, [connections, nodes]);
    const connectedNodesByNodeId = useMemo(() => {
        const map = new Map<string, CanvasNodeData[]>();
        connections.forEach((connection) => {
            const source = nodeById.get(connection.fromNodeId);
            if (!source) return;
            const connected = map.get(connection.toNodeId);
            if (connected) connected.push(source);
            else map.set(connection.toNodeId, [source]);
        });
        return map;
    }, [connections, nodeById]);
    const referenceConnectedNodeIds = useMemo(() => new Set([referencePickerNodeId, ...(referencePickerNodeId ? connectedNodesByNodeId.get(referencePickerNodeId)?.flatMap((node) => node.type === CanvasNodeType.Group ? [node.id, ...getGroupResourceNodes(node.id, nodes).map((child) => child.id)] : [node.id]) || [] : [])].filter((id): id is string => Boolean(id))), [connectedNodesByNodeId, nodes, referencePickerNodeId]);
    const { applyAgentOps } = useAgentBridge({
        projectId,
        title: currentProject?.title,
        nodes,
        connections,
        selectedNodeIds,
        viewport,
        nodesRef,
        connectionsRef,
        selectedNodeIdsRef,
        viewportRef,
        generateNodeRef,
        setNodes,
        setConnections,
        setSelectedNodeIds,
        setSelectedConnectionId,
        setViewport,
        setContextMenu,
    });

    const { pluginHost, renderPluginPanel, buildNodeToolbarItems } = usePluginHost({
        effectiveConfig,
        isAiConfigReady,
        openConfigDialog,
        theme,
        nodesRef,
        connectionsRef,
        viewportRef,
        setNodes,
        setDialogNodeId,
        applyAgentOps,
    });
    const createNode = useCallback(
        (type: CanvasNodeTypeId, position?: Position) => {
            const targetPosition = position || getCanvasCenter();
            const configMetadata =
                type === CanvasNodeType.Config
                    ? {
                          model: effectiveConfig.imageModel || effectiveConfig.model,
                          size: effectiveConfig.size,
                          count: getGenerationCount(effectiveConfig.canvasImageCount || effectiveConfig.count),
                      }
                    : undefined;
            const createdNode = createCanvasNode(type, targetPosition, configMetadata);
            const newNode = type === CanvasNodeType.Video ? { ...createdNode, title: nextVideoStoryboardTitle(nodesRef.current) } : createdNode;

            setNodes((prev) => [...prev, newNode]);
            setSelectedNodeIds(new Set([newNode.id]));
            setSelectedConnectionId(null);
            const definition = getNodeDefinition(type);
            // Display-only plugin nodes with hidePanel do not open a panel; custom Panels require autoOpenPanel on creation.
            // Plugin nodes declaring useBuiltinPanel open the built-in generation panel on creation, like image nodes.
            // Built-in image, video, and config nodes retain their existing open-on-create behavior.
            const wantsPanel = definition?.hidePanel
                ? false
                : definition?.Panel
                  ? Boolean(definition.autoOpenPanel)
                  : definition?.useBuiltinPanel
                    ? true
                    : isBuiltinType(type) && type !== CanvasNodeType.Text && type !== CanvasNodeType.Audio && type !== CanvasNodeType.Group;
            if (wantsPanel) setDialogNodeId(newNode.id);
        },
        [effectiveConfig.canvasImageCount, effectiveConfig.count, effectiveConfig.imageModel, effectiveConfig.model, effectiveConfig.size, getCanvasCenter],
    );

    const deleteNodes = useCallback(
        (ids: Set<string>) => {
            if (!ids.size) return;
            const allIds = new Set(ids);
            const prevNodes = nodesRef.current;
            const prevConnections = connectionsRef.current;
            const filteredNodes = prevNodes
                .filter((node) => !allIds.has(node.id))
                .map((node) => {
                    const groupId = node.metadata?.groupId;
                    if (groupId && allIds.has(groupId)) return { ...node, metadata: { ...node.metadata, groupId: undefined } };
                    return node;
                });
            const nextConnections = prevConnections.filter((conn) => !allIds.has(conn.fromNodeId) && !allIds.has(conn.toNodeId));
            const nextNodes = reconcileNodePromptsOnReferenceChange(prevNodes, prevConnections, filteredNodes, nextConnections);
            nodesRef.current = nextNodes;
            connectionsRef.current = nextConnections;
            setNodes(nextNodes);
            setConnections(nextConnections);
            setSelectedNodeIds(new Set());
            setSelectedConnectionId(null);
            setHoveredNodeId((current) => (current && allIds.has(current) ? null : current));
            setToolbarNodeId((current) => (current && allIds.has(current) ? null : current));
            setDialogNodeId((current) => (current && allIds.has(current) ? null : current));
            setInfoNodeId((current) => (current && allIds.has(current) ? null : current));
            setRenamingNodeId((current) => (current && allIds.has(current) ? null : current));
            setBatchRenameGroupId((current) => (current && allIds.has(current) ? null : current));
            setCropNodeId((current) => (current && allIds.has(current) ? null : current));
            setMaskEditNodeId((current) => (current && allIds.has(current) ? null : current));
            setAngleNodeId((current) => (current && allIds.has(current) ? null : current));
            setPreviewNodeId((current) => (current && allIds.has(current) ? null : current));
            setRunningNodeId((current) => (current && allIds.has(current) ? null : current));
            setReferencePickerNodeId((current) => (current && allIds.has(current) ? null : current));
            setExpandedBatchNodeIds((current) => new Set([...current].filter((nodeId) => !allIds.has(nodeId))));
            setContextMenu((current) => (current?.type === "node" && allIds.has(current.nodeId) ? null : current));
            cleanupCanvasFiles({ projectId, nodes: nextNodes, chatSessions });
        },
        [chatSessions, cleanupCanvasFiles, projectId],
    );

    const groupSelection = useCallback(() => {
        const selectedIds = selectedNodeIdsRef.current;
        const prevNodes = nodesRef.current;
        const prevConnections = connectionsRef.current;
        const members = collectGroupMemberNodes(selectedIds, prevNodes);
        if (members.length < 2) return;
        const rect = getGroupWrapRect(members);
        const created = createCanvasNode(CanvasNodeType.Group, { x: rect.x + rect.width / 2, y: rect.y + rect.height / 2 });
        const result = applyGroupSelection(selectedIds, prevNodes, prevConnections, { ...created, position: { x: rect.x, y: rect.y }, width: rect.width, height: rect.height });
        if (!result) return;
        const nextNodes = reconcileNodePromptsOnReferenceChange(prevNodes, prevConnections, result.nodes, result.connections);
        nodesRef.current = nextNodes;
        connectionsRef.current = result.connections;
        setNodes(nextNodes);
        setConnections(result.connections);
        setSelectedNodeIds(new Set(result.selectedIds));
        setSelectedConnectionId(null);
        setToolbarNodeId(result.selectedIds[0] || null);
        setDialogNodeId(null);
        setContextMenu(null);
    }, []);

    const handleImportStoryboard = useCallback(
        (payload: StoryboardImportConfirmPayload) => {
            const defaultVideoModel = payload.model || resolveModelForCapability(effectiveConfig, undefined, "video");
            const result = buildStoryboardImportBatch({
                groupTitle: payload.groupTitle,
                segments: payload.segments,
                existingNodes: nodesRef.current,
                existingConnections: connectionsRef.current,
                selectedNodeIdByKey: payload.selectedNodeIdByKey,
                columns: payload.columns,
                titleMode: payload.titleMode,
                defaultVideoModel,
                defaultVquality: payload.vquality || effectiveConfig.vquality || defaultConfig.vquality,
                videoSize: payload.size,
                videoSeconds: payload.videoSeconds,
                videoGenerateAudio: payload.videoGenerateAudio,
                videoWatermark: payload.videoWatermark,
                videoMode: payload.videoMode,
                viewportCenter: getCanvasCenter(),
            });

            const nextNodes = [...nodesRef.current, result.groupNode, ...result.videoNodes];
            const nextConnections = [...connectionsRef.current, ...result.connections];
            nodesRef.current = nextNodes;
            connectionsRef.current = nextConnections;
            setNodes(nextNodes);
            setConnections(nextConnections);
            setSelectedNodeIds(new Set([result.groupNode.id]));
            setSelectedConnectionId(null);
            setToolbarNodeId(result.groupNode.id);
            setDialogNodeId(null);
            setContextMenu(null);
            setStoryboardImportOpen(false);

            // Smoothly frame the newly created group: fit its width cleanly and align near top when tall.
            const group = result.groupNode;
            const fitWidthK = (size.width * 0.78) / Math.max(group.width, 1);
            const fitHeightK = (size.height * 0.78) / Math.max(group.height, 1);
            const isTallGroup = group.height * fitWidthK > size.height * 0.85;
            const targetK = isTallGroup
                ? Math.min(0.65, Math.max(0.22, fitWidthK))
                : Math.min(0.85, Math.max(0.15, Math.min(fitWidthK, fitHeightK)));
            const worldCenterX = group.position.x + group.width / 2;
            const targetX = size.width / 2 - worldCenterX * targetK;
            const targetY = isTallGroup
                ? 76 - group.position.y * targetK
                : size.height / 2 - (group.position.y + group.height / 2) * targetK;

            if (focusAnimRef.current) cancelAnimationFrame(focusAnimRef.current);
            const start = { ...viewportRef.current };
            const duration = 450;
            const easeOutCubic = (v: number) => 1 - Math.pow(1 - v, 3);
            let startTime: number | null = null;
            const step = (now: number) => {
                if (startTime === null) startTime = now;
                const progress = Math.min((now - startTime) / duration, 1);
                const eased = easeOutCubic(progress);
                setViewport({
                    x: start.x + (targetX - start.x) * eased,
                    y: start.y + (targetY - start.y) * eased,
                    k: start.k + (targetK - start.k) * eased,
                });
                focusAnimRef.current = progress < 1 ? requestAnimationFrame(step) : null;
            };
            focusAnimRef.current = requestAnimationFrame(step);

            const parts = [
                `已导入 ${result.videoNodes.length} 个分镜视频节点并归入分组「${result.groupNode.title}」`,
                result.totalConnectedEdges > 0 ? `自动连线 ${result.totalConnectedEdges} 条素材引用` : "画布中暂未匹配到 @素材",
            ];
            if (result.unmatchedMentionCount > 0) {
                parts.push(`另有 ${result.unmatchedMentionCount} 处 @素材 保留原文`);
            }
            message.success(parts.join("，"));
        },
        [effectiveConfig, getCanvasCenter, message, size.height, size.width],
    );

    const ungroupSelection = useCallback((ids?: Set<string>) => {
        const prevNodes = nodesRef.current;
        const prevConnections = connectionsRef.current;
        const result = applyUngroupSelection(ids || selectedNodeIdsRef.current, prevNodes, prevConnections);
        if (!result) return;
        const nextNodes = reconcileNodePromptsOnReferenceChange(prevNodes, prevConnections, result.nodes, result.connections);
        nodesRef.current = nextNodes;
        connectionsRef.current = result.connections;
        setNodes(nextNodes);
        setConnections(result.connections);
        setSelectedNodeIds(new Set(result.selectedIds));
        setSelectedConnectionId(null);
        setToolbarNodeId(result.selectedIds.length === 1 ? result.selectedIds[0] : null);
        setDialogNodeId(null);
        setContextMenu(null);
    }, []);

    const deleteConnection = useCallback((connectionId: string) => {
        const prevNodes = nodesRef.current;
        const prevConnections = connectionsRef.current;
        const nextConnections = prevConnections.filter((conn) => conn.id !== connectionId);
        const nextNodes = reconcileNodePromptsOnReferenceChange(prevNodes, prevConnections, prevNodes, nextConnections);
        nodesRef.current = nextNodes;
        connectionsRef.current = nextConnections;
        if (nextNodes !== prevNodes) setNodes(nextNodes);
        setConnections(nextConnections);
        setSelectedConnectionId((current) => (current === connectionId ? null : current));
        setContextMenu((current) => (current?.type === "connection" && current.connectionId === connectionId ? null : current));
    }, []);

    const disconnectNodeReference = useCallback((fromNodeId: string, toNodeId: string) => {
        const prevNodes = nodesRef.current;
        const prevConnections = connectionsRef.current;
        const nextConnections = prevConnections.filter((connection) => connection.fromNodeId !== fromNodeId || connection.toNodeId !== toNodeId);
        const nextNodes = reconcileNodePromptsOnReferenceChange(prevNodes, prevConnections, prevNodes, nextConnections);
        nodesRef.current = nextNodes;
        connectionsRef.current = nextConnections;
        if (nextNodes !== prevNodes) setNodes(nextNodes);
        setConnections(nextConnections);
    }, []);

    const startNodeReferenceSelection = useCallback((nodeId: string) => {
        setReferencePickerNodeId(nodeId);
        setSelectedNodeIds(new Set([nodeId]));
        setSelectedConnectionId(null);
        setDialogNodeId(null);
    }, []);

    const exitNodeReferenceSelection = useCallback(() => {
        if (!referencePickerNodeId) return;
        setSelectedNodeIds(new Set([referencePickerNodeId]));
        setDialogNodeId(referencePickerNodeId);
        setReferencePickerNodeId(null);
    }, [referencePickerNodeId]);

    const selectNodeReference = useCallback((fromNodeId: string) => {
        if (!referencePickerNodeId || referenceConnectedNodeIds.has(fromNodeId)) return;
        const source = nodesRef.current.find((node) => node.id === fromNodeId);
        if (!source || !isCanvasReferenceNode(source, nodesRef.current)) return;
        setConnections((prev) => [...prev, { id: nanoid(), fromNodeId, toNodeId: referencePickerNodeId }]);
    }, [referenceConnectedNodeIds, referencePickerNodeId]);

    const connectNodeReferences = useCallback((toNodeId: string, fromNodeIds: string[]): CanvasResourceReference[] => {
        const currentNodes = nodesRef.current;
        const targetNode = currentNodes.find((item) => item.id === toNodeId);
        if (!targetNode) return [];

        const currentConnections = connectionsRef.current;
        const configConnection =
            targetNode.type !== CanvasNodeType.Config
                ? currentConnections.find(
                      (conn) =>
                          conn.fromNodeId === toNodeId &&
                          currentNodes.find((item) => item.id === conn.toNodeId)?.type === CanvasNodeType.Config,
                  )
                : undefined;
        const actualTargetId = configConnection ? configConnection.toNodeId : toNodeId;

        const existingInputNodes = currentConnections
            .filter((conn) => conn.toNodeId === actualTargetId)
            .map((conn) => currentNodes.find((item) => item.id === conn.fromNodeId))
            .filter((item): item is CanvasNodeData => Boolean(item));
        const existingResourceIds = new Set<string>();
        for (const src of existingInputNodes) {
            if (src.type === CanvasNodeType.Group) {
                for (const member of getGroupResourceNodes(src.id, currentNodes)) {
                    existingResourceIds.add(member.id);
                }
            } else {
                existingResourceIds.add(src.id);
            }
        }

        const additions: CanvasConnection[] = [];
        for (const fromNodeId of fromNodeIds) {
            if (!fromNodeId || fromNodeId === actualTargetId || fromNodeId === toNodeId) continue;
            if (existingResourceIds.has(fromNodeId)) continue;
            const source = currentNodes.find((item) => item.id === fromNodeId);
            if (!source || !isCanvasReferenceNode(source, currentNodes)) continue;
            existingResourceIds.add(fromNodeId);
            additions.push({ id: nanoid(), fromNodeId, toNodeId: actualTargetId });
        }

        const nextConnections = additions.length ? [...currentConnections, ...additions] : currentConnections;
        if (additions.length) {
            connectionsRef.current = nextConnections;
            setConnections(nextConnections);
        }
        return buildNodeMentionReferences(targetNode, currentNodes, nextConnections);
    }, []);

    useEffect(() => {
        if (!referencePickerNodeId) return;
        const exit = (event: KeyboardEvent) => {
            if (event.key !== "Escape") return;
            event.preventDefault();
            event.stopImmediatePropagation();
            exitNodeReferenceSelection();
        };
        window.addEventListener("keydown", exit, true);
        return () => window.removeEventListener("keydown", exit, true);
    }, [exitNodeReferenceSelection, referencePickerNodeId]);

    const startNodeRename = useCallback((nodeId: string) => {
        setContextMenu(null);
        setRenamingNodeId(nodeId);
    }, []);

    const endNodeRename = useCallback((nodeId: string) => {
        setRenamingNodeId((current) => (current === nodeId ? null : current));
    }, []);

    const deselectCanvas = useCallback(() => {
        cancelPendingConnectionCreate();
        setSelectedNodeIds(new Set());
        setSelectedConnectionId(null);
        setContextMenu(null);
        setSelectionBox(null);
        setHoveredNodeId(null);
        setToolbarNodeId(null);
        setDialogNodeId(null);
        setRenamingNodeId(null);
    }, [cancelPendingConnectionCreate]);

    const clearCanvas = useCallback(() => {
        setNodes([]);
        setConnections([]);
        setInfoNodeId(null);
        setCropNodeId(null);
        setMaskEditNodeId(null);
        setAngleNodeId(null);
        setPreviewNodeId(null);
        setRunningNodeId(null);
        deselectCanvas();
        setClearConfirmOpen(false);
        cleanupCanvasFiles({ projectId, nodes: [], chatSessions: [] });
    }, [cleanupCanvasFiles, deselectCanvas, projectId]);

    const duplicateNode = useCallback((nodeId: string) => {
        const source = nodesRef.current.find((node) => node.id === nodeId);
        if (!source) return;

        const id = `${source.type}-${Date.now()}-${Math.random().toString(36).slice(2, 7)}`;
        const next: CanvasNodeData = {
            ...source,
            id,
            title: source.type === CanvasNodeType.Video ? nextVideoStoryboardTitle(nodesRef.current) : `${source.title} Copy`,
            position: { x: source.position.x + 36, y: source.position.y + 36 },
            // metadata 要与原节点分开，否则改副本配置会连带改到原件；
            // copiedFrom 让副本在重新生成时把结果覆盖到自己身上（见 handleGenerateNode 的视频分支）。
            metadata: { ...(staticizeNodeMetadata(source.metadata) || {}), copiedFrom: source.id },
        };

        setNodes((prev) => [...prev, next]);
        setConnections((prev) => [...prev, ...carriedReferenceConnections(nodeId, id, nodesRef.current, connectionsRef.current)]);
        setSelectedNodeIds(new Set([id]));
        setSelectedConnectionId(null);
        if (next.type !== CanvasNodeType.Group) setDialogNodeId(id);
    }, []);

    const copySelectedNodes = useCallback(() => {
        const selectedIds = selectedNodeIdsRef.current;
        if (!selectedIds.size) return;

        const copiedNodes = nodesRef.current
            .filter((node) => selectedIds.has(node.id))
            .map((node) => ({
                ...node,
                position: { ...node.position },
                metadata: staticizeNodeMetadata(node.metadata),
            }));

        if (!copiedNodes.length) return;

        clipboardRef.current = {
            nodes: copiedNodes,
            connections: connectionsRef.current.filter((connection) => selectedIds.has(connection.fromNodeId) && selectedIds.has(connection.toNodeId)).map((connection) => ({ ...connection })),
        };
    }, []);

    const pasteCopiedNodes = useCallback(() => {
        const clipboard = clipboardRef.current;
        if (!clipboard?.nodes.length) return false;

        const center = getCanvasCenter();
        const bounds = clipboard.nodes.reduce(
            (acc, node) => ({
                left: Math.min(acc.left, node.position.x),
                top: Math.min(acc.top, node.position.y),
                right: Math.max(acc.right, node.position.x + node.width),
                bottom: Math.max(acc.bottom, node.position.y + node.height),
            }),
            { left: Infinity, top: Infinity, right: -Infinity, bottom: -Infinity },
        );
        const dx = center.x - (bounds.left + bounds.right) / 2;
        const dy = center.y - (bounds.top + bounds.bottom) / 2;
        const idMap = new Map<string, string>();
        const allocatedNodes: CanvasNodeData[] = [...nodesRef.current];
        const nextNodes = clipboard.nodes.map((node, index) => {
            const id = `${node.type}-${Date.now()}-${index}-${Math.random().toString(36).slice(2, 7)}`;
            idMap.set(node.id, id);
            const nextTitle =
                node.type === CanvasNodeType.Video
                    ? nextVideoStoryboardTitle(allocatedNodes)
                    : node.title.endsWith(" Copy")
                      ? node.title
                      : `${node.title} Copy`;
            const pasted: CanvasNodeData = {
                ...node,
                id,
                title: nextTitle,
                position: {
                    x: node.position.x + dx,
                    y: node.position.y + dy,
                },
                // 粘贴出来的同样是副本：重新生成时覆盖自己，不再往下游派生节点。
                metadata: { ...(node.metadata || {}), copiedFrom: node.id },
            };
            allocatedNodes.push(pasted);
            return pasted;
        });

        const pastedNodes = nextNodes.map((node) => {
            const groupId = node.metadata?.groupId;
            if (!groupId) return node;
            return { ...node, metadata: { ...node.metadata, groupId: idMap.get(groupId) } };
        });

        const nextConnections = clipboard.connections.flatMap((connection, index) => {
            const fromNodeId = idMap.get(connection.fromNodeId);
            const toNodeId = idMap.get(connection.toNodeId);
            if (!fromNodeId || !toNodeId) return [];
            return [
                {
                    ...connection,
                    id: `conn-${Date.now()}-${index}-${Math.random().toString(36).slice(2, 7)}`,
                    fromNodeId,
                    toNodeId,
                },
            ];
        });

        // 选区内部的连线整体重建；跨选区的「参考」连线由 carriedReferenceConnections 补上。
        const copiedIds = new Set(idMap.keys());
        const carriedConnections = clipboard.nodes.flatMap((node) => {
            const nextNodeId = idMap.get(node.id);
            if (!nextNodeId) return [];
            return carriedReferenceConnections(node.id, nextNodeId, nodesRef.current, connectionsRef.current, copiedIds);
        });

        setNodes((prev) => [...prev, ...pastedNodes]);
        setConnections((prev) => [...prev, ...nextConnections, ...carriedConnections]);
        setSelectedNodeIds(new Set(pastedNodes.map((node) => node.id)));
        setSelectedConnectionId(null);
        setContextMenu(null);
        setDialogNodeId(pastedNodes[0]?.type === CanvasNodeType.Group ? null : pastedNodes[0]?.id || null);
        return true;
    }, [getCanvasCenter]);

    const resetViewport = useCallback(() => {
        setViewport({ x: size.width / 2, y: size.height / 2, k: 1 });
        setContextMenu(null);
    }, [size.height, size.width]);

    const focusNode = useCallback(
        (nodeId: string) => {
            const node = nodesRef.current.find((item) => item.id === nodeId);
            if (!node) return;
            const worldX = node.position.x + node.width / 2;
            const worldY = node.position.y + node.height / 2;
            const k = Math.min(Math.max(Math.min((size.width * 0.6) / node.width, (size.height * 0.6) / node.height), 0.05), 1);
            const target = { x: size.width / 2 - worldX * k, y: size.height / 2 - worldY * k, k };
            setSelectedNodeIds(new Set([nodeId]));
            setSelectedConnectionId(null);
            setContextMenu(null);

            if (focusAnimRef.current) cancelAnimationFrame(focusAnimRef.current);
            const start = { ...viewportRef.current };
            const duration = 450;
            const easeOutCubic = (t: number) => 1 - Math.pow(1 - t, 3);
            let startTime: number | null = null;
            const step = (now: number) => {
                if (startTime === null) startTime = now;
                const progress = Math.min((now - startTime) / duration, 1);
                const t = easeOutCubic(progress);
                setViewport({ x: start.x + (target.x - start.x) * t, y: start.y + (target.y - start.y) * t, k: start.k + (target.k - start.k) * t });
                focusAnimRef.current = progress < 1 ? requestAnimationFrame(step) : null;
            };
            focusAnimRef.current = requestAnimationFrame(step);
        },
        [size.height, size.width],
    );

    useEffect(
        () => () => {
            batchSubmitCancelRef.current = true;
            if (focusAnimRef.current) cancelAnimationFrame(focusAnimRef.current);
        },
        [],
    );

    const setZoomScale = useCallback(
        (scale: number) => {
            const nextScale = Math.min(Math.max(scale, 0.05), 5);
            setViewport((prev) => ({
                x: size.width / 2 - ((size.width / 2 - prev.x) / prev.k) * nextScale,
                y: size.height / 2 - ((size.height / 2 - prev.y) / prev.k) * nextScale,
                k: nextScale,
            }));
            setContextMenu(null);
        },
        [size.height, size.width],
    );

    const applyHistory = useCallback((entry: CanvasHistoryEntry) => {
        if (historyCommitTimerRef.current) {
            clearTimeout(historyCommitTimerRef.current);
            historyCommitTimerRef.current = null;
        }
        applyingHistoryRef.current = true;
        setNodes(entry.nodes);
        setConnections(entry.connections);
        setChatSessions(entry.chatSessions);
        setActiveChatId(entry.activeChatId);
        setBackgroundMode(entry.backgroundMode);
        setShowImageInfo(entry.showImageInfo);
        setSelectedNodeIds(new Set());
        setSelectedConnectionId(null);
        setContextMenu(null);
        setTimeout(() => {
            lastHistoryRef.current = entry;
            applyingHistoryRef.current = false;
            setHistoryState({ canUndo: historyRef.current.past.length > 0, canRedo: historyRef.current.future.length > 0 });
        });
    }, []);

    const undoCanvas = useCallback(() => {
        const previous = historyRef.current.past.pop();
        const current = lastHistoryRef.current;
        if (!previous || !current) return;
        historyRef.current.future.push(current);
        applyHistory(previous);
    }, [applyHistory]);

    const redoCanvas = useCallback(() => {
        const next = historyRef.current.future.pop();
        const current = lastHistoryRef.current;
        if (!next || !current) return;
        historyRef.current.past.push(current);
        applyHistory(next);
    }, [applyHistory]);

    const createAndOpenProject = useCallback(() => {
        const id = createProject(t("canvas.defaultTitle", { count: useCanvasStore.getState().projects.length + 1 }));
        navigate(`/canvas/${id}`);
    }, [createProject, navigate, t]);

    const deleteCurrentProject = useCallback(() => {
        if (cloudPushTimerRef.current) {
            clearTimeout(cloudPushTimerRef.current);
            cloudPushTimerRef.current = null;
        }
        deleteProjects([projectId]);
        void deleteProjectsFromCloud([projectId]);
        cleanupAssetImages();
        navigate("/canvas");
    }, [cleanupAssetImages, deleteProjects, navigate, projectId]);

    const exportCurrentProject = useCallback(async () => {
        const project = useCanvasStore.getState().projects.find((item) => item.id === projectId);
        if (!project) return message.error(t("canvas.projectPage.notFound"));
        const hide = message.loading(t("canvas.projectPage.exporting"), 0);
        try {
            await exportCanvasProjects([project], project.title || t("canvas.title"));
            message.success(t("canvas.projectPage.exported"));
        } catch (error) {
            console.error(error);
            message.error(t("canvas.sidePanel.exportFailed"));
        } finally {
            hide();
        }
    }, [message, projectId, t]);

    const handleCanvasMouseDown = useCallback(
        (event: ReactPointerEvent<HTMLDivElement>) => {
            setContextMenu(null);
            setNodeCreatePosition(null);
            setHoveredNodeId(null);
            setToolbarNodeId(null);
            setDialogNodeId(null);
            if (pendingConnectionCreateRef.current) cancelPendingConnectionCreate();
            if (event.button !== 0) return;

            const world = screenToCanvas(event.clientX, event.clientY);
            const nextSelectionBox = {
                startWorldX: world.x,
                startWorldY: world.y,
                currentWorldX: world.x,
                currentWorldY: world.y,
                additive: event.shiftKey,
                initialSelectedNodeIds: event.shiftKey ? Array.from(selectedNodeIdsRef.current) : [],
            };
            selectionBoxRef.current = nextSelectionBox;
            setSelectionBox(nextSelectionBox);
            if (!event.shiftKey) {
                setSelectedNodeIds(new Set());
            }

            setSelectedConnectionId(null);
        },
        [cancelPendingConnectionCreate, screenToCanvas],
    );

    // Selection-only logic shared by the bubbling drag entry point and outer capture handler.
    // Returns the single target ID after the click, or null for multi-selection or deselection, to sync the toolbar.
    const selectNodeByEvent = useCallback((event: Pick<ReactMouseEvent, "shiftKey" | "metaKey" | "ctrlKey">, nodeId: string) => {
        const nextSelected = new Set(selectedNodeIdsRef.current);
        if (event.shiftKey || event.metaKey || event.ctrlKey) {
            if (nextSelected.has(nodeId)) nextSelected.delete(nodeId);
            else nextSelected.add(nodeId);
        } else if (!nextSelected.has(nodeId)) {
            nextSelected.clear();
            nextSelected.add(nodeId);
        }
        setSelectedNodeIds(nextSelected);
        const soloId = nextSelected.size === 1 && nextSelected.has(nodeId) ? nodeId : null;
        setToolbarNodeId(soloId);
        return { nextSelected, soloId };
    }, []);

    // Capture-phase selection lets any inner element, including textarea or iframe, select the node and show its toolbar.
    // It only selects; body onMouseDown still starts dragging, so text selection inside editors does not drag the node.
    // Cache the capture result for the following bubbling drag handler to avoid applying shift-selection twice.
    const pendingSelectionRef = useRef<Set<string> | null>(null);
    const handleNodeSelectCapture = useCallback(
        (event: ReactMouseEvent, nodeId: string) => {
            if (event.button !== 0) return;
            setContextMenu(null);
            setHoveredNodeId(null);
            setSelectedConnectionId(null);
            const { nextSelected } = selectNodeByEvent(event, nodeId);
            pendingSelectionRef.current = nextSelected;
        },
        [selectNodeByEvent],
    );

    const handleNodeMouseDown = useCallback((event: ReactMouseEvent, nodeId: string) => {
        event.stopPropagation();
        // Capture already selected the node; this only starts dragging, with a fallback selection if capture did not run.
        const currentNodes = nodesRef.current;
        const nextSelected = pendingSelectionRef.current ?? selectNodeByEvent(event, nodeId).nextSelected;
        pendingSelectionRef.current = null;
        const dragIds = new Set(nextSelected);
        currentNodes.forEach((node) => {
            if (!nextSelected.has(node.id)) return;
            if (node.type === CanvasNodeType.Group) {
                currentNodes.forEach((child) => {
                    if (child.metadata?.groupId === node.id) dragIds.add(child.id);
                });
            }
        });
        const initialSelectedNodes = new Map(currentNodes.filter((node) => dragIds.has(node.id)).map((node): [string, { x: number; y: number }] => [node.id, { x: node.position.x, y: node.position.y }]));
        dragRef.current = {
            isDraggingNode: true,
            hasMoved: false,
            startX: event.clientX,
            startY: event.clientY,
            initialSelectedNodes,
            movedIds: new Set(initialSelectedNodes.keys()),
        };
        historyPausedRef.current = true;
        nodeDraggingRef.current = true;
        setIsNodeDragging(true);
    }, []);

    const finishNodeDrag = useCallback((clientX?: number, clientY?: number) => {
        if (rafRef.current) {
            cancelAnimationFrame(rafRef.current);
            rafRef.current = null;
        }
        if (!dragRef.current.isDraggingNode) return;

        const wasClick = !dragRef.current.hasMoved && dragRef.current.initialSelectedNodes.size === 1;
        const clickedNodeId = dragRef.current.initialSelectedNodes.keys().next().value;
        const currentViewport = viewportRef.current;
        const dx = clientX == null ? 0 : (clientX - dragRef.current.startX) / currentViewport.k;
        const dy = clientY == null ? 0 : (clientY - dragRef.current.startY) / currentViewport.k;
        const initialPositions = dragRef.current.initialSelectedNodes;
        const movedIds = dragRef.current.movedIds;

        historyPausedRef.current = false;
        nodeDraggingRef.current = false;
        setIsNodeDragging(false);
        setDropTargetGroupId(null);
        if (dragRef.current.hasMoved && clientX != null && clientY != null) {
            setNodes((prev) => {
                const moved = prev.map((node) => {
                    const initial = initialPositions.get(node.id);
                    return initial ? { ...node, position: { x: initial.x + dx, y: initial.y + dy } } : node;
                });
                const targetGroup = findGroupDropTarget(movedIds, moved);
                if (targetGroup) return snapNodesIntoGroup(movedIds, moved, targetGroup);
                return moved.map((node) => {
                    if (!movedIds.has(node.id) || node.type === CanvasNodeType.Group) return node;
                    const groupId = findContainingGroupId(node, moved);
                    if (node.metadata?.groupId === groupId) return node;
                    return { ...node, metadata: { ...node.metadata, groupId } };
                });
            });
        }

        dragRef.current.isDraggingNode = false;
        dragRef.current.hasMoved = false;
        dragRef.current.initialSelectedNodes = new Map();
        dragRef.current.movedIds = new Set();
        if (wasClick && clickedNodeId) {
            const clickedNode = nodesRef.current.find((node) => node.id === clickedNodeId);
            const clickedDefinition = clickedNode ? getNodeDefinition(clickedNode.type) : undefined;
            if (clickedDefinition?.hidePanel) {
                // Clicking a display-only plugin node selects it without opening a lower panel.
                setDialogNodeId((current) => (current === clickedNodeId ? current : null));
            } else if (clickedNode?.type !== CanvasNodeType.Group) {
                setDialogNodeId(clickedNodeId);
            }
        }
    }, []);

    const handleGlobalMouseMove = useCallback(
        (event: MouseEvent) => {
            const currentViewport = viewportRef.current;

            if (dragRef.current.isDraggingNode) {
                const dx = (event.clientX - dragRef.current.startX) / currentViewport.k;
                const dy = (event.clientY - dragRef.current.startY) / currentViewport.k;
                const initialPositions = dragRef.current.initialSelectedNodes;
                const movedIds = dragRef.current.movedIds;
                if (Math.abs(event.clientX - dragRef.current.startX) > 3 || Math.abs(event.clientY - dragRef.current.startY) > 3) {
                    dragRef.current.hasMoved = true;
                }

                // Drop-target detection and node updates both run once per frame; mousemove can fire far more often than the display refreshes.
                if (rafRef.current) cancelAnimationFrame(rafRef.current);
                rafRef.current = requestAnimationFrame(() => {
                    const previewNodes = nodesRef.current.map((node) => {
                        const initial = initialPositions.get(node.id);
                        return initial ? { ...node, position: { x: initial.x + dx, y: initial.y + dy } } : node;
                    });
                    setDropTargetGroupId(findGroupDropTarget(movedIds, previewNodes)?.id || null);
                    setNodes((prev) =>
                        prev.map((node) => {
                            const initial = initialPositions.get(node.id);
                            return initial ? { ...node, position: { x: initial.x + dx, y: initial.y + dy } } : node;
                        }),
                    );
                    rafRef.current = null;
                });
                return;
            }

            if (connectingParamsRef.current && !pendingConnectionCreateRef.current) {
                const dropTarget = getConnectionDropTarget(event.clientX, event.clientY, connectingParamsRef.current);
                connectionTargetNodeIdRef.current = dropTarget.nodeId;
                setConnectionTargetNodeId(dropTarget.nodeId);
                setMouseWorld(screenToCanvas(event.clientX, event.clientY));
            }
        },
        [finishNodeDrag, getConnectionDropTarget, screenToCanvas],
    );

    const handleGlobalPointerMove = useCallback(
        (event: PointerEvent) => {
            const currentSelection = selectionBoxRef.current;
            if (!currentSelection) return;

            if (event.buttons === 0) {
                selectionBoxRef.current = null;
                setSelectionBox(null);
                return;
            }

            const world = screenToCanvas(event.clientX, event.clientY);
            const rectX = Math.min(currentSelection.startWorldX, world.x);
            const rectY = Math.min(currentSelection.startWorldY, world.y);
            const rectW = Math.abs(world.x - currentSelection.startWorldX);
            const rectH = Math.abs(world.y - currentSelection.startWorldY);
            const nextSelected = new Set<string>(currentSelection.additive ? currentSelection.initialSelectedNodeIds : []);

            nodesRef.current
                .forEach((node) => {
                    const intersects = rectX < node.position.x + node.width && rectX + rectW > node.position.x && rectY < node.position.y + node.height && rectY + rectH > node.position.y;

                    if (intersects) nextSelected.add(node.id);
                });

            const nextSelectionBox = { ...currentSelection, currentWorldX: world.x, currentWorldY: world.y };
            selectionBoxRef.current = nextSelectionBox;
            setSelectionBox(nextSelectionBox);
            setSelectedNodeIds(nextSelected);
        },
        [screenToCanvas],
    );

    const handleGlobalMouseUp = useCallback(
        (event: MouseEvent) => {
            finishNodeDrag(event.clientX, event.clientY);

            selectionBoxRef.current = null;
            setSelectionBox(null);

            if (pendingConnectionCreateRef.current) return;

            const currentConnection = connectingParamsRef.current;
            if (currentConnection) {
                const dropTarget = getConnectionDropTarget(event.clientX, event.clientY, currentConnection);
                if (dropTarget.nodeId) {
                    connectNodes(currentConnection, dropTarget.nodeId);
                    setConnecting(null);
                } else if (dropTarget.isNearNode) {
                    setConnecting(null);
                } else {
                    setMouseWorld(screenToCanvas(event.clientX, event.clientY));
                    setPendingConnectionCreate({ connection: currentConnection, position: screenToCanvas(event.clientX, event.clientY) });
                }
            }
        },
        [connectNodes, finishNodeDrag, getConnectionDropTarget, screenToCanvas, setConnecting],
    );

    useEffect(() => {
        const handlePointerUp = (event: PointerEvent) => finishNodeDrag(event.clientX, event.clientY);
        const cancelNodeDrag = () => finishNodeDrag();
        window.addEventListener("mousemove", handleGlobalMouseMove);
        window.addEventListener("mouseup", handleGlobalMouseUp);
        window.addEventListener("pointerup", handlePointerUp);
        window.addEventListener("pointercancel", cancelNodeDrag);
        window.addEventListener("blur", cancelNodeDrag);
        window.addEventListener("pointermove", handleGlobalPointerMove);
        return () => {
            window.removeEventListener("mousemove", handleGlobalMouseMove);
            window.removeEventListener("mouseup", handleGlobalMouseUp);
            window.removeEventListener("pointerup", handlePointerUp);
            window.removeEventListener("pointercancel", cancelNodeDrag);
            window.removeEventListener("blur", cancelNodeDrag);
            window.removeEventListener("pointermove", handleGlobalPointerMove);
        };
    }, [finishNodeDrag, handleGlobalMouseMove, handleGlobalMouseUp, handleGlobalPointerMove]);

    const createImageFileNode = useCallback(async (file: File, position: Position) => {
        const image = await uploadImage(file);
        const fallback = NODE_DEFAULT_SIZE[CanvasNodeType.Image];
        const size = nodeSizeByWidth(image.width || fallback.width, image.height || fallback.height);
        const id = `image-${Date.now()}-${Math.random().toString(36).slice(2, 7)}`;
        const newNode: CanvasNodeData = {
            id,
            type: CanvasNodeType.Image,
            title: file.name,
            position: { x: position.x - size.width / 2, y: position.y - size.height / 2 },
            width: size.width,
            height: size.height,
            metadata: imageMetadata(image),
        };

        setNodes((prev) => [...prev, newNode]);
        setSelectedNodeIds(new Set([id]));
        setSelectedConnectionId(null);
        setDialogNodeId(id);
    }, []);

    const createVideoFileNode = useCallback(
        async (file: File, position: Position) => {
            try {
                assertCanvasMediaSize(file, "video", file.name);
                const video = await uploadMediaFile(file, "video");
                const size = nodeSizeByWidth(video.width || 1280, video.height || 720);
                const id = `video-${Date.now()}-${Math.random().toString(36).slice(2, 7)}`;
                setNodes((prev) => [
                    ...prev,
                    {
                        id,
                        type: CanvasNodeType.Video,
                        title: file.name,
                        position: { x: position.x - size.width / 2, y: position.y - size.height / 2 },
                        width: size.width,
                        height: size.height,
                        metadata: videoMetadata(video),
                    },
                ]);
                setSelectedNodeIds(new Set([id]));
                setSelectedConnectionId(null);
                setDialogNodeId(id);
            } catch (error) {
                message.error(error instanceof Error && error.message ? error.message : t("canvas.sidePanel.addFailed"));
            }
        },
        [message, t],
    );

    const createAudioFileNode = useCallback(
        async (file: File, position: Position) => {
            try {
                assertCanvasMediaSize(file, "audio", file.name);
                const audio = await uploadMediaFile(file, "audio");
                const spec = NODE_DEFAULT_SIZE[CanvasNodeType.Audio];
                const id = `audio-${Date.now()}-${Math.random().toString(36).slice(2, 7)}`;
                setNodes((prev) => [
                    ...prev,
                    {
                        id,
                        type: CanvasNodeType.Audio,
                        title: file.name,
                        position: { x: position.x - spec.width / 2, y: position.y - spec.height / 2 },
                        width: spec.width,
                        height: spec.height,
                        metadata: audioMetadata(audio),
                    },
                ]);
                setSelectedNodeIds(new Set([id]));
                setSelectedConnectionId(null);
            } catch (error) {
                message.error(error instanceof Error && error.message ? error.message : t("canvas.sidePanel.addFailed"));
            }
        },
        [message, t],
    );

    const prepareMediaFileNode = useCallback(
        async (file: File): Promise<Omit<CanvasNodeData, "position"> | null> => {
            try {
                if (isAudioFile(file)) {
                    assertCanvasMediaSize(file, "audio", file.name);
                    const audio = await uploadMediaFile(file, "audio");
                    const spec = NODE_DEFAULT_SIZE[CanvasNodeType.Audio];
                    return {
                        id: `audio-${Date.now()}-${Math.random().toString(36).slice(2, 7)}`,
                        type: CanvasNodeType.Audio,
                        title: file.name,
                        width: spec.width,
                        height: spec.height,
                        metadata: audioMetadata(audio),
                    };
                }
                if (file.type.startsWith("video/")) {
                    assertCanvasMediaSize(file, "video", file.name);
                    const video = await uploadMediaFile(file, "video");
                    const videoSize = nodeSizeByWidth(video.width || 1280, video.height || 720);
                    return {
                        id: `video-${Date.now()}-${Math.random().toString(36).slice(2, 7)}`,
                        type: CanvasNodeType.Video,
                        title: file.name,
                        width: videoSize.width,
                        height: videoSize.height,
                        metadata: videoMetadata(video),
                    };
                }
                const image = await uploadImage(file);
                const fallback = NODE_DEFAULT_SIZE[CanvasNodeType.Image];
                const imageSize = nodeSizeByWidth(image.width || fallback.width, image.height || fallback.height);
                return {
                    id: `image-${Date.now()}-${Math.random().toString(36).slice(2, 7)}`,
                    type: CanvasNodeType.Image,
                    title: file.name,
                    width: imageSize.width,
                    height: imageSize.height,
                    metadata: imageMetadata(image),
                };
            } catch (error) {
                message.error(error instanceof Error && error.message ? error.message : t("canvas.sidePanel.addFailed"));
                return null;
            }
        },
        [message, t],
    );

    const importMediaFilesAtPosition = useCallback(
        async (files: File[], anchor: Position, options?: { align?: "first-centered" | "top-left" }) => {
            if (!files.length) return;
            // 并发限制 4，保持原始文件顺序，读取真实宽高后统一做非重叠网格排布。
            const results: Array<Omit<CanvasNodeData, "position"> | null> = new Array(files.length).fill(null);
            let cursor = 0;
            const workerCount = Math.min(4, files.length);
            await Promise.all(
                Array.from({ length: workerCount }, async () => {
                    while (cursor < files.length) {
                        const idx = cursor++;
                        results[idx] = await prepareMediaFileNode(files[idx]);
                    }
                }),
            );
            const ready = results.filter((item): item is Omit<CanvasNodeData, "position"> => Boolean(item));
            if (!ready.length) return;

            const placed: CanvasNodeData[] = layoutBatchNodesGrid(ready, anchor, {
                align: options?.align ?? "first-centered",
            });
            setNodes((prev) => [...prev, ...placed]);
            setSelectedNodeIds(new Set(placed.map((item) => item.id)));
            setSelectedConnectionId(null);
            if (placed.length === 1 && placed[0].type !== CanvasNodeType.Audio) {
                setDialogNodeId(placed[0].id);
            } else {
                // 批量导入时不自动展开 600px 提示词面板遮挡网格，保持素材和名称完整可见。
                setDialogNodeId(null);
            }
        },
        [prepareMediaFileNode],
    );

    const createTextNodeFromClipboard = useCallback(
        (text: string) => {
            const trimmed = text.trim();
            if (!trimmed) return false;

            const node = {
                ...createCanvasNode(CanvasNodeType.Text, getCanvasCenter(), { content: trimmed, status: NODE_STATUS_SUCCESS }),
                title: trimmed.slice(0, 32) || t("canvas.projectPage.clipboardText"),
            };

            setNodes((prev) => [...prev, node]);
            setSelectedNodeIds(new Set([node.id]));
            setSelectedConnectionId(null);
            setContextMenu(null);
            setDialogNodeId(node.id);
            return true;
        },
        [getCanvasCenter, t],
    );

    const pasteSystemClipboard = useCallback(async () => {
        if (!navigator.clipboard) return;

        const items = await navigator.clipboard.read();
        const imageItem = items.find((item) => item.types.some((type) => type.startsWith("image/")));
        if (imageItem) {
            const imageType = imageItem.types.find((type) => type.startsWith("image/"));
            if (!imageType) return;
            const blob = await imageItem.getType(imageType);
            const file = new File([blob], "clipboard-image.png", { type: imageType });
            void createImageFileNode(file, getCanvasCenter());
            message.success(t("canvas.projectPage.clipboardImageAdded"));
            return;
        }

        const text = await navigator.clipboard.readText();
        if (createTextNodeFromClipboard(text)) message.success(t("canvas.projectPage.clipboardTextAdded"));
    }, [createImageFileNode, createTextNodeFromClipboard, getCanvasCenter, message, t]);

    useEffect(() => {
        const handleKeyDown = (event: KeyboardEvent) => {
            const target = event.target instanceof Element ? event.target : null;
            if (event.target instanceof HTMLInputElement || event.target instanceof HTMLTextAreaElement || event.target instanceof HTMLSelectElement || target?.closest("[contenteditable='true'],[data-canvas-no-zoom],[data-canvas-shortcuts-ignore]")) return;

            const key = event.key.toLowerCase();
            const isModifierShortcut = event.metaKey || event.ctrlKey;

            if (isModifierShortcut && key === "c" && window.getSelection()?.toString()) return;

            if (isModifierShortcut && !event.altKey && key === "z") {
                event.preventDefault();
                if (event.shiftKey) redoCanvas();
                else undoCanvas();
                return;
            }

            if (isModifierShortcut && !event.altKey && key === "y") {
                event.preventDefault();
                redoCanvas();
                return;
            }

            if (isModifierShortcut && !event.altKey && key === "a") {
                event.preventDefault();
                setSelectedNodeIds(new Set(nodesRef.current.map((node) => node.id)));
                setSelectedConnectionId(null);
                setContextMenu(null);
                setSelectionBox(null);
                return;
            }

            if (isModifierShortcut && !event.altKey && key === "g") {
                if (event.shiftKey) {
                    if (canUngroupSelectedNodes(selectedNodeIdsRef.current, nodesRef.current)) {
                        event.preventDefault();
                        ungroupSelection();
                    }
                    return;
                }
                if (canGroupSelectedNodes(selectedNodeIdsRef.current, nodesRef.current)) {
                    event.preventDefault();
                    groupSelection();
                }
                return;
            }

            if (isModifierShortcut && !event.altKey && key === "c") {
                event.preventDefault();
                copySelectedNodes();
                return;
            }

            if (isModifierShortcut && !event.altKey && key === "v") {
                event.preventDefault();
                if (!pasteCopiedNodes()) void pasteSystemClipboard();
                return;
            }

            if (!isModifierShortcut && !event.altKey && !event.shiftKey && event.key === "F2") {
                if (selectedNodeIdsRef.current.size === 1) {
                    const [onlyNodeId] = selectedNodeIdsRef.current;
                    if (onlyNodeId) {
                        event.preventDefault();
                        startNodeRename(onlyNodeId);
                    }
                }
                return;
            }

            if (event.key === "Delete" || event.key === "Backspace") {
                if (selectedNodeIdsRef.current.size) {
                    deleteNodes(new Set(selectedNodeIdsRef.current));
                } else if (selectedConnectionId) {
                    deleteConnection(selectedConnectionId);
                }
            }

            if (event.key === "Escape") {
                setSelectedNodeIds(new Set());
                setSelectedConnectionId(null);
                setContextMenu(null);
                setNodeCreatePosition(null);
                setSelectionBox(null);
                setConnecting(null);
                setHoveredNodeId(null);
                setToolbarNodeId(null);
                setDialogNodeId(null);
                setInfoNodeId(null);
                setRenamingNodeId(null);
                setCropNodeId(null);
                setMaskEditNodeId(null);
                setPendingConnectionCreate(null);
            }
        };

        window.addEventListener("keydown", handleKeyDown);
        return () => window.removeEventListener("keydown", handleKeyDown);
    }, [copySelectedNodes, deleteConnection, deleteNodes, groupSelection, pasteCopiedNodes, pasteSystemClipboard, redoCanvas, selectedConnectionId, setConnecting, startNodeRename, undoCanvas, ungroupSelection]);

    const handleConnectStart = useCallback(
        (event: ReactMouseEvent, nodeId: string, handleType: "source" | "target") => {
            event.stopPropagation();
            setMouseWorld(screenToCanvas(event.clientX, event.clientY));
            setConnecting({ nodeId, handleType });
            connectionTargetNodeIdRef.current = null;
            setConnectionTargetNodeId(null);
            setSelectedConnectionId(null);
        },
        [screenToCanvas, setConnecting],
    );

    const handleNodeResize = useCallback((nodeId: string, width: number, height: number, position?: Position) => {
        setNodes((prev) => prev.map((node) => (node.id === nodeId ? { ...node, width, height, position: position || node.position } : node)));
    }, []);

    const handleNodeResizeStart = useCallback(() => {
        setIsNodeResizing(true);
    }, []);
    const handleNodeResizeEnd = useCallback(() => setIsNodeResizing(false), []);

    const toggleNodeFreeResize = useCallback((nodeId: string) => {
        setNodes((prev) =>
            prev.map((node) => {
                if (node.id !== nodeId) return node;
                const freeResize = !node.metadata?.freeResize;
                if (freeResize || node.type !== CanvasNodeType.Image) return { ...node, metadata: { ...node.metadata, freeResize } };
                const ratio = (node.metadata?.naturalWidth || node.width) / (node.metadata?.naturalHeight || node.height || 1);
                const height = node.width / ratio;
                return { ...node, height, position: { x: node.position.x, y: node.position.y + node.height / 2 - height / 2 }, metadata: { ...node.metadata, freeResize } };
            }),
        );
    }, []);

    const handleNodeContentChange = useCallback((nodeId: string, content: string) => {
        setNodes((prev) =>
            prev.map((node) =>
                node.id === nodeId
                    ? { ...node, metadata: { ...node.metadata, content, texts: node.metadata?.texts?.map((text) => (text.id === node.metadata?.primaryTextId ? { ...text, content } : text)) } }
                    : node,
            ),
        );
    }, []);

    const handleNodeTitleChange = useCallback((nodeId: string, title: string) => {
        setNodes((prev) => prev.map((node) => (node.id === nodeId ? { ...node, title } : node)));
    }, []);

    const handleBatchRenameGroup = useCallback(
        (payload: GroupBatchRenamePayload) => {
            const entries = Object.entries(payload.titlesByNodeId);
            if (!entries.length) {
                setBatchRenameGroupId(null);
                return;
            }
            const titleMap = new Map(entries);
            let updatedCount = 0;
            const prevNodes = nodesRef.current;
            const nextNodes = prevNodes.map((node) => {
                const nextTitle = titleMap.get(node.id);
                if (nextTitle === undefined || nextTitle === node.title) return node;
                updatedCount += 1;
                return { ...node, title: nextTitle };
            });
            setBatchRenameGroupId(null);
            if (updatedCount > 0) {
                nodesRef.current = nextNodes;
                setNodes(nextNodes);
                message.success(`已批量重命名 ${updatedCount} 个组内节点`);
            } else {
                message.info("节点名称均未发生变化");
            }
        },
        [message],
    );

    const toggleBatchExpanded = useCallback((nodeId: string) => {
        setExpandedBatchNodeIds((current) => {
            const next = new Set(current);
            if (next.has(nodeId)) next.delete(nodeId);
            else next.add(nodeId);
            return next;
        });
    }, []);

    const setBatchPrimary = useCallback((nodeId: string, itemId: string) => {
        setNodes((prev) =>
            prev.map((node) => {
                if (node.id !== nodeId) return node;
                if (node.type === CanvasNodeType.Text) {
                    const text = node.metadata?.texts?.find((item) => item.id === itemId);
                    return text?.content ? { ...node, metadata: { ...node.metadata, content: text.content, primaryTextId: text.id } } : node;
                }
                const image = node.metadata?.images?.find((item) => item.id === itemId);
                if (!image?.content) return node;
                const edge = Math.max(node.width, node.height);
                const size = node.metadata?.freeResize ? { width: node.width, height: node.height } : fitNodeSize(image.naturalWidth, image.naturalHeight, edge, edge);
                return {
                    ...node,
                    position: { x: node.position.x + node.width / 2 - size.width / 2, y: node.position.y + node.height / 2 - size.height / 2 },
                    ...size,
                    metadata: {
                        ...node.metadata,
                        content: image.content,
                        storageKey: image.storageKey,
                        naturalWidth: image.naturalWidth,
                        naturalHeight: image.naturalHeight,
                        bytes: image.bytes,
                        mimeType: image.mimeType,
                        primaryImageId: image.id,
                    },
                };
            }),
        );
    }, []);

    const duplicateBatchImage = useCallback((node: CanvasNodeData, imageId: string) => {
        const image = node.metadata?.images?.find((item) => item.id === imageId);
        if (!image?.content) return;
        const id = nanoid();
        const edge = Math.max(node.width, node.height);
        const size = fitNodeSize(image.naturalWidth, image.naturalHeight, edge, edge);
        const copy: CanvasNodeData = {
            id,
            type: CanvasNodeType.Image,
            title: node.title,
            position: { x: node.position.x + node.width * 2 + 96, y: node.position.y + node.height / 2 - size.height / 2 },
            ...size,
            metadata: {
                content: image.content,
                storageKey: image.storageKey,
                naturalWidth: image.naturalWidth,
                naturalHeight: image.naturalHeight,
                bytes: image.bytes,
                mimeType: image.mimeType,
                status: NODE_STATUS_SUCCESS,
                prompt: node.metadata?.prompt,
                generationType: node.metadata?.generationType,
                model: node.metadata?.model,
                size: node.metadata?.size,
                quality: node.metadata?.quality,
                background: node.metadata?.background,
                references: node.metadata?.references,
            },
        };
        setNodes((prev) => [...prev, copy]);
        setSelectedNodeIds(new Set([id]));
        setSelectedConnectionId(null);
        setDialogNodeId(id);
    }, []);

    const handleNodePromptChange = useCallback((nodeId: string, prompt: string) => {
        setNodes((prev) => prev.map((node) => (node.id === nodeId ? { ...node, metadata: { ...node.metadata, prompt } } : node)));
    }, []);

    const handleConfigNodeChange = useCallback((nodeId: string, patch: Partial<CanvasNodeData["metadata"]>) => {
        setNodes((prev) => prev.map((node) => (node.id === nodeId ? applyNodeConfigPatch(node, patch) : node)));
    }, []);

    const downloadMediaWithFilename = useCallback(
        async ({
            content,
            storageKey,
            mimeType,
            kind,
            baseName,
            loadingKey,
        }: {
            content: string;
            storageKey?: string;
            mimeType?: string;
            kind: "image" | "video" | "audio";
            baseName: string;
            loadingKey: string;
        }) => {
            const fallbackExt =
                kind === "video"
                    ? extensionFromMimeOrUrl(mimeType || "video/mp4", content, "video")
                    : kind === "audio"
                      ? audioExtension(mimeType)
                      : imageExtension(content);

            if (content.startsWith("data:") || content.startsWith("blob:")) {
                saveAs(content, `${baseName}.${fallbackExt}`);
                return;
            }

            if (storageKey && !storageKey.startsWith("media/")) {
                try {
                    const localBlob = await getMediaBlob(storageKey);
                    if (localBlob?.size) {
                        const ext = extensionFromMimeOrUrl(localBlob.type || mimeType || "", content, kind);
                        saveAs(localBlob, `${baseName}.${ext}`);
                        return;
                    }
                } catch {
                    // fall through to URL fetch
                }
            }

            message.loading({ content: t("batchDownload.statusDownloading"), key: loadingKey, duration: 0 });
            try {
                const mediaUrl = (await resolveMediaUrl(storageKey || undefined, content)) || content;
                const blob = await fetchMediaBlob(mediaUrl);
                const ext = extensionFromMimeOrUrl(blob.type || mimeType || "", mediaUrl, kind);
                saveAs(blob, `${baseName}.${ext}`);
            } catch {
                if (content) saveAs(content, `${baseName}.${fallbackExt}`);
            } finally {
                message.destroy(loadingKey);
            }
        },
        [message, t],
    );

    const downloadNodeImage = useCallback(
        (node: CanvasNodeData) => {
            if (node.type !== CanvasNodeType.Image && node.type !== CanvasNodeType.Video && node.type !== CanvasNodeType.Audio) return;
            const content = node.metadata?.content || "";
            const storageKey = node.metadata?.storageKey || "";
            if (!content && !storageKey) return;
            const kind = node.type === CanvasNodeType.Video ? "video" : node.type === CanvasNodeType.Audio ? "audio" : "image";
            const baseName = buildCanvasNodeDownloadBaseName(node, `canvas-${node.type}-${node.id}`);
            void downloadMediaWithFilename({
                content,
                storageKey,
                mimeType: node.metadata?.mimeType,
                kind,
                baseName,
                loadingKey: `download-node-${node.id}`,
            });
        },
        [downloadMediaWithFilename],
    );

    const downloadBatchImage = useCallback(
        (node: CanvasNodeData, imageId: string) => {
            const images = node.metadata?.images || [];
            const imgIndex = images.findIndex((item) => item.id === imageId);
            const image = imgIndex >= 0 ? images[imgIndex] : undefined;
            if (!image?.content && !image?.storageKey) return;
            const base = buildCanvasNodeDownloadBaseName(node, `canvas-image-${node.id}`);
            const baseName = images.length > 1 ? `${base}-${imgIndex + 1}` : base;
            void downloadMediaWithFilename({
                content: image.content || "",
                storageKey: image.storageKey,
                kind: "image",
                baseName,
                loadingKey: `download-batch-${node.id}-${image.id}`,
            });
        },
        [downloadMediaWithFilename],
    );

    const captureVideoNodeFrame = useCallback(
        async (nodeId: string, position: VideoFramePosition) => {
            setContextMenu(null);
            const node = nodesRef.current.find((item) => item.id === nodeId);
            const video = Array.from(containerRef.current!.querySelectorAll<HTMLVideoElement>("video[data-canvas-video]")).find((item) => item.dataset.canvasVideo === nodeId);
            if (node?.type !== CanvasNodeType.Video || !node.metadata?.content || !video) return message.error(t("canvas.videoFrames.failed"));
            try {
                const image = await uploadImage(await captureVideoFrame(node.metadata.content, position, video.currentTime));
                const size = nodeSizeByWidth(image.width, image.height);
                const id = nanoid();
                const x = node.position.x + node.width + 96;
                let y = node.position.y + node.height / 2 - size.height / 2;
                while (nodesRef.current.some((item) => item.id !== node.id && item.position.x < x + size.width && item.position.x + item.width > x && item.position.y < y + size.height && item.position.y + item.height > y)) y += size.height + 24;
                const child: CanvasNodeData = {
                    id,
                    type: CanvasNodeType.Image,
                    title: t(`canvas.videoFrames.${position}Title`, { name: node.title || t("assets.kinds.video") }),
                    position: { x, y },
                    ...size,
                    metadata: imageMetadata(image),
                };
                setNodes((prev) => [...prev, child]);
                setConnections((prev) => [...prev, { id: nanoid(), fromNodeId: node.id, toNodeId: id }]);
                setSelectedNodeIds(new Set([id]));
                setSelectedConnectionId(null);
                setDialogNodeId(id);
                message.success(t("canvas.videoFrames.captured"));
            } catch {
                message.error(t("canvas.videoFrames.failed"));
            }
        },
        [message, t],
    );

    const saveNodeAsset = useCallback(
        async (node: CanvasNodeData) => {
            if (node.type === CanvasNodeType.Text) {
                const content = node.metadata?.content?.trim();
                if (!content) return message.error(t("canvas.projectPage.noTextToSave"));
                addAsset({ kind: "text", title: node.metadata?.prompt?.slice(0, 24) || t("canvas.projectPage.canvasText"), coverUrl: "", tags: [], source: "Canvas", data: { content }, metadata: { source: "canvas", nodeId: node.id } });
                message.success(t("common.addedToAssets"));
                return;
            }
            if (node.type === CanvasNodeType.Video) {
                if (!node.metadata?.content) return message.error(t("canvas.projectPage.noVideoToSave"));
                addAsset({
                    kind: "video",
                    title: node.metadata?.prompt?.slice(0, 24) || t("canvas.projectPage.canvasVideo"),
                    coverUrl: "",
                    tags: [],
                    source: "Canvas",
                    data: { url: node.metadata.content, storageKey: node.metadata.storageKey, width: node.width, height: node.height, bytes: node.metadata.bytes || 0, mimeType: node.metadata.mimeType || "video/mp4" },
                    metadata: { source: "canvas", nodeId: node.id, prompt: node.metadata?.prompt },
                });
                message.success(t("common.addedToAssets"));
                return;
            }
            if (!node.metadata?.content) return message.error(t("canvas.projectPage.noImageToSave"));
            const dataUrl = node.metadata.storageKey ? "" : node.metadata.content;
            addAsset({
                kind: "image",
                title: node.metadata?.prompt?.slice(0, 24) || t("canvas.projectPage.canvasImage"),
                coverUrl: node.metadata.content,
                tags: [],
                source: "Canvas",
                data: {
                    dataUrl,
                    storageKey: node.metadata.storageKey,
                    width: node.metadata.naturalWidth || node.width,
                    height: node.metadata.naturalHeight || node.height,
                    bytes: node.metadata.bytes || getDataUrlByteSize(dataUrl),
                    mimeType: node.metadata.mimeType || "image/png",
                },
                metadata: { source: "canvas", nodeId: node.id, prompt: node.metadata?.prompt },
            });
            message.success(t("common.addedToAssets"));
        },
        [addAsset, message, t],
    );

    const createImageReversePromptNodes = useCallback(
        (node: CanvasNodeData) => {
            if (node.type !== CanvasNodeType.Image || !node.metadata?.content) {
                message.warning(t("canvas.projectPage.emptyReverse"));
                return;
            }

            const gap = 96;
            const textSpec = NODE_DEFAULT_SIZE[CanvasNodeType.Text];
            const configSpec = NODE_DEFAULT_SIZE[CanvasNodeType.Config];
            const centerY = node.position.y + node.height / 2;
            const textNode = {
                ...createCanvasNode(CanvasNodeType.Text, { x: node.position.x + node.width + gap + textSpec.width / 2, y: centerY }, { content: t("canvas.projectPage.reversePreset"), prompt: t("canvas.projectPage.reversePreset"), status: NODE_STATUS_SUCCESS, fontSize: 14 }),
                title: t("canvas.projectPage.reverseTitle"),
            };
            const configNode = {
                ...createCanvasNode(
                    CanvasNodeType.Config,
                    { x: textNode.position.x + textNode.width + gap + configSpec.width / 2, y: centerY },
                    {
                        generationMode: "text",
                        model: effectiveConfig.textModel || effectiveConfig.model || defaultConfig.textModel,
                        count: 1,
                        composerContent: t("canvas.reverseComposer", { imageId: node.id, textId: textNode.id }),
                    },
                ),
                title: t("canvas.projectPage.reverseConfigTitle"),
            };

            setNodes((prev) => [...prev, textNode, configNode]);
            setConnections((prev) => [...prev, { id: nanoid(), fromNodeId: node.id, toNodeId: configNode.id }, { id: nanoid(), fromNodeId: textNode.id, toNodeId: configNode.id }]);
            setSelectedNodeIds(new Set([configNode.id]));
            setSelectedConnectionId(null);
            setDialogNodeId(configNode.id);
            setContextMenu(null);
        },
        [effectiveConfig.model, effectiveConfig.textModel, message, t],
    );

    const cropImageNode = useCallback(async (node: CanvasNodeData, crop: CanvasImageCropRect) => {
        if (!node.metadata?.content) return;
        const cropped = await cropDataUrl(node.metadata.content, crop);
        const image = await uploadImage(cropped);
        const width = Math.min(node.width, Math.max(NODE_MIN_WIDTH, image.width));
        const childId = nanoid();
        const child: CanvasNodeData = {
            id: childId,
            type: CanvasNodeType.Image,
            title: "Cropped Image",
            position: { x: node.position.x + node.width + 96, y: node.position.y },
            width,
            height: width * (image.height / image.width),
            metadata: {
                ...imageMetadata(image),
                prompt: node.metadata?.prompt,
            },
        };
        setNodes((prev) => [...prev, child]);
        setConnections((prev) => [...prev, { id: nanoid(), fromNodeId: node.id, toNodeId: childId }]);
        setSelectedNodeIds(new Set([childId]));
        setDialogNodeId(childId);
        setCropNodeId(null);
    }, []);

    const splitImageNode = useCallback(
        async (node: CanvasNodeData, params: CanvasImageSplitParams) => {
            if (!node.metadata?.content) return;
            setSplitNodeId(null);
            const pieces = await splitDataUrl(node.metadata.content, params);
            const gap = 16;
            const cellWidth = node.width / params.columns;
            const cellHeight = node.height / params.rows;
            const startX = node.position.x + node.width + 96;
            const startY = node.position.y;
            const childNodes = await Promise.all(
                pieces.map(async (piece) => {
                    const image = await uploadImage(piece.dataUrl);
                    const id = nanoid();
                    return {
                        id,
                        type: CanvasNodeType.Image,
                        title: t("canvas.projectPage.splitTitle", { name: node.title || t("assets.kinds.image"), row: piece.row + 1, column: piece.column + 1 }),
                        position: { x: startX + piece.column * (cellWidth + gap), y: startY + piece.row * (cellHeight + gap) },
                        width: cellWidth,
                        height: cellHeight,
                        metadata: {
                            ...imageMetadata(image),
                            prompt: node.metadata?.prompt,
                        },
                    } satisfies CanvasNodeData;
                }),
            );
            setNodes((prev) => [...prev, ...childNodes]);
            setConnections((prev) => [...prev, ...childNodes.map((child) => ({ id: nanoid(), fromNodeId: node.id, toNodeId: child.id }))]);
            setSelectedNodeIds(new Set(childNodes.map((child) => child.id)));
            setSelectedConnectionId(null);
            setDialogNodeId(null);
            message.success(t("canvas.projectPage.splitSuccess", { count: childNodes.length }));
        },
        [message, t],
    );

    const maskEditImageNode = useCallback(
        async (node: CanvasNodeData, payload: CanvasImageMaskEditPayload) => {
            if (!node.metadata?.content) return;
            const generationConfig = { ...buildGenerationConfig(effectiveConfig, node, "image"), count: "1", size: node.metadata?.size || "auto" };
            if (payload.generate && !isAiConfigReady(generationConfig, generationConfig.model)) {
                openConfigDialog(true);
                return;
            }
            const userPrompt = payload.prompt.trim();
            const prompt = t("canvas.projectPage.maskPrompt", { source: imageReferenceLabel(0), mask: imageReferenceLabel(1), prompt: userPrompt });
            setMaskEditNodeId(null);
            const maskImage = await uploadImage(payload.maskDataUrl);
            const maskNodeId = nanoid();
            const childId = nanoid();
            const source = { id: node.id, name: `${node.title || node.id}.png`, type: node.metadata.mimeType || "image/png", dataUrl: node.metadata.content, storageKey: node.metadata.storageKey };
            const maskSource = { id: maskNodeId, name: "mask.png", type: maskImage.mimeType || "image/png", dataUrl: maskImage.url, storageKey: maskImage.storageKey };
            const references = [source, maskSource];
            const generationMetadata = buildImageGenerationMetadata("edit", generationConfig, 1, references);
            const childMetadata = payload.generate ? { prompt, status: NODE_STATUS_LOADING, ...generationMetadata } : { prompt };
            setNodes((prev) => [
                ...prev,
                {
                    id: maskNodeId,
                    type: CanvasNodeType.Image,
                    title: t("canvas.projectPage.maskNodeTitle"),
                    position: { x: node.position.x, y: node.position.y + node.height + 96 },
                    width: node.width,
                    height: node.height,
                    metadata: imageMetadata(maskImage),
                },
                {
                    id: childId,
                    type: CanvasNodeType.Image,
                    title: userPrompt.slice(0, 32) || t("canvas.projectPage.maskResult"),
                    position: { x: node.position.x + node.width + 96, y: node.position.y },
                    width: node.width,
                    height: node.height,
                    metadata: childMetadata,
                },
            ]);
            setConnections((prev) => [
                ...prev,
                { id: nanoid(), fromNodeId: node.id, toNodeId: childId },
                { id: nanoid(), fromNodeId: maskNodeId, toNodeId: childId },
            ]);
            setSelectedNodeIds(new Set([childId]));
            setSelectedConnectionId(null);
            setDialogNodeId(childId);
            if (!payload.generate) return;
            setRunningNodeId(childId);
            const controller = startGenerationRequest(childId, node.id, childId);
            try {
                const image = await requestEdit(generationConfig, prompt, references, { signal: controller.signal }).then((items) => items[0]);
                const uploaded = await uploadImage(image.dataUrl, { signal: controller.signal });
                const size = fitNodeSize(uploaded.width, uploaded.height, node.width, node.height);
                setNodes((prev) => prev.map((item) => (item.id === childId ? { ...item, width: size.width, height: size.height, metadata: { ...item.metadata, ...imageMetadata(uploaded), prompt, ...generationMetadata } } : item)));
            } catch (error) {
                if (isGenerationCanceled(error)) return;
                const errorDetails = error instanceof Error ? error.message : t("canvas.projectPage.maskFailed");
                notifyGenerationFailure(message, errorDetails, t("contentSafety.blockedToast"), t("apiErrors.contentBlocked"));
                setNodes((prev) => prev.map((item) => (item.id === childId ? { ...item, metadata: { ...item.metadata, status: NODE_STATUS_ERROR, errorDetails } } : item)));
            } finally {
                finishGenerationRequest(childId, controller);
                setRunningNodeId(null);
            }
        },
        [effectiveConfig, finishGenerationRequest, isAiConfigReady, message, openConfigDialog, startGenerationRequest, t],
    );

    const upscaleImageNode = useCallback(async (node: CanvasNodeData, params: CanvasImageUpscaleParams) => {
        if (!node.metadata?.content) return;
        setUpscaleNodeId(null);
        const upscaled = await upscaleDataUrl(node.metadata.content, params);
        const image = await uploadImage(upscaled);
        const size = nodeSizeByWidth(image.width, image.height);
        const childId = nanoid();
        const child: CanvasNodeData = {
            id: childId,
            type: CanvasNodeType.Image,
            title: "Upscaled Image",
            position: { x: node.position.x + node.width + 96, y: node.position.y },
            width: size.width,
            height: size.height,
            metadata: {
                ...imageMetadata(image),
                prompt: node.metadata?.prompt,
            },
        };
        setNodes((prev) => [...prev, child]);
        setConnections((prev) => [...prev, { id: nanoid(), fromNodeId: node.id, toNodeId: childId }]);
        setSelectedNodeIds(new Set([childId]));
        setDialogNodeId(childId);
    }, []);

    const generateAngleNode = useCallback(
        async (node: CanvasNodeData, params: CanvasImageAngleParams) => {
            if (!node.metadata?.content) return;
            const generationConfig = { ...buildGenerationConfig(effectiveConfig, node, "image"), count: "1" };
            if (!isAiConfigReady(generationConfig, generationConfig.model)) {
                openConfigDialog(true);
                return;
            }
            const childId = nanoid();
            const imageConfig = NODE_DEFAULT_SIZE[CanvasNodeType.Image];
            const title = buildAngleLabel(params);
            const prompt = buildAnglePrompt(params);
            const generationMetadata = buildImageGenerationMetadata("edit", generationConfig, 1, [
                { id: node.id, name: `${node.title || node.id}.png`, type: node.metadata.mimeType || "image/png", dataUrl: node.metadata.content, storageKey: node.metadata.storageKey },
            ]);
            setAngleNodeId(null);
            setRunningNodeId(childId);
            setNodes((prev) => [
                ...prev,
                {
                    id: childId,
                    type: CanvasNodeType.Image,
                    title,
                    position: { x: node.position.x + node.width + 96, y: node.position.y },
                    width: imageConfig.width,
                    height: imageConfig.height,
                    metadata: { prompt, status: NODE_STATUS_LOADING, ...generationMetadata },
                },
            ]);
            setConnections((prev) => [...prev, { id: nanoid(), fromNodeId: node.id, toNodeId: childId }]);
            setSelectedNodeIds(new Set([childId]));
            setDialogNodeId(childId);
            const controller = startGenerationRequest(childId, node.id, childId);
            try {
                const image = await requestEdit(
                    generationConfig,
                    prompt,
                    [{ id: node.id, name: `${node.title || node.id}.png`, type: node.metadata.mimeType || "image/png", dataUrl: node.metadata.content, storageKey: node.metadata.storageKey }],
                    { signal: controller.signal },
                ).then((items) => items[0]);
                const uploaded = await uploadImage(image.dataUrl, { signal: controller.signal });
                const size = nodeSizeByWidth(uploaded.width, uploaded.height);
                setNodes((prev) => prev.map((item) => (item.id === childId ? { ...item, width: size.width, height: size.height, metadata: { ...item.metadata, ...imageMetadata(uploaded), prompt, ...generationMetadata } } : item)));
            } catch (error) {
                if (isGenerationCanceled(error)) return;
                const errorDetails = error instanceof Error ? error.message : t("canvas.projectPage.generationFailed");
                setNodes((prev) => prev.map((item) => (item.id === childId ? { ...item, metadata: { ...item.metadata, status: NODE_STATUS_ERROR, errorDetails } } : item)));
            } finally {
                finishGenerationRequest(childId, controller);
                setRunningNodeId(null);
            }
        },
        [effectiveConfig, finishGenerationRequest, openConfigDialog, startGenerationRequest, t],
    );

    const handleFontSizeChange = useCallback((nodeId: string, fontSize: number) => {
        setNodes((prev) => prev.map((node) => (node.id === nodeId ? { ...node, metadata: { ...node.metadata, fontSize } } : node)));
    }, []);

    const handleUploadRequest = useCallback((nodeId?: string, position?: Position) => {
        uploadTargetRef.current = { nodeId, position };
        imageInputRef.current?.click();
    }, []);

    const handleImageInputChange = useCallback(
        async (event: ReactChangeEvent<HTMLInputElement>) => {
            const files = Array.from(event.target.files || []).filter(
                (f) => f.type.startsWith("image/") || f.type.startsWith("video/") || isAudioFile(f),
            );
            if (!files.length) {
                uploadTargetRef.current = null;
                event.target.value = "";
                return;
            }

            const target = uploadTargetRef.current;
            const basePosition =
                target?.position ||
                screenToCanvas(
                    (containerRef.current?.getBoundingClientRect().left || 0) + size.width / 2,
                    (containerRef.current?.getBoundingClientRect().top || 0) + size.height / 2,
                );

            try {
                // When replacing a target node, use the first file as the replacement and create the rest neatly to its right.
                if (target?.nodeId) {
                    const [first, ...rest] = files;
                    const existingTarget = nodesRef.current.find((item) => item.id === target.nodeId);
                    let replacedRightX = basePosition.x + BATCH_DROP_COL_GAP;
                    let replacedTopY = basePosition.y;

                    // Replace the target node with the first file.
                    if (isAudioFile(first)) {
                        assertCanvasMediaSize(first, "audio", first.name);
                        const audio = await uploadMediaFile(first, "audio");
                        const spec = NODE_DEFAULT_SIZE[CanvasNodeType.Audio];
                        if (existingTarget) {
                            const nextX = existingTarget.position.x + existingTarget.width / 2 - spec.width / 2;
                            const nextY = existingTarget.position.y + existingTarget.height / 2 - spec.height / 2;
                            replacedRightX = nextX + spec.width + BATCH_DROP_COL_GAP;
                            replacedTopY = nextY;
                        }
                        setNodes((prev) =>
                            prev.map((node) =>
                                node.id === target.nodeId
                                    ? {
                                          ...node,
                                          type: CanvasNodeType.Audio,
                                          title: first.name,
                                          position: { x: node.position.x + node.width / 2 - spec.width / 2, y: node.position.y + node.height / 2 - spec.height / 2 },
                                          width: spec.width,
                                          height: spec.height,
                                          metadata: { ...node.metadata, ...audioMetadata(audio), errorDetails: undefined },
                                      }
                                    : node,
                            ),
                        );
                        setSelectedNodeIds(new Set([target.nodeId]));
                        setSelectedConnectionId(null);
                    } else if (first.type.startsWith("video/")) {
                        assertCanvasMediaSize(first, "video", first.name);
                        const video = await uploadMediaFile(first, "video");
                        const nextSize = nodeSizeByWidth(video.width || 1280, video.height || 720);
                        if (existingTarget) {
                            const nextX = existingTarget.position.x + existingTarget.width / 2 - nextSize.width / 2;
                            const nextY = existingTarget.position.y + existingTarget.height / 2 - nextSize.height / 2;
                            replacedRightX = nextX + nextSize.width + BATCH_DROP_COL_GAP;
                            replacedTopY = nextY;
                        }
                        setNodes((prev) =>
                            prev.map((node) =>
                                node.id === target.nodeId
                                    ? {
                                          ...node,
                                          type: CanvasNodeType.Video,
                                          title: first.name,
                                          position: { x: node.position.x + node.width / 2 - nextSize.width / 2, y: node.position.y + node.height / 2 - nextSize.height / 2 },
                                          width: nextSize.width,
                                          height: nextSize.height,
                                          metadata: { ...node.metadata, ...videoMetadata(video), errorDetails: undefined },
                                      }
                                    : node,
                            ),
                        );
                        setSelectedNodeIds(new Set([target.nodeId]));
                        setSelectedConnectionId(null);
                    } else {
                        const image = await uploadImage(first);
                        const s = nodeSizeByWidth(image.width, image.height);
                        if (existingTarget) {
                            replacedRightX = existingTarget.position.x + s.width + BATCH_DROP_COL_GAP;
                            replacedTopY = existingTarget.position.y;
                        }
                        setNodes((prev) =>
                            prev.map((node) =>
                                node.id === target.nodeId
                                    ? {
                                          ...node,
                                          type: CanvasNodeType.Image,
                                          title: first.name,
                                          width: s.width,
                                          height: s.height,
                                          metadata: {
                                              ...node.metadata,
                                              ...imageMetadata(image),
                                              errorDetails: undefined,
                                              freeResize: false,
                                              images: undefined,
                                              generationType: undefined,
                                              model: undefined,
                                              size: undefined,
                                              quality: undefined,
                                              count: undefined,
                                              references: undefined,
                                              primaryImageId: undefined,
                                          },
                                      }
                                    : node,
                            ),
                        );
                        setSelectedNodeIds(new Set([target.nodeId]));
                        setSelectedConnectionId(null);
                    }

                    // Arrange remaining files in a clean grid to the right of the replaced node.
                    if (rest.length) {
                        await importMediaFilesAtPosition(rest, { x: replacedRightX, y: replacedTopY }, { align: "top-left" });
                    }
                } else {
                    await importMediaFilesAtPosition(files, basePosition);
                }
            } catch (error) {
                message.error(error instanceof Error && error.message ? error.message : t("canvas.sidePanel.addFailed"));
            } finally {
                uploadTargetRef.current = null;
                event.target.value = "";
            }
        },
        [importMediaFilesAtPosition, message, screenToCanvas, size.height, size.width, t],
    );

    const handleDrop = useCallback(
        (event: ReactDragEvent<HTMLDivElement>) => {
            event.preventDefault();
            const files = Array.from(event.dataTransfer.files).filter(
                (item) => item.type.startsWith("image/") || item.type.startsWith("video/") || isAudioFile(item),
            );
            if (!files.length) return;

            const basePos = screenToCanvas(event.clientX, event.clientY);
            void importMediaFilesAtPosition(files, basePos);
        },
        [importMediaFilesAtPosition, screenToCanvas],
    );

    const startTitleEditing = useCallback(() => {
        setTitleDraft(currentProject?.title || t("canvas.projectPage.untitledCanvas"));
        setTitleEditing(true);
    }, [currentProject?.title, t]);

    const finishTitleEditing = useCallback(() => {
        const nextTitle = titleDraft.trim();
        if (nextTitle && nextTitle !== currentProject?.title) {
            renameProject(projectId, nextTitle);
            const updated = useCanvasStore.getState().openProject(projectId);
            if (updated) void pushProjectToCloud(updated);
        }
        setTitleEditing(false);
    }, [currentProject?.title, projectId, renameProject, titleDraft]);

    const preventCanvasContextMenu = useCallback((event: ReactMouseEvent) => {
        if ((event.target as HTMLElement).closest("[data-node-id]")) return;
        event.preventDefault();
        setContextMenu(null);
        // 右键空白画布 = 新建节点菜单；选择参考图时不要打断选图。
        if (referencePickerNodeId) return;
        setNodeCreatePosition(screenToCanvas(event.clientX, event.clientY));
    }, [referencePickerNodeId, screenToCanvas]);

    const handleGenerateNode = useCallback(
        async (nodeId: string, mode: CanvasNodeGenerationMode, prompt: string) => {
            const sourceNode = nodesRef.current.find((node) => node.id === nodeId);
            // 后台还有视频任务在跑时，再点「生成」等于重新提交：上游会多一个任务、再扣一次费，
            // 而旧任务还在排队（实测排了 2~7 小时）。这里改成查进度，
            // 真正的重新生成要等任务失败/失效后，由工具栏的「重新生成」显式触发。
            if (sourceNode && hasResumableVideoTask(sourceNode)) {
                await queryVideoNodeTask(sourceNode);
                return;
            }
            if (sourceNode && hasResumableImageTask(sourceNode)) {
                void resumeImageTaskById(sourceNode);
                void resumeImageTasks(sourceNode);
                return;
            }
            const generationConfig = buildGenerationConfig(effectiveConfig, sourceNode, mode);
            if (!isAiConfigReady(generationConfig, generationConfig.model)) {
                openConfigDialog(true);
                return;
            }

            // useBuiltinPanel.writeBackToSelf reuses built-in generation while writing the result back to the plugin node.
            // Image mode currently supports display-only nodes such as panoramas, with a useBuiltinPanel.promptPrefix.
            const builtinPanel = sourceNode ? getNodeDefinition(sourceNode.type)?.useBuiltinPanel : undefined;
            if (sourceNode && builtinPanel?.writeBackToSelf && builtinPanel.mode === "image") {
                const scene = prompt.trim();
                if (!scene) return;
                setRunningNodeId(nodeId);
                const controller = startGenerationRequest(nodeId, nodeId, nodeId);
                setNodes((prev) => prev.map((node) => (node.id === nodeId ? { ...node, metadata: { ...node.metadata, prompt: scene, status: NODE_STATUS_LOADING, errorDetails: undefined } } : node)));
                try {
                    const fullPrompt = (builtinPanel.promptPrefix || "") + scene;
                    const context = await hydrateNodeGenerationContext(buildNodeGenerationContext(nodeId, nodesRef.current, connectionsRef.current, fullPrompt));
                    const refs = context.referenceImages;
                    const image = refs.length
                        ? await requestEdit({ ...generationConfig, count: "1" }, context.prompt, refs, { signal: controller.signal }).then((items) => items[0])
                        : await requestGeneration({ ...generationConfig, count: "1" }, context.prompt, { signal: controller.signal }).then((items) => items[0]);
                    const uploaded = await uploadImage(image.dataUrl, { signal: controller.signal });
                    setNodes((prev) =>
                        prev.map((node) => (node.id === nodeId ? { ...node, metadata: { ...node.metadata, ...imageMetadata(uploaded), prompt: scene, model: generationConfig.model, status: NODE_STATUS_SUCCESS, errorDetails: undefined } } : node)),
                    );
                    setDialogNodeId(null);
                } catch (error) {
                    if (!isGenerationCanceled(error)) {
                        const errorDetails = error instanceof Error ? error.message : t("canvas.projectPage.generationFailed");
                        notifyGenerationFailure(message, errorDetails, t("contentSafety.blockedToast"), t("apiErrors.contentBlocked"));
                        setNodes((prev) => prev.map((node) => (node.id === nodeId ? { ...node, metadata: { ...node.metadata, status: NODE_STATUS_ERROR, errorDetails } } : node)));
                    }
                } finally {
                    finishGenerationRequest(nodeId, controller);
                }
                return;
            }

            setRunningNodeId(nodeId);
            const runController = startGenerationRequest(nodeId, nodeId, nodeId);
            const sourceTextContent = sourceNode?.type === CanvasNodeType.Text ? sourceNode.metadata?.content?.trim() || "" : "";
            const editingTextNode = mode === "text" && Boolean(sourceTextContent);
            const generationContext = await hydrateNodeGenerationContext(
                buildNodeGenerationContext(nodeId, nodesRef.current, connectionsRef.current, editingTextNode ? t("canvas.projectPage.editTextPrompt", { source: sourceTextContent, prompt }) : prompt),
            );
            const effectivePrompt = generationContext.prompt.trim();
            if (runController.signal.aborted) {
                finishGenerationRequest(nodeId, runController);
                setRunningNodeId(null);
                return;
            }
            const markSourceStatus = sourceNode?.type !== CanvasNodeType.Image && !editingTextNode;
            if (!effectivePrompt && (mode === "text" || mode === "audio")) {
                finishGenerationRequest(nodeId, runController);
                setRunningNodeId(null);
                return;
            }
            let pendingChildIds: string[] = [];
            if (markSourceStatus) setNodes((prev) => prev.map((node) => (node.id === nodeId ? { ...node, metadata: { ...node.metadata, ...(node.type === CanvasNodeType.Config ? {} : { prompt }), status: NODE_STATUS_LOADING, errorDetails: undefined } } : node)));

            try {
                if (mode === "image") {
                    const count = getGenerationCount(generationConfig.count);
                    const isConfigNode = sourceNode?.type === CanvasNodeType.Config;
                    const isImageNode = sourceNode?.type === CanvasNodeType.Image;
                    const isEmptyImageNode = isImageNode && !sourceNode?.metadata?.content;
                    const sourceReference =
                        isImageNode && sourceNode?.metadata?.content
                            ? [{ id: sourceNode.id, name: `${sourceNode.title || sourceNode.id}.png`, type: sourceNode.metadata.mimeType || "image/png", dataUrl: sourceNode.metadata.content, storageKey: sourceNode.metadata.storageKey }]
                            : [];
                    const referenceImages = [...new Map([...sourceReference, ...generationContext.referenceImages].map((image) => [image.id, image])).values()];
                    const generationType = referenceImages.length ? ("edit" as const) : ("generation" as const);
                    const generationMetadata = buildImageGenerationMetadata(generationType, generationConfig, count, referenceImages);
                    const parentConfig = NODE_DEFAULT_SIZE[isConfigNode ? CanvasNodeType.Config : isImageNode ? CanvasNodeType.Image : CanvasNodeType.Text];
                    const imageConfig = NODE_DEFAULT_SIZE[CanvasNodeType.Image];
                    const parentPosition = sourceNode?.position || { x: 0, y: 0 };
                    const rootId = isEmptyImageNode ? nodeId : nanoid();
                    const imageIds = Array.from({ length: count }, () => nanoid());
                    pendingChildIds = [rootId];
                    const rootNode: CanvasNodeData = {
                        id: rootId,
                        type: CanvasNodeType.Image,
                        title: effectivePrompt.slice(0, 32) || "Generated Image",
                        position: {
                            x: isEmptyImageNode ? parentPosition.x : parentPosition.x + parentConfig.width + 96,
                            y: parentPosition.y + parentConfig.height / 2 - imageConfig.height / 2,
                        },
                        width: isEmptyImageNode ? sourceNode?.width || imageConfig.width : imageConfig.width,
                        height: isEmptyImageNode ? sourceNode?.height || imageConfig.height : imageConfig.height,
                        metadata: {
                            prompt: effectivePrompt,
                            status: NODE_STATUS_LOADING,
                            images: imageIds.map((id) => ({ id, status: NODE_STATUS_LOADING, content: "", naturalWidth: 0, naturalHeight: 0, bytes: 0, mimeType: "" })),
                            ...generationMetadata,
                        },
                    };

                    setNodes((prev) => [
                        ...prev.map((node) =>
                            node.id === nodeId
                                ? isConfigNode
                                    ? {
                                          ...node,
                                          metadata: { ...node.metadata, status: NODE_STATUS_LOADING, errorDetails: undefined },
                                      }
                                    : isEmptyImageNode
                                      ? {
                                            ...node,
                                            position: rootNode.position,
                                            width: rootNode.width,
                                            height: rootNode.height,
                                            title: rootNode.title,
                                            metadata: { ...node.metadata, ...rootNode.metadata, errorDetails: undefined },
                                        }
                                      : isImageNode
                                        ? {
                                              ...node,
                                              metadata: { ...node.metadata, status: NODE_STATUS_SUCCESS, errorDetails: undefined },
                                          }
                                        : {
                                              ...node,
                                              type: CanvasNodeType.Text,
                                              title: prompt.slice(0, 32) || "Prompt",
                                              width: parentConfig.width,
                                              height: parentConfig.height,
                                              metadata: { ...node.metadata, content: prompt, prompt, status: NODE_STATUS_SUCCESS, fontSize: 14, errorDetails: undefined },
                                          }
                                : node,
                        ),
                        ...(isEmptyImageNode ? [] : [rootNode]),
                    ]);
                    if (!isEmptyImageNode) setConnections((prev) => [...prev, { id: nanoid(), fromNodeId: nodeId, toNodeId: rootId }]);
                    setSelectedNodeIds(new Set([nodeId]));
                    setSelectedConnectionId(null);
                    setDialogNodeId(nodeId);

                    const controller = rootId === nodeId ? runController : startGenerationRequest(rootId, nodeId, nodeId, runController);
                    let hasSuccess = false;
                    let hasFailure = false;
                    let firstError = "";
                    await Promise.all(
                        imageIds.map(async (imageId) => {
                            try {
                                const onTaskCreated = (taskId: string) => {
                                    forceCloudPushRef.current = true;
                                    setNodes((prev) =>
                                        prev.map((node) =>
                                            node.id === rootId
                                                ? {
                                                      ...node,
                                                      metadata: {
                                                          ...node.metadata,
                                                          images: node.metadata?.images?.map((item) => (item.id === imageId ? { ...item, taskId } : item)),
                                                      },
                                                  }
                                                : node,
                                        ),
                                    );
                                };
                                const image = referenceImages.length
                                    ? await requestEdit({ ...generationConfig, count: "1" }, effectivePrompt, referenceImages, { signal: controller.signal, onTaskCreated }).then((items) => items[0])
                                    : await requestGeneration({ ...generationConfig, count: "1" }, effectivePrompt, { signal: controller.signal, onTaskCreated }).then((items) => items[0]);
                                const uploaded = await uploadImage(image.dataUrl, { signal: controller.signal });
                                const imageSize = nodeSizeByWidth(uploaded.width, uploaded.height);
                                const item: CanvasNodeImage = { id: imageId, status: NODE_STATUS_SUCCESS, content: uploaded.url, storageKey: uploaded.storageKey, naturalWidth: uploaded.width, naturalHeight: uploaded.height, bytes: uploaded.bytes, mimeType: uploaded.mimeType };
                                setNodes((prev) =>
                                    prev.map((node) => {
                                        if (node.id !== rootId) return node;
                                        const images = node.metadata?.images?.map((image) => (image.id === imageId ? item : image)) || [];
                                        if (node.metadata?.primaryImageId) return { ...node, metadata: { ...node.metadata, images } };
                                        const center = { x: node.position.x + node.width / 2, y: node.position.y + node.height / 2 };
                                        return {
                                            ...node,
                                            position: { x: center.x - imageSize.width / 2, y: center.y - imageSize.height / 2 },
                                            ...imageSize,
                                            metadata: {
                                                ...node.metadata,
                                                content: item.content,
                                                storageKey: item.storageKey,
                                                naturalWidth: item.naturalWidth,
                                                naturalHeight: item.naturalHeight,
                                                bytes: item.bytes,
                                                mimeType: item.mimeType,
                                                images,
                                                primaryImageId: imageId,
                                            },
                                        };
                                    }),
                                );
                                hasSuccess = true;
                                if (isConfigNode) setNodes((prev) => prev.map((node) => (node.id === nodeId ? { ...node, metadata: { ...node.metadata, status: NODE_STATUS_SUCCESS, errorDetails: undefined } } : node)));
                                return true;
                            } catch (error) {
                                if (isGenerationCanceled(error)) return false;
                                const errorDetails = error instanceof Error ? error.message : t("canvas.projectPage.generationFailed");
                                if (!firstError) firstError = errorDetails;
                                hasFailure = true;
                                setNodes((prev) => prev.map((node) => (node.id === rootId ? { ...node, metadata: { ...node.metadata, images: node.metadata?.images?.map((image) => (image.id === imageId ? { ...image, status: NODE_STATUS_ERROR, errorDetails, taskId: undefined } : image)) } } : node)));
                            }
                            return false;
                        }),
                    );
                    if (rootId !== nodeId) finishGenerationRequest(rootId, controller);
                    if (controller.signal.aborted) {
                        setNodes((prev) => prev.map((node) => (node.id === nodeId && isConfigNode && node.metadata?.status === NODE_STATUS_LOADING ? { ...node, metadata: { ...node.metadata, status: NODE_STATUS_IDLE, errorDetails: undefined } } : node)));
                        return;
                    }
                    if (hasFailure) {
                        message.error(hasSuccess ? t("canvas.projectPage.partialFailed") : firstError || t("canvas.projectPage.generationFailed"));
                    }
                    setNodes((prev) =>
                        prev.map((node) =>
                            node.id === nodeId && isConfigNode
                                ? { ...node, metadata: { ...node.metadata, status: hasSuccess ? NODE_STATUS_SUCCESS : NODE_STATUS_ERROR, errorDetails: hasSuccess ? undefined : t("canvas.projectPage.generationFailed") } }
                                : node.id === rootId
                                  ? { ...node, metadata: { ...node.metadata, status: hasSuccess ? NODE_STATUS_SUCCESS : NODE_STATUS_ERROR, errorDetails: hasSuccess ? undefined : t("canvas.projectPage.allFailed") } }
                                    : node,
                        ),
                    );
                    return;
                }

                if (mode === "video") {
                    const spec = nodeSizeFromRatio(generationConfig.size, NODE_DEFAULT_SIZE[CanvasNodeType.Video].width, NODE_DEFAULT_SIZE[CanvasNodeType.Video].height) || NODE_DEFAULT_SIZE[CanvasNodeType.Video];
                    const isEmptyVideoNode = sourceNode?.type === CanvasNodeType.Video && !sourceNode.metadata?.content;
                    // 复制/粘贴出来的视频节点自己带着上一段视频，用户在这上面点生成就是要替换它，
                    // 所以结果写回自身；普通节点（含正常带着视频的节点）仍然往下游派生新节点。
                    const isCopiedVideoNode = sourceNode?.type === CanvasNodeType.Video && Boolean(sourceNode.metadata?.copiedFrom);
                    const writeBackToSelf = isEmptyVideoNode || isCopiedVideoNode;
                    const videoId = writeBackToSelf ? nodeId : nanoid();
                    const parent = sourceNode?.position || { x: 0, y: 0 };
                    const existingTitle = sourceNode?.title?.trim() || "";
                    const videoTitle = writeBackToSelf
                        ? isDefaultVideoNodeTitle(existingTitle)
                            ? nextVideoStoryboardTitle(nodesRef.current, nodeId)
                            : existingTitle
                        : nextVideoStoryboardTitle(nodesRef.current);
                    const videoNode: CanvasNodeData = {
                        id: videoId,
                        type: CanvasNodeType.Video,
                        title: videoTitle,
                        position:
                            writeBackToSelf && sourceNode
                                ? {
                                      x: sourceNode.position.x + sourceNode.width / 2 - spec.width / 2,
                                      y: sourceNode.position.y + sourceNode.height / 2 - spec.height / 2,
                                  }
                                : { x: parent.x + (sourceNode?.width || spec.width) + 96, y: parent.y },
                        width: spec.width,
                        height: spec.height,
                        metadata: {
                            prompt: effectivePrompt,
                            status: NODE_STATUS_LOADING,
                            model: generationConfig.model,
                            size: generationConfig.size,
                            seconds: generationConfig.videoSeconds,
                            vquality: generationConfig.vquality,
                            generateAudio: generationConfig.videoGenerateAudio,
                            watermark: generationConfig.videoWatermark,
                            videoMode: generationConfig.videoMode,
                            references: generationReferenceUrls(generationContext),
                        },
                    };
                    pendingChildIds = [videoId];
                    setNodes((prev) =>
                        writeBackToSelf
                            ? prev.map((node) =>
                                  // 覆盖自己：保留 groupId / copiedFrom 等节点级信息，只换掉生成参数与状态；
                                  // 上一轮的任务号与报错必须清掉，否则会被当成"还能续查的旧任务"。
                                  node.id === nodeId ? { ...node, ...videoNode, metadata: { ...node.metadata, ...videoNode.metadata, errorDetails: undefined, videoTaskId: undefined, videoTaskProvider: undefined } } : node,
                              )
                            : [...prev.map((node) => (node.id === nodeId ? { ...node, metadata: { ...node.metadata, status: NODE_STATUS_SUCCESS } } : node)), videoNode],
                    );
                    if (!writeBackToSelf) setConnections((prev) => [...prev, { id: nanoid(), fromNodeId: nodeId, toNodeId: videoId }]);
                    const controller = startGenerationRequest(videoId, nodeId, nodeId, runController);
                    try {
                        await completeVideoNodeTask(videoId, generationConfig, effectivePrompt, generationContext.referenceImages, controller.signal, {
                            size: generationConfig.size,
                            seconds: generationConfig.videoSeconds,
                            vquality: generationConfig.vquality,
                            generateAudio: generationConfig.videoGenerateAudio,
                            watermark: generationConfig.videoWatermark,
                            videoMode: generationConfig.videoMode,
                            references: generationReferenceUrls(generationContext),
                        }, generationContext.referenceVideos, generationContext.referenceAudios);
                    } finally {
                        finishGenerationRequest(videoId, controller);
                    }
                    return;
                }

                if (mode === "audio") {
                    const spec = NODE_DEFAULT_SIZE[CanvasNodeType.Audio];
                    const isEmptyAudioNode = sourceNode?.type === CanvasNodeType.Audio && !sourceNode.metadata?.content;
                    const audioId = isEmptyAudioNode ? nodeId : nanoid();
                    const parent = sourceNode?.position || { x: 0, y: 0 };
                    const audioNode: CanvasNodeData = {
                        id: audioId,
                        type: CanvasNodeType.Audio,
                        title: effectivePrompt.slice(0, 32) || "Generated Audio",
                        position: isEmptyAudioNode ? sourceNode.position : { x: parent.x + (sourceNode?.width || spec.width) + 96, y: parent.y + ((sourceNode?.height || spec.height) - spec.height) / 2 },
                        width: isEmptyAudioNode ? sourceNode.width : spec.width,
                        height: isEmptyAudioNode ? sourceNode.height : spec.height,
                        metadata: { prompt: effectivePrompt, status: NODE_STATUS_LOADING, ...buildAudioGenerationMetadata(generationConfig) },
                    };
                    pendingChildIds = [audioId];
                    setNodes((prev) =>
                        isEmptyAudioNode
                            ? prev.map((node) => (node.id === nodeId ? { ...node, ...audioNode } : node))
                            : [...prev.map((node) => (node.id === nodeId ? { ...node, metadata: { ...node.metadata, status: NODE_STATUS_SUCCESS } } : node)), audioNode],
                    );
                    if (!isEmptyAudioNode) setConnections((prev) => [...prev, { id: nanoid(), fromNodeId: nodeId, toNodeId: audioId }]);
                    const controller = startGenerationRequest(audioId, nodeId, nodeId, runController);
                    try {
                        const audio = await storeGeneratedAudio(await requestAudioGeneration(generationConfig, effectivePrompt, { signal: controller.signal }), generationConfig.audioFormat);
                        setNodes((prev) => prev.map((node) => (node.id === audioId ? { ...node, metadata: { ...node.metadata, ...audioMetadata(audio), prompt: effectivePrompt, ...buildAudioGenerationMetadata(generationConfig) } } : node)));
                    } finally {
                        finishGenerationRequest(audioId, controller);
                    }
                    return;
                }

                const isConfigNode = sourceNode?.type === CanvasNodeType.Config;
                const textCount = getGenerationCount(String(sourceNode?.metadata?.textCount || 1));
                const parentConfig = NODE_DEFAULT_SIZE[isConfigNode ? CanvasNodeType.Config : CanvasNodeType.Text];
                const textConfig = NODE_DEFAULT_SIZE[CanvasNodeType.Text];
                const parentPosition = sourceNode?.position || { x: 0, y: 0 };
                const isEmptyTextNode = sourceNode?.type === CanvasNodeType.Text && !sourceTextContent;
                const rootId = isEmptyTextNode ? nodeId : nanoid();
                const textIds = Array.from({ length: textCount }, () => nanoid());
                const rootNode: CanvasNodeData = {
                    id: rootId,
                    type: CanvasNodeType.Text,
                    title: effectivePrompt.slice(0, 32) || "Generated Text",
                    position: isEmptyTextNode ? sourceNode.position : { x: parentPosition.x + parentConfig.width + 96, y: parentPosition.y + parentConfig.height / 2 - textConfig.height / 2 },
                    width: isEmptyTextNode ? sourceNode.width : textConfig.width,
                    height: isEmptyTextNode ? sourceNode.height : textConfig.height,
                    metadata: {
                        prompt: effectivePrompt,
                        status: NODE_STATUS_LOADING,
                        fontSize: 14,
                        model: generationConfig.model,
                        reasoningEffort: generationConfig.reasoningEffort,
                        textCount,
                        texts: textIds.map((id) => ({ id, status: NODE_STATUS_LOADING, content: "" })),
                        primaryTextId: textIds[0],
                    },
                };
                pendingChildIds = [rootId];
                setNodes((prev) =>
                    isEmptyTextNode
                        ? prev.map((node) => (node.id === nodeId ? { ...node, ...rootNode } : node))
                        : [...prev.map((node) => (node.id === nodeId && isConfigNode ? { ...node, metadata: { ...node.metadata, status: NODE_STATUS_LOADING, errorDetails: undefined } } : node)), rootNode],
                );
                if (!isEmptyTextNode) setConnections((prev) => [...prev, { id: nanoid(), fromNodeId: nodeId, toNodeId: rootId }]);
                setSelectedNodeIds(new Set([nodeId]));
                setSelectedConnectionId(null);
                setDialogNodeId(nodeId);

                const controller = rootId === nodeId ? runController : startGenerationRequest(rootId, nodeId, nodeId, runController);
                const results = await Promise.all(
                    textIds.map(async (textId): Promise<CanvasNodeText | null> => {
                        let streamed = "";
                        try {
                            const answer = await requestImageQuestion(
                                generationConfig,
                                buildNodeResponseMessages({ ...generationContext, prompt: effectivePrompt }),
                                (text) => {
                                    streamed = text;
                                    setNodes((prev) =>
                                        prev.map((node) =>
                                            node.id === rootId
                                                ? {
                                                      ...node,
                                                      metadata: {
                                                          ...node.metadata,
                                                          ...(node.metadata?.primaryTextId === textId ? { content: text } : {}),
                                                          texts: node.metadata?.texts?.map((item) => (item.id === textId ? { ...item, content: text } : item)),
                                                      },
                                                  }
                                                : node,
                                        ),
                                    );
                                },
                                { signal: controller.signal },
                            );
                            const content = answer || streamed;
                            setNodes((prev) =>
                                prev.map((node) =>
                                    node.id === rootId
                                        ? {
                                              ...node,
                                              metadata: {
                                                  ...node.metadata,
                                                  ...(node.metadata?.primaryTextId === textId ? { content } : {}),
                                                  texts: node.metadata?.texts?.map((item) => (item.id === textId ? { ...item, content, status: NODE_STATUS_SUCCESS } : item)),
                                              },
                                          }
                                        : node,
                                ),
                            );
                            return { id: textId, status: NODE_STATUS_SUCCESS, content } satisfies CanvasNodeText;
                        } catch (error) {
                            if (isGenerationCanceled(error)) return null;
                            const errorDetails = error instanceof Error ? error.message : t("canvas.projectPage.generationFailed");
                            setNodes((prev) => prev.map((node) => (node.id === rootId ? { ...node, metadata: { ...node.metadata, texts: node.metadata?.texts?.map((item) => (item.id === textId ? { ...item, status: NODE_STATUS_ERROR, errorDetails } : item)) } } : node)));
                            return { id: textId, status: NODE_STATUS_ERROR, content: "", errorDetails } satisfies CanvasNodeText;
                        }
                    }),
                );
                if (rootId !== nodeId) finishGenerationRequest(rootId, controller);
                if (controller.signal.aborted) return;
                const completedTexts = results.flatMap((item) => (item?.status === NODE_STATUS_SUCCESS ? [item] : []));
                const failedTexts = results.filter((item) => item?.status === NODE_STATUS_ERROR);
                const firstText = completedTexts[0];
                if (completedTexts.length <= 1) setExpandedBatchNodeIds((current) => new Set([...current].filter((id) => id !== rootId)));
                if (failedTexts.length) message.error(firstText ? t("canvas.projectPage.partialTextFailed") : failedTexts[0]?.errorDetails || t("canvas.projectPage.generationFailed"));
                setNodes((prev) =>
                    prev.map((node) => {
                        if (node.id === rootId) {
                            const primaryText = completedTexts.find((text) => text.id === node.metadata?.primaryTextId) || firstText;
                            return {
                                ...node,
                                metadata: {
                                    ...node.metadata,
                                    content: primaryText?.content || "",
                                    texts: completedTexts,
                                    primaryTextId: primaryText?.id,
                                    status: primaryText ? NODE_STATUS_SUCCESS : NODE_STATUS_ERROR,
                                    errorDetails: primaryText ? undefined : t("canvas.projectPage.generationFailed"),
                                },
                            };
                        }
                        return node.id === nodeId && isConfigNode ? { ...node, metadata: { ...node.metadata, status: firstText ? NODE_STATUS_SUCCESS : NODE_STATUS_ERROR, errorDetails: firstText ? undefined : t("canvas.projectPage.generationFailed") } } : node;
                    }),
                );
            } catch (error) {
                if (isGenerationCanceled(error)) return;
                const errorDetails = error instanceof Error ? error.message : t("canvas.projectPage.generationFailed");
                const mediaPending = isVideoMediaPending(error);
                const hasTaskId = Boolean(nodesRef.current.find((item) => item.id === nodeId)?.metadata?.videoTaskId);
                const keepPolling = !mediaPending && !isVideoTaskFailed(error) && hasTaskId;
                if (!mediaPending && !keepPolling) notifyGenerationFailure(message, errorDetails, t("contentSafety.blockedToast"), t("apiErrors.contentBlocked"));
                setNodes((prev) =>
                    prev.map((node) =>
                        node.id === nodeId || pendingChildIds.includes(node.id)
                            ? node.id === nodeId && !markSourceStatus
                                ? node
                                : {
                                      ...node,
                                      metadata: {
                                          ...node.metadata,
                                          status: mediaPending || keepPolling ? NODE_STATUS_PENDING : NODE_STATUS_ERROR,
                                          errorDetails: mediaPending || keepPolling ? undefined : errorDetails,
                                          mediaPending: mediaPending || undefined,
                                          ...(isVideoTaskFailed(error) && node.type === CanvasNodeType.Video ? { videoTaskId: undefined } : {}),
                                      },
                                  }
                            : node,
                    ),
                );
            } finally {
                finishGenerationRequest(nodeId, runController);
                setRunningNodeId(null);
            }
        },
        [completeVideoNodeTask, effectiveConfig, finishGenerationRequest, isAiConfigReady, message, openConfigDialog, queryVideoNodeTask, startGenerationRequest, t],
    );
    useEffect(() => {
        generateNodeRef.current = handleGenerateNode;
    }, [handleGenerateNode]);

    const handleBatchGenerateGroup = useCallback(
        async (payload: GroupBatchGeneratePayload) => {
            setBatchGenerateGroupId(null);
            if (batchSubmitRunningRef.current) {
                message.warning("当前已有批量生成任务在进行中，请等待完成或先点击停止剩余");
                return;
            }

            if (payload.kind === "image") {
                const overrideConfig = {
                    ...effectiveConfig,
                    model: payload.model || effectiveConfig.model,
                    imageModel: payload.model || effectiveConfig.imageModel,
                    quality: payload.quality,
                    size: payload.size,
                    background: payload.background,
                    count: payload.count,
                };
                const probeConfig = buildGenerationConfig(overrideConfig, undefined, "image");
                if (!isAiConfigReady(probeConfig, probeConfig.model)) {
                    openConfigDialog(true);
                    return;
                }

                const liveNodes = nodesRef.current;
                const groupNode = liveNodes.find((item) => item.id === payload.groupId);
                const groupTitle = groupNode?.title?.trim() || "当前分组";
                const liveTargetIds: string[] = [];
                for (const id of payload.targetNodeIds) {
                    const candidate = liveNodes.find((item) => item.id === id);
                    if (!candidate || candidate.type !== CanvasNodeType.Image) continue;
                    if (!(candidate.metadata?.prompt || "").trim()) continue;
                    if (
                        candidate.metadata?.status === NODE_STATUS_LOADING ||
                        candidate.metadata?.status === NODE_STATUS_PENDING ||
                        hasResumableImageTask(candidate)
                    ) {
                        continue;
                    }
                    liveTargetIds.push(id);
                }

                if (!liveTargetIds.length) {
                    message.info("当前组内没有待生成的图片节点");
                    return;
                }

                const perNodeCount = getGenerationCount(payload.count);
                const BATCH_IMAGE_CONCURRENCY = 3;

                batchSubmitRunningRef.current = true;
                batchSubmitCancelRef.current = false;
                setBatchSubmitProgress({
                    kind: "image",
                    groupTitle,
                    total: liveTargetIds.length,
                    done: 0,
                    submitted: 0,
                    failed: 0,
                });

                let nextIndex = 0;
                let doneCount = 0;
                let succeededCount = 0;
                let failedCount = 0;
                let firstError = "";
                let stoppedByQuota = false;
                let stoppedByUser = false;

                const publishProgress = () => {
                    setBatchSubmitProgress({
                        kind: "image",
                        groupTitle,
                        total: liveTargetIds.length,
                        done: doneCount,
                        submitted: succeededCount,
                        failed: failedCount,
                    });
                };

                const runWorker = async (workerIdx: number) => {
                    if (workerIdx > 0) {
                        await new Promise<void>((resolve) => window.setTimeout(resolve, workerIdx * 250));
                    }
                    while (true) {
                        if (batchSubmitCancelRef.current) {
                            if (!stoppedByQuota) stoppedByUser = true;
                            return;
                        }
                        const currentIndex = nextIndex;
                        if (currentIndex >= liveTargetIds.length) return;
                        nextIndex += 1;

                        const nodeId = liveTargetIds[currentIndex];
                        const sourceNode = nodesRef.current.find((item) => item.id === nodeId);
                        if (!sourceNode || sourceNode.type !== CanvasNodeType.Image) {
                            doneCount += 1;
                            publishProgress();
                            continue;
                        }
                        const rawPrompt = (sourceNode.metadata?.prompt || "").trim();
                        if (!rawPrompt) {
                            doneCount += 1;
                            publishProgress();
                            continue;
                        }

                        const imageIds = Array.from({ length: perNodeCount }, () => nanoid());
                        const controller = startGenerationRequest(nodeId, nodeId, nodeId);

                        try {
                            const generationContext = await hydrateNodeGenerationContext(
                                buildNodeGenerationContext(nodeId, nodesRef.current, connectionsRef.current, rawPrompt),
                            );
                            if (controller.signal.aborted) {
                                finishGenerationRequest(nodeId, controller);
                                doneCount += 1;
                                publishProgress();
                                continue;
                            }
                            const effectivePrompt = generationContext.prompt.trim();
                            const referenceImages = generationContext.referenceImages;
                            const generationType = referenceImages.length ? ("edit" as const) : ("generation" as const);
                            const updatedSource = nodesRef.current.find((item) => item.id === nodeId) || sourceNode;
                            const generationConfig = {
                                ...buildGenerationConfig(overrideConfig, updatedSource, "image"),
                                model: probeConfig.model,
                                imageModel: probeConfig.model,
                                quality: payload.quality,
                                size: payload.size,
                                background: payload.background,
                                count: String(perNodeCount),
                            };
                            const generationMetadata = buildImageGenerationMetadata(
                                generationType,
                                generationConfig,
                                perNodeCount,
                                referenceImages,
                            );

                            const patchToLoading = (node: CanvasNodeData): CanvasNodeData => {
                                if (node.id !== nodeId) return node;
                                return {
                                    ...node,
                                    metadata: {
                                        ...node.metadata,
                                        ...generationMetadata,
                                        status: NODE_STATUS_LOADING,
                                        content: undefined,
                                        storageKey: undefined,
                                        primaryImageId: undefined,
                                        imageTaskId: undefined,
                                        errorDetails: undefined,
                                        images: imageIds.map((id) => ({
                                            id,
                                            status: NODE_STATUS_LOADING,
                                            content: "",
                                            naturalWidth: 0,
                                            naturalHeight: 0,
                                            bytes: 0,
                                            mimeType: "",
                                        })),
                                    },
                                };
                            };
                            nodesRef.current = nodesRef.current.map(patchToLoading);
                            setNodes((prev) => prev.map(patchToLoading));

                            let nodeHasSuccess = false;
                            let nodeFirstError = "";

                            await Promise.all(
                                imageIds.map(async (imageId) => {
                                    try {
                                        const onTaskCreated = (taskId: string) => {
                                            forceCloudPushRef.current = true;
                                            setNodes((prev) =>
                                                prev.map((node) =>
                                                    node.id === nodeId
                                                        ? {
                                                              ...node,
                                                              metadata: {
                                                                  ...node.metadata,
                                                                  images: node.metadata?.images?.map((item) =>
                                                                      item.id === imageId ? { ...item, taskId } : item,
                                                                  ),
                                                              },
                                                          }
                                                        : node,
                                                ),
                                            );
                                        };
                                        const image = referenceImages.length
                                            ? await requestEdit(
                                                  { ...generationConfig, count: "1" },
                                                  effectivePrompt,
                                                  referenceImages,
                                                  { signal: controller.signal, onTaskCreated },
                                              ).then((items) => items[0])
                                            : await requestGeneration(
                                                  { ...generationConfig, count: "1" },
                                                  effectivePrompt,
                                                  { signal: controller.signal, onTaskCreated },
                                              ).then((items) => items[0]);
                                        const uploaded = await uploadImage(image.dataUrl, { signal: controller.signal });
                                        const imageSizeSpec = nodeSizeByWidth(uploaded.width, uploaded.height);
                                        const item: CanvasNodeImage = {
                                            id: imageId,
                                            status: NODE_STATUS_SUCCESS,
                                            content: uploaded.url,
                                            storageKey: uploaded.storageKey,
                                            naturalWidth: uploaded.width,
                                            naturalHeight: uploaded.height,
                                            bytes: uploaded.bytes,
                                            mimeType: uploaded.mimeType,
                                        };
                                        setNodes((prev) =>
                                            prev.map((node) => {
                                                if (node.id !== nodeId) return node;
                                                const images =
                                                    node.metadata?.images?.map((img) => (img.id === imageId ? item : img)) || [];
                                                if (node.metadata?.primaryImageId) {
                                                    return { ...node, metadata: { ...node.metadata, images } };
                                                }
                                                const center = {
                                                    x: node.position.x + node.width / 2,
                                                    y: node.position.y + node.height / 2,
                                                };
                                                return {
                                                    ...node,
                                                    position: {
                                                        x: center.x - imageSizeSpec.width / 2,
                                                        y: center.y - imageSizeSpec.height / 2,
                                                    },
                                                    ...imageSizeSpec,
                                                    metadata: {
                                                        ...node.metadata,
                                                        content: item.content,
                                                        storageKey: item.storageKey,
                                                        naturalWidth: item.naturalWidth,
                                                        naturalHeight: item.naturalHeight,
                                                        bytes: item.bytes,
                                                        mimeType: item.mimeType,
                                                        images,
                                                        primaryImageId: imageId,
                                                    },
                                                };
                                            }),
                                        );
                                        nodeHasSuccess = true;
                                    } catch (imgError) {
                                        if (isGenerationCanceled(imgError)) return;
                                        const errorDetails =
                                            imgError instanceof Error
                                                ? imgError.message
                                                : t("canvas.projectPage.generationFailed");
                                        if (!nodeFirstError) nodeFirstError = errorDetails;
                                        setNodes((prev) =>
                                            prev.map((node) =>
                                                node.id === nodeId
                                                    ? {
                                                          ...node,
                                                          metadata: {
                                                              ...node.metadata,
                                                              images: node.metadata?.images?.map((img) =>
                                                                  img.id === imageId
                                                                      ? {
                                                                            ...img,
                                                                            status: NODE_STATUS_ERROR,
                                                                            errorDetails,
                                                                            taskId: undefined,
                                                                        }
                                                                      : img,
                                                              ),
                                                          },
                                                      }
                                                    : node,
                                            ),
                                        );
                                    }
                                }),
                            );

                            if (!controller.signal.aborted) {
                                setNodes((prev) =>
                                    prev.map((node) =>
                                        node.id === nodeId
                                            ? {
                                                  ...node,
                                                  metadata: {
                                                      ...node.metadata,
                                                      status: nodeHasSuccess ? NODE_STATUS_SUCCESS : NODE_STATUS_ERROR,
                                                      errorDetails: nodeHasSuccess
                                                          ? undefined
                                                          : nodeFirstError || t("canvas.projectPage.allFailed"),
                                                  },
                                              }
                                            : node,
                                    ),
                                );
                                if (nodeHasSuccess) {
                                    succeededCount += 1;
                                } else {
                                    failedCount += 1;
                                    if (!firstError && nodeFirstError) firstError = nodeFirstError;
                                    if (nodeFirstError && isQuotaExhaustedMessage(nodeFirstError)) {
                                        stoppedByQuota = true;
                                        batchSubmitCancelRef.current = true;
                                    }
                                }
                            }
                        } catch (nodeError) {
                            if (!isGenerationCanceled(nodeError)) {
                                failedCount += 1;
                                const errorDetails =
                                    nodeError instanceof Error
                                        ? nodeError.message
                                        : t("canvas.projectPage.generationFailed");
                                if (!firstError) firstError = errorDetails;
                                setNodes((prev) =>
                                    prev.map((item) =>
                                        item.id === nodeId
                                            ? {
                                                  ...item,
                                                  metadata: {
                                                      ...item.metadata,
                                                      status: NODE_STATUS_ERROR,
                                                      errorDetails,
                                                      imageTaskId: undefined,
                                                  },
                                              }
                                            : item,
                                    ),
                                );
                                if (isQuotaExhaustedMessage(errorDetails)) {
                                    stoppedByQuota = true;
                                    batchSubmitCancelRef.current = true;
                                }
                            }
                        } finally {
                            finishGenerationRequest(nodeId, controller);
                            doneCount += 1;
                            publishProgress();
                        }
                    }
                };

                try {
                    const workerCount = Math.min(BATCH_IMAGE_CONCURRENCY, liveTargetIds.length);
                    await Promise.all(Array.from({ length: workerCount }, (_, idx) => runWorker(idx)));
                } finally {
                    batchSubmitRunningRef.current = false;
                    setBatchSubmitProgress(null);
                }

                if (stoppedByQuota) {
                    message.warning(
                        `余额不足，已自动停止剩余图片的生成（已成功 ${succeededCount} 张，失败 ${failedCount} 张）`,
                    );
                } else if (stoppedByUser) {
                    message.info(`已停止后续生成：已成功 ${succeededCount} 张图片（未开始节点保持待生成状态）`);
                } else if (failedCount === 0) {
                    message.success(`组内 ${succeededCount} 张图片已全部生成完成`);
                } else {
                    message.warning(
                        `批量生图完成：成功 ${succeededCount} 张，失败 ${failedCount} 张${firstError ? `（${firstError}）` : ""}`,
                    );
                }
                return;
            }

            const overrideConfig = {
                ...effectiveConfig,
                model: payload.model || effectiveConfig.model,
                videoModel: payload.model || effectiveConfig.videoModel,
                vquality: payload.vquality,
                size: payload.size,
                videoSeconds: payload.videoSeconds,
                videoGenerateAudio: payload.videoGenerateAudio,
                videoWatermark: payload.videoWatermark,
                videoMode: payload.videoMode,
            };
            const probeConfig = buildGenerationConfig(overrideConfig, undefined, "video");
            if (!isAiConfigReady(probeConfig, probeConfig.model)) {
                openConfigDialog(true);
                return;
            }

            const liveNodes = nodesRef.current;
            const groupNode = liveNodes.find((item) => item.id === payload.groupId);
            const groupTitle = groupNode?.title?.trim() || "当前分组";
            const liveTargetIds: string[] = [];
            for (const id of payload.targetNodeIds) {
                const candidate = liveNodes.find((item) => item.id === id);
                if (!candidate || candidate.type !== CanvasNodeType.Video) continue;
                if (!(candidate.metadata?.prompt || "").trim()) continue;
                if (
                    candidate.metadata?.status === NODE_STATUS_LOADING ||
                    candidate.metadata?.status === NODE_STATUS_PENDING ||
                    hasResumableVideoTask(candidate)
                ) {
                    continue;
                }
                liveTargetIds.push(id);
            }

            if (!liveTargetIds.length) {
                message.info("当前组内没有待提交的视频节点");
                return;
            }

            const spec =
                nodeSizeFromRatio(
                    payload.size,
                    NODE_DEFAULT_SIZE[CanvasNodeType.Video].width,
                    NODE_DEFAULT_SIZE[CanvasNodeType.Video].height,
                ) || NODE_DEFAULT_SIZE[CanvasNodeType.Video];

            batchSubmitRunningRef.current = true;
            batchSubmitCancelRef.current = false;
            setBatchSubmitProgress({
                kind: "video",
                groupTitle,
                total: liveTargetIds.length,
                done: 0,
                submitted: 0,
                failed: 0,
            });

            let submittedCount = 0;
            let failedCount = 0;
            let firstError = "";
            let stoppedByQuota = false;
            let stoppedByUser = false;

            try {
                for (let index = 0; index < liveTargetIds.length; index += 1) {
                    if (batchSubmitCancelRef.current) {
                        stoppedByUser = true;
                        break;
                    }

                    // Yield to browser paint + add a gentle 350ms gap between submissions so the UI stays 60fps smooth.
                    await new Promise<void>((resolve) => {
                        window.requestAnimationFrame(() => {
                            window.setTimeout(resolve, index === 0 ? 0 : 350);
                        });
                    });

                    if (batchSubmitCancelRef.current) {
                        stoppedByUser = true;
                        break;
                    }

                    const nodeId = liveTargetIds[index];
                    const sourceNode = nodesRef.current.find((item) => item.id === nodeId);
                    if (!sourceNode || sourceNode.type !== CanvasNodeType.Video) {
                        setBatchSubmitProgress({
                            kind: "video",
                            groupTitle,
                            total: liveTargetIds.length,
                            done: index + 1,
                            submitted: submittedCount,
                            failed: failedCount,
                        });
                        continue;
                    }
                    const rawPrompt = (sourceNode.metadata?.prompt || "").trim();
                    if (!rawPrompt) {
                        setBatchSubmitProgress({
                            kind: "video",
                            groupTitle,
                            total: liveTargetIds.length,
                            done: index + 1,
                            submitted: submittedCount,
                            failed: failedCount,
                        });
                        continue;
                    }

                    // Mark ONLY this node as loading right when its turn arrives (avoids 200+ simultaneous spinners).
                    const patchNodeToLoading = (node: CanvasNodeData): CanvasNodeData => {
                        if (node.id !== nodeId) return node;
                        return {
                            ...node,
                            position: {
                                x: node.position.x + node.width / 2 - spec.width / 2,
                                y: node.position.y + node.height / 2 - spec.height / 2,
                            },
                            width: spec.width,
                            height: spec.height,
                            metadata: {
                                ...node.metadata,
                                status: NODE_STATUS_LOADING,
                                model: probeConfig.model,
                                size: probeConfig.size,
                                seconds: probeConfig.videoSeconds,
                                vquality: probeConfig.vquality,
                                generateAudio: probeConfig.videoGenerateAudio,
                                watermark: probeConfig.videoWatermark,
                                videoMode: probeConfig.videoMode,
                                content: undefined,
                                storageKey: undefined,
                                videoTaskId: undefined,
                                videoTaskProvider: undefined,
                                mediaPending: undefined,
                                errorDetails: undefined,
                            },
                        };
                    };
                    const nextLive = nodesRef.current.map(patchNodeToLoading);
                    nodesRef.current = nextLive;
                    setNodes((prev) => prev.map(patchNodeToLoading));

                    const controller = startGenerationRequest(nodeId, nodeId, nodeId);
                    const updatedSource = nodesRef.current.find((item) => item.id === nodeId) || sourceNode;
                    const generationConfig = buildGenerationConfig(overrideConfig, updatedSource, "video");

                    try {
                        const generationContext = await hydrateNodeGenerationContext(
                            buildNodeGenerationContext(nodeId, nodesRef.current, connectionsRef.current, rawPrompt),
                        );
                        if (controller.signal.aborted) {
                            finishGenerationRequest(nodeId, controller);
                            continue;
                        }
                        const effectivePrompt = generationContext.prompt.trim();
                        const refs = generationReferenceUrls(generationContext);
                        const task = await createVideoGenerationTask(
                            generationConfig,
                            effectivePrompt,
                            generationContext.referenceImages,
                            {
                                signal: controller.signal,
                                videos: generationContext.referenceVideos,
                                audios: generationContext.referenceAudios,
                            },
                        );
                        if (task.provider) {
                            forceCloudPushRef.current = true;
                            setNodes((prev) =>
                                prev.map((item) =>
                                    item.id === nodeId
                                        ? {
                                              ...item,
                                              metadata: {
                                                  ...item.metadata,
                                                  videoTaskId: task.id,
                                                  videoTaskProvider: task.provider,
                                                  model: generationConfig.model,
                                                  references: refs,
                                              },
                                          }
                                        : item,
                                ),
                            );
                        }
                        submittedCount += 1;

                        // Background throttled polling: wait 15s+jitter before first poll and cap concurrent polls to 3.
                        void (async () => {
                            try {
                                await waitAbortableMs(
                                    VIDEO_POLL_INTERVAL + Math.floor(Math.random() * 4000),
                                    controller.signal,
                                );
                                for (;;) {
                                    if (controller.signal.aborted) return;
                                    const state = await withBatchPollSlot(() =>
                                        pollVideoGenerationTask(generationConfig, task, { signal: controller.signal }),
                                    );
                                    if (state.status === "completed") {
                                        const video = await withBatchPollSlot(() => storeGeneratedVideo(state.result));
                                        setNodes((prev) =>
                                            prev.map((item) =>
                                                item.id === nodeId
                                                    ? applyGeneratedVideo(item, video, {
                                                          prompt: effectivePrompt,
                                                          model: generationConfig.model,
                                                          size: generationConfig.size,
                                                          seconds: generationConfig.videoSeconds,
                                                          vquality: generationConfig.vquality,
                                                          generateAudio: generationConfig.videoGenerateAudio,
                                                          watermark: generationConfig.videoWatermark,
                                                          videoMode: generationConfig.videoMode,
                                                          references: refs,
                                                      })
                                                    : item,
                                            ),
                                        );
                                        return;
                                    }
                                    if (state.status === "media_pending") {
                                        setNodes((prev) =>
                                            prev.map((item) =>
                                                item.id === nodeId
                                                    ? {
                                                          ...item,
                                                          metadata: {
                                                              ...item.metadata,
                                                              status: NODE_STATUS_PENDING,
                                                              errorDetails: undefined,
                                                              mediaPending: true,
                                                          },
                                                      }
                                                    : item,
                                            ),
                                        );
                                        return;
                                    }
                                    if (state.status === "failed") {
                                        setNodes((prev) =>
                                            prev.map((item) =>
                                                item.id === nodeId
                                                    ? {
                                                          ...item,
                                                          metadata: {
                                                              ...item.metadata,
                                                              status: NODE_STATUS_ERROR,
                                                              errorDetails: state.error || t("canvas.projectPage.generationFailed"),
                                                              videoTaskId: undefined,
                                                          },
                                                      }
                                                    : item,
                                            ),
                                        );
                                        return;
                                    }
                                    await waitAbortableMs(
                                        VIDEO_POLL_INTERVAL + Math.floor(Math.random() * 3000),
                                        controller.signal,
                                    );
                                }
                            } catch (pollError) {
                                if (isGenerationCanceled(pollError)) return;
                                const errorDetails =
                                    pollError instanceof Error
                                        ? pollError.message
                                        : t("canvas.projectPage.generationFailed");
                                const mediaPending = isVideoMediaPending(pollError);
                                const hasTaskId = Boolean(
                                    nodesRef.current.find((item) => item.id === nodeId)?.metadata?.videoTaskId,
                                );
                                const keepPolling = !mediaPending && !isVideoTaskFailed(pollError) && hasTaskId;
                                setNodes((prev) =>
                                    prev.map((item) =>
                                        item.id === nodeId
                                            ? {
                                                  ...item,
                                                  metadata: {
                                                      ...item.metadata,
                                                      status: mediaPending || keepPolling ? NODE_STATUS_PENDING : NODE_STATUS_ERROR,
                                                      errorDetails: mediaPending || keepPolling ? undefined : errorDetails,
                                                      mediaPending: mediaPending || undefined,
                                                      ...(isVideoTaskFailed(pollError) ? { videoTaskId: undefined } : {}),
                                                  },
                                              }
                                            : item,
                                    ),
                                );
                            } finally {
                                finishGenerationRequest(nodeId, controller);
                            }
                        })();
                    } catch (submitError) {
                        finishGenerationRequest(nodeId, controller);
                        if (isGenerationCanceled(submitError)) continue;
                        failedCount += 1;
                        const errorDetails =
                            submitError instanceof Error ? submitError.message : t("canvas.projectPage.generationFailed");
                        if (!firstError) firstError = errorDetails;
                        setNodes((prev) =>
                            prev.map((item) =>
                                item.id === nodeId
                                    ? {
                                          ...item,
                                          metadata: {
                                              ...item.metadata,
                                              status: NODE_STATUS_ERROR,
                                              errorDetails,
                                              videoTaskId: undefined,
                                          },
                                      }
                                    : item,
                            ),
                        );
                        if (isQuotaExhaustedMessage(errorDetails)) {
                            stoppedByQuota = true;
                            setBatchSubmitProgress({
                                kind: "video",
                                groupTitle,
                                total: liveTargetIds.length,
                                done: index + 1,
                                submitted: submittedCount,
                                failed: failedCount,
                            });
                            break;
                        }
                    }

                    setBatchSubmitProgress({
                        kind: "video",
                        groupTitle,
                        total: liveTargetIds.length,
                        done: index + 1,
                        submitted: submittedCount,
                        failed: failedCount,
                    });
                }
            } finally {
                batchSubmitRunningRef.current = false;
                setBatchSubmitProgress(null);
            }

            if (stoppedByQuota) {
                message.warning(
                    `余额不足，已自动停止剩余视频的提交（已成功提交 ${submittedCount} 个，失败 ${failedCount} 个）`,
                );
            } else if (stoppedByUser) {
                message.info(`已停止后续提交：已提交 ${submittedCount} 个视频（未提交节点保持待生成状态）`);
            } else if (failedCount === 0) {
                message.success(`组内 ${submittedCount} 个视频已全部提交生成`);
            } else {
                message.warning(
                    `批量提交完成：成功 ${submittedCount} 个，失败 ${failedCount} 个${firstError ? `（${firstError}）` : ""}`,
                );
            }
        },
        [effectiveConfig, finishGenerationRequest, isAiConfigReady, message, openConfigDialog, startGenerationRequest, t],
    );

    const handleRetryNode = useCallback(
        async (node: CanvasNodeData, imageId?: string) => {
            if (hasResumableVideoTask(node)) {
                await queryVideoNodeTask(node);
                return;
            }
            const sourceNode = findRetrySourceNode(node.id, nodesRef.current, connectionsRef.current) || node;
            const savedImageMetadata = node.type === CanvasNodeType.Image ? node.metadata : undefined;
            const hasSavedImageMetadata = Boolean(savedImageMetadata?.generationType);
            const generationConfig =
                hasSavedImageMetadata && savedImageMetadata
                    ? {
                          ...effectiveConfig,
                          model: savedImageMetadata.model || effectiveConfig.imageModel || effectiveConfig.model,
                          quality: savedImageMetadata.quality || effectiveConfig.quality,
                          size: savedImageMetadata.size || effectiveConfig.size,
                          background: savedImageMetadata.background ?? effectiveConfig.background,
                          count: "1",
                      }
                    : { ...buildGenerationConfig(effectiveConfig, sourceNode, node.type === CanvasNodeType.Text ? "text" : node.type === CanvasNodeType.Video ? "video" : node.type === CanvasNodeType.Audio ? "audio" : "image"), count: "1" };
            if (!isAiConfigReady(generationConfig, generationConfig.model)) {
                openConfigDialog(true);
                return;
            }

            const context = hasSavedImageMetadata ? null : await hydrateNodeGenerationContext(buildNodeGenerationContext(sourceNode.id, nodesRef.current, connectionsRef.current, sourceNode.metadata?.prompt || node.metadata?.prompt || ""));
            const prompt = (savedImageMetadata?.prompt || context?.prompt || "").trim();
            if (!prompt) {
                message.warning(t("canvas.projectPage.retryPromptMissing"));
                return;
            }
            const generationType = savedImageMetadata?.generationType;
            const useReferenceImages = generationType ? generationType === "edit" : Boolean(context?.referenceImages.length);
            const retryReferenceImages =
                hasSavedImageMetadata && savedImageMetadata ? await resolveMetadataReferences(savedImageMetadata) : useReferenceImages ? (context?.referenceImages.length ? context.referenceImages : sourceNodeReferenceImages(sourceNode)) : [];
            if (useReferenceImages && !retryReferenceImages) {
                message.error(t("canvas.projectPage.referenceMissing"));
                setNodes((prev) => prev.map((item) => (item.id === node.id ? { ...item, metadata: { ...item.metadata, status: item.metadata?.content ? NODE_STATUS_SUCCESS : NODE_STATUS_ERROR, errorDetails: item.metadata?.content ? undefined : t("canvas.projectPage.referenceMissing"), images: item.metadata?.images?.map((image) => (image.id === imageId ? { ...image, status: NODE_STATUS_ERROR, errorDetails: t("canvas.projectPage.referenceMissing") } : image)) } } : item)));
                return;
            }
            const retryImages = retryReferenceImages || [];

            setRunningNodeId(node.id);
            setNodes((prev) =>
                prev.map((item) =>
                    item.id === node.id
                        ? {
                              ...item,
                              metadata: {
                                  ...item.metadata,
                                  status: NODE_STATUS_LOADING,
                                  errorDetails: undefined,
                                  ...(item.type === CanvasNodeType.Image && !imageId ? { imageTaskId: undefined } : {}),
                                  images: item.metadata?.images?.map((image) => (image.id === imageId ? { ...image, status: NODE_STATUS_LOADING, errorDetails: undefined, taskId: undefined } : image)),
                              },
                          }
                        : item,
                ),
            );
            const controller = startGenerationRequest(node.id, sourceNode.id, node.id);

            try {
                if (node.type === CanvasNodeType.Text) {
                    if (!context) return;
                    let streamed = "";
                    const answer = await requestImageQuestion(
                        generationConfig,
                        buildNodeResponseMessages({ ...context, prompt }),
                        (text) => {
                            streamed = text;
                            setNodes((prev) => prev.map((item) => (item.id === node.id ? { ...item, type: CanvasNodeType.Text, metadata: { ...item.metadata, content: text, status: NODE_STATUS_LOADING } } : item)));
                        },
                        { signal: controller.signal },
                    );
                    setNodes((prev) => prev.map((item) => (item.id === node.id ? { ...item, type: CanvasNodeType.Text, metadata: { ...item.metadata, content: answer || streamed, prompt, status: NODE_STATUS_SUCCESS } } : item)));
                    return;
                }
                if (node.type === CanvasNodeType.Video) {
                    await completeVideoNodeTask(node.id, generationConfig, prompt, retryImages, controller.signal, {
                        size: generationConfig.size,
                        seconds: generationConfig.videoSeconds,
                        vquality: generationConfig.vquality,
                        generateAudio: generationConfig.videoGenerateAudio,
                        watermark: generationConfig.videoWatermark,
                        videoMode: generationConfig.videoMode,
                    }, context?.referenceVideos || [], context?.referenceAudios || []);
                    return;
                }
                if (node.type === CanvasNodeType.Audio) {
                    const audio = await storeGeneratedAudio(await requestAudioGeneration(generationConfig, prompt, { signal: controller.signal }), generationConfig.audioFormat);
                    setNodes((prev) => prev.map((item) => (item.id === node.id ? { ...item, metadata: { ...item.metadata, ...audioMetadata(audio), prompt, ...buildAudioGenerationMetadata(generationConfig) } } : item)));
                    return;
                }

                const targetImageId = imageId || node.metadata?.primaryImageId;
                const onTaskCreated = (taskId: string) => {
                    forceCloudPushRef.current = true;
                    setNodes((prev) =>
                        prev.map((item) => {
                            if (item.id !== node.id) return item;
                            const hasSlot = Boolean(targetImageId && item.metadata?.images?.some((entry) => entry.id === targetImageId));
                            return {
                                ...item,
                                metadata: {
                                    ...item.metadata,
                                    ...(hasSlot
                                        ? { images: item.metadata?.images?.map((entry) => (entry.id === targetImageId ? { ...entry, taskId } : entry)) }
                                        : { imageTaskId: taskId }),
                                },
                            };
                        }),
                    );
                };
                const image = useReferenceImages
                    ? await requestEdit(generationConfig, prompt, retryImages, { signal: controller.signal, onTaskCreated }).then((items) => items[0])
                    : await requestGeneration(generationConfig, prompt, { signal: controller.signal, onTaskCreated }).then((items) => items[0]);
                const uploadedImage = await uploadImage(image.dataUrl, { signal: controller.signal });
                const imageConfig = NODE_DEFAULT_SIZE[CanvasNodeType.Image];
                const retryImage: CanvasNodeImage = {
                    id: imageId || node.metadata?.primaryImageId || nanoid(),
                    status: NODE_STATUS_SUCCESS,
                    content: uploadedImage.url,
                    storageKey: uploadedImage.storageKey,
                    naturalWidth: uploadedImage.width,
                    naturalHeight: uploadedImage.height,
                    bytes: uploadedImage.bytes,
                    mimeType: uploadedImage.mimeType,
                };
                const generationMetadata = savedImageMetadata?.generationType
                    ? {
                          generationType: savedImageMetadata.generationType,
                          model: generationConfig.model,
                          size: generationConfig.size,
                          quality: generationConfig.quality,
                          ...(generationConfig.background ? { background: generationConfig.background } : {}),
                          count: savedImageMetadata.count || 1,
                          references: savedImageMetadata.references,
                      }
                    : buildImageGenerationMetadata(useReferenceImages ? "edit" : "generation", generationConfig, 1, retryImages);
                setNodes((prev) =>
                    prev.map((item) => {
                        if (item.id !== node.id) return item;
                        const makePrimary = !imageId || !item.metadata?.content;
                        const edge = imageId ? Math.max(item.width, item.height) : 0;
                        const imageSize = imageId && item.metadata?.freeResize ? { width: item.width, height: item.height } : imageId ? fitNodeSize(uploadedImage.width, uploadedImage.height, edge, edge) : nodeSizeByWidth(uploadedImage.width, uploadedImage.height);
                        return {
                            ...item,
                            type: CanvasNodeType.Image,
                            ...(makePrimary ? { width: imageSize.width, height: imageSize.height, ...(imageId ? { position: { x: item.position.x + item.width / 2 - imageSize.width / 2, y: item.position.y + item.height / 2 - imageSize.height / 2 } } : {}) } : {}),
                            metadata: {
                                ...item.metadata,
                                ...(makePrimary ? imageMetadata(uploadedImage) : { status: NODE_STATUS_SUCCESS }),
                                imageTaskId: undefined,
                                images: item.metadata?.images?.map((current) => (current.id === retryImage.id ? retryImage : current)),
                                primaryImageId: makePrimary ? retryImage.id : item.metadata?.primaryImageId,
                                prompt,
                                ...generationMetadata,
                            },
                        };
                    }),
                );
            } catch (error) {
                if (isGenerationCanceled(error)) return;
                const errorDetails = error instanceof Error ? error.message : t("canvas.projectPage.generationFailed");
                const mediaPending = isVideoMediaPending(error);
                const keepPolling = !mediaPending && !isVideoTaskFailed(error) && Boolean(node.metadata?.videoTaskId);
                if (!mediaPending && !keepPolling) notifyGenerationFailure(message, errorDetails, t("contentSafety.blockedToast"), t("apiErrors.contentBlocked"));
                setNodes((prev) =>
                    prev.map((item) =>
                        item.id === node.id
                            ? {
                                  ...item,
                                  metadata: {
                                      ...item.metadata,
                                      status: mediaPending || keepPolling ? NODE_STATUS_PENDING : item.metadata?.content ? NODE_STATUS_SUCCESS : NODE_STATUS_ERROR,
                                      errorDetails: mediaPending || keepPolling || item.metadata?.content ? undefined : errorDetails,
                                      images: mediaPending || keepPolling ? item.metadata?.images : item.metadata?.images?.map((image) => (image.id === imageId ? { ...image, status: NODE_STATUS_ERROR, errorDetails, taskId: undefined } : image)),
                                      ...(item.type === CanvasNodeType.Image && !imageId ? { imageTaskId: undefined } : {}),
                                      ...(isVideoTaskFailed(error) && item.type === CanvasNodeType.Video ? { videoTaskId: undefined } : {}),
                                  },
                              }
                            : item,
                    ),
                );
            } finally {
                finishGenerationRequest(node.id, controller);
                setRunningNodeId(null);
            }
        },
        [completeVideoNodeTask, effectiveConfig, finishGenerationRequest, isAiConfigReady, message, openConfigDialog, queryVideoNodeTask, startGenerationRequest, t],
    );

    const deleteBatchImage = useCallback((nodeId: string, imageId: string) => {
        const node = nodesRef.current.find((item) => item.id === nodeId);
        if ((node?.metadata?.images?.length || 0) <= 2) setExpandedBatchNodeIds((current) => new Set([...current].filter((id) => id !== nodeId)));
        setNodes((prev) =>
            prev.map((item) => {
                if (item.id !== nodeId) return item;
                const images = item.metadata?.images?.filter((image) => image.id !== imageId) || [];
                return { ...item, metadata: { ...item.metadata, images, count: images.length, primaryImageId: item.metadata?.primaryImageId === imageId ? images[0]?.id : item.metadata?.primaryImageId } };
            }),
        );
    }, []);

    const retryBatchImage = useCallback((node: CanvasNodeData, imageId: string) => void handleRetryNode(node, imageId), [handleRetryNode]);

    const generateImageFromTextNode = useCallback(
        (node: CanvasNodeData) => {
            const prompt = (node.metadata?.content || node.metadata?.prompt || "").trim();
            if (!prompt) {
                message.warning(t("canvas.projectPage.emptyTextImage"));
                return;
            }
            const sourceNode = nodesRef.current.find((item) => item.id === node.id);
            if (!sourceNode) return;
            const nodeSize = getNodeSpec(CanvasNodeType.Config);
            const configNode = createCanvasNode(
                CanvasNodeType.Config,
                {
                    x: sourceNode.position.x + sourceNode.width + 96 + nodeSize.width / 2,
                    y: sourceNode.position.y + sourceNode.height / 2,
                },
                {
                    prompt: "",
                    model: effectiveConfig.imageModel || effectiveConfig.model,
                    size: effectiveConfig.size,
                    count: getGenerationCount(effectiveConfig.canvasImageCount || effectiveConfig.count),
                },
            );
            const connection = { id: nanoid(), fromNodeId: sourceNode.id, toNodeId: configNode.id };
            const nextNodes = nodesRef.current.map((item) => (item.id === sourceNode.id ? { ...item, metadata: { ...item.metadata, content: prompt, prompt, status: NODE_STATUS_SUCCESS } } : item)).concat(configNode);
            const nextConnections = [...connectionsRef.current, connection];
            nodesRef.current = nextNodes;
            connectionsRef.current = nextConnections;
            setNodes(nextNodes);
            setConnections(nextConnections);
            setSelectedNodeIds(new Set([configNode.id]));
            setSelectedConnectionId(null);
            setDialogNodeId(configNode.id);
        },
        [effectiveConfig.canvasImageCount, effectiveConfig.count, effectiveConfig.imageModel, effectiveConfig.model, effectiveConfig.size, message, t],
    );

    const insertAssistantImage = useCallback(
        async (image: CanvasAssistantImage) => {
            const storedImage = image.storageKey ? { url: image.dataUrl, storageKey: image.storageKey, width: 1, height: 1, bytes: 0, mimeType: "image/png" } : await uploadImage(image.dataUrl);
            await ensureImagePreview(storedImage.storageKey);
            const meta = storedImage.width === 1 && storedImage.height === 1 ? await readImageMeta(storedImage.url) : storedImage;
            const config = nodeSizeByWidth(meta.width, meta.height);
            const center = screenToCanvas((containerRef.current?.getBoundingClientRect().left || 0) + size.width / 2, (containerRef.current?.getBoundingClientRect().top || 0) + size.height / 2);
            const id = `image-${Date.now()}-${Math.random().toString(36).slice(2, 7)}`;
            const node: CanvasNodeData = {
                id,
                type: CanvasNodeType.Image,
                title: image.prompt.slice(0, 32) || "Generated Image",
                position: { x: center.x - config.width / 2, y: center.y - config.height / 2 },
                width: config.width,
                height: config.height,
                metadata: { ...imageMetadata({ ...storedImage, width: meta.width, height: meta.height }), prompt: image.prompt },
            };

            setNodes((prev) => [...prev, node]);
            setSelectedNodeIds(new Set([id]));
            setSelectedConnectionId(null);
            setDialogNodeId(id);
        },
        [screenToCanvas, size.height, size.width],
    );

    const insertAssistantText = useCallback(
        (text: string, title?: string) => {
            const center = screenToCanvas((containerRef.current?.getBoundingClientRect().left || 0) + size.width / 2, (containerRef.current?.getBoundingClientRect().top || 0) + size.height / 2);
            const node = {
                ...createCanvasNode(CanvasNodeType.Text, center, { content: text, status: NODE_STATUS_SUCCESS }),
                title: title || text.slice(0, 32) || "Assistant Text",
            };

            setNodes((prev) => [...prev, node]);
            setSelectedNodeIds(new Set([node.id]));
            setSelectedConnectionId(null);
        },
        [screenToCanvas, size.height, size.width],
    );

    const handleAssetInsert = useCallback(
        (payload: InsertAssetPayload) => {
            if (payload.kind === "text") {
                insertAssistantText(payload.content, payload.title);
            } else if (payload.kind === "video") {
                const spec = NODE_DEFAULT_SIZE[CanvasNodeType.Video];
                const center = screenToCanvas((containerRef.current?.getBoundingClientRect().left || 0) + size.width / 2, (containerRef.current?.getBoundingClientRect().top || 0) + size.height / 2);
                const id = `video-${Date.now()}-${Math.random().toString(36).slice(2, 7)}`;
                const nextSize = nodeSizeByWidth(payload.width || spec.width, payload.height || spec.height);
                setNodes((prev) => [
                    ...prev,
                    {
                        id,
                        type: CanvasNodeType.Video,
                        title: payload.title,
                        position: { x: center.x - nextSize.width / 2, y: center.y - nextSize.height / 2 },
                        width: nextSize.width,
                        height: nextSize.height,
                        metadata: { content: payload.url, storageKey: payload.storageKey, status: NODE_STATUS_SUCCESS, naturalWidth: payload.width, naturalHeight: payload.height },
                    },
                ]);
                setSelectedNodeIds(new Set([id]));
            } else {
                insertAssistantImage({ id: `asset-${Date.now()}`, prompt: payload.title, dataUrl: payload.dataUrl, storageKey: payload.storageKey });
            }
            setAssetPickerOpen(false);
        },
        [insertAssistantImage, insertAssistantText, screenToCanvas, size.height, size.width],
    );

    // Memoize every callback and render function passed to CanvasNode.
    // CanvasNode uses React.memo, but new prop references would invalidate it on every render and rerender every node
    // during click, hover, or viewport changes, which is especially expensive for Markdown. These useCallback values
    // and their memoized map/handler dependencies remain stable during interaction, so unchanged nodes do not rerender.
    const handleNodeHoverStart = useCallback((nodeId: string) => {
        if (nodeDraggingRef.current) return;
        setHoveredNodeId(nodeId);
    }, []);
    const handleNodeHoverEnd = useCallback((nodeId: string) => {
        setHoveredNodeId((current) => (current === nodeId ? null : current));
    }, []);
    const handleNodeViewImage = useCallback((node: CanvasNodeData, imageId?: string) => {
        setPreviewNodeId(node.id);
        setPreviewImageId(imageId || null);
    }, []);
    const handleNodeRetry = useCallback(
        async (node: CanvasNodeData) => {
            if (node.type === CanvasNodeType.Text && (node.metadata?.textCount || 1) > 1) {
                void generateNodeRef.current?.(node.id, "text", node.metadata?.prompt || "");
                return;
            }
            await handleRetryNode(node);
        },
        [handleRetryNode],
    );
    const handleNodeContextMenu = useCallback((event: ReactMouseEvent, nodeId: string) => {
        event.preventDefault();
        event.stopPropagation();
        setSelectedNodeIds((current) => (current.has(nodeId) ? current : new Set([nodeId])));
        setSelectedConnectionId(null);
        setContextMenu({ type: "node", x: event.clientX, y: event.clientY, nodeId });
    }, []);

    const renderNodePanel = useCallback(
        (panelNode: CanvasNodeData) =>
            getNodeDefinition(panelNode.type)?.Panel ? (
                renderPluginPanel(panelNode)
            ) : panelNode.type === CanvasNodeType.Config ? (
                <CanvasConfigComposer
                    nodeId={panelNode.id}
                    nodes={nodes}
                    value={panelNode.metadata?.composerContent ?? panelNode.metadata?.prompt ?? ""}
                    inputs={configInputsById.get(panelNode.id) || []}
                    connectedNodes={connectedNodesByNodeId.get(panelNode.id) || []}
                    onChange={(composerContent) => handleConfigNodeChange(panelNode.id, { composerContent })}
                    onClose={() => setDialogNodeId(null)}
                    onDisconnectReference={disconnectNodeReference}
                    onConnectReferences={connectNodeReferences}
                    onStartReferenceSelection={startNodeReferenceSelection}
                />
            ) : (
                <CanvasNodePromptPanel
                    node={panelNode}
                    nodes={nodes}
                    isRunning={runningNodeId === panelNode.id}
                    mentionReferences={mentionReferencesByNodeId.get(panelNode.id) || EMPTY_REFERENCES}
                    connectedNodes={connectedNodesByNodeId.get(panelNode.id) || []}
                    onPromptChange={handleNodePromptChange}
                    onConfigChange={handleConfigNodeChange}
                    onGenerate={handleGenerateNode}
                    onStop={confirmStopGeneration}
                    onQueryTask={(nodeId) => {
                        const target = nodesRef.current.find((item) => item.id === nodeId);
                        if (target) void queryVideoNodeTask(target);
                    }}
                    onDisconnectReference={disconnectNodeReference}
                    onConnectReferences={connectNodeReferences}
                    onStartReferenceSelection={startNodeReferenceSelection}
                    modeOverride={getNodeDefinition(panelNode.type)?.useBuiltinPanel?.mode}
                    onImageSettingsOpenChange={(open) => {
                        setNodeImageSettingsOpen(open);
                        if (open) setToolbarNodeId(null);
                    }}
                />
            ),
        [configInputsById, confirmStopGeneration, connectNodeReferences, connectedNodesByNodeId, disconnectNodeReference, handleConfigNodeChange, handleGenerateNode, handleNodePromptChange, mentionReferencesByNodeId, nodes, renderPluginPanel, runningNodeId, startNodeReferenceSelection],
    );

    const renderNodeContentPanel = useCallback(
        (contentNode: CanvasNodeData) => (
            <CanvasConfigNodePanel
                node={contentNode}
                isRunning={runningNodeId === contentNode.id}
                inputSummary={getInputSummary(configInputsById.get(contentNode.id) || [])}
                onConfigChange={handleConfigNodeChange}
                onComposerToggle={() => setDialogNodeId((current) => (current === contentNode.id ? null : contentNode.id))}
                onStop={confirmStopGeneration}
                onGenerate={(nodeId) => {
                    const target = nodesRef.current.find((item) => item.id === nodeId);
                    void handleGenerateNode(nodeId, target?.metadata?.generationMode || "image", target?.metadata?.composerContent ?? target?.metadata?.prompt ?? "");
                }}
            />
        ),
        [configInputsById, confirmStopGeneration, handleConfigNodeChange, handleGenerateNode, runningNodeId],
    );

    if (!projectLoaded) return <CanvasRefreshShell />;

    return (
        <main className="flex h-full min-h-0 overflow-hidden" style={{ background: theme.canvas.background, color: theme.node.text }}>
            <CanvasSidePanel nodes={nodes} selectedNodeIds={selectedNodeIds} onFocusNode={focusNode} onPreviewNode={setPreviewNodeId} onRenameNode={handleNodeTitleChange} onInsertAsset={handleAssetInsert} />
            <section className="relative min-w-0 flex-1 overflow-hidden">
                {syncStatus === "error" ? (
                    <div className="absolute bottom-4 right-4 z-50 flex items-center gap-2 rounded-full border border-rose-200 bg-rose-50 px-3 py-1.5 text-xs text-rose-700 shadow-sm dark:border-rose-900/60 dark:bg-rose-950/70 dark:text-rose-300">
                        <span title={syncError}>{t("canvas.syncFailed")}</span>
                        <button
                            type="button"
                            className="rounded-full px-2 py-0.5 font-medium underline-offset-2 hover:underline"
                            onClick={() => {
                                const project = useCanvasStore.getState().openProject(projectId);
                                if (project) void pushProjectToCloud(project);
                            }}
                        >
                            {t("canvas.syncRetry")}
                        </button>
                    </div>
                ) : null}
                <CanvasTopBar
                    title={currentProject?.title || t("canvas.projectPage.untitledCanvas")}
                    titleDraft={titleDraft}
                    isTitleEditing={titleEditing}
                    onTitleDraftChange={setTitleDraft}
                    onStartTitleEditing={startTitleEditing}
                    onFinishTitleEditing={finishTitleEditing}
                    onCancelTitleEditing={() => setTitleEditing(false)}
                    canUndo={historyState.canUndo}
                    canRedo={historyState.canRedo}
                    onHome={() => navigate("/")}
                    onProjects={() => navigate("/canvas")}
                    onCreateProject={createAndOpenProject}
                    onDeleteProject={deleteCurrentProject}
                    onExportProject={exportCurrentProject}
                    onImportImage={() => handleUploadRequest()}
                    onOpenPlugins={() => setPluginManagerOpen(true)}
                    onUndo={undoCanvas}
                    onRedo={redoCanvas}
                    compactAgentStatus={{ connected: localAgentConnected, enabled: localAgentEnabled, activity: localAgentActivity }}
                    onToggleAgent={toggleAgentPanel}
                />

                <InfiniteCanvas
                    containerRef={containerRef}
                    viewport={viewport}
                    tool={canvasTool}
                    backgroundMode={backgroundMode}
                    onViewportChange={(next) => {
                        setViewport(next);
                        setContextMenu(null);
                    }}
                    onCanvasMouseDown={(event) => {
                        if (!referencePickerNodeId) handleCanvasMouseDown(event);
                    }}
                    onCanvasDeselect={referencePickerNodeId ? undefined : deselectCanvas}
                    onCanvasDoubleClick={(event) => {
                        if (referencePickerNodeId) return;
                        setContextMenu(null);
                    }}
                    onContextMenu={preventCanvasContextMenu}
                    onDrop={handleDrop}
                >
                    <svg className="absolute left-0 top-0 h-[10000px] w-[10000px] overflow-visible" style={{ pointerEvents: "none", transform: "translateZ(0)", zIndex: 0 }}>
                        {visibleConnections.map(({ connection, from, to }) => (
                            <ConnectionPath
                                key={connection.id}
                                connection={connection}
                                from={from}
                                to={to}
                                active={
                                    selectedConnectionId === connection.id ||
                                    selectedNodeIds.has(connection.fromNodeId) ||
                                    selectedNodeIds.has(connection.toNodeId) ||
                                    (showAllConnections && relatedHighlight.connectionIds.has(connection.id))
                                }
                                onSelect={() => {
                                    setSelectedConnectionId(connection.id);
                                    setSelectedNodeIds(new Set());
                                    setContextMenu(null);
                                }}
                                onContextMenu={(event) => {
                                    setSelectedConnectionId(connection.id);
                                    setSelectedNodeIds(new Set());
                                    setContextMenu({ type: "connection", x: event.clientX, y: event.clientY, connectionId: connection.id });
                                }}
                            />
                        ))}
                        {connectingParams ? <ActiveConnectionPath node={nodeById.get(connectingParams.nodeId)} handle={connectingParams} mouseWorld={mouseWorld} target={connectionTargetNodeId ? nodeById.get(connectionTargetNodeId) : undefined} /> : null}
                    </svg>

                    {visibleNodes.map((node) => (
                        <CanvasNode
                            key={node.id}
                            data={node}
                            scale={viewport.k}
                            isSelected={selectedNodeIds.has(node.id)}
                            isRelated={relatedHighlight.nodeIds.has(node.id)}
                            isFocusRelated={activeNodeId === node.id}
                            isConnectionTarget={connectionTargetNodeId === node.id}
                            isConnecting={Boolean(connectingParams)}
                            referenceSelectionState={!referencePickerNodeId ? undefined : node.id === referencePickerNodeId ? "target" : referenceConnectedNodeIds.has(node.id) || !isCanvasReferenceNode(node, nodes) ? "disabled" : "available"}
                            showPanel={!isNodeResizing && dialogNodeId === node.id && !selectionBox && !getNodeDefinition(node.type)?.hidePanel}
                            groupChildCount={groupChildCountById.get(node.id) || 0}
                            isGroupDropTarget={dropTargetGroupId === node.id}
                            batchExpanded={expandedBatchNodeIds.has(node.id)}
                            isRenaming={renamingNodeId === node.id}
                            onRenameStart={startNodeRename}
                            onRenameEnd={endNodeRename}
                            showImageInfo={showImageInfo}
                            mentionReferences={mentionReferencesByNodeId.get(node.id) || EMPTY_REFERENCES}
                            pluginHost={pluginHost}
                            registryVersion={nodeRegistryVersion}
                            renderPanel={renderNodePanel}
                            renderNodeContent={renderNodeContentPanel}
                            onMouseDown={handleNodeMouseDown}
                            onSelectCapture={handleNodeSelectCapture}
                            onHoverStart={handleNodeHoverStart}
                            onHoverEnd={handleNodeHoverEnd}
                            onConnectStart={handleConnectStart}
                            onResizeStart={handleNodeResizeStart}
                            onResize={handleNodeResize}
                            onResizeEnd={handleNodeResizeEnd}
                            onContentChange={handleNodeContentChange}
                            onTitleChange={handleNodeTitleChange}
                            onToggleBatch={toggleBatchExpanded}
                            onSetBatchPrimary={setBatchPrimary}
                            onDuplicateBatchImage={duplicateBatchImage}
                            onDownloadBatchImage={downloadBatchImage}
                            onRetryBatchImage={retryBatchImage}
                            onDeleteBatchImage={deleteBatchImage}
                            onRetry={handleNodeRetry}
                            onViewImage={handleNodeViewImage}
                            onSelectReference={selectNodeReference}
                            onContextMenu={handleNodeContextMenu}
                        />
                    ))}

                    {selectionBox ? (
                        <svg
                            className="pointer-events-none absolute z-[100] overflow-visible"
                            style={{
                                left: Math.min(selectionBox.startWorldX, selectionBox.currentWorldX),
                                top: Math.min(selectionBox.startWorldY, selectionBox.currentWorldY),
                                width: Math.abs(selectionBox.currentWorldX - selectionBox.startWorldX),
                                height: Math.abs(selectionBox.currentWorldY - selectionBox.startWorldY),
                            }}
                        >
                            <rect width="100%" height="100%" fill={theme.canvas.selectionFill} stroke={theme.canvas.selectionStroke} strokeOpacity={0.55} strokeWidth={1 / viewport.k} strokeDasharray={`${6 / viewport.k} ${4 / viewport.k}`} />
                        </svg>
                    ) : null}
                    {pendingConnectionCreate ? <ConnectionCreateMenu pending={pendingConnectionCreate} onCreate={(type) => createConnectedNode(type, pendingConnectionCreate)} onClose={cancelPendingConnectionCreate} /> : null}
                    {nodeCreatePosition ? (
                        <NodeCreateMenu
                            position={nodeCreatePosition}
                            onCreate={(type) => {
                                createNode(type, nodeCreatePosition);
                                setNodeCreatePosition(null);
                            }}
                            onClose={() => setNodeCreatePosition(null)}
                        />
                    ) : null}
                </InfiniteCanvas>

                {referencePickerNodeId ? (
                    <div className="pointer-events-none absolute inset-x-0 top-[72px] z-[95] flex animate-in justify-center px-4 fade-in slide-in-from-top-1 duration-150">
                        <div className="pointer-events-auto flex max-w-full items-center gap-2 whitespace-nowrap rounded-full border py-1.5 pl-2 pr-1.5 text-xs shadow-lg backdrop-blur-md" style={{ background: theme.toolbar.panel, borderColor: theme.toolbar.border, color: theme.node.text }}>
                            <span className="grid size-6 shrink-0 place-items-center rounded-full" style={{ background: "rgba(47,128,255,.12)", color: "#2f80ff" }}>
                                <MousePointerClick className="size-3.5" />
                            </span>
                            <span className="font-medium">{t("canvas.references.selectingHint")}</span>
                            <span className="mx-0.5 h-4 w-px shrink-0" style={{ background: theme.toolbar.border }} />
                            <button type="button" className="flex shrink-0 cursor-pointer items-center gap-1.5 rounded-full px-2 py-1 transition hover:opacity-70" style={{ color: theme.node.muted }} onClick={exitNodeReferenceSelection}>
                                <kbd className="rounded border px-1.5 py-px font-sans text-[10px] font-medium leading-4" style={{ borderColor: theme.toolbar.border }}>ESC</kbd>
                                <span>{t("canvas.references.exitSelecting")}</span>
                            </button>
                        </div>
                    </div>
                ) : null}

                <CanvasNodeHoverToolbar
                    node={isNodeDragging || isNodeResizing || nodeImageSettingsOpen || expandedBatchNodeIds.has(toolbarNode?.id || "") || (toolbarNode && renamingNodeId === toolbarNode.id) ? null : toolbarNode}
                    viewport={viewport}
                    extraTools={toolbarNode ? buildNodeToolbarItems(toolbarNode) : undefined}
                    onKeep={keepNodeToolbar}
                    onLeave={hideNodeToolbar}
                    onInfo={(node) => setInfoNodeId(node.id)}
                    onRename={(node) => startNodeRename(node.id)}
                    onDecreaseFont={(node) => handleFontSizeChange(node.id, Math.max(10, (node.metadata?.fontSize || 14) - 2))}
                    onIncreaseFont={(node) => handleFontSizeChange(node.id, Math.min(32, (node.metadata?.fontSize || 14) + 2))}
                    onToggleDialog={(node) => setDialogNodeId((current) => (current === node.id ? null : node.id))}
                    onGenerateImage={generateImageFromTextNode}
                    onUpload={(node) => handleUploadRequest(node.id)}
                    onDownload={downloadNodeImage}
                    onSaveAsset={(node) => void saveNodeAsset(node)}
                    onMaskEdit={(node) => setMaskEditNodeId(node.id)}
                    onCrop={(node) => setCropNodeId(node.id)}
                    onSplit={(node) => setSplitNodeId(node.id)}
                    onUpscale={(node) => setUpscaleNodeId(node.id)}
                    onSuperResolve={(node) => setSuperResolveNodeId(node.id)}
                    onAngle={(node) => setAngleNodeId(node.id)}
                    onViewImage={handleNodeViewImage}
                    onReversePrompt={createImageReversePromptNodes}
                    onRetry={(node) => void handleRetryNode(node)}
                    onToggleFreeResize={(node) => toggleNodeFreeResize(node.id)}
                    onDelete={(node) => deleteNodes(new Set([node.id]))}
                    onUngroup={(node) => ungroupSelection(new Set([node.id]))}
                    groupVideoCount={toolbarGroupVideoCount}
                    groupImageCount={toolbarGroupImageCount}
                    groupMemberCount={toolbarGroupMemberCount}
                    onBatchGenerateGroup={(node) => setBatchGenerateGroupId(node.id)}
                    onBatchRenameGroup={(node) => setBatchRenameGroupId(node.id)}
                />

                {hasMultipleSelectedNodes && !selectionBox ? (
                    <CanvasSelectionToolbar
                        nodes={selectedNodes}
                        viewport={viewport}
                        showToolbar={!isNodeDragging && !isNodeResizing}
                        canGroup={canGroupSelection}
                        canUngroup={canUngroupSelection}
                        videoDownloadCount={selectedDownloadableVideos.length}
                        onGroup={groupSelection}
                        onUngroup={ungroupSelection}
                        onBatchDownloadVideos={openBatchDownloadVideos}
                    />
                ) : null}

                {batchSubmitProgress ? (
                    <div
                        className="pointer-events-none absolute bottom-[84px] z-[60] flex justify-center"
                        style={{ left: 300, right: 16 }}
                    >
                        <div
                            className="pointer-events-auto flex items-center gap-3 rounded-full border px-4 py-2 text-xs shadow-lg backdrop-blur"
                            style={{
                                background: theme.toolbar.panel,
                                borderColor: theme.toolbar.border,
                                color: theme.node.text,
                            }}
                        >
                            <LoaderCircle className="size-3.5 shrink-0 animate-spin text-amber-500" />
                            <span className="max-w-[200px] truncate font-medium">
                                {batchSubmitProgress.kind === "image" ? "正在批量生图" : "正在逐个提交"}「{batchSubmitProgress.groupTitle}」
                            </span>
                            <span className="tabular-nums opacity-80">
                                {batchSubmitProgress.done} / {batchSubmitProgress.total}
                            </span>
                            {batchSubmitProgress.failed > 0 ? (
                                <span className="text-red-500">失败 {batchSubmitProgress.failed}</span>
                            ) : null}
                            <Button
                                size="small"
                                danger
                                type="text"
                                className="!h-6 !px-2 !text-xs"
                                icon={<Square className="size-3 fill-current" />}
                                onClick={() => {
                                    batchSubmitCancelRef.current = true;
                                }}
                            >
                                停止剩余
                            </Button>
                        </div>
                    </div>
                ) : null}

                <CanvasToolbar
                    selectedCount={selectedNodeIds.size}
                    canvasTool={canvasTool}
                    canUndo={historyState.canUndo}
                    canRedo={historyState.canRedo}
                    backgroundMode={backgroundMode}
                    showImageInfo={showImageInfo}
                    showAllConnections={showAllConnections}
                    onAddImage={() => createNode(CanvasNodeType.Image)}
                    onAddVideo={() => createNode(CanvasNodeType.Video)}
                    onAddAudio={() => createNode(CanvasNodeType.Audio)}
                    onAddText={() => createNode(CanvasNodeType.Text)}
                    onAddConfig={() => createNode(CanvasNodeType.Config)}
                    onAddGroup={() => createNode(CanvasNodeType.Group)}
                    onAddExtensionNode={(type) => createNode(type)}
                    onUndo={undoCanvas}
                    onRedo={redoCanvas}
                    onUpload={() => handleUploadRequest()}
                    onImportStoryboard={() => setStoryboardImportOpen(true)}
                    onDelete={() => deleteNodes(new Set(selectedNodeIds))}
                    onClear={() => setClearConfirmOpen(true)}
                    onCanvasToolChange={setCanvasTool}
                    onBackgroundModeChange={setBackgroundMode}
                    onShowImageInfoChange={setShowImageInfo}
                    onShowAllConnectionsChange={setShowAllConnections}
                />

                {isMiniMapOpen ? <Minimap nodes={nodes} viewport={viewport} viewportSize={size} onViewportChange={setViewport} /> : null}

                <CanvasZoomControls scale={viewport.k} onScaleChange={setZoomScale} onReset={resetViewport} isMiniMapOpen={isMiniMapOpen} onToggleMiniMap={() => setIsMiniMapOpen((value) => !value)} />

                {contextMenu ? (
                    <CanvasNodeContextMenu
                        menu={contextMenu}
                        canCaptureVideoFrame={contextMenuNode?.type === CanvasNodeType.Video && Boolean(contextMenuNode.metadata?.content)}
                        canGroup={contextMenu.type === "node" && canGroupSelection}
                        canUngroup={contextMenu.type === "node" && canUngroupSelection}
                        canBatchGenerateGroup={contextMenu.type === "node" && (contextMenuGroupVideoCount > 0 || contextMenuGroupImageCount > 0)}
                        batchGenerateGroupLabel={
                            contextMenuGroupImageCount > 0 && contextMenuGroupVideoCount > 0
                                ? t("canvas.nodeToolbar.batchGenerateGroupMediaTitle")
                                : contextMenuGroupImageCount > 0
                                  ? t("canvas.nodeToolbar.batchGenerateGroupImagesTitle")
                                  : t("canvas.nodeToolbar.batchGenerateGroupTitle")
                        }
                        canBatchRenameGroup={contextMenu.type === "node" && contextMenuGroupMemberCount > 0}
                        onClose={() => setContextMenu(null)}
                        onCaptureVideoFrame={(position) => {
                            if (contextMenu.type !== "node") return;
                            void captureVideoNodeFrame(contextMenu.nodeId, position);
                        }}
                        onRename={() => {
                            if (contextMenu.type !== "node") return;
                            startNodeRename(contextMenu.nodeId);
                        }}
                        onDuplicate={() => {
                            if (contextMenu.type !== "node") return;
                            duplicateNode(contextMenu.nodeId);
                            setContextMenu(null);
                        }}
                        onGroup={groupSelection}
                        onUngroup={ungroupSelection}
                        onBatchGenerateGroup={() => {
                            if (contextMenu.type !== "node") return;
                            setBatchGenerateGroupId(contextMenu.nodeId);
                            setContextMenu(null);
                        }}
                        onBatchRenameGroup={() => {
                            if (contextMenu.type !== "node") return;
                            setBatchRenameGroupId(contextMenu.nodeId);
                            setContextMenu(null);
                        }}
                        onDelete={() => {
                            if (contextMenu.type === "node") {
                                deleteNodes(new Set([contextMenu.nodeId]));
                            } else {
                                deleteConnection(contextMenu.connectionId);
                            }
                            setContextMenu(null);
                        }}
                    />
                ) : null}

                <input ref={imageInputRef} type="file" multiple accept="image/*,video/*,audio/mpeg,audio/wav,audio/x-wav,.mp3,.wav" className="hidden" onChange={handleImageInputChange} />

                <CanvasNodeInfoModal node={infoNode} open={Boolean(infoNode)} onClose={() => setInfoNodeId(null)} />
                <CanvasPluginManagerModal open={pluginManagerOpen} onClose={() => setPluginManagerOpen(false)} />
                <CanvasStoryboardImportModal
                    open={storyboardImportOpen}
                    nodes={nodes}
                    effectiveConfig={effectiveConfig}
                    onClose={() => setStoryboardImportOpen(false)}
                    onConfirm={handleImportStoryboard}
                />
                <CanvasGroupBatchGenerateModal
                    open={Boolean(batchGenerateGroup)}
                    group={batchGenerateGroup}
                    nodes={nodes}
                    connections={connections}
                    effectiveConfig={effectiveConfig}
                    onClose={() => setBatchGenerateGroupId(null)}
                    onConfirm={(payload) => void handleBatchGenerateGroup(payload)}
                />
                <CanvasGroupBatchRenameModal
                    open={Boolean(batchRenameGroup)}
                    group={batchRenameGroup}
                    nodes={nodes}
                    onClose={() => setBatchRenameGroupId(null)}
                    onConfirm={handleBatchRenameGroup}
                />

                {cropNode?.metadata?.content ? <CanvasNodeCropDialog dataUrl={cropNode.metadata.content} open={Boolean(cropNode)} onClose={() => setCropNodeId(null)} onConfirm={(crop) => void cropImageNode(cropNode!, crop)} /> : null}

                {maskEditNode?.metadata?.content ? (
                    <CanvasNodeMaskEditDialog dataUrl={maskEditNode.metadata.content} open={Boolean(maskEditNode)} onClose={() => setMaskEditNodeId(null)} onConfirm={(payload) => void maskEditImageNode(maskEditNode!, payload)} />
                ) : null}

                {splitNode?.metadata?.content ? <CanvasNodeSplitDialog dataUrl={splitNode.metadata.content} open={Boolean(splitNode)} onClose={() => setSplitNodeId(null)} onConfirm={(params) => void splitImageNode(splitNode!, params)} /> : null}

                {upscaleNode?.metadata?.content ? (
                    <CanvasNodeUpscaleDialog dataUrl={upscaleNode.metadata.content} open={Boolean(upscaleNode)} onClose={() => setUpscaleNodeId(null)} onConfirm={(params) => void upscaleImageNode(upscaleNode!, params)} />
                ) : null}

                <Modal title={t("canvas.projectPage.superResolve")} open={Boolean(superResolveNode?.metadata?.content)} centered footer={null} onCancel={() => setSuperResolveNodeId(null)}>
                    <div className="py-8 text-center text-base font-medium">{t("canvas.projectPage.notImplemented")}</div>
                </Modal>

                {angleNode?.metadata?.content ? <CanvasNodeAngleDialog dataUrl={angleNode.metadata.content} open={Boolean(angleNode)} onClose={() => setAngleNodeId(null)} onConfirm={(params) => void generateAngleNode(angleNode!, params)} /> : null}

                <Modal
                    title={t("canvas.projectPage.imageDetails")}
                    open={Boolean(previewContent)}
                    centered
                    onCancel={() => setPreviewNodeId(null)}
                    footer={null}
                    width="auto"
                    styles={{ body: { padding: 0, display: "flex", justifyContent: "center", alignItems: "center", maxHeight: "80vh" } }}
                >
                    {previewContent ? <img src={previewContent} alt={previewNode?.title || t("assets.kinds.image")} style={{ maxWidth: "100%", maxHeight: "80vh", objectFit: "contain" }} /> : null}
                </Modal>

                <Modal
                    title={t("canvas.projectPage.clearTitle")}
                    open={clearConfirmOpen}
                    centered
                    onCancel={() => setClearConfirmOpen(false)}
                    footer={
                        <>
                            <Button onClick={() => setClearConfirmOpen(false)}>{t("common.cancel")}</Button>
                            <Button danger type="primary" onClick={clearCanvas}>
                                {t("canvas.projectPage.clear")}
                            </Button>
                        </>
                    }
                >
                    <p className="text-sm opacity-60">{t("canvas.projectPage.clearDescription")}</p>
                </Modal>

                <AssetPickerModal open={assetPickerOpen} onInsert={handleAssetInsert} onClose={() => setAssetPickerOpen(false)} />
                <BatchDownloadModal
                    open={Boolean(batchDownloadItems)}
                    items={batchDownloadItems || []}
                    archiveName={currentProject?.title || titleDraft || "canvas-videos"}
                    onClose={() => setBatchDownloadItems(null)}
                />
            </section>
        </main>
    );
}
