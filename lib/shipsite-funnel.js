// The selling funnel's one delegate (see lib/shipsite-funnel.d.ts for the
// platform's declaration: the build normally writes this file from
// shared/selling-funnel.ts; this site's tree has no shared/ source, so the
// implementation lives beside it). It reports paywall_shown when a
// data-shipsite-paywall card becomes visible and cta_click when a
// data-shipsite-cta control is pressed; the first install on a page wins.
// A checkout press also keeps a first-party reference (16 hex) for the
// payment provider's return, but only where the measurement kit allows
// identifiers at all (window.__shipsiteFunnelLinkAllowed, session mode with
// consent); in aggregate mode no reference is ever set or kept.
const ALIASES = {
  cta: "cta_click",
  checkout_click: "cta_click",
  paywall: "paywall_shown",
};

export const eventAliases = ALIASES;

const TAG = /^[a-z0-9][a-z0-9_.-]{0,39}$/i;
const REF_KEY = "shipsite_funnel_ref";
const REF_SHAPE = /^[0-9a-f]{16}$/;

const win = () => (typeof window === "undefined" ? null : window);

const attr = (el, name) => {
  const value = el.getAttribute(name);
  return value && TAG.test(value) ? value : "";
};

function propsFor(el) {
  const props = {};
  const moment = attr(el, "data-shipsite-moment");
  const offer = attr(el, "data-shipsite-offer") || attr(el, "data-offer");
  const variant = attr(el, "data-shipsite-variant") || attr(el, "data-variant");
  const experiment = attr(el, "data-experiment");
  const product = attr(el, "data-product");
  if (moment) props.moment = moment;
  if (offer) props.offer_id = offer;
  if (variant) props.variant = variant;
  if (experiment) props.experiment = experiment;
  if (product) props.product = product;
  return props;
}

function isRendered(el) {
  if (typeof el.checkVisibility === "function") {
    try { return el.checkVisibility(); } catch { /* fall through to the rect */ }
  }
  const rect = el.getBoundingClientRect ? el.getBoundingClientRect() : null;
  return !!rect && rect.width > 0 && rect.height > 0;
}

function makeRef() {
  const w = win();
  const bytes = w && w.crypto && w.crypto.getRandomValues ? w.crypto.getRandomValues(new Uint8Array(8)) : null;
  if (!bytes) return "";
  return Array.from(bytes, (byte) => byte.toString(16).padStart(2, "0")).join("");
}

export function installShipsiteFunnel(track, mayReport) {
  const w = win();
  if (!w) return null;
  if (w.__shipsiteFunnel) return w.__shipsiteFunnel; // the first install on a page wins

  const seen = new WeakSet();
  const state = { ref: "" };

  const mayReportEvents = () => {
    try { return typeof mayReport === "function" ? !!mayReport() : true; } catch { return true; }
  };
  const mayLink = () => {
    try {
      return typeof w.__shipsiteFunnelLinkAllowed === "function" ? !!w.__shipsiteFunnelLinkAllowed() : false;
    } catch { return false; }
  };
  const readStoredRef = () => {
    try {
      const stored = w.sessionStorage && w.sessionStorage.getItem(REF_KEY);
      return typeof stored === "string" && REF_SHAPE.test(stored) ? stored : "";
    } catch { return ""; }
  };

  // Re-evaluated on every page view and on consent withdrawal: no identifier
  // is kept once linking is no longer allowed.
  const refresh = () => {
    state.ref = mayLink() ? readStoredRef() : "";
  };

  const showPaywall = (el) => {
    if (!el || seen.has(el)) return;
    seen.add(el);
    if (!mayReportEvents()) return;
    try { track("paywall_shown", propsFor(el)); } catch { /* the page keeps working */ }
  };

  let observer = null;
  const watch = (el) => {
    if (!el || seen.has(el)) return;
    if (typeof IntersectionObserver === "function") {
      if (!observer) {
        observer = new IntersectionObserver((entries) => {
          for (const entry of entries) if (entry.isIntersecting) showPaywall(entry.target);
        }, { threshold: 0.25 });
      }
      observer.observe(el);
      return;
    }
    if (isRendered(el)) showPaywall(el);
  };
  const scan = (root) => {
    if (!root || root.nodeType !== 1) return;
    if (root.matches && root.matches("[data-shipsite-paywall]")) watch(root);
    if (root.querySelectorAll) {
      const cards = root.querySelectorAll("[data-shipsite-paywall]");
      for (const el of cards) watch(el);
    }
  };
  scan(w.document);
  try {
    new MutationObserver((changes) => {
      for (const change of changes) {
        const added = change.addedNodes;
        for (const node of added) scan(node);
      }
    }).observe(w.document.documentElement, { subtree: true, childList: true });
  } catch { /* the cards on the page at install still report */ }

  // The press before navigation (capture phase: the click still counts when a
  // handler stops it). A checkout press keeps the return reference, but only
  // where identifiers are allowed at all.
  w.document.addEventListener("click", (event) => {
    const target = event.target;
    const control = target && target.closest ? target.closest("[data-shipsite-cta]") : null;
    if (!control) return;
    if (control.hasAttribute("data-shipsite-checkout") && mayLink() && !state.ref) {
      const ref = makeRef();
      if (ref) {
        state.ref = ref;
        try { if (w.sessionStorage) w.sessionStorage.setItem(REF_KEY, ref); } catch { /* private mode */ }
      }
    }
    if (!mayReportEvents()) return;
    try { track("cta_click", propsFor(control)); } catch { /* the page keeps working */ }
  }, true);

  refresh();

  const api = {};
  Object.defineProperty(api, "ref", { get: () => state.ref, enumerable: true });
  api.refresh = refresh;
  w.__shipsiteFunnel = api;
  return api;
}
