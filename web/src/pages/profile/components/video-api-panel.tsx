import { useCallback, useEffect, useMemo, useState } from "react";
import { App, Button, Empty, Input, InputNumber, Modal, Popconfirm, Segmented, Select, Switch, Tag, Tooltip } from "antd";
import { Check, Code2, Copy, KeyRound, Pencil, Plus, RefreshCw, ShieldCheck, Trash2, Video } from "lucide-react";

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
};

type ExpiryOption = "never" | "7d" | "30d" | "90d" | "365d";

const EXPIRY_OPTIONS: Array<{ value: ExpiryOption; label: string; seconds?: number }> = [
    { value: "never", label: "永不过期" },
    { value: "7d", label: "7 天后过期", seconds: 7 * 86400 },
    { value: "30d", label: "30 天后过期", seconds: 30 * 86400 },
    { value: "90d", label: "90 天后过期", seconds: 90 * 86400 },
    { value: "365d", label: "1 年后过期", seconds: 365 * 86400 },
];

const PINNED_ORDER = ["sd-2.5-flash-720-fixed", "Seedance2.5720P@366", "seedance_v2.5_full", "seedance_v2.5"];

function formatTimestamp(ts?: number): string {
    if (!ts || ts <= 0) return "永不过期";
    const d = new Date(ts * 1000);
    if (Number.isNaN(d.getTime())) return "永不过期";
    const pad = (n: number) => String(n).padStart(2, "0");
    return `${d.getFullYear()}-${pad(d.getMonth() + 1)}-${pad(d.getDate())} ${pad(d.getHours())}:${pad(d.getMinutes())}`;
}

function tokenStatusTag(tokenItem: UserToken) {
    if (tokenItem.status === 2) return <Tag className="!m-0">已禁用</Tag>;
    if (tokenItem.status === 3) return <Tag color="orange" className="!m-0">已过期</Tag>;
    if (tokenItem.status === 4) return <Tag color="red" className="!m-0">额度已用尽</Tag>;
    return <Tag color="green" className="!m-0">启用中</Tag>;
}

function isCatalogVideoModel(modelId: string, variant?: CatalogVariant): boolean {
    if (variant?.capabilities?.modality?.output?.includes("video")) return true;
    const cap = videoModelCapability(modelId);
    if (cap) return cap.available !== false;
    return /(?:seedance|sora|veo|kling|runway|luma|minimax|vidu|wanx|sd-?2\.5|video)/i.test(modelId);
}

