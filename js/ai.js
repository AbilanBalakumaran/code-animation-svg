import { CLOUDFLARE_API_URL } from './config.js';

const STORAGE_KEY = 'nexus_ai_settings';

export function loadSettings() {
  try {
    const saved = JSON.parse(localStorage.getItem(STORAGE_KEY) || '{}');
    return { apiBaseUrl: String(saved.apiBaseUrl || CLOUDFLARE_API_URL || '').trim().replace(/\/$/, '') };
  } catch (_) {
    return { apiBaseUrl: CLOUDFLARE_API_URL || '' };
  }
}

export function saveSettings(settings = {}) {
  const normalized = { apiBaseUrl: String(settings.apiBaseUrl || '').trim().replace(/\/$/, '') };
  localStorage.setItem(STORAGE_KEY, JSON.stringify(normalized));
  return normalized;
}

export async function generateAnimation(opts) {
  const settings = loadSettings();
  const baseUrl = settings.apiBaseUrl;
  const { prompt, svgSnippet, signal, onStatus } = opts;
  if (!baseUrl || !/^https:\/\//i.test(baseUrl)) {
    const error = new Error('Configure d’abord l’URL de ton Worker Cloudflare dans les paramètres IA.');
    error.code = 'CLOUDFLARE_NOT_CONFIGURED';
    throw error;
  }
  if (!prompt?.trim()) throw new Error('Le prompt est vide.');
  onStatus?.('Connexion au backend Cloudflare…');
  const response = await fetch(`${baseUrl}/api/generate`, {
    method: 'POST',
    headers: { 'Content-Type': 'application/json' },
    signal,
    body: JSON.stringify({ prompt: prompt.trim(), svg: svgSnippet || '' }),
  });
  const data = await response.json().catch(() => ({}));
  if (!response.ok) throw new Error(data.error || `Cloudflare API HTTP ${response.status}`);
  if (!data.svg || !data.code) throw new Error('Le backend n’a pas renvoyé un SVG et son animation.');
  onStatus?.(`Animation créée avec ${data.provider || 'le fournisseur IA'}…`);
  return { svg: data.svg, code: data.code, title: data.title || 'Animation SVG', provider: data.provider || '' };
}
