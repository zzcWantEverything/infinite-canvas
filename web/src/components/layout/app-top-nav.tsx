import { Menu } from "lucide-react";
import { Link, useLocation } from "react-router-dom";
import { useTranslation } from "react-i18next";

import { navigationTools, type NavigationToolSlug } from "@/constant/navigation-tools";
import { MobileNavDrawer } from "@/components/layout/mobile-nav-drawer";
import { SupportContactButton } from "@/components/layout/support-contact-button";
import { UserMenuButton } from "@/components/layout/user-menu-button";
import { UserStatusActions } from "@/components/layout/user-status-actions";
import { useEffect, useRef, useState } from "react";
import { useAgentStore } from "@/stores/use-agent-store";

export function AppTopNav() {
    const { t } = useTranslation();
    const { pathname } = useLocation();
    const [mobileNavOpen, setMobileNavOpen] = useState(false);
    const autoConnectRef = useRef(false);
    const agentToken = useAgentStore((state) => state.token);
    const agentEnabled = useAgentStore((state) => state.enabled);
    const agentConnected = useAgentStore((state) => state.connected);
    const connectAgent = useAgentStore((state) => state.connectAgent);
    const hideHeader = /^\/canvas\/[^/]+/.test(pathname);
    const slug = pathname.split("/").filter(Boolean)[0];
    const activeToolSlug = navigationTools.some((tool) => tool.slug === slug) ? (slug as NavigationToolSlug) : undefined;

    useEffect(() => {
        if (autoConnectRef.current || agentEnabled || agentConnected || !agentToken.trim()) return;
        autoConnectRef.current = true;
        connectAgent({ silent: true });
    }, [agentConnected, agentEnabled, agentToken, connectAgent]);

    return (
        <>
            {!hideHeader ? (
                <header className="relative z-20 flex h-16 shrink-0 items-center gap-3 px-4 md:px-6">
                    <div className="flex items-center gap-2 md:hidden">
                        <Link to="/" className="flex shrink-0 items-center" aria-label={t("meta.title")}>
                            <img src="/logo-mark.png" alt={t("meta.title")} className="size-9 object-contain" />
                        </Link>
                        <button
                            type="button"
                            className="inline-flex size-9 shrink-0 items-center justify-center rounded-xl text-stone-600 transition hover:bg-stone-900/[0.06] hover:text-stone-950 dark:text-stone-300 dark:hover:bg-white/10 dark:hover:text-white"
                            onClick={() => setMobileNavOpen(true)}
                            aria-label={t("topNav.openMenu")}
                            title={t("topNav.menu")}
                        >
                            <Menu className="size-5" />
                        </button>
                    </div>

                    <div className="ml-auto flex shrink-0 items-center gap-1.5 whitespace-nowrap">
                        <UserStatusActions />
                        <SupportContactButton />
                        <UserMenuButton />
                    </div>
                </header>
            ) : null}

            <MobileNavDrawer open={mobileNavOpen} activeToolSlug={activeToolSlug} onClose={() => setMobileNavOpen(false)} />
        </>
    );
}
