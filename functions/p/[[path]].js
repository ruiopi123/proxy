const MAX_REDIRECTS = 5;
const MAX_BODY = 12 * 1024 * 1024;

function text(message, status=400) {
  return new Response(message, {status, headers:{
    "Content-Type":"text/plain; charset=utf-8",
    "Cache-Control":"no-store",
    "X-Content-Type-Options":"nosniff"
  }});
}
function hasSession(request, env) {
  const expected = env.PROXY_TOKEN || "";
  return !!expected && (request.headers.get("Cookie") || "").split(";")
    .some(x=>x.trim()==="proxy_auth="+encodeURIComponent(expected));
}
function validateUrl(raw) {
  let u;
  try { u = new URL(raw); } catch { throw new Error("URLが正しくありません。"); }
  if (!["http:","https:"].includes(u.protocol)) throw new Error("HTTP / HTTPS以外は利用できません。");
  if (u.username || u.password) throw new Error("URL内の認証情報は利用できません。");
  const h = u.hostname.toLowerCase().replace(/^\[|\]$/g,"");
  if (!h || h==="localhost" || h.endsWith(".localhost") || h.endsWith(".local") ||
      h==="metadata.google.internal" || h==="169.254.169.254" ||
      /^\d{1,3}(\.\d{1,3}){3}$/.test(h) || h.includes(":")) {
    throw new Error("ローカル・IPアドレス宛ての接続はブロックしました。");
  }
  if (!h.includes(".")) throw new Error("完全なホスト名を指定してください。");
  if (u.port && !["80","443"].includes(u.port)) throw new Error("80/443以外のポートは利用できません。");
  u.hash = "";
  return u;
}
function proxyUrl(u) { return "/p?url=" + encodeURIComponent(u.href); }
function rewriteSrcset(value, base) {
  return value.split(",").map(part=>{
    const bits=part.trim().split(/\s+/);
    try { bits[0]=proxyUrl(new URL(bits[0],base)); } catch {}
    return bits.join(" ");
  }).join(", ");
}
function rewriteCss(css, base) {
  return css.replace(/url\(\s*(['"]?)(.*?)\1\s*\)/gi,(all,q,raw)=>{
    const v=raw.trim();
    if (!v || /^(data:|blob:|#|javascript:)/i.test(v)) return all;
    try { return `url("${proxyUrl(new URL(v,base))}")`; } catch { return all; }
  }).replace(/@import\s+(?:url\()?(['"])(.*?)\1\)?/gi,(all,q,raw)=>{
    try { return `@import url("${proxyUrl(new URL(raw,base))}")`; } catch { return all; }
  });
}
function rewriteHtml(response, base) {
  const rewriter = new HTMLRewriter()
    .on("a[href],area[href],link[href]", {element(el) {
      const v=el.getAttribute("href"); if(v) { try { el.setAttribute("href",proxyUrl(new URL(v,base))); } catch {} }
    }})
    .on("img[src],script[src],iframe[src],frame[src],source[src],video[src],audio[src],track[src],input[src],embed[src]", {element(el) {
      const v=el.getAttribute("src"); if(v) { try { el.setAttribute("src",proxyUrl(new URL(v,base))); } catch {} }
    }})
    .on("img[srcset],source[srcset]", {element(el) {
      const v=el.getAttribute("srcset"); if(v) el.setAttribute("srcset",rewriteSrcset(v,base));
    }})
    .on("form[action]", {element(el) {
      const v=el.getAttribute("action"); if(v) { try { el.setAttribute("action",proxyUrl(new URL(v,base))); } catch {} }
    }})
    .on("[poster]", {element(el) {
      const v=el.getAttribute("poster"); if(v) { try { el.setAttribute("poster",proxyUrl(new URL(v,base))); } catch {} }
    }})
    .on("[style]", {element(el) {
      const v=el.getAttribute("style"); if(v) el.setAttribute("style",rewriteCss(v,base));
    }})
    .on("base", {element(el) { el.remove(); }});
  return rewriter.transform(response);
}
function cleanHeaders(upstream, type) {
  const h = new Headers(upstream.headers);
  for (const k of ["set-cookie","set-cookie2","content-security-policy","content-security-policy-report-only",
    "x-frame-options","content-length","content-encoding","transfer-encoding","connection","keep-alive",
    "proxy-authenticate","proxy-authorization","te","trailer","upgrade"]) h.delete(k);
  h.set("Cache-Control","no-store");
  h.set("X-Content-Type-Options","nosniff");
  h.set("Content-Type",type);
  return h;
}
async function handle({request, env}) {
  if (!hasSession(request, env)) return text("ログインが必要です。",401);
  const incoming = new URL(request.url);
  const raw = incoming.searchParams.get("url");
  if (!raw) return text("url parameter is required");
  let target;
  try { target=validateUrl(raw); } catch(e) { return text(e.message,403); }

  let upstream;
  try {
    for(let hop=0;hop<=MAX_REDIRECTS;hop++){
      const headers=new Headers();
      const accept=request.headers.get("Accept");
      if(accept) headers.set("Accept",accept);
      headers.set("User-Agent","Mozilla/5.0 (compatible; PersonalWebProxy/2.0)");
      const init={method:request.method==="HEAD"?"HEAD":"GET",headers,redirect:"manual"};
      upstream=await fetch(target.href,init);
      if(![301,302,303,307,308].includes(upstream.status)) break;
      const loc=upstream.headers.get("Location");
      if(!loc || hop===MAX_REDIRECTS) return text("リダイレクト上限です。",502);
      target=validateUrl(new URL(loc,target).href);
    }
  } catch(e) { return text("接続に失敗しました: "+e.message,502); }

  if([301,302,303,307,308].includes(upstream.status)) {
    const loc=upstream.headers.get("Location");
    const h=new Headers({"Cache-Control":"no-store","Location":proxyUrl(new URL(loc,target))});
    return new Response(null,{status:302,headers:h});
  }

  const type=(upstream.headers.get("content-type")||"application/octet-stream").toLowerCase();
  const headers=cleanHeaders(upstream,type);
  if(type.includes("text/html")) {
    return rewriteHtml(new Response(upstream.body,{status:upstream.status,headers}),target.href);
  }
  if(type.includes("text/css")) {
    const body=await upstream.text();
    if(body.length>MAX_BODY) return text("CSSが大きすぎます。",413);
    return new Response(rewriteCss(body,target.href),{status:upstream.status,headers});
  }
  // Images, fonts, scripts, media and other resources are streamed as-is.
  // Avoid buffering binary responses: preserve low memory use on Workers.
  return new Response(upstream.body,{status:upstream.status,headers});
}
export async function onRequestGet(ctx){return handle(ctx);}
export async function onRequestHead(ctx){return handle(ctx);}
