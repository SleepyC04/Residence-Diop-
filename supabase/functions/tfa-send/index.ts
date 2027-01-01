// Sends the sign-in code by SMS (2-step sign-in, migration 20270101130000_phone_codes) through Orange Guinea.
// The signed-in person calls it with their own token; it never returns the code, only {ok: true} or {err: "…"}.
// Secrets to set in Supabase: ORANGE_BASIC (the "Authorization header" of the Orange app, "Basic …") and, once Orange
// has accepted it, ORANGE_SENDER (the name shown on the SMS, 11 characters at most). Deploy with verify_jwt on.
const env = (k: string) => Deno.env.get(k) || "";
const URL_ = env("SUPABASE_URL");
const secret = () => {
  try {
    const k = JSON.parse(env("SUPABASE_SECRET_KEYS")).default;
    if (k) return k;
  } catch (_) { /* older projects */ }
  return env("SUPABASE_SERVICE_ROLE_KEY");
};
// a new secret key goes in apikey only; the old one is a token and goes in both
const head = () => {
  const k = secret();
  const h: Record<string, string> = { apikey: k, "Content-Type": "application/json" };
  if (!k.startsWith("sb_")) h.Authorization = "Bearer " + k;
  return h;
};
const CORS = {
  "Access-Control-Allow-Origin": "*",
  "Access-Control-Allow-Headers": "authorization, apikey, content-type, x-client-info",
};
const out = (o: unknown, status = 200) =>
  new Response(JSON.stringify(o), { status, headers: { ...CORS, "Content-Type": "application/json" } });

async function rpc(fn: string, args: unknown) {
  const r = await fetch(`${URL_}/rest/v1/rpc/${fn}`, { method: "POST", headers: head(), body: JSON.stringify(args) });
  if (!r.ok) throw new Error(fn + " " + r.status);
  return r.status === 204 ? null : await r.json();
}

async function sms(phone: string, text: string) {
  const t = await fetch("https://api.orange.com/oauth/v3/token", {
    method: "POST",
    headers: {
      Authorization: env("ORANGE_BASIC"),
      "Content-Type": "application/x-www-form-urlencoded",
      Accept: "application/json",
    },
    body: "grant_type=client_credentials",
    signal: AbortSignal.timeout(10000),
  });
  if (!t.ok) throw new Error("orange token " + t.status);
  const { access_token } = await t.json();
  const from = "tel:+2240000"; // Orange's sender address for Guinea
  const body: Record<string, unknown> = {
    address: "tel:+" + phone,
    senderAddress: from,
    outboundSMSTextMessage: { message: text },
  };
  if (env("ORANGE_SENDER")) body.senderName = env("ORANGE_SENDER");
  const r = await fetch(
    `https://api.orange.com/smsmessaging/v1/outbound/${encodeURIComponent(from)}/requests`,
    {
      method: "POST",
      headers: { Authorization: "Bearer " + access_token, "Content-Type": "application/json" },
      body: JSON.stringify({ outboundSMSMessageRequest: body }),
      signal: AbortSignal.timeout(15000),
    },
  );
  // the answer's text says why (no bundle left, sender refused); it never holds the code
  if (!r.ok) throw new Error("orange sms " + r.status + " " + (await r.text()).slice(0, 300));
}

Deno.serve(async (req: Request) => {
  if (req.method === "OPTIONS") return new Response("ok", { headers: CORS });
  if (req.method !== "POST") return out({ err: "no" }, 405);
  const auth = req.headers.get("Authorization") || "";
  let id: string | null = null;
  try {
    // the sign-in service says whose token it is (and refuses one that was signed out)
    const u = await fetch(`${URL_}/auth/v1/user`, { headers: { apikey: secret(), Authorization: auth } });
    if (!u.ok) return out({ err: "no" }, 401);
    const uid = (await u.json()).id;
    const p = auth.replace(/^Bearer /i, "").split(".")[1].replace(/-/g, "+").replace(/_/g, "/");
    const sid = JSON.parse(atob(p)).session_id;
    const { lang } = await req.json().catch(() => ({ lang: "fr" }));
    const c = await rpc("tfa_new", { uid, sid });
    if (c.err) return out({ err: c.err });
    id = c.id;
    await sms(
      c.phone,
      lang === "en"
        ? `Colony: your sign-in code is ${c.code}. Valid 10 minutes. Never give it to anyone.`
        : `Colony : votre code de connexion est ${c.code}. Valable 10 minutes. Ne le donnez à personne.`,
    );
    return out({ ok: true });
  } catch (e) {
    console.error("tfa-send", (e as Error).message);
    if (id) await rpc("tfa_undo", { cid: id }).catch(() => {});
    return out({ err: "send" });
  }
});
