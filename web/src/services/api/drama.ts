import axios from "axios";
import { nanoid } from "nanoid";

import {
    createCopyGenSettings,
    preferredImageModel,
    resolveEffectiveShotVideoParams,
    type ShotOverride,
} from "@/components/copy/copy-settings-panel";
import { characterStyleOf, itemImagePrompt, NO_TEXT_RULE } from "@/config/character-styles";
import {
    chineseEpisodeTitle,
    DEFAULT_DRAMA_STYLE,
    dramaCharacterImagePrompt,
    dramaSceneImagePrompt,
    dramaShotGridPrompt,
} from "@/config/drama-styles";
import { clampSecondsToModel, videoModelCapability } from "@/config/video-models";
import { computeMediaSize } from "@/lib/media-size";
import { awaitCloudUploads, serializeDoc } from "@/services/canvas-cloud";
import { resolveMediaUrl, uploadMediaFile } from "@/services/file-storage";
import {
    bindShotReferencesInPrompt,
    splitPromptAssetTokens,
    type CopyResolvedAsset,
    type ShotReferenceBinding,
} from "@/services/api/copy-video";
import { readAxiosError } from "@/services/api/http";
import { requestEdit, requestGeneration } from "@/services/api/image";
import {
    createVideoGenerationTask,
    pollVideoGenerationTask,
    storeGeneratedVideo,
    VIDEO_POLL_INTERVAL,
} from "@/services/api/video";
import {
    modelOptionName,
    resolveModelRequestConfig,
    selectableModelsByCapability,
    type AiConfig,
} from "@/stores/use-config-store";
import { useUserStore } from "@/stores/use-user-store";
import type {
    DramaAsset,
    DramaAssetSection,
    DramaAudioRef,
    DramaCreationMode,
    DramaEpisode,
    DramaGenSettings,
    DramaGlobalVaultDoc,
    DramaGridLayout,
    DramaMedia,
    DramaProjectDoc,
    DramaProjectRecord,
    DramaProjectSummary,
    DramaSceneStyleId,
    DramaShot,
    DramaShotUnitTarget,
} from "@/types/drama";
import type { ReferenceImage } from "@/types/image";
import type { ReferenceAudio } from "@/types/media";

export const DRAMA_SCRIPT_MAX_CHARS = 20000;
export const DRAMA_REF_AUDIO_MAX_SECONDS = 15;
export const DRAMA_BATCH_CONCURRENCY = 2;
export const DRAMA_MEDIA_HISTORY_LIMIT = 12;

const QORA_AUDIO_TOTAL_LIMIT_MS = 30_000;

function apiUrl(path: string) {
    const base = useUserStore.getState().session?.baseUrl || "";
    return base ? `${base.trim().replace(/\/+$/, "")}${path}` : path;
}

async function apiRequest<T>(method: "GET" | "POST" | "PUT" | "DELETE", path: string, body?: unknown, signal?: AbortSignal): Promise<T> {
    const res = await axios.request({
        method,
        url: apiUrl(path),
        data: body,
        requiresAuth: true,
        signal,
        timeout: 30000,
    }).catch((error: unknown) => {
        throw new Error(readAxiosError(error, "请求失败"));
    });
    const payload = res.data as { success?: boolean; message?: string; data?: T };
    if (payload?.success === false) {
        throw new Error(payload.message || "请求失败");
    }
    return payload?.data as T;
}

export function resolveDefaultDramaTextModel(config: AiConfig): string {
    const options = selectableModelsByCapability(config, "text");
    const gpt6 = options.find((item) => modelOptionName(item).toLowerCase().includes("gpt-6-sol"));
    if (gpt6) return gpt6;
    if (config.textModel?.trim()) return config.textModel;
    if (options.length) return options[0];
    return "gpt-6-sol";
}

export function normalizeDramaShotUnitTarget(value: unknown): DramaShotUnitTarget {
    return Number(value) === 30 ? 30 : 15;
}

export function patchDramaShotUnitTarget(
    settings: DramaGenSettings,
    target: DramaShotUnitTarget,
): Partial<DramaGenSettings> {
    const patch: Partial<DramaGenSettings> = { shotUnitTarget: target };
    if (settings.videoSeconds && settings.videoSeconds !== "auto") {
        patch.videoSeconds = clampSecondsToModel(settings.videoModel, String(target));
    }
    return patch;
}

export function createDefaultDramaSettings(config: AiConfig): DramaGenSettings {
    const base = createCopyGenSettings(config);
    return {
        ...base,
        imageRatio: "9:16",
        videoRatio: "9:16",
        videoResolution: "480",
        videoSeconds: "auto",
        sceneStyle: "single",
        showRoleName: true,
        gridLayout: "grid4",
        textModel: resolveDefaultDramaTextModel(config),
        shotUnitTarget: 15,
    };
}

export function createEmptyEpisode(index: number, settings: DramaGenSettings): DramaEpisode {
    return {
        id: `ep-${nanoid(8)}`,
        index,
        title: chineseEpisodeTitle(index),
        description: "",
        step: 1,
        downloaded: false,
        styleId: DEFAULT_DRAMA_STYLE.id,
        styleName: DEFAULT_DRAMA_STYLE.name,
        stylePrompt: DEFAULT_DRAMA_STYLE.prompt,
        matchProjectLibrary: true,
        script: "",
        roles: [],
        scenes: [],
        items: [],
        shots: [],
        settings: { ...settings },
        updatedAt: Math.floor(Date.now() / 1000),
    };
}

export function createEmptyShot(defaultDuration?: string): DramaShot {
    const cleanedDuration = String(defaultDuration ?? "").replace(/[^0-9]/g, "");
    return {
        id: `shot-${nanoid(8)}`,
        scriptText: "",
        videoPrompt: "",
        imagePrompt: "",
        roles: [],
        scenes: [],
        items: [],
        ...(cleanedDuration ? { durationSeconds: cleanedDuration } : {}),
    };
}

export function createEmptyProjectDoc(settings: DramaGenSettings): DramaProjectDoc {
    return {
        version: 1,
        settings: { ...settings },
        library: { roles: [], scenes: [], items: [] },
        episodes: [createEmptyEpisode(1, settings)],
    };
}

