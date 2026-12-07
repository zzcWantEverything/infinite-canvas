import React, { useCallback, useEffect, useLayoutEffect, useMemo, useRef, useState, useSyncExternalStore } from "react";
import type { ReactNode } from "react";
import { ChevronRight, Clock3, Copy, Download, Group, Image as ImageIcon, Music2, Pencil, Puzzle, RefreshCw, Star, Trash2, Video } from "lucide-react";

import { canvasThemes } from "@/lib/canvas-theme";
import { formatBytes } from "@/lib/image-utils";
import { humanizeUpstreamError } from "@/lib/upstream-error";
import { pickImageSource } from "@/lib/image-thumbnail";
import { cachedImageUrlFor, ensureCloudImageCached, getImagePreviewRevision, hasCloudImageFetchFailed, previewUrlFor, subscribeImagePreviews } from "@/services/image-storage";
import { ensureCanvasVideoPoster, getCachedVideoPreviewUrlSync, getStoredVideoPreviewUrl, videoPosterCacheKey } from "@/services/file-storage";
import { getNodeDefinition } from "@/lib/canvas/node-registry";
import { NODE_MIN_HEIGHT, NODE_MIN_WIDTH } from "@/lib/canvas/canvas-node-size";
import { buildNodeContext } from "@/lib/canvas/plugin-node-context";
import { useThemeStore } from "@/stores/use-theme-store";
import { CanvasResourceMentionTextarea } from "./canvas-resource-mention-textarea";
import { CanvasNodeType, type CanvasNodeData, type CanvasNodeImage, type CanvasNodeText, type Position } from "@/types/canvas";
import type { CanvasNodeContext, CanvasPluginHost } from "@/types/canvas-plugin";
import type { CanvasResourceReference } from "@/lib/canvas/canvas-resource-references";
import { useTranslation } from "react-i18next";

type ResizeDirection = "top" | "right" | "bottom" | "left" | "top-left" | "top-right" | "bottom-left" | "bottom-right";
type ResizeCorner = "top-left" | "top-right" | "bottom-left" | "bottom-right";
type ResizeEdge = "top" | "right" | "bottom" | "left";
const RESIZE_CURSOR: Record<ResizeDirection, string> = {
    top: "ns-resize",
    bottom: "ns-resize",
    left: "ew-resize",
    right: "ew-resize",
    "top-left": "nwse-resize",
    "bottom-right": "nwse-resize",
    "top-right": "nesw-resize",
    "bottom-left": "nesw-resize",
};
const selectionBlue = "#2f80ff";

type CanvasNodeProps = {
    data: CanvasNodeData;
    scale: number;
    isSelected: boolean;
    isRelated: boolean;
    isFocusRelated: boolean;
    isConnectionTarget: boolean;
    isConnecting: boolean;
    referenceSelectionState?: "target" | "disabled" | "available";
    showPanel: boolean;
    showImageInfo: boolean;
    mentionReferences?: CanvasResourceReference[];
    pluginHost?: CanvasPluginHost;
    registryVersion?: number;
    renderPanel?: (node: CanvasNodeData) => ReactNode;
    renderNodeContent?: (node: CanvasNodeData) => ReactNode;
    groupChildCount?: number;
    isGroupDropTarget?: boolean;
    batchExpanded?: boolean;
    isRenaming?: boolean;
    onRenameStart?: (nodeId: string) => void;
    onRenameEnd?: (nodeId: string) => void;
    onMouseDown: (event: React.MouseEvent, nodeId: string) => void;
    onSelectCapture?: (event: React.MouseEvent, nodeId: string) => void;
    onHoverStart: (nodeId: string) => void;
    onHoverEnd: (nodeId: string) => void;
    onConnectStart: (event: React.MouseEvent, nodeId: string, handleType: "source" | "target") => void;
    onResizeStart: (nodeId: string) => void;
    onResize: (nodeId: string, width: number, height: number, position?: Position) => void;
    onResizeEnd: (nodeId: string) => void;
    onContentChange: (nodeId: string, content: string) => void;
    onTitleChange: (nodeId: string, title: string) => void;
    onToggleBatch?: (nodeId: string) => void;
    onSetBatchPrimary?: (nodeId: string, itemId: string) => void;
    onDuplicateBatchImage?: (node: CanvasNodeData, imageId: string) => void;
    onDownloadBatchImage?: (node: CanvasNodeData, imageId: string) => void;
    onRetryBatchImage?: (node: CanvasNodeData, imageId: string) => void;
    onDeleteBatchImage?: (nodeId: string, imageId: string) => void;
    /** 可以返回 Promise：「查询进度」要拿它控制按钮的忙碌态。 */
    onRetry?: (node: CanvasNodeData) => void | Promise<void>;
    onViewImage?: (node: CanvasNodeData, imageId?: string) => void;
    onSelectReference?: (nodeId: string) => void;
    onContextMenu: (event: React.MouseEvent, nodeId: string) => void;
};

type NodeContentRendererProps = {
    node: CanvasNodeData;
    theme: (typeof canvasThemes)[keyof typeof canvasThemes];
    isEditingContent: boolean;
    textareaRef: React.RefObject<HTMLTextAreaElement | null>;
    isBatchRoot: boolean;
    batchCount: number;
    batchExpanded: boolean;
    scale: number;
    renderNodeContent?: (node: CanvasNodeData) => ReactNode;
    pluginContext?: CanvasNodeContext | null;
    onContentChange: (nodeId: string, content: string) => void;
    onStopEditing: () => void;
    mentionReferences: CanvasResourceReference[];
    onRetry?: (node: CanvasNodeData) => void | Promise<void>;
    onToggleBatch?: () => void;
    onSetBatchPrimary?: (itemId: string) => void;
    onDuplicateBatchImage?: (imageId: string) => void;
    onDownloadBatchImage?: (imageId: string) => void;
    onRetryBatchImage?: (imageId: string) => void;
    onDeleteBatchImage?: (imageId: string) => void;
    onViewBatchImage?: (imageId: string) => void;
    groupChildCount: number;
    isEditingTitle: boolean;
    titleDraft: string;
    titleInputRef: React.RefObject<HTMLInputElement | null>;
    isActiveOrHovered: boolean;
    canRename: boolean;
    onTitleDraftChange: (value: string) => void;
    onStartTitleEdit: () => void;
    onFinishTitleEdit: () => void;
    onCancelTitleEdit: () => void;
};

