var __defProp = Object.defineProperty;
var __name = (target, value) => __defProp(target, "name", { value, configurable: true });

// worker/index.js
import page from "./ce443cbfca25c5b3872e10d62a0e1602eb64c742-index.html";
import chart from "./3402f6deadfaec68594ea680788fbcd66971891b-chart-4.4.1.umd.js";
var KEEP = 100;
var MAX_BYTES = 1e6;
var HEADERS = {
  "Cache-Control": "private, no-cache",
  "X-Content-Type-Options": "nosniff",
  "X-Frame-Options": "DENY",
  "Referrer-Policy": "strict-origin-when-cross-origin"
};
var send = /* @__PURE__ */ __name((body, type, status = 200) => new Response(body, { status, headers: { ...HEADERS, "Content-Type": type } }), "send");
var json = /* @__PURE__ */ __name((data, status = 200) => new Response(
  JSON.stringify(data),
  { status, headers: { ...HEADERS, "Cache-Control": "no-store", "Content-Type": "application/json" } }
), "json");
var index_default = {
  async fetch(request, env, ctx) {
    if (!ctx.access) return send("Sign-in is not set up for this site yet.", "text/plain", 403);
    const url = new URL(request.url);
    try {
      if (url.pathname === "/api/portfolio") return await portfolio(request, env, url);
    } catch (e) {
      console.error(JSON.stringify({ message: "portfolio request failed", method: request.method, error: String(e) }));
      return json({ error: "Server error" }, 500);
    }
    if (request.method !== "GET" && request.method !== "HEAD") return send("Not allowed", "text/plain", 405);
    if (url.pathname === "/") return send(page, "text/html; charset=utf-8");
    if (url.pathname === "/lib/chart-4.4.1.umd.js") return send(chart, "text/javascript; charset=utf-8");
    return send("Not found", "text/plain", 404);
  }
};
var latest = /* @__PURE__ */ __name((env) => env.DB.prepare("SELECT version, state FROM saves ORDER BY version DESC LIMIT 1").first(), "latest");
async function portfolio(request, env, url) {
  if (request.method === "GET") {
    const row = await latest(env);
    return json({ version: row?.version ?? 0, state: row ? JSON.parse(row.state) : null });
  }
  if (request.method !== "PUT") return json({ error: "Not allowed" }, 405);
  if (request.headers.get("Origin") !== url.origin) return json({ error: "Not allowed" }, 403);
  if (!(Number(request.headers.get("Content-Length")) <= MAX_BYTES)) return json({ error: "Too large" }, 413);
  let body;
  try {
    body = await request.json();
  } catch {
    return json({ error: "Not JSON" }, 400);
  }
  const { base, state } = body ?? {};
  const list = /* @__PURE__ */ __name((v) => Array.isArray(v) && v.every((a) => a && typeof a.symbol === "string" && Array.isArray(a.trades)), "list");
  if (!Number.isInteger(base) || base < 0 || state?.v !== 2 || !list(state.crypto) || !list(state.idx)) return json({ error: "Not a portfolio" }, 400);
  const version = base + 1;
  const done = await env.DB.prepare(
    "INSERT INTO saves (version, saved_at, state) SELECT ?1, ?2, ?3 WHERE (SELECT COALESCE(MAX(version), 0) FROM saves) = ?4"
  ).bind(version, (/* @__PURE__ */ new Date()).toISOString(), JSON.stringify(state), base).run();
  if (!done.meta.changes) return json({ error: "Changed on another device" }, 409);
  await env.DB.prepare("DELETE FROM saves WHERE version <= ?").bind(version - KEEP).run();
  return json({ version });
}
__name(portfolio, "portfolio");
export {
  index_default as default
};
//# sourceMappingURL=index.js.map
