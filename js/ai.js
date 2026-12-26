/**
 * SVG Motion Studio — Hybrid AI connector
 * Supports Google Gemini (AI Studio) and local OpenAI-compatible endpoints (Ollama / LM Studio)
 */

const SYSTEM_PROMPT = `You are an expert GSAP (GreenSock Animation Platform) animation engineer specialized in SVG motion design.

STRICT RULES — follow every single one:
1. Output ONLY valid JavaScript GSAP code. No markdown fences, no explanations, no comments outside the code, no surrounding text.
2. Always use a timeline instance named exactly \`tl\`. Example: tl.to("#id", { ... }, 0);
3. NEVER rewrite or return the full SVG markup. Only produce the GSAP animation code that targets existing element IDs.
4. When a specific layer/selector is provided, animate ONLY that selector (and its children if needed). Do not touch unrelated elements.
5. ALWAYS set an explicit transformOrigin for any rotation or scale (e.g. "center center", "center bottom", "50% 50%").
6. Prefer clear, professional easing: power1.out, power2.out, power3.inOut, elastic.out(1, 0.4), back.out(1.4), bounce.out, etc.
7. Use relative positions on the timeline (second argument of .to/.from/.fromTo) so the animation is sequential and readable.
8. Keep durations realistic (0.3 – 2.5 s typically). Avoid extremely long or zero durations.
9. If the user asks for a loop-friendly animation, structure the timeline so it can safely use repeat: -1.
10. Do not invent IDs that are not present in the provided layer list or SVG context.
11. Prefer transform properties (x, y, rotation, scale, scaleX, scaleY, opacity) over CSS left/top.
12. Return pure executable statements that will be evaluated inside a scope where \`tl\` and \`gsap\` already exist.

If a visual PNG capture is provided, use it as visual context to improve spatial understanding of the illustration, but still output only GSAP code.`;

const STORAGE_KEY = 'sms_ai_settings';

export function loadSettings() {
  try {
    const raw = localStorage.getItem(STORAGE_KEY);
    if (raw) {
      const parsed = JSON.parse(raw);
      return {
        provider: parsed.provider === 'local' ? 'local' : 'gemini',
        geminiKey: parsed.geminiKey || '',
        geminiModel: parsed.geminiModel || 'gemini-2.0-flash',
        localUrl: parsed.localUrl || 'http://localhost:11434/v1/chat/completions',
        localModel: parsed.localModel || 'gemma2:9b',
      };
    }
  } catch (_) { /* ignore */ }
  return {
    provider: 'gemini',
    geminiKey: '',
    geminiModel: 'gemini-2.0-flash',
    localUrl: 'http://localhost:11434/v1/chat/completions',
    localModel: 'gemma2:9b',
  };
}

export function saveSettings(settings) {
  localStorage.setItem(STORAGE_KEY, JSON.stringify(settings));
}

function extractCode(text) {
  if (!text) return '';
  const fence = text.match(/```(?:javascript|js)?\s*([\s\S]*?)```/i);
  if (fence) return fence[1].trim();
  return text.replace(/^```[\w]*\n?/gm, '').replace(/```$/gm, '').trim();
}

function buildUserMessage({ prompt, targetSelector, layerList, svgSnippet, hasImage }) {
  const parts = [];
  parts.push(`User request: ${prompt}`);
  if (targetSelector) {
    parts.push(`\nTarget selector (animate ONLY this): ${targetSelector}`);
  } else {
    parts.push(`\nTarget: entire scene`);
  }
  if (layerList && layerList.length) {
    parts.push(`\nAvailable layer IDs in the SVG:\n- ${layerList.join('\n- ')}`);
  }
  if (svgSnippet) {
    const truncated = svgSnippet.length > 4000
      ? svgSnippet.slice(0, 4000) + '\n<!-- truncated -->'
      : svgSnippet;
    parts.push(`\nRelevant SVG context (for structure only, do NOT rewrite it):\n${truncated}`);
  }
  if (hasImage) {
    parts.push(`\nA PNG capture of the current visual state is attached. Use it for spatial understanding.`);
  }
  parts.push(`\nRespond with ONLY the GSAP JavaScript code using timeline \`tl\`.`);
  return parts.join('\n');
}