export function createEmptyVaultDoc(): DramaGlobalVaultDoc {
    return {
        version: 1,
        roles: [],
        scenes: [],
        items: [],
        customStyles: [],
    };
}

function stripMedia<T extends { url?: string; storageKey?: string }>(item?: T): T | undefined {
    if (!item) return undefined;
    if (item.storageKey) return { ...item, url: "" };
    return item;
}

function stripAssetUrls(asset: DramaAsset): DramaAsset {
    return {
        ...asset,
        ...(asset.image ? { image: stripMedia(asset.image) } : {}),
        ...(asset.padImage ? { padImage: stripMedia(asset.padImage) } : {}),
        ...(asset.refAudio ? { refAudio: stripMedia(asset.refAudio) } : {}),
    };
}

function stripShotUrls(shot: DramaShot): DramaShot {
    return {
        ...shot,
        ...(shot.storyboardImage ? { storyboardImage: stripMedia(shot.storyboardImage) } : {}),
        ...(shot.video ? { video: stripMedia(shot.video) } : {}),
        ...(shot.imageHistory?.length
            ? { imageHistory: shot.imageHistory.map((m) => stripMedia(m)!).filter((m) => m.storageKey || m.url) }
            : {}),
        ...(shot.videoHistory?.length
            ? { videoHistory: shot.videoHistory.map((m) => stripMedia(m)!).filter((m) => m.storageKey || m.url) }
            : {}),
    };
}

export function stripProjectDocMediaUrls(doc: DramaProjectDoc): DramaProjectDoc {
    return {
        ...doc,
        library: {
            roles: (doc.library?.roles || []).map(stripAssetUrls),
            scenes: (doc.library?.scenes || []).map(stripAssetUrls),
            items: (doc.library?.items || []).map(stripAssetUrls),
        },
        episodes: (doc.episodes || []).map((ep) => ({
            ...ep,
            roles: (ep.roles || []).map(stripAssetUrls),
            scenes: (ep.scenes || []).map(stripAssetUrls),
            items: (ep.items || []).map(stripAssetUrls),
            shots: (ep.shots || []).map(stripShotUrls),
        })),
    };
}

export function stripVaultDocMediaUrls(doc: DramaGlobalVaultDoc): DramaGlobalVaultDoc {
    return {
        ...doc,
        roles: (doc.roles || []).map(stripAssetUrls),
        scenes: (doc.scenes || []).map(stripAssetUrls),
        items: (doc.items || []).map(stripAssetUrls),
        customStyles: (doc.customStyles || []).map((style) =>
            style.coverStorageKey ? { ...style, coverImage: "" } : style,
        ),
    };
}

async function resolveDramaMedia(media?: DramaMedia): Promise<DramaMedia | undefined> {
    if (!media) return undefined;
    if (!media.storageKey) return media.url ? media : undefined;
    const url = await resolveMediaUrl(media.storageKey, media.url || "").catch(() => "");
    return url ? { url, storageKey: media.storageKey } : { url: "", storageKey: media.storageKey };
}

async function resolveDramaAudio(audio?: DramaAudioRef): Promise<DramaAudioRef | undefined> {
    if (!audio) return undefined;
    if (!audio.storageKey) return audio.url ? audio : undefined;
    const url = await resolveMediaUrl(audio.storageKey, audio.url || "").catch(() => "");
    return { ...audio, url };
}

async function hydrateAssets(assets: DramaAsset[] = []): Promise<DramaAsset[]> {
    return Promise.all(
        assets.map(async (asset) => {
            const [image, padImage, refAudio] = await Promise.all([
                resolveDramaMedia(asset.image),
                resolveDramaMedia(asset.padImage),
                resolveDramaAudio(asset.refAudio),
            ]);
            return {
                ...asset,
                ...(image ? { image } : {}),
                ...(padImage ? { padImage } : {}),
                ...(refAudio ? { refAudio } : {}),
            };
        }),
    );
}

async function hydrateShot(shot: DramaShot): Promise<DramaShot> {
    const [storyboardImage, video, imageHistory, videoHistory] = await Promise.all([
        resolveDramaMedia(shot.storyboardImage),
        resolveDramaMedia(shot.video),
        shot.imageHistory?.length
            ? Promise.all(shot.imageHistory.map((m) => resolveDramaMedia(m))).then((list) =>
                  list.filter((m): m is DramaMedia => Boolean(m && (m.url || m.storageKey))),
              )
            : Promise.resolve(undefined),
        shot.videoHistory?.length
            ? Promise.all(shot.videoHistory.map((m) => resolveDramaMedia(m))).then((list) =>
                  list.filter((m): m is DramaMedia => Boolean(m && (m.url || m.storageKey))),
              )
            : Promise.resolve(undefined),
    ]);
    return {
        ...shot,
        ...(storyboardImage ? { storyboardImage } : {}),
        ...(video ? { video } : {}),
        ...(imageHistory ? { imageHistory } : {}),
        ...(videoHistory ? { videoHistory } : {}),
    };
}

export async function hydrateProjectDoc(rawDoc: Partial<DramaProjectDoc> | null | undefined, config: AiConfig): Promise<DramaProjectDoc> {
    const defaults = createDefaultDramaSettings(config);
    const rawSettings = (rawDoc?.settings || {}) as Partial<DramaGenSettings>;
    const settings: DramaGenSettings = {
        ...defaults,
        ...rawSettings,
        shotUnitTarget: normalizeDramaShotUnitTarget(rawSettings.shotUnitTarget),
    };
    const rawEpisodes = Array.isArray(rawDoc?.episodes) && rawDoc.episodes.length ? rawDoc.episodes : [];
    const [libRoles, libScenes, libItems, episodes] = await Promise.all([
        hydrateAssets(rawDoc?.library?.roles),
        hydrateAssets(rawDoc?.library?.scenes),
        hydrateAssets(rawDoc?.library?.items),
        Promise.all(
            rawEpisodes.map(async (ep, idx) => {
                const [roles, scenes, items, shots] = await Promise.all([
                    hydrateAssets(ep.roles),
                    hydrateAssets(ep.scenes),
                    hydrateAssets(ep.items),
                    Promise.all((ep.shots || []).map(hydrateShot)),
                ]);
                const rawEpSettings = (ep.settings || {}) as Partial<DramaGenSettings>;
                return {
                    ...createEmptyEpisode(ep.index || idx + 1, settings),
                    ...ep,
                    settings: {
                        ...settings,
                        ...rawEpSettings,
                        shotUnitTarget: normalizeDramaShotUnitTarget(rawEpSettings.shotUnitTarget ?? settings.shotUnitTarget),
                    },
                    roles,
                    scenes,
                    items,
                    shots,
                };
            }),
        ),
    ]);
    return {
        version: 1,
        settings,
        library: { roles: libRoles, scenes: libScenes, items: libItems },
        episodes,
    };
}

