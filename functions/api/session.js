function unauthorized() {
  return new Response("Unauthorized", {status:401, headers:{"Cache-Control":"no-store"}});
}
export async function onRequestGet({request}) {
  const cookie = request.headers.get("Cookie") || "";
  const expected = env.PROXY_TOKEN || "";
  const ok = cookie.split(";").some(x => x.trim() === "proxy_auth=" + encodeURIComponent(expected));
  return new Response(ok ? "OK" : "Unauthorized", {
    status: ok ? 200 : 401,
    headers: {"Cache-Control":"no-store"}
  });
}
export async function onRequestPost({request, env}) {
  if (!env.PROXY_TOKEN) return new Response("Server is not configured", {status:503});
  let data;
  try { data = await request.json(); } catch { return unauthorized(); }
  const supplied = typeof data.token === "string" ? data.token : "";
  const expected = env.PROXY_TOKEN;
  if (supplied.length !== expected.length) return unauthorized();
  let diff = 0;
  for (let i=0;i<expected.length;i++) diff |= supplied.charCodeAt(i) ^ expected.charCodeAt(i);
  if (diff) return unauthorized();
  return new Response("OK", {headers:{
    "Set-Cookie":"proxy_auth="+encodeURIComponent(expected)+"; Path=/; HttpOnly; Secure; SameSite=Strict; Max-Age=86400",
    "Cache-Control":"no-store"
  }});
}
