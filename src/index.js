const COOKIE_NAME = "proxy_session";
const MAX_REDIRECTS = 5;
const MAX_URL_LENGTH = 8192;

function json(data, status = 200, headers = {}) {
  return new Response(JSON.stringify(data), {
    status,
    headers: { "content-type": "application/json; charset=utf-8", "cache-control": "no-store", ...headers }
  });
}

function getCookie(request, name) {
  const raw = request.headers.get("Cookie") || "";
  for (const part of raw.split(";")) {
    const i = part.indexOf("=");
    if (i < 0) continue;
    if (part.slice(0, i).trim() === name) return decodeURIComponent(part.slice(i + 1).trim());
  }
  return "";
}

function authorized(request, env) {
  return Boolean(env.PROXY_TOKEN) && getCookie(request, COOKIE_NAME) === env.PROXY_TOKEN;
}

function cookieHeader(token, maxAge = 60 * 60 * 24 * 7) {
  return `${COOKIE_NAME}=${encodeURIComponent(token)}; Path=/; HttpOnly; Secure; SameSite=Strict; Max-Age=${maxAge}`;
}

function validateTarget(raw) {
  if (!raw || raw.length > MAX_URL_LENGTH) throw new Error("URLが空か長すぎます。");
  let u;
  try { u = new URL(raw); } catch { throw new Error("URLの形式が正しくありません。"); }
  if (u.protocol !== "http:" && u.protocol !== "https:") throw new Error("HTTP/HTTPS以外は利用できません。");
  if (u.username || u.password) throw new Error("ユーザー名・パスワード付きURLは利用できません。");
  if (u.port && !["80", "443"].includes(u.port)) throw new Error("80/443以外のポートは利用できません。");
  const host = u.hostname.toLowerCase().replace(/^\[|\]$/g, "");
  if (!host || host === "localhost" || host.endsWith(".localhost") ||
      host.endsWith(".local") || host.endsWith(".internal") ||
      host === "metadata.google.internal" || host === "metadata") {
    throw new Error("このホスト名には接続できません。");
  }
  // Block literal IPs. This is a basic SSRF guard, not a complete DNS-level private-IP firewall.
  if (/^\d{1,3}(\.\d{1,3}){3}$/.test(host) || host.includes(":")) {
    throw new Error("IPアドレスを直接指定した接続は許可していません。");
  }
  return u;
}

function proxyUrl(target) {
  return `/p?url=${encodeURIComponent(target.href)}`;
}

function rewriteSrcset(value, base) {
  return value.split(",").map(part => {
    const bits = part.trim().split(/\s+/);
    if (!bits[0] || bits[0].startsWith("data:")) return part;
    try { bits[0] = proxyUrl(new URL(bits[0], base)); } catch {}
    return bits.join(" ");
  }).join(", ");
}

class URLRewriter {
  constructor(base) { this.base = base; }
  element(el) {
    for (const attr of ["href", "src", "poster", "action", "data", "xlink:href"]) {
      const value = el.getAttribute(attr);
      if (!value || value.startsWith("#") || /^(data:|javascript:|mailto:|tel:|blob:)/i.test(value)) continue;
      try {
        const absolute = new URL(value, this.base);
        if (absolute.protocol === "http:" || absolute.protocol === "https:") {
          el.setAttribute(attr, proxyUrl(absolute));
        }
      } catch {}
    }
    const srcset = el.getAttribute("srcset");
    if (srcset) el.setAttribute("srcset", rewriteSrcset(srcset, this.base));
    if (el.tagName === "form") {
      const method = (el.getAttribute("method") || "get").toLowerCase();
      if (method !== "get") {
        // Forms that POST to the upstream site are intentionally not rewritten to avoid
        // silently forwarding credentials or sensitive form contents.
        el.setAttribute("onsubmit", "return false");
      }
    }
  }
}