export async function hydrateVaultDoc(rawDoc: Partial<DramaGlobalVaultDoc> | null | undefined): Promise<DramaGlobalVaultDoc> {
    const rawCustom = Array.isArray(rawDoc?.customStyles) ? rawDoc.customStyles : [];
    const [roles, scenes, items, customStyles] = await Promise.all([
        hydrateAssets(rawDoc?.roles),
        hydrateAssets(rawDoc?.scenes),
        hydrateAssets(rawDoc?.items),
        Promise.all(
            rawCustom.map(async (style) => {
                if (!style.coverStorageKey) return style;
                const coverImage = await resolveMediaUrl(style.coverStorageKey, style.coverImage || "").catch(() => "");
                return { ...style, coverImage };
            }),
        ),
    ]);
    return {
        version: 1,
        roles,
        scenes,
        items,
        customStyles,
    };
}

// ===== Cloud CRUD =====

export async function listDramaProjects(signal?: AbortSignal): Promise<DramaProjectSummary[]> {
    const data = await apiRequest<{ items?: DramaProjectSummary[] }>("GET", "/api/user/drama/projects", undefined, signal);
    return Array.isArray(data?.items) ? data.items : [];
}

export async function getDramaProject(id: string, config: AiConfig, signal?: AbortSignal): Promise<DramaProjectRecord> {
    const data = await apiRequest<{ project: DramaProjectSummary & { doc?: string } }>("GET", `/api/user/drama/projects/${encodeURIComponent(id)}`, undefined, signal);
    const raw = data?.project;
    if (!raw) throw new Error("读取短剧项目失败");
    let parsed: Partial<DramaProjectDoc> = {};
    try {
        parsed = JSON.parse(raw.doc || "{}") as Partial<DramaProjectDoc>;
    } catch {
        parsed = {};
    }
    const doc = await hydrateProjectDoc(parsed, config);
    return { ...raw, doc };
}

export async function createDramaProject(input: {
    title: string;
    description: string;
    mode: DramaCreationMode;
    doc: DramaProjectDoc;
}): Promise<DramaProjectRecord> {
    await awaitCloudUploads();
    const serialized = await serializeDoc(stripProjectDocMediaUrls(input.doc) as unknown as Record<string, unknown>);
    const data = await apiRequest<{ project: DramaProjectSummary }>("POST", "/api/user/drama/projects", {
        title: input.title.trim(),
        description: input.description.trim(),
        mode: input.mode,
        doc: serialized,
        episode_count: input.doc.episodes.length,
    });
    if (!data?.project) throw new Error("创建短剧项目失败");
    return { ...data.project, doc: input.doc };
}

export async function updateDramaProject(
    id: string,
    input: {
        title?: string;
        description?: string;
        mode?: DramaCreationMode;
        doc?: DramaProjectDoc;
        episodeCount?: number;
    },
): Promise<void> {
    let serialized: string | undefined;
    if (input.doc) {
        await awaitCloudUploads();
        serialized = await serializeDoc(stripProjectDocMediaUrls(input.doc) as unknown as Record<string, unknown>);
    }
    await apiRequest("PUT", `/api/user/drama/projects/${encodeURIComponent(id)}`, {
        ...(input.title !== undefined ? { title: input.title.trim() } : {}),
        ...(input.description !== undefined ? { description: input.description.trim() } : {}),
        ...(input.mode !== undefined ? { mode: input.mode } : {}),
        ...(serialized !== undefined ? { doc: serialized } : {}),
        ...(input.episodeCount !== undefined ? { episode_count: input.episodeCount } : {}),
    });
}

export async function deleteDramaProject(id: string): Promise<void> {
    await apiRequest("DELETE", `/api/user/drama/projects/${encodeURIComponent(id)}`);
}

export async function getDramaVault(signal?: AbortSignal): Promise<DramaGlobalVaultDoc> {
    const data = await apiRequest<{ vault?: { doc?: string } }>("GET", "/api/user/drama/vault", undefined, signal);
    let parsed: Partial<DramaGlobalVaultDoc> = {};
    try {
        parsed = JSON.parse(data?.vault?.doc || "{}") as Partial<DramaGlobalVaultDoc>;
    } catch {
        parsed = {};
    }
    return hydrateVaultDoc(parsed);
}

export async function saveDramaVault(doc: DramaGlobalVaultDoc): Promise<void> {
    await awaitCloudUploads();
    const serialized = await serializeDoc(stripVaultDocMediaUrls(doc) as unknown as Record<string, unknown>);
    await apiRequest("PUT", "/api/user/drama/vault", { doc: serialized });
}

// ===== AI Text Orchestration (/api/user/copy/analyze) =====

async function runDramaTextJob(model: string, prompt: string, signal?: AbortSignal): Promise<string> {
    const bareModel = modelOptionName(model).trim() || "gpt-6-sol";
    const submit = await axios.post(
        apiUrl("/api/user/copy/analyze"),
        { model: bareModel, prompt, image: "" },
        { requiresAuth: true, signal, timeout: 30000 },
    ).catch((error: unknown) => {
        throw new Error(readAxiosError(error, "提交智能分析任务失败"));
    });
    const submitBody = submit.data as { success?: boolean; jobId?: string; message?: string };
    if (submitBody?.success === false || !submitBody?.jobId) {
        throw new Error(submitBody?.message || "提交智能分析任务失败");
    }
    const jobId = submitBody.jobId;
    for (;;) {
        if (signal?.aborted) throw new DOMException("Aborted", "AbortError");
        await new Promise((resolve) => setTimeout(resolve, 2000));
        const poll = await axios.get(
            apiUrl(`/api/user/copy/analyze/${encodeURIComponent(jobId)}`),
            { requiresAuth: true, signal, timeout: 30000 },
        ).catch((error: unknown) => {
            throw new Error(readAxiosError(error, "查询分析进度失败"));
        });
        const data = poll.data as { success?: boolean; status?: string; content?: string; error?: string; message?: string };
        if (data?.success === false) throw new Error(data.message || "分析任务已失效");
        if (data.status === "done") return String(data.content || "");
        if (data.status === "failed") throw new Error(data.error || "智能分析失败");
    }
}

