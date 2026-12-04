import { useCallback, useEffect, useRef, useState } from "react";
import { App, Button, Modal, Spin } from "antd";
import { ArrowLeft, Check, ChevronRight, Layers, Loader2, Save, Users, Wand2 } from "lucide-react";
import { nanoid } from "nanoid";
import { useNavigate, useParams } from "react-router-dom";

import { isContentSafetyBlock } from "@/lib/content-safety";
import { cn } from "@/lib/utils";
import { DramaAssetEditModal } from "@/pages/drama/components/asset-edit-modal";
import { EpisodeStepAssets } from "@/pages/drama/components/episode-step-assets";
import { EpisodeStepScript } from "@/pages/drama/components/episode-step-script";
import { EpisodeStepStoryboard } from "@/pages/drama/components/episode-step-storyboard";
import { StylePickerModal } from "@/pages/drama/components/style-picker-modal";
import {
    createEmptyVaultDoc,
    DRAMA_BATCH_CONCURRENCY,
    DRAMA_MEDIA_HISTORY_LIMIT,
    extractDramaAssetsFromScript,
    generateDramaAssetImage,
    generateDramaShotImage,
    generateDramaShotVideo,
    generateDramaStoryboard,
    getDramaProject,
    getDramaVault,
    normalizeDramaShotUnitTarget,
    regenerateDramaShotPrompt,
    runDramaQueue,
    saveDramaVault,
    updateDramaProject,
} from "@/services/api/drama";
import { uploadMediaFile } from "@/services/file-storage";
import { useEffectiveConfig } from "@/stores/use-config-store";
import type {
    DramaAsset,
    DramaAssetSection,
    DramaEpisode,
    DramaGenSettings,
    DramaGlobalVaultDoc,
    DramaProjectDoc,
    DramaProjectRecord,
    DramaShot,
    DramaStylePreset,
} from "@/types/drama";

