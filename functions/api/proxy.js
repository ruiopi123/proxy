const MAX_BYTES = 1_000_000;
const MAX_REDIRECTS = 4;

function jsonError(message, status = 400) {
  return new Response(message, {
    status,
    headers: {
      "Content-Type": "text/plain; charset=utf-8",
      "Cache-Control": "no-store",
      "X-Content-Type-Options": "nosniff"
    }
  });
}

function validateTarget(raw, allowedHosts) {
  let url;
  try { url = new URL(raw); } catch { throw new Error("URLの形式が正しくありません。"); }
  if (url.protocol !== "https:") throw new Error("HTTPSのURLのみ利用できます。");
  if (url.username || url.password) throw new Error("URL内のユーザー名・パスワードは使用できません。");
  const host = url.hostname.toLowerCase();
  if (!allowedHosts.has(host)) throw new Error("このホストは許可リストにありません: " + host);
  if (host === "localhost" || host.endsWith(".localhost") || host.endsWith(".local")) {
    throw new Error("ローカルホストには接続できません。");
  }
  return url;
}

async function readLimited(response) {
  const declared = Number(response.headers.get("content-length") || 0);
  if (declared > MAX_BYTES) throw new Error("取得サイズが上限（1MB）を超えています。");
  if (!response.body) return new Uint8Array();
  const reader = response.body.getReader();
  const chunks = [];
  let total = 0;
  while (true) {
    const {done, value} = await reader.read();
    if (done) break;
    total += value.byteLength;
    if (total > MAX_BYTES) {
      await reader.cancel();
      throw new Error("取得サイズが上限（1MB）を超えています。");
    }
    chunks.push(value);
  }
  const out = new Uint8Array(total);
  let offset = 0;
  for (const chunk of chunks) { out.set(chunk, offset); offset += chunk.byteLength; }
  return out;
}

export async function onRequestPost({request, env}) {
  const configuredToken = env.PROXY_TOKEN;
  if (!configuredToken) return jsonError("サーバー側の PROXY_TOKEN が未設定です。", 503);

  const auth = request.headers.get("Authorization") || "";
  const supplied = auth.startsWith("Bearer ") ? auth.slice(7) : "";
  if (supplied.length !== configuredToken.length) return jsonError("認証に失敗しました。", 401);
  // Compare bytes without early exit.
  let mismatch = 0;
  for (let i = 0; i < configuredToken.length; i++) mismatch |= supplied.charCodeAt(i) ^ configuredToken.charCodeAt(i);
  if (mismatch !== 0) return jsonError("認証に失敗しました。", 401);

  const allowedHosts = new Set((env.ALLOWED_HOSTS || "").split(",").map(x => x.trim().toLowerCase()).filter(Boolean));
  if (!allowedHosts.size) return jsonError("サーバー側の ALLOWED_HOSTS が未設定です。", 503);

  let input;
  try { input = await request.json(); } catch { return jsonError("JSON形式のリクエストが必要です。"); }
  if (!input || typeof input.url !== "string" || input.url.length > 2048) return jsonError("URLが不正です。");

  try {
    let target = validateTarget(input.url, allowedHosts);
    let upstream;
    for (let hop = 0; hop <= MAX_REDIRECTS; hop++) {
      upstream = await fetch(target.toString(), {
        method: "GET",
        redirect: "manual",
        headers: {
          "User-Agent": "PersonalWebReaderProxy/1.0",
          "Accept": "text/html,text/plain;q=0.9"
        }
      });
      if (![301,302,303,307,308].includes(upstream.status)) break;
      const location = upstream.headers.get("Location");
      if (!location || hop === MAX_REDIRECTS) throw new Error("リダイレクト回数の上限に達しました。");
      target = validateTarget(new URL(location, target).toString(), allowedHosts);
    }

    const type = (upstream.headers.get("content-type") || "").toLowerCase();
    if (!(type.includes("text/html") || type.startsWith("text/plain"))) {
      return jsonError("この初期版は text/html と text/plain のみ対応します。", 415);
    }
    const bytes = await readLimited(upstream);
    const decoded = new TextDecoder("utf-8", {fatal:false}).decode(bytes);

    let output = decoded;
    if (type.includes("text/html")) {
      const textParts = [];
      const transformed = new HTMLRewriter()
        .on("script,style,noscript,svg,iframe,object,template", {element(el) { el.remove(); }})
        .on("*", {text(chunk) { textParts.push(chunk.text); }})
        .transform(new Response(decoded));
      const reader = transformed.body.getReader();
      while (true) {
        const {done} = await reader.read();
        if (done) break; // Consume the transformed stream to run text handlers; discard serialized markup.
      }
      // Only text handler output is returned; remote markup and scripts are never served to the browser.
      output = textParts.join("").replace(/[ \t]+\n/g, "\n").replace(/\n{3,}/g, "\n\n").trim();
    }
    return new Response(output.slice(0, MAX_BYTES), {
      status: 200,
      headers: {
        "Content-Type": "text/plain; charset=utf-8",
        "Cache-Control": "no-store",
        "X-Content-Type-Options": "nosniff"
      }
    });
  } catch (error) {
    return jsonError(error && error.message ? error.message : "取得に失敗しました。", 502);
  }
}