function extractDramaJson(text: string): Record<string, unknown> {
    const trimmed = String(text || "").trim();
    const fenced = trimmed.match(/```(?:json)?\s*([\s\S]*?)```/i);
    const candidate = (fenced ? fenced[1] : trimmed).trim();
    const start = candidate.indexOf("{");
    if (start < 0) throw new Error("模型未返回有效的 JSON 格式");
    const end = candidate.lastIndexOf("}");
    const slice = end > start ? candidate.slice(start, end + 1) : candidate.slice(start);
    try {
        const parsed = JSON.parse(slice);
        if (parsed && typeof parsed === "object") return parsed as Record<string, unknown>;
    } catch {
        // Fallback: try raw candidate slice
    }
    throw new Error("模型返回的 JSON 解析失败，请重试");
}

function formatLibraryPromptBlock(library: { roles: DramaAsset[]; scenes: DramaAsset[]; items: DramaAsset[] }) {
    const line = (label: string, list: DramaAsset[]) =>
        list.length
            ? `${label}：${list.map((item) => `${item.name}（${item.description || "无描述"}）`).join("、")}`
            : `${label}：无`;
    return [line("已有角色", library.roles), line("已有场景", library.scenes), line("已有物品", library.items)].join("\n");
}

export async function extractDramaAssetsFromScript(input: {
    script: string;
    styleName: string;
    stylePrompt: string;
    existingLibrary: { roles: DramaAsset[]; scenes: DramaAsset[]; items: DramaAsset[] };
    matchLibrary: boolean;
    model: string;
    signal?: AbortSignal;
}): Promise<{ roles: DramaAsset[]; scenes: DramaAsset[]; items: DramaAsset[] }> {
    const trimmedScript = input.script.trim();
    if (!trimmedScript) throw new Error("请先输入剧本、故事概要或创意灵感");
    if (trimmedScript.length > DRAMA_SCRIPT_MAX_CHARS) {
        throw new Error(`剧本字数超出 ${DRAMA_SCRIPT_MAX_CHARS} 字上限，请精简后再试`);
    }

    const matchHint = input.matchLibrary
        ? `\n【项目已有资产库（如剧本对应同一对象，必须原样沿用其 name）】\n${formatLibraryPromptBlock(input.existingLibrary)}\n`
        : "";

    const prompt = `你是一位资深短剧导演与美术统筹。请根据下方短剧剧本/故事概要与画面风格，提取出片所需的全量「角色」「场景」「重要道具/物品」清单。

【画面风格】
${input.styleName}：${input.stylePrompt}
${matchHint}
【要求】
1. roles：提取所有出场人物或有台词/行动的主体。description 详写性别、年龄、五官特征、体型、发型、服装与气质（用于生图，不含声音描述）；voice 写性别、声音年龄、音色特质、语速情绪（用于配音与声线锁定）。
2. scenes：提取所有实际出现的场景（地点、时段如白天/夜晚、灯光色温、陈设细节，不含人物）。
3. items：仅提取推动剧情或反复出镜的关键物理道具、服饰单品或信物，写清材质、颜色与造型。
4. 同一对象在全集只能有一个简短唯一的 name；严禁编造剧本以外无关角色。

【剧本内容】
${trimmedScript}

只输出严格 JSON（不要 markdown 代码块与解释）：
{
  "roles": [{ "name": "角色名", "description": "外观、年龄、发型、服装、配饰", "voice": "性别、音色、语速特征" }],
  "scenes": [{ "name": "场景名-时段", "description": "空间结构、光线色温、关键陈设" }],
  "items": [{ "name": "物品名", "description": "材质、颜色、造型细节" }]
}`;

    const rawContent = await runDramaTextJob(input.model, prompt, input.signal);
    const parsed = extractDramaJson(rawContent);

    const mergeWithLibrary = (rawList: unknown, section: DramaAssetSection): DramaAsset[] => {
        const lib = input.matchLibrary ? input.existingLibrary[section] : [];
        const byName = new Map(lib.map((item) => [item.name.trim(), item]));
        const seen = new Set<string>();
        const out: DramaAsset[] = [];
        for (const entry of Array.isArray(rawList) ? rawList : []) {
            const rec = (entry && typeof entry === "object" ? entry : {}) as Record<string, unknown>;
            const name = String(rec.name ?? "").trim();
            if (!name || seen.has(name)) continue;
            seen.add(name);
            const description = String(rec.description ?? "").trim();
            const voice = section === "roles" ? String(rec.voice ?? "").trim() : undefined;
            const matched = byName.get(name);
            out.push({
                id: `${section}-${nanoid(8)}`,
                name,
                description: description || matched?.description || "",
                ...(section === "roles" ? { voice: voice || matched?.voice || "" } : {}),
                ...(matched?.image ? { image: { ...matched.image } } : {}),
                ...(matched?.padImage ? { padImage: { ...matched.padImage } } : {}),
                ...(matched?.refAudio ? { refAudio: { ...matched.refAudio } } : {}),
                ...(matched ? { sourceId: matched.id } : {}),
            });
        }
        return out;
    };

    return {
        roles: mergeWithLibrary(parsed.roles, "roles"),
        scenes: mergeWithLibrary(parsed.scenes, "scenes"),
        items: mergeWithLibrary(parsed.items, "items"),
    };
}

