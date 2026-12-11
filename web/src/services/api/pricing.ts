// /api/pricing 的共享读取：分组倍率 + 每个模型的计费表达式。
//
// 后端的实际扣费是 `表达式结果 × 分组倍率`（relay/helper/price.go: modelPrice * QuotaPerUnit * GroupRatio，
// 任务类模型是 relay/relay_task.go 里的 cost * QuotaPerUnit * GroupRatio），
// 所以前端预估价格必须用同一份表达式、乘同一个倍率，否则显示值和真实扣费会脱钩。
//
// 这里的取数刻意不依赖 AiConfig.apiKey：/api/pricing 在 header nav 里默认是「免登录」的公开接口，
// 只要同源请求就能拿到结果。此前的实现把 apiKey 当成硬前置条件，一旦某个面板拿到的 config 没有
// 填 apiKey 就直接 return，倍率永远是 1（表现为价格恰好等于单价，肉眼看不出来）。
import { withLocalProxy } from "@/stores/use-config-store";
import { useUserStore } from "@/stores/use-user-store";
import { refreshAccessToken } from "./session";

export type PricingRatioSnapshot = {
    /** 当前用户所在分组的倍率。 */
    ratio: number;
    /** 该倍率对应的分组名，仅用于说明来源。 */
    group: string;
};

/** 计费表达式引用的一个用量字段（后端 `jsplugin.UsageFieldSchema` 的线上形状）。 */
export type PricingUsageField = {
    type?: string;
    unit?: string;
    enum?: string[];
};

/** /api/pricing → data[] 里与“算钱”有关的部分。 */
export type PricingModelEntry = {
    model: string;
    /** `tiered_expr` 走表达式，其余走 model_price / model_ratio。 */
    billingMode: string;
    billingExpr: string;
    /** 按次价格；0 表示这个模型不按次计费。 */
    modelPrice: number;
    usageSchema: Record<string, PricingUsageField>;
};

export type PricingSnapshot = PricingRatioSnapshot & {
    models: Map<string, PricingModelEntry>;
};

type RawPricingModel = {
    model_name?: unknown;
    model_price?: unknown;
    billing_mode?: unknown;
    billing_expr?: unknown;
    billing_usage_schema?: unknown;
};

type RawPricingPayload = {
    success?: boolean;
    data?: unknown;
    group_ratio?: Record<string, unknown>;
    usable_group?: Record<string, unknown>;
    auto_groups?: unknown;
};

const CACHE_TTL = 5 * 60 * 1000;

let cachedSnapshot: PricingSnapshot | null = null;
let cachedUserId: number | null = null;
let cachedAt = 0;
let inflight: Promise<PricingSnapshot | null> | null = null;
let inflightUserId: number | null = null;

/**
 * 候选地址：同源相对路径优先。
 *
 * 画柚自己的会话类接口（/api/user/models、/api/user/auth/refresh）本来就走同源相对路径，
 * 说明部署上 `/api/` 一定被转发到网关；用相对路径还能顺带带上登录 cookie，
 * 让 GetPricing 拿到真实用户分组。绝对地址只作为反向代理没配 /api 时的兜底。
 */
export function pricingCandidates(baseUrl: string) {
    const candidates = ["/api/pricing"];
    const rawBase = (baseUrl || "").trim().replace(/\/+$/, "").replace(/\/v1$/i, "");
    if (/^https?:\/\//i.test(rawBase)) {
        // 去掉端口：网关常常只在内网端口上监听，公网回落到 80/443 的同源 /api。
        candidates.push(`${rawBase.replace(/:\d+$/, "")}/api/pricing`);
        candidates.push(`${rawBase}/api/pricing`);
    }
    return Array.from(new Set(candidates));
}

/** group_ratio 的键是分组名；优先认 auto_groups（当前用户的实际分组），再退回 usable_group / default。 */
export function pickGroupRatio(payload: RawPricingPayload | null | undefined): PricingRatioSnapshot | null {
    const ratios = payload?.group_ratio;
    if (!ratios || typeof ratios !== "object") return null;
    const autoGroups = Array.isArray(payload?.auto_groups) ? payload.auto_groups.filter((item): item is string => typeof item === "string") : [];
    const usableGroups = payload?.usable_group && typeof payload.usable_group === "object" ? Object.keys(payload.usable_group) : [];
    const candidates = [...autoGroups, ...usableGroups, "default", ...Object.keys(ratios)];
    for (const group of candidates) {
        const value = ratios[group];
        if (typeof value === "number" && Number.isFinite(value) && value > 0) return { ratio: value, group };
    }
    return null;
}

