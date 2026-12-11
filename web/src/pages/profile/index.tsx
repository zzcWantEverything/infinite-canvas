import { useCallback, useEffect, useState } from "react";
import { App, Button, Input, Tooltip } from "antd";
import { Activity, Copy, ExternalLink, KeyRound, Ticket, WalletCards } from "lucide-react";
import { useSearchParams } from "react-router-dom";

import { fetchAffCode, redeemCode } from "@/services/api/auth";
import { reportApiError } from "@/services/api/http";
import { formatQuotaYuan } from "@/lib/quota";
import { useUserStore } from "@/stores/use-user-store";
import { useCopyText } from "@/hooks/use-copy-text";
import { UsageLedger } from "./components/usage-ledger";
import { VideoApiPanel } from "./components/video-api-panel";

// FIXED_BASE_URL 与 auth/index.tsx 保持一致
const FIXED_BASE_URL = (import.meta.env.VITE_API_BASE as string || "").replace(/\/+$/, "");

/** 推荐计划暂时下线，需要恢复时把这里改回 true 即可（同时恢复下方推荐链接的拉取）。 */
const SHOW_AFFILIATE_PROGRAM = false;

export default function ProfilePage() {
    const { message } = App.useApp();
    const [searchParams, setSearchParams] = useSearchParams();
    const activeTab = searchParams.get("tab") === "api" ? "api" : "wallet";
    const session = useUserStore((state) => state.session);
    const refreshUser = useUserStore((state) => state.refreshUser);
    // 金额直接读 store 里的用户，不再自己存一份：钱包页刷新出来的余额要同步到顶栏菜单，
    // 各存一份就会出现「这里 69.34、那里 49 元」。
    const user = session?.user ?? null;
    const [redeemInput, setRedeemInput] = useState("");
    const [redeeming, setRedeeming] = useState(false);
    const [affCode, setAffCode] = useState("");
    const copyText = useCopyText();

    const token = session?.token ?? "";
    // effect 只依赖「有没有登录」：token 每次续期都会换新，挂进依赖会让本页在后台
    // 反复重拉 /api/user/self，叠加 UsageLedger 与 ModelPicker 形成请求风暴。
    const hasSession = Boolean(token);

    const fetchUser = useCallback(async () => {
        if (!useUserStore.getState().session?.token) return;
        try {
            await refreshUser();
        } catch {
            // 401 由 http 层统一处理；网络异常时保留上一次的金额，不清空页面。
        }
    }, [refreshUser]);

    useEffect(() => {
        void fetchUser();
        if (hasSession && SHOW_AFFILIATE_PROGRAM) {
            const live = useUserStore.getState().session;
            if (live?.token) fetchAffCode(FIXED_BASE_URL, live.token).then(setAffCode).catch(reportApiError);
        }
    }, [hasSession, fetchUser]);

    async function handleRedeem() {
        if (!redeemInput.trim()) {
            void message.warning("请输入兑换码");
            return;
        }
        setRedeeming(true);
        try {
            const added = await redeemCode(FIXED_BASE_URL, token, redeemInput.trim());
            void message.success(`兑换成功，增加余额 ${formatQuotaYuan(added)}`);
            setRedeemInput("");
            void fetchUser();
        } catch (err) {
            void message.error(err instanceof Error ? err.message : "兑换失败");
        } finally {
            setRedeeming(false);
        }
    }

    // 推荐链接需要用真实域名，从 window.location 取当前站点
    const affLink = affCode ? `${window.location.origin}/sign-up?aff=${affCode}` : "";

    const handleTabChange = (next: string) => {
        if (next === "api") {
            setSearchParams({ tab: "api" }, { replace: true });
        } else {
            setSearchParams({}, { replace: true });
        }
    };

    return (
        <div className="h-full w-full overflow-y-auto bg-[#FAFAFA] dark:bg-stone-950">
            <div
                className={`mx-auto space-y-6 px-5 py-8 transition-[max-width] duration-200 sm:px-8 lg:px-10 ${
                    activeTab === "api" ? "max-w-[1440px]" : "max-w-3xl"
                }`}
            >
                <div className="flex flex-wrap items-end justify-between gap-4">
                    <div>
                        <h1 className="m-0 text-[22px] font-semibold tracking-tight text-stone-900 dark:text-stone-100">
                            个人中心
                        </h1>
                        <p className="mt-1 mb-0 text-xs text-stone-500 dark:text-stone-400">
                            {activeTab === "api"
                                ? "管理视频开放 API 密钥、查看统一模型 ID 与实时单价"
                                : "查看当前钱包余额、兑换码充值与消费明细"}
                        </p>
                    </div>

                    <div
                        role="tablist"
                        aria-label="个人中心切换"
                        className="inline-flex items-center rounded-xl border border-stone-200/90 bg-white p-1 shadow-[0_1px_2px_rgba(0,0,0,0.03)] dark:border-stone-800 dark:bg-stone-900"
                    >
                        {(
                            [
                                { value: "wallet", label: "钱包", icon: WalletCards },
                                { value: "api", label: "视频 API", icon: KeyRound },
                            ] as const
                        ).map(({ value, label, icon: Icon }) => {
                            const selected = activeTab === value;
                            return (
                                <button
                                    key={value}
                                    type="button"
                                    role="tab"
                                    aria-selected={selected}
                                    onClick={() => handleTabChange(value)}
                                    className={`inline-flex cursor-pointer items-center gap-1.5 rounded-lg px-3.5 py-1.5 text-xs font-medium transition ${
                                        selected
                                            ? "bg-stone-900 text-white shadow-xs dark:bg-stone-100 dark:text-stone-900"
                                            : "text-stone-500 hover:text-stone-900 dark:text-stone-400 dark:hover:text-stone-100"
                                    }`}
                                >
                                    <Icon className="size-3.5" />
                                    {label}
                                </button>
                            );
                        })}
                    </div>
                </div>

                {activeTab === "api" ? (
                    <VideoApiPanel baseUrl={session?.baseUrl ?? ""} token={token} />
                ) : (
                    <>
                        {/* 余额统计 */}
                        <div className="grid grid-cols-2 divide-x divide-stone-200 rounded-2xl border border-stone-200/90 bg-white shadow-[0_1px_2px_rgba(0,0,0,0.02)] dark:divide-stone-800 dark:border-stone-800 dark:bg-stone-900">
                            {[
                                { label: "当前余额", value: formatQuotaYuan(user?.quota ?? 0), sub: "剩余配额", icon: <WalletCards className="size-4 text-emerald-500" /> },
                                { label: "API 请求", value: (user?.request_count ?? 0).toLocaleString(), sub: "总请求数", icon: <Activity className="size-4 text-violet-500" /> },
                            ].map((item) => (
                                <div key={item.label} className="flex flex-col gap-1 px-5 py-4">
                                    <div className="flex items-center gap-1.5 text-xs text-stone-500 dark:text-stone-400">
                                        {item.icon}
                                        {item.label}
                                    </div>
                                    <div className="font-mono text-xl font-bold tabular-nums text-stone-900 dark:text-stone-100">{item.value}</div>
                                    <div className="text-xs text-stone-400 dark:text-stone-500">{item.sub}</div>
                                </div>
                            ))}
                        </div>

                        {/* 兑换码 */}
                        <div className="rounded-2xl border border-stone-200/90 bg-white p-5 shadow-[0_1px_2px_rgba(0,0,0,0.02)] dark:border-stone-800 dark:bg-stone-900">
                            <div className="mb-3 flex items-center justify-between gap-3">
                                <div className="text-sm font-medium text-stone-700 dark:text-stone-300">🎫 有兑换码吗？</div>
                                <a
                                    href="https://wzyp.cn/shop/TBVMF39E"
                                    target="_blank"
                                    rel="noopener noreferrer"
                                    className="inline-flex shrink-0 items-center gap-1.5 rounded-lg border border-stone-300 px-3 py-1.5 text-sm font-medium text-stone-800 transition hover:border-stone-400 hover:bg-stone-100 dark:border-stone-600 dark:text-stone-100 dark:hover:border-stone-500 dark:hover:bg-stone-800"
                                >
                                    <Ticket className="size-4" />
                                    点此获取兑换码
                                    <ExternalLink className="size-4 opacity-70" />
                                </a>
                            </div>
                            <div className="flex gap-2">
                                <Input
                                    value={redeemInput}
                                    onChange={(e) => setRedeemInput(e.target.value)}
                                    placeholder="输入您的兑换码"
                                    onPressEnter={handleRedeem}
                                    allowClear
                                />
                                <Button type="primary" loading={redeeming} onClick={handleRedeem}>
                                    兑换额度
                                </Button>
                            </div>
                        </div>

                        {/* 余额明细：充值、模型扣费、失败退款 */}
                        <UsageLedger baseUrl={session?.baseUrl ?? ""} token={token} />

                        {/* 推荐计划（暂时下线，见 SHOW_AFFILIATE_PROGRAM） */}
                        {SHOW_AFFILIATE_PROGRAM && (
                            <div className="rounded-2xl border border-stone-200/90 bg-white p-5 dark:border-stone-800 dark:bg-stone-900">
                                <div className="mb-1 text-sm font-medium text-stone-700 dark:text-stone-300">🔗 推荐计划</div>
                                <div className="mb-3 text-xs text-stone-500 dark:text-stone-400">
                                    用户通过您的推荐链接注册后，您即可获得奖励。
                                </div>

                                <div className="mb-4 grid grid-cols-3 gap-3">
                                    {[
                                        { label: "待确认", value: formatQuotaYuan(user?.aff_quota ?? 0) },
                                        { label: "总收入", value: formatQuotaYuan(user?.aff_history_quota ?? 0) },
                                        { label: "邀请", value: `${user?.aff_count ?? 0} 人` },
                                    ].map((item) => (
                                        <div key={item.label} className="rounded-lg bg-stone-50 px-3 py-2 text-center dark:bg-stone-800">
                                            <div className="text-xs text-stone-500 dark:text-stone-400">{item.label}</div>
                                            <div className="mt-0.5 font-mono text-sm font-semibold text-stone-800 dark:text-stone-100">{item.value}</div>
                                        </div>
                                    ))}
                                </div>

                                {affLink ? (
                                    <div className="flex gap-2">
                                        <Input value={affLink} readOnly className="font-mono text-xs" />
                                        <Tooltip title="复制推荐链接">
                                            <Button icon={<Copy className="size-4" />} onClick={() => copyText(affLink)} />
                                        </Tooltip>
                                    </div>
                                ) : (
                                    <div className="text-xs text-stone-400">加载推荐链接中…</div>
                                )}
                            </div>
                        )}
                    </>
                )}
            </div>
        </div>
    );
}
