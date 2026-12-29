const ALLOWED_ORIGINS = new Set([
  "https://abilanbalakumaran.github.io",
  "http://localhost:8000",
  "http://127.0.0.1:8000"
]);
const MAX_PROMPT = 12000;
const MAX_SVG = 2_000_000;
const RATE_WINDOW_MS = 60_000;
const RATE_LIMIT = 12;
const requestsByIp = new Map();

function corsHeaders(origin) {
  const allowed = ALLOWED_ORIGINS.has(origin) ? origin : "https://abilanbalakumaran.github.io";
  return {
    "Access-Control-Allow-Origin": allowed,
    "Access-Control-Allow-Methods": "GET, POST, OPTIONS",
    "Access-Control-Allow-Headers": "Content-Type",
    "Access-Control-Max-Age": "86400",
    "Vary": "Origin"
  };
}
function json(data, status, origin) {
  return new Response(JSON.stringify(data), {
    status,
    headers: { "Content-Type": "application/json; charset=utf-8", "Cache-Control": "no-store", ...corsHeaders(origin) }
  });
}
function checkRate(request) {
  const ip = request.headers.get("CF-Connecting-IP") || "unknown";
  const now = Date.now();
  const entry = requestsByIp.get(ip);
  if (!entry || now - entry.start > RATE_WINDOW_MS) {
    requestsByIp.set(ip, { start: now, count: 1 });
    return true;
  }
  entry.count += 1;
  return entry.count <= RATE_LIMIT;
}
const PROVIDERS = [
  { id: "gemini", secret: "GEMINI_API_KEY", base: "https://generativelanguage.googleapis.com/v1beta/openai", model: "gemini-3.5-flash" },
  { id: "openai", secret: "OPENAI_API_KEY", base: "https://api.openai.com/v1", model: "gpt-4.1-mini" },
  { id: "groq", secret: "GROQ_API_KEY", base: "https://api.groq.com/openai/v1", model: "llama-3.3-70b-versatile" },
  { id: "mistral", secret: "MISTRAL_API_KEY", base: "https://api.mistral.ai/v1", model: "mistral-large-latest" },
  { id: "openrouter", secret: "OPENROUTER_API_KEY", base: "https://openrouter.ai/api/v1", model: "google/gemini-2.5-flash" },
  { id: "requesty", secret: "REQUESTY_API_KEY", base: "https://router.requesty.ai/v1", model: "google/gemini-2.5-flash" }
];
const SYSTEM_PROMPT = `You are Nexus, a senior SVG illustrator and motion-design engineer.
Return ONLY one valid JSON object with exactly these string properties: "svg", "animationCode", "title".
The "svg" property must contain a complete, polished, self-contained SVG document with viewBox, explicit dimensions, accessible title/description, coherent composition, and unique IDs for every animated element. Prefer clean vector shapes, layered depth, gradients only when useful, and deliberate visual hierarchy. Never reference external images, fonts, URLs, scripts, or resources.
The "animationCode" property must contain pure JavaScript GSAP statements using a timeline named exactly tl. Do not include markdown fences. Use only IDs present in the SVG. Build a seamless, intentional animation loop with varied timing, easing, stagger, and transformOrigin where appropriate. Do not create a static scene.
If an existing SVG is supplied, preserve its composition and existing IDs; animate its actual elements. Only replace or redesign it when the user's prompt explicitly requests a redesign.
Keep the SVG safe: no script tags, event-handler attributes, foreignObject, external hrefs, or embedded HTML.
No explanations outside the JSON object.`;

