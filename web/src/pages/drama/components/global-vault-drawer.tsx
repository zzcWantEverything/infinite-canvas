import { useMemo, useRef, useState } from "react";
import { App, Button, Drawer, Input, Popconfirm, Tabs, Tag } from "antd";
import { Check, Map as MapIcon, Music, Package, Pencil, Plus, Search, Trash2, Upload, User } from "lucide-react";
import { nanoid } from "nanoid";

import { DramaAssetEditModal } from "@/pages/drama/components/asset-edit-modal";
import { DRAMA_REF_AUDIO_MAX_SECONDS, validateAndUploadAudioFile } from "@/services/api/drama";
import { uploadMediaFile } from "@/services/file-storage";
import type { DramaAsset, DramaAssetSection, DramaAudioRef, DramaGlobalVaultDoc, DramaMedia } from "@/types/drama";

type GlobalVaultDrawerProps = {
    open: boolean;
    vault: DramaGlobalVaultDoc;
    projectLibrary?: { roles: DramaAsset[]; scenes: DramaAsset[]; items: DramaAsset[] };
    onClose: () => void;
    onUpdateVault: (next: DramaGlobalVaultDoc) => void;
    onImportToProject?: (section: DramaAssetSection, asset: DramaAsset) => void;
    onPreviewImage?: (url: string) => void;
};

const SECTION_LABELS: Record<DramaAssetSection, string> = {
    roles: "角色",
    scenes: "场景",
    items: "物品",
};