export const CanvasNode = React.memo(function CanvasNode({
    data,
    scale,
    isSelected,
    isRelated,
    isFocusRelated,
    isConnectionTarget,
    isConnecting,
    referenceSelectionState,
    showPanel,
    showImageInfo,
    mentionReferences = [],
    pluginHost,
    renderPanel,
    renderNodeContent,
    groupChildCount = 0,
    isGroupDropTarget = false,
    batchExpanded = false,
    isRenaming = false,
    onRenameStart,
    onRenameEnd,
    onMouseDown,
    onSelectCapture,
    onHoverStart,
    onHoverEnd,
    onConnectStart,
    onResizeStart,
    onResize,
    onResizeEnd,
    onContentChange,
    onTitleChange,
    onToggleBatch,
    onSetBatchPrimary,
    onDuplicateBatchImage,
    onDownloadBatchImage,
    onRetryBatchImage,
    onDeleteBatchImage,
    onRetry,
    onViewImage,
    onSelectReference,
    onContextMenu,
}: CanvasNodeProps) {
    const theme = canvasThemes[useThemeStore((state) => state.theme)];
    const { t } = useTranslation();
    const [hovered, setHovered] = useState(false);
    const definition = getNodeDefinition(data.type);
    const pluginContext = useMemo<CanvasNodeContext | null>(() => (pluginHost ? buildNodeContext(pluginHost, data, theme, scale, isSelected) : null), [pluginHost, data, theme, scale, isSelected]);
    const [isEditingContent, setIsEditingContent] = useState(false);
    const [isEditingTitle, setIsEditingTitle] = useState(false);
    const [titleDraft, setTitleDraft] = useState(data.title || "");
    const isEditingTitleRef = useRef(false);
    const prevIsRenamingRef = useRef(Boolean(isRenaming));
    const hasImageContent = data.type === CanvasNodeType.Image && Boolean(data.metadata?.content);
    const hasVideoContent = data.type === CanvasNodeType.Video && Boolean(data.metadata?.content);
    // 只有模型生成的视频才有失效风险：上传/拖进来的视频是用户自己的文件，提示「尽快下载」纯属噪音。
    const isGeneratedVideo = hasVideoContent && Boolean(data.metadata?.model);
    const hasAudioContent = data.type === CanvasNodeType.Audio && Boolean(data.metadata?.content);
    const isGroup = data.type === CanvasNodeType.Group;
    const batchCount = data.type === CanvasNodeType.Image ? data.metadata?.images?.length || 0 : data.type === CanvasNodeType.Text ? data.metadata?.texts?.length || 0 : 0;
    const isBatchRoot = batchCount > 1;
    // Nodes with the interaction/move toggle ignore content pointer events in move mode and allow interaction in interactive mode.
    // forceInteractive states such as editing stay interactive, as do empty nodes so their upload and generation actions remain usable.
    const supportsInteractionToggle = Boolean(definition?.interactionToggle);
    const forceInteractive = supportsInteractionToggle ? Boolean(definition?.forceInteractive?.(data)) : false;
    const contentInteractive = !supportsInteractionToggle || forceInteractive || !data.metadata?.content ? true : Boolean(data.metadata?.interactive);
    // Transparent nodes such as SVGs blend into the canvas while retaining outlines for selected or related states.
    const transparentBg = Boolean(definition?.transparentBackground);
    const isActive = isConnectionTarget || isSelected || isFocusRelated;
    const imageBorderColor = isActive ? selectionBlue : isRelated ? theme.node.muted : "transparent";
    const textareaRef = useRef<HTMLTextAreaElement>(null);
    const titleInputRef = useRef<HTMLInputElement>(null);
    const resizeRef = useRef({
        isResizing: false,
        direction: "bottom-right" as ResizeDirection,
        startX: 0,
        startY: 0,
        startLeft: 0,
        startTop: 0,
        startWidth: 0,
        startHeight: 0,
        minWidth: NODE_MIN_WIDTH,
        minHeight: NODE_MIN_HEIGHT,
        keepRatio: false,
        ratio: 1,
        prevBodyCursor: "",
    });

    useEffect(() => {
        setTitleDraft(data.title || "");
    }, [data.title]);

    const startTitleEditing = useCallback(() => {
        if (referenceSelectionState) return;
        setTitleDraft(data.title || "");
        isEditingTitleRef.current = true;
        setIsEditingTitle(true);
        onRenameStart?.(data.id);
    }, [data.id, data.title, onRenameStart, referenceSelectionState]);

    const cancelTitleEditing = useCallback(() => {
        isEditingTitleRef.current = false;
        setTitleDraft(data.title || "");
        setIsEditingTitle(false);
        onRenameEnd?.(data.id);
    }, [data.id, data.title, onRenameEnd]);

    useEffect(() => {
        const wasRenaming = prevIsRenamingRef.current;
        prevIsRenamingRef.current = Boolean(isRenaming);
        if (isRenaming && !wasRenaming && !referenceSelectionState) {
            setTitleDraft(data.title || "");
            isEditingTitleRef.current = true;
            setIsEditingTitle(true);
        } else if (!isRenaming && wasRenaming) {
            isEditingTitleRef.current = false;
            setIsEditingTitle(false);
        }
    }, [data.title, isRenaming, referenceSelectionState]);

    useEffect(() => {
        if (!isEditingTitle) return;
        const focusAndSelect = () => {
            titleInputRef.current?.focus();
            titleInputRef.current?.select();
        };
        focusAndSelect();
        const frame = window.requestAnimationFrame(() => {
            if (document.activeElement !== titleInputRef.current) focusAndSelect();
        });
        return () => window.cancelAnimationFrame(frame);
    }, [isEditingTitle]);

    const finishTitleEditing = useCallback(() => {
        if (!isEditingTitleRef.current) return;
        isEditingTitleRef.current = false;
        const fallback = isGroup ? t("canvas.node.group") : t("canvas.node.untitled");
        const title = titleDraft.trim() || data.title || fallback;
        setTitleDraft(title);
        setIsEditingTitle(false);
        onRenameEnd?.(data.id);
        if (title !== data.title) onTitleChange(data.id, title);
    }, [data.id, data.title, isGroup, onRenameEnd, onTitleChange, t, titleDraft]);

    useEffect(() => {
        if (!isEditingTitle) return;
        const handleOutsidePointerDown = (event: PointerEvent) => {
            const target = event.target;
            if (target instanceof Node && titleInputRef.current?.contains(target)) return;
            finishTitleEditing();
        };
        window.addEventListener("pointerdown", handleOutsidePointerDown, true);
        return () => window.removeEventListener("pointerdown", handleOutsidePointerDown, true);
    }, [finishTitleEditing, isEditingTitle]);

    useEffect(() => {
        const textarea = textareaRef.current;
        if (!textarea) return;

        const handleWheel = (event: WheelEvent) => event.stopPropagation();
        textarea.addEventListener("wheel", handleWheel, { passive: false });
        return () => textarea.removeEventListener("wheel", handleWheel);
    }, [data.type, isEditingContent]);

    useEffect(() => {
        if (!isEditingContent) return;
        const textarea = textareaRef.current;
        textarea?.focus();
        textarea?.setSelectionRange(textarea.value.length, textarea.value.length);
    }, [isEditingContent]);

    useEffect(() => {
        if (!isEditingContent) return;

        const handleOutsidePointerDown = (event: PointerEvent) => {
            const target = event.target;
            if (!(target instanceof Node)) return;
            if (isEditingContent && textareaRef.current?.contains(target)) return;

            setIsEditingContent(false);
        };

        window.addEventListener("pointerdown", handleOutsidePointerDown, true);
        return () => window.removeEventListener("pointerdown", handleOutsidePointerDown, true);
    }, [isEditingContent]);

    const handleResizeMove = useCallback(
        (event: MouseEvent) => {
            const current = resizeRef.current;
            if (!current.isResizing) return;

            const dx = (event.clientX - current.startX) / scale;
            const dy = (event.clientY - current.startY) / scale;
            const { direction, startLeft, startTop, startWidth, startHeight, minWidth, minHeight, keepRatio, ratio } = current;
            const startRight = startLeft + startWidth;
            const startBottom = startTop + startHeight;
            const hasLeft = direction === "left" || direction === "top-left" || direction === "bottom-left";
            const hasRight = direction === "right" || direction === "top-right" || direction === "bottom-right";
            const hasTop = direction === "top" || direction === "top-left" || direction === "top-right";
            const hasBottom = direction === "bottom" || direction === "bottom-left" || direction === "bottom-right";
            const isHorizontalEdge = direction === "left" || direction === "right";
            const isVerticalEdge = direction === "top" || direction === "bottom";

            let width = startWidth;
            let height = startHeight;
            let x = startLeft;
            let y = startTop;

            if (!keepRatio) {
                width = hasLeft ? Math.max(minWidth, startWidth - dx) : hasRight ? Math.max(minWidth, startWidth + dx) : startWidth;
                height = hasTop ? Math.max(minHeight, startHeight - dy) : hasBottom ? Math.max(minHeight, startHeight + dy) : startHeight;
                x = hasLeft ? startRight - width : startLeft;
                y = hasTop ? startBottom - height : startTop;
            } else if (isHorizontalEdge) {
                width = Math.max(minWidth, startWidth + (hasLeft ? -dx : dx));
                height = width / ratio;
                if (height < minHeight) {
                    height = minHeight;
                    width = height * ratio;
                }
                if (width < minWidth) {
                    width = minWidth;
                    height = width / ratio;
                }
                x = hasLeft ? startRight - width : startLeft;
                y = startTop + (startHeight - height) / 2;
            } else if (isVerticalEdge) {
                height = Math.max(minHeight, startHeight + (hasTop ? -dy : dy));
                width = height * ratio;
                if (width < minWidth) {
                    width = minWidth;
                    height = width / ratio;
                }
                if (height < minHeight) {
                    height = minHeight;
                    width = height * ratio;
                }
                x = startLeft + (startWidth - width) / 2;
                y = hasTop ? startBottom - height : startTop;
            } else {
                const rawWidth = Math.max(minWidth, startWidth + (hasLeft ? -dx : dx));
                const rawHeight = Math.max(minHeight, startHeight + (hasTop ? -dy : dy));
                width = rawWidth;
                height = rawHeight;
                if (Math.abs(dx) >= Math.abs(dy)) {
                    height = width / ratio;
                } else {
                    width = height * ratio;
                }
                if (height < minHeight) {
                    height = minHeight;
                    width = height * ratio;
                }
                if (width < minWidth) {
                    width = minWidth;
                    height = width / ratio;
                }
                x = hasLeft ? startRight - width : startLeft;
                y = hasTop ? startBottom - height : startTop;
            }

            onResize(data.id, width, height, { x, y });
        },
        [data.id, onResize, scale],
    );

    const handleResizeUp = useCallback(() => {
        if (!resizeRef.current.isResizing) return;
        resizeRef.current.isResizing = false;
        document.body.style.cursor = resizeRef.current.prevBodyCursor;
        window.removeEventListener("mousemove", handleResizeMove);
        window.removeEventListener("mouseup", handleResizeUp);
        window.removeEventListener("blur", handleResizeUp);
        onResizeEnd(data.id);
    }, [data.id, handleResizeMove, onResizeEnd]);

    const handleResizeMouseDown = (event: React.MouseEvent, direction: ResizeDirection) => {
        if (event.button !== 0) return;
        event.stopPropagation();
        event.preventDefault();
        onResizeStart(data.id);
        const isMediaType = data.type === CanvasNodeType.Image || data.type === CanvasNodeType.Video;
        const hasMediaContent = Boolean(data.metadata?.content);
        const keepRatio = isMediaType ? hasMediaContent && (data.type === CanvasNodeType.Video || !data.metadata?.freeResize) : Boolean(definition?.keepAspectRatio?.(data));
        const prevBodyCursor = document.body.style.cursor;
        document.body.style.cursor = RESIZE_CURSOR[direction];
        resizeRef.current = {
            isResizing: true,
            direction,
            startX: event.clientX,
            startY: event.clientY,
            startLeft: data.position.x,
            startTop: data.position.y,
            startWidth: data.width,
            startHeight: data.height,
            minWidth: Math.max(80, Math.min(NODE_MIN_WIDTH, data.width)),
            minHeight: Math.max(80, Math.min(NODE_MIN_HEIGHT, data.height)),
            keepRatio,
            ratio: Math.max(0.05, (data.metadata?.naturalWidth || data.width) / Math.max(1, data.metadata?.naturalHeight || data.height)),
            prevBodyCursor,
        };
        window.addEventListener("mousemove", handleResizeMove);
        window.addEventListener("mouseup", handleResizeUp);
        window.addEventListener("blur", handleResizeUp);
    };

    useEffect(() => {
        return () => {
            if (resizeRef.current.isResizing) {
                resizeRef.current.isResizing = false;
                document.body.style.cursor = resizeRef.current.prevBodyCursor;
            }
            window.removeEventListener("mousemove", handleResizeMove);
            window.removeEventListener("mouseup", handleResizeUp);
            window.removeEventListener("blur", handleResizeUp);
        };
    }, [handleResizeMove, handleResizeUp]);

    return (
        <div
            data-node-id={data.id}
            className={`node-element group/node absolute flex select-none flex-col transition-shadow duration-200 ${isGroup ? "z-[5]" : isSelected ? "z-50" : "z-10"} ${referenceSelectionState === "available" ? "cursor-pointer" : referenceSelectionState ? "cursor-not-allowed" : ""}`}
            style={{
                transform: `translate(${data.position.x}px, ${data.position.y}px)`,
                width: data.width,
                height: data.height,
                transition: "box-shadow 200ms ease",
                contain: "layout style",
            }}
            onMouseEnter={() => {
                setHovered(true);
                onHoverStart(data.id);
            }}
            onMouseLeave={() => {
                setHovered(false);
                onHoverEnd(data.id);
            }}
            onMouseDownCapture={(event) => {
                if (!referenceSelectionState) onSelectCapture?.(event, data.id);
            }}
            onContextMenu={(event) => {
                if (referenceSelectionState) event.preventDefault();
                else onContextMenu(event, data.id);
            }}
        >
            {!isGroup && !referenceSelectionState && (isSelected || hovered || isEditingTitle || Boolean((data.title || "").trim())) && (
                <div className="group/title absolute left-3 top-[-28px] z-[65] flex max-w-[calc(100%-24px)] items-center gap-1" onMouseDown={(event) => event.stopPropagation()} onPointerDown={(event) => event.stopPropagation()}>
                    <NodeTitleInlineControl
                        title={data.title}
                        fallbackTitle={t("canvas.node.untitled")}
                        renameHint={t("canvas.node.renameHint")}
                        renameLabel={t("canvas.nodeToolbar.rename")}
                        renameButtonTitle={t("canvas.nodeToolbar.renameTitle")}
                        isEditing={isEditingTitle}
                        isActiveOrHovered={isSelected || hovered}
                        canRename={!referenceSelectionState}
                        titleDraft={titleDraft}
                        titleInputRef={titleInputRef}
                        inputClassName="h-6 w-48 min-w-[100px] max-w-full rounded border px-1.5 text-left text-xs font-medium outline-none"
                        buttonClassName={`min-w-0 truncate border-b border-dashed border-transparent px-0 py-0.5 text-left text-xs font-medium transition hover:border-current hover:opacity-100 ${isSelected || hovered ? "opacity-100" : "opacity-75"}`}
                        theme={theme}
                        onDraftChange={setTitleDraft}
                        onStartEdit={startTitleEditing}
                        onFinishEdit={finishTitleEditing}
                        onCancelEdit={cancelTitleEditing}
                    />
                </div>
            )}

            <div
                className="relative h-full w-full overflow-visible rounded-3xl border-2"
                style={{
                    background: isGroup ? "transparent" : hasImageContent || hasVideoContent || transparentBg ? "transparent" : theme.node.fill,
                    borderColor: isGroup ? (isGroupDropTarget || isActive ? selectionBlue : theme.node.stroke) : hasImageContent ? imageBorderColor : isActive ? selectionBlue : isRelated ? theme.node.muted : transparentBg ? "transparent" : theme.node.stroke,
                    borderStyle: isGroup ? "dashed" : "solid",
                    boxShadow: isGroupDropTarget ? `0 0 0 2px ${selectionBlue}66, inset 0 0 0 999px ${selectionBlue}10` : isActive ? `0 0 0 1px ${selectionBlue}55` : isRelated ? `0 0 0 1px ${theme.node.muted}55, 0 18px 48px rgba(0,0,0,.14)` : undefined,
                }}
                onMouseDown={(event) => {
                    if (!referenceSelectionState) onMouseDown(event, data.id);
                    else if (event.button === 0 && referenceSelectionState === "available") {
                        event.stopPropagation();
                        onSelectReference?.(data.id);
                    }
                }}
                onDoubleClick={(event) => {
                    if (referenceSelectionState) {
                        event.stopPropagation();
                        return;
                    }
                    if (definition?.onDoubleClick && pluginContext) {
                        if (definition.onDoubleClick(pluginContext)) event.stopPropagation();
                        return;
                    }
                    if (data.type === CanvasNodeType.Image && hasImageContent) {
                        event.stopPropagation();
                        onViewImage?.(data);
                        return;
                    }
                    if (data.type !== CanvasNodeType.Text) return;
                    event.stopPropagation();
                    setIsEditingContent(true);
                }}
            >
                <div
                    className={`relative flex h-full w-full items-center justify-center rounded-[inherit] ${isBatchRoot ? "overflow-visible" : "overflow-hidden"}`}
                    style={
                        {
                            background: isGroup ? "transparent" : hasImageContent || hasVideoContent || transparentBg ? "transparent" : theme.node.fill,
                            pointerEvents: contentInteractive ? undefined : "none",
                        } as React.CSSProperties
                    }
                >
                    <NodeContent
                        node={data}
                        theme={theme}
                        isEditingContent={isEditingContent}
                        textareaRef={textareaRef}
                        isBatchRoot={isBatchRoot}
                        batchCount={batchCount}
                        batchExpanded={batchExpanded}
                        scale={scale}
                        renderNodeContent={renderNodeContent}
                        pluginContext={pluginContext}
                        mentionReferences={mentionReferences}
                        onContentChange={onContentChange}
                        onStopEditing={() => setIsEditingContent(false)}
                        onRetry={onRetry}
                        onToggleBatch={() => onToggleBatch?.(data.id)}
                        onSetBatchPrimary={(itemId) => onSetBatchPrimary?.(data.id, itemId)}
                        onDuplicateBatchImage={(imageId) => onDuplicateBatchImage?.(data, imageId)}
                        onDownloadBatchImage={(imageId) => onDownloadBatchImage?.(data, imageId)}
                        onRetryBatchImage={(imageId) => onRetryBatchImage?.(data, imageId)}
                        onDeleteBatchImage={(imageId) => onDeleteBatchImage?.(data.id, imageId)}
                        onViewBatchImage={(imageId) => onViewImage?.(data, imageId)}
                        groupChildCount={groupChildCount}
                        isEditingTitle={isEditingTitle}
                        titleDraft={titleDraft}
                        titleInputRef={titleInputRef}
                        isActiveOrHovered={isSelected || hovered}
                        canRename={!referenceSelectionState}
                        onTitleDraftChange={setTitleDraft}
                        onStartTitleEdit={startTitleEditing}
                        onFinishTitleEdit={finishTitleEditing}
                        onCancelTitleEdit={cancelTitleEditing}
                    />
                </div>

                {showImageInfo && hasImageContent ? <ImageInfoBar node={data} /> : null}

                {/* 生成的视频只存在浏览器本地（IndexedDB），上游链接过期、清缓存或换设备都会丢，
                    所以提醒尽早下载。挂在外框的下沿而不是内容里：内容容器是 overflow-hidden，
                    绝对定位会被裁掉；挂外框则跟着节点一起移动缩放。展开提示词面板时让位。 */}
                {isGeneratedVideo && !showPanel ? <VideoExpiryHint /> : null}

                {!isGroup && !hasImageContent && !hasVideoContent && !hasAudioContent ? <div className="pointer-events-none absolute inset-x-0 bottom-0 h-12" style={{ background: `linear-gradient(to top, ${theme.canvas.background}66, transparent)` }} /> : null}

                {referenceSelectionState && (referenceSelectionState !== "available" || hovered) ? (
                    <div className="pointer-events-none absolute inset-0 z-[60] grid place-items-center rounded-[inherit]" style={{ background: `color-mix(in srgb, ${theme.canvas.background} ${referenceSelectionState === "target" ? 78 : referenceSelectionState === "disabled" ? 60 : 34}%, transparent)`, boxShadow: referenceSelectionState === "available" ? `inset 0 0 0 2px ${selectionBlue}` : undefined }}>
                        {referenceSelectionState !== "disabled" ? (
                            <span className="flex items-center gap-1.5 rounded-full px-3 py-1.5 text-sm font-medium shadow-sm" style={{ background: theme.toolbar.panel, color: theme.node.text }}>
                                {referenceSelectionState === "target" ? <span className="size-1.5 shrink-0 animate-pulse rounded-full" style={{ background: selectionBlue }} /> : null}
                                {t(referenceSelectionState === "target" ? "canvas.references.selecting" : "canvas.references.choose")}
                            </span>
                        ) : null}
                    </div>
                ) : null}

                {!referenceSelectionState ? (
                    <>
                        <EdgeResizeHandle side="top" onMouseDown={handleResizeMouseDown} />
                        <EdgeResizeHandle side="right" onMouseDown={handleResizeMouseDown} />
                        <EdgeResizeHandle side="bottom" onMouseDown={handleResizeMouseDown} />
                        <EdgeResizeHandle side="left" onMouseDown={handleResizeMouseDown} />
                        <ResizeHandle corner="top-left" onMouseDown={handleResizeMouseDown} />
                        <ResizeHandle corner="top-right" onMouseDown={handleResizeMouseDown} />
                        <ResizeHandle corner="bottom-left" onMouseDown={handleResizeMouseDown} />
                        <ResizeHandle corner="bottom-right" onMouseDown={handleResizeMouseDown} />
                    </>
                ) : null}
            </div>

            {!referenceSelectionState && !isGroup ? <ConnectionHandleDot side="left" visible={hovered || isSelected || isConnecting} onMouseDown={(event) => onConnectStart(event, data.id, "target")} /> : null}
            {!referenceSelectionState && (definition?.hasSourceHandle ?? true) && data.type !== CanvasNodeType.Config ? <ConnectionHandleDot side="right" visible={hovered || isSelected || isConnecting} onMouseDown={(event) => onConnectStart(event, data.id, "source")} /> : null}

            {showPanel && !isGroup && renderPanel ? <div className="absolute left-1/2 top-full z-[70] w-[600px] -translate-x-1/2 pt-4">{renderPanel(data)}</div> : null}
        </div>
    );
});

