import { useCallback, useEffect, useMemo, useState } from "react";
import { App, Button, Dropdown, Input, Modal, Popconfirm, Spin, Tag } from "antd";
import {
    ArrowLeft,
    ChevronRight,
    Copy,
    Database,
    Download,
    Film,
    Map as MapIcon,
    MoreHorizontal,
    Package,
    Pencil,
    Play,
    Plus,
    Settings,
    Trash2,
    User,
} from "lucide-react";
import { nanoid } from "nanoid";
import { useNavigate, useParams } from "react-router-dom";

import { chineseEpisodeTitle } from "@/config/drama-styles";
import { cn } from "@/lib/utils";
import { DramaAssetEditModal } from "@/pages/drama/components/asset-edit-modal";
import { GlobalVaultDrawer } from "@/pages/drama/components/global-vault-drawer";
import { DramaProjectModal } from "@/pages/drama/components/project-modal";
import {
    createEmptyEpisode,
    createEmptyVaultDoc,
    getDramaProject,
    getDramaVault,
    saveDramaVault,
    updateDramaProject,
} from "@/services/api/drama";
import { useEffectiveConfig } from "@/stores/use-config-store";
import type {
    DramaAsset,
    DramaAssetSection,
    DramaCreationMode,
    DramaEpisode,
    DramaGenSettings,
    DramaGlobalVaultDoc,
    DramaProjectDoc,
    DramaProjectRecord,
} from "@/types/drama";

type ProjectTab = "episodes" | "roles" | "scenes" | "items";
type DownloadFilter = "all" | "undownloaded" | "downloaded";

