// The /api/* dispatcher the Worker calls before serving assets. Unknown API
// paths answer 404 JSON to a probe and redirect a browser navigating by hand to
// the home page (a visitor who opens a backend address gets a page, not raw JSON).

import { errorJson, wantsHtml, redirectToHome } from "./util.mjs";
import { handleAuth } from "./auth.mjs";
import { handleSwapCloudPost, handleSwapJobGet, handleSwapPresets } from "./swap-cloud.mjs";
import { handlePay } from "./pay.mjs";
import { handleContact, handleEvents, handleStats } from "./contact.mjs";

export async function handleApiRequest(request, env, url, ctx) {
  const path = url.pathname.replace(/^\/api/, "") || "/";
  const method = request.method;

  if (path.startsWith("/auth/")) return handleAuth(request, env, url, path);

  if (path === "/swap/cloud" && method === "POST") return handleSwapCloudPost(request, env);
  if (path === "/swap/cloud") return wantsHtml(request) ? redirectToHome(request) : errorJson(405, { error: "method_not_allowed" });

  const job = path.match(/^\/swap\/jobs\/([^/]+)$/);
  if (job && method === "GET") return handleSwapJobGet(request, env, decodeURIComponent(job[1]), ctx);

  if (path === "/swap/presets" && method === "GET") return handleSwapPresets();

  if (path.startsWith("/pay/")) return handlePay(request, env, url, path);

  if (path === "/_site/contact") {
    if (method === "POST") return handleContact(request, env);
    return wantsHtml(request) ? redirectToHome(request) : errorJson(405, { error: "method_not_allowed" });
  }

  if (path === "/_site/events") {
    if (method === "POST") return handleEvents(request, env);
    return wantsHtml(request) ? redirectToHome(request) : errorJson(405, { error: "method_not_allowed" });
  }

  if (path === "/_site/stats") {
    if (method === "GET") return handleStats(env);
    return wantsHtml(request) ? redirectToHome(request) : errorJson(405, { error: "method_not_allowed" });
  }

  return wantsHtml(request) ? redirectToHome(request) : errorJson(404, { error: "not_found" });
}