function NodeContent(props: NodeContentRendererProps) {
    if (props.node.type === CanvasNodeType.Config && props.renderNodeContent) return props.renderNodeContent(props.node);
    if (props.isBatchRoot && props.node.type === CanvasNodeType.Image) return <ImageNodeContent {...props} />;
    if (props.node.type === CanvasNodeType.Text && props.node.metadata?.texts?.length && (props.node.metadata.status !== "error" || props.node.metadata.texts.some((text) => text.content))) return <TextContent {...props} />;
    if (props.node.metadata?.status === "loading") return <LoadingContent theme={props.theme} />;
    if (props.node.metadata?.status === "pending") return <PendingContent node={props.node} theme={props.theme} onQuery={props.onRetry} />;
    if (props.node.metadata?.status === "error") return <ErrorContent node={props.node} theme={props.theme} onRetry={props.onRetry} />;

    const Renderer = nodeContentRenderers[props.node.type as CanvasNodeType];
    if (Renderer) return <Renderer {...props} />;

    // Render plugin nodes with their registered renderer, or show the missing-plugin placeholder.
    const definition = getNodeDefinition(props.node.type);
    if (definition?.Content && props.pluginContext) {
        const PluginContent = definition.Content;
        return <PluginContent ctx={props.pluginContext} />;
    }
    return <MissingPluginContent theme={props.theme} type={props.node.type} />;
}