function formatCastingForPrompt(roles: DramaAsset[], scenes: DramaAsset[], items: DramaAsset[]) {
    const line = (label: string, list: DramaAsset[]) =>
        list.length
            ? `${label}：${list.map((it) => `${it.name}（${it.description || "无描述"}${it.voice ? `；音色：${it.voice}` : ""}）`).join("、")}`
            : `${label}：无`;
    return [line("角色", roles), line("场景", scenes), line("物品", items)].join("\n");
}

function syncDramaShotAssets(
    shots: DramaShot[],
    assets: { roles: DramaAsset[]; scenes: DramaAsset[]; items: DramaAsset[] },
): DramaShot[] {
    const allNames = [...assets.roles, ...assets.scenes, ...assets.items].map((item) => item.name).filter(Boolean);
    const roleSet = new Set(assets.roles.map((item) => item.name));
    const sceneSet = new Set(assets.scenes.map((item) => item.name));
    const itemSet = new Set(assets.items.map((item) => item.name));
    return shots.map((shot) => {
        const mentioned = splitPromptAssetTokens(shot.videoPrompt || "", allNames)
            .filter((t): t is { type: "mention"; name: string; raw: string } => t.type === "mention")
            .map((t) => t.name);
        const merge = (base: string[], allowed: Set<string>) => {
            const set = new Set((base || []).filter((n) => allowed.has(n)));
            for (const name of mentioned) {
                if (allowed.has(name)) set.add(name);
            }
            return Array.from(set);
        };
        return {
            ...shot,
            roles: merge(shot.roles, roleSet),
            scenes: merge(shot.scenes, sceneSet),
            items: merge(shot.items, itemSet),
        };
    });
}

export async function generateDramaStoryboard(input: {
    script: string;
    styleName: string;
    stylePrompt: string;
    mode: DramaCreationMode;
    gridLayout: DramaGridLayout;
    roles: DramaAsset[];
    scenes: DramaAsset[];
    items: DramaAsset[];
    shotUnitTarget: DramaShotUnitTarget;
    model: string;
    signal?: AbortSignal;
}): Promise<DramaShot[]> {
    const scriptText = input.script.trim();
    if (!scriptText) throw new Error("请先在步骤 1 填写剧本内容");
    if (scriptText.length > DRAMA_SCRIPT_MAX_CHARS) {
        throw new Error(`剧本字数超出 ${DRAMA_SCRIPT_MAX_CHARS} 字上限`);
    }

    const target = normalizeDramaShotUnitTarget(input.shotUnitTarget);
    const pacingRule =
        target === 30
            ? `本片指定【30s 长分镜单元】模式：每条分镜对应一次 20~30 秒的视频生成出片单位（单条上限 30 秒，禁止拆成大量 5~12 秒的碎分镜）。请将同一场戏或连续情节中的多次切镜、正反打、连续对白与动作合并放进同一条 20~30 秒分镜单元内，并在 videoPrompt 内按时间轴拆成 3~5 个首尾相接的连贯节拍（如「｜镜头1（0-6秒）｜…｜镜头2（6-14秒）｜…｜镜头3（14-22秒）｜…｜镜头4（22-30秒）｜…」）；仅在跨场景切换或重大剧情情绪转折处开启下一条分镜，末尾余段可 10~30 秒。`
            : `本片指定【15s 标准分镜单元】模式：每条分镜对应一次 10~15 秒的视频生成出片单位（单条上限 15 秒，尽量避免 5 秒以内的碎分镜）。在 videoPrompt 内按时间轴拆成 2~3 个首尾相接的连贯节拍（如「｜镜头1（0-5秒）｜…｜镜头2（5-10秒）｜…｜镜头3（10-15秒）｜…」）；末尾余段可 5~15 秒。`;
    const durationHint =
        target === 30
            ? `durationSeconds：建议秒数（字符串，输出 20~30 之间的整数，如 "28" 或 "30"，必须等于该条分镜内各节拍时长总和）。`
            : `durationSeconds：建议秒数（字符串，输出 10~15 之间的整数，如 "12" 或 "15"，必须等于该条分镜内各节拍时长总和）。`;
    const exampleBeatTimeline =
        target === 30
            ? `｜镜头1（0-7秒）｜…｜镜头2（7-15秒）｜…｜镜头3（15-23秒）｜…｜镜头4（23-30秒）｜…`
            : `｜镜头1（0-5秒）｜…｜镜头2（5-10秒）｜…｜镜头3（10-15秒）｜…`;
    const gridHint =
        input.mode === "multi_grid"
            ? `本片为「多宫格+多图参考」模式（布局：${input.gridLayout}），每个分镜必须同时生成高质量的 imagePrompt（纯画面分镜图描述词，含景别、构图与连续瞬间，不含底部字幕）。`
            : `imagePrompt 可写该镜首帧静态画面描述（120字内，不含字幕）。`;

    const prompt = `你是一位经验丰富的短剧分镜导演与 AI 视频提示词专家。请将下方剧本拆解为可直接用于 AI 视频生成的分镜序列，严格遵守下方「单条分镜时长」与「节拍合并」口径。

【单条分镜时长与节奏规则】
${pacingRule}

【已锁定资产表（正文一律用 @名称 引用，不得改名或凭空增删）】
${formatCastingForPrompt(input.roles, input.scenes, input.items)}

【画面风格】
${input.styleName}：${input.stylePrompt}

【要求】
1. 每条分镜输出：
   - scriptText：分镜文案，结构化包含 [场景：...]、[开场站位]、[视频画面]、[尾帧画面]，完整保留该时段内的全部对白与剧情动作。
   - videoPrompt：可直接用于图生视频/多图参考生成的完整提示词，包含：
     [出镜角色-物品-场景]
     角色-声线绑定（用 @角色名 标明声线与情绪）
     【素材与场景状态】
     ${exampleBeatTimeline}（按时间段写清景别、运镜、@角色 动作与台词、音效，各节拍时长首尾相接、总和等于 durationSeconds）
     【表演】、【视觉风格】、无底部口播字幕。
   - ${gridHint}
   - roles / scenes / items：本镜涉及的资产 name 数组（必须与已锁定资产表一致）。
   - ${durationHint}

【剧本】
${scriptText}

只输出严格 JSON（不要 markdown 代码块）：
{
  "shots": [
    {
      "scriptText": "[场景：...]\\n[开场站位]：...\\n[视频画面]：...\\n[尾帧画面]：...",
      "videoPrompt": "[出镜角色-物品-场景]\\n人物：@角色A\\n场景：@场景A\\n...\\n${exampleBeatTimeline}\\n无底部口播字幕",
      "imagePrompt": "纯画面首帧/多宫格分镜描述词",
      "roles": ["角色A"],
      "scenes": ["场景A"],
      "items": [],
      "durationSeconds": "${target}"
    }
  ]
}`;

    const raw = await runDramaTextJob(input.model, prompt, input.signal);
    const parsed = extractDramaJson(raw);
    const rawShots = Array.isArray(parsed.shots) ? parsed.shots : [];
    const mapped: DramaShot[] = rawShots
        .map((item): DramaShot | null => {
            const rec = (item && typeof item === "object" ? item : {}) as Record<string, unknown>;
            const asNames = (val: unknown) => (Array.isArray(val) ? val.map((x) => String(x).trim()).filter(Boolean) : []);
            const scriptLine = String(rec.scriptText ?? "").trim();
            const videoPrompt = String(rec.videoPrompt ?? "").trim();
            if (!scriptLine && !videoPrompt) return null;
            const parsedDur = Number(String(rec.durationSeconds ?? "").replace(/[^0-9]/g, ""));
            const durationSeconds =
                Number.isFinite(parsedDur) && parsedDur > 0
                    ? String(Math.min(target, Math.max(5, Math.round(parsedDur))))
                    : String(target);
            return {
                id: `shot-${nanoid(8)}`,
                scriptText: scriptLine,
                videoPrompt,
                imagePrompt: String(rec.imagePrompt ?? "").trim(),
                roles: asNames(rec.roles),
                scenes: asNames(rec.scenes),
                items: asNames(rec.items),
                durationSeconds,
            };
        })
        .filter((s): s is DramaShot => Boolean(s));

    if (!mapped.length) throw new Error("未能拆解出有效分镜，请检查剧本后重试");
    return syncDramaShotAssets(mapped, { roles: input.roles, scenes: input.scenes, items: input.items });
}

