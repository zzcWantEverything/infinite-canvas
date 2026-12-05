import { useEffect, useRef, useState, useSyncExternalStore } from "react";
import { ArrowUp, LoaderCircle, Maximize2, RefreshCw, Settings2, Square } from "lucide-react";
import { App, Button, Modal, Tooltip } from "antd";
import { useTranslation } from "react-i18next";

import { ModelPicker } from "@/components/model-picker";
import { ContentSafetyHint } from "@/components/content-safety-notice";
import { VideoSettingsPanel, videoModeLabel, videoResolutionLabel, videoSecondsLabel, videoSizeLabel } from "@/components/video-settings-panel";
import { defaultVideoRatioForModel, defaultVideoSecondsForModel, videoModelCapability, videoModelDefaultResolution } from "@/config/video-models";
import { computeVideoSize } from "@/lib/media-size";
import { modelCatalogVersion, subscribeModelCatalog } from "@/services/api/model-catalog";
import { defaultConfig, modelOptionName, resolveModelForCapability, useConfigStore, useEffectiveConfig, type AiConfig } from "@/stores/use-config-store";
import { canvasThemes } from "@/lib/canvas-theme";
import { useThemeStore } from "@/stores/use-theme-store";
import { CanvasAutoMentionBar } from "./canvas-auto-mention-bar";
import { CanvasImageSettingsPopover } from "./canvas-image-settings-popover";
import { CanvasAudioSettingsPopover, type CanvasAudioSettingKey } from "./canvas-audio-settings-popover";
import { CanvasPromptChipInput } from "./canvas-prompt-chip-input";
import { CanvasTextSettingsPopover } from "./canvas-text-settings-popover";
import { CanvasNodeType, type CanvasGenerationMode, type CanvasNodeData } from "@/types/canvas";
import { applyAutoMentionReplacements, type AutoMentionAnalysis } from "@/lib/canvas/canvas-prompt-auto-mention";
import type { CanvasResourceReference } from "@/lib/canvas/canvas-resource-references";
import { CanvasNodeReferenceBar } from "./canvas-node-reference-bar";

export type CanvasNodeGenerationMode = CanvasGenerationMode;

type CanvasNodePromptPanelProps = {
    node: CanvasNodeData;
    isRunning: boolean;
    onPromptChange: (nodeId: string, prompt: string) => void;
    onConfigChange: (nodeId: string, patch: Partial<CanvasNodeData["metadata"]>) => void;
    onGenerate: (nodeId: string, mode: CanvasNodeGenerationMode, prompt: string) => void;
    onStop: (nodeId: string) => void;
    /** 后台还有视频任务在跑时点「查询进度」：查一次并把结果写回节点。 */
    onQueryTask?: (nodeId: string) => void;
    mentionReferences?: CanvasResourceReference[];
    nodes: CanvasNodeData[];
    connectedNodes?: CanvasNodeData[];
    onDisconnectReference?: (fromNodeId: string, toNodeId: string) => void;
    onConnectReferences?: (toNodeId: string, fromNodeIds: string[]) => CanvasResourceReference[];
    onStartReferenceSelection?: (nodeId: string) => void;
    onImageSettingsOpenChange?: (open: boolean) => void;
    modeOverride?: CanvasNodeGenerationMode; // Plugin nodes set their generation type through useBuiltinPanel.mode.
};

