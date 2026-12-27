import { DEFAULT_GEMINI_MODEL } from './config.js';

const SYSTEM_PROMPT = `You are an expert GSAP (GreenSock Animation Platform) animation engineer specialized in SVG motion design.

STRICT RULES:
1. Output ONLY valid JavaScript GSAP code. No markdown fences, no explanations, no comments outside the code.
2. Use a timeline instance named exactly tl. Example: tl.to("#id", { opacity: 1 }, 0);
3. Never rewrite or return SVG markup. Only produce animation code targeting existing SVG IDs.
4. Animate only the supplied selector when one is provided.
5. Use explicit transformOrigin for rotations and scales.
6. Use realistic durations (0.3–2.5 seconds) and readable timeline positions.
7. Do not invent IDs that are not in the supplied SVG context.
8. Return pure JavaScript statements using only tl and gsap. The animation runs in a sandboxed preview frame.`;

const STORAGE_KEY = 'nexus_ai_settings';
const LEGACY_STORAGE_KEY = 'sms_ai_settings';

function migrateSettings(parsed) {
  const settings = {
    provider: parsed?.provider === 'local' ? 'local' : 'gemini',
    geminiKey: parsed?.geminiKey || '',
    geminiModel: parsed?.geminiModel || DEFAULT_GEMINI_MODEL,
    localUrl: parsed?.localUrl || 'http://localhost:11434/v1/chat/completions',
    localModel: parsed?.localModel || 'gemma2:9b',
  };
  if (settings.geminiModel === 'gemini-2.0-flash') settings.geminiModel = DEFAULT_GEMINI_MODEL;
  return settings;
}

export function loadSettings() {
  try {
    const current = localStorage.getItem(STORAGE_KEY);
    if (current) {
      const settings = migrateSettings(JSON.parse(current));
      localStorage.setItem(STORAGE_KEY, JSON.stringify(settings));
      return settings;
    }
    const legacy = localStorage.getItem(LEGACY_STORAGE_KEY);
    if (legacy) {
      const settings = migrateSettings(JSON.parse(legacy));
      localStorage.setItem(STORAGE_KEY, JSON.stringify(settings));
      localStorage.removeItem(LEGACY_STORAGE_KEY);
      return settings;
    }
  } catch (_) { /* Le navigateur peut désactiver le stockage local. */ }
  return migrateSettings({});
}

export function saveSettings(settings) {
  const normalized = migrateSettings(settings || {});
  localStorage.setItem(STORAGE_KEY, JSON.stringify(normalized));
  return normalized;
}

function extractCode(text) {
  if (!text) return '';
  const fence = text.match(/```(?:javascript|js)?\s*([\s\S]*?)```/i);
  if (fence) return fence[1].trim();
  return text.replace(/^```[\w]*\n?/gm, '').replace(/```$/gm, '').trim();
}

function buildUserMessage({ prompt, targetSelector, layerList, svgSnippet }) {
  const parts = [`User request: ${prompt}`];
  parts.push(targetSelector ? `\nTarget selector (animate ONLY this): ${targetSelector}` : '\nTarget: entire scene');
  if (layerList?.length) parts.push(`\nAvailable layer IDs in the SVG:\n- ${layerList.join('\n- ')}`);
  if (svgSnippet) parts.push(`\nRelevant SVG context (structure only; do not rewrite):\n${svgSnippet.slice(0, 4000)}`);
  parts.push('\nRespond with ONLY GSAP JavaScript code using timeline `tl`.');
  return parts.join('\n');
}

async function responseError(res, provider) {
  const text = await res.text().catch(() => '');
  let message = `${provider} HTTP ${res.status}`;
  try { message = JSON.parse(text).error?.message || message; } catch (_) { if (text) message += `: ${text.slice(0, 200)}`; }
  throw new Error(message);
}

async function callGemini({ apiKey, model, system, userText, signal }) {
  const url = `https://generativelanguage.googleapis.com/v1beta/models/${encodeURIComponent(model)}:generateContent?key=${encodeURIComponent(apiKey)}`;
  const body = {
    system_instruction: { parts: [{ text: system }] },
    contents: [{ role: 'user', parts: [{ text: userText }] }],
    generationConfig: { temperature: 0.35, maxOutputTokens: 4096 },
  };
  const res = await fetch(url, { method: 'POST', headers: { 'Content-Type': 'application/json' }, body: JSON.stringify(body), signal });
  if (!res.ok) await responseError(res, 'Gemini');
  const data = await res.json();
  const text = data?.candidates?.[0]?.content?.parts?.map((part) => part.text || '').join('') || '';
  if (!text) throw new Error('Réponse Gemini vide ou bloquée par les filtres de sécurité.');
  return text;
}

async function callLocal({ baseUrl, model, system, userText, signal }) {
  const res = await fetch(baseUrl, {
    method: 'POST', headers: { 'Content-Type': 'application/json' }, signal,
    body: JSON.stringify({ model, messages: [{ role: 'system', content: system }, { role: 'user', content: userText }], temperature: 0.35, max_tokens: 4096, stream: false }),
  });
  if (!res.ok) await responseError(res, 'API locale');
  const data = await res.json();
  const text = data?.choices?.[0]?.message?.content || '';
  if (!text) throw new Error('Réponse locale vide.');
  return text;
}

export async function generateAnimation(opts) {
  const settings = loadSettings();
  const { prompt, targetSelector, layerList, svgSnippet, signal, onStatus } = opts;
  if (!prompt?.trim()) throw new Error('Le prompt est vide.');
  const userText = buildUserMessage({ prompt: prompt.trim(), targetSelector, layerList, svgSnippet });
  onStatus?.('Envoi de la requête à l’IA…');
  let raw;
  if (settings.provider === 'local') {
    if (!settings.localUrl) throw new Error('URL locale non configurée.');
    raw = await callLocal({ baseUrl: settings.localUrl, model: settings.localModel, system: SYSTEM_PROMPT, userText, signal });
  } else {
    if (!settings.geminiKey) {
      const error = new Error('Clé API Gemini manquante.');
      error.code = 'MISSING_API_KEY';
      throw error;
    }
    raw = await callGemini({ apiKey: settings.geminiKey, model: settings.geminiModel || DEFAULT_GEMINI_MODEL, system: SYSTEM_PROMPT, userText, signal });
  }
  onStatus?.('Extraction du code…');
  const code = extractCode(raw);
  if (!code || code.length < 5) throw new Error('L’IA n’a renvoyé aucun code exploitable.');
  return code;
}