export default function DramaEpisodePage() {
    const { message } = App.useApp();
    const { projectId = "", episodeId = "" } = useParams();
    const navigate = useNavigate();
    const config = useEffectiveConfig();

    const [project, setProject] = useState<DramaProjectRecord | null>(null);
    const [vault, setVault] = useState<DramaGlobalVaultDoc>(() => createEmptyVaultDoc());
    const [loading, setLoading] = useState(true);
    const [saving, setSaving] = useState(false);
    const [dirty, setDirty] = useState(false);

    const projectRef = useRef<DramaProjectRecord | null>(null);
    const savingRef = useRef(false);
    const dirtyRef = useRef(false);

    const setDirtyState = useCallback((value: boolean) => {
        dirtyRef.current = value;
        setDirty(value);
    }, []);

    const [styleModalOpen, setStyleModalOpen] = useState(false);
    const [assetModal, setAssetModal] = useState<{ section: DramaAssetSection; asset: DramaAsset | null } | null>(null);
    const [previewUrl, setPreviewUrl] = useState("");

    const [extracting, setExtracting] = useState(false);
    const [splittingShots, setSplittingShots] = useState(false);
    const [batchGeneratingAssets, setBatchGeneratingAssets] = useState(false);
    const [assetRunning, setAssetRunning] = useState<Record<string, boolean>>({});
    const [assetErrors, setAssetErrors] = useState<Record<string, string>>({});

    const [shotImageRunning, setShotImageRunning] = useState<Record<string, boolean>>({});
    const [shotVideoRunning, setShotVideoRunning] = useState<Record<string, boolean>>({});
    const [shotImageErrors, setShotImageErrors] = useState<Record<string, string>>({});
    const [shotVideoErrors, setShotVideoErrors] = useState<Record<string, string>>({});
    const [batchKind, setBatchKind] = useState<"" | "shot-image" | "shot-video" | "polish" | "download" | "split">("");

    useEffect(() => {
        setShotImageErrors({});
        setShotVideoErrors({});
    }, [projectId, episodeId]);

    const syncProject = useCallback((updater: DramaProjectRecord | ((prev: DramaProjectRecord | null) => DramaProjectRecord | null)) => {
        setProject((prev) => {
            const next = typeof updater === "function" ? updater(prev) : updater;
            projectRef.current = next;
            return next;
        });
    }, []);

    useEffect(() => {
        if (!projectId) return;
        let alive = true;
        setLoading(true);
        Promise.all([getDramaProject(projectId, config), getDramaVault()])
            .then(([proj, vaultDoc]) => {
                if (!alive) return;
                projectRef.current = proj;
                setProject(proj);
                setVault(vaultDoc);
                setDirtyState(false);
            })
            .catch((err) => {
                if (alive) message.error(err instanceof Error ? err.message : "加载剧集失败");
            })
            .finally(() => {
                if (alive) setLoading(false);
            });
        return () => {
            alive = false;
        };
    }, [projectId, config, message]);

    const flushSave = useCallback(async (showToast = false) => {
        const current = projectRef.current;
        if (!current || savingRef.current) return;
        savingRef.current = true;
        setSaving(true);
        try {
            await updateDramaProject(current.id, {
                doc: current.doc,
                episodeCount: current.doc.episodes.length,
            });
            setDirtyState(false);
            if (showToast) message.success("已保存到云端");
        } catch (err) {
            if (showToast) message.error(err instanceof Error ? err.message : "保存失败");
        } finally {
            savingRef.current = false;
            setSaving(false);
        }
    }, [message]);

    useEffect(() => {
        if (!dirty) return;
        const timer = window.setTimeout(() => {
            void flushSave(false);
        }, 1500);
        return () => window.clearTimeout(timer);
    }, [dirty, project, flushSave]);

    useEffect(() => () => {
        if (dirtyRef.current) void flushSave(false);
    }, [flushSave]);

    const updateEpisode = useCallback(
        (updater: Partial<DramaEpisode> | ((ep: DramaEpisode, doc: DramaProjectDoc) => DramaEpisode), extraDoc?: (doc: DramaProjectDoc) => Partial<DramaProjectDoc>) => {
            syncProject((prev) => {
                if (!prev) return prev;
                const nextEpisodes = prev.doc.episodes.map((ep) => {
                    if (ep.id !== episodeId) return ep;
                    const updated = typeof updater === "function" ? updater(ep, prev.doc) : { ...ep, ...updater };
                    return { ...updated, updatedAt: Math.floor(Date.now() / 1000) };
                });
                const baseDoc: DramaProjectDoc = { ...prev.doc, episodes: nextEpisodes };
                const finalDoc: DramaProjectDoc = extraDoc ? { ...baseDoc, ...extraDoc(baseDoc) } : baseDoc;
                return { ...prev, doc: finalDoc };
            });
            setDirtyState(true);
        },
        [episodeId, syncProject, setDirtyState],
    );

    const episode = project?.doc.episodes.find((ep) => ep.id === episodeId) || null;

    const persistVault = async (nextVault: DramaGlobalVaultDoc) => {
        setVault(nextVault);
        try {
            await saveDramaVault(nextVault);
        } catch (err) {
            message.error(err instanceof Error ? err.message : "保存自定义风格失败");
        }
    };

    const mergeAssetsIntoLibrary = (doc: DramaProjectDoc, extracted: { roles: DramaAsset[]; scenes: DramaAsset[]; items: DramaAsset[] }) => {
        const mergeSection = (libList: DramaAsset[], epList: DramaAsset[], section: DramaAssetSection) => {
            const existingNames = new Set(libList.map((a) => a.name.trim()));
            const additions = epList
                .filter((a) => !existingNames.has(a.name.trim()))
                .map((a) => ({ ...a, id: `${section}-${nanoid(8)}` }));
            return [...libList, ...additions];
        };
        return {
            roles: mergeSection(doc.library.roles, extracted.roles, "roles"),
            scenes: mergeSection(doc.library.scenes, extracted.scenes, "scenes"),
            items: mergeSection(doc.library.items, extracted.items, "items"),
        };
    };

    const handleExtractAssets = async () => {
        const current = projectRef.current;
        const ep = current?.doc.episodes.find((item) => item.id === episodeId);
        if (!current || !ep) return;
        setExtracting(true);
        try {
            const extracted = await extractDramaAssetsFromScript({
                script: ep.script,
                styleName: ep.styleName,
                stylePrompt: ep.stylePrompt,
                existingLibrary: current.doc.library,
                matchLibrary: ep.matchProjectLibrary,
                model: ep.settings.textModel,
            });
            updateEpisode(
                {
                    roles: extracted.roles,
                    scenes: extracted.scenes,
                    items: extracted.items,
                    step: 2,
                },
                (doc) => ({ library: mergeAssetsIntoLibrary(doc, extracted) }),
            );
            message.success(`识别完成：角色 ${extracted.roles.length} 个、场景 ${extracted.scenes.length} 个、物品 ${extracted.items.length} 个`);
        } catch (err) {
            message.error(err instanceof Error ? err.message : "识别角色和场景失败");
        } finally {
            setExtracting(false);
        }
    };

    const handleGenerateAssetImage = async (section: DramaAssetSection, asset: DramaAsset) => {
        const currentEp = projectRef.current?.doc.episodes.find((item) => item.id === episodeId);
        if (!currentEp) return;
        setAssetRunning((prev) => ({ ...prev, [asset.id]: true }));
        setAssetErrors((prev) => {
            const next = { ...prev };
            delete next[asset.id];
            return next;
        });
        try {
            const media = await generateDramaAssetImage(config, asset, section, {
                filmStyle: currentEp.stylePrompt,
                characterStyle: currentEp.settings.characterStyle,
                sceneStyle: currentEp.settings.sceneStyle,
                showRoleName: currentEp.settings.showRoleName,
                imageModel: currentEp.settings.imageModel,
                imageScale: currentEp.settings.imageScale,
                imageRatio: currentEp.settings.imageRatio,
            });
            updateEpisode(
                (ep) => ({
                    ...ep,
                    [section]: ep[section].map((item) => (item.id === asset.id ? { ...item, image: media } : item)),
                }),
                (doc) => ({
                    library: {
                        ...doc.library,
                        [section]: doc.library[section].map((libItem) =>
                            libItem.name === asset.name && !libItem.image?.url ? { ...libItem, image: media } : libItem,
                        ),
                    },
                }),
            );
        } catch (err) {
            const errText = err instanceof Error ? err.message : "生图失败";
            setAssetErrors((prev) => ({ ...prev, [asset.id]: errText }));
            message.error(`${asset.name}：${errText}`);
        } finally {
            setAssetRunning((prev) => ({ ...prev, [asset.id]: false }));
        }
    };

    const handleBatchGenerateAssetImages = async () => {
        const currentEp = projectRef.current?.doc.episodes.find((item) => item.id === episodeId);
        if (!currentEp) return;
        const allTasks: Array<{ section: DramaAssetSection; asset: DramaAsset }> = [
            ...currentEp.roles.map((asset) => ({ section: "roles" as DramaAssetSection, asset })),
            ...currentEp.scenes.map((asset) => ({ section: "scenes" as DramaAssetSection, asset })),
            ...currentEp.items.map((asset) => ({ section: "items" as DramaAssetSection, asset })),
        ];
        if (!allTasks.length) {
            message.info("请先添加角色、场景或物品");
            return;
        }
        const missing = allTasks.filter((t) => !t.asset.image?.url);
        const queue = missing.length ? missing : allTasks;
        setBatchGeneratingAssets(true);
        try {
            await runDramaQueue(
                queue,
                async ({ section, asset }) => {
                    await handleGenerateAssetImage(section, asset);
                },
                DRAMA_BATCH_CONCURRENCY,
            );
        } finally {
            setBatchGeneratingAssets(false);
        }
    };

    const handleSplitStoryboard = async (moveToStep3 = true) => {
        const current = projectRef.current;
        const ep = current?.doc.episodes.find((item) => item.id === episodeId);
        if (!current || !ep) return;
        if (!ep.script.trim()) {
            message.warning("请先在步骤 1 填写剧本内容");
            return;
        }
        const shotUnitTarget = normalizeDramaShotUnitTarget(ep.settings.shotUnitTarget);
        setSplittingShots(true);
        setBatchKind("split");
        try {
            const shots = await generateDramaStoryboard({
                script: ep.script,
                styleName: ep.styleName,
                stylePrompt: ep.stylePrompt,
                mode: current.mode,
                gridLayout: ep.settings.gridLayout,
                roles: ep.roles,
                scenes: ep.scenes,
                items: ep.items,
                shotUnitTarget,
                model: ep.settings.textModel,
            });
            updateEpisode({
                shots,
                ...(moveToStep3 ? { step: 3 } : {}),
            });
            setShotImageErrors({});
            setShotVideoErrors({});
            message.success(`已按 ${shotUnitTarget}s 节奏拆解出 ${shots.length} 个分镜`);
        } catch (err) {
            message.error(err instanceof Error ? err.message : "拆解分镜失败");
        } finally {
            setSplittingShots(false);
            setBatchKind("");
        }
    };

    const handleProceedToStoryboard = () => {
        if (!episode) return;
        if (episode.shots.length > 0) {
            updateEpisode({ step: 3 });
            return;
        }
        if (episode.script.trim()) {
            void handleSplitStoryboard(true);
        } else {
            updateEpisode({ step: 3 });
        }
    };

    const handleRegenerateShotPrompt = async (shot: DramaShot, index: number) => {
        const current = projectRef.current;
        const ep = current?.doc.episodes.find((item) => item.id === episodeId);
        if (!current || !ep) return;
        try {
            const nextPrompts = await regenerateDramaShotPrompt({
                shot,
                shotIndex: index,
                totalShots: ep.shots.length,
                prevShot: ep.shots[index - 1],
                nextShot: ep.shots[index + 1],
                styleName: ep.styleName,
                stylePrompt: ep.stylePrompt,
                mode: current.mode,
                gridLayout: ep.settings.gridLayout,
                roles: ep.roles,
                scenes: ep.scenes,
                items: ep.items,
                shotUnitTarget: normalizeDramaShotUnitTarget(ep.settings.shotUnitTarget),
                model: ep.settings.textModel,
            });
            updateEpisode((prevEp) => ({
                ...prevEp,
                shots: prevEp.shots.map((s) => (s.id === shot.id ? { ...s, ...nextPrompts } : s)),
            }));
            message.success(`分镜 ${index + 1} 描述词已刷新`);
        } catch (err) {
            message.error(err instanceof Error ? err.message : "刷新描述词失败");
        }
    };

    const handlePolishAllPrompts = async () => {
        const ep = projectRef.current?.doc.episodes.find((item) => item.id === episodeId);
        if (!ep?.shots.length) return;
        setBatchKind("polish");
        try {
            const indexed = ep.shots.map((shot, idx) => ({ shot, idx }));
            await runDramaQueue(
                indexed,
                async ({ shot, idx }) => {
                    await handleRegenerateShotPrompt(shot, idx);
                },
                DRAMA_BATCH_CONCURRENCY,
            );
            message.success("全部描述词梳理完成");
        } finally {
            setBatchKind("");
        }
    };

    const handleDismissShotError = (shotId: string, kind: "video" | "image") => {
        const setter = kind === "video" ? setShotVideoErrors : setShotImageErrors;
        setter((prev) => {
            if (!prev[shotId]) return prev;
            const next = { ...prev };
            delete next[shotId];
            return next;
        });
    };

    const handleGenerateShotImage = async (shot: DramaShot) => {
        const ep = projectRef.current?.doc.episodes.find((item) => item.id === episodeId);
        if (!ep) return;
        setShotImageRunning((prev) => ({ ...prev, [shot.id]: true }));
        setShotImageErrors((prev) => {
            if (!prev[shot.id]) return prev;
            const next = { ...prev };
            delete next[shot.id];
            return next;
        });
        try {
            const media = await generateDramaShotImage(config, shot, ep);
            updateEpisode((prevEp) => ({
                ...prevEp,
                shots: prevEp.shots.map((s) =>
                    s.id === shot.id
                        ? {
                              ...s,
                              storyboardImage: media,
                              imageHistory: [media, ...(s.imageHistory || [])].slice(0, DRAMA_MEDIA_HISTORY_LIMIT),
                          }
                        : s,
                ),
            }));
        } catch (err) {
            const errText = err instanceof Error ? err.message : "分镜图生成失败";
            setShotImageErrors((prev) => ({ ...prev, [shot.id]: errText }));
            if (isContentSafetyBlock(errText)) {
                message.warning({ content: errText, duration: 6 });
            } else {
                message.error({ content: errText, duration: 6 });
            }
        } finally {
            setShotImageRunning((prev) => ({ ...prev, [shot.id]: false }));
        }
    };

    const handleGenerateShotVideo = async (shot: DramaShot) => {
        const ep = projectRef.current?.doc.episodes.find((item) => item.id === episodeId);
        if (!ep) return;
        setShotVideoRunning((prev) => ({ ...prev, [shot.id]: true }));
        setShotVideoErrors((prev) => {
            if (!prev[shot.id]) return prev;
            const next = { ...prev };
            delete next[shot.id];
            return next;
        });
        try {
            const media = await generateDramaShotVideo(config, shot, ep);
            updateEpisode((prevEp) => ({
                ...prevEp,
                shots: prevEp.shots.map((s) =>
                    s.id === shot.id
                        ? {
                              ...s,
                              video: media,
                              videoHistory: [media, ...(s.videoHistory || [])].slice(0, DRAMA_MEDIA_HISTORY_LIMIT),
                          }
                        : s,
                ),
            }));
        } catch (err) {
            const errText = err instanceof Error ? err.message : "视频生成失败";
            setShotVideoErrors((prev) => ({ ...prev, [shot.id]: errText }));
            if (isContentSafetyBlock(errText)) {
                message.warning({ content: errText, duration: 6 });
            } else {
                message.error({ content: errText, duration: 6 });
            }
        } finally {
            setShotVideoRunning((prev) => ({ ...prev, [shot.id]: false }));
        }
    };

    const handleBatchGenerateShotImages = async () => {
        const ep = projectRef.current?.doc.episodes.find((item) => item.id === episodeId);
        if (!ep?.shots.length) return;
        setBatchKind("shot-image");
        try {
            await runDramaQueue(ep.shots, handleGenerateShotImage, DRAMA_BATCH_CONCURRENCY);
        } finally {
            setBatchKind("");
        }
    };

    const handleBatchGenerateShotVideos = async () => {
        const ep = projectRef.current?.doc.episodes.find((item) => item.id === episodeId);
        if (!ep?.shots.length) return;
        setBatchKind("shot-video");
        try {
            await runDramaQueue(ep.shots, handleGenerateShotVideo, DRAMA_BATCH_CONCURRENCY);
        } finally {
            setBatchKind("");
        }
    };

    const handleUploadShotStoryboard = async (shotId: string, file: File) => {
        if (!file.type.startsWith("image/")) {
            message.warning("请选择图片文件");
            return;
        }
        try {
            const uploaded = await uploadMediaFile(file, "image");
            const media = { url: uploaded.url, storageKey: uploaded.storageKey };
            updateEpisode((prevEp) => ({
                ...prevEp,
                shots: prevEp.shots.map((s) =>
                    s.id === shotId
                        ? {
                              ...s,
                              storyboardImage: media,
                              imageHistory: [media, ...(s.imageHistory || [])].slice(0, DRAMA_MEDIA_HISTORY_LIMIT),
                          }
                        : s,
                ),
            }));
            message.success("分镜参考图已上传");
        } catch (err) {
            message.error(err instanceof Error ? err.message : "上传失败");
        }
    };

    const handleDownloadShotVideo = async (shot: DramaShot, index: number) => {
        if (!shot.video?.url || !episode) return;
        try {
            const blob = await fetch(shot.video.url).then((r) => r.blob());
            const a = document.createElement("a");
            a.href = URL.createObjectURL(blob);
            a.download = `${episode.title}-分镜${String(index + 1).padStart(2, "0")}.mp4`;
            a.click();
            URL.revokeObjectURL(a.href);
        } catch (err) {
            message.error(err instanceof Error ? err.message : "下载失败");
        }
    };

    const handleDownloadAllVideos = async () => {
        if (!episode) return;
        const completed = episode.shots
            .map((shot, idx) => ({ shot, idx }))
            .filter((entry) => Boolean(entry.shot.video?.url));
        if (!completed.length) {
            message.info("当前剧集暂无可下载视频");
            return;
        }
        setBatchKind("download");
        try {
            for (const { shot, idx } of completed) {
                await handleDownloadShotVideo(shot, idx);
            }
            updateEpisode({ downloaded: true });
            message.success(`已下载 ${completed.length} 个视频`);
        } finally {
            setBatchKind("");
        }
    };

    const handleSaveModalAsset = (asset: DramaAsset) => {
        if (!assetModal) return;
        const sec = assetModal.section;
        updateEpisode(
            (ep) => {
                const list = ep[sec] || [];
                const old = assetModal.asset;
                const exists = list.some((item) => item.id === asset.id);
                const nextList = exists ? list.map((item) => (item.id === asset.id ? asset : item)) : [...list, asset];
                const nextShots =
                    old && old.name !== asset.name
                        ? ep.shots.map((shot) => ({
                              ...shot,
                              [sec]: (shot[sec] || []).map((n) => (n === old.name ? asset.name : n)),
                              videoPrompt: shot.videoPrompt.split(`@${old.name}`).join(`@${asset.name}`),
                              imagePrompt: shot.imagePrompt.split(`@${old.name}`).join(`@${asset.name}`),
                          }))
                        : ep.shots;
                return { ...ep, [sec]: nextList, shots: nextShots };
            },
            (doc) => {
                const libList = doc.library[sec] || [];
                const alreadyInLib = libList.some((item) => item.name === asset.name);
                if (alreadyInLib) return {};
                return {
                    library: {
                        ...doc.library,
                        [sec]: [...libList, { ...asset, id: `${sec}-${nanoid(8)}` }],
                    },
                };
            },
        );
        setAssetModal(null);
    };

    const handleImportFromProjectLibrary = (section: DramaAssetSection, asset: DramaAsset) => {
        if (!episode) return;
        if (episode[section].some((item) => item.name.trim() === asset.name.trim())) {
            message.info(`当前集已存在「${asset.name}」`);
            return;
        }
        updateEpisode((ep) => ({
            ...ep,
            [section]: [
                ...ep[section],
                { ...asset, id: `${section}-${nanoid(8)}`, sourceId: asset.id },
            ],
        }));
        message.success(`已添加「${asset.name}」`);
    };

    const handleUpdateSettings = (patch: Partial<DramaGenSettings>) => {
        updateEpisode((ep) => ({
            ...ep,
            settings: { ...ep.settings, ...patch },
        }));
    };

    if (loading) {
        return (
            <main className="flex h-full items-center justify-center">
                <Spin />
            </main>
        );
    }

    if (!project || !episode) {
        return (
            <main className="flex h-full flex-col items-center justify-center gap-3">
                <p className="text-sm text-stone-500">未找到该剧集</p>
                <Button onClick={() => navigate(`/drama/${projectId}`)}>返回项目详情</Button>
            </main>
        );
    }

    return (
        <main className="thin-scrollbar h-full overflow-y-auto bg-transparent">
            <div className="mx-auto w-full max-w-[1640px] space-y-5 px-5 pb-20 pt-5 sm:px-8">
                <header className="flex flex-wrap items-center justify-between gap-3">
                    <div className="flex flex-wrap items-center gap-2 text-xs text-stone-500 dark:text-stone-400">
                        <Button
                            size="small"
                            icon={<ArrowLeft className="size-3.5" />}
                            onClick={() => navigate(`/drama/${project.id}`)}
                        >
                            返回
                        </Button>
                        <button
                            type="button"
                            onClick={() => navigate("/drama")}
                            className="cursor-pointer hover:text-stone-900 dark:hover:text-stone-100"
                        >
                            我的项目
                        </button>
                        <ChevronRight className="size-3.5 opacity-60" />
                        <button
                            type="button"
                            onClick={() => navigate(`/drama/${project.id}`)}
                            className="cursor-pointer hover:text-stone-900 dark:hover:text-stone-100"
                        >
                            {project.title}
                        </button>
                        <ChevronRight className="size-3.5 opacity-60" />
                        <span className="text-sm font-semibold text-stone-950 dark:text-stone-50">
                            第{episode.index}集：{episode.title}
                        </span>
                    </div>

                    <div className="flex items-center gap-2">
                        <span className="flex items-center gap-1 text-xs text-stone-400 dark:text-stone-500">
                            {saving ? (
                                <>
                                    <Loader2 className="size-3 animate-spin" />
                                    保存中...
                                </>
                            ) : dirty ? (
                                "待保存"
                            ) : (
                                <>
                                    <Check className="size-3 text-emerald-500" />
                                    已保存
                                </>
                            )}
                        </span>
                        <Button size="small" icon={<Save className="size-3.5" />} loading={saving} onClick={() => void flushSave(true)}>
                            保存
                        </Button>
                    </div>
                </header>

                <nav className="flex items-center justify-center gap-4 sm:gap-8">
                    {(
                        [
                            [1, "风格/剧本", Wand2],
                            [2, "角色场景", Users],
                            [3, "智能分镜", Layers],
                        ] as const
                    ).map(([stepNum, label, Icon], idx) => {
                        const active = episode.step === stepNum;
                        const completed = episode.step > stepNum;
                        return (
                            <div key={stepNum} className="flex items-center gap-4 sm:gap-8">
                                <button
                                    type="button"
                                    onClick={() => updateEpisode({ step: stepNum })}
                                    className="flex cursor-pointer flex-col items-center gap-1.5"
                                >
                                    <span
                                        className={cn(
                                            "flex size-10 items-center justify-center rounded-xl border text-sm font-bold transition",
                                            active
                                                ? "border-amber-500 bg-amber-500/20 text-amber-700 ring-2 ring-amber-500/25 dark:text-amber-300"
                                                : completed
                                                  ? "border-emerald-500/60 bg-emerald-500/15 text-emerald-600 dark:text-emerald-400"
                                                  : "border-stone-200 bg-background text-stone-400 hover:border-stone-400 dark:border-stone-800 dark:text-stone-500",
                                        )}
                                    >
                                        {completed ? <Check className="size-4" /> : stepNum}
                                    </span>
                                    <span
                                        className={cn(
                                            "flex items-center gap-1 text-xs font-medium",
                                            active
                                                ? "text-stone-900 dark:text-stone-100"
                                                : "text-stone-400 dark:text-stone-500",
                                        )}
                                    >
                                        <Icon className="size-3" />
                                        {label}
                                    </span>
                                </button>
                                {idx < 2 ? <div className="mb-5 h-px w-10 bg-stone-200 dark:bg-stone-800 sm:w-20" /> : null}
                            </div>
                        );
                    })}
                </nav>

                {episode.step === 1 ? (
                    <EpisodeStepScript
                        config={config}
                        episode={episode}
                        customStyles={vault.customStyles}
                        extracting={extracting}
                        onUpdateEpisode={(patch) => updateEpisode(patch)}
                        onOpenStylePicker={() => setStyleModalOpen(true)}
                        onExtractAssets={() => void handleExtractAssets()}
                        onSkipToAssets={() => updateEpisode({ step: 2 })}
                    />
                ) : episode.step === 2 ? (
                    <EpisodeStepAssets
                        config={config}
                        episode={episode}
                        projectLibrary={project.doc.library}
                        assetRunning={assetRunning}
                        assetErrors={assetErrors}
                        batchGenerating={batchGeneratingAssets}
                        splittingShots={splittingShots}
                        onUpdateSettings={handleUpdateSettings}
                        onBatchGenerateImages={() => void handleBatchGenerateAssetImages()}
                        onGenerateAssetImage={(section, asset) => void handleGenerateAssetImage(section, asset)}
                        onAddAsset={(section) => setAssetModal({ section, asset: null })}
                        onEditAsset={(section, asset) => setAssetModal({ section, asset })}
                        onRemoveAsset={(section, id) =>
                            updateEpisode((ep) => ({
                                ...ep,
                                [section]: ep[section].filter((item) => item.id !== id),
                            }))
                        }
                        onImportFromProjectLibrary={handleImportFromProjectLibrary}
                        onProceedToStoryboard={handleProceedToStoryboard}
                        onPreviewImage={setPreviewUrl}
                    />
                ) : (
                    <EpisodeStepStoryboard
                        config={config}
                        mode={project.mode}
                        episode={episode}
                        projectLibrary={project.doc.library}
                        shotImageRunning={shotImageRunning}
                        shotVideoRunning={shotVideoRunning}
                        shotImageErrors={shotImageErrors}
                        shotVideoErrors={shotVideoErrors}
                        assetRunning={assetRunning}
                        batchKind={batchKind}
                        onDismissShotError={handleDismissShotError}
                        onUpdateEpisode={(patch) => updateEpisode(patch)}
                        onUpdateSettings={handleUpdateSettings}
                        onSplitStoryboard={() => void handleSplitStoryboard(false)}
                        onPolishAllPrompts={() => void handlePolishAllPrompts()}
                        onRegenerateShotPrompt={handleRegenerateShotPrompt}
                        onGenerateAssetImage={(section, id) => {
                            const target = episode[section].find((item) => item.id === id);
                            if (target) void handleGenerateAssetImage(section, target);
                        }}
                        onGenerateShotImage={(shot) => void handleGenerateShotImage(shot)}
                        onGenerateShotVideo={(shot) => void handleGenerateShotVideo(shot)}
                        onBatchGenerateShotImages={() => void handleBatchGenerateShotImages()}
                        onBatchGenerateShotVideos={() => void handleBatchGenerateShotVideos()}
                        onDownloadShotVideo={(shot, idx) => void handleDownloadShotVideo(shot, idx)}
                        onDownloadAllVideos={() => void handleDownloadAllVideos()}
                        onUploadShotStoryboard={(shotId, file) => void handleUploadShotStoryboard(shotId, file)}
                        onPreviewImage={setPreviewUrl}
                    />
                )}
            </div>

            <StylePickerModal
                open={styleModalOpen}
                selectedStyleId={episode.styleId}
                customStyles={vault.customStyles}
                config={config}
                imageModel={episode.settings.imageModel}
                onCancel={() => setStyleModalOpen(false)}
                onSelect={(style: DramaStylePreset) =>
                    updateEpisode({
                        styleId: style.id,
                        styleName: style.name,
                        stylePrompt: style.prompt,
                    })
                }
                onAddCustom={(style) =>
                    void persistVault({
                        ...vault,
                        customStyles: [style, ...vault.customStyles],
                    })
                }
                onUpdateCustom={(updated) =>
                    void persistVault({
                        ...vault,
                        customStyles: vault.customStyles.map((item) => (item.id === updated.id ? updated : item)),
                    })
                }
                onDeleteCustom={(id) =>
                    void persistVault({
                        ...vault,
                        customStyles: vault.customStyles.filter((item) => item.id !== id),
                    })
                }
            />

            {assetModal ? (
                <DramaAssetEditModal
                    open
                    section={assetModal.section}
                    initial={assetModal.asset}
                    onCancel={() => setAssetModal(null)}
                    onSave={handleSaveModalAsset}
                    onPreviewImage={setPreviewUrl}
                />
            ) : null}

            <Modal open={Boolean(previewUrl)} footer={null} width={880} onCancel={() => setPreviewUrl("")} destroyOnHidden styles={{ body: { padding: 0 } }}>
                {previewUrl ? <img src={previewUrl} alt="" className="max-h-[80vh] w-full object-contain" /> : null}
            </Modal>
        </main>
    );
}
