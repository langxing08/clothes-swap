"use client";
// The owner's analytics tags (lib/site-config.json, key analyticsTags), loaded
// by the production build only. Renders nothing: a useEffect reads the config
// and appends each configured tag to document.head, with the vendor's
// bootstrap written as ordinary code (never script text). A preview build
// (NEXT_PUBLIC_BUILD_ENV !== "production") loads no measurement at all, and an
// unconfigured tag loads nothing — the config is the only source of ids. The
// ids here are the owner's public identifiers (Shipsite's $SHIPSITE_PUBLIC_NAMES
// class: analytics ids), kept current by Shipsite in the config, never in code.
// Every address in this file is one of the five vendor bootstraps below; the
// worker's CSP (withMeasurementHosts) already allows each of them to load and
// to report.
import { useEffect } from "react";
import { siteConfig } from "../lib/site-config";

export function SiteAnalytics(): null {
  useEffect(() => {
    if (process.env.NEXT_PUBLIC_BUILD_ENV !== "production") return;
    const tags = siteConfig.analyticsTags;
    if (!tags) return;
    const load = (src: string, attrs: Record<string, string> = {}) => {
      const script = document.createElement("script");
      script.src = src;
      script.async = true;
      for (const [name, value] of Object.entries(attrs)) script.setAttribute(name, value);
      document.head.appendChild(script);
    };
    const w = window as unknown as {
      dataLayer?: unknown[];
      gtag?: (...args: unknown[]) => void;
      clarity?: ((...args: unknown[]) => void) & { q?: unknown[] };
    };

    // GA4: gtag.js bootstrap, then the loader for the configured measurement id.
    if (tags.ga4) {
      w.dataLayer = w.dataLayer || [];
      w.gtag = function gtag() {
        w.dataLayer!.push(arguments);
      };
      w.gtag("js", new Date());
      w.gtag("config", tags.ga4);
      load(`https://www.googletagmanager.com/gtag/js?id=${encodeURIComponent(tags.ga4)}`);
    }

    // Google Tag Manager: the dataLayer seed event, then the container loader.
    if (tags.gtm) {
      w.dataLayer = w.dataLayer || [];
      w.dataLayer.push({ "gtm.start": Date.now(), event: "gtm.js" });
      load(`https://www.googletagmanager.com/gtm.js?id=${encodeURIComponent(tags.gtm)}`);
    }

    // Microsoft Clarity: the queue stub, then the project loader.
    if (tags.clarity) {
      w.clarity =
        w.clarity ||
        function clarity(...args: unknown[]) {
          (w.clarity!.q = w.clarity!.q || []).push(args);
        };
      load(`https://www.clarity.ms/tag/${encodeURIComponent(tags.clarity)}`);
    }

    // Cloudflare Web Analytics: the beacon with its token attribute.
    if (tags.cloudflare) {
      load("https://static.cloudflareinsights.com/beacon.min.js", {
        "data-cf-beacon": JSON.stringify({ token: tags.cloudflare }),
      });
    }

    // Plausible: src from the config (self-hosted or plausible.io), the domain
    // to attribute as data-domain.
    if (tags.plausible?.src && tags.plausible?.domain) {
      load(tags.plausible.src, { "data-domain": tags.plausible.domain });
    }
  }, []);
  return null;
}