const nodeContentRenderers = {
    [CanvasNodeType.Text]: TextContent,
    [CanvasNodeType.Image]: ImageNodeContent,
    [CanvasNodeType.Config]: EmptyImageContent,
    [CanvasNodeType.Video]: VideoNodeContent,
    [CanvasNodeType.Audio]: AudioNodeContent,
    [CanvasNodeType.Group]: GroupNodeContent,
} satisfies Record<CanvasNodeType, (props: NodeContentRendererProps) => ReactNode>;

function NodeTitleInlineControl({
    title,
    fallbackTitle,
    renameHint,
    renameLabel,
    renameButtonTitle,
    isEditing,
    isActiveOrHovered,
    canRename,
    titleDraft,
    titleInputRef,
    inputClassName,
    buttonClassName,
    pointerAuto = false,
    theme,
    onDraftChange,
    onStartEdit,
    onFinishEdit,
    onCancelEdit,
}: {
    title?: string;
    fallbackTitle: string;
    renameHint: string;
    renameLabel: string;
    renameButtonTitle: string;
    isEditing: boolean;
    isActiveOrHovered: boolean;
    canRename: boolean;
    titleDraft: string;
    titleInputRef: React.RefObject<HTMLInputElement | null>;
    inputClassName: string;
    buttonClassName: string;
    pointerAuto?: boolean;
    theme: (typeof canvasThemes)[keyof typeof canvasThemes];
    onDraftChange: (value: string) => void;
    onStartEdit: () => void;
    onFinishEdit: () => void;
    onCancelEdit: () => void;
}) {
    const displayTitle = title || fallbackTitle;
    if (isEditing) {
        return (
            <input
                ref={titleInputRef}
                value={titleDraft}
                placeholder={fallbackTitle}
                maxLength={64}
                data-canvas-shortcuts-ignore
                className={`${pointerAuto ? "pointer-events-auto " : ""}${inputClassName}`}
                style={{ background: theme.toolbar.panel, borderColor: selectionBlue, color: theme.node.text }}
                onMouseDown={(event) => event.stopPropagation()}
                onPointerDown={(event) => event.stopPropagation()}
                onChange={(event) => onDraftChange(event.target.value)}
                onBlur={onFinishEdit}
                onKeyDown={(event) => {
                    event.stopPropagation();
                    if (event.key === "Enter" && !event.nativeEvent.isComposing) {
                        event.preventDefault();
                        onFinishEdit();
                    } else if (event.key === "Escape") {
                        event.preventDefault();
                        onCancelEdit();
                    }
                }}
            />
        );
    }
    return (
        <>
            <button
                type="button"
                className={`${pointerAuto ? "pointer-events-auto " : ""}${buttonClassName}`}
                style={{ color: theme.node.text }}
                title={title ? `${title}（${renameHint}）` : renameHint}
                onDoubleClick={(event) => {
                    if (!canRename) return;
                    event.stopPropagation();
                    onStartEdit();
                }}
            >
                {displayTitle}
            </button>
            {canRename ? (
                <button
                    type="button"
                    className={`${pointerAuto ? "pointer-events-auto " : ""}grid size-5 shrink-0 place-items-center rounded transition hover:bg-black/10 dark:hover:bg-white/10 ${isActiveOrHovered ? "opacity-65 hover:opacity-100" : "opacity-0 group-hover/title:opacity-75"}`}
                    style={{ color: theme.node.muted }}
                    title={renameButtonTitle}
                    aria-label={renameLabel}
                    onMouseDown={(event) => event.stopPropagation()}
                    onPointerDown={(event) => event.stopPropagation()}
                    onClick={(event) => {
                        event.stopPropagation();
                        onStartEdit();
                    }}
                >
                    <Pencil className="size-3" />
                </button>
            ) : null}
        </>
    );
}

function GroupNodeContent({
    node,
    theme,
    groupChildCount,
    isEditingTitle,
    titleDraft,
    titleInputRef,
    isActiveOrHovered,
    canRename,
    onTitleDraftChange,
    onStartTitleEdit,
    onFinishTitleEdit,
    onCancelTitleEdit,
}: NodeContentRendererProps) {
    const { t } = useTranslation();
    return (
        <div className="pointer-events-none flex h-full w-full px-3.5 pt-2">
            <div className="group/title flex h-7 max-w-full items-center gap-1.5 px-1 text-xs font-medium" style={{ color: theme.node.text }}>
                <Group className="size-3.5 shrink-0" style={{ color: theme.node.muted }} />
                <NodeTitleInlineControl
                    title={node.title}
                    fallbackTitle={t("canvas.node.group")}
                    renameHint={t("canvas.node.renameHint")}
                    renameLabel={t("canvas.nodeToolbar.rename")}
                    renameButtonTitle={t("canvas.nodeToolbar.renameTitle")}
                    isEditing={isEditingTitle}
                    isActiveOrHovered={isActiveOrHovered}
                    canRename={canRename}
                    titleDraft={titleDraft}
                    titleInputRef={titleInputRef}
                    inputClassName="h-6 w-44 min-w-[100px] max-w-[220px] rounded border px-1.5 text-left text-xs font-medium outline-none"
                    buttonClassName="min-w-0 truncate border-b border-dashed border-transparent py-0.5 text-left transition hover:border-current"
                    pointerAuto
                    theme={theme}
                    onDraftChange={onTitleDraftChange}
                    onStartEdit={onStartTitleEdit}
                    onFinishEdit={onFinishTitleEdit}
                    onCancelEdit={onCancelTitleEdit}
                />
                <span className="shrink-0 text-[11px] font-normal" style={{ color: theme.node.muted }}>
                    {t("canvas.node.nodeCount", { count: groupChildCount })}
                </span>
            </div>
        </div>
    );
}

function LoadingContent({ theme }: Pick<NodeContentRendererProps, "theme">) {
    const { t } = useTranslation();
    return (
        <div className="flex h-full w-full flex-col items-center justify-center gap-3" style={{ color: theme.node.activeStroke }}>
            <div className="size-10 animate-spin rounded-full border-2" style={{ borderColor: theme.node.stroke, borderTopColor: theme.node.activeStroke }} />
            <span className="text-[10px] tracking-[0.2em]">{t("canvas.node.generating")}</span>
        </div>
    );
}

