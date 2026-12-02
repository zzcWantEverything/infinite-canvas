import { useCallback, useEffect, useMemo, useState } from "react";
import { App, Button, Popconfirm, Spin, Tag } from "antd";
import { Activity, Clock, Film, Layers, Pencil, Plus, Trash2 } from "lucide-react";
import { useNavigate } from "react-router-dom";

import { formatRelativeTime } from "@/config/drama-styles";
import { DramaProjectModal } from "@/pages/drama/components/project-modal";
import {
    createDramaProject,
    createEmptyProjectDoc,
    deleteDramaProject,
    getDramaProject,
    listDramaProjects,
    updateDramaProject,
} from "@/services/api/drama";
import { useEffectiveConfig } from "@/stores/use-config-store";
import { useUserStore } from "@/stores/use-user-store";
import type { DramaCreationMode, DramaGenSettings, DramaProjectRecord, DramaProjectSummary } from "@/types/drama";

export default function DramaDashboardPage() {
    const { message } = App.useApp();
    const navigate = useNavigate();
    const config = useEffectiveConfig();
    const token = useUserStore((state) => state.session?.token || "");

    const [projects, setProjects] = useState<DramaProjectSummary[]>([]);
    const [loading, setLoading] = useState(true);
    const [modalOpen, setModalOpen] = useState(false);
    const [modalMode, setModalMode] = useState<"create" | "edit">("create");
    const [editingRecord, setEditingRecord] = useState<DramaProjectRecord | null>(null);
    const [submitting, setSubmitting] = useState(false);

    const loadProjects = useCallback(async () => {
        if (!token) return;
        setLoading(true);
        try {
            const list = await listDramaProjects();
            setProjects(list);
        } catch (err) {
            message.error(err instanceof Error ? err.message : "加载短剧项目失败");
        } finally {
            setLoading(false);
        }
    }, [token, message]);

    useEffect(() => {
        void loadProjects();
    }, [loadProjects]);

    const totalEpisodes = useMemo(
        () => projects.reduce((sum, item) => sum + (item.episode_count || 0), 0),
        [projects],
    );

    const activeProjects = useMemo(() => {
        const sevenDaysAgo = Math.floor(Date.now() / 1000) - 7 * 86400;
        return projects.filter((item) => item.updated_at >= sevenDaysAgo || item.episode_count > 0).length;
    }, [projects]);

    const openCreate = () => {
        setModalMode("create");
        setEditingRecord(null);
        setModalOpen(true);
    };

    const openEdit = async (summary: DramaProjectSummary) => {
        try {
            const full = await getDramaProject(summary.id, config);
            setModalMode("edit");
            setEditingRecord(full);
            setModalOpen(true);
        } catch (err) {
            message.error(err instanceof Error ? err.message : "读取项目配置失败");
        }
    };

    const handleModalSubmit = async (values: {
        title: string;
        description: string;
        creationMode: DramaCreationMode;
        settings: DramaGenSettings;
    }) => {
        setSubmitting(true);
        try {
            if (modalMode === "create") {
                const doc = createEmptyProjectDoc(values.settings);
                const created = await createDramaProject({
                    title: values.title,
                    description: values.description,
                    mode: values.creationMode,
                    doc,
                });
                setModalOpen(false);
                message.success("项目创建成功");
                navigate(`/drama/${created.id}`);
            } else if (editingRecord) {
                const nextDoc = {
                    ...editingRecord.doc,
                    settings: values.settings,
                };
                await updateDramaProject(editingRecord.id, {
                    title: values.title,
                    description: values.description,
                    mode: values.creationMode,
                    doc: nextDoc,
                    episodeCount: nextDoc.episodes.length,
                });
                setModalOpen(false);
                message.success("项目已更新");
                await loadProjects();
            }
        } catch (err) {
            message.error(err instanceof Error ? err.message : "保存项目失败");
        } finally {
            setSubmitting(false);
        }
    };

    const handleDelete = async (id: string) => {
        try {
            await deleteDramaProject(id);
            setProjects((prev) => prev.filter((item) => item.id !== id));
            message.success("项目已删除");
        } catch (err) {
            message.error(err instanceof Error ? err.message : "删除项目失败");
        }
    };

    return (
        <main className="thin-scrollbar h-full overflow-y-auto bg-transparent">
            <div className="mx-auto w-full max-w-[1440px] space-y-6 px-5 pb-20 pt-6 sm:px-8">
                <header className="flex flex-wrap items-center justify-between gap-3">
                    <div>
                        <h1 className="text-2xl font-semibold tracking-tight text-stone-950 dark:text-stone-50">我的项目</h1>
                        <p className="mt-1 text-xs text-stone-500 dark:text-stone-400">创建和管理你的短剧项目</p>
                    </div>
                    <Button type="primary" icon={<Plus className="size-4" />} onClick={openCreate}>
                        新建项目
                    </Button>
                </header>

                <section className="grid gap-4 sm:grid-cols-3">
                    <div className="rounded-2xl border border-stone-200/70 bg-background p-4 dark:border-stone-800">
                        <div className="flex items-center gap-2 text-xs text-stone-500 dark:text-stone-400">
                            <span className="flex size-7 items-center justify-center rounded-lg bg-amber-500/15 text-amber-600 dark:text-amber-400">
                                <Film className="size-4" />
                            </span>
                            <span>项目总数</span>
                        </div>
                        <div className="mt-3 flex items-baseline gap-1.5">
                            <span className="text-2xl font-bold tabular-nums text-stone-950 dark:text-stone-50">
                                {projects.length}
                            </span>
                            <span className="text-xs text-stone-400">个项目</span>
                        </div>
                    </div>

                    <div className="rounded-2xl border border-stone-200/70 bg-background p-4 dark:border-stone-800">
                        <div className="flex items-center gap-2 text-xs text-stone-500 dark:text-stone-400">
                            <span className="flex size-7 items-center justify-center rounded-lg bg-violet-500/15 text-violet-600 dark:text-violet-400">
                                <Layers className="size-4" />
                            </span>
                            <span>总集数</span>
                        </div>
                        <div className="mt-3 flex items-baseline gap-1.5">
                            <span className="text-2xl font-bold tabular-nums text-stone-950 dark:text-stone-50">
                                {totalEpisodes}
                            </span>
                            <span className="text-xs text-stone-400">集</span>
                        </div>
                    </div>

                    <div className="rounded-2xl border border-stone-200/70 bg-background p-4 dark:border-stone-800">
                        <div className="flex items-center gap-2 text-xs text-stone-500 dark:text-stone-400">
                            <span className="flex size-7 items-center justify-center rounded-lg bg-sky-500/15 text-sky-600 dark:text-sky-400">
                                <Activity className="size-4" />
                            </span>
                            <span>创作活跃度</span>
                        </div>
                        <div className="mt-3 flex items-baseline gap-1.5">
                            <span className="text-2xl font-bold tabular-nums text-stone-950 dark:text-stone-50">
                                {activeProjects}
                            </span>
                            <span className="text-xs text-stone-400">个活跃项目</span>
                        </div>
                    </div>
                </section>

                {loading ? (
                    <div className="flex min-h-[260px] items-center justify-center">
                        <Spin />
                    </div>
                ) : (
                    <section className="grid gap-4 sm:grid-cols-2 lg:grid-cols-3 xl:grid-cols-4">
                        <button
                            type="button"
                            onClick={openCreate}
                            className="flex min-h-[196px] cursor-pointer flex-col items-center justify-center gap-2.5 rounded-2xl border border-dashed border-amber-500/50 bg-amber-500/5 p-6 text-center transition hover:border-amber-500 hover:bg-amber-500/10"
                        >
                            <span className="flex size-11 items-center justify-center rounded-xl bg-amber-500/20 text-amber-600 dark:text-amber-400">
                                <Plus className="size-5" />
                            </span>
                            <span className="text-sm font-semibold text-stone-900 dark:text-stone-100">新建项目</span>
                            <span className="text-xs text-stone-500 dark:text-stone-400">开始你的创作之旅</span>
                        </button>

                        {projects.map((project) => (
                            <div
                                key={project.id}
                                onClick={() => navigate(`/drama/${project.id}`)}
                                className="group relative flex min-h-[196px] cursor-pointer flex-col justify-between rounded-2xl border border-stone-200/70 bg-background p-5 transition hover:border-amber-500/50 hover:shadow-sm dark:border-stone-800"
                            >
                                <div>
                                    <div className="flex items-start justify-between gap-2">
                                        <span className="flex size-9 items-center justify-center rounded-xl bg-stone-100 text-stone-600 dark:bg-stone-800 dark:text-stone-300">
                                            <Film className="size-4" />
                                        </span>
                                        <Tag
                                            color={project.mode === "multi_grid" ? "purple" : "green"}
                                            className="m-0 text-[11px]"
                                        >
                                            {project.mode === "multi_grid" ? "多宫格+多图参考" : "多图参考图生视频"}
                                        </Tag>
                                    </div>
                                    <h3 className="mt-4 truncate text-base font-semibold text-stone-950 dark:text-stone-50">
                                        {project.title}
                                    </h3>
                                    <p className="mt-1 line-clamp-2 text-xs text-stone-500 dark:text-stone-400">
                                        {project.description || "暂无描述"}
                                    </p>
                                </div>

                                <div className="mt-4 flex items-center justify-between gap-2 border-t border-stone-200/60 pt-3 text-xs text-stone-500 dark:border-stone-800 dark:text-stone-400">
                                    <span>{project.episode_count} 集</span>
                                    <div className="flex items-center gap-2">
                                        <span className="flex items-center gap-1 text-[11px] text-amber-600 dark:text-amber-400">
                                            <Clock className="size-3" />
                                            {formatRelativeTime(project.updated_at)}
                                        </span>
                                        <div
                                            className="flex items-center gap-0.5 opacity-0 transition-opacity group-hover:opacity-100"
                                            onClick={(e) => e.stopPropagation()}
                                        >
                                            <Button
                                                size="small"
                                                type="text"
                                                icon={<Pencil className="size-3.5" />}
                                                onClick={() => void openEdit(project)}
                                            />
                                            <Popconfirm
                                                title={`确定删除「${project.title}」吗？`}
                                                okText="删除"
                                                cancelText="取消"
                                                onConfirm={() => void handleDelete(project.id)}
                                            >
                                                <Button size="small" type="text" danger icon={<Trash2 className="size-3.5" />} />
                                            </Popconfirm>
                                        </div>
                                    </div>
                                </div>
                            </div>
                        ))}
                    </section>
                )}
            </div>

            <DramaProjectModal
                open={modalOpen}
                mode={modalMode}
                config={config}
                initial={
                    editingRecord
                        ? {
                              title: editingRecord.title,
                              description: editingRecord.description,
                              creationMode: editingRecord.mode,
                              settings: editingRecord.doc.settings,
                          }
                        : undefined
                }
                loading={submitting}
                onCancel={() => setModalOpen(false)}
                onSubmit={(values) => void handleModalSubmit(values)}
            />
        </main>
    );
}