export function CanvasNodePromptPanel({ node, nodes, isRunning, onPromptChange, onConfigChange, onGenerate, onStop, onQueryTask, mentionReferences = [], connectedNodes = [], onDisconnectReference, onConnectReferences, onStartReferenceSelection, onImageSettingsOpenChange, modeOverride }: CanvasNodePromptPanelProps) {
    const { t } = useTranslation();
    const { message } = App.useApp();
    const globalConfig = useEffectiveConfig();
    const openConfigDialog = useConfigStore((state) => state.openConfigDialog);
    const theme = canvasThemes[useThemeStore((state) => state.theme)];
    const catalogVersion = useSyncExternalStore(subscribeModelCatalog, modelCatalogVersion, modelCatalogVersion);
    void catalogVersion;
    const mode = modeOverride ?? defaultMode(node.type);
    const config = buildNodeConfig(globalConfig, node, mode);
    const videoCapability = mode === "video" ? videoModelCapability(modelOptionName(config.videoModel || config.model)) : null;
    // 视频任务还在后台跑（本地已经不在 await）时，按钮必须变成「查询进度」：
    // 否则用户以为没反应，点一下就重新提交，上游多一个任务、多扣一次费。
    const backgroundTask = !isRunning && mode === "video" && Boolean(node.metadata?.videoTaskId) && !node.metadata?.content;
    const hasTextContent = node.type === CanvasNodeType.Text && Boolean(node.metadata?.content?.trim());
    const hasImageContent = node.type === CanvasNodeType.Image && Boolean(node.metadata?.content);
    const isEditingExistingContent = hasTextContent || hasImageContent;
    const externalPrompt = node.metadata?.composerContent ?? node.metadata?.prompt ?? "";
    const [prompt, setPrompt] = useState(externalPrompt);
    const [expanded, setExpanded] = useState(false);
    const [videoSettingsOpen, setVideoSettingsOpen] = useState(true);
    const lastNodeIdRef = useRef(node.id);
    const lastExternalPromptRef = useRef(externalPrompt);

    // Sync on node switch or when external actions (disconnecting/deleting a reference, undo/redo) remap the prompt;
    // keep the user's editable prompt intact while generation writes expanded prompts under loading status.
    useEffect(() => {
        const switchedNode = lastNodeIdRef.current !== node.id;
        const externalChanged = lastExternalPromptRef.current !== externalPrompt;
        lastNodeIdRef.current = node.id;
        lastExternalPromptRef.current = externalPrompt;
        if (switchedNode) {
            setPrompt(externalPrompt);
            setVideoSettingsOpen(true);
            return;
        }
        if (externalChanged && !isRunning && node.metadata?.status !== "loading") {
            setPrompt(externalPrompt);
        }
    }, [externalPrompt, isRunning, node.id, node.metadata?.status]);

    const updatePrompt = (value: string) => {
        setPrompt(value);
        if (isEditingExistingContent) onConfigChange(node.id, { composerContent: value });
        else onPromptChange(node.id, value);
    };

    const handleConfirmAutoMentions = (
        analysis: AutoMentionAnalysis,
        selectedNodeIdByKey: Record<string, string>,
    ) => {
        const orderedNodeIds: string[] = [];
        for (const group of analysis.groups) {
            const targetId =
                selectedNodeIdByKey[group.mentionKey] ||
                (group.candidates.length === 1 ? group.candidates[0].nodeId : "");
            if (targetId && !orderedNodeIds.includes(targetId)) {
                orderedNodeIds.push(targetId);
            }
        }
        if (!orderedNodeIds.length) return;
        const nextRefs = onConnectReferences ? onConnectReferences(node.id, orderedNodeIds) : mentionReferences;
        const replacementByNodeId = new Map(nextRefs.map((ref) => [ref.nodeId, ref.label]));
        const nextPrompt = applyAutoMentionReplacements(
            prompt,
            analysis.spans,
            selectedNodeIdByKey,
            replacementByNodeId,
        );
        updatePrompt(nextPrompt);
        message.success(`已自动引用并连线 ${orderedNodeIds.length} 个画布素材`);
    };

    const submit = () => {
        const text = prompt.trim();
        if (!text || isRunning) return;
        onGenerate(node.id, mode, text);
    };

    const openExpandedEditor = () => {
        setExpanded(true);
    };

    return (
        <div
            data-canvas-no-zoom
            className="flex flex-col gap-2.5"
            onMouseDown={(event) => event.stopPropagation()}
            onPointerDown={(event) => event.stopPropagation()}
            onWheel={(event) => event.stopPropagation()}
        >
            <div
                className="rounded-2xl border p-3 shadow-2xl backdrop-blur"
                style={{ background: theme.toolbar.panel, borderColor: theme.toolbar.border, color: theme.node.text }}
            >
                <CanvasNodeReferenceBar nodeId={node.id} nodes={nodes} connectedNodes={connectedNodes} onDisconnect={onDisconnectReference} onStartSelection={onStartReferenceSelection} />
                <CanvasPromptChipInput
                    value={prompt}
                    references={mentionReferences}
                    onChange={updatePrompt}
                    onSubmit={submit}
                    className="thin-scrollbar h-40 w-full cursor-text resize-none rounded-xl px-3 py-2 text-sm leading-5 outline-none"
                    style={{ background: "transparent", color: theme.node.text }}
                    placeholder={t(`canvas.promptPanel.${mode === "image" && hasImageContent ? "editImage" : mode === "text" && hasTextContent ? "editText" : mode}`)}
                />
                <CanvasAutoMentionBar
                    prompt={prompt}
                    currentNodeId={node.id}
                    nodes={nodes}
                    connectedNodes={connectedNodes}
                    onConfirm={handleConfirmAutoMentions}
                    compact
                />
                <ContentSafetyHint compact className="mt-1.5" style={{ color: theme.node.muted }} />

                <div className="mt-2 flex min-w-0 items-center justify-between gap-2">
                    <div className="flex min-w-0 items-center gap-2">
                        <Tooltip title={t("canvas.promptPanel.expandEditor")}>
                            <Button type="text" className="!h-8 !w-8 !min-w-8 shrink-0 !rounded-full !bg-transparent !p-0" style={{ color: theme.node.text }} icon={<Maximize2 className="size-3.5" />} onClick={openExpandedEditor} aria-label={t("canvas.promptPanel.expandEditor")} />
                        </Tooltip>
                        {mode === "image" ? (
                            <>
                                <ModelPicker config={config} value={node.metadata?.model || config.model} onChange={(model) => onConfigChange(node.id, { model })} capability="image" onMissingConfig={() => openConfigDialog(true)} className="max-w-[190px]" />
                                <CanvasImageSettingsPopover
                                    config={config}
                                    placement="topLeft"
                                    buttonClassName="!h-10 !max-w-[170px] !justify-start !rounded-full !px-3"
                                    onConfigChange={(key, value) => onConfigChange(node.id, key === "count" ? { count: Number(value) || 1 } : { [key]: value })}
                                    onMissingConfig={() => openConfigDialog(true)}
                                    onOpenChange={onImageSettingsOpenChange}
                                />
                            </>
                        ) : mode === "video" ? (
                            <>
                                <ModelPicker config={config} value={node.metadata?.model || config.model} onChange={(model) => onConfigChange(node.id, { model })} capability="video" onMissingConfig={() => openConfigDialog(true)} className="max-w-[190px]" />
                                <Button
                                    size="small"
                                    type="text"
                                    className="!h-10 !max-w-[220px] !justify-start !rounded-full !border !px-3"
                                    style={{
                                        background: theme.node.fill,
                                        color: theme.node.text,
                                        borderColor: videoSettingsOpen ? theme.node.text : "transparent",
                                    }}
                                    icon={<Settings2 className="size-3.5" />}
                                    onClick={() => setVideoSettingsOpen((current) => !current)}
                                >
                                    <span className="truncate">
                                        {videoResolutionLabel(config.vquality)} · {videoSizeLabel(config.size)} · {videoSecondsLabel(config.videoSeconds, videoCapability)}
                                        {videoCapability ? null : ` · ${videoModeLabel(config.videoMode)}`}
                                    </span>
                                </Button>
                            </>
                        ) : mode === "audio" ? (
                            <>
                                <ModelPicker config={config} value={config.model} onChange={(model) => onConfigChange(node.id, { model })} capability="audio" onMissingConfig={() => openConfigDialog(true)} className="max-w-[190px]" />
                                <CanvasAudioSettingsPopover config={config} buttonClassName="!h-10 !max-w-[170px] !justify-start !rounded-full !px-3" onConfigChange={(key, value) => onConfigChange(node.id, audioConfigPatch(key, value))} />
                            </>
                        ) : (
                            <>
                                <ModelPicker config={config} value={config.model} onChange={(model) => onConfigChange(node.id, { model })} capability="text" onMissingConfig={() => openConfigDialog(true)} className="max-w-[190px]" />
                                <CanvasTextSettingsPopover config={config} count={node.metadata?.textCount || 1} onConfigChange={(_, value) => onConfigChange(node.id, { reasoningEffort: value })} onCountChange={(textCount) => onConfigChange(node.id, { textCount })} />
                            </>
                        )}
                    </div>
                    {backgroundTask ? (
                        <Button
                            type="primary"
                            className="!h-10 shrink-0 !rounded-full !px-3"
                            onClick={() => onQueryTask?.(node.id)}
                            title={t("canvas.node.queryTaskStillRunning")}
                            aria-label={t("canvas.node.queryTask")}
                        >
                            <span className="flex items-center gap-1.5">
                                <RefreshCw className="size-4" />
                                <span className="text-xs font-medium">{t("canvas.node.queryTask")}</span>
                            </span>
                        </Button>
                    ) : (
                        <Button
                            type="primary"
                            className="!h-10 !min-w-16 shrink-0 !rounded-full !px-3"
                            danger={isRunning}
                            disabled={!isRunning && !prompt.trim()}
                            onClick={() => (isRunning ? onStop(node.id) : submit())}
                            aria-label={t(isRunning ? "canvas.promptPanel.stopGeneration" : "canvas.promptPanel.generate")}
                        >
                            <span className="flex items-center gap-1.5">
                                {isRunning ? (
                                    <>
                                        <LoaderCircle className="size-4 animate-spin" />
                                        <Square className="size-3.5 fill-current" />
                                        <span className="text-xs font-medium">{t("canvas.promptPanel.stop")}</span>
                                    </>
                                ) : (
                                    <ArrowUp className="size-4" />
                                )}
                            </span>
                        </Button>
                    )}
                </div>
            </div>

            {mode === "video" && videoSettingsOpen ? (
                <div
                    className="rounded-2xl border p-3.5 shadow-2xl backdrop-blur"
                    style={{ background: theme.toolbar.panel, borderColor: theme.toolbar.border, color: theme.node.text }}
                >
                    <VideoSettingsPanel
                        config={config}
                        onConfigChange={(key, value) => onConfigChange(node.id, videoConfigPatch(key, value))}
                        theme={theme}
                        showTitle={false}
                        layout="wide"
                        className="space-y-3"
                    />
                </div>
            ) : null}

            <Modal title={t("canvas.promptPanel.editorTitle")} open={expanded} centered width={760} footer={null} onCancel={() => setExpanded(false)} destroyOnHidden>
                <div data-canvas-no-zoom className="pt-2" onWheelCapture={(event) => event.stopPropagation()}>
                    <CanvasNodeReferenceBar nodeId={node.id} nodes={nodes} connectedNodes={connectedNodes} onDisconnect={onDisconnectReference} onStartSelection={(nodeId) => { setExpanded(false); onStartReferenceSelection?.(nodeId); }} />
                    <CanvasPromptChipInput
                        value={prompt}
                        references={mentionReferences}
                        onChange={updatePrompt}
                        className="thin-scrollbar h-[52dvh] min-h-80 w-full cursor-text overflow-y-auto rounded-xl border p-4 text-[15px] leading-6 outline-none"
                        style={{ background: "transparent", borderColor: theme.toolbar.border, color: theme.node.text }}
                        placeholder={t(`canvas.promptPanel.${mode === "image" && hasImageContent ? "editImage" : mode === "text" && hasTextContent ? "editText" : mode}`)}
                    />
                    <CanvasAutoMentionBar
                        prompt={prompt}
                        currentNodeId={node.id}
                        nodes={nodes}
                        connectedNodes={connectedNodes}
                        onConfirm={handleConfirmAutoMentions}
                    />
                    <ContentSafetyHint className="mt-2" />
                </div>
            </Modal>
        </div>
    );
}