function ErrorContent({ node, theme, onRetry }: Pick<NodeContentRendererProps, "node" | "theme" | "onRetry">) {
    const { t } = useTranslation();
    // 画布把 errorDetails 存进了项目数据：老节点上留着的上游原始报错（含渠道号、进货价）
    // 也要在这里兜一次，否则刷新后又会原样显示出来。
    const errorText = node.metadata?.errorDetails ? humanizeUpstreamError(node.metadata.errorDetails) : "";
    return (
        <div className="flex max-h-full max-w-[260px] flex-col items-center justify-center gap-2 overflow-y-auto px-4 py-3 text-center">
            <div className="text-xs leading-5 text-red-300">{errorText || t("canvas.node.failed")}</div>
            <button
                type="button"
                className="inline-flex h-8 shrink-0 items-center gap-1.5 rounded-full border px-3 text-xs font-medium transition hover:scale-[1.02]"
                style={{ background: theme.toolbar.panel, borderColor: theme.toolbar.border, color: theme.node.text }}
                onClick={(event) => {
                    event.stopPropagation();
                    onRetry?.(node);
                }}
                onMouseDown={(event) => event.stopPropagation()}
            >
                <RefreshCw className="size-3.5" />
                {t("canvas.node.retry")}
            </button>
        </div>
    );
}

/**
 * 任务还在上游跑，但前端已经不再干等（超过轮询预算）。
 * 和 ErrorContent 的区别：不报错、不提供「重试」（重试会新建一条任务），
 * 只保留任务 ID 并提供「查询进度」——查到时节点会自己变回生成中再变成功。
 *
 * 注意：后台每 15 秒本来就在自动查，所以按钮不能只转发给那条循环（循环里会被
 * 节流直接吃掉，点下去毫无反应）。这里必须真正发起一次查询，并且把忙碌态画出来。
 */
function PendingContent({ node, theme, onQuery }: Pick<NodeContentRendererProps, "node" | "theme" | "onRetry"> & { onQuery?: (node: CanvasNodeData) => void | Promise<void> }) {
    const { t } = useTranslation();
    const [querying, setQuerying] = useState(false);
    return (
        <div className="flex max-h-full max-w-[260px] flex-col items-center justify-center gap-1.5 overflow-y-auto px-4 py-2.5 text-center">
            <div className="flex size-8 shrink-0 items-center justify-center rounded-full border-2" style={{ borderColor: theme.node.stroke }}>
                <Clock3 className="size-4" style={{ color: theme.node.activeStroke }} />
            </div>
            <div className="text-xs leading-5" style={{ color: theme.node.muted }}>
                {node.metadata?.mediaPending ? node.metadata?.errorDetails || t("canvas.node.mediaCongested") : t("canvas.node.backgroundPending")}
            </div>
            {node.metadata?.videoTaskId ? <div className="text-[11px]" style={{ color: theme.node.muted }}>{t("canvas.nodeToolbar.videoTaskId")}: {node.metadata.videoTaskId}</div> : null}
            <button
                type="button"
                disabled={querying}
                className="inline-flex h-8 shrink-0 items-center gap-1.5 rounded-full border px-3 text-xs font-medium transition hover:scale-[1.02] disabled:cursor-default disabled:opacity-70 disabled:hover:scale-100"
                style={{ background: theme.toolbar.panel, borderColor: theme.toolbar.border, color: theme.node.text }}
                onClick={async (event) => {
                    event.stopPropagation();
                    if (querying) return;
                    setQuerying(true);
                    try {
                        await onQuery?.(node);
                    } finally {
                        setQuerying(false);
                    }
                }}
                onMouseDown={(event) => event.stopPropagation()}
            >
                <RefreshCw className={querying ? "size-3.5 animate-spin" : "size-3.5"} />
                {querying ? t("canvas.node.queryTaskBusy") : t("canvas.node.queryTask")}
            </button>
        </div>
    );
}

function MissingPluginContent({ theme, type }: Pick<NodeContentRendererProps, "theme"> & { type: string }) {
    const { t } = useTranslation();
    return (
        <div className="flex h-full w-full flex-col items-center justify-center gap-2 px-4 text-center" style={{ color: theme.node.placeholder }}>
            <Puzzle className="size-7 opacity-40" />
            <span className="text-sm">{t("canvas.node.missingPlugin")}</span>
            <span className="text-[11px] opacity-70">{t("canvas.node.missingPluginDescription", { type })}</span>
        </div>
    );
}

function TextContent({ node, theme, isEditingContent, textareaRef, mentionReferences, batchExpanded, onContentChange, onStopEditing, onToggleBatch, onSetBatchPrimary }: NodeContentRendererProps) {
    const { t } = useTranslation();
    const fontSize = node.metadata?.fontSize || 14;
    const textStyle = { fontSize: `${fontSize}px`, lineHeight: `${Math.round(fontSize * 1.65)}px`, color: theme.node.text, boxSizing: "border-box" } as React.CSSProperties;
    const texts = node.metadata?.texts || [];
    const batchCount = texts.length;
    const isBatchRoot = batchCount > 1;
    const primaryTextId = node.metadata?.primaryTextId || texts[0]?.id;
    const primaryText = texts.find((text) => text.id === primaryTextId);
    const content = primaryText?.content || node.metadata?.content || "";
    const paddingClass = isBatchRoot ? "px-4 pb-4 pt-14" : "p-4";

    return (
        <BatchFrame batchCount={batchCount} batchExpanded={batchExpanded}>
            {batchExpanded
                ? texts
                      .filter((text) => text.id !== primaryTextId)
                      .map((text, index) => <ExpandedTextCard key={text.id} node={node} text={text} index={index} onSetPrimary={() => onSetBatchPrimary?.(text.id)} />)
                : null}
            <div className="flex h-full w-full flex-col overflow-hidden rounded-3xl">
                {isEditingContent ? (
                    <CanvasResourceMentionTextarea
                        ref={textareaRef}
                        className={`thin-scrollbar block h-full w-full resize-none overflow-y-auto whitespace-pre-wrap break-words border-none bg-transparent m-0 font-mono outline-none select-text appearance-none ${paddingClass}`}
                        style={textStyle}
                        value={content}
                        references={mentionReferences}
                        highlightLabels={false}
                        onChange={(value) => onContentChange(node.id, value)}
                        onBlur={onStopEditing}
                        onKeyDown={(event) => {
                            if (event.key === "Escape") onStopEditing();
                        }}
                        onMouseDown={(event) => event.stopPropagation()}
                        onPointerDown={(event) => event.stopPropagation()}
                        onWheel={(event) => event.stopPropagation()}
                    />
                ) : content ? (
                    <div className={`thin-scrollbar block h-full w-full overflow-y-auto whitespace-pre-wrap break-words bg-transparent font-mono ${paddingClass}`} style={textStyle} onWheel={(event) => event.stopPropagation()}>
                        {content}
                    </div>
                ) : primaryText ? (
                    <TextSlotStatus text={primaryText} />
                ) : (
                    <div className="p-4 font-mono" style={{ color: theme.node.placeholder }}>
                        {t("canvas.node.editText")}
                    </div>
                )}
            </div>
            {isBatchRoot ? (
                <button
                    type="button"
                    className="absolute right-2.5 top-2.5 z-30 flex h-8 items-center justify-center gap-1.5 rounded-full border px-3 text-xs font-semibold shadow-[0_6px_18px_rgba(28,25,23,.12)] backdrop-blur-md transition hover:scale-[1.02]"
                    style={{ background: theme.toolbar.panel, borderColor: theme.toolbar.border, color: theme.toolbar.activeText }}
                    aria-label={batchExpanded ? t("canvas.node.textBatchExpanded") : t("canvas.node.textBatchCollapsed")}
                    onClick={(event) => {
                        event.stopPropagation();
                        onToggleBatch?.();
                    }}
                    onMouseDown={(event) => event.stopPropagation()}
                    onPointerDown={(event) => event.stopPropagation()}
                >
                    <span className="leading-none">{t("canvas.controls.texts", { count: batchCount })}</span>
                    <ChevronRight className={`size-3.5 opacity-80 transition-transform ${batchExpanded ? "rotate-90" : ""}`} />
                </button>
            ) : null}
        </BatchFrame>
    );
}

function ExpandedTextCard({ node, text, index, onSetPrimary }: { node: CanvasNodeData; text: CanvasNodeText; index: number; onSetPrimary: () => void }) {
    const theme = canvasThemes[useThemeStore((state) => state.theme)];
    const { t } = useTranslation();
    const count = node.metadata?.texts?.length || 0;
    const columns = Math.min(count, 4);
    const rows = Math.ceil(count / columns);
    const rootSlot = (rows - 1) * columns;
    const slot = index >= rootSlot ? index + 1 : index;
    const x = (slot % columns) * (node.width + 18);
    const y = (Math.floor(slot / columns) - rows + 1) * (node.height + 18);

    return (
        <div
            className="absolute z-20 overflow-hidden rounded-3xl border shadow-[0_18px_50px_rgba(28,25,23,.14)]"
            style={
                {
                    left: x,
                    top: y,
                    width: node.width,
                    height: node.height,
                    background: theme.node.panel,
                    borderColor: theme.node.stroke,
                    "--batch-from-x": `${-x}px`,
                    "--batch-from-y": `${-y}px`,
                    "--batch-from-rotate": `${4 + index * 2}deg`,
                    animation: `canvas-batch-child-in 320ms ${index * 35}ms cubic-bezier(.2,.85,.18,1) both`,
                } as React.CSSProperties
            }
            onMouseDown={(event) => event.stopPropagation()}
            onPointerDown={(event) => event.stopPropagation()}
        >
            {text.content ? (
                <>
                    <div className="thin-scrollbar h-full overflow-y-auto whitespace-pre-wrap break-words px-4 pb-4 pt-14 font-mono text-sm leading-6" style={{ color: theme.node.text }} onWheel={(event) => event.stopPropagation()}>
                        {text.content}
                    </div>
                    <button type="button" className="pointer-events-none absolute right-2.5 top-2.5 flex h-8 items-center gap-1.5 rounded-lg px-2.5 text-xs font-medium opacity-0 transition duration-150 hover:bg-black/5 group-hover/node:pointer-events-auto group-hover/node:opacity-100 dark:hover:bg-white/10" style={{ color: theme.node.text }} onClick={(event) => (event.stopPropagation(), onSetPrimary())}>
                        <Star className="size-3.5" style={{ color: selectionBlue }} />
                        {t("canvas.node.setPrimaryText")}
                    </button>
                </>
            ) : (
                <TextSlotStatus text={text} />
            )}
        </div>
    );
}

