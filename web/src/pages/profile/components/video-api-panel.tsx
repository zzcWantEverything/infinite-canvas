import { useCallback, useEffect, useMemo, useState } from "react";
import { App, Button, Input, InputNumber, Modal, Popconfirm, Select, Switch, Tooltip } from "antd";
import {
    Check,
    ChevronDown,
    ChevronUp,
    Code2,
    Copy,
    KeyRound,
    Pencil,
    Plus,
    RefreshCw,
    ShieldCheck,
    Sparkles,
    Terminal,
    Trash2,
    Video,
} from "lucide-react";

import {
    createUserApiToken,
    deleteUserApiToken,
    fetchTokenFullKey,
    fetchUserModels,
    fetchUserTokens,
    updateUserApiToken,
    updateUserApiTokenStatus,
    type UserToken,
} from "@/services/api/auth";
import { fetchModelCatalog, type CatalogVariant } from "@/services/api/model-catalog";
import { fetchPricingSnapshot, type PricingSnapshot } from "@/services/api/pricing";
import { estimateModelPrice } from "@/lib/model-price";
import { formatQuotaYuan, quotaToYuan, yuanToQuota } from "@/lib/quota";
import { videoModelCapability, videoModelDefaultResolution } from "@/config/video-models";
import { useCopyText } from "@/hooks/use-copy-text";

const PUBLIC_VIDEO_API_BASE = "https://api.huayou.cloud";
const RAW_SUPPLIER_MODEL_RE = /^model-\d+$/;

const PINNED_ORDER = [
    "seedance-2.5-flash",
    "seedance-2.5-lite",
    "seedance-2.5-full",
    "seedance-2.5-stable",
    "magi-2-fh",
];

type Props = {
    baseUrl: string;
    token: string;
};

type VideoModelItem = {
    id: string;
    displayName: string;
    resolutions: string[];
    ratios: string[];
    secondsText: string;
    defaultSeconds: number;
    defaultResolution: string;
    maxImages: number;
    maxVideos: number;
    maxAudios: number;
    priceText: string;
    isDynamicPromo: boolean;
};

type ExpiryOption = "never" | "7d" | "30d" | "90d" | "365d";

const EXPIRY_OPTIONS: Array<{ value: ExpiryOption; label: string; seconds?: number }> = [
    { value: "never", label: "永不过期" },
    { value: "7d", label: "7 天后过期", seconds: 7 * 86400 },
    { value: "30d", label: "30 天后过期", seconds: 30 * 86400 },
    { value: "90d", label: "90 天后过期", seconds: 90 * 86400 },
    { value: "365d", label: "1 年后过期", seconds: 365 * 86400 },
];

function formatTimestamp(ts?: number): string {
    if (!ts || ts <= 0) return "永不过期";
    const d = new Date(ts * 1000);
    if (Number.isNaN(d.getTime())) return "永不过期";
    const pad = (n: number) => String(n).padStart(2, "0");
    return `${d.getFullYear()}-${pad(d.getMonth() + 1)}-${pad(d.getDate())}`;
}

function isCatalogVideoModel(modelId: string, variant?: CatalogVariant): boolean {
    if (variant?.capabilities?.modality?.output?.includes("video")) return true;
    const cap = videoModelCapability(modelId);
    if (cap) return cap.available !== false;
    return /(?:seedance|sora|veo|kling|runway|luma|minimax|vidu|wanx|magi|sd-?2\.5|video)/i.test(modelId);
}

function StatusPill({ status }: { status?: number }) {
    if (status === 2) {
        return (
            <span className="inline-flex items-center gap-1.5 rounded-full bg-stone-200/80 px-2.5 py-0.5 text-[11px] font-medium text-stone-600 dark:bg-stone-800 dark:text-stone-400">
                <span className="size-1.5 rounded-full bg-stone-400" />
                已禁用
            </span>
        );
    }
    if (status === 3) {
        return (
            <span className="inline-flex items-center gap-1.5 rounded-full bg-amber-500/12 px-2.5 py-0.5 text-[11px] font-medium text-amber-700 dark:text-amber-300">
                <span className="size-1.5 rounded-full bg-amber-500" />
                已过期
            </span>
        );
    }
    if (status === 4) {
        return (
            <span className="inline-flex items-center gap-1.5 rounded-full bg-red-500/12 px-2.5 py-0.5 text-[11px] font-medium text-red-700 dark:text-red-300">
                <span className="size-1.5 rounded-full bg-red-500" />
                已用尽
            </span>
        );
    }
    return (
        <span className="inline-flex items-center gap-1.5 rounded-full bg-emerald-500/12 px-2.5 py-0.5 text-[11px] font-medium text-emerald-700 dark:text-emerald-300">
            <span className="size-1.5 rounded-full bg-emerald-500" />
            启用中
        </span>
    );
}