function rewriteCSS(css, base) {
  return css.replace(/url\(\s*(['"]?)(.*?)\1\s*\)/gi, (whole, quote, value) => {
    const v = value.trim();
    if (!v || /^(data:|blob:|#)/i.test(v)) return whole;
    try { return `url("${proxyUrl(new URL(v, base))}")`; } catch { return whole; }
  }).replace(/@import\s+(?:url\()?(['"])(.*?)\1\)?/gi, (whole, quote, value) => {
    try { return `@import url("${proxyUrl(new URL(value, base))}")`; } catch { return whole; }
  });
}

function cleanResponseHeaders(headers) {
  const out = new Headers(headers);
  for (const h of [
    "content-security-policy", "content-security-policy-report-only",
    "x-frame-options", "cross-origin-opener-policy", "cross-origin-embedder-policy",
    "cross-origin-resource-policy", "permissions-policy", "set-cookie",
    "set-cookie2", "content-encoding", "content-length", "transfer-encoding",
    "connection", "keep-alive", "alt-svc"
  ]) out.delete(h);
  out.set("cache-control", "no-store");
  out.set("access-control-allow-origin", "*");
  return out;
}

async function fetchUpstream(target, request) {
  let current = target;
  for (let i = 0; i <= MAX_REDIRECTS; i++) {
    current = validateTarget(current.href);
    const headers = new Headers();
    const accept = request.headers.get("Accept");
    if (accept) headers.set("Accept", accept);
    const lang = request.headers.get("Accept-Language");
    if (lang) headers.set("Accept-Language", lang);
    headers.set("User-Agent", "Mozilla/5.0 (compatible; PersonalWebProxy/3.0)");
    const init = { method: request.method === "HEAD" ? "HEAD" : "GET", headers, redirect: "manual" };
    const response = await fetch(current.href, init);
    if ([301, 302, 303, 307, 308].includes(response.status)) {
      const location = response.headers.get("Location");
      if (!location) return response;
      if (i === MAX_REDIRECTS) return new Response("Too many redirects", { status: 508 });
      current = new URL(location, current);
      continue;
    }
    return { response, target: current };
  }
  return new Response("Too many redirects", { status: 508 });
}

async function handleProxy(request, env) {
  if (!authorized(request, env)) return new Response("Unauthorized", { status: 401 });
  const incoming = new URL(request.url);
  let target;
  try { target = validateTarget(incoming.searchParams.get("url")); }
  catch (e) { return new Response(e.message, { status: 400, headers: { "content-type": "text/plain; charset=utf-8" } }); }

  try {
    const fetched = await fetchUpstream(target, request);
    if (fetched instanceof Response) return fetched;
    const upstream = fetched.response;
    const finalTarget = fetched.target;
    const headers = cleanResponseHeaders(upstream.headers);
    const type = (headers.get("content-type") || "").toLowerCase();

    if (type.includes("text/html")) {
      headers.set("content-type", "text/html; charset=utf-8");
      const rewriter = new HTMLRewriter()
        .on("a", new URLRewriter(finalTarget))
        .on("img", new URLRewriter(finalTarget))
        .on("script", new URLRewriter(finalTarget))
        .on("link", new URLRewriter(finalTarget))
        .on("iframe", new URLRewriter(finalTarget))
        .on("source", new URLRewriter(finalTarget))
        .on("video", new URLRewriter(finalTarget))
        .on("audio", new URLRewriter(finalTarget))
        .on("form", new URLRewriter(finalTarget))
        .on("object", new URLRewriter(finalTarget));
      return rewriter.transform(new Response(upstream.body, {
        status: upstream.status, statusText: upstream.statusText, headers
      }));
    }

    if (type.includes("text/css")) {
      const css = await upstream.text();
      return new Response(rewriteCSS(css, finalTarget), {
        status: upstream.status, statusText: upstream.statusText, headers
      });
    }

    return new Response(upstream.body, {
      status: upstream.status, statusText: upstream.statusText, headers
    });
  } catch (e) {
    return new Response(`Proxy error: ${e && e.message ? e.message : "upstream request failed"}`, {
      status: 502, headers: { "content-type": "text/plain; charset=utf-8", "cache-control": "no-store" }
    });
  }
}

export default {
  async fetch(request, env) {
    const url = new URL(request.url);

    if (url.pathname === "/api/session" && request.method === "POST") {
      if (!env.PROXY_TOKEN) return json({ error: "PROXY_TOKEN secret is not configured." }, 500);
      let body;
      try { body = await request.json(); } catch { return json({ error: "Invalid JSON." }, 400); }
      if (typeof body.token !== "string" || body.token.length < 20 || body.token !== env.PROXY_TOKEN) {
        return json({ error: "トークンが違います。" }, 401);
      }
      return json({ ok: true }, 200, { "set-cookie": cookieHeader(env.PROXY_TOKEN) });
    }

    if (url.pathname === "/api/session" && request.method === "DELETE") {
      return json({ ok: true }, 200, { "set-cookie": cookieHeader("", 0) });
    }

    if (url.pathname.startsWith("/p")) {
      if (request.method !== "GET" && request.method !== "HEAD") return new Response("Method not allowed", { status: 405 });
      return handleProxy(request, env);
    }

    if (url.pathname.startsWith("/api/")) return json({ error: "Not found" }, 404);
    return env.ASSETS.fetch(request);
  }
};