function TextSlotStatus({ text }: { text: CanvasNodeText }) {
    const theme = canvasThemes[useThemeStore((state) => state.theme)];
    const { t } = useTranslation();
    const failed = text.status === "error";
    const loading = text.status === "loading";
    return (
        <div className="flex h-full w-full flex-col items-center justify-center gap-3 px-6 text-center" style={{ background: theme.node.fill, color: failed ? theme.node.text : theme.node.activeStroke }}>
            {failed ? <span className="text-xs leading-5">{text.errorDetails || t("canvas.node.failed")}</span> : loading ? <div className="size-10 animate-spin rounded-full border-2" style={{ borderColor: theme.node.stroke, borderTopColor: theme.node.activeStroke }} /> : <span className="text-xs">{t("apiErrors.noContent")}</span>}
            {loading ? <span className="text-[10px] tracking-[0.2em]">{t("canvas.node.generating")}</span> : null}
        </div>
    );
}

function ImageNodeContent(props: NodeContentRendererProps) {
    if (!props.node.metadata?.content && !props.isBatchRoot) return <EmptyImageContent {...props} />;

    return (
        <ImageContent
            node={props.node}
            batchExpanded={props.batchExpanded}
            scale={props.scale}
            onToggleBatch={props.onToggleBatch}
            onSetBatchPrimary={props.onSetBatchPrimary}
            onDuplicateBatchImage={props.onDuplicateBatchImage}
            onDownloadBatchImage={props.onDownloadBatchImage}
            onRetryBatchImage={props.onRetryBatchImage}
            onDeleteBatchImage={props.onDeleteBatchImage}
            onViewBatchImage={props.onViewBatchImage}
        />
    );
}

function EmptyImageContent({ theme }: NodeContentRendererProps) {
    const { t } = useTranslation();
    return (
        <div className="flex h-full w-full flex-col items-center justify-center gap-2" style={{ color: theme.node.placeholder }}>
            <div className="flex size-11 items-center justify-center rounded-2xl" style={{ background: theme.toolbar.activeBg }}>
                <ImageIcon className="size-6 opacity-30" />
            </div>
            <span className="text-[10px] tracking-[0.18em] opacity-50">{t("canvas.node.emptyImage")}</span>
        </div>
    );
}

/**
 * 画布里的视频节点。
 *
 * 这里刻意不走 React 的声明式渲染：`<video>` 只要被挪动一次（换父节点、被删了重建），
 * 浏览器就会把播放暂停并把进度留在原地 —— 表现出来就是「鼠标一移开视频就不动了」，
 * 因为悬停、选中、画布重绘都会让节点整棵树重渲染。所以用 ref 手工托管这个元素：
 * 只在 src 变化时更新属性，其余时间 React 完全不碰它，播放状态就不会被打断。
 */
function VideoNodeContent({ node, theme }: NodeContentRendererProps) {
    const { t } = useTranslation();
    const content = node.metadata?.content;
    const storageKey = node.metadata?.storageKey;
    const cacheKey = videoPosterCacheKey(storageKey, content);
    const hostRef = useRef<HTMLDivElement>(null);
    const videoRef = useRef<HTMLVideoElement | null>(null);
    const posterKeyRef = useRef("");
    const [inView, setInView] = useState(() => typeof IntersectionObserver === "undefined");

    useEffect(() => {
        if (!content) {
            setInView(false);
            return;
        }
        const element = hostRef.current;
        if (!element || typeof IntersectionObserver === "undefined") {
            setInView(true);
            return;
        }
        const observer = new IntersectionObserver(
            (entries) => {
                const entry = entries[0];
                if (entry) setInView(entry.isIntersecting);
            },
            { threshold: 0.01 },
        );
        observer.observe(element);
        return () => observer.disconnect();
    }, [content]);

    useLayoutEffect(() => {
        if (!content) return;
        const host = hostRef.current;
        if (!host) return;
        let video = videoRef.current;
        if (!video) {
            video = document.createElement("video");
            video.controls = true;
            video.loop = true;
            video.playsInline = true;
            // 本地 blob 零流量直接预载元数据展示首帧；云端签名 URL 一律 preload="none"，
            // 避免打开含十几个视频的画布时并发向 COS 拉取全部视频头/片段。
            video.preload = content.startsWith("blob:") ? "metadata" : "none";
            video.className = "h-full w-full rounded-[18px] bg-black object-contain";
            video.dataset.canvasVideo = node.id;
            video.dataset.canvasNoZoom = "";
            videoRef.current = video;
        }
        // 只在元素确实不在这个容器里时才插入；重复 appendChild 本身就会让浏览器暂停播放。
        if (video.parentElement !== host) host.appendChild(video);
        const nextPreload = content.startsWith("blob:") ? "metadata" : "none";
        if (video.preload !== nextPreload) video.preload = nextPreload;
        if (video.getAttribute("src") !== content) video.src = content;

        const cachedPoster = getCachedVideoPreviewUrlSync(cacheKey);
        if (cachedPoster) {
            posterKeyRef.current = cacheKey;
            if (video.poster !== cachedPoster) video.poster = cachedPoster;
        } else if (posterKeyRef.current !== cacheKey) {
            posterKeyRef.current = cacheKey;
            video.removeAttribute("poster");
        }
    }, [cacheKey, content, node.id]);

    useEffect(() => {
        if (!content || !storageKey || getCachedVideoPreviewUrlSync(cacheKey)) return;
        let active = true;
        void getStoredVideoPreviewUrl(storageKey).then((posterUrl) => {
            if (!active || !posterUrl || !videoRef.current) return;
            posterKeyRef.current = cacheKey;
            if (videoRef.current.poster !== posterUrl) videoRef.current.poster = posterUrl;
        });
        return () => {
            active = false;
        };
    }, [cacheKey, content, storageKey]);

    useEffect(() => {
        if (!content || !cacheKey || !inView || getCachedVideoPreviewUrlSync(cacheKey)) return;
        const controller = new AbortController();
        void ensureCanvasVideoPoster({ storageKey, videoUrl: content, signal: controller.signal }).then((posterUrl) => {
            if (controller.signal.aborted || !posterUrl || !videoRef.current) return;
            posterKeyRef.current = cacheKey;
            if (videoRef.current.poster !== posterUrl) videoRef.current.poster = posterUrl;
        });
        return () => {
            controller.abort();
        };
    }, [cacheKey, content, inView, storageKey]);

    if (!content)
        return (
            <div className="flex h-full w-full flex-col items-center justify-center gap-2" style={{ color: theme.node.placeholder }}>
                <Video className="size-7 opacity-35" />
                <span className="text-sm">{t("canvas.node.emptyVideo")}</span>
            </div>
        );
    return (
        <div
            ref={hostRef}
            className="h-full w-full"
            // 鼠标移出节点就停：一个画布常挂十几个视频，播着不管会同时响好几条声音，
            // 也很难判断到底是哪个节点在放。用 pointer 系列是为了触摸/手写笔一起覆盖。
            onPointerLeave={() => videoRef.current?.pause()}
        />
    );
}

function AudioNodeContent({ node, theme }: NodeContentRendererProps) {
    const { t } = useTranslation();
    if (!node.metadata?.content)
        return (
            <div className="flex h-full w-full flex-col items-center justify-center gap-2" style={{ color: theme.node.placeholder }}>
                <Music2 className="size-7 opacity-35" />
                <span className="text-sm">{t("canvas.node.emptyAudio")}</span>
            </div>
        );
    return (
        <div className="flex h-full w-full flex-col justify-center gap-3 px-4" style={{ background: theme.node.fill, color: theme.node.text }}>
            <div className="flex min-w-0 items-center gap-2 text-sm opacity-70">
                <Music2 className="size-4 shrink-0" />
                <span className="truncate">{t("canvas.node.audio")}</span>
            </div>
            <audio src={node.metadata.content} controls preload={node.metadata.content.startsWith("blob:") ? "metadata" : "none"} className="w-full" data-canvas-no-zoom />
        </div>
    );
}

