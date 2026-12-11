import { useCallback, useEffect, useMemo, useState } from "react";
import { App, Button, Input, InputNumber, Modal, Popconfirm, Select, Switch, Tooltip } from "antd";
import {
    Check,
    ChevronDown,
    ChevronUp,
    Clock,
    Copy,
    Film,
    Image as ImageIcon,
    KeyRound,
    Music,
    Pencil,
    Plus,
    RefreshCw,
    Search,
    ShieldCheck,
    Terminal,
    Trash2,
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
    "seedance-2.5-flash-fixed",
    "seedance-2.5-flash-promo",
    "seedance-2.5-per-sec",
    "happywan",
    "seedance-2.0-mini",
    "seedance-2.0-fast",
    "seedance-2.0-fast-plus",
];

type Props = {
    baseUrl: string;
    token: string;
};

type ModelTierPrice = {
    resolution: string;
    price: number;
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
    billingMode: "call" | "second";
    /** 按次：最低档位单价；按秒：最低档位每秒单价 */
    unitPrice: number | null;
    tierPrices: ModelTierPrice[];
    priceMain: string;
    priceUnit: string;
    priceSub: string;
    series: "sd25" | "sd20" | "other";
    isDynamicPromo: boolean;
};

type FilterKey = "all" | "call" | "second" | "sd25" | "sd20" | "other";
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

function normalizeResLabel(res: string): string {
    const lower = res.toLowerCase();
    if (lower === "2k" || lower === "4k") return lower.toUpperCase();
    return lower.endsWith("p") ? lower : `${lower}p`;
}

function classifySeries(id: string): "sd25" | "sd20" | "other" {
    if (/seedance-?2\.5|sd-?2\.5/i.test(id)) return "sd25";
    if (/seedance-?2\.0|sd-?2\.0/i.test(id)) return "sd20";
    return "other";
}

function isCatalogVideoModel(modelId: string, variant?: CatalogVariant): boolean {
    if (variant?.capabilities?.modality?.output?.includes("video")) return true;
    const cap = videoModelCapability(modelId);
    if (cap) return cap.available !== false;
    return /(?:seedance|sora|veo|kling|runway|luma|minimax|vidu|wanx|happywan|wan-?3|magi|sd-?2\.5|video)/i.test(modelId);
}

function formatPriceDigits(price: number, isPerSec: boolean): string {
    if (!isPerSec) return price.toFixed(2);
    // 保留 2~3 位有效小数，去掉尾部冗余 0（如 0.300 -> 0.30，0.132 -> 0.132）
    const s3 = price.toFixed(3);
    return s3.endsWith("0") ? price.toFixed(2) : s3;
}

/** 将展示名末尾的括号补充说明拆成副标题，避免超长名称撑宽表格或生硬折行 */
function splitDisplayName(raw: string): { title: string; note: string } {
    const match = raw.trim().match(/^(.+?)\s*[（(]([^）)]+)[）)]\s*$/);
    if (!match) return { title: raw.trim(), note: "" };
    return { title: match[1].trim(), note: match[2].trim() };
}