async function callGemini({ apiKey, model, system, userText, imageDataUrl }) {
  const url = `https://generativelanguage.googleapis.com/v1beta/models/${encodeURIComponent(model)}:generateContent?key=${encodeURIComponent(apiKey)}`;
  const parts = [];
  if (imageDataUrl) {
    const match = imageDataUrl.match(/^data:(image\/\w+);base64,(.+)$/);
    if (match) {
      parts.push({ inline_data: { mime_type: match[1], data: match[2] } });
    }
  }
  parts.push({ text: userText });
  const body = {
    system_instruction: { parts: [{ text: system }] },
    contents: [{ role: 'user', parts }],
    generationConfig: { temperature: 0.35, maxOutputTokens: 4096 },
  };
  const res = await fetch(url, {
    method: 'POST',
    headers: { 'Content-Type': 'application/json' },
    body: JSON.stringify(body),
  });
  if (!res.ok) {
    const errText = await res.text().catch(() => '');
    let msg = `Gemini HTTP ${res.status}`;
    try {
      const j = JSON.parse(errText);
      msg = j.error?.message || msg;
    } catch (_) {
      if (errText) msg += `: ${errText.slice(0, 200)}`;
    }
    throw new Error(msg);
  }
  const data = await res.json();
  const text = data?.candidates?.[0]?.content?.parts?.map(p => p.text || '').join('') || '';
  if (!text) throw new Error('Réponse Gemini vide ou bloquée (safety filters).');
  return text;
}

async function callLocal({ baseUrl, model, system, userText, imageDataUrl }) {
  const messages = [{ role: 'system', content: system }];
  if (imageDataUrl) {
    messages.push({
      role: 'user',
      content: [
        { type: 'text', text: userText },
        { type: 'image_url', image_url: { url: imageDataUrl } },
      ],
    });
  } else {
    messages.push({ role: 'user', content: userText });
  }
  const body = {
    model,
    messages,
    temperature: 0.35,
    max_tokens: 4096,
    stream: false,
  };
  const res = await fetch(baseUrl, {
    method: 'POST',
    headers: { 'Content-Type': 'application/json' },
    body: JSON.stringify(body),
  });
  if (!res.ok) {
    const errText = await res.text().catch(() => '');
    throw new Error(`Local API HTTP ${res.status}: ${errText.slice(0, 300)}`);
  }
  const data = await res.json();
  const text = data?.choices?.[0]?.message?.content || '';
  if (!text) throw new Error('Réponse locale vide.');
  return text;
}

export async function generateAnimation(opts) {
  const settings = loadSettings();
  const { prompt, targetSelector, layerList, svgSnippet, imageDataUrl, onStatus } = opts;
  if (!prompt || !prompt.trim()) throw new Error('Le prompt est vide.');
  const userText = buildUserMessage({
    prompt: prompt.trim(),
    targetSelector,
    layerList,
    svgSnippet,
    hasImage: !!imageDataUrl,
  });
  onStatus?.('Envoi de la requête à l\'IA…');
  let raw;
  if (settings.provider === 'local') {
    if (!settings.localUrl) throw new Error('URL locale non configurée.');
    raw = await callLocal({
      baseUrl: settings.localUrl,
      model: settings.localModel,
      system: SYSTEM_PROMPT,
      userText,
      imageDataUrl,
    });
  } else {
    if (!settings.geminiKey) throw new Error('Clé API Gemini manquante. Ouvrez les Paramètres.');
    raw = await callGemini({
      apiKey: settings.geminiKey,
      model: settings.geminiModel || 'gemini-2.0-flash',
      system: SYSTEM_PROMPT,
      userText,
      imageDataUrl,
    });
  }
  onStatus?.('Extraction du code…');
  const code = extractCode(raw);
  if (!code || code.length < 5) throw new Error('L\'IA n\'a renvoyé aucun code exploitable.');
  return code;
}