function useResolvedCanvasImageSource({
    storageKey,
    originalUrl,
    naturalWidth,
    naturalHeight,
    renderedWidth,
    renderedHeight,
    scale,
}: {
    storageKey?: string;
    originalUrl?: string;
    naturalWidth?: number;
    naturalHeight?: number;
    renderedWidth: number;
    renderedHeight: number;
    scale: number;
}) {
    useSyncExternalStore(subscribeImagePreviews, getImagePreviewRevision);
    const cachedOriginal = cachedImageUrlFor(storageKey);
    const previewUrl = previewUrlFor(storageKey);
    const needsCloudCache = Boolean(
        storageKey?.startsWith("media/") &&
            !cachedOriginal &&
            originalUrl &&
            /^https?:\/\//i.test(originalUrl) &&
            !hasCloudImageFetchFailed(storageKey),
    );

    useEffect(() => {
        if (!needsCloudCache || !storageKey || !originalUrl) return;
        void ensureCloudImageCached(storageKey, originalUrl);
    }, [needsCloudCache, originalUrl, storageKey]);

    if (!originalUrl) return { src: undefined, caching: false };
    // 首次遇到未缓存的云端图片（media/...）时，等待单次 fetch 落盘到 IndexedDB 再渲染，
    // 避免 <img> 与 fetch 各拉一次造成双倍流量；若 fetch 失败则立刻回退原始签名 URL。
    if (needsCloudCache) return { src: undefined, caching: true };

    const src = pickImageSource({
        previewUrl,
        originalUrl: cachedOriginal || originalUrl,
        naturalWidth,
        naturalHeight,
        renderedWidth,
        renderedHeight,
        scale,
    });
    return { src, caching: false };
}

function ImageContent({
    node,
    batchExpanded,
    scale,
    onToggleBatch,
    onSetBatchPrimary,
    onDuplicateBatchImage,
    onDownloadBatchImage,
    onRetryBatchImage,
    onDeleteBatchImage,
    onViewBatchImage,
}: {
    node: CanvasNodeData;
    batchExpanded: boolean;
    scale: number;
    onToggleBatch?: () => void;
    onSetBatchPrimary?: (imageId: string) => void;
    onDuplicateBatchImage?: (imageId: string) => void;
    onDownloadBatchImage?: (imageId: string) => void;
    onRetryBatchImage?: (imageId: string) => void;
    onDeleteBatchImage?: (imageId: string) => void;
    onViewBatchImage?: (imageId: string) => void;
}) {
    const theme = canvasThemes[useThemeStore((state) => state.theme)];
    const { t } = useTranslation();
    const images = node.metadata?.images || [];
    const batchCount = images.length;
    const isBatchRoot = batchCount > 1;
    const primaryImageId = node.metadata?.primaryImageId || images[0]?.id;
    const primaryImage = images.find((image) => image.id === primaryImageId);
    const primaryContent = primaryImage?.content || node.metadata?.content;
    const primaryStorageKey = primaryImage?.storageKey || node.metadata?.storageKey;
    const { src: primarySource, caching: primaryCaching } = useResolvedCanvasImageSource({
        storageKey: primaryStorageKey,
        originalUrl: primaryContent,
        naturalWidth: primaryImage?.naturalWidth || node.metadata?.naturalWidth,
        naturalHeight: primaryImage?.naturalHeight || node.metadata?.naturalHeight,
        renderedWidth: node.width,
        renderedHeight: node.height,
        scale,
    });

    return (
        <BatchFrame batchCount={batchCount} batchExpanded={batchExpanded}>
            {batchExpanded
                ? images
                      .filter((image) => image.id !== primaryImageId)
                      .map((image, index) => <ExpandedImageCard key={image.id} node={node} image={image} index={index} scale={scale} onView={() => onViewBatchImage?.(image.id)} onSetPrimary={() => onSetBatchPrimary?.(image.id)} onDuplicate={() => onDuplicateBatchImage?.(image.id)} onDownload={() => onDownloadBatchImage?.(image.id)} onRetry={() => onRetryBatchImage?.(image.id)} onDelete={() => onDeleteBatchImage?.(image.id)} />)
                : null}
            <div className="h-full w-full overflow-hidden rounded-3xl">
                {primarySource ? (
                    <img
                        src={primarySource}
                        alt={node.title}
                        decoding="async"
                        draggable={false}
                        onDragStart={(event) => event.preventDefault()}
                        className={`pointer-events-none block h-full w-full select-none ${node.metadata?.freeResize ? "object-fill" : "object-contain"}`}
                    />
                ) : primaryCaching ? (
                    <div className="h-full w-full animate-pulse" style={{ background: theme.node.fill }} />
                ) : (
                    <ImageSlotStatus image={primaryImage} />
                )}
            </div>
            {primaryImage?.status === "error" ? <BatchImageFailureActions placement="left" onRetry={() => onRetryBatchImage?.(primaryImage.id)} onDelete={() => onDeleteBatchImage?.(primaryImage.id)} /> : null}
            {primaryImage?.content ? (
                <button type="button" className="pointer-events-none absolute left-2.5 top-2.5 z-30 flex h-8 items-center gap-1 rounded-lg border px-2 text-[10px] font-medium opacity-0 shadow-[0_6px_18px_rgba(15,23,42,.16)] backdrop-blur-md transition hover:scale-[1.02] group-hover/node:pointer-events-auto group-hover/node:opacity-100" style={{ background: theme.toolbar.panel, borderColor: theme.toolbar.border, color: theme.toolbar.activeText }} title={t("common.download")} onClick={(event) => (event.stopPropagation(), onDownloadBatchImage?.(primaryImage.id))}>
                    <Download className="size-3" />
                    {t("common.download")}
                </button>
            ) : null}
            {isBatchRoot ? (
                <button
                    type="button"
                    className="absolute right-2.5 top-2.5 z-30 flex h-8 items-center justify-center gap-1.5 rounded-full border px-3 text-xs font-semibold shadow-[0_6px_18px_rgba(28,25,23,.16)] backdrop-blur-md transition hover:scale-[1.02]"
                    style={{ background: theme.toolbar.panel, borderColor: theme.toolbar.border, color: theme.toolbar.activeText }}
                    aria-label={batchExpanded ? t("canvas.node.batchExpanded") : t("canvas.node.batchCollapsed")}
                    onClick={(event) => {
                        event.stopPropagation();
                        onToggleBatch?.();
                    }}
                    onMouseDown={(event) => event.stopPropagation()}
                    onPointerDown={(event) => event.stopPropagation()}
                >
                    <span className="leading-none">{t("canvas.controls.images", { count: batchCount })}</span>
                    <ChevronRight className={`size-3.5 opacity-80 transition-transform ${batchExpanded ? "rotate-90" : ""}`} />
                </button>
            ) : null}
        </BatchFrame>
    );
}

function ExpandedImageCard({ node, image, index, scale, onView, onSetPrimary, onDuplicate, onDownload, onRetry, onDelete }: { node: CanvasNodeData; image: CanvasNodeImage; index: number; scale: number; onView: () => void; onSetPrimary: () => void; onDuplicate: () => void; onDownload: () => void; onRetry: () => void; onDelete: () => void }) {
    const theme = canvasThemes[useThemeStore((state) => state.theme)];
    const { t } = useTranslation();
    const count = node.metadata?.images?.length || 0;
    const columns = Math.min(count, 4);
    const rows = Math.ceil(count / columns);
    const rootSlot = (rows - 1) * columns;
    const slot = index >= rootSlot ? index + 1 : index;
    const column = slot % columns;
    const row = Math.floor(slot / columns);
    const x = column * (node.width + 18);
    const y = (row - rows + 1) * (node.height + 18);
    const { src: source, caching } = useResolvedCanvasImageSource({
        storageKey: image.storageKey,
        originalUrl: image.content,
        naturalWidth: image.naturalWidth,
        naturalHeight: image.naturalHeight,
        renderedWidth: node.width,
        renderedHeight: node.height,
        scale,
    });

    return (
        <div
            className={`absolute z-20 overflow-hidden rounded-3xl ${image.content ? "" : "border shadow-[0_18px_50px_rgba(28,25,23,.18)]"}`}
            style={
                {
                    left: x,
                    top: y,
                    width: node.width,
                    height: node.height,
                    background: "transparent",
                    borderColor: theme.node.stroke,
                    "--batch-from-x": `${-x}px`,
                    "--batch-from-y": `${-y}px`,
                    "--batch-from-rotate": `${4 + index * 2}deg`,
                    animation: `canvas-batch-child-in 320ms ${index * 35}ms cubic-bezier(.2,.85,.18,1) both`,
                } as React.CSSProperties
            }
            onMouseDown={(event) => event.stopPropagation()}
            onPointerDown={(event) => event.stopPropagation()}
            onDoubleClick={(event) => {
                if (!image.content || (event.target instanceof Element && event.target.closest("button"))) return;
                event.stopPropagation();
                onView();
            }}
        >
            {source ? <img src={source} alt={node.title} decoding="async" draggable={false} className="pointer-events-none h-full w-full select-none object-contain" /> : caching ? <div className="h-full w-full animate-pulse" style={{ background: theme.node.fill }} /> : <ImageSlotStatus image={image} />}
            {image.content ? (
                <div className="pointer-events-none absolute inset-x-2 top-2 flex items-center gap-1 opacity-0 transition-opacity duration-150 group-hover/node:pointer-events-auto group-hover/node:opacity-100">
                    <button type="button" className="flex h-8 min-w-0 flex-1 items-center justify-center gap-1 rounded-lg border px-1.5 text-[10px] font-medium shadow-[0_6px_18px_rgba(15,23,42,.16)] backdrop-blur-md transition hover:scale-[1.02]" style={{ background: theme.toolbar.panel, borderColor: theme.toolbar.border, color: theme.toolbar.activeText }} title={t("common.download")} onClick={(event) => (event.stopPropagation(), onDownload())}>
                        <Download className="size-3 shrink-0" />
                        <span className="truncate">{t("common.download")}</span>
                    </button>
                    <button type="button" className="flex h-8 min-w-0 flex-1 items-center justify-center gap-1 rounded-lg border px-1.5 text-[10px] font-medium shadow-[0_6px_18px_rgba(15,23,42,.16)] backdrop-blur-md transition hover:scale-[1.02]" style={{ background: theme.toolbar.panel, borderColor: theme.toolbar.border, color: theme.toolbar.activeText }} title={t("canvas.node.createCopy")} onClick={(event) => (event.stopPropagation(), onDuplicate())}>
                        <Copy className="size-3 shrink-0" />
                        <span className="truncate">{t("canvas.node.createCopy")}</span>
                    </button>
                    <button type="button" className="flex h-8 min-w-0 flex-1 items-center justify-center gap-1 rounded-lg border px-1.5 text-[10px] font-medium shadow-[0_6px_18px_rgba(15,23,42,.16)] backdrop-blur-md transition hover:scale-[1.02]" style={{ background: theme.toolbar.panel, borderColor: theme.toolbar.border, color: theme.toolbar.activeText }} title={t("canvas.node.setPrimary")} onClick={(event) => (event.stopPropagation(), onSetPrimary())}>
                        <Star className="size-3 shrink-0" style={{ color: selectionBlue }} />
                        <span className="truncate">{t("canvas.node.setPrimary")}</span>
                    </button>
                </div>
            ) : null}
            {image.status === "error" ? <BatchImageFailureActions placement="right" onRetry={onRetry} onDelete={onDelete} /> : null}
        </div>
    );
}