/** 把 /api/pricing 的 data[] 索引成「模型名 → 计费规则」，模型没配表达式时也会留一条按次价格记录。 */
export function buildPricingModels(payload: RawPricingPayload | null | undefined): Map<string, PricingModelEntry> {
    const models = new Map<string, PricingModelEntry>();
    const list = Array.isArray(payload?.data) ? payload.data : [];
    for (const raw of list as RawPricingModel[]) {
        const name = typeof raw?.model_name === "string" ? raw.model_name : "";
        if (!name) continue;
        models.set(name, {
            model: name,
            billingMode: typeof raw.billing_mode === "string" ? raw.billing_mode : "",
            billingExpr: typeof raw.billing_expr === "string" ? raw.billing_expr : "",
            modelPrice: typeof raw.model_price === "number" && Number.isFinite(raw.model_price) ? raw.model_price : 0,
            usageSchema: raw.billing_usage_schema && typeof raw.billing_usage_schema === "object" ? (raw.billing_usage_schema as Record<string, PricingUsageField>) : {},
        });
    }
    return models;
}

class PricingHttpError extends Error {
    status: number;
    constructor(status: number) {
        super(`pricing ${status}`);
        this.status = status;
    }
}

async function requestPricing(url: string, bearerToken?: string) {
    const headers: Record<string, string> = { Accept: "application/json" };
    const trimmedToken = (bearerToken || "").trim();
    if (trimmedToken) headers.Authorization = `Bearer ${trimmedToken}`;
    const response = await fetch(withLocalProxy(url), { headers, credentials: "include" });
    if (!response.ok) throw new PricingHttpError(response.status);
    const payload = (await response.json()) as RawPricingPayload;
    if (!payload?.success) throw new Error("pricing unavailable");
    return payload;
}

/**
 * 读取分组倍率与整张模型价目表。失败返回 null（调用方按 1 兜底、价格回退内置表），
 * 且不缓存失败结果，下次挂载会重试。同一个用户只发一轮请求，避免多个面板各拉一次。
 * 登录态下优先携带 dashboard access token，使后端 /api/pricing 返回该用户的专属模型定价与分组倍率。
 */
export function fetchPricingSnapshot(baseUrl: string, apiKey?: string): Promise<PricingSnapshot | null> {
    const session = useUserStore.getState().session;
    const currentUserId = session?.user?.id ?? null;
    const sessionToken = (session?.token || "").trim();

    if (cachedSnapshot && cachedUserId === currentUserId && Date.now() - cachedAt < CACHE_TTL) {
        return Promise.resolve(cachedSnapshot);
    }
    if (inflight && inflightUserId === currentUserId) return inflight;

    const attempts: Array<{ url: string; token?: string; isSessionToken?: boolean }> = [];
    const trimmedApiKey = (apiKey || "").trim();
    for (const url of pricingCandidates(baseUrl)) {
        // 已登录时优先带 session access token，确保拿到该用户专属定价。
        if (sessionToken) attempts.push({ url, token: sessionToken, isSessionToken: true });
        if (trimmedApiKey && trimmedApiKey !== sessionToken) attempts.push({ url, token: trimmedApiKey });
        // 兜底：未登录或鉴权失败时退回公开定价。
        attempts.push({ url });
    }

    let refreshedOnce = false;
    const task = (async () => {
        for (const attempt of attempts) {
            try {
                const payload = await requestPricing(attempt.url, attempt.token);
                const ratio = pickGroupRatio(payload);
                if (!ratio) continue;
                const snapshot: PricingSnapshot = { ...ratio, models: buildPricingModels(payload) };
                cachedSnapshot = snapshot;
                cachedUserId = currentUserId;
                cachedAt = Date.now();
                return snapshot;
            } catch (err) {
                // 15 分钟 access token 刚好过期时静默续期一次再重试，避免退回匿名默认价。
                if (attempt.isSessionToken && !refreshedOnce && err instanceof PricingHttpError && err.status === 401) {
                    refreshedOnce = true;
                    try {
                        const freshToken = await refreshAccessToken();
                        if (freshToken) {
                            const payload = await requestPricing(attempt.url, freshToken);
                            const ratio = pickGroupRatio(payload);
                            if (ratio) {
                                const snapshot: PricingSnapshot = { ...ratio, models: buildPricingModels(payload) };
                                cachedSnapshot = snapshot;
                                cachedUserId = currentUserId;
                                cachedAt = Date.now();
                                return snapshot;
                            }
                        }
                    } catch {
                        // 续期或重试失败时继续走后续兜底候选。
                    }
                }
            }
        }
        return null;
    })();

    inflight = task.finally(() => {
        if (inflight === task) {
            inflight = null;
            inflightUserId = null;
        }
    });
    inflightUserId = currentUserId;
    return inflight;
}

/** 切换账号或后台改了倍率/价格后需要重取。 */
export function invalidatePricingCache() {
    cachedSnapshot = null;
    cachedUserId = null;
    cachedAt = 0;
    inflight = null;
    inflightUserId = null;
}