export function VideoApiPanel({ baseUrl, token }: Props) {
    const { message } = App.useApp();
    const copyText = useCopyText();

    const [tokens, setTokens] = useState<UserToken[]>([]);
    const [loadingTokens, setLoadingTokens] = useState(false);
    const [copyingId, setCopyingId] = useState<number | null>(null);
    const [copiedId, setCopiedId] = useState<number | null>(null);
    const [togglingId, setTogglingId] = useState<number | null>(null);

    const [videoModels, setVideoModels] = useState<VideoModelItem[]>([]);
    const [loadingModels, setLoadingModels] = useState(false);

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
                });
            }

            items.sort((a, b) => {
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

    const allVideoModelIds = useMemo(() => videoModels.map((m) => m.id), [videoModels]);

    const openCreateModal = () => {
        setEditingToken(null);
        setFormName("");
        setFormUnlimited(true);
        setFormQuotaYuan(50);
        setFormExpiry("never");
        setFormAllowedModels(allVideoModelIds);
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
            item.model_limits_enabled && existingLimits.length > 0 ? existingLimits : allVideoModelIds,
        );
        setEditorOpen(true);
    };

    const handleSaveToken = async () => {
        const trimmedName = formName.trim();
        if (!trimmedName) {
            void message.warning("请填写密钥名称");
            return;
        }
        if (allVideoModelIds.length > 0 && formAllowedModels.length === 0) {
            void message.warning("请至少选择一个允许调用的视频模型");
            return;
        }

        let expiredTime = -1;
        if (formExpiry !== "never") {
            const opt = EXPIRY_OPTIONS.find((item) => item.value === formExpiry);
            if (opt?.seconds) expiredTime = Math.floor(Date.now() / 1000) + opt.seconds;
        } else if (editingToken && editingToken.expired_time && editingToken.expired_time > 0) {
            // Preserve existing expiry when editing unless user explicitly picks a new duration.
            expiredTime = editingToken.expired_time;
        }

        const modelLimitsList = formAllowedModels.length > 0 ? formAllowedModels : allVideoModelIds;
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
            setCopiedId(item.id);
            window.setTimeout(() => setCopiedId((prev) => (prev === item.id ? null : prev)), 1800);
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

    const sampleModel = videoModels[0]?.id || "sd-2.5-flash-720-fixed";
    const sampleSeconds = videoModels[0]?.defaultSeconds || 15;
    const sampleResolution = videoModels[0]?.defaultResolution || "720p";

    const curlSubmitSnippet = `# 1. 提交视频生成任务（支持纯文本或附加参考图 input_reference）
curl -X POST "${PUBLIC_VIDEO_API_BASE}/v1/videos" \\
  -H "Authorization: Bearer sk-你的API密钥" \\
  -F "model=${sampleModel}" \\
  -F "prompt=镜头缓慢推进，海边日落金色光影，电影质感" \\
  -F "seconds=${sampleSeconds}" \\
  -F "size=720x1280" \\
  -F "resolution=${sampleResolution}" \\
  -F "input_reference=@./ref1.png"

# 返回示例：
# { "id": "task_xxxxxxxx", "status": "queued" }`;

    const curlPollSnippet = `# 2. 轮询任务状态（建议每 10~15 秒查询一次）
curl -X GET "${PUBLIC_VIDEO_API_BASE}/v1/videos/task_xxxxxxxx" \\
  -H "Authorization: Bearer sk-你的API密钥"

# 3. 当 status 为 completed 时获取成片下载地址（JSON 返回 url）
curl -X GET "${PUBLIC_VIDEO_API_BASE}/v1/videos/task_xxxxxxxx/content?format=json" \\
  -H "Authorization: Bearer sk-你的API密钥"

# 4. 查询当前 API Key 额度与用量（500000 quota = 1 元）
curl -X GET "${PUBLIC_VIDEO_API_BASE}/api/usage/token/" \\
  -H "Authorization: Bearer sk-你的API密钥"`;

    const pythonSnippet = `import time
import requests

API_BASE = "${PUBLIC_VIDEO_API_BASE}"
API_KEY = "sk-你的API密钥"
HEADERS = {"Authorization": f"Bearer {API_KEY}"}

# 1. 提交视频生成任务（可选附加参考图）
data = {
    "model": "${sampleModel}",
    "prompt": "镜头缓慢推进，海边日落金色光影，电影质感",
    "seconds": "${sampleSeconds}",
    "size": "720x1280",
    "resolution": "${sampleResolution}",
}
# 若无需参考图，可直接去掉 files 参数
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

    return (
        <div className="space-y-5">
            {/* 接入地址概览 */}
            <div className="rounded-xl border border-stone-200 bg-white p-5 dark:border-stone-700 dark:bg-stone-900">
                <div className="flex flex-wrap items-center justify-between gap-2">
                    <div className="flex items-center gap-2">
                        <Video className="size-4 text-amber-500" />
                        <span className="text-sm font-semibold text-stone-900 dark:text-stone-100">视频生成开放 API</span>
                        <Tag color="blue" className="!m-0">仅开放视频能力</Tag>
                    </div>
                    <span className="inline-flex items-center gap-1 text-xs text-stone-500 dark:text-stone-400">
                        <ShieldCheck className="size-3.5 text-emerald-500" />
                        共用钱包余额 · 失败自动退费
                    </span>
                </div>
                <p className="mt-2 text-xs leading-5 text-stone-500 dark:text-stone-400">
                    使用下方创建的 API Key（请求头 <code className="rounded bg-stone-100 px-1.5 py-0.5 font-mono text-[11px] dark:bg-stone-800">Authorization: Bearer sk-...</code>）即可在外部脚本、工作流或业务系统中调用视频生成，单次上传参考素材总大小上限 50MB。
                </p>
                <div className="mt-3 grid grid-cols-1 gap-2 sm:grid-cols-2">
                    <div className="flex items-center justify-between gap-2 rounded-lg border border-stone-200 bg-stone-50 px-3 py-2 dark:border-stone-700 dark:bg-stone-800/70">
                        <div className="min-w-0">
                            <div className="text-[11px] text-stone-400">API Base URL</div>
                            <div className="truncate font-mono text-xs font-medium text-stone-800 dark:text-stone-100">
                                {PUBLIC_VIDEO_API_BASE}
                            </div>
                        </div>
                        <Button
                            size="small"
                            type="text"
                            icon={<Copy className="size-3.5" />}
                            onClick={() => copyText(PUBLIC_VIDEO_API_BASE, "已复制 Base URL")}
                        />
                    </div>
                    <div className="flex items-center justify-between gap-2 rounded-lg border border-stone-200 bg-stone-50 px-3 py-2 dark:border-stone-700 dark:bg-stone-800/70">
                        <div className="min-w-0">
                            <div className="text-[11px] text-stone-400">视频提交接口</div>
                            <div className="truncate font-mono text-xs font-medium text-stone-800 dark:text-stone-100">
                                POST {PUBLIC_VIDEO_API_BASE}/v1/videos
                            </div>
                        </div>
                        <Button
                            size="small"
                            type="text"
                            icon={<Copy className="size-3.5" />}
                            onClick={() => copyText(`${PUBLIC_VIDEO_API_BASE}/v1/videos`, "已复制接口地址")}
                        />
                    </div>
                </div>
            </div>

            {/* API 密钥列表 */}
            <div className="rounded-xl border border-stone-200 bg-white p-5 dark:border-stone-700 dark:bg-stone-900">
                <div className="mb-3 flex flex-wrap items-center justify-between gap-2">
                    <div className="flex items-center gap-2">
                        <KeyRound className="size-4 text-amber-500" />
                        <span className="text-sm font-semibold text-stone-900 dark:text-stone-100">我的 API 密钥</span>
                        <span className="text-xs text-stone-400">({tokens.length})</span>
                    </div>
                    <div className="flex items-center gap-2">
                        <Button
                            size="small"
                            icon={<RefreshCw className={`size-3.5 ${loadingTokens ? "animate-spin" : ""}`} />}
                            onClick={() => void loadTokens()}
                        >
                            刷新
                        </Button>
                        <Button size="small" type="primary" icon={<Plus className="size-3.5" />} onClick={openCreateModal}>
                            新建 API 密钥
                        </Button>
                    </div>
                </div>

                {tokens.length === 0 ? (
                    <Empty
                        image={Empty.PRESENTED_IMAGE_SIMPLE}
                        description={loadingTokens ? "加载密钥中…" : "还没有 API 密钥，点击右上角「新建 API 密钥」创建"}
                    />
                ) : (
                    <div className="space-y-2.5">
                        {tokens.map((item) => {
                            const masked = item.key?.startsWith("sk-") ? item.key : `sk-${item.key || ""}`;
                            const isDefaultCanvasKey = (item.name || "").trim() === "默认";
                            const modelCount = item.model_limits_enabled
                                ? (item.model_limits || "")
                                      .split(",")
                                      .map((s) => s.trim())
                                      .filter(Boolean).length
                                : 0;
                            return (
                                <div
                                    key={item.id}
                                    className="rounded-lg border border-stone-200 bg-stone-50/70 p-3.5 transition hover:border-stone-300 dark:border-stone-700/80 dark:bg-stone-800/40 dark:hover:border-stone-600"
                                >
                                    <div className="flex flex-wrap items-center justify-between gap-2">
                                        <div className="flex min-w-0 flex-wrap items-center gap-2">
                                            <span className="truncate text-sm font-semibold text-stone-900 dark:text-stone-100">
                                                {item.name || `密钥 #${item.id}`}
                                            </span>
                                            {tokenStatusTag(item)}
                                            {isDefaultCanvasKey ? (
                                                <Tooltip title="网页画布默认使用的令牌，建议保留勿删，对外分发请新建独立密钥">
                                                    <Tag color="gold" className="!m-0 !text-[11px]">网页内置</Tag>
                                                </Tooltip>
                                            ) : null}
                                            {item.model_limits_enabled ? (
                                                <Tag color="blue" className="!m-0 !text-[11px]">
                                                    限制 {modelCount} 个视频模型
                                                </Tag>
                                            ) : (
                                                <Tag className="!m-0 !text-[11px]">全部可用视频模型</Tag>
                                            )}
                                        </div>

                                        <div className="flex items-center gap-1.5">
                                            <Button
                                                size="small"
                                                loading={copyingId === item.id}
                                                icon={copiedId === item.id ? <Check className="size-3.5 text-emerald-500" /> : <Copy className="size-3.5" />}
                                                onClick={() => void handleCopyKey(item)}
                                            >
                                                {copiedId === item.id ? "已复制" : "复制 Key"}
                                            </Button>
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
                                                <Button size="small" type="text" danger icon={<Trash2 className="size-3.5" />} />
                                            </Popconfirm>
                                        </div>
                                    </div>

                                    <div className="mt-2 flex flex-wrap items-center gap-x-4 gap-y-1 text-xs text-stone-500 dark:text-stone-400">
                                        <span className="font-mono text-stone-700 dark:text-stone-300">{masked}</span>
                                        <span>
                                            额度：{item.unlimited_quota ? "不限（共用钱包）" : `剩余 ${formatQuotaYuan(item.remain_quota ?? 0)}`}
                                        </span>
                                        <span>已用：{formatQuotaYuan(item.used_quota ?? 0)}</span>
                                        <span>有效期：{formatTimestamp(item.expired_time)}</span>
                                    </div>
                                </div>
                            );
                        })}
                    </div>
                )}
            </div>

            {/* 可用视频模型与参数表 */}
            <div className="rounded-xl border border-stone-200 bg-white p-5 dark:border-stone-700 dark:bg-stone-900">
                <div className="mb-3 flex items-center justify-between gap-2">
                    <div className="flex items-center gap-2">
                        <Video className="size-4 text-emerald-500" />
                        <span className="text-sm font-semibold text-stone-900 dark:text-stone-100">可用视频模型与参数</span>
                        <span className="text-xs text-stone-400">点击模型 ID 可复制</span>
                    </div>
                    <Button
                        size="small"
                        type="text"
                        icon={<RefreshCw className={`size-3.5 ${loadingModels ? "animate-spin" : ""}`} />}
                        onClick={() => void loadVideoModels()}
                    >
                        刷新目录
                    </Button>
                </div>

                {videoModels.length === 0 ? (
                    <div className="py-6 text-center text-xs text-stone-400">
                        {loadingModels ? "加载可用视频模型中…" : "暂无可用视频模型"}
                    </div>
                ) : (
                    <div className="space-y-2">
                        {videoModels.map((m) => (
                            <div
                                key={m.id}
                                className="flex flex-col gap-1.5 rounded-lg border border-stone-200/90 bg-stone-50/60 px-3.5 py-2.5 dark:border-stone-700/80 dark:bg-stone-800/40"
                            >
                                <div className="flex flex-wrap items-center justify-between gap-2">
                                    <div className="flex min-w-0 flex-wrap items-center gap-2">
                                        <span className="text-xs font-semibold text-stone-900 dark:text-stone-100">
                                            {m.displayName}
                                        </span>
                                        <button
                                            type="button"
                                            onClick={() => copyText(m.id, `已复制模型 ID：${m.id}`)}
                                            className="inline-flex cursor-pointer items-center gap-1 rounded border border-stone-300/80 bg-white px-2 py-0.5 font-mono text-[11px] text-stone-700 transition hover:border-amber-500 hover:text-amber-600 dark:border-stone-600 dark:bg-stone-900 dark:text-stone-200 dark:hover:border-amber-400"
                                            title="点击复制调用模型 ID"
                                        >
                                            <span>{m.id}</span>
                                            <Copy className="size-3 opacity-60" />
                                        </button>
                                    </div>
                                    <span className="font-mono text-xs font-semibold text-amber-600 dark:text-amber-400">
                                        {m.priceText}
                                    </span>
                                </div>
                                <div className="flex flex-wrap items-center gap-x-3 gap-y-1 text-[11px] text-stone-500 dark:text-stone-400">
                                    <span>清晰度：{m.resolutions.join(" / ")}</span>
                                    <span>时长：{m.secondsText}</span>
                                    <span>画幅：{m.ratios.join(" / ")}</span>
                                    <span>
                                        参考素材：最多 {m.maxImages} 图
                                        {m.maxVideos > 0 ? ` / ${m.maxVideos} 视频` : ""}
                                        {m.maxAudios > 0 ? ` / ${m.maxAudios} 音频` : ""}
                                    </span>
                                </div>
                            </div>
                        ))}
                    </div>
                )}
            </div>

            {/* 接入文档与代码示例 */}
            <div className="rounded-xl border border-stone-200 bg-white p-5 dark:border-stone-700 dark:bg-stone-900">
                <div className="mb-3 flex flex-wrap items-center justify-between gap-2">
                    <div className="flex items-center gap-2">
                        <Code2 className="size-4 text-blue-500" />
                        <span className="text-sm font-semibold text-stone-900 dark:text-stone-100">快速接入示例</span>
                    </div>
                    <Segmented
                        size="small"
                        value={docLang}
                        onChange={(v) => setDocLang(v as "curl" | "python")}
                        options={[
                            { label: "cURL", value: "curl" },
                            { label: "Python", value: "python" },
                        ]}
                    />
                </div>

                {docLang === "curl" ? (
                    <div className="space-y-3">
                        <CodeBlock title="提交视频生成任务" code={curlSubmitSnippet} onCopy={() => copyText(curlSubmitSnippet, "已复制 cURL 命令")} />
                        <CodeBlock title="查询任务进度、获取成片与查余额" code={curlPollSnippet} onCopy={() => copyText(curlPollSnippet, "已复制 cURL 命令")} />
                    </div>
                ) : (
                    <CodeBlock title="完整 Python 异步提交 + 轮询下载示例" code={pythonSnippet} onCopy={() => copyText(pythonSnippet, "已复制 Python 代码")} />
                )}

                {/* 参数速查 */}
                <div className="mt-4 overflow-x-auto rounded-lg border border-stone-200 dark:border-stone-700">
                    <table className="w-full border-collapse text-left text-xs">
                        <thead>
                            <tr className="border-b border-stone-200 bg-stone-50 text-stone-600 dark:border-stone-700 dark:bg-stone-800/70 dark:text-stone-300">
                                <th className="px-3 py-2 font-medium">字段名</th>
                                <th className="px-3 py-2 font-medium">必填</th>
                                <th className="px-3 py-2 font-medium">说明</th>
                            </tr>
                        </thead>
                        <tbody className="divide-y divide-stone-200/80 text-stone-700 dark:divide-stone-700/80 dark:text-stone-300">
                            <tr>
                                <td className="px-3 py-2 font-mono">model</td>
                                <td className="px-3 py-2">是</td>
                                <td className="px-3 py-2">视频模型 ID，直接从上方模型列表复制</td>
                            </tr>
                            <tr>
                                <td className="px-3 py-2 font-mono">prompt</td>
                                <td className="px-3 py-2">是</td>
                                <td className="px-3 py-2">视频生成提示词；引用参考图时按上传顺序写「图片1」「图片2」</td>
                            </tr>
                            <tr>
                                <td className="px-3 py-2 font-mono">seconds</td>
                                <td className="px-3 py-2">可选</td>
                                <td className="px-3 py-2">生成时长（秒），需落在对应模型支持的秒数区间内</td>
                            </tr>
                            <tr>
                                <td className="px-3 py-2 font-mono">size</td>
                                <td className="px-3 py-2">可选</td>
                                <td className="px-3 py-2">输出宽高，决定横竖屏画幅（如 720x1280 竖屏 9:16，1280x720 横屏 16:9）</td>
                            </tr>
                            <tr>
                                <td className="px-3 py-2 font-mono">resolution</td>
                                <td className="px-3 py-2">可选</td>
                                <td className="px-3 py-2">清晰度档位（如 480p / 720p / 1080p，需该模型支持）</td>
                            </tr>
                            <tr>
                                <td className="px-3 py-2 font-mono">input_reference</td>
                                <td className="px-3 py-2">可选</td>
                                <td className="px-3 py-2">multipart 文件字段，可重复传入多张参考图片（总请求体 ≤ 50MB）</td>
                            </tr>
                            <tr>
                                <td className="px-3 py-2 font-mono">videos / audios</td>
                                <td className="px-3 py-2">可选</td>
                                <td className="px-3 py-2">参考视频 / 参考音频文件字段（仅支持该能力的模型可用）</td>
                            </tr>
                        </tbody>
                    </table>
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
                        <div className="mb-1 text-xs font-medium opacity-75">密钥名称</div>
                        <Input
                            value={formName}
                            onChange={(e) => setFormName(e.target.value)}
                            placeholder="例如：短剧批量脚本 / 外部合作方 A"
                            maxLength={50}
                        />
                    </div>

                    <div className="flex items-center justify-between gap-3 rounded-lg border border-stone-200 px-3 py-2.5 dark:border-stone-700">
                        <div>
                            <div className="text-xs font-medium">不限额度（共用钱包余额）</div>
                            <div className="text-[11px] opacity-60">关闭后可为该密钥设置独立消费上限，防止外部超额调用</div>
                        </div>
                        <Switch checked={formUnlimited} onChange={setFormUnlimited} />
                    </div>

                    {!formUnlimited ? (
                        <div>
                            <div className="mb-1 text-xs font-medium opacity-75">密钥可用额度上限（元）</div>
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
                        <div className="mb-1 text-xs font-medium opacity-75">有效期</div>
                        <Select
                            value={formExpiry}
                            onChange={setFormExpiry}
                            className="w-full"
                            options={EXPIRY_OPTIONS.map((o) => ({ value: o.value, label: o.label }))}
                        />
                    </div>

                    <div>
                        <div className="mb-1 flex items-center justify-between text-xs">
                            <span className="font-medium opacity-75">允许调用的视频模型</span>
                            {allVideoModelIds.length > 0 ? (
                                <Button
                                    type="link"
                                    size="small"
                                    className="!h-5 !p-0 !text-xs"
                                    onClick={() => setFormAllowedModels(allVideoModelIds)}
                                >
                                    全选全部视频模型
                                </Button>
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
                        <div className="mt-1 text-[11px] opacity-60">
                            开放接口仅支持视频生成，已自动限定为视频模型白名单。
                        </div>
                    </div>
                </div>
            </Modal>
        </div>
    );
}

function CodeBlock({ title, code, onCopy }: { title: string; code: string; onCopy: () => void }) {
    return (
        <div className="overflow-hidden rounded-lg border border-stone-200 dark:border-stone-700">
            <div className="flex items-center justify-between border-b border-stone-200 bg-stone-50 px-3 py-1.5 text-xs dark:border-stone-700 dark:bg-stone-800/70">
                <span className="font-medium text-stone-600 dark:text-stone-300">{title}</span>
                <Button size="small" type="text" icon={<Copy className="size-3.5" />} onClick={onCopy}>
                    复制
                </Button>
            </div>
            <pre className="thin-scrollbar m-0 overflow-x-auto bg-stone-950 p-3 font-mono text-[11.5px] leading-5 text-stone-100">
                <code>{code}</code>
            </pre>
        </div>
    );
}