export function VideoApiPanel({ baseUrl, token }: Props) {
    const { message } = App.useApp();
    const copyText = useCopyText();

    const [tokens, setTokens] = useState<UserToken[]>([]);
    const [loadingTokens, setLoadingTokens] = useState(false);
    const [copyingId, setCopyingId] = useState<number | null>(null);
    const [copiedTag, setCopiedTag] = useState<string | null>(null);
    const [togglingId, setTogglingId] = useState<number | null>(null);

    const [videoModels, setVideoModels] = useState<VideoModelItem[]>([]);
    const [loadingModels, setLoadingModels] = useState(false);
    const [showPromoModels, setShowPromoModels] = useState(false);

    const [docLang, setDocLang] = useState<"curl" | "python">("curl");

    // Create / Edit Modal state
    const [editorOpen, setEditorOpen] = useState(false);
    const [editingToken, setEditingToken] = useState<UserToken | null>(null);
    const [savingToken, setSavingToken] = useState(false);
    const [formName, setFormName] = useState("");
    const [formUnlimited, setFormUnlimited] = useState(true);
    const [formQuotaYuan, setFormQuotaYuan] = useState<number>(50);
    const [formExpiry, setFormExpiry] = useState<ExpiryOption>("never");
    const [formAllowedModels, setFormAllowedModels] = useState<string[]>([]);

    const flashCopied = (tag: string) => {
        setCopiedTag(tag);
        window.setTimeout(() => setCopiedTag((prev) => (prev === tag ? null : prev)), 1600);
    };

    const loadTokens = useCallback(async () => {
        if (!token) return;
        setLoadingTokens(true);
        try {
            const list = await fetchUserTokens(baseUrl, token);
            setTokens(list);
        } catch (err) {
            void message.error(err instanceof Error ? err.message : "拉取 API 密钥列表失败");
        } finally {
            setLoadingTokens(false);
        }
    }, [baseUrl, message, token]);

    const loadVideoModels = useCallback(async () => {
        if (!token) return;
        setLoadingModels(true);
        try {
            const [models, variants, pricing] = await Promise.all([
                fetchUserModels(baseUrl, token).catch(() => [] as string[]),
                fetchModelCatalog(baseUrl, token, { force: true }).catch(() => [] as CatalogVariant[]),
                fetchPricingSnapshot(baseUrl).catch(() => null as PricingSnapshot | null),
            ]);
            const variantMap = new Map(variants.map((v) => [v.model, v]));
            const allIds = Array.from(new Set([...models, ...variants.map((v) => v.model)]));
            const items: VideoModelItem[] = [];

            for (const id of allIds) {
                const variant = variantMap.get(id);
                if (!isCatalogVideoModel(id, variant)) continue;
                const cap = videoModelCapability(id);
                if (cap && cap.available === false) continue;

                const resolutions = cap?.resolutions?.length ? cap.resolutions : ["720"];
                const ratios = cap?.ratios?.length ? cap.ratios : ["9:16", "16:9"];
                const defaultRes = videoModelDefaultResolution(id) || resolutions[0] || "720";
                const defaultSec = cap?.defaultSeconds || 15;
                const secMin = cap?.seconds?.min ?? defaultSec;
                const secMax = cap?.seconds?.max ?? defaultSec;
                const secondsText = secMin === secMax ? `${secMin}s` : `${secMin}~${secMax}s`;

                let priceText = "-";
                const entry = pricing?.models.get(id);
                const rawCost = estimateModelPrice(entry, { seconds: defaultSec, resolution: defaultRes });
                const ratio = pricing?.ratio ?? 1;
                if (rawCost !== null && rawCost > 0) {
                    const finalYuan = rawCost * ratio;
                    const isPerSec = entry?.billingExpr?.includes("seconds");
                    priceText = isPerSec
                        ? `约 ¥${finalYuan.toFixed(2)}（${defaultSec}s）`
                        : `¥${finalYuan.toFixed(2)} / 次`;
                }

                items.push({
                    id,
                    displayName: variant?.display_name || cap?.label || id,
                    resolutions: resolutions.map((r) => (r.endsWith("p") || r.endsWith("k") || r.endsWith("K") ? r : `${r}p`)),
                    ratios,
                    secondsText,
                    defaultSeconds: defaultSec,
                    defaultResolution: defaultRes.endsWith("p") ? defaultRes : `${defaultRes}p`,
                    maxImages: cap?.maxImages ?? 0,
                    maxVideos: cap?.maxVideos ?? 0,
                    maxAudios: cap?.maxAudios ?? 0,
                    priceText,
                    isDynamicPromo: RAW_SUPPLIER_MODEL_RE.test(id),
                });
            }

            items.sort((a, b) => {
                if (a.isDynamicPromo !== b.isDynamicPromo) return a.isDynamicPromo ? 1 : -1;
                const pa = PINNED_ORDER.indexOf(a.id);
                const pb = PINNED_ORDER.indexOf(b.id);
                if (pa !== -1 || pb !== -1) {
                    if (pa === -1) return 1;
                    if (pb === -1) return -1;
                    return pa - pb;
                }
                return a.displayName.localeCompare(b.displayName, "zh-CN");
            });

            setVideoModels(items);
        } finally {
            setLoadingModels(false);
        }
    }, [baseUrl, token]);

    useEffect(() => {
        void loadTokens();
        void loadVideoModels();
    }, [loadTokens, loadVideoModels]);

    const primaryVideoModels = useMemo(() => videoModels.filter((m) => !m.isDynamicPromo), [videoModels]);
    const promoVideoModels = useMemo(() => videoModels.filter((m) => m.isDynamicPromo), [videoModels]);
    const defaultSelectModelIds = useMemo(
        () => (primaryVideoModels.length > 0 ? primaryVideoModels : videoModels).map((m) => m.id),
        [primaryVideoModels, videoModels],
    );

    const openCreateModal = () => {
        setEditingToken(null);
        setFormName("");
        setFormUnlimited(true);
        setFormQuotaYuan(50);
        setFormExpiry("never");
        setFormAllowedModels(defaultSelectModelIds);
        setEditorOpen(true);
    };

    const openEditModal = (item: UserToken) => {
        setEditingToken(item);
        setFormName(item.name || "");
        setFormUnlimited(Boolean(item.unlimited_quota));
        setFormQuotaYuan(Number(quotaToYuan(item.remain_quota ?? 0).toFixed(2)) || 0);
        setFormExpiry("never");
        const existingLimits = (item.model_limits || "")
            .split(",")
            .map((s) => s.trim())
            .filter(Boolean);
        setFormAllowedModels(
            item.model_limits_enabled && existingLimits.length > 0 ? existingLimits : defaultSelectModelIds,
        );
        setEditorOpen(true);
    };

    const handleSaveToken = async () => {
        const trimmedName = formName.trim();
        if (!trimmedName) {
            void message.warning("请填写密钥名称");
            return;
        }
        if (defaultSelectModelIds.length > 0 && formAllowedModels.length === 0) {
            void message.warning("请至少选择一个允许调用的视频模型");
            return;
        }

        let expiredTime = -1;
        if (formExpiry !== "never") {
            const opt = EXPIRY_OPTIONS.find((item) => item.value === formExpiry);
            if (opt?.seconds) expiredTime = Math.floor(Date.now() / 1000) + opt.seconds;
        } else if (editingToken && editingToken.expired_time && editingToken.expired_time > 0) {
            expiredTime = editingToken.expired_time;
        }

        const modelLimitsList = formAllowedModels.length > 0 ? formAllowedModels : defaultSelectModelIds;
        const modelLimitsEnabled = modelLimitsList.length > 0;

        setSavingToken(true);
        try {
            if (editingToken) {
                await updateUserApiToken(baseUrl, token, {
                    id: editingToken.id,
                    name: trimmedName,
                    status: editingToken.status ?? 1,
                    unlimited_quota: formUnlimited,
                    remain_quota: formUnlimited ? 0 : yuanToQuota(formQuotaYuan),
                    expired_time: formExpiry === "never" ? -1 : expiredTime,
                    model_limits_enabled: modelLimitsEnabled,
                    model_limits: modelLimitsList.join(","),
                    allow_ips: editingToken.allow_ips || "",
                    group: editingToken.group || "default",
                });
                void message.success("API 密钥已更新");
            } else {
                await createUserApiToken(baseUrl, token, {
                    name: trimmedName,
                    unlimited_quota: formUnlimited,
                    remain_quota: formUnlimited ? 0 : yuanToQuota(formQuotaYuan),
                    expired_time: expiredTime,
                    model_limits_enabled: modelLimitsEnabled,
                    model_limits: modelLimitsList.join(","),
                    group: "default",
                });
                void message.success("API 密钥创建成功");
            }
            setEditorOpen(false);
            await loadTokens();
        } catch (err) {
            void message.error(err instanceof Error ? err.message : "保存 API 密钥失败");
        } finally {
            setSavingToken(false);
        }
    };

    const handleCopyKey = async (item: UserToken) => {
        setCopyingId(item.id);
        try {
            const fullKey = await fetchTokenFullKey(baseUrl, token, item.id);
            if (!fullKey) {
                void message.error("获取完整密钥失败，请稍后重试");
                return;
            }
            const formatted = fullKey.startsWith("sk-") ? fullKey : `sk-${fullKey}`;
            copyText(formatted, "已复制完整 API Key");
            flashCopied(`key-${item.id}`);
        } finally {
            setCopyingId(null);
        }
    };

    const handleToggleStatus = async (item: UserToken, enabled: boolean) => {
        setTogglingId(item.id);
        try {
            await updateUserApiTokenStatus(baseUrl, token, item.id, enabled ? 1 : 2);
            void message.success(enabled ? "已启用密钥" : "已禁用密钥");
            await loadTokens();
        } catch (err) {
            void message.error(err instanceof Error ? err.message : "修改状态失败");
        } finally {
            setTogglingId(null);
        }
    };

    const handleDeleteToken = async (item: UserToken) => {
        try {
            await deleteUserApiToken(baseUrl, token, item.id);
            void message.success("已删除 API 密钥");
            await loadTokens();
        } catch (err) {
            void message.error(err instanceof Error ? err.message : "删除失败");
        }
    };

    const sampleModel = primaryVideoModels[0]?.id || videoModels[0]?.id || "seedance-2.5-flash";
    const sampleSeconds = primaryVideoModels[0]?.defaultSeconds || 15;
    const sampleResolution = primaryVideoModels[0]?.defaultResolution || "720p";

    const curlSnippet = `# 1. 提交视频生成任务（支持纯文本或附加参考图 input_reference）
curl -X POST "${PUBLIC_VIDEO_API_BASE}/v1/videos" \\
  -H "Authorization: Bearer sk-你的API密钥" \\
  -F "model=${sampleModel}" \\
  -F "prompt=镜头缓慢推进，海边日落金色光影，电影质感" \\
  -F "seconds=${sampleSeconds}" \\
  -F "size=720x1280" \\
  -F "resolution=${sampleResolution}" \\
  -F "input_reference=@./ref1.png"

# 返回示例：{ "id": "task_xxxxxxxx", "status": "queued" }

# 2. 轮询任务状态（建议每 10~15 秒查询一次）
curl -X GET "${PUBLIC_VIDEO_API_BASE}/v1/videos/task_xxxxxxxx" \\
  -H "Authorization: Bearer sk-你的API密钥"

# 3. 当 status == "completed" 时获取成片下载地址
curl -X GET "${PUBLIC_VIDEO_API_BASE}/v1/videos/task_xxxxxxxx/content?format=json" \\
  -H "Authorization: Bearer sk-你的API密钥"

# 4. 查询当前 Key 余额与用量（500000 quota = 1 元）
curl -X GET "${PUBLIC_VIDEO_API_BASE}/api/usage/token/" \\
  -H "Authorization: Bearer sk-你的API密钥"`;

    const pythonSnippet = `import time
import requests

API_BASE = "${PUBLIC_VIDEO_API_BASE}"
API_KEY = "sk-你的API密钥"
HEADERS = {"Authorization": f"Bearer {API_KEY}"}

# 1. 提交视频生成任务（纯文生视频可去掉 files 参数）
data = {
    "model": "${sampleModel}",
    "prompt": "镜头缓慢推进，海边日落金色光影，电影质感",
    "seconds": "${sampleSeconds}",
    "size": "720x1280",
    "resolution": "${sampleResolution}",
}
with open("ref1.png", "rb") as f:
    resp = requests.post(
        f"{API_BASE}/v1/videos",
        headers=HEADERS,
        data=data,
        files=[("input_reference", ("ref1.png", f, "image/png"))],
        timeout=120,
    )
resp.raise_for_status()
task_id = resp.json()["id"]
print("已提交任务:", task_id)

# 2. 轮询直到生成完成
while True:
    time.sleep(15)
    r = requests.get(f"{API_BASE}/v1/videos/{task_id}", headers=HEADERS, timeout=30)
    r.raise_for_status()
    info = r.json()
    status = info.get("status")
    print("当前状态:", status)
    if status == "completed":
        video_url = info.get("video_url")
        if not video_url:
            meta = requests.get(
                f"{API_BASE}/v1/videos/{task_id}/content?format=json",
                headers=HEADERS,
                timeout=60,
            ).json()
            video_url = meta.get("url")
        print("成片地址:", video_url)
        break
    if status in ("failed", "cancelled"):
        raise RuntimeError(info.get("error", {}).get("message", "生成失败"))`;

    const activeCode = docLang === "curl" ? curlSnippet : pythonSnippet;
    const enabledCount = tokens.filter((t) => t.status !== 2 && t.status !== 3 && t.status !== 4).length;

    return (
        <div className="space-y-6">
            {/* Hero 接入概览 */}
            <div className="relative overflow-hidden rounded-2xl border border-stone-200/90 bg-gradient-to-br from-white via-stone-50/70 to-amber-50/40 p-6 shadow-[0_1px_2px_rgba(0,0,0,0.03)] dark:border-stone-800 dark:from-stone-900 dark:via-stone-900 dark:to-amber-950/20">
                <div className="flex flex-wrap items-start justify-between gap-4">
                    <div className="space-y-1.5">
                        <div className="flex flex-wrap items-center gap-2">
                            <span className="inline-flex size-8 items-center justify-center rounded-xl bg-stone-900 text-amber-400 shadow-sm dark:bg-amber-500/15 dark:text-amber-400">
                                <Sparkles className="size-4" />
                            </span>
                            <h2 className="m-0 text-base font-semibold tracking-tight text-stone-900 dark:text-stone-100">
                                视频生成开放 API
                            </h2>
                            <span className="inline-flex items-center rounded-full border border-emerald-500/25 bg-emerald-500/10 px-2.5 py-0.5 text-[11px] font-medium text-emerald-700 dark:text-emerald-300">
                                仅开放视频能力
                            </span>
                        </div>
                        <p className="m-0 max-w-2xl text-xs leading-5 text-stone-500 dark:text-stone-400">
                            使用下方 API 密钥即可在外部脚本或工作流中异步提交视频任务，与当前钱包共用余额，生成失败自动原路退费，单次参考素材上传上限 50MB。
                        </p>
                    </div>
                    <div className="inline-flex items-center gap-1.5 rounded-full border border-stone-200 bg-white/80 px-3 py-1 text-xs text-stone-600 dark:border-stone-700 dark:bg-stone-800/80 dark:text-stone-300">
                        <ShieldCheck className="size-3.5 text-emerald-500" />
                        <span>Bearer Token 鉴权</span>
                    </div>
                </div>

                {/* Endpoint 复制条 */}
                <div className="mt-4 grid grid-cols-1 gap-2.5 sm:grid-cols-2">
                    <button
                        type="button"
                        onClick={() => {
                            copyText(PUBLIC_VIDEO_API_BASE, "已复制 Base URL");
                            flashCopied("base-url");
                        }}
                        className="group flex cursor-pointer items-center justify-between gap-3 rounded-xl border border-stone-200/90 bg-white/90 px-3.5 py-2.5 text-left transition hover:border-stone-300 hover:shadow-xs dark:border-stone-700/80 dark:bg-stone-950/60 dark:hover:border-stone-600"
                    >
                        <div className="min-w-0">
                            <div className="text-[11px] font-medium text-stone-400">Base URL</div>
                            <div className="mt-0.5 truncate font-mono text-[13px] font-medium text-stone-800 dark:text-stone-100">
                                {PUBLIC_VIDEO_API_BASE}
                            </div>
                        </div>
                        <span className="flex size-7 shrink-0 items-center justify-center rounded-lg bg-stone-100 text-stone-500 transition group-hover:bg-stone-200 group-hover:text-stone-900 dark:bg-stone-800 dark:text-stone-400 dark:group-hover:bg-stone-700 dark:group-hover:text-stone-100">
                            {copiedTag === "base-url" ? <Check className="size-3.5 text-emerald-500" /> : <Copy className="size-3.5" />}
                        </span>
                    </button>

                    <button
                        type="button"
                        onClick={() => {
                            copyText(`${PUBLIC_VIDEO_API_BASE}/v1/videos`, "已复制视频接口地址");
                            flashCopied("video-endpoint");
                        }}
                        className="group flex cursor-pointer items-center justify-between gap-3 rounded-xl border border-stone-200/90 bg-white/90 px-3.5 py-2.5 text-left transition hover:border-stone-300 hover:shadow-xs dark:border-stone-700/80 dark:bg-stone-950/60 dark:hover:border-stone-600"
                    >
                        <div className="min-w-0">
                            <div className="flex items-center gap-1.5 text-[11px] font-medium text-stone-400">
                                <span className="rounded bg-emerald-500/15 px-1.5 py-0.2 font-mono text-[10px] font-semibold text-emerald-700 dark:text-emerald-300">
                                    POST
                                </span>
                                <span>视频任务提交接口</span>
                            </div>
                            <div className="mt-0.5 truncate font-mono text-[13px] font-medium text-stone-800 dark:text-stone-100">
                                {PUBLIC_VIDEO_API_BASE}/v1/videos
                            </div>
                        </div>
                        <span className="flex size-7 shrink-0 items-center justify-center rounded-lg bg-stone-100 text-stone-500 transition group-hover:bg-stone-200 group-hover:text-stone-900 dark:bg-stone-800 dark:text-stone-400 dark:group-hover:bg-stone-700 dark:group-hover:text-stone-100">
                            {copiedTag === "video-endpoint" ? <Check className="size-3.5 text-emerald-500" /> : <Copy className="size-3.5" />}
                        </span>
                    </button>
                </div>
            </div>

            {/* 我的 API 密钥 */}
            <div className="overflow-hidden rounded-2xl border border-stone-200/90 bg-white shadow-[0_1px_2px_rgba(0,0,0,0.03)] dark:border-stone-800 dark:bg-stone-900">
                <div className="flex flex-wrap items-center justify-between gap-3 border-b border-stone-100 px-5 py-4 dark:border-stone-800">
                    <div className="flex items-center gap-2.5">
                        <div className="flex size-8 items-center justify-center rounded-xl bg-amber-500/12 text-amber-600 dark:text-amber-400">
                            <KeyRound className="size-4" />
                        </div>
                        <div>
                            <div className="flex items-center gap-2">
                                <span className="text-sm font-semibold text-stone-900 dark:text-stone-100">API 密钥</span>
                                <span className="rounded-full bg-stone-100 px-2 py-0.5 text-[11px] font-medium text-stone-500 dark:bg-stone-800 dark:text-stone-400">
                                    {enabledCount} 个启用 · 共 {tokens.length} 个
                                </span>
                            </div>
                            <div className="text-[11px] text-stone-400 dark:text-stone-500">
                                建议为不同外部项目创建独立密钥，方便按项目设置额度上限或随时停用
                            </div>
                        </div>
                    </div>

                    <div className="flex items-center gap-2">
                        <Tooltip title="刷新列表">
                            <Button
                                size="middle"
                                type="text"
                                className="!flex !size-8 !items-center !justify-center !rounded-lg"
                                icon={<RefreshCw className={`size-3.5 ${loadingTokens ? "animate-spin" : ""}`} />}
                                onClick={() => void loadTokens()}
                            />
                        </Tooltip>
                        <Button
                            type="primary"
                            className="!rounded-lg !font-medium"
                            icon={<Plus className="size-4" />}
                            onClick={openCreateModal}
                        >
                            新建密钥
                        </Button>
                    </div>
                </div>

                {tokens.length === 0 ? (
                    <div className="flex flex-col items-center justify-center gap-3 px-6 py-12 text-center">
                        <div className="grid size-11 place-items-center rounded-2xl bg-stone-100 text-stone-400 dark:bg-stone-800">
                            <KeyRound className="size-5" />
                        </div>
                        <div className="space-y-1">
                            <div className="text-sm font-medium text-stone-800 dark:text-stone-200">
                                {loadingTokens ? "正在加载密钥…" : "还没有 API 密钥"}
                            </div>
                            <div className="text-xs text-stone-400">创建一个独立密钥即可开始通过 API 调用视频模型</div>
                        </div>
                        {!loadingTokens ? (
                            <Button type="primary" icon={<Plus className="size-4" />} onClick={openCreateModal}>
                                创建第一个 API 密钥
                            </Button>
                        ) : null}
                    </div>
                ) : (
                    <div className="divide-y divide-stone-100 dark:divide-stone-800/80">
                        {tokens.map((item) => {
                            const masked = item.key?.startsWith("sk-") ? item.key : `sk-${item.key || ""}`;
                            const isDefaultCanvasKey = (item.name || "").trim() === "默认";
                            const modelCount = item.model_limits_enabled
                                ? (item.model_limits || "")
                                      .split(",")
                                      .map((s) => s.trim())
                                      .filter(Boolean).length
                                : 0;
                            const isCopied = copiedTag === `key-${item.id}`;
                            return (
                                <div
                                    key={item.id}
                                    className="flex flex-col gap-3 px-5 py-4 transition hover:bg-stone-50/70 sm:flex-row sm:items-center sm:justify-between dark:hover:bg-stone-800/30"
                                >
                                    <div className="min-w-0 flex-1 space-y-2">
                                        <div className="flex flex-wrap items-center gap-2">
                                            <span className="truncate text-sm font-semibold text-stone-900 dark:text-stone-100">
                                                {item.name || `密钥 #${item.id}`}
                                            </span>
                                            <StatusPill status={item.status} />
                                            {isDefaultCanvasKey ? (
                                                <Tooltip title="网页画布默认使用的令牌，建议保留勿删，对外分发请新建独立密钥">
                                                    <span className="rounded-full border border-amber-500/25 bg-amber-500/10 px-2 py-0.5 text-[11px] font-medium text-amber-700 dark:text-amber-300">
                                                        网页内置
                                                    </span>
                                                </Tooltip>
                                            ) : null}
                                            <span className="rounded-full bg-stone-100 px-2 py-0.5 text-[11px] text-stone-500 dark:bg-stone-800 dark:text-stone-400">
                                                {item.model_limits_enabled ? `限定 ${modelCount} 个模型` : "全部视频模型"}
                                            </span>
                                        </div>

                                        <div className="flex flex-wrap items-center gap-x-4 gap-y-1.5 text-xs text-stone-500 dark:text-stone-400">
                                            <code className="rounded-md border border-stone-200/80 bg-stone-100/80 px-2 py-0.5 font-mono text-[11.5px] text-stone-700 dark:border-stone-700 dark:bg-stone-800/90 dark:text-stone-200">
                                                {masked}
                                            </code>
                                            <span>
                                                额度：
                                                <strong className="font-mono font-medium text-stone-700 dark:text-stone-200">
                                                    {item.unlimited_quota ? "不限" : formatQuotaYuan(item.remain_quota ?? 0)}
                                                </strong>
                                            </span>
                                            <span>
                                                已用：
                                                <strong className="font-mono font-medium text-stone-700 dark:text-stone-200">
                                                    {formatQuotaYuan(item.used_quota ?? 0)}
                                                </strong>
                                            </span>
                                            <span>有效期：{formatTimestamp(item.expired_time)}</span>
                                        </div>
                                    </div>

                                    <div className="flex shrink-0 items-center gap-2">
                                        <Button
                                            size="small"
                                            loading={copyingId === item.id}
                                            className="!inline-flex !h-8 !items-center !gap-1.5 !rounded-lg !px-3 !text-xs !font-medium"
                                            icon={
                                                isCopied ? (
                                                    <Check className="size-3.5 text-emerald-500" />
                                                ) : (
                                                    <Copy className="size-3.5" />
                                                )
                                            }
                                            onClick={() => void handleCopyKey(item)}
                                        >
                                            {isCopied ? "已复制" : "复制 Key"}
                                        </Button>

                                        <div className="flex items-center gap-1 rounded-lg border border-stone-200/80 bg-stone-50/80 px-1.5 py-0.5 dark:border-stone-700/80 dark:bg-stone-800/60">
                                            <Tooltip title={item.status === 2 ? "启用密钥" : "禁用密钥"}>
                                                <Switch
                                                    size="small"
                                                    checked={item.status !== 2}
                                                    loading={togglingId === item.id}
                                                    disabled={item.status === 3 || item.status === 4}
                                                    onChange={(checked) => void handleToggleStatus(item, checked)}
                                                />
                                            </Tooltip>
                                            <Tooltip title="编辑配置">
                                                <Button
                                                    size="small"
                                                    type="text"
                                                    className="!size-7 !min-w-7 !p-0"
                                                    icon={<Pencil className="size-3.5" />}
                                                    onClick={() => openEditModal(item)}
                                                />
                                            </Tooltip>
                                            <Popconfirm
                                                title={isDefaultCanvasKey ? "确定删除网页内置默认密钥？" : "确定删除该 API 密钥？"}
                                                description={
                                                    isDefaultCanvasKey
                                                        ? "删除后使用该 Key 的调用会失效（网页端会自动重新生成新默认 Key）。"
                                                        : "删除后所有使用该密钥的外部调用将立即失效，无法恢复。"
                                                }
                                                okText="删除"
                                                cancelText="取消"
                                                okButtonProps={{ danger: true }}
                                                onConfirm={() => void handleDeleteToken(item)}
                                            >
                                                <Tooltip title="删除密钥">
                                                    <Button
                                                        size="small"
                                                        type="text"
                                                        danger
                                                        className="!size-7 !min-w-7 !p-0"
                                                        icon={<Trash2 className="size-3.5" />}
                                                    />
                                                </Tooltip>
                                            </Popconfirm>
                                        </div>
                                    </div>
                                </div>
                            );
                        })}
                    </div>
                )}
            </div>

            {/* 可用视频模型与价格表 */}
            <div className="overflow-hidden rounded-2xl border border-stone-200/90 bg-white shadow-[0_1px_2px_rgba(0,0,0,0.03)] dark:border-stone-800 dark:bg-stone-900">
                <div className="flex flex-wrap items-center justify-between gap-2 border-b border-stone-100 px-5 py-4 dark:border-stone-800">
                    <div className="flex items-center gap-2.5">
                        <div className="flex size-8 items-center justify-center rounded-xl bg-emerald-500/12 text-emerald-600 dark:text-emerald-400">
                            <Video className="size-4" />
                        </div>
                        <div>
                            <div className="text-sm font-semibold text-stone-900 dark:text-stone-100">可用视频模型与定价</div>
                            <div className="text-[11px] text-stone-400 dark:text-stone-500">
                                统一自有模型 ID，点击即可复制填入请求体 <code className="font-mono">model</code> 字段
                            </div>
                        </div>
                    </div>
                    <Button
                        size="small"
                        type="text"
                        icon={<RefreshCw className={`size-3.5 ${loadingModels ? "animate-spin" : ""}`} />}
                        onClick={() => void loadVideoModels()}
                    >
                        刷新
                    </Button>
                </div>

                {videoModels.length === 0 ? (
                    <div className="py-10 text-center text-xs text-stone-400">
                        {loadingModels ? "正在加载可用视频模型…" : "暂无可用视频模型"}
                    </div>
                ) : (
                    <>
                        <div className="overflow-x-auto">
                            <table className="w-full border-collapse text-left">
                                <thead>
                                    <tr className="border-b border-stone-100 bg-stone-50/70 text-[11px] font-medium uppercase tracking-wide text-stone-400 dark:border-stone-800 dark:bg-stone-800/40 dark:text-stone-500">
                                        <th className="px-5 py-2.5">模型名称</th>
                                        <th className="px-4 py-2.5">调用 Model ID</th>
                                        <th className="px-4 py-2.5">支持规格</th>
                                        <th className="px-5 py-2.5 text-right">参考单价</th>
                                    </tr>
                                </thead>
                                <tbody className="divide-y divide-stone-100 text-xs dark:divide-stone-800/80">
                                    {(showPromoModels ? videoModels : primaryVideoModels.length > 0 ? primaryVideoModels : videoModels).map(
                                        (m) => {
                                            const modelCopied = copiedTag === `model-${m.id}`;
                                            return (
                                                <tr
                                                    key={m.id}
                                                    className="transition hover:bg-stone-50/70 dark:hover:bg-stone-800/30"
                                                >
                                                    <td className="whitespace-nowrap px-5 py-3.5">
                                                        <div className="font-medium text-stone-900 dark:text-stone-100">
                                                            {m.displayName}
                                                        </div>
                                                    </td>
                                                    <td className="whitespace-nowrap px-4 py-3.5">
                                                        <button
                                                            type="button"
                                                            onClick={() => {
                                                                copyText(m.id, `已复制模型 ID：${m.id}`);
                                                                flashCopied(`model-${m.id}`);
                                                            }}
                                                            className="group inline-flex cursor-pointer items-center gap-1.5 rounded-lg border border-stone-200 bg-stone-50 px-2.5 py-1 font-mono text-[12px] font-medium text-stone-800 transition hover:border-amber-500/60 hover:bg-amber-50/60 hover:text-amber-700 dark:border-stone-700 dark:bg-stone-800/80 dark:text-stone-200 dark:hover:border-amber-400/60 dark:hover:bg-amber-500/10 dark:hover:text-amber-300"
                                                            title="点击复制 Model ID"
                                                        >
                                                            <span>{m.id}</span>
                                                            {modelCopied ? (
                                                                <Check className="size-3 text-emerald-500" />
                                                            ) : (
                                                                <Copy className="size-3 opacity-45 transition group-hover:opacity-100" />
                                                            )}
                                                        </button>
                                                    </td>
                                                    <td className="px-4 py-3.5 text-[11.5px] text-stone-500 dark:text-stone-400">
                                                        <div className="flex flex-wrap items-center gap-1.5">
                                                            <span className="rounded bg-stone-100 px-1.5 py-0.5 text-stone-600 dark:bg-stone-800 dark:text-stone-300">
                                                                {m.resolutions.join(" / ")}
                                                            </span>
                                                            <span className="rounded bg-stone-100 px-1.5 py-0.5 text-stone-600 dark:bg-stone-800 dark:text-stone-300">
                                                                {m.secondsText}
                                                            </span>
                                                            <span className="text-stone-400">
                                                                最多 {m.maxImages} 图
                                                                {m.maxVideos > 0 ? ` · ${m.maxVideos} 视频` : ""}
                                                                {m.maxAudios > 0 ? ` · ${m.maxAudios} 音频` : ""}
                                                            </span>
                                                        </div>
                                                    </td>
                                                    <td className="whitespace-nowrap px-5 py-3.5 text-right font-mono text-[13px] font-semibold text-stone-900 dark:text-amber-300">
                                                        {m.priceText}
                                                    </td>
                                                </tr>
                                            );
                                        },
                                    )}
                                </tbody>
                            </table>
                        </div>
                        {promoVideoModels.length > 0 && primaryVideoModels.length > 0 ? (
                            <div className="border-t border-stone-100 px-5 py-2.5 text-center dark:border-stone-800">
                                <button
                                    type="button"
                                    onClick={() => setShowPromoModels((v) => !v)}
                                    className="inline-flex cursor-pointer items-center gap-1 text-xs text-stone-500 transition hover:text-stone-900 dark:text-stone-400 dark:hover:text-stone-100"
                                >
                                    {showPromoModels ? (
                                        <>
                                            <ChevronUp className="size-3.5" />
                                            收起更多特惠线路
                                        </>
                                    ) : (
                                        <>
                                            <ChevronDown className="size-3.5" />
                                            展开更多特惠线路（{promoVideoModels.length} 个）
                                        </>
                                    )}
                                </button>
                            </div>
                        ) : null}
                    </>
                )}
            </div>

            {/* 快速接入文档 */}
            <div className="overflow-hidden rounded-2xl border border-stone-200/90 bg-white shadow-[0_1px_2px_rgba(0,0,0,0.03)] dark:border-stone-800 dark:bg-stone-900">
                <div className="flex flex-wrap items-center justify-between gap-2 border-b border-stone-100 px-5 py-4 dark:border-stone-800">
                    <div className="flex items-center gap-2.5">
                        <div className="flex size-8 items-center justify-center rounded-xl bg-blue-500/12 text-blue-600 dark:text-blue-400">
                            <Code2 className="size-4" />
                        </div>
                        <div>
                            <div className="text-sm font-semibold text-stone-900 dark:text-stone-100">快速接入示例</div>
                            <div className="text-[11px] text-stone-400 dark:text-stone-500">
                                标准异步任务模式：提交任务 → 轮询状态 → 获取成片地址
                            </div>
                        </div>
                    </div>
                </div>

                <div className="space-y-4 p-5">
                    {/* 精致代码窗口 */}
                    <div className="overflow-hidden rounded-xl border border-stone-800 bg-[#0d1117] shadow-sm">
                        <div className="flex flex-wrap items-center justify-between gap-2 border-b border-white/10 bg-white/[0.03] px-4 py-2.5">
                            <div className="flex items-center gap-3">
                                <span className="inline-flex items-center gap-1.5 text-xs font-medium text-stone-300">
                                    <Terminal className="size-3.5 text-amber-400" />
                                    请求示例
                                </span>
                                <div className="inline-flex rounded-lg bg-white/[0.06] p-0.5 text-xs">
                                    {(["curl", "python"] as const).map((lang) => (
                                        <button
                                            key={lang}
                                            type="button"
                                            onClick={() => setDocLang(lang)}
                                            className={`cursor-pointer rounded-md px-2.5 py-1 font-medium transition ${
                                                docLang === lang
                                                    ? "bg-white/15 text-white shadow-xs"
                                                    : "text-stone-400 hover:text-stone-200"
                                            }`}
                                        >
                                            {lang === "curl" ? "cURL" : "Python"}
                                        </button>
                                    ))}
                                </div>
                            </div>
                            <button
                                type="button"
                                onClick={() => {
                                    copyText(activeCode, "已复制示例代码");
                                    flashCopied(`code-${docLang}`);
                                }}
                                className="inline-flex cursor-pointer items-center gap-1.5 rounded-lg border border-white/10 bg-white/[0.06] px-2.5 py-1 text-xs font-medium text-stone-200 transition hover:bg-white/15"
                            >
                                {copiedTag === `code-${docLang}` ? (
                                    <>
                                        <Check className="size-3.5 text-emerald-400" />
                                        已复制
                                    </>
                                ) : (
                                    <>
                                        <Copy className="size-3.5" />
                                        复制代码
                                    </>
                                )}
                            </button>
                        </div>
                        <pre className="thin-scrollbar m-0 overflow-x-auto p-4 font-mono text-[12px] leading-6 text-stone-200">
                            <code>{activeCode}</code>
                        </pre>
                    </div>

                    {/* 请求字段速查 */}
                    <div className="overflow-x-auto rounded-xl border border-stone-200/80 dark:border-stone-800">
                        <table className="w-full border-collapse text-left text-xs">
                            <thead>
                                <tr className="border-b border-stone-100 bg-stone-50/80 text-[11px] font-medium text-stone-400 dark:border-stone-800 dark:bg-stone-800/40 dark:text-stone-500">
                                    <th className="px-4 py-2.5">字段名</th>
                                    <th className="px-3 py-2.5">必填</th>
                                    <th className="px-4 py-2.5">说明</th>
                                </tr>
                            </thead>
                            <tbody className="divide-y divide-stone-100 text-stone-700 dark:divide-stone-800/80 dark:text-stone-300">
                                {[
                                    ["model", true, "视频模型 ID，直接从上方模型列表点击复制"],
                                    ["prompt", true, "视频生成提示词；引用参考图时按顺序写「图片1」「图片2」"],
                                    ["seconds", false, "生成时长（秒），需落在所选模型支持的秒数区间内"],
                                    ["size", false, "输出宽高（如 720x1280 竖屏 9:16、1280x720 横屏 16:9）"],
                                    ["resolution", false, "清晰度档位（如 480p / 720p / 1080p，需所选模型支持）"],
                                    ["input_reference", false, "multipart 文件字段，可重复传入多张参考图（总请求体 ≤ 50MB）"],
                                    ["videos / audios", false, "参考视频 / 参考音频文件字段（仅支持该能力的模型可用）"],
                                ].map(([field, req, desc]) => (
                                    <tr key={String(field)}>
                                        <td className="whitespace-nowrap px-4 py-2.5 font-mono text-[12px] font-medium text-stone-900 dark:text-stone-100">
                                            {String(field)}
                                        </td>
                                        <td className="whitespace-nowrap px-3 py-2.5">
                                            {req ? (
                                                <span className="rounded bg-amber-500/12 px-1.5 py-0.5 text-[10.5px] font-medium text-amber-700 dark:text-amber-300">
                                                    必填
                                                </span>
                                            ) : (
                                                <span className="text-[11px] text-stone-400">可选</span>
                                            )}
                                        </td>
                                        <td className="px-4 py-2.5 text-stone-500 dark:text-stone-400">{String(desc)}</td>
                                    </tr>
                                ))}
                            </tbody>
                        </table>
                    </div>
                </div>
            </div>

            {/* 新建 / 编辑 API 密钥弹窗 */}
            <Modal
                open={editorOpen}
                onCancel={() => setEditorOpen(false)}
                title={editingToken ? "编辑 API 密钥" : "新建视频 API 密钥"}
                okText={editingToken ? "保存修改" : "立即创建"}
                cancelText="取消"
                confirmLoading={savingToken}
                onOk={() => void handleSaveToken()}
                centered
                width={520}
            >
                <div className="space-y-4 pt-2">
                    <div>
                        <div className="mb-1.5 text-xs font-medium text-stone-600 dark:text-stone-300">密钥名称</div>
                        <Input
                            value={formName}
                            onChange={(e) => setFormName(e.target.value)}
                            placeholder="例如：短剧批量脚本 / 外部合作方 A"
                            maxLength={50}
                        />
                    </div>

                    <div className="flex items-center justify-between gap-3 rounded-xl border border-stone-200 bg-stone-50/70 px-3.5 py-3 dark:border-stone-700 dark:bg-stone-800/50">
                        <div>
                            <div className="text-xs font-medium text-stone-800 dark:text-stone-100">不限额度（共用钱包余额）</div>
                            <div className="mt-0.5 text-[11px] text-stone-400">关闭后可为该密钥设置独立消费上限，防止外部超额调用</div>
                        </div>
                        <Switch checked={formUnlimited} onChange={setFormUnlimited} />
                    </div>

                    {!formUnlimited ? (
                        <div>
                            <div className="mb-1.5 text-xs font-medium text-stone-600 dark:text-stone-300">密钥可用额度上限（元）</div>
                            <InputNumber
                                min={0}
                                max={100000}
                                step={10}
                                precision={2}
                                prefix="¥"
                                value={formQuotaYuan}
                                onChange={(v) => setFormQuotaYuan(Number(v) || 0)}
                                className="!w-full"
                            />
                        </div>
                    ) : null}

                    <div>
                        <div className="mb-1.5 text-xs font-medium text-stone-600 dark:text-stone-300">有效期</div>
                        <Select
                            value={formExpiry}
                            onChange={setFormExpiry}
                            className="w-full"
                            options={EXPIRY_OPTIONS.map((o) => ({ value: o.value, label: o.label }))}
                        />
                    </div>

                    <div>
                        <div className="mb-1.5 flex items-center justify-between text-xs">
                            <span className="font-medium text-stone-600 dark:text-stone-300">允许调用的视频模型</span>
                            {defaultSelectModelIds.length > 0 ? (
                                <button
                                    type="button"
                                    className="cursor-pointer text-xs font-medium text-amber-600 hover:text-amber-500 dark:text-amber-400"
                                    onClick={() => setFormAllowedModels(defaultSelectModelIds)}
                                >
                                    全选标准视频模型
                                </button>
                            ) : null}
                        </div>
                        <Select
                            mode="multiple"
                            value={formAllowedModels}
                            onChange={setFormAllowedModels}
                            placeholder="选择该密钥允许调用的视频模型"
                            className="w-full"
                            options={videoModels.map((m) => ({
                                value: m.id,
                                label: `${m.displayName} (${m.id})`,
                            }))}
                        />
                        <div className="mt-1.5 text-[11px] text-stone-400">
                            开放接口仅支持视频生成，已自动限定为视频模型白名单。
                        </div>
                    </div>
                </div>
            </Modal>
        </div>
    );
}
