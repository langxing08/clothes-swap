"use client";
// The site's shared chrome: the skip link, the header row (the brand from the
// config, painted as its logo image when the config sets one, the config's nav
// with aria-current from the real pathname, the Contact link and the account
// area at the row's right end) and the footer (the config's link groups and
// its smallprint). The kit's Header and Footer (components/Layout.tsx) draw
// the structure and mount SiteEvents; this file only chooses what goes into
// them. Google sign-in is on (owner, 2026-12-21, and the Studio's client):
// AccountArea shows Sign in when signed out and the account menu when signed
// in, at every width — the kit's header keeps the actions on the row even
// when the nav links fold into the drawer.
import { usePathname } from "next/navigation";

import { Header, Footer, Brand } from "../Layout";
import { AccountArea } from "../AccountArea";
import { uiStringsFor } from "../../lib/ui-strings";
import type { SiteConfig } from "../../lib/site-config";

export type SiteHeaderProps = {
  config: SiteConfig;
  /** The page's route, when the page knows it; the real pathname answers otherwise. */
  path?: string;
  currentPath?: string;
};

const withoutTrailingSlash = (value: string): string =>
  value === "/" ? "/" : value.replace(/\/+$/, "") || "/";

export function SiteHeader({ config, path, currentPath }: SiteHeaderProps) {
  const s = uiStringsFor();
  const pathname = usePathname() ?? "";
  const active = withoutTrailingSlash(currentPath || path || pathname || "");
  return (
    <>
      <a className="ss-skip" href="#main">{s.chrome.skipToContent}</a>
      <Header
        brand={
          <Brand
            name={config.brandName}
            href="/"
            logo={
              config.brandLogo ? (
                <img className="brand-logo" src={config.brandLogo} alt="" width={22} height={22} />
              ) : (
                <svg width="20" height="20" viewBox="0 0 24 24" fill="none" stroke="currentColor" strokeWidth="1.8" strokeLinecap="round" strokeLinejoin="round" aria-hidden="true">
                  <path d="M12 3.2a2.1 2.1 0 1 1 2.1 2.1c-.8.3-2.1 1-2.1 2.6v.9" />
                  <path d="M12 8.8 3.1 14.9c-1 .7-.5 2.3.7 2.3L12 8.8Z" />
                </svg>
              )
            }
          />
        }
        links={config.nav.map((item) => (
          <a
            key={item.href}
            href={item.href}
            aria-current={active === withoutTrailingSlash(item.href) ? "page" : undefined}
          >
            {item.label}
          </a>
        ))}
        actions={
          <>
            <a className="ss-choose ss-header-contact" href="/contact/">{s.chrome.contact}</a>
            <AccountArea
              labels={s.chrome.account}
              planName={(planId) => s.chrome.planNames[planId] ?? planId}
            />
          </>
        }
        menuLabel={s.chrome.menuLabel}
      />
    </>
  );
}

export function SiteFooter({ config, updated }: { config: SiteConfig; updated?: string | null }) {
  const s = uiStringsFor();
  const shown = updated
    ? new Date(`${updated}T00:00:00Z`).toLocaleDateString("en-US", { timeZone: "UTC", year: "numeric", month: "long", day: "numeric" })
    : null;
  const smallprint =
    shown || config.footerNote ? (
      <>
        {shown ? (
          <span className="ss-footer-updated">
            {s.chrome.lastUpdated}{" "}
            <time dateTime={updated ?? undefined}>{shown}</time>.{" "}
          </span>
        ) : null}
        {config.footerNote}
      </>
    ) : undefined;
  return (
    <Footer smallprint={smallprint}>
      {(config.footerGroups ?? []).map((group) => (
        <nav key={group.title} aria-label={group.title}>
          <h2 className="ss-footer-title">{group.title}</h2>
          <ul className="ss-footer-list">
            {group.links.map((link) => (
              <li key={link.href}>
                <a href={link.href}>{link.label}</a>
              </li>
            ))}
          </ul>
        </nav>
      ))}
    </Footer>
  );
}