export async function regenerateDramaShotPrompt(input: {
    shot: DramaShot;
    shotIndex: number;
    totalShots: number;
    prevShot?: DramaShot;
    nextShot?: DramaShot;
    styleName: string;
    stylePrompt: string;
    mode: DramaCreationMode;
    gridLayout: DramaGridLayout;
    roles: DramaAsset[];
    scenes: DramaAsset[];
    items: DramaAsset[];
    shotUnitTarget: DramaShotUnitTarget;
    model: string;
    signal?: AbortSignal;
}): Promise<{ videoPrompt: string; imagePrompt: string }> {
    const target = normalizeDramaShotUnitTarget(input.shotUnitTarget);
    const parsedShotDur = Number(String(input.shot.durationSeconds ?? "").replace(/[^0-9]/g, ""));
    const targetSec = Number.isFinite(parsedShotDur) && parsedShotDur >= 5 ? Math.min(target, Math.round(parsedShotDur)) : target;
    const prompt = `你是短剧分镜提示词优化师。请根据当前分镜文案、上下文衔接与绑定资产，重写并优化第 ${input.shotIndex + 1}/${input.totalShots} 个分镜的 videoPrompt 与 imagePrompt。

【已锁定资产表（必须用 @名称 引用）】
${formatCastingForPrompt(input.roles, input.scenes, input.items)}

【画面风格】${input.styleName}：${input.stylePrompt}
【制作模式】${input.mode === "multi_grid" ? `多宫格分镜（${input.gridLayout}）` : "多图参考图生视频"}
【目标分镜时长】约 ${targetSec} 秒（单条上限 ${target} 秒，请按 ${target === 30 ? "3~5 个首尾相接的连贯节拍覆盖 20~30 秒" : "2~3 个首尾相接的连贯节拍覆盖 10~15 秒"}编排时间轴，节拍时长总和等于目标时长）
${input.prevShot ? `【上一镜尾帧上下文】${input.prevShot.scriptText.slice(-300)}` : ""}
【当前分镜文案】
${input.shot.scriptText || input.shot.videoPrompt || "暂无文案，请结合资产生成"}
${input.nextShot ? `【下一镜开头上下文】${input.nextShot.scriptText.slice(0, 300)}` : ""}

只输出 JSON：
{
  "videoPrompt": "完整视频描述词（含 [出镜角色-物品-场景]、角色-声线绑定、【素材与场景状态】、逐镜头运镜表演台词、无底部口播字幕）",
  "imagePrompt": "纯画面分镜描述词（不含字幕）"
}`;

    const raw = await runDramaTextJob(input.model, prompt, input.signal);
    const parsed = extractDramaJson(raw);
    return {
        videoPrompt: String(parsed.videoPrompt ?? "").trim() || input.shot.videoPrompt,
        imagePrompt: String(parsed.imagePrompt ?? "").trim() || input.shot.imagePrompt,
    };
}

// ===== Media Upload & Generation =====

export async function validateAndUploadAudioFile(file: File): Promise<DramaAudioRef> {
    if (!file.type.startsWith("audio/")) {
        throw new Error("请选择音频文件（MP3 / WAV / M4A / OGG）");
    }
    const uploaded = await uploadMediaFile(file, "audio");
    if (uploaded.durationMs && uploaded.durationMs > DRAMA_REF_AUDIO_MAX_SECONDS * 1000) {
        throw new Error(`角色参考音频不能超过 ${DRAMA_REF_AUDIO_MAX_SECONDS} 秒（当前 ${(uploaded.durationMs / 1000).toFixed(1)} 秒），请裁剪后重新上传`);
    }
    return {
        url: uploaded.url,
        storageKey: uploaded.storageKey,
        name: file.name,
        mimeType: uploaded.mimeType,
        durationMs: uploaded.durationMs,
    };
}

function toReferenceImage(id: string, name: string, media: DramaMedia): ReferenceImage {
    return {
        id,
        name,
        type: "image/png",
        url: media.url,
        dataUrl: media.url,
        storageKey: media.storageKey || undefined,
    };
}