function extractJson(text) {
  const cleaned = String(text || "").replace(/^﻿/, "").trim()
    .replace(/^\`\`\`(?:json)?\s*/i, "").replace(/\`\`\`$/, "").trim();
  try { return JSON.parse(cleaned); } catch (_) {}
  const first = cleaned.indexOf("{"), last = cleaned.lastIndexOf("}");
  if (first >= 0 && last > first) return JSON.parse(cleaned.slice(first, last + 1));
  throw new Error("Le modèle n'a pas renvoyé un objet JSON valide.");
}
async function callProvider(provider, apiKey, env, userPrompt, svg) {
  const model = env[`${provider.id.toUpperCase()}_MODEL`] || provider.model;
  const prompt = [
    `Demande de création :\n${userPrompt}`,
    svg ? `SVG existant à préserver et animer :\n${svg.slice(0, MAX_SVG)}` : "Aucun SVG existant : crée la scène complète à partir du prompt.",
    "Réponds au format JSON demandé. Le SVG doit être directement visualisable et l'animationCode doit animer ce SVG."
  ].join("\n\n");
  const response = await fetch(`${provider.base}/chat/completions`, {
    method: "POST",
    headers: { "Authorization": `Bearer ${apiKey}`, "Content-Type": "application/json", ...(provider.id === "requesty" ? { "HTTP-Referer": "https://abilanbalakumaran.github.io", "X-Title": "Nexus SVG" } : {}) },
    body: JSON.stringify({
      model,
      messages: [{ role: "system", content: SYSTEM_PROMPT }, { role: "user", content: prompt }],
      temperature: 0.35,
      max_tokens: 12000,
      stream: false
    }),
    signal: AbortSignal.timeout(90_000)
  });
  const body = await response.json().catch(() => ({}));
  if (!response.ok) throw new Error(`${provider.id}: ${body.error?.message || response.statusText || response.status}`);
  const content = body.choices?.[0]?.message?.content;
  const result = extractJson(Array.isArray(content) ? content.map(x => x.text || "").join("") : content);
  if (typeof result.svg !== "string" || !/<svg[\s>]/i.test(result.svg)) throw new Error("Le modèle n'a pas produit de SVG valide.");
  if (typeof result.animationCode !== "string" || result.animationCode.length < 3) throw new Error("Le code d'animation est absent.");
  if (/\b(window|document|globalThis|fetch|XMLHttpRequest|WebSocket|import|eval|Function|parent|top|localStorage|sessionStorage|navigator|location)\b/.test(result.animationCode)) throw new Error("Animation code uses a forbidden browser or network API.");
  if (result.svg.length > MAX_SVG || result.animationCode.length > 100_000) throw new Error("Le résultat dépasse la taille autorisée.");
  return { svg: result.svg, code: result.animationCode, title: String(result.title || "Animation SVG").slice(0, 100), provider: provider.id, model };
}
export default {
  async fetch(request, env) {
    const origin = request.headers.get("Origin") || "";
    const url = new URL(request.url);
    if (request.method === "OPTIONS") return new Response(null, { status: 204, headers: corsHeaders(origin) });
    if (url.pathname === "/health" && request.method === "GET") {
      const configured = PROVIDERS.filter(p => !!env[p.secret]).map(p => p.id);
      return json({ ok: true, service: "Nexus API", configuredProviders: configured, elevenlabsConfigured: !!env.ELEVENLABS_API_KEY }, 200, origin);
    }
    if (url.pathname !== "/api/generate" || request.method !== "POST") return json({ error: "Route introuvable." }, 404, origin);
    if (origin && !ALLOWED_ORIGINS.has(origin)) return json({ error: "Origine non autorisée." }, 403, origin);
    if (!checkRate(request)) return json({ error: "Trop de requêtes. Réessaie dans une minute." }, 429, origin);
    const length = Number(request.headers.get("Content-Length") || 0);
    if (length > MAX_SVG + MAX_PROMPT + 20_000) return json({ error: "Requête trop volumineuse." }, 413, origin);
    let input;
    try { input = await request.json(); } catch (_) { return json({ error: "Corps JSON invalide." }, 400, origin); }
    const prompt = typeof input.prompt === "string" ? input.prompt.trim() : "";
    const svg = typeof input.svg === "string" ? input.svg : "";
    if (!prompt || prompt.length > MAX_PROMPT) return json({ error: "Le prompt est vide ou trop long." }, 400, origin);
    if (svg.length > MAX_SVG || (svg && !/<svg[\s>]/i.test(svg))) return json({ error: "Le SVG fourni est invalide ou trop volumineux." }, 400, origin);
    const preferred = typeof input.provider === "string" ? input.provider : "";
    const order = (env.PROVIDER_ORDER || "gemini,openai,groq,mistral,openrouter,requesty").split(",").map(x => x.trim());
    const candidates = [...PROVIDERS].sort((a, b) => {
      const ai = order.indexOf(a.id), bi = order.indexOf(b.id);
      return (ai < 0 ? 999 : ai) - (bi < 0 ? 999 : bi);
    });
    if (preferred) candidates.sort((a, b) => (a.id === preferred ? -1 : b.id === preferred ? 1 : 0));
    const available = candidates.filter(p => env[p.secret]);
    if (!available.length) return json({ error: "Aucune clé IA n'est configurée dans les secrets Cloudflare." }, 503, origin);
    const errors = [];
    for (const provider of available) {
      try {
        const result = await callProvider(provider, env[provider.secret], env, prompt, svg);
        return json(result, 200, origin);
      } catch (error) {
        errors.push(String(error.message || error).slice(0, 240));
      }
    }
    return json({ error: "Tous les fournisseurs IA ont échoué.", details: errors }, 502, origin);
  }
};