export default function DramaProjectPage() {
    const { message } = App.useApp();
    const { projectId = "" } = useParams();
    const navigate = useNavigate();
    const config = useEffectiveConfig();

    const [project, setProject] = useState<DramaProjectRecord | null>(null);
    const [vault, setVault] = useState<DramaGlobalVaultDoc>(() => createEmptyVaultDoc());
    const [loading, setLoading] = useState(true);
    const [activeTab, setActiveTab] = useState<ProjectTab>("episodes");
    const [filter, setFilter] = useState<DownloadFilter>("all");
    const [vaultOpen, setVaultOpen] = useState(false);
    const [settingsOpen, setSettingsOpen] = useState(false);
    const [savingSettings, setSavingSettings] = useState(false);

    const [episodeModal, setEpisodeModal] = useState<{
        mode: "create" | "edit";
        episodeId?: string;
        title: string;
        description: string;
    } | null>(null);
    const [assetModal, setAssetModal] = useState<{ section: DramaAssetSection; asset: DramaAsset | null } | null>(null);
    const [previewUrl, setPreviewUrl] = useState("");
    const [downloadingId, setDownloadingId] = useState<string | null>(null);

    const loadAll = useCallback(async () => {
        if (!projectId) return;
        setLoading(true);
        try {
            const [proj, vaultDoc] = await Promise.all([
                getDramaProject(projectId, config),
                getDramaVault(),
            ]);
            setProject(proj);
            setVault(vaultDoc);
        } catch (err) {
            message.error(err instanceof Error ? err.message : "加载短剧项目失败");
        } finally {
            setLoading(false);
        }
    }, [projectId, config, message]);

    useEffect(() => {
        void loadAll();
    }, [loadAll]);

    const persistDoc = async (
        nextDoc: DramaProjectDoc,
        meta?: { title?: string; description?: string; mode?: DramaCreationMode },
    ) => {
        if (!project) return;
        const nextProject: DramaProjectRecord = {
            ...project,
            ...(meta?.title !== undefined ? { title: meta.title } : {}),
            ...(meta?.description !== undefined ? { description: meta.description } : {}),
            ...(meta?.mode !== undefined ? { mode: meta.mode } : {}),
            episode_count: nextDoc.episodes.length,
            doc: nextDoc,
        };
        setProject(nextProject);
        try {
            await updateDramaProject(project.id, {
                ...meta,
                doc: nextDoc,
                episodeCount: nextDoc.episodes.length,
            });
        } catch (err) {
            message.error(err instanceof Error ? err.message : "保存项目失败");
        }
    };

    const handleUpdateVault = async (nextVault: DramaGlobalVaultDoc) => {
        setVault(nextVault);
        try {
            await saveDramaVault(nextVault);
        } catch (err) {
            message.error(err instanceof Error ? err.message : "保存总角色场景库失败");
        }
    };

    const filteredEpisodes = useMemo(() => {
        const eps = project?.doc.episodes || [];
        if (filter === "downloaded") return eps.filter((ep) => ep.downloaded);
        if (filter === "undownloaded") return eps.filter((ep) => !ep.downloaded);
        return eps;
    }, [project, filter]);

    const openCreateEpisode = () => {
        const nextIndex = (project?.doc.episodes.length || 0) + 1;
        setEpisodeModal({
            mode: "create",
            title: chineseEpisodeTitle(nextIndex),
            description: "",
        });
    };

    const commitEpisodeModal = async () => {
        if (!project || !episodeModal) return;
        const title = episodeModal.title.trim();
        if (!title) {
            message.warning("剧集名称不能为空");
            return;
        }
        if (episodeModal.mode === "create") {
            const nextIndex = project.doc.episodes.length + 1;
            const ep = {
                ...createEmptyEpisode(nextIndex, project.doc.settings),
                title,
                description: episodeModal.description.trim(),
            };
            const nextDoc: DramaProjectDoc = {
                ...project.doc,
                episodes: [...project.doc.episodes, ep],
            };
            await persistDoc(nextDoc);
            setEpisodeModal(null);
            message.success(`已新增「${title}」`);
        } else if (episodeModal.episodeId) {
            const nextDoc: DramaProjectDoc = {
                ...project.doc,
                episodes: project.doc.episodes.map((ep) =>
                    ep.id === episodeModal.episodeId
                        ? { ...ep, title, description: episodeModal.description.trim() }
                        : ep,
                ),
            };
            await persistDoc(nextDoc);
            setEpisodeModal(null);
            message.success("剧集信息已更新");
        }
    };

    const duplicateEpisode = async (ep: DramaEpisode) => {
        if (!project) return;
        const nextIndex = project.doc.episodes.length + 1;
        const copy: DramaEpisode = {
            ...JSON.parse(JSON.stringify(ep)),
            id: `ep-${nanoid(8)}`,
            index: nextIndex,
            title: `${ep.title}（副本）`,
            downloaded: false,
            updatedAt: Math.floor(Date.now() / 1000),
        };
        await persistDoc({
            ...project.doc,
            episodes: [...project.doc.episodes, copy],
        });
        message.success("已复制剧集");
    };

    const deleteEpisode = async (epId: string) => {
        if (!project) return;
        const remaining = project.doc.episodes
            .filter((ep) => ep.id !== epId)
            .map((ep, idx) => ({ ...ep, index: idx + 1 }));
        await persistDoc({ ...project.doc, episodes: remaining });
        message.success("剧集已删除");
    };

    const downloadEpisodeVideos = async (ep: DramaEpisode) => {
        if (!project) return;
        const completed = ep.shots
            .map((shot, idx) => ({ shot, idx }))
            .filter((entry) => Boolean(entry.shot.video?.url));
        if (!completed.length) {
            message.info("当前剧集还没有已生成的视频");
            return;
        }
        setDownloadingId(ep.id);
        try {
            message.info(`开始下载 ${completed.length} 个视频`);
            for (const { shot, idx } of completed) {
                const blob = await fetch(shot.video!.url).then((r) => r.blob());
                const a = document.createElement("a");
                a.href = URL.createObjectURL(blob);
                a.download = `${ep.title}-分镜${String(idx + 1).padStart(2, "0")}.mp4`;
                a.click();
                URL.revokeObjectURL(a.href);
            }
            if (!ep.downloaded) {
                await persistDoc({
                    ...project.doc,
                    episodes: project.doc.episodes.map((item) =>
                        item.id === ep.id ? { ...item, downloaded: true } : item,
                    ),
                });
            }
        } catch (err) {
            message.error(err instanceof Error ? err.message : "下载视频失败");
        } finally {
            setDownloadingId(null);
        }
    };

    const importFromVaultToProject = async (section: DramaAssetSection, asset: DramaAsset) => {
        if (!project) return;
        const existing = project.doc.library[section] || [];
        if (existing.some((item) => item.name.trim() === asset.name.trim())) {
            message.info(`项目库已存在「${asset.name}」`);
            return;
        }
        const cloned: DramaAsset = {
            ...asset,
            id: `${section}-${nanoid(8)}`,
            sourceId: asset.id,
        };
        await persistDoc({
            ...project.doc,
            library: {
                ...project.doc.library,
                [section]: [...existing, cloned],
            },
        });
        message.success(`已添加「${asset.name}」到项目库`);
    };

    const saveProjectLibraryAsset = async (section: DramaAssetSection, asset: DramaAsset) => {
        if (!project) return;
        const list = project.doc.library[section] || [];
        const exists = list.some((item) => item.id === asset.id);
        const nextList = exists ? list.map((item) => (item.id === asset.id ? asset : item)) : [asset, ...list];
        await persistDoc({
            ...project.doc,
            library: {
                ...project.doc.library,
                [section]: nextList,
            },
        });
        setAssetModal(null);
    };

    const removeProjectLibraryAsset = async (section: DramaAssetSection, id: string) => {
        if (!project) return;
        await persistDoc({
            ...project.doc,
            library: {
                ...project.doc.library,
                [section]: (project.doc.library[section] || []).filter((item) => item.id !== id),
            },
        });
    };

    const handleSettingsSubmit = async (values: {
        title: string;
        description: string;
        creationMode: DramaCreationMode;
        settings: DramaGenSettings;
    }) => {
        if (!project) return;
        setSavingSettings(true);
        try {
            await persistDoc(
                { ...project.doc, settings: values.settings },
                { title: values.title, description: values.description, mode: values.creationMode },
            );
            setSettingsOpen(false);
            message.success("项目设置已保存");
        } finally {
            setSavingSettings(false);
        }
    };

    if (loading) {
        return (
            <main className="flex h-full items-center justify-center">
                <Spin />
            </main>
        );
    }

    if (!project) {
        return (
            <main className="flex h-full flex-col items-center justify-center gap-3">
                <p className="text-sm text-stone-500">未找到该短剧项目</p>
                <Button onClick={() => navigate("/drama")}>返回短剧列表</Button>
            </main>
        );
    }

    const { library, episodes } = project.doc;

    const renderLibraryTab = (section: DramaAssetSection, label: string) => {
        const list = library[section] || [];
        return (
            <section className="space-y-4">
                <div className="flex flex-wrap items-center justify-between gap-2">
                    <span className="text-xs text-stone-500 dark:text-stone-400">
                        共 {list.length} 个{label} · 新建剧集或开启「从项目库匹配」时可自动复用
                    </span>
                    <div className="flex items-center gap-2">
                        <Button size="small" icon={<Database className="size-3.5" />} onClick={() => setVaultOpen(true)}>
                            从总库添加
                        </Button>
                        <Button
                            type="primary"
                            size="small"
                            icon={<Plus className="size-3.5" />}
                            onClick={() => setAssetModal({ section, asset: null })}
                        >
                            新增{label}
                        </Button>
                    </div>
                </div>

                {list.length ? (
                    <div className="grid gap-4 sm:grid-cols-2 lg:grid-cols-3 xl:grid-cols-4">
                        {list.map((asset) => (
                            <div
                                key={asset.id}
                                className="flex flex-col overflow-hidden rounded-2xl border border-stone-200/70 bg-background dark:border-stone-800"
                            >
                                <div className="flex aspect-video items-center justify-center overflow-hidden bg-stone-100 dark:bg-stone-900">
                                    {asset.image?.url ? (
                                        <img
                                            src={asset.image.url}
                                            alt={asset.name}
                                            onClick={() => setPreviewUrl(asset.image!.url)}
                                            className="h-full w-full cursor-zoom-in object-cover object-top"
                                        />
                                    ) : (
                                        <span className="text-xs text-stone-400">暂无参考图</span>
                                    )}
                                </div>
                                <div className="flex flex-1 flex-col p-3.5">
                                    <div className="flex items-center gap-1.5">
                                        <h4 className="truncate text-sm font-semibold text-stone-900 dark:text-stone-100">
                                            {asset.name}
                                        </h4>
                                        {asset.refAudio ? <Tag className="m-0 text-[10px]">音频</Tag> : null}
                                    </div>
                                    <p className="mt-1 line-clamp-2 text-xs text-stone-500 dark:text-stone-400">
                                        {asset.description || "暂无描述"}
                                    </p>
                                    {section === "roles" && asset.voice ? (
                                        <p className="mt-1 line-clamp-1 text-[11px] text-amber-600 dark:text-amber-400">
                                            音色: {asset.voice}
                                        </p>
                                    ) : null}
                                    <div className="mt-auto flex items-center gap-2 pt-3">
                                        <Button
                                            size="small"
                                            className="flex-1"
                                            icon={<Pencil className="size-3.5" />}
                                            onClick={() => setAssetModal({ section, asset })}
                                        >
                                            编辑
                                        </Button>
                                        <Popconfirm
                                            title={`确定删除「${asset.name}」吗？`}
                                            okText="删除"
                                            cancelText="取消"
                                            onConfirm={() => void removeProjectLibraryAsset(section, asset.id)}
                                        >
                                            <Button size="small" danger icon={<Trash2 className="size-3.5" />} />
                                        </Popconfirm>
                                    </div>
                                </div>
                            </div>
                        ))}
                    </div>
                ) : (
                    <div className="rounded-2xl border border-dashed border-stone-200 py-14 text-center text-xs text-stone-400 dark:border-stone-800">
                        暂无项目{label}，可点击「新增{label}」或从「总角色场景库」添加
                    </div>
                )}
            </section>
        );
    };

    return (
        <main className="thin-scrollbar h-full overflow-y-auto bg-transparent">
            <div className="mx-auto w-full max-w-[1440px] space-y-5 px-5 pb-20 pt-5 sm:px-8">
                <div className="flex flex-wrap items-center justify-between gap-3">
                    <div className="flex flex-wrap items-center gap-2 text-xs text-stone-500 dark:text-stone-400">
                        <Button size="small" icon={<ArrowLeft className="size-3.5" />} onClick={() => navigate("/drama")}>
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
                        <span className="text-sm font-semibold text-stone-950 dark:text-stone-50">{project.title}</span>
                        <Tag color={project.mode === "multi_grid" ? "purple" : "green"} className="m-0 text-[11px]">
                            {project.mode === "multi_grid" ? "多宫格+多图参考" : "多图参考图生视频"}
                        </Tag>
                    </div>
                    <Button size="small" icon={<Settings className="size-3.5" />} onClick={() => setSettingsOpen(true)}>
                        项目设置
                    </Button>
                </div>

                <div className="flex flex-wrap items-center gap-2">
                    {(
                        [
                            ["episodes", "剧集管理", Film, episodes.length],
                            ["roles", "项目角色库", User, library.roles.length],
                            ["scenes", "项目场景库", MapIcon, library.scenes.length],
                            ["items", "项目物品库", Package, library.items.length],
                        ] as const
                    ).map(([key, label, Icon, count]) => {
                        const active = activeTab === key;
                        return (
                            <Button
                                key={key}
                                type={active ? "primary" : "default"}
                                icon={<Icon className="size-3.5" />}
                                onClick={() => setActiveTab(key)}
                            >
                                {label} ({count})
                            </Button>
                        );
                    })}
                    <Button icon={<Database className="size-3.5" />} onClick={() => setVaultOpen(true)}>
                        总角色场景库
                    </Button>
                </div>

                {activeTab === "episodes" ? (
                    <section className="space-y-4">
                        <div className="flex items-center gap-2">
                            {(
                                [
                                    ["all", "全部"],
                                    ["undownloaded", "未下载"],
                                    ["downloaded", "已下载"],
                                ] as const
                            ).map(([k, label]) => (
                                <button
                                    key={k}
                                    type="button"
                                    onClick={() => setFilter(k)}
                                    className={cn(
                                        "cursor-pointer rounded-full px-3 py-1 text-xs font-medium transition",
                                        filter === k
                                            ? "bg-amber-500/20 text-amber-700 dark:text-amber-300"
                                            : "bg-stone-100 text-stone-500 hover:text-stone-800 dark:bg-stone-900 dark:text-stone-400",
                                    )}
                                >
                                    {label}
                                </button>
                            ))}
                        </div>

                        <div className="space-y-3">
                            {filteredEpisodes.map((ep) => {
                                const imgCount = ep.shots.filter((s) => Boolean(s.storyboardImage?.url)).length;
                                const vidCount = ep.shots.filter((s) => Boolean(s.video?.url)).length;
                                const stageLabel = ep.step === 3 ? "分镜阶段" : ep.step === 2 ? "角色场景" : "待制作";
                                const stageColor = ep.step === 3 ? "blue" : ep.step === 2 ? "orange" : "default";

                                return (
                                    <div
                                        key={ep.id}
                                        onClick={() => navigate(`/drama/${project.id}/episodes/${ep.id}`)}
                                        className="flex flex-wrap items-center justify-between gap-3 rounded-2xl border border-stone-200/70 bg-background px-4 py-3.5 transition hover:border-amber-500/50 dark:border-stone-800 cursor-pointer"
                                    >
                                        <div className="flex min-w-0 items-center gap-3.5">
                                            <span className="flex size-10 shrink-0 items-center justify-center rounded-xl bg-amber-500/15 text-amber-600 dark:text-amber-400">
                                                <Play className="size-4" />
                                            </span>
                                            <div className="min-w-0">
                                                <div className="flex flex-wrap items-center gap-2">
                                                    <span className="truncate text-sm font-semibold text-stone-900 dark:text-stone-100">
                                                        第{ep.index}集 - {ep.title}
                                                    </span>
                                                    <Tag color={stageColor} className="m-0 text-[10px]">
                                                        {stageLabel}
                                                    </Tag>
                                                    {ep.downloaded ? (
                                                        <Tag color="green" className="m-0 text-[10px]">
                                                            已下载
                                                        </Tag>
                                                    ) : null}
                                                </div>
                                                <div className="mt-1 flex flex-wrap items-center gap-2 text-xs text-stone-400 dark:text-stone-500">
                                                    <span>
                                                        角色 {ep.roles.length} · 场景 {ep.scenes.length} · 物品 {ep.items.length}
                                                    </span>
                                                    {ep.shots.length ? (
                                                        <span>
                                                            · 图 {imgCount}/{ep.shots.length} · 视频 {vidCount}/{ep.shots.length}
                                                        </span>
                                                    ) : null}
                                                </div>
                                            </div>
                                        </div>

                                        <div className="flex items-center gap-1.5" onClick={(e) => e.stopPropagation()}>
                                            <Button
                                                size="small"
                                                icon={<Download className="size-3.5" />}
                                                loading={downloadingId === ep.id}
                                                disabled={vidCount === 0}
                                                onClick={() => void downloadEpisodeVideos(ep)}
                                            >
                                                下载
                                            </Button>
                                            <Button
                                                size="small"
                                                type="text"
                                                icon={<Pencil className="size-3.5" />}
                                                onClick={() =>
                                                    setEpisodeModal({
                                                        mode: "edit",
                                                        episodeId: ep.id,
                                                        title: ep.title,
                                                        description: ep.description,
                                                    })
                                                }
                                            />
                                            <Dropdown
                                                trigger={["click"]}
                                                menu={{
                                                    items: [
                                                        {
                                                            key: "dup",
                                                            icon: <Copy className="size-3.5" />,
                                                            label: "复制剧集",
                                                            onClick: () => void duplicateEpisode(ep),
                                                        },
                                                        {
                                                            key: "del",
                                                            danger: true,
                                                            icon: <Trash2 className="size-3.5" />,
                                                            label: "删除剧集",
                                                            onClick: () => {
                                                                Modal.confirm({
                                                                    title: `确定删除「第${ep.index}集 - ${ep.title}」吗？`,
                                                                    okText: "删除",
                                                                    okButtonProps: { danger: true },
                                                                    cancelText: "取消",
                                                                    onOk: () => deleteEpisode(ep.id),
                                                                });
                                                            },
                                                        },
                                                    ],
                                                }}
                                            >
                                                <Button size="small" type="text" icon={<MoreHorizontal className="size-4" />} />
                                            </Dropdown>
                                        </div>
                                    </div>
                                );
                            })}

                            <button
                                type="button"
                                onClick={openCreateEpisode}
                                className="flex w-full cursor-pointer items-center justify-center gap-1.5 rounded-2xl border border-dashed border-amber-500/45 bg-amber-500/5 py-4 text-sm font-medium text-amber-700 transition hover:border-amber-500 hover:bg-amber-500/10 dark:text-amber-300"
                            >
                                <Plus className="size-4" />
                                新增剧集
                            </button>
                        </div>
                    </section>
                ) : activeTab === "roles" ? (
                    renderLibraryTab("roles", "角色")
                ) : activeTab === "scenes" ? (
                    renderLibraryTab("scenes", "场景")
                ) : (
                    renderLibraryTab("items", "物品")
                )}
            </div>

            <Modal
                open={Boolean(episodeModal)}
                title={episodeModal?.mode === "create" ? "新增剧集" : "编辑剧集"}
                onCancel={() => setEpisodeModal(null)}
                destroyOnHidden
                footer={[
                    <Button key="cancel" onClick={() => setEpisodeModal(null)}>
                        取消
                    </Button>,
                    <Button key="save" type="primary" onClick={() => void commitEpisodeModal()}>
                        保存
                    </Button>,
                ]}
            >
                {episodeModal ? (
                    <div className="space-y-3 pt-2">
                        <label className="block space-y-1 text-xs font-medium text-stone-700 dark:text-stone-300">
                            <span>剧集名称</span>
                            <Input
                                value={episodeModal.title}
                                placeholder="例如：第一集"
                                onChange={(e) => setEpisodeModal({ ...episodeModal, title: e.target.value })}
                                onPressEnter={() => void commitEpisodeModal()}
                            />
                        </label>
                        <label className="block space-y-1 text-xs font-medium text-stone-700 dark:text-stone-300">
                            <span>剧集描述（可选）</span>
                            <Input.TextArea
                                rows={3}
                                value={episodeModal.description}
                                placeholder="输入本集剧情梗概或备注"
                                onChange={(e) => setEpisodeModal({ ...episodeModal, description: e.target.value })}
                            />
                        </label>
                    </div>
                ) : null}
            </Modal>

            <GlobalVaultDrawer
                open={vaultOpen}
                vault={vault}
                projectLibrary={library}
                onClose={() => setVaultOpen(false)}
                onUpdateVault={(next) => void handleUpdateVault(next)}
                onImportToProject={(section, asset) => void importFromVaultToProject(section, asset)}
                onPreviewImage={setPreviewUrl}
            />

            {assetModal ? (
                <DramaAssetEditModal
                    open
                    section={assetModal.section}
                    initial={assetModal.asset}
                    onCancel={() => setAssetModal(null)}
                    onSave={(asset) => void saveProjectLibraryAsset(assetModal.section, asset)}
                    onPreviewImage={setPreviewUrl}
                />
            ) : null}

            <DramaProjectModal
                open={settingsOpen}
                mode="edit"
                config={config}
                initial={{
                    title: project.title,
                    description: project.description,
                    creationMode: project.mode,
                    settings: project.doc.settings,
                }}
                loading={savingSettings}
                onCancel={() => setSettingsOpen(false)}
                onSubmit={(values) => void handleSettingsSubmit(values)}
            />

            <Modal open={Boolean(previewUrl)} footer={null} width={880} onCancel={() => setPreviewUrl("")} destroyOnHidden styles={{ body: { padding: 0 } }}>
                {previewUrl ? <img src={previewUrl} alt="" className="max-h-[80vh] w-full object-contain" /> : null}
            </Modal>
        </main>
    );
}