export async function generateDramaAssetImage(
    config: AiConfig,
    asset: DramaAsset,
    section: DramaAssetSection,
    opts: {
        filmStyle: string;
        characterStyle: string;
        sceneStyle: DramaSceneStyleId;
        showRoleName: boolean;
        imageModel: string;
        imageScale: string;
        imageRatio: string;
    },
    signal?: AbortSignal,
): Promise<DramaMedia> {
    const ratio =
        section === "roles"
            ? characterStyleOf(opts.characterStyle).aspectRatio
            : section === "scenes"
              ? "16:9"
              : opts.imageRatio || "16:9";
    const effectiveConfig: AiConfig = {
        ...config,
        systemPrompt: "",
        model: opts.imageModel,
        imageModel: opts.imageModel,
        size: computeMediaSize(opts.imageScale || "1k", ratio),
        count: "1",
    };

    const prompt =
        section === "roles"
            ? dramaCharacterImagePrompt({
                  name: asset.name,
                  description: asset.description,
                  filmStyle: opts.filmStyle,
                  styleId: opts.characterStyle,
                  showRoleName: opts.showRoleName,
              })
            : section === "scenes"
              ? dramaSceneImagePrompt({
                    name: asset.name,
                    description: asset.description,
                    filmStyle: opts.filmStyle,
                    sceneStyleId: opts.sceneStyle,
                })
              : itemImagePrompt({
                    name: asset.name,
                    description: asset.description,
                    filmStyle: opts.filmStyle,
                });

    const refs = asset.padImage?.url ? [toReferenceImage(`pad-${asset.id}`, `${asset.name}垫图`, asset.padImage)] : [];
    const results = refs.length
        ? await requestEdit(effectiveConfig, prompt, refs, { signal })
        : await requestGeneration(effectiveConfig, prompt, { signal });
    if (!results.length) throw new Error("生图没有返回结果");
    const uploaded = await uploadMediaFile(results[0].dataUrl, "image");
    return { url: uploaded.url, storageKey: uploaded.storageKey };
}

export async function generateDramaStyleCover(
    config: AiConfig,
    style: { name: string; prompt: string },
    imageModel?: string,
    signal?: AbortSignal,
): Promise<DramaMedia> {
    const chosenModel = imageModel?.trim() || preferredImageModel(config);
    const effectiveConfig: AiConfig = {
        ...config,
        systemPrompt: "",
        model: chosenModel,
        imageModel: chosenModel,
        size: computeMediaSize("1k", "16:9"),
        count: "1",
    };
    const prompt = [
        `短剧画面风格代表效果图，用于直观展示「${style.name.trim() || "自定义风格"}」的典型人物造型、场景环境、光线与色调质感。`,
        `画面风格要求：${style.prompt.trim()}`,
        `构图：16:9 横屏电影关键剧照构图，高审美，无黑边，不拼格。`,
        NO_TEXT_RULE,
    ].join("\n");
    const results = await requestGeneration(effectiveConfig, prompt, { signal });
    if (!results.length) throw new Error("风格效果图生成没有返回结果");
    const uploaded = await uploadMediaFile(results[0].dataUrl, "image");
    return { url: uploaded.url, storageKey: uploaded.storageKey };
}

export function resolveEpisodeAssetsByName(episode: DramaEpisode): Map<string, CopyResolvedAsset> {
    const map = new Map<string, CopyResolvedAsset>();
    for (const r of episode.roles) map.set(r.name, { id: r.id, name: r.name, description: r.description, kind: "role", section: "roles" });
    for (const s of episode.scenes) map.set(s.name, { id: s.id, name: s.name, description: s.description, kind: "scene", section: "scenes" });
    for (const i of episode.items) map.set(i.name, { id: i.id, name: i.name, description: i.description, kind: "item", section: "items" });
    return map;
}

export function resolveDramaShotBoundAssets(shot: DramaShot, episode: DramaEpisode): Array<CopyResolvedAsset & { asset: DramaAsset }> {
    const allNames = [...episode.roles, ...episode.scenes, ...episode.items].map((a) => a.name).filter(Boolean);
    const mentioned = new Set(
        splitPromptAssetTokens(shot.videoPrompt || "", allNames)
            .filter((t): t is { type: "mention"; name: string; raw: string } => t.type === "mention")
            .map((t) => t.name),
    );
    const resolved: Array<CopyResolvedAsset & { asset: DramaAsset }> = [];
    const seen = new Set<string>();
    const collect = (list: DramaAsset[], shotList: string[], kind: CopyResolvedAsset["kind"], section: DramaAssetSection) => {
        const names = new Set(shotList || []);
        for (const item of list) {
            if ((names.has(item.name) || mentioned.has(item.name)) && !seen.has(item.id)) {
                seen.add(item.id);
                resolved.push({ id: item.id, name: item.name, description: item.description, kind, section, asset: item });
            }
        }
    };
    collect(episode.roles, shot.roles, "role", "roles");
    collect(episode.scenes, shot.scenes, "scene", "scenes");
    collect(episode.items, shot.items, "item", "items");
    // 正文里实际 @ 引用的资产优先排在前面，防止模型参考图数量受限时被仅挂载未写入正文的资产挤掉槽位
    return [
        ...resolved.filter((item) => mentioned.has(item.name)),
        ...resolved.filter((item) => !mentioned.has(item.name)),
    ];
}