function StatusDot({ status }: { status?: number }) {
    if (status === 2) {
        return (
            <span className="inline-flex items-center gap-1.5 rounded-md bg-stone-100 px-2 py-0.5 text-[11px] font-medium text-stone-500 dark:bg-stone-800 dark:text-stone-400">
                <span className="size-1.5 rounded-full bg-stone-400" />
                已禁用
            </span>
        );
    }
    if (status === 3) {
        return (
            <span className="inline-flex items-center gap-1.5 rounded-md bg-amber-50 px-2 py-0.5 text-[11px] font-medium text-amber-700 dark:bg-amber-500/10 dark:text-amber-300">
                <span className="size-1.5 rounded-full bg-amber-500" />
                已过期
            </span>
        );
    }
    if (status === 4) {
        return (
            <span className="inline-flex items-center gap-1.5 rounded-md bg-red-50 px-2 py-0.5 text-[11px] font-medium text-red-700 dark:bg-red-500/10 dark:text-red-300">
                <span className="size-1.5 rounded-full bg-red-500" />
                已用尽
            </span>
        );
    }
    return (
        <span className="inline-flex items-center gap-1.5 rounded-md bg-emerald-50 px-2 py-0.5 text-[11px] font-medium text-emerald-700 dark:bg-emerald-500/10 dark:text-emerald-300">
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
    const [modelSearch, setModelSearch] = useState("");
    const [modelFilter, setModelFilter] = useState<FilterKey>("all");

    const [docLang, setDocLang] = useState<"curl" | "python">("curl");
    const [docModelId, setDocModelId] = useState<string>("");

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

                const rawResolutions = cap?.resolutions?.length ? cap.resolutions : ["720"];
                const resolutions = rawResolutions.map(normalizeResLabel);
                const ratios = cap?.ratios?.length ? cap.ratios : ["9:16", "16:9"];
                const defaultResRaw = videoModelDefaultResolution(id) || rawResolutions[0] || "720";
                const defaultResLabel = normalizeResLabel(defaultResRaw);
                const defaultSec = cap?.defaultSeconds || 15;
                const secMin = cap?.seconds?.min ?? defaultSec;
                const secMax = cap?.seconds?.max ?? defaultSec;
                const secondsText = secMin === secMax ? `${secMin}s` : `${secMin}~${secMax}s`;

                const entry = pricing?.models.get(id);
                const ratio = pricing?.ratio ?? 1;
                const isPerSec = Boolean(entry?.billingExpr?.includes("seconds"));
                const billingMode: "call" | "second" = isPerSec ? "second" : "call";

                // 逐分辨率计算精确单价（按次：单次价；按秒：每秒价）
                const tierPrices: ModelTierPrice[] = [];
                for (let i = 0; i < rawResolutions.length; i += 1) {
                    const rRaw = rawResolutions[i];
                    const rLabel = resolutions[i];
                    const rawCost = estimateModelPrice(entry, {
                        seconds: isPerSec ? 1 : defaultSec,
                        resolution: rRaw,
                    });
                    if (rawCost !== null && rawCost > 0) {
                        tierPrices.push({ resolution: rLabel, price: rawCost * ratio });
                    }
                }

                let unitPrice: number | null = null;
                let priceMain = "-";
                let priceUnit = "";
                let priceSub = "";

                if (tierPrices.length > 0) {
                    const uniquePrices = Array.from(new Set(tierPrices.map((t) => t.price.toFixed(4))));
                    const minTier = tierPrices.reduce((acc, cur) => (cur.price < acc.price ? cur : acc), tierPrices[0]);
                    unitPrice = minTier.price;
                    priceMain = `¥${formatPriceDigits(minTier.price, isPerSec)}`;
                    const hasMultipleDistinctPrices = uniquePrices.length > 1;
                    priceUnit = isPerSec
                        ? hasMultipleDistinctPrices
                            ? "/ 秒起"
                            : "/ 秒"
                        : hasMultipleDistinctPrices
                          ? "/ 次起"
                          : "/ 次";

                    if (hasMultipleDistinctPrices) {
                        priceSub = tierPrices
                            .map((t) => `${t.resolution} ¥${formatPriceDigits(t.price, isPerSec)}`)
                            .join(" · ");
                    } else if (isPerSec) {
                        const estSec = Math.min(Math.max(15, secMin), secMax);
                        priceSub = `${estSec}s 约 ¥${(minTier.price * estSec).toFixed(2)}`;
                    }
                } else {
                    const fallbackCost = estimateModelPrice(entry, { seconds: defaultSec, resolution: defaultResRaw });
                    if (fallbackCost !== null && fallbackCost > 0) {
                        unitPrice = fallbackCost * ratio;
                        priceMain = `¥${unitPrice.toFixed(2)}`;
                        priceUnit = "/ 次";
                    }
                }

                items.push({
                    id,
                    displayName: variant?.display_name || cap?.label || id,
                    resolutions,
                    ratios,
                    secondsText,
                    defaultSeconds: defaultSec,
                    defaultResolution: defaultResLabel.toLowerCase(),
                    maxImages: cap?.maxImages ?? 0,
                    maxVideos: cap?.maxVideos ?? 0,
                    maxAudios: cap?.maxAudios ?? 0,
                    billingMode,
                    unitPrice,
                    tierPrices,
                    priceMain,
                    priceUnit,
                    priceSub,
                    series: classifySeries(id),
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

    const baseVisibleModels = useMemo(
        () => (showPromoModels ? videoModels : primaryVideoModels.length > 0 ? primaryVideoModels : videoModels),
        [showPromoModels, videoModels, primaryVideoModels],
    );

    const filteredModels = useMemo(() => {
        const kw = modelSearch.trim().toLowerCase();
        return baseVisibleModels.filter((m) => {
            if (modelFilter === "call" && m.billingMode !== "call") return false;
            if (modelFilter === "second" && m.billingMode !== "second") return false;
            if (modelFilter === "sd25" && m.series !== "sd25") return false;
            if (modelFilter === "sd20" && m.series !== "sd20") return false;
            if (modelFilter === "other" && m.series !== "other") return false;
            if (!kw) return true;
            return m.id.toLowerCase().includes(kw) || m.displayName.toLowerCase().includes(kw);
        });
    }, [baseVisibleModels, modelFilter, modelSearch]);

    const filterCounts = useMemo(
        () => ({
            all: baseVisibleModels.length,
            call: baseVisibleModels.filter((m) => m.billingMode === "call").length,
            second: baseVisibleModels.filter((m) => m.billingMode === "second").length,
            sd25: baseVisibleModels.filter((m) => m.series === "sd25").length,
            sd20: baseVisibleModels.filter((m) => m.series === "sd20").length,
            other: baseVisibleModels.filter((m) => m.series === "other").length,
        }),
        [baseVisibleModels],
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

    const activeSampleModel = useMemo(() => {
        if (docModelId) {
            const found = videoModels.find((m) => m.id === docModelId);
            if (found) return found;
        }
        return primaryVideoModels[0] ?? videoModels[0] ?? null;
    }, [docModelId, primaryVideoModels, videoModels]);

    const sampleModel = activeSampleModel?.id || "seedance-2.5-flash";
    const sampleSeconds = activeSampleModel?.defaultSeconds || 15;
    const sampleResolution = activeSampleModel?.defaultResolution || "720p";

    const curlSnippet = `# 1. 提交视频生成任务（纯文生视频可移除 input_reference）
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
        <div className="space-y-6 pb-8">
            {/* Dark Studio Hero Banner */}
            <section className="relative overflow-hidden rounded-2xl border border-stone-800/90 bg-[#121215] p-6 text-white shadow-[0_8px_30px_rgba(0,0,0,0.08)] sm:p-7">
                {/* 极克制的右上暖金微光 */}
                <div
                    aria-hidden
                    className="pointer-events-none absolute -top-24 -right-24 size-80 rounded-full opacity-25 blur-3xl"
                    style={{
                        background: "radial-gradient(circle, rgba(245,158,11,0.55) 0%, rgba(245,158,11,0) 70%)",
                    }}
                />
                <div
                    aria-hidden
                    className="pointer-events-none absolute inset-0 opacity-[0.04]"
                    style={{
                        backgroundImage: "radial-gradient(#ffffff 1px, transparent 1px)",
                        backgroundSize: "20px 20px",
                    }}
                />

                <div className="relative flex flex-col gap-5 lg:flex-row lg:items-start lg:justify-between">
                    <div className="space-y-2.5">
                        <div className="flex flex-wrap items-center gap-2.5">
                            <span className="inline-flex items-center gap-1.5 rounded-full border border-emerald-400/25 bg-emerald-400/10 px-2.5 py-0.5 text-[11px] font-medium text-emerald-300">
                                <span className="size-1.5 rounded-full bg-emerald-400 shadow-[0_0_8px_rgba(52,211,153,0.9)]" />
                                Video Open API
                            </span>
                            <span className="inline-flex items-center gap-1 text-[11px] text-stone-400">
                                <ShieldCheck className="size-3.5 text-stone-400" />
                                Bearer Token 鉴权 · 仅开放视频生成
                            </span>
                        </div>

                        <h2 className="m-0 text-xl font-semibold tracking-tight text-white">
                            视频生成开放接口
                        </h2>
                        <p className="m-0 max-w-2xl text-[13px] leading-6 text-stone-400">
                            与当前钱包共用余额，生成失败自动原路退费；支持在外部脚本、批处理流水线或自动化工具中通过统一模型 ID 异步提交任务。
                        </p>
                    </div>

                    {/* 右侧核心指标胶囊 */}
                    <div className="grid shrink-0 grid-cols-3 gap-2.5 sm:w-auto">
                        {[
                            { label: "可用模型", value: `${videoModels.length}`, unit: "款" },
                            { label: "启用密钥", value: `${enabledCount}`, unit: "个" },
                            { label: "单次上传", value: "50", unit: "MB" },
                        ].map((stat) => (
                            <div
                                key={stat.label}
                                className="rounded-xl border border-white/10 bg-white/[0.04] px-3.5 py-2.5 backdrop-blur-xs"
                            >
                                <div className="text-[11px] text-stone-400">{stat.label}</div>
                                <div className="mt-1 flex items-baseline gap-1 font-mono text-lg font-semibold tabular-nums text-white">
                                    {stat.value}
                                    <span className="font-sans text-[11px] font-normal text-stone-400">{stat.unit}</span>
                                </div>
                            </div>
                        ))}
                    </div>
                </div>

                {/* Endpoint 复制条 */}
                <div className="relative mt-6 grid grid-cols-1 gap-3 md:grid-cols-2">
                    <button
                        type="button"
                        onClick={() => {
                            copyText(PUBLIC_VIDEO_API_BASE, "已复制 Base URL");
                            flashCopied("base-url");
                        }}
                        className="group flex cursor-pointer items-center justify-between gap-3 rounded-xl border border-white/10 bg-white/[0.04] px-4 py-3 text-left transition hover:border-white/20 hover:bg-white/[0.07]"
                    >
                        <div className="min-w-0">
                            <div className="text-[11px] font-medium uppercase tracking-wider text-stone-400">
                                Base URL
                            </div>
                            <div className="mt-1 truncate font-mono text-[13px] font-medium text-stone-100">
                                {PUBLIC_VIDEO_API_BASE}
                            </div>
                        </div>
                        <span className="inline-flex shrink-0 items-center gap-1 rounded-lg border border-white/10 bg-white/[0.06] px-2.5 py-1.5 text-[11px] font-medium text-stone-300 transition group-hover:border-white/20 group-hover:text-white">
                            {copiedTag === "base-url" ? (
                                <>
                                    <Check className="size-3.5 text-emerald-400" />
                                    已复制
                                </>
                            ) : (
                                <>
                                    <Copy className="size-3.5" />
                                    复制
                                </>
                            )}
                        </span>
                    </button>

                    <button
                        type="button"
                        onClick={() => {
                            copyText(`${PUBLIC_VIDEO_API_BASE}/v1/videos`, "已复制视频接口地址");
                            flashCopied("video-endpoint");
                        }}
                        className="group flex cursor-pointer items-center justify-between gap-3 rounded-xl border border-white/10 bg-white/[0.04] px-4 py-3 text-left transition hover:border-white/20 hover:bg-white/[0.07]"
                    >
                        <div className="min-w-0">
                            <div className="flex items-center gap-2 text-[11px] font-medium text-stone-400">
                                <span className="rounded bg-amber-400/15 px-1.5 py-0.5 font-mono text-[10px] font-semibold text-amber-300">
                                    POST
                                </span>
                                <span>视频任务提交端点</span>
                            </div>
                            <div className="mt-1 truncate font-mono text-[13px] font-medium text-stone-100">
                                {PUBLIC_VIDEO_API_BASE}/v1/videos
                            </div>
                        </div>
                        <span className="inline-flex shrink-0 items-center gap-1 rounded-lg border border-white/10 bg-white/[0.06] px-2.5 py-1.5 text-[11px] font-medium text-stone-300 transition group-hover:border-white/20 group-hover:text-white">
                            {copiedTag === "video-endpoint" ? (
                                <>
                                    <Check className="size-3.5 text-emerald-400" />
                                    已复制
                                </>
                            ) : (
                                <>
                                    <Copy className="size-3.5" />
                                    复制
                                </>
                            )}
                        </span>
                    </button>
                </div>
            </section>

            {/* 我的 API 密钥 */}
            <section className="overflow-hidden rounded-2xl border border-stone-200/85 bg-white shadow-[0_1px_2px_rgba(0,0,0,0.02)] dark:border-stone-800 dark:bg-stone-900">
                <div className="flex flex-wrap items-center justify-between gap-3 border-b border-stone-100 px-6 py-4 dark:border-stone-800">
                    <div>
                        <div className="flex items-center gap-2.5">
                            <h3 className="m-0 text-[15px] font-semibold tracking-tight text-stone-900 dark:text-stone-100">
                                API 密钥
                            </h3>
                            <span className="rounded-md bg-stone-100 px-2 py-0.5 font-mono text-[11px] font-medium text-stone-600 dark:bg-stone-800 dark:text-stone-400">
                                {enabledCount} / {tokens.length}
                            </span>
                        </div>
                        <p className="mt-0.5 mb-0 text-xs text-stone-500 dark:text-stone-400">
                            建议按项目创建独立密钥并配置额度上限，可随时启停或撤销
                        </p>
                    </div>

                    <div className="flex items-center gap-2">
                        <Tooltip title="刷新密钥列表">
                            <button
                                type="button"
                                onClick={() => void loadTokens()}
                                className="inline-flex size-8 cursor-pointer items-center justify-center rounded-lg border border-stone-200 bg-white text-stone-500 transition hover:border-stone-300 hover:text-stone-900 dark:border-stone-700 dark:bg-stone-900 dark:text-stone-400 dark:hover:text-stone-100"
                            >
                                <RefreshCw className={`size-3.5 ${loadingTokens ? "animate-spin" : ""}`} />
                            </button>
                        </Tooltip>
                        <button
                            type="button"
                            onClick={openCreateModal}
                            className="inline-flex h-8 cursor-pointer items-center gap-1.5 rounded-lg bg-stone-900 px-3.5 text-xs font-medium text-white shadow-xs transition hover:bg-stone-800 dark:bg-stone-100 dark:text-stone-900 dark:hover:bg-white"
                        >
                            <Plus className="size-3.5" />
                            新建密钥
                        </button>
                    </div>
                </div>

                {tokens.length === 0 ? (
                    <div className="flex flex-col items-center justify-center gap-3 px-6 py-12 text-center">
                        <div className="grid size-10 place-items-center rounded-xl border border-stone-200 bg-stone-50 text-stone-400 dark:border-stone-700 dark:bg-stone-800">
                            <KeyRound className="size-4" />
                        </div>
                        <div className="space-y-1">
                            <div className="text-sm font-medium text-stone-800 dark:text-stone-200">
                                {loadingTokens ? "正在加载密钥…" : "暂无 API 密钥"}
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
                                    className="flex flex-col gap-3.5 px-6 py-4 transition hover:bg-stone-50/60 sm:flex-row sm:items-center sm:justify-between dark:hover:bg-stone-800/25"
                                >
                                    <div className="min-w-0 flex-1 space-y-2">
                                        <div className="flex flex-wrap items-center gap-2">
                                            <span className="truncate text-sm font-semibold text-stone-900 dark:text-stone-100">
                                                {item.name || `密钥 #${item.id}`}
                                            </span>
                                            <StatusDot status={item.status} />
                                            {isDefaultCanvasKey ? (
                                                <Tooltip title="网页画布默认使用的令牌，建议保留勿删，对外分发请新建独立密钥">
                                                    <span className="rounded-md border border-amber-200 bg-amber-50 px-2 py-0.5 text-[11px] font-medium text-amber-700 dark:border-amber-500/25 dark:bg-amber-500/10 dark:text-amber-300">
                                                        网页内置
                                                    </span>
                                                </Tooltip>
                                            ) : null}
                                            <span className="rounded-md border border-stone-200/80 bg-stone-50 px-2 py-0.5 text-[11px] text-stone-500 dark:border-stone-700 dark:bg-stone-800/80 dark:text-stone-400">
                                                {item.model_limits_enabled ? `限定 ${modelCount} 个模型` : "全部视频模型"}
                                            </span>
                                        </div>

                                        <div className="flex flex-wrap items-center gap-x-3 gap-y-1.5 text-xs text-stone-500 dark:text-stone-400">
                                            <code className="inline-flex items-center gap-1.5 rounded-md border border-stone-200/80 bg-stone-50 px-2 py-0.5 font-mono text-[11.5px] text-stone-700 dark:border-stone-700 dark:bg-stone-800/90 dark:text-stone-200">
                                                <KeyRound className="size-3 text-stone-400" />
                                                {masked}
                                            </code>
                                            <span className="text-stone-300 dark:text-stone-700">|</span>
                                            <span>
                                                额度{" "}
                                                <strong className="font-mono font-medium tabular-nums text-stone-800 dark:text-stone-200">
                                                    {item.unlimited_quota ? "不限" : formatQuotaYuan(item.remain_quota ?? 0)}
                                                </strong>
                                            </span>
                                            <span className="text-stone-300 dark:text-stone-700">·</span>
                                            <span>
                                                已用{" "}
                                                <strong className="font-mono font-medium tabular-nums text-stone-800 dark:text-stone-200">
                                                    {formatQuotaYuan(item.used_quota ?? 0)}
                                                </strong>
                                            </span>
                                            <span className="text-stone-300 dark:text-stone-700">·</span>
                                            <span>有效期 {formatTimestamp(item.expired_time)}</span>
                                        </div>
                                    </div>

                                    <div className="flex shrink-0 items-center gap-2.5">
                                        <button
                                            type="button"
                                            disabled={copyingId === item.id}
                                            onClick={() => void handleCopyKey(item)}
                                            className="inline-flex h-8 cursor-pointer items-center gap-1.5 rounded-lg border border-stone-200 bg-white px-3 text-xs font-medium text-stone-700 shadow-[0_1px_1px_rgba(0,0,0,0.02)] transition hover:border-stone-300 hover:bg-stone-50 hover:text-stone-900 disabled:opacity-50 dark:border-stone-700 dark:bg-stone-800/80 dark:text-stone-200 dark:hover:border-stone-600"
                                        >
                                            {isCopied ? (
                                                <Check className="size-3.5 text-emerald-500" />
                                            ) : (
                                                <Copy className="size-3.5 text-stone-400" />
                                            )}
                                            {isCopied ? "已复制" : "复制 Key"}
                                        </button>

                                        <div className="h-4 w-px bg-stone-200 dark:bg-stone-700" />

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
                                            <button
                                                type="button"
                                                onClick={() => openEditModal(item)}
                                                className="inline-flex size-7 cursor-pointer items-center justify-center rounded-md text-stone-400 transition hover:bg-stone-100 hover:text-stone-700 dark:hover:bg-stone-800 dark:hover:text-stone-200"
                                            >
                                                <Pencil className="size-3.5" />
                                            </button>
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
                                                <button
                                                    type="button"
                                                    className="inline-flex size-7 cursor-pointer items-center justify-center rounded-md text-stone-400 transition hover:bg-red-50 hover:text-red-600 dark:hover:bg-red-500/10 dark:hover:text-red-400"
                                                >
                                                    <Trash2 className="size-3.5" />
                                                </button>
                                            </Tooltip>
                                        </Popconfirm>
                                    </div>
                                </div>
                            );
                        })}
                    </div>
                )}
            </section>

            {/* 可用视频模型与实时定价 */}
            <section className="overflow-hidden rounded-2xl border border-stone-200/85 bg-white shadow-[0_1px_2px_rgba(0,0,0,0.02)] dark:border-stone-800 dark:bg-stone-900">
                <div className="space-y-3.5 border-b border-stone-100 px-6 py-4 dark:border-stone-800">
                    <div className="flex flex-wrap items-center justify-between gap-3">
                        <div>
                            <div className="flex items-center gap-2.5">
                                <h3 className="m-0 text-[15px] font-semibold tracking-tight text-stone-900 dark:text-stone-100">
                                    可用视频模型与定价
                                </h3>
                                <span className="rounded-md bg-stone-100 px-2 py-0.5 font-mono text-[11px] font-medium text-stone-600 dark:bg-stone-800 dark:text-stone-400">
                                    {filteredModels.length} 款
                                </span>
                            </div>
                            <p className="mt-0.5 mb-0 text-xs text-stone-500 dark:text-stone-400">
                                点击 Model ID 即可复制填入请求体 <code className="font-mono text-stone-700 dark:text-stone-300">model</code> 字段，价格随分组倍率实时同步
                            </p>
                        </div>

                        <div className="flex items-center gap-2">
                            <div className="relative">
                                <Search className="pointer-events-none absolute top-1/2 left-2.5 size-3.5 -translate-y-1/2 text-stone-400" />
                                <input
                                    type="text"
                                    value={modelSearch}
                                    onChange={(e) => setModelSearch(e.target.value)}
                                    placeholder="搜索模型名或 ID…"
                                    className="h-8 w-44 rounded-lg border border-stone-200 bg-stone-50/70 pr-3 pl-8 text-xs text-stone-800 outline-none transition placeholder:text-stone-400 focus:w-56 focus:border-stone-400 focus:bg-white dark:border-stone-700 dark:bg-stone-800/70 dark:text-stone-100 dark:focus:border-stone-500 dark:focus:bg-stone-900"
                                />
                            </div>
                            <Tooltip title="刷新模型与实时定价">
                                <button
                                    type="button"
                                    onClick={() => void loadVideoModels()}
                                    className="inline-flex size-8 cursor-pointer items-center justify-center rounded-lg border border-stone-200 bg-white text-stone-500 transition hover:border-stone-300 hover:text-stone-900 dark:border-stone-700 dark:bg-stone-900 dark:text-stone-400 dark:hover:text-stone-100"
                                >
                                    <RefreshCw className={`size-3.5 ${loadingModels ? "animate-spin" : ""}`} />
                                </button>
                            </Tooltip>
                        </div>
                    </div>

                    {/* 精简筛选胶囊 */}
                    <div className="flex flex-wrap items-center gap-1.5">
                        {(
                            [
                                { key: "all", label: "全部" },
                                { key: "call", label: "按次计费" },
                                { key: "second", label: "按秒计费" },
                                { key: "sd25", label: "Seedance 2.5" },
                                { key: "sd20", label: "Seedance 2.0" },
                                { key: "other", label: "其他模型" },
                            ] as const
                        )
                            .filter((tab) => tab.key === "all" || filterCounts[tab.key] > 0)
                            .map((tab) => {
                                const active = modelFilter === tab.key;
                                return (
                                    <button
                                        key={tab.key}
                                        type="button"
                                        onClick={() => setModelFilter(tab.key)}
                                        className={`inline-flex cursor-pointer items-center gap-1.5 rounded-lg px-2.5 py-1 text-xs font-medium transition ${
                                            active
                                                ? "bg-stone-900 text-white dark:bg-stone-100 dark:text-stone-900"
                                                : "bg-stone-100/80 text-stone-600 hover:bg-stone-200/70 hover:text-stone-900 dark:bg-stone-800/80 dark:text-stone-400 dark:hover:text-stone-200"
                                        }`}
                                    >
                                        <span>{tab.label}</span>
                                        <span
                                            className={`font-mono text-[10.5px] ${
                                                active ? "text-stone-300 dark:text-stone-600" : "text-stone-400 dark:text-stone-500"
                                            }`}
                                        >
                                            {filterCounts[tab.key]}
                                        </span>
                                    </button>
                                );
                            })}
                    </div>
                </div>

                {videoModels.length === 0 ? (
                    <div className="py-12 text-center text-xs text-stone-400">
                        {loadingModels ? "正在加载可用视频模型…" : "暂无可用视频模型"}
                    </div>
                ) : filteredModels.length === 0 ? (
                    <div className="py-12 text-center text-xs text-stone-400">
                        没有匹配当前筛选条件的视频模型
                    </div>
                ) : (
                    <>
                        <div className="overflow-x-auto">
                            <table className="w-full border-collapse text-left">
                                <thead>
                                    <tr className="border-b border-stone-100 bg-stone-50/70 text-[11px] font-medium tracking-wide text-stone-400 dark:border-stone-800 dark:bg-stone-800/40 dark:text-stone-500">
                                        <th className="py-2.5 pr-4 pl-6">模型名称</th>
                                        <th className="px-3 py-2.5">调用 Model ID</th>
                                        <th className="px-3 py-2.5">分辨率 & 时长</th>
                                        <th className="px-3 py-2.5">参考素材上限</th>
                                        <th className="py-2.5 pr-6 pl-3 text-right">参考单价</th>
                                    </tr>
                                </thead>
                                <tbody className="divide-y divide-stone-100 text-[13px] dark:divide-stone-800/80">
                                    {filteredModels.map((m) => {
                                        const modelCopied = copiedTag === `model-${m.id}`;
                                        const { title: modelTitle, note: modelNote } = splitDisplayName(m.displayName);
                                        return (
                                            <tr
                                                key={m.id}
                                                className="group/row transition hover:bg-stone-50/70 dark:hover:bg-stone-800/25"
                                            >
                                                {/* 模型名称 */}
                                                <td className="py-3.5 pr-4 pl-6">
                                                    <div className="flex items-center gap-2 whitespace-nowrap">
                                                        <span className="font-medium text-stone-900 dark:text-stone-100">
                                                            {modelTitle}
                                                        </span>
                                                        <span
                                                            className={`shrink-0 rounded px-1.5 py-0.5 text-[10px] font-medium ${
                                                                m.billingMode === "second"
                                                                    ? "bg-amber-50 text-amber-700 dark:bg-amber-500/12 dark:text-amber-300"
                                                                    : "bg-stone-100 text-stone-500 dark:bg-stone-800 dark:text-stone-400"
                                                            }`}
                                                        >
                                                            {m.billingMode === "second" ? "按秒" : "按次"}
                                                        </span>
                                                    </div>
                                                    {modelNote ? (
                                                        <div className="mt-0.5 text-[11px] text-stone-400 dark:text-stone-500">
                                                            {modelNote}
                                                        </div>
                                                    ) : null}
                                                </td>

                                                {/* Model ID 复制按钮 */}
                                                <td className="whitespace-nowrap px-3 py-3.5">
                                                    <button
                                                        type="button"
                                                        onClick={() => {
                                                            copyText(m.id, `已复制模型 ID：${m.id}`);
                                                            flashCopied(`model-${m.id}`);
                                                            setDocModelId(m.id);
                                                        }}
                                                        className={`group/id inline-flex cursor-pointer items-center gap-1.5 rounded-lg border px-2.5 py-1 font-mono text-[12px] font-medium transition ${
                                                            modelCopied
                                                                ? "border-emerald-300 bg-emerald-50 text-emerald-700 dark:border-emerald-500/40 dark:bg-emerald-500/10 dark:text-emerald-300"
                                                                : "border-stone-200/90 bg-stone-50/80 text-stone-800 hover:border-stone-400 hover:bg-white dark:border-stone-700 dark:bg-stone-800/80 dark:text-stone-200 dark:hover:border-stone-500"
                                                        }`}
                                                        title="点击复制 Model ID 并同步到下方接入示例"
                                                    >
                                                        <span>{m.id}</span>
                                                        {modelCopied ? (
                                                            <Check className="size-3 text-emerald-500" />
                                                        ) : (
                                                            <Copy className="size-3 text-stone-400 transition group-hover/id:text-stone-700 dark:group-hover/id:text-stone-200" />
                                                        )}
                                                    </button>
                                                </td>

                                                {/* 分辨率 & 时长 */}
                                                <td className="whitespace-nowrap px-3 py-3.5">
                                                    <div className="flex items-center gap-1.5">
                                                        {m.resolutions.map((res) => (
                                                            <span
                                                                key={res}
                                                                className="rounded-md border border-stone-200/80 bg-white px-1.5 py-0.5 font-mono text-[11px] font-medium text-stone-700 dark:border-stone-700 dark:bg-stone-800 dark:text-stone-300"
                                                            >
                                                                {res}
                                                            </span>
                                                        ))}
                                                        <span className="inline-flex items-center gap-1 rounded-md bg-stone-100/90 px-1.5 py-0.5 font-mono text-[11px] text-stone-500 dark:bg-stone-800/90 dark:text-stone-400">
                                                            <Clock className="size-3 opacity-70" />
                                                            {m.secondsText}
                                                        </span>
                                                    </div>
                                                </td>

                                                {/* 参考素材上限 */}
                                                <td className="whitespace-nowrap px-3 py-3.5 text-xs text-stone-500 dark:text-stone-400">
                                                    <div className="flex items-center gap-2.5 tabular-nums">
                                                        <span className="inline-flex items-center gap-1" title="参考图上限">
                                                            <ImageIcon className="size-3.5 text-stone-400" />
                                                            {m.maxImages}
                                                        </span>
                                                        {m.maxVideos > 0 ? (
                                                            <span className="inline-flex items-center gap-1" title="参考视频上限">
                                                                <Film className="size-3.5 text-stone-400" />
                                                                {m.maxVideos}
                                                            </span>
                                                        ) : null}
                                                        {m.maxAudios > 0 ? (
                                                            <span className="inline-flex items-center gap-1" title="参考音频上限">
                                                                <Music className="size-3.5 text-stone-400" />
                                                                {m.maxAudios}
                                                            </span>
                                                        ) : null}
                                                    </div>
                                                </td>

                                                {/* 参考单价 */}
                                                <td className="whitespace-nowrap py-3.5 pr-6 pl-3 text-right">
                                                    <div className="inline-flex items-baseline gap-1 font-mono tabular-nums">
                                                        <span className="text-[14px] font-semibold text-stone-900 dark:text-amber-300">
                                                            {m.priceMain}
                                                        </span>
                                                        {m.priceUnit ? (
                                                            <span className="font-sans text-[11px] text-stone-400">
                                                                {m.priceUnit}
                                                            </span>
                                                        ) : null}
                                                    </div>
                                                    {m.priceSub ? (
                                                        <div className="mt-0.5 font-mono text-[10.5px] tabular-nums text-stone-400 dark:text-stone-500">
                                                            {m.priceSub}
                                                        </div>
                                                    ) : null}
                                                </td>
                                            </tr>
                                        );
                                    })}
                                </tbody>
                            </table>
                        </div>

                        {promoVideoModels.length > 0 && primaryVideoModels.length > 0 ? (
                            <div className="border-t border-stone-100 px-6 py-2.5 text-center dark:border-stone-800">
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
            </section>

            {/* 快速接入文档 */}
            <section className="overflow-hidden rounded-2xl border border-stone-200/85 bg-white shadow-[0_1px_2px_rgba(0,0,0,0.02)] dark:border-stone-800 dark:bg-stone-900">
                <div className="flex flex-wrap items-center justify-between gap-3 border-b border-stone-100 px-6 py-4 dark:border-stone-800">
                    <div>
                        <h3 className="m-0 text-[15px] font-semibold tracking-tight text-stone-900 dark:text-stone-100">
                            快速接入示例
                        </h3>
                        <p className="mt-0.5 mb-0 text-xs text-stone-500 dark:text-stone-400">
                            标准异步三步法：提交任务 → 轮询状态 → 获取成片地址（点击上方任意 Model ID 自动切换示例）
                        </p>
                    </div>

                    {videoModels.length > 0 ? (
                        <div className="flex items-center gap-2 text-xs text-stone-500">
                            <span className="hidden sm:inline">示例模型</span>
                            <Select
                                size="small"
                                value={sampleModel}
                                onChange={(val) => setDocModelId(val)}
                                className="w-52"
                                options={videoModels.map((m) => ({
                                    value: m.id,
                                    label: m.id,
                                }))}
                            />
                        </div>
                    ) : null}
                </div>

                <div className="space-y-5 p-6">
                    {/* Dark Code Window */}
                    <div className="overflow-hidden rounded-xl border border-stone-800 bg-[#0D0E12] shadow-sm">
                        <div className="flex flex-wrap items-center justify-between gap-2 border-b border-white/10 bg-white/[0.025] px-4 py-2.5">
                            <div className="flex items-center gap-3">
                                <div className="flex items-center gap-1.5" aria-hidden>
                                    <span className="size-2.5 rounded-full bg-white/15" />
                                    <span className="size-2.5 rounded-full bg-white/15" />
                                    <span className="size-2.5 rounded-full bg-white/15" />
                                </div>
                                <div className="h-3.5 w-px bg-white/10" />
                                <span className="inline-flex items-center gap-1.5 font-mono text-[11.5px] text-stone-400">
                                    <Terminal className="size-3.5 text-amber-400" />
                                    {sampleModel}
                                </span>
                                <div className="inline-flex rounded-lg bg-white/[0.06] p-0.5 text-xs">
                                    {(["curl", "python"] as const).map((lang) => (
                                        <button
                                            key={lang}
                                            type="button"
                                            onClick={() => setDocLang(lang)}
                                            className={`cursor-pointer rounded-md px-2.5 py-0.5 text-[11.5px] font-medium transition ${
                                                docLang === lang
                                                    ? "bg-white/15 text-white"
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
                                className="inline-flex cursor-pointer items-center gap-1.5 rounded-lg border border-white/10 bg-white/[0.05] px-2.5 py-1 text-xs font-medium text-stone-200 transition hover:bg-white/12"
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
                        <pre className="thin-scrollbar m-0 overflow-x-auto p-5 font-mono text-[12px] leading-6 text-stone-200">
                            <code>{activeCode}</code>
                        </pre>
                    </div>

                    {/* 请求参数速查 */}
                    <div className="overflow-x-auto rounded-xl border border-stone-200/80 dark:border-stone-800">
                        <table className="w-full border-collapse text-left text-xs">
                            <thead>
                                <tr className="border-b border-stone-100 bg-stone-50/80 text-[11px] font-medium text-stone-400 dark:border-stone-800 dark:bg-stone-800/40 dark:text-stone-500">
                                    <th className="py-2.5 pr-4 pl-4">字段名</th>
                                    <th className="px-3 py-2.5">必填</th>
                                    <th className="py-2.5 pr-4 pl-4">说明</th>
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
                                    <tr key={String(field)} className="hover:bg-stone-50/50 dark:hover:bg-stone-800/20">
                                        <td className="whitespace-nowrap py-2.5 pr-4 pl-4 font-mono text-[12px] font-medium text-stone-900 dark:text-stone-100">
                                            {String(field)}
                                        </td>
                                        <td className="whitespace-nowrap px-3 py-2.5">
                                            {req ? (
                                                <span className="rounded bg-amber-50 px-1.5 py-0.5 text-[10.5px] font-medium text-amber-700 dark:bg-amber-500/15 dark:text-amber-300">
                                                    必填
                                                </span>
                                            ) : (
                                                <span className="text-[11px] text-stone-400">可选</span>
                                            )}
                                        </td>
                                        <td className="py-2.5 pr-4 pl-4 text-stone-500 dark:text-stone-400">{String(desc)}</td>
                                    </tr>
                                ))}
                            </tbody>
                        </table>
                    </div>
                </div>
            </section>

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
