import { useEffect, useRef, useState } from "react";
import { App, Button, Input, Modal } from "antd";
import { ImagePlus, Library, Music, Trash2, Upload, ZoomIn } from "lucide-react";
import { nanoid } from "nanoid";

import { AssetPickerModal, type InsertAssetPayload } from "@/components/canvas/asset-picker-modal";
import { DRAMA_REF_AUDIO_MAX_SECONDS, validateAndUploadAudioFile } from "@/services/api/drama";
import { uploadMediaFile } from "@/services/file-storage";
import type { DramaAsset, DramaAssetSection, DramaAudioRef, DramaMedia } from "@/types/drama";

type DramaAssetEditModalProps = {
    open: boolean;
    section: DramaAssetSection;
    initial?: DramaAsset | null;
    onCancel: () => void;
    onSave: (asset: DramaAsset) => void;
    onPreviewImage?: (url: string) => void;
};

const SECTION_TITLES: Record<DramaAssetSection, string> = {
    roles: "角色",
    scenes: "场景",
    items: "物品",
};

export function DramaAssetEditModal({
    open,
    section,
    initial,
    onCancel,
    onSave,
    onPreviewImage,
}: DramaAssetEditModalProps) {
    const { message } = App.useApp();
    const imageInputRef = useRef<HTMLInputElement>(null);
    const padInputRef = useRef<HTMLInputElement>(null);
    const audioInputRef = useRef<HTMLInputElement>(null);

    const [name, setName] = useState("");
    const [description, setDescription] = useState("");
    const [voice, setVoice] = useState("");
    const [image, setImage] = useState<DramaMedia | undefined>(undefined);
    const [padImage, setPadImage] = useState<DramaMedia | undefined>(undefined);
    const [refAudio, setRefAudio] = useState<DramaAudioRef | undefined>(undefined);
    const [libraryOpen, setLibraryOpen] = useState(false);
    const [uploading, setUploading] = useState(false);

    useEffect(() => {
        if (!open) return;
        setName(initial?.name ?? "");
        setDescription(initial?.description ?? "");
        setVoice(initial?.voice ?? "");
        setImage(initial?.image);
        setPadImage(initial?.padImage);
        setRefAudio(initial?.refAudio);
    }, [open, initial]);

    const uploadImageFile = async (file: File | null, kind: "main" | "pad") => {
        if (!file) return;
        if (!file.type.startsWith("image/")) {
            message.warning("请选择图片文件");
            return;
        }
        setUploading(true);
        try {
            const media = await uploadMediaFile(file, "image");
            const entry = { url: media.url, storageKey: media.storageKey };
            if (kind === "main") setImage(entry);
            else setPadImage(entry);
        } catch (err) {
            message.error(err instanceof Error ? err.message : "图片上传失败");
        } finally {
            setUploading(false);
        }
    };

    const uploadAudioFile = async (file: File | null) => {
        if (!file) return;
        setUploading(true);
        try {
            const audio = await validateAndUploadAudioFile(file);
            setRefAudio(audio);
            message.success("参考音频已上传");
        } catch (err) {
            message.error(err instanceof Error ? err.message : "音频上传失败");
        } finally {
            setUploading(false);
        }
    };

    const handleCommit = () => {
        const trimmedName = name.trim();
        if (!trimmedName) {
            message.warning(`${SECTION_TITLES[section]}名称不能为空`);
            return;
        }
        onSave({
            id: initial?.id || `${section}-${nanoid(8)}`,
            name: trimmedName,
            description: description.trim(),
            ...(section === "roles" ? { voice: voice.trim() } : {}),
            ...(image ? { image } : {}),
            ...(padImage ? { padImage } : {}),
            ...(section === "roles" && refAudio ? { refAudio } : {}),
            ...(initial?.sourceId ? { sourceId: initial.sourceId } : {}),
        });
    };

    const label = SECTION_TITLES[section];

    return (
        <>
            <Modal
                open={open}
                title={`${initial ? "编辑" : "新增"}${label}`}
                width={600}
                onCancel={onCancel}
                destroyOnHidden
                footer={[
                    <Button key="cancel" onClick={onCancel}>
                        取消
                    </Button>,
                    <Button key="save" type="primary" loading={uploading} onClick={handleCommit}>
                        保存
                    </Button>,
                ]}
            >
                <div className="space-y-4 pt-2">
                    <div className="grid gap-4 sm:grid-cols-2">
                        <div className="space-y-2">
                            <div className="text-xs font-medium text-stone-700 dark:text-stone-300">{label}参考图</div>
                            <div className="relative flex aspect-video items-center justify-center overflow-hidden rounded-xl border border-stone-200/80 bg-stone-100/70 dark:border-stone-800 dark:bg-stone-900/60">
                                {image?.url ? (
                                    <>
                                        <img
                                            src={image.url}
                                            alt={name || label}
                                            className="h-full w-full cursor-zoom-in object-contain"
                                            onClick={() => onPreviewImage?.(image.url)}
                                        />
                                        {onPreviewImage ? (
                                            <button
                                                type="button"
                                                onClick={() => onPreviewImage(image.url)}
                                                className="absolute bottom-1.5 right-1.5 rounded-md bg-black/55 p-1"
                                                style={{ color: "#fff" }}
                                                title="查看大图"
                                            >
                                                <ZoomIn className="size-3.5" />
                                            </button>
                                        ) : null}
                                    </>
                                ) : (
                                    <span className="text-xs text-stone-400">暂无参考图</span>
                                )}
                            </div>
                            <div className="flex flex-wrap gap-1.5">
                                <Button size="small" icon={<Upload className="size-3.5" />} onClick={() => imageInputRef.current?.click()}>
                                    上传图片
                                </Button>
                                <Button size="small" icon={<Library className="size-3.5" />} onClick={() => setLibraryOpen(true)}>
                                    素材库
                                </Button>
                                {image ? (
                                    <Button size="small" danger icon={<Trash2 className="size-3.5" />} onClick={() => setImage(undefined)}>
                                        删除
                                    </Button>
                                ) : null}
                            </div>
                        </div>

                        <div className="space-y-2">
                            <div className="text-xs font-medium text-stone-700 dark:text-stone-300">图生图垫图（可选）</div>
                            <div className="flex aspect-video items-center justify-center overflow-hidden rounded-xl border border-dashed border-stone-300 bg-stone-50/60 dark:border-stone-700 dark:bg-stone-900/40">
                                {padImage?.url ? (
                                    <img
                                        src={padImage.url}
                                        alt="垫图"
                                        className="h-full w-full cursor-zoom-in object-contain"
                                        onClick={() => onPreviewImage?.(padImage.url)}
                                    />
                                ) : (
                                    <span className="px-3 text-center text-[11px] text-stone-400">
                                        生成参考图时作为图生图参考
                                    </span>
                                )}
                            </div>
                            <div className="flex flex-wrap gap-1.5">
                                <Button size="small" icon={<ImagePlus className="size-3.5" />} onClick={() => padInputRef.current?.click()}>
                                    上传垫图
                                </Button>
                                {padImage ? (
                                    <Button size="small" danger icon={<Trash2 className="size-3.5" />} onClick={() => setPadImage(undefined)}>
                                        移除
                                    </Button>
                                ) : null}
                            </div>
                        </div>
                    </div>

                    <label className="block space-y-1.5 text-xs font-medium text-stone-700 dark:text-stone-300">
                        <span>
                            {label}名称 <span className="text-rose-500">*</span>
                        </span>
                        <Input
                            value={name}
                            maxLength={60}
                            placeholder={`请输入${label}名称`}
                            onChange={(e) => setName(e.target.value)}
                        />
                    </label>

                    <label className="block space-y-1.5 text-xs font-medium text-stone-700 dark:text-stone-300">
                        <span>{label}描述词</span>
                        <Input.TextArea
                            value={description}
                            rows={4}
                            placeholder={
                                section === "roles"
                                    ? "描述角色年龄、五官、发型、服装与气质（用于生图，不含声音描述）"
                                    : section === "scenes"
                                      ? "描述场景地点、时段、光线色温与关键陈设"
                                      : "描述物品材质、颜色与造型细节"
                            }
                            onChange={(e) => setDescription(e.target.value)}
                        />
                    </label>

                    {section === "roles" ? (
                        <>
                            <label className="block space-y-1.5 text-xs font-medium text-stone-700 dark:text-stone-300">
                                <span>角色音色（可选）</span>
                                <Input.TextArea
                                    value={voice}
                                    rows={2}
                                    placeholder="例如：低沉中年男音、微带沙哑、语速稳健，用于锁定视频配音"
                                    onChange={(e) => setVoice(e.target.value)}
                                />
                            </label>

                            <div className="space-y-2 rounded-xl border border-stone-200/70 bg-stone-50/60 p-3 dark:border-stone-800 dark:bg-stone-900/40">
                                <div className="flex items-center justify-between gap-2">
                                    <span className="flex items-center gap-1.5 text-xs font-medium text-stone-700 dark:text-stone-300">
                                        <Music className="size-3.5 text-amber-500" />
                                        角色参考音频（可选 · 最长 {DRAMA_REF_AUDIO_MAX_SECONDS} 秒）
                                    </span>
                                    <div className="flex items-center gap-1.5">
                                        <Button size="small" icon={<Upload className="size-3.5" />} onClick={() => audioInputRef.current?.click()}>
                                            {refAudio ? "替换音频" : "上传音频"}
                                        </Button>
                                        {refAudio ? (
                                            <Button size="small" danger icon={<Trash2 className="size-3.5" />} onClick={() => setRefAudio(undefined)} />
                                        ) : null}
                                    </div>
                                </div>
                                {refAudio ? (
                                    <div className="space-y-1.5">
                                        <div className="flex items-center justify-between text-[11px] text-stone-500 dark:text-stone-400">
                                            <span className="truncate">{refAudio.name}</span>
                                            {refAudio.durationMs ? <span>{(refAudio.durationMs / 1000).toFixed(1)}s</span> : null}
                                        </div>
                                        {refAudio.url ? <audio src={refAudio.url} controls className="h-8 w-full" /> : null}
                                    </div>
                                ) : (
                                    <p className="text-[11px] text-stone-400 dark:text-stone-500">
                                        支持支持参考音频的视频模型，自动带上角色声线克隆参考
                                    </p>
                                )}
                            </div>
                        </>
                    ) : null}
                </div>
            </Modal>

            <input
                ref={imageInputRef}
                type="file"
                accept="image/*"
                className="hidden"
                onChange={(e) => {
                    void uploadImageFile(e.target.files?.[0] ?? null, "main");
                    e.target.value = "";
                }}
            />
            <input
                ref={padInputRef}
                type="file"
                accept="image/*"
                className="hidden"
                onChange={(e) => {
                    void uploadImageFile(e.target.files?.[0] ?? null, "pad");
                    e.target.value = "";
                }}
            />
            <input
                ref={audioInputRef}
                type="file"
                accept="audio/*"
                className="hidden"
                onChange={(e) => {
                    void uploadAudioFile(e.target.files?.[0] ?? null);
                    e.target.value = "";
                }}
            />

            <AssetPickerModal
                open={libraryOpen}
                defaultTab="image"
                onClose={() => setLibraryOpen(false)}
                onInsert={(payload: InsertAssetPayload) => {
                    setLibraryOpen(false);
                    if (payload.kind !== "image") return;
                    setImage({ url: payload.dataUrl, storageKey: payload.storageKey || "" });
                }}
            />
        </>
    );
}