export function GlobalVaultDrawer({
    open,
    vault,
    projectLibrary,
    onClose,
    onUpdateVault,
    onImportToProject,
    onPreviewImage,
}: GlobalVaultDrawerProps) {
    const { message } = App.useApp();
    const imgInputRef = useRef<HTMLInputElement>(null);
    const audioInputRef = useRef<HTMLInputElement>(null);

    const [activeSection, setActiveSection] = useState<DramaAssetSection>("roles");
    const [keyword, setKeyword] = useState("");
    const [newName, setNewName] = useState("");
    const [newDesc, setNewDesc] = useState("");
    const [newVoice, setNewVoice] = useState("");
    const [newImage, setNewImage] = useState<DramaMedia | undefined>(undefined);
    const [newAudio, setNewAudio] = useState<DramaAudioRef | undefined>(undefined);
    const [uploading, setUploading] = useState(false);
    const [editing, setEditing] = useState<{ section: DramaAssetSection; asset: DramaAsset } | null>(null);

    const list = vault[activeSection] || [];
    const filteredList = useMemo(() => {
        const q = keyword.trim().toLowerCase();
        if (!q) return list;
        return list.filter((item) => [item.name, item.description, item.voice || ""].join(" ").toLowerCase().includes(q));
    }, [list, keyword]);

    const projectNames = useMemo(() => {
        return new Set((projectLibrary?.[activeSection] || []).map((item) => item.name.trim()));
    }, [projectLibrary, activeSection]);

    const handleUploadImage = async (file: File | null) => {
        if (!file) return;
        if (!file.type.startsWith("image/")) {
            message.warning("请选择图片文件");
            return;
        }
        setUploading(true);
        try {
            const media = await uploadMediaFile(file, "image");
            setNewImage({ url: media.url, storageKey: media.storageKey });
        } catch (err) {
            message.error(err instanceof Error ? err.message : "图片上传失败");
        } finally {
            setUploading(false);
        }
    };

    const handleUploadAudio = async (file: File | null) => {
        if (!file) return;
        setUploading(true);
        try {
            const audio = await validateAndUploadAudioFile(file);
            setNewAudio(audio);
        } catch (err) {
            message.error(err instanceof Error ? err.message : "音频上传失败");
        } finally {
            setUploading(false);
        }
    };

    const handleAdd = () => {
        const name = newName.trim();
        if (!name) {
            message.warning(`${SECTION_LABELS[activeSection]}名称不能为空`);
            return;
        }
        const entry: DramaAsset = {
            id: `${activeSection}-${nanoid(8)}`,
            name,
            description: newDesc.trim(),
            ...(activeSection === "roles" && newVoice.trim() ? { voice: newVoice.trim() } : {}),
            ...(newImage ? { image: newImage } : {}),
            ...(activeSection === "roles" && newAudio ? { refAudio: newAudio } : {}),
        };
        onUpdateVault({
            ...vault,
            [activeSection]: [entry, ...(vault[activeSection] || [])],
        });
        setNewName("");
        setNewDesc("");
        setNewVoice("");
        setNewImage(undefined);
        setNewAudio(undefined);
        message.success(`已添加到总${SECTION_LABELS[activeSection]}库`);
    };

    const handleDelete = (section: DramaAssetSection, id: string) => {
        onUpdateVault({
            ...vault,
            [section]: (vault[section] || []).filter((item) => item.id !== id),
        });
    };

    const handleSaveEdited = (updated: DramaAsset) => {
        if (!editing) return;
        onUpdateVault({
            ...vault,
            [editing.section]: (vault[editing.section] || []).map((item) => (item.id === updated.id ? updated : item)),
        });
        setEditing(null);
    };

    const label = SECTION_LABELS[activeSection];

    return (
        <>
            <Drawer title="总角色场景库" open={open} onClose={onClose} size={580} destroyOnHidden>
                <Tabs
                    activeKey={activeSection}
                    onChange={(k) => {
                        setActiveSection(k as DramaAssetSection);
                        setKeyword("");
                    }}
                    items={[
                        {
                            key: "roles",
                            label: (
                                <span className="flex items-center gap-1.5">
                                    <User className="size-3.5" />
                                    角色库 ({vault.roles.length})
                                </span>
                            ),
                        },
                        {
                            key: "scenes",
                            label: (
                                <span className="flex items-center gap-1.5">
                                    <MapIcon className="size-3.5" />
                                    场景库 ({vault.scenes.length})
                                </span>
                            ),
                        },
                        {
                            key: "items",
                            label: (
                                <span className="flex items-center gap-1.5">
                                    <Package className="size-3.5" />
                                    物品库 ({vault.items.length})
                                </span>
                            ),
                        },
                    ]}
                />

                <div className="space-y-4">
                    <div className="space-y-3 rounded-xl border border-stone-200/80 bg-stone-50/70 p-3.5 dark:border-stone-800 dark:bg-stone-900/40">
                        <div className="flex items-center gap-3">
                            <button
                                type="button"
                                onClick={() => imgInputRef.current?.click()}
                                className="flex size-20 shrink-0 cursor-pointer flex-col items-center justify-center overflow-hidden rounded-xl border border-dashed border-stone-300 bg-background text-[10px] text-stone-400 transition hover:border-stone-400 dark:border-stone-700"
                            >
                                {newImage?.url ? (
                                    <img src={newImage.url} alt="" className="h-full w-full object-cover" />
                                ) : (
                                    <>
                                        <Upload className="mb-1 size-4" />
                                        <span>上传{label}图</span>
                                    </>
                                )}
                            </button>
                            <div className="min-w-0 flex-1 space-y-2">
                                <Input
                                    value={newName}
                                    placeholder={`${label}名称`}
                                    onChange={(e) => setNewName(e.target.value)}
                                />
                                <Input
                                    value={newDesc}
                                    placeholder={`${label}描述词（可选）`}
                                    onChange={(e) => setNewDesc(e.target.value)}
                                />
                            </div>
                        </div>

                        {activeSection === "roles" ? (
                            <div className="flex flex-wrap items-center gap-2">
                                <Input
                                    className="min-w-[200px] flex-1"
                                    value={newVoice}
                                    placeholder="角色性格/音色描述（可选）"
                                    onChange={(e) => setNewVoice(e.target.value)}
                                />
                                <Button size="small" icon={<Music className="size-3.5" />} onClick={() => audioInputRef.current?.click()}>
                                    {newAudio ? `${newAudio.name.slice(0, 12)}` : `参考音频 (≤${DRAMA_REF_AUDIO_MAX_SECONDS}s)`}
                                </Button>
                            </div>
                        ) : null}

                        <div className="flex justify-end">
                            <Button type="primary" size="small" icon={<Plus className="size-3.5" />} loading={uploading} onClick={handleAdd}>
                                添加{label}
                            </Button>
                        </div>
                    </div>

                    <div className="flex items-center justify-between gap-2">
                        <span className="text-xs font-medium text-stone-500 dark:text-stone-400">
                            所有项目{label}集合 ({filteredList.length})
                        </span>
                        <Input
                            allowClear
                            size="small"
                            className="!w-48"
                            prefix={<Search className="size-3 text-stone-400" />}
                            placeholder={`搜索${label}`}
                            value={keyword}
                            onChange={(e) => setKeyword(e.target.value)}
                        />
                    </div>

                    <div className="space-y-2.5">
                        {filteredList.map((asset) => {
                            const existsInProject = projectNames.has(asset.name.trim());
                            return (
                                <div
                                    key={asset.id}
                                    className="flex items-center gap-3 rounded-xl border border-stone-200/70 bg-background p-2.5 dark:border-stone-800"
                                >
                                    <div className="flex size-16 shrink-0 items-center justify-center overflow-hidden rounded-lg bg-stone-100 dark:bg-stone-900">
                                        {asset.image?.url ? (
                                            <img
                                                src={asset.image.url}
                                                alt={asset.name}
                                                className="h-full w-full cursor-zoom-in object-cover object-top"
                                                onClick={() => onPreviewImage?.(asset.image!.url)}
                                            />
                                        ) : (
                                            <span className="text-[10px] text-stone-400">无图</span>
                                        )}
                                    </div>
                                    <div className="min-w-0 flex-1">
                                        <div className="flex items-center gap-1.5">
                                            <span className="truncate text-sm font-medium text-stone-900 dark:text-stone-100">{asset.name}</span>
                                            {asset.refAudio ? <Tag className="m-0 text-[10px]">音频</Tag> : null}
                                        </div>
                                        <p className="mt-0.5 line-clamp-2 text-xs text-stone-500 dark:text-stone-400">
                                            {asset.description || "暂无描述"}
                                        </p>
                                        {asset.voice ? (
                                            <p className="mt-0.5 truncate text-[11px] text-amber-600 dark:text-amber-400">
                                                音色: {asset.voice}
                                            </p>
                                        ) : null}
                                    </div>
                                    <div className="flex shrink-0 items-center gap-1">
                                        {onImportToProject ? (
                                            <Button
                                                size="small"
                                                type={existsInProject ? "default" : "primary"}
                                                disabled={existsInProject}
                                                icon={existsInProject ? <Check className="size-3" /> : <Plus className="size-3" />}
                                                onClick={() => onImportToProject(activeSection, asset)}
                                            >
                                                {existsInProject ? "已在项目" : "添加"}
                                            </Button>
                                        ) : null}
                                        <Button
                                            size="small"
                                            type="text"
                                            icon={<Pencil className="size-3.5" />}
                                            onClick={() => setEditing({ section: activeSection, asset })}
                                        />
                                        <Popconfirm
                                            title={`确定删除「${asset.name}」吗？`}
                                            okText="删除"
                                            cancelText="取消"
                                            onConfirm={() => handleDelete(activeSection, asset.id)}
                                        >
                                            <Button size="small" type="text" danger icon={<Trash2 className="size-3.5" />} />
                                        </Popconfirm>
                                    </div>
                                </div>
                            );
                        })}
                        {!filteredList.length ? (
                            <div className="rounded-xl border border-dashed border-stone-200 py-10 text-center text-xs text-stone-400 dark:border-stone-800">
                                暂无{label}数据，可在上方快速添加
                            </div>
                        ) : null}
                    </div>
                </div>
            </Drawer>

            <input
                ref={imgInputRef}
                type="file"
                accept="image/*"
                className="hidden"
                onChange={(e) => {
                    void handleUploadImage(e.target.files?.[0] ?? null);
                    e.target.value = "";
                }}
            />
            <input
                ref={audioInputRef}
                type="file"
                accept="audio/*"
                className="hidden"
                onChange={(e) => {
                    void handleUploadAudio(e.target.files?.[0] ?? null);
                    e.target.value = "";
                }}
            />

            {editing ? (
                <DramaAssetEditModal
                    open
                    section={editing.section}
                    initial={editing.asset}
                    onCancel={() => setEditing(null)}
                    onSave={handleSaveEdited}
                    onPreviewImage={onPreviewImage}
                />
            ) : null}
        </>
    );
}