function defaultMode(type: CanvasNodeData["type"]): CanvasNodeGenerationMode {
    return type === CanvasNodeType.Text ? "text" : type === CanvasNodeType.Video ? "video" : type === CanvasNodeType.Audio ? "audio" : "image";
}

function buildNodeConfig(globalConfig: AiConfig, node: CanvasNodeData, mode: CanvasNodeGenerationMode): AiConfig {
    // videoModel 传入 resolveModelForCapability，确保 model-picker 的 value 来自服务器编码后的模型值，
    // 而不是 defaultConfig 里的占位符（会导致 Radix Select 当前值与 serverVideoModels 列表不匹配）。
    const videoModel = node.metadata?.model && mode === "video" ? node.metadata.model : globalConfig.videoModel;
    // 图片：节点上已经选过的服务器模型要原样保留。resolveModelForCapability 只在本地渠道里匹配，
    // 服务器目录里的图片模型（miniKey 等）不在 config.channels 里，会被判成不可用而退回默认，
    // 表现出来就是「选了不回显，生成还是旧模型」。
    const imageModel = mode === "image" && node.metadata?.model ? node.metadata.model : undefined;
    const resolvedModel = imageModel || resolveModelForCapability(globalConfig, node.metadata?.model, mode);
    const effectiveVideoModel = modelOptionName(videoModel || resolvedModel);
    const vquality =
        node.metadata?.vquality ||
        (mode === "video" ? videoModelDefaultResolution(effectiveVideoModel) : undefined) ||
        globalConfig.vquality ||
        defaultConfig.vquality;
    const defaultSize =
        mode === "video"
            ? computeVideoSize(vquality, defaultVideoRatioForModel(effectiveVideoModel))
            : globalConfig.size || defaultConfig.size;
    const defaultSeconds =
        mode === "video"
            ? defaultVideoSecondsForModel(effectiveVideoModel)
            : globalConfig.videoSeconds || defaultConfig.videoSeconds;
    return {
        ...globalConfig,
        model: resolvedModel,
        videoModel,
        reasoningEffort: node.metadata?.reasoningEffort || globalConfig.reasoningEffort || defaultConfig.reasoningEffort,
        quality: node.metadata?.quality || globalConfig.quality || defaultConfig.quality,
        size: node.metadata?.size || defaultSize,
        background: node.metadata?.background ?? globalConfig.background ?? defaultConfig.background,
        videoSeconds: node.metadata?.seconds || defaultSeconds,
        vquality,
        videoGenerateAudio: node.metadata?.generateAudio || globalConfig.videoGenerateAudio || defaultConfig.videoGenerateAudio,
        videoWatermark: node.metadata?.watermark || globalConfig.videoWatermark || defaultConfig.videoWatermark,
        videoMode: node.metadata?.videoMode || globalConfig.videoMode || defaultConfig.videoMode,
        audioVoice: node.metadata?.audioVoice || globalConfig.audioVoice || defaultConfig.audioVoice,
        audioFormat: node.metadata?.audioFormat || globalConfig.audioFormat || defaultConfig.audioFormat,
        audioSpeed: node.metadata?.audioSpeed || globalConfig.audioSpeed || defaultConfig.audioSpeed,
        audioInstructions: node.metadata?.audioInstructions || globalConfig.audioInstructions || defaultConfig.audioInstructions,
        count: String(node.metadata?.count || (mode === "image" ? globalConfig.canvasImageCount || globalConfig.count : globalConfig.count) || defaultConfig.count),
    };
}

function videoConfigPatch(key: keyof AiConfig, value: string) {
    if (key === "videoSeconds") return { seconds: value };
    if (key === "videoGenerateAudio") return { generateAudio: value };
    if (key === "videoWatermark") return { watermark: value };
    if (key === "videoMode") return { videoMode: value };
    return { [key]: value };
}

function audioConfigPatch(key: CanvasAudioSettingKey, value: string) {
    if (key === "audioVoice") return { audioVoice: value };
    if (key === "audioFormat") return { audioFormat: value };
    if (key === "audioSpeed") return { audioSpeed: value };
    return { audioInstructions: value };
}