export function resolveDramaShotRefs(
    shot: DramaShot,
    episode: DramaEpisode,
    config: AiConfig,
): {
    refs: ReferenceImage[];
    audios: ReferenceAudio[];
    bindings: ShotReferenceBinding[];
    boundAssets: Array<CopyResolvedAsset & { asset: DramaAsset }>;
    maxImages: number;
} {
    const effectiveModel = shot.override?.videoModel || episode.settings.videoModel;
    const cap = videoModelCapability(effectiveModel);
    const maxImages =
        cap?.maxImages && cap.maxImages > 0
            ? cap.maxImages
            : resolveModelRequestConfig({ ...config, model: effectiveModel, videoModel: effectiveModel }, effectiveModel).apiFormat === "gemini"
              ? 4
              : 1;

    const boundAssets = resolveDramaShotBoundAssets(shot, episode);
    const entries: Array<{ ref: ReferenceImage; kind: ShotReferenceBinding["kind"]; id: string; name: string }> = [];

    if (shot.storyboardImage?.url) {
        entries.push({
            ref: toReferenceImage(`sb-${shot.id}`, "分镜参考图", shot.storyboardImage),
            kind: "storyboard",
            id: `sb-${shot.id}`,
            name: "分镜参考图",
        });
    }
    for (const bound of boundAssets) {
        if (!bound.asset.image?.url) continue;
        entries.push({
            ref: toReferenceImage(bound.id, bound.name, bound.asset.image),
            kind: bound.kind,
            id: bound.id,
            name: bound.name,
        });
    }

    const limitedImages = entries.slice(0, maxImages);
    const bindings: ShotReferenceBinding[] = limitedImages.map((entry, idx) => ({
        index: idx + 1,
        name: entry.name,
        kind: entry.kind,
        id: entry.id,
    }));

    const maxAudios = cap?.maxAudios ?? 0;
    const audios: ReferenceAudio[] = [];
    if (maxAudios > 0) {
        let totalMs = 0;
        for (const bound of boundAssets) {
            if (bound.kind !== "role" || !bound.asset.refAudio?.url) continue;
            if (audios.length >= maxAudios) break;
            const dur = Number(bound.asset.refAudio.durationMs || 0);
            if (totalMs + dur > QORA_AUDIO_TOTAL_LIMIT_MS) continue;
            totalMs += dur;
            audios.push({
                id: `audio-${bound.id}`,
                name: bound.asset.refAudio.name || `${bound.name}参考音频`,
                type: bound.asset.refAudio.mimeType || "audio/mpeg",
                url: bound.asset.refAudio.url,
                storageKey: bound.asset.refAudio.storageKey,
                durationMs: bound.asset.refAudio.durationMs,
            });
        }
    }

    return {
        refs: limitedImages.map((e) => e.ref),
        audios,
        bindings,
        boundAssets,
        maxImages,
    };
}

export function buildDramaVideoPrompt(
    shot: DramaShot,
    episode: DramaEpisode,
    bindings: ShotReferenceBinding[],
): string {
    const rawBody = (shot.videoPrompt || "").trim() || (shot.scriptText || "").trim() || "电影级短剧分镜画面";
    const bound = resolveDramaShotBoundAssets(shot, episode);
    const voiced = bound
        .filter((b) => b.kind === "role" && (b.asset.voice || "").trim())
        .map((b) => `@${b.name}（${b.asset.voice?.trim()}）`);
    const voiceHeader = voiced.length && !rawBody.includes("声线锁定：")
        ? `声线锁定：${voiced.join("；")}；保持同一音色与语速。`
        : "";
    const styleLine = episode.stylePrompt?.trim() ? `风格：${episode.stylePrompt.trim()}` : "";
    const combined = [styleLine, voiceHeader, rawBody].filter(Boolean).join("\n");
    return bindShotReferencesInPrompt(combined, bindings);
}

export async function generateDramaShotImage(
    config: AiConfig,
    shot: DramaShot,
    episode: DramaEpisode,
    signal?: AbortSignal,
): Promise<DramaMedia> {
    const override: ShotOverride | undefined = shot.override;
    const imageModel = override?.imageModel || episode.settings.imageModel;
    const imageRatio = override?.imageRatio || episode.settings.imageRatio || "9:16";
    const imageScale = override?.imageScale || episode.settings.imageScale || "1k";

    const effectiveConfig: AiConfig = {
        ...config,
        systemPrompt: "",
        model: imageModel,
        imageModel,
        size: computeMediaSize(imageScale, imageRatio),
        count: "1",
    };
    const prompt = dramaShotGridPrompt(shot, episode.stylePrompt || "", episode.settings.gridLayout);
    const bound = resolveDramaShotBoundAssets(shot, episode);
    const refs = bound
        .filter((b) => Boolean(b.asset.image?.url))
        .slice(0, 6)
        .map((b) => toReferenceImage(b.id, b.name, b.asset.image!));

    const images = refs.length
        ? await requestEdit(effectiveConfig, prompt, refs, { signal })
        : await requestGeneration(effectiveConfig, prompt, { signal });
    if (!images.length) throw new Error("分镜生图没有返回结果");
    const uploaded = await uploadMediaFile(images[0].dataUrl, "image");
    return { url: uploaded.url, storageKey: uploaded.storageKey };
}

export async function generateDramaShotVideo(
    config: AiConfig,
    shot: DramaShot,
    episode: DramaEpisode,
    signal?: AbortSignal,
): Promise<DramaMedia> {
    const resolved = resolveEffectiveShotVideoParams(
        { duration: shot.durationSeconds },
        episode.settings,
        shot.override,
    );
    const videoConfig: AiConfig = {
        ...config,
        model: resolved.videoModel,
        videoModel: resolved.videoModel,
        size: resolved.videoRatio,
        vquality: resolved.videoResolution,
        videoSeconds: resolved.videoSeconds,
    };
    const { refs, audios, bindings } = resolveDramaShotRefs(shot, episode, config);
    const prompt = buildDramaVideoPrompt(shot, episode, bindings);
    const task = await createVideoGenerationTask(videoConfig, prompt, refs, { signal, audios });
    for (;;) {
        if (signal?.aborted) throw new DOMException("Aborted", "AbortError");
        const state = await pollVideoGenerationTask(videoConfig, task, { signal });
        if (state.status === "completed") {
            const stored = await storeGeneratedVideo(state.result);
            return { url: stored.url, storageKey: stored.storageKey };
        }
        if (state.status === "failed") throw new Error(state.error || "视频生成失败");
        await new Promise((resolve) => setTimeout(resolve, VIDEO_POLL_INTERVAL));
    }
}

export async function runDramaQueue<T>(tasks: T[], worker: (task: T) => Promise<void>, concurrency = DRAMA_BATCH_CONCURRENCY) {
    const queue = [...tasks];
    await Promise.all(
        Array.from({ length: Math.min(concurrency, queue.length) }, async () => {
            for (;;) {
                const next = queue.shift();
                if (!next) return;
                await worker(next);
            }
        }),
    );
}