function BatchImageFailureActions({ placement, onRetry, onDelete }: { placement: "left" | "right"; onRetry: () => void; onDelete: () => void }) {
    const theme = canvasThemes[useThemeStore((state) => state.theme)];
    const { t } = useTranslation();
    return (
        <div className={`absolute top-3 z-30 flex items-center gap-1.5 ${placement === "left" ? "left-3" : "right-3"}`}>
            <button type="button" className="flex h-8 items-center gap-1.5 rounded-lg border px-2.5 text-xs font-medium shadow-sm transition hover:scale-[1.02]" style={{ background: theme.toolbar.panel, borderColor: theme.toolbar.border, color: theme.node.text }} onClick={(event) => (event.stopPropagation(), onRetry())}>
                <RefreshCw className="size-3.5" />
                {t("canvas.node.retry")}
            </button>
            <button type="button" className="grid size-8 place-items-center rounded-lg border shadow-sm transition hover:scale-[1.02]" style={{ background: theme.toolbar.panel, borderColor: theme.toolbar.border, color: theme.node.text }} onClick={(event) => (event.stopPropagation(), onDelete())} aria-label={t("common.delete")} title={t("common.delete")}>
                <Trash2 className="size-3.5" />
            </button>
        </div>
    );
}

function ImageSlotStatus({ image }: { image?: CanvasNodeImage }) {
    const theme = canvasThemes[useThemeStore((state) => state.theme)];
    const { t } = useTranslation();
    const failed = image?.status === "error";
    return (
        <div className="flex h-full w-full flex-col items-center justify-center gap-2 px-4 py-3 text-center" style={{ background: theme.node.fill, color: failed ? theme.node.text : theme.node.activeStroke }}>
            {failed ? <span className="text-xs leading-5">{image.errorDetails || t("canvas.node.failed")}</span> : <div className="size-10 animate-spin rounded-full border-2" style={{ borderColor: theme.node.stroke, borderTopColor: theme.node.activeStroke }} />}
            {!failed ? <span className="text-[10px] tracking-[0.2em]">{t("canvas.node.generating")}</span> : null}
        </div>
    );
}

/**
 * 视频节点的有效期提示。样式对齐图片节点的尺寸条（半透明黑底、11px），
 * 挂在节点下沿正中，不接收指针事件，免得挡住框选和拖动。
 */
function VideoExpiryHint() {
    const { t } = useTranslation();
    return (
        <div className="pointer-events-none absolute inset-x-0 top-full z-30 flex justify-center pt-2">
            <span className="whitespace-nowrap rounded-full bg-black/55 px-2.5 py-1 text-[11px] font-medium leading-none text-white backdrop-blur-sm">{t("canvas.node.videoExpiryHint")}</span>
        </div>
    );
}

function ImageInfoBar({ node }: { node: CanvasNodeData }) {
    const width = Math.round(node.metadata?.naturalWidth || node.width);
    const height = Math.round(node.metadata?.naturalHeight || node.height);
    const size = formatBytes(node.metadata?.bytes || 0);
    return (
        <div className="pointer-events-none absolute bottom-3 right-3 z-40 max-w-[calc(100%-24px)]">
            <span className="max-w-full truncate rounded-md bg-black/55 px-2 py-1 text-[11px] font-medium leading-none text-white backdrop-blur-sm">
                {width} x {height}
                {size ? ` · ${size}` : ""}
            </span>
        </div>
    );
}

function BatchFrame({ batchCount, batchExpanded, children }: { batchCount: number; batchExpanded: boolean; children: ReactNode }) {
    const theme = canvasThemes[useThemeStore((state) => state.theme)];
    const isBatchRoot = batchCount > 1;
    return (
        <div className="group/batch relative h-full w-full overflow-visible">
            {isBatchRoot ? (
                <div className="pointer-events-none absolute inset-0 overflow-visible">
                    {Array.from({ length: Math.min(batchCount - 1, 3) }).map((_, index) => (
                        <div
                            key={index}
                            className="absolute rounded-[inherit] border shadow-[0_10px_24px_rgba(68,64,60,.12)] transition-all duration-300 group-hover/batch:translate-x-1"
                            style={{
                                inset: 0,
                                background: `linear-gradient(135deg, ${theme.node.panel}, ${theme.node.fill})`,
                                borderColor: theme.node.stroke,
                                opacity: batchExpanded ? 0 : 1,
                                transform: `translate(${10 + index * 6}px, ${4 + index * 3}px) rotate(${1.5 + index}deg)`,
                                zIndex: -index - 1,
                            }}
                        />
                    ))}
                </div>
            ) : null}
            {children}
        </div>
    );
}
function EdgeResizeHandle({ side, onMouseDown }: { side: ResizeEdge; onMouseDown: (event: React.MouseEvent, side: ResizeEdge) => void }) {
    const containerClass = {
        top: "-top-[8px] left-3 right-3 h-[12px] cursor-ns-resize",
        bottom: "-bottom-[8px] left-3 right-3 h-[12px] cursor-ns-resize",
        left: "-left-[8px] top-3 bottom-3 w-[12px] cursor-ew-resize",
        right: "-right-[8px] top-3 bottom-3 w-[12px] cursor-ew-resize",
    }[side];
    const barClass = {
        top: "inset-x-1 top-[6px] h-[2px]",
        bottom: "inset-x-1 bottom-[6px] h-[2px]",
        left: "inset-y-1 left-[6px] w-[2px]",
        right: "inset-y-1 right-[6px] w-[2px]",
    }[side];

    return (
        <div className={`group/resize absolute z-40 ${containerClass}`} onMouseDown={(event) => onMouseDown(event, side)}>
            <div className={`pointer-events-none absolute rounded-full opacity-0 transition-opacity duration-150 group-hover/resize:opacity-80 ${barClass}`} style={{ background: selectionBlue }} />
        </div>
    );
}

function ResizeHandle({ corner, onMouseDown }: { corner: ResizeCorner; onMouseDown: (event: React.MouseEvent, corner: ResizeCorner) => void }) {
    const positionClass = {
        "top-left": "-left-[12px] -top-[12px] cursor-nwse-resize",
        "top-right": "-right-[12px] -top-[12px] cursor-nesw-resize",
        "bottom-left": "-bottom-[12px] -left-[12px] cursor-nesw-resize",
        "bottom-right": "-bottom-[12px] -right-[12px] cursor-nwse-resize",
    }[corner];

    return <div className={`absolute z-50 size-6 ${positionClass}`} onMouseDown={(event) => onMouseDown(event, corner)} />;
}

function ConnectionHandleDot({ side, visible, onMouseDown }: { side: "left" | "right"; visible: boolean; onMouseDown: (event: React.MouseEvent) => void }) {
    const theme = canvasThemes[useThemeStore((state) => state.theme)];

    return (
        <div
            className={`absolute top-1/2 z-[55] flex size-8 -translate-y-1/2 cursor-crosshair items-center justify-center transition-opacity duration-150 ${
                side === "left" ? "-left-4" : "-right-4"
            } ${visible ? "pointer-events-auto opacity-100" : "pointer-events-none opacity-0"}`}
            onMouseDown={onMouseDown}
        >
            <div className="size-3 rounded-full border-2 transition-all hover:scale-125" style={{ background: theme.node.panel, borderColor: theme.node.muted }} />
        </div>
    );
}
