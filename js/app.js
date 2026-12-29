import DOMPurify from '../vendor/purify-3.5.2.es.mjs';
import { REQUEST_TIMEOUT_MS } from './config.js';
import { CLOUDFLARE_API_URL } from './config.js';
import { generateAnimation, loadSettings, saveSettings } from './ai.js';
import { buildStandaloneHTML, downloadFile } from './exporter.js';
import { deleteConversation, getConversation, listConversations, saveConversation } from './storage.js';

const $ = (selector, root = document) => root.querySelector(selector);
const $$ = (selector, root = document) => [...root.querySelectorAll(selector)];
const app = $('#app');
// Load Capacitor packages only inside the native WebView. The GitHub Pages
// website and installed PWA must remain valid without resolving npm modules.
const isNativeApp = Boolean(window.Capacitor?.isNativePlatform?.());
const [capacitorCore, statusBarPlugin, keyboardPlugin] = isNativeApp
  ? await Promise.all([
      import('@capacitor/core'),
      import('@capacitor/status-bar'),
      import('@capacitor/keyboard'),
    ])
  : [];
const StatusBar = statusBarPlugin?.StatusBar;
const Style = statusBarPlugin?.Style;
const Keyboard = keyboardPlugin?.Keyboard;
const KeyboardResize = keyboardPlugin?.KeyboardResize;
if (isNativeApp) document.documentElement.classList.add('capacitor-native');
const isStandalonePWA = !isNativeApp && (window.matchMedia('(display-mode: standalone)').matches || navigator.standalone === true);
document.documentElement.classList.toggle('pwa-standalone', isStandalonePWA);

function syncNativeSystemUI(theme = document.documentElement.dataset.theme || 'light') {
  if (!isNativeApp) return;
  StatusBar.setOverlaysWebView({ overlay: true }).catch(() => {});
  StatusBar.setStyle({ style: theme === 'dark' ? Style.Dark : Style.Light }).catch(() => {});
}

if (isNativeApp) {
  Keyboard.setResizeMode({ mode: KeyboardResize.Native }).catch(() => {});
  syncNativeSystemUI();
}
const sidebar = $('#app-sidebar');
const chatMain = $('#chat-main');
const chatFeed = $('#chat-messages');
const typing = $('#chat-typing');
const emptyState = $('#empty-state');
const fileInput = $('#file-input');
const promptInput = $('#ai-prompt');
const svgChip = $('#svg-chip');
const svgChipName = $('#svg-chip-name');
const themeButton = $('#btn-theme');
const sidebarToggle = $('#btn-sidebar-toggle');
const mobileMenuButton = $('#btn-mobile-menu');
const settingsModal = $('#modal-settings');
const settingsDialog = $('.modal-dialog', settingsModal);
const recentList = $('#recent-list');
const reducedMotion = matchMedia('(prefers-reduced-motion: reduce)');
const mobileSidebarQuery = matchMedia('(max-width: 767px)');
const GSAP_URL = new URL('../vendor/gsap-3.12.5.min.js', import.meta.url);
const PREVIEW_URL = new URL('../preview-frame.html', import.meta.url);
const SVG_LIMIT = 2_000_000;

const state = {
  svgString: '', projectName: '', layers: [], selectedLayerId: null,
  history: [], conversationId: crypto.randomUUID(), conversationTitle: '',
  isGenerating: false, controller: null, requestSequence: 0,
  lastFailedPrompt: '', allowUpdateReload: false, toastTimer: 0,
  shouldAutoScroll: true, gsapSource: null, previewFrames: new Map(),
  storageWarningShown: false, settingsReturnFocus: null,
};

const THEME_KEY = 'nexus_theme_preference';
const SIDEBAR_KEY = 'nexus_sidebar_collapsed';
const LEGACY_SETTINGS_KEY = 'sms_ai_settings';

function escapeHTML(text) {
  return String(text).replace(/[&<>"']/g, (char) => ({ '&': '&amp;', '<': '&lt;', '>': '&gt;', '"': '&quot;', "'": '&#39;' })[char]);
}

function safeId() {
  return crypto.randomUUID?.() || `${Date.now().toString(36)}-${Math.random().toString(36).slice(2)}`;
}

DOMPurify.addHook('uponSanitizeAttribute', (_node, data) => {
  const name = String(data.attrName || '').toLowerCase();
  const value = String(data.attrValue || '').trim();
  if (name.startsWith('on') || name === 'srcdoc' || name === 'formaction' || name === 'action') {
    data.keepAttr = false;
    return;
  }
  if (name === 'href' || name === 'xlink:href' || name === 'src') {
    if (!/^#[\w:.-]+$/.test(value)) data.keepAttr = false;
    return;
  }
  if (name === 'style') {
    if (/expression\s*\(|javascript\s*:|@import/i.test(value)) { data.keepAttr = false; return; }
    const urls = [...value.matchAll(/url\(\s*(['"]?)(.*?)\1\s*\)/gi)];
    if (urls.some((match) => !/^#[\w:.-]+$/.test(match[2].trim()))) data.keepAttr = false;
  }
});

function sanitizeSVG(raw) {
  if (typeof raw !== 'string' || raw.length > SVG_LIMIT) throw new Error('Le SVG est vide ou dépasse la limite de 2 Mo.');
  const cleaned = DOMPurify.sanitize(raw.trim(), {
    USE_PROFILES: { svg: true, svgFilters: true },
    FORBID_TAGS: ['script', 'foreignObject', 'iframe', 'object', 'embed', 'audio', 'video'],
    FORBID_ATTR: ['onload', 'onerror', 'onclick', 'onmouseover', 'srcdoc'],
    ALLOW_DATA_ATTR: false,
    KEEP_CONTENT: true,
  });
  const doc = new DOMParser().parseFromString(cleaned, 'image/svg+xml');
  const root = doc.documentElement;
  if (!root || root.localName.toLowerCase() !== 'svg' || doc.querySelector('parsererror')) throw new Error('Impossible de lire ce SVG.');
  root.querySelectorAll('foreignObject,script,iframe,object,embed').forEach((node) => node.remove());
  root.querySelectorAll('*').forEach((node) => {
    for (const attr of [...node.attributes]) {
      const name = attr.name.toLowerCase();
      const value = attr.value.trim();
      if (name.startsWith('on')) node.removeAttribute(attr.name);
      else if (['href', 'xlink:href', 'src'].includes(name) && !/^#[\w:.-]+$/.test(value)) node.removeAttribute(attr.name);
      else if (name === 'style') {
        const urls = [...value.matchAll(/url\(\s*(['"]?)(.*?)\1\s*\)/gi)];
        if (/expression\s*\(|javascript\s*:|@import/i.test(value) || urls.some((match) => !/^#[\w:.-]+$/.test(match[2].trim()))) node.removeAttribute(attr.name);
      }
    }
  });
  const styles = [...root.querySelectorAll('style')];
  for (const style of styles) {
    const text = style.textContent || '';
    const urls = [...text.matchAll(/url\(\s*(['"]?)(.*?)\1\s*\)/gi)];
    if (/@import|expression\s*\(|javascript\s*:/i.test(text) || urls.some((match) => !/^#[\w:.-]+$/.test(match[2].trim()))) style.remove();
  }
  if (!root.hasAttribute('xmlns')) root.setAttribute('xmlns', 'http://www.w3.org/2000/svg');
  return { svg: new XMLSerializer().serializeToString(root), root };
}

function setTheme(mode = readPref(THEME_KEY, 'system')) {
  const modes = ['system', 'light', 'dark'];
  if (!modes.includes(mode)) mode = 'system';
  const resolved = mode === 'system' ? (matchMedia('(prefers-color-scheme: dark)').matches ? 'dark' : 'light') : mode;
  document.documentElement.dataset.theme = resolved;
  app.dataset.theme = resolved;
  const meta = $('meta[name="theme-color"]');
  if (meta) meta.content = resolved === 'dark' ? '#1B1F24' : '#F8FAFC';
  syncNativeSystemUI(resolved);
  const names = { system: 'système', light: 'clair', dark: 'sombre' };
  themeButton.setAttribute('aria-label', `Thème : ${names[mode]}. Changer le thème`);
  themeButton.title = `Thème : ${names[mode]}`;
  themeButton.innerHTML = mode === 'dark'
    ? '<svg class="theme-icon" viewBox="0 0 24 24" aria-hidden="true"><path d="M20.9 13A9 9 0 0 1 11 3.1 9 9 0 1 0 20.9 13Z"></path></svg>'
    : '<svg class="theme-icon" viewBox="0 0 24 24" aria-hidden="true"><circle cx="12" cy="12" r="4"></circle><path d="M12 2v2m0 16v2M4.93 4.93l1.42 1.42M17.65 17.65l1.42 1.42M2 12h2m16 0h2M4.93 19.07l1.42-1.42M17.65 6.35l1.42-1.42"></path></svg>';
}

function toast(message) {
  const node = $('#toast');
  node.textContent = message;
  node.hidden = false;
  clearTimeout(state.toastTimer);
  state.toastTimer = setTimeout(() => { node.hidden = true; }, 2600);
}

function activeMessageElement(role) {
  const article = document.createElement('article');
  article.className = `chat-msg ${role}`;
  const bubble = document.createElement('div');
  bubble.className = 'chat-bubble';
  article.append(bubble);
  chatFeed.append(article);
  emptyState.hidden = true;
  if (state.shouldAutoScroll) requestAnimationFrame(() => scrollToLatest());
  return { article, bubble };
}

function scrollToLatest(behavior = 'smooth') {
  state.shouldAutoScroll = true;
  chatFeed.scrollTo({ top: chatFeed.scrollHeight, behavior });
  updateScrollButton();
}

function updateScrollButton() {
  const button = $('#btn-scroll-bottom');
  const distance = chatFeed.scrollHeight - chatFeed.scrollTop - chatFeed.clientHeight;
  button.hidden = !chatFeed.querySelector('.chat-msg') || distance < 180;
  state.shouldAutoScroll = distance < 110;
}

function sendFrameMessage(frame, type) {
  const info = state.previewFrames.get(frame);
  if (!info || !frame.contentWindow) return;
  frame.contentWindow.postMessage({ channel: 'nexus-preview', type, nonce: info.nonce }, '*');
}

function disposePreview(frame) {
  if (!frame) return;
  sendFrameMessage(frame, 'dispose');
  state.previewFrames.delete(frame);
  frame.remove();
}

function disposePreviews(root = chatFeed) {
  root.querySelectorAll('iframe.svg-preview-frame').forEach(disposePreview);
}

function clearRenderedMessages() {
  disposePreviews();
  chatFeed.querySelectorAll('.chat-msg').forEach((message) => message.remove());
}

function createPreview(svg, code = '', title = 'Aperçu SVG') {
  const frame = document.createElement('iframe');
  frame.className = 'svg-preview-frame';
  frame.title = title;
  frame.loading = 'lazy';
  frame.referrerPolicy = 'no-referrer';
  frame.sandbox = 'allow-scripts';
  frame.src = PREVIEW_URL.href;
  const nonce = safeId();
  const info = { nonce, code, control: null, autoplay: !!code && !reducedMotion.matches };
  state.previewFrames.set(frame, info);
  frame.addEventListener('load', async () => {
    try {
      let gsapSource = '';
      if (code) {
        if (!state.gsapSource) {
          const response = await fetch(GSAP_URL);
          if (!response.ok) throw new Error('GSAP ne peut pas être chargé.');
          state.gsapSource = await response.text();
        }
        gsapSource = state.gsapSource;
      }
      frame.contentWindow?.postMessage({ channel: 'nexus-preview', type: 'init', nonce, svg, code, gsapSource, autoplay: info.autoplay }, '*');
    } catch (error) {
      info.control?.setAttribute('aria-label', 'Aperçu indisponible');
      toast(error.message || 'Aperçu indisponible.');
    }
  }, { once: true });
  return frame;
}

window.addEventListener('message', (event) => {
  const message = event.data;
  if (event.origin !== 'null' || !message || message.channel !== 'nexus-preview') return;
  for (const [frame, info] of state.previewFrames) {
    if (event.source !== frame.contentWindow || message.nonce !== info.nonce) continue;
    if (message.type === 'ready') info.control?.setAttribute('data-ready', 'true');
    if (message.type === 'error') {
      info.control?.setAttribute('data-error', 'true');
      toast(`Aperçu : ${message.message || 'erreur d’animation'}`);
    }
    break;
  }
});

function addMessage(entry, { persist = true, render = true } = {}) {
  if (persist) state.history.push(entry);
  if (render) renderMessage(entry);
  if (persist) persistConversation();
}

function renderMessage(entry) {
  const role = entry.type === 'user' ? 'user' : 'bot';
  const { article, bubble } = activeMessageElement(role);
  if (entry.type === 'user' || entry.type === 'text' || entry.type === 'notice' || entry.type === 'error') {
    const text = document.createElement('p');
    text.className = 'message-text';
    text.textContent = entry.text || '';
    bubble.append(text);
    if (entry.type === 'error') {
      const actions = document.createElement('div');
      actions.className = 'message-actions';
      if (entry.missingKey) {
        const settings = document.createElement('button');
        settings.type = 'button'; settings.className = 'text-action'; settings.textContent = 'Ouvrir les paramètres';
        settings.addEventListener('click', openSettings);
        actions.append(settings);
      }
      if (entry.retryPrompt) {
        const retry = document.createElement('button');
        retry.type = 'button'; retry.className = 'text-action'; retry.textContent = 'Réessayer';
        retry.addEventListener('click', () => handleGenerate({ prompt: entry.retryPrompt, retry: true }));
        actions.append(retry);
      }
      bubble.append(actions);
    }
    return article;
  }
  if (entry.type === 'svg') {
    const p = document.createElement('p');
    p.className = 'message-text'; p.textContent = entry.text;
    bubble.append(p, createPreview(entry.svg, '', 'Aperçu isolé du SVG chargé'));
    return article;
  }
  if (entry.type === 'animation') {
    const p = document.createElement('p');
    p.className = 'message-text'; p.textContent = entry.text || 'Voici l’animation générée.';
    const preview = createPreview(entry.svg, entry.code, 'Aperçu isolé de l’animation SVG');
    const controls = document.createElement('div');
    controls.className = 'preview-actions';
    const play = document.createElement('button');
    play.type = 'button'; play.textContent = reducedMotion.matches ? 'Lire' : 'Pause';
    play.setAttribute('aria-label', reducedMotion.matches ? 'Lire l’animation' : 'Mettre l’animation en pause');
    const replay = document.createElement('button');
    replay.type = 'button'; replay.textContent = 'Rejouer';
    replay.setAttribute('aria-label', 'Rejouer l’animation');
    const toggle = () => {
      const paused = play.dataset.paused === 'true';
      sendFrameMessage(preview, paused ? 'play' : 'pause');
      play.dataset.paused = String(!paused);
      play.textContent = paused ? 'Pause' : 'Lire';
      play.setAttribute('aria-label', paused ? 'Mettre l’animation en pause' : 'Lire l’animation');
    };
    play.dataset.paused = String(reducedMotion.matches);
    play.addEventListener('click', toggle);
    replay.addEventListener('click', () => sendFrameMessage(preview, 'replay'));
    const copy = document.createElement('button');
    copy.type = 'button'; copy.textContent = 'Copier le code';
    copy.addEventListener('click', async () => {
      try { await navigator.clipboard.writeText(entry.code); toast('Code copié.'); }
      catch (_) { toast('Le presse-papiers n’est pas accessible dans ce navigateur.'); }
    });
    const downloadSvg = document.createElement('button');
    downloadSvg.type = 'button'; downloadSvg.textContent = 'Télécharger SVG';
    downloadSvg.addEventListener('click', async () => {
      try {
        if (!state.gsapSource) {
          const response = await fetch(GSAP_URL);
          if (!response.ok) throw new Error('Impossible de charger le moteur d’animation.');
          state.gsapSource = await response.text();
        }
        const doc = new DOMParser().parseFromString(entry.svg, 'image/svg+xml');
        const root = doc.documentElement;
        if (root.localName !== 'svg' || doc.querySelector('parsererror')) throw new Error('SVG invalide.');
        const script = doc.createElementNS('http://www.w3.org/2000/svg', 'script');
        script.setAttribute('type', 'application/ecmascript');
        script.textContent = state.gsapSource + '\nconst tl = gsap.timeline({ repeat: -1 });\n' + entry.code;
        root.append(script);
        const animatedSvg = new XMLSerializer().serializeToString(root);
        const base = (entry.projectName || 'animation').replace(/\.svg$/i, '').replace(/[^\w.-]+/g, '-').slice(0, 48) || 'animation';
        downloadFile(animatedSvg, `${base}-anime.svg`, 'image/svg+xml;charset=utf-8');
        toast('SVG animé téléchargé.');
      } catch (error) { toast(error.message || 'Échec de l’export SVG.'); }
    });
    const download = document.createElement('button');
    download.type = 'button'; download.textContent = 'Télécharger HTML';
    download.addEventListener('click', async () => {
      try {
        if (!state.gsapSource) {
          const response = await fetch(GSAP_URL);
          if (!response.ok) throw new Error('Impossible de charger GSAP.');
          state.gsapSource = await response.text();
        }
        const html = buildStandaloneHTML(entry.svg, entry.code, state.projectName || 'Animation SVG', state.gsapSource);
        const base = (state.projectName || 'animation').replace(/\.svg$/i, '').replace(/[^\w.-]+/g, '-').slice(0, 48) || 'animation';
        downloadFile(html, `${base}-animee.html`);
        toast('Fichier HTML téléchargé.');
      } catch (error) { toast(error.message || 'Échec de l’export.'); }
    });
    controls.append(play, replay, copy, downloadSvg, download);
    const details = document.createElement('details');
    details.className = 'code-details';
    const summary = document.createElement('summary'); summary.textContent = 'Voir le code';
    const pre = document.createElement('pre'); const code = document.createElement('code');
    code.textContent = entry.code; pre.append(code); details.append(summary, pre);
    bubble.append(p, preview, controls, details);
    state.previewFrames.get(preview).control = play;
    return article;
  }
  return article;
}

function updateComposer() {
  const offline = !navigator.onLine;
  const hasSVG = !!state.svgString;
  const hasPrompt = !!promptInput.value.trim();
  const send = $('#btn-generate');
  send.disabled = state.isGenerating || offline || !hasPrompt;
  $('#btn-stop').hidden = !state.isGenerating;
  send.hidden = state.isGenerating;
  $('#btn-generate').title = offline ? 'Connexion requise' : 'Envoyer le message';
}

function updateNetworkStatus() {
  const badge = $('#network-status');
  badge.hidden = navigator.onLine;
  badge.textContent = navigator.onLine ? '' : 'Hors ligne';
  updateComposer();
}

function updateSvgChip() {
  svgChip.hidden = !state.svgString;
  svgChipName.textContent = state.projectName || 'SVG chargé';
  updateComposer();
}

function parseLayers(root) {
  const seen = new Set();
  const ids = [];
  root.querySelectorAll('[id]').forEach((node) => {
    const id = node.getAttribute('id');
    if (id && !seen.has(id)) { seen.add(id); ids.push(id); }
  });
  return ids;
}

function loadSVG(raw, filename = 'SVG collé') {
  try {
    const { svg, root } = sanitizeSVG(raw);
    state.svgString = svg;
    state.projectName = filename || 'untitled.svg';
    state.layers = parseLayers(root);
    state.selectedLayerId = null;
    updateSvgChip();
    const entry = { type: 'svg', text: `SVG chargé : ${state.projectName} (${state.layers.length} calque${state.layers.length === 1 ? '' : 's'}). Dis-moi comment tu veux l’animer.`, svg, projectName: state.projectName };
    addMessage(entry);
    toast('SVG importé et assaini.');
    return true;
  } catch (error) {
    addMessage({ type: 'error', text: error.message || 'Fichier SVG invalide.' });
    return false;
  }
}

function clearActiveSVG() {
  state.svgString = '';
  state.projectName = '';
  state.layers = [];
  state.selectedLayerId = null;
  updateSvgChip();
  persistConversation();
}

async function handleGenerate(options = {}) {
  const prompt = options.prompt || promptInput.value.trim();
  if (!prompt || state.isGenerating || !navigator.onLine) return;
  if (!options.retry) {
    addMessage({ type: 'user', text: prompt });
    state.conversationTitle ||= prompt.slice(0, 48);
    promptInput.value = '';
    promptInput.style.height = 'auto';
  }
  state.isGenerating = true;
  updateComposer();
  typing.hidden = false;
  const requestId = ++state.requestSequence;
  const controller = new AbortController();
  state.controller = controller;
  let timedOut = false;
  const timer = setTimeout(() => { timedOut = true; controller.abort(); }, REQUEST_TIMEOUT_MS);
  try {
    const result = await generateAnimation({
      prompt,
      svgSnippet: state.svgString.slice(0, 6000),
      signal: controller.signal,
      onStatus: (message) => { typing.querySelector('span').textContent = message; },
    });
    if (requestId !== state.requestSequence) return;
    const clean = sanitizeSVG(result.svg);
    state.svgString = clean.svg;
    state.projectName = (result.title || 'animation').replace(/[^\p{L}\p{N}._ -]/gu, '').trim().slice(0, 64) || 'animation';
    if (!/\.svg$/i.test(state.projectName)) state.projectName += '.svg';
    state.layers = parseLayers(clean.root);
    state.selectedLayerId = null;
    updateSvgChip();
    state.lastFailedPrompt = '';
    addMessage({ type: 'animation', text: `Voici ton animation SVG générée avec ${result.provider || 'Nexus'}.`, svg: state.svgString, code: result.code, projectName: state.projectName });
  } catch (error) {
    if (requestId !== state.requestSequence) return;
    if (error.name === 'AbortError') {
      addMessage({ type: 'notice', text: timedOut ? 'La requête a dépassé une minute. Tu peux réessayer.' : 'Génération arrêtée.' });
      if (timedOut) state.lastFailedPrompt = prompt;
      if (timedOut) addMessage({ type: 'error', text: 'Le délai maximal est dépassé.', retryPrompt: prompt });
    } else {
      state.lastFailedPrompt = prompt;
      addMessage({ type: 'error', text: error.message || 'Le service IA est indisponible.', missingKey: error.code === 'MISSING_API_KEY', retryPrompt: prompt });
    }
  } finally {
    clearTimeout(timer);
    if (requestId === state.requestSequence) {
      state.controller = null;
      state.isGenerating = false;
      typing.hidden = true;
      typing.querySelector('span').textContent = 'Nexus réfléchit…';
      updateComposer();
    }
  }
}

function stopGeneration() {
  if (!state.isGenerating) return;
  state.requestSequence += 1;
  state.controller?.abort();
  state.controller = null;
  state.isGenerating = false;
  typing.hidden = true;
  updateComposer();
  addMessage({ type: 'notice', text: 'Génération arrêtée.' });
}

function focusable(root) {
  return $$('a[href],button:not([disabled]):not([hidden]),input:not([disabled]):not([hidden]),textarea:not([disabled]):not([hidden]),[tabindex]:not([tabindex="-1"])', root)
    .filter((node) => !node.closest('[hidden]') && !node.inert && node.getClientRects().length);
}

function openSettings() {
  if (app.classList.contains('mobile-sidebar-open')) setMobileSidebar(false, { focus: false });
  state.settingsReturnFocus = isMobileNavigation() ? mobileMenuButton : document.activeElement;
  const settings = loadSettings();
  $('#cloudflare-api-url').value = settings.apiBaseUrl || CLOUDFLARE_API_URL || '';
  settingsModal.hidden = false;
  app.inert = true;
  $('.modal-close', settingsDialog).focus();
}

function closeSettings() {
  if (settingsModal.hidden) return;
  settingsModal.hidden = true;
  app.inert = false;
  const target = state.settingsReturnFocus;
  if (target && document.contains(target) && !target.closest('[hidden]')) target.focus();
  else (mobileSidebarQuery.matches ? mobileMenuButton : $('#btn-settings')).focus();
}

function saveSettingsFromUI() {
  try {
    saveSettings({ apiBaseUrl: $('#cloudflare-api-url').value.trim() });
    closeSettings();
    toast('Connexion Cloudflare enregistrée.');
  } catch (_) { toast('Impossible d’enregistrer les paramètres dans ce navigateur.'); }
}

function readPref(key, fallback) {
  try { return localStorage.getItem(key) || fallback; } catch (_) { return fallback; }
}

function toggleTheme() {
  const modes = ['system', 'light', 'dark'];
  const current = readPref(THEME_KEY, 'system');
  const next = modes[(modes.indexOf(current) + 1) % modes.length];
  try { localStorage.setItem(THEME_KEY, next); } catch (_) { /* préférence non persistée */ }
  setTheme(next);
}

function setDesktopSidebarCollapsed(collapsed) {
  app.classList.toggle('sidebar-collapsed', collapsed);
  sidebarToggle.setAttribute('aria-expanded', String(!collapsed));
  const label = collapsed ? 'Déployer la barre latérale' : 'Replier la barre latérale';
  sidebarToggle.setAttribute('aria-label', label);
  sidebarToggle.title = label;
  try { localStorage.setItem(SIDEBAR_KEY, String(collapsed)); } catch (_) { /* préférence non persistée */ }
}

let sidebarPlaceholder = null;
const isMobileNavigation = () => mobileSidebarQuery.matches || isStandalonePWA;

function setMobileSidebar(open, { focus = true } = {}) {
  const backdrop = $('#sidebar-backdrop');
  if (open && isMobileNavigation()) {
    if (!sidebarPlaceholder) {
      sidebarPlaceholder = document.createComment('nexus-sidebar-home');
      sidebar.parentNode.insertBefore(sidebarPlaceholder, sidebar);
    }
    document.body.append(backdrop, sidebar);
    document.body.classList.add('mobile-sidebar-portal-open');
    document.documentElement.classList.add('mobile-sidebar-portal-open');
    const themeMeta = $('meta[name="theme-color"]');
    if (themeMeta) themeMeta.content = getComputedStyle(document.documentElement).getPropertyValue('--bg-sidebar').trim();
    // Inline important styles make the overlay independent of iOS PWA stacking contexts.
    Object.entries({
      position: 'fixed', top: 'env(safe-area-inset-top, 0px)', right: 'auto',
      bottom: '0', left: '0', width: 'min(300px, calc(100vw - 56px))',
      height: 'auto', 'min-height': '0', 'max-height': '100dvh',
      'z-index': '2147483647', transform: 'translate3d(0,0,0)',
      visibility: 'visible', display: 'flex', 'pointer-events': 'auto',
      'overflow-x': 'hidden', 'overflow-y': 'auto',
      '-webkit-overflow-scrolling': 'touch', 'overscroll-behavior': 'contain',
      'touch-action': 'pan-y'
    }).forEach(([key, value]) => sidebar.style.setProperty(key, value, 'important'));
    Object.entries({
      position: 'fixed', top: '0', right: '0', bottom: '0', left: '0',
      width: '100vw', height: '100dvh', 'z-index': '2147483646',
      display: 'block', 'pointer-events': 'auto', 'touch-action': 'manipulation',
      background: 'rgb(0 0 0 / 42%)', border: '0', 'border-radius': '0'
    }).forEach(([key, value]) => backdrop.style.setProperty(key, value, 'important'));
  } else if (!open && sidebarPlaceholder) {
    sidebarPlaceholder.parentNode.insertBefore(sidebar, sidebarPlaceholder);
    sidebarPlaceholder.remove();
    sidebarPlaceholder = null;
    app.append(backdrop);
    document.body.classList.remove('mobile-sidebar-portal-open');
    document.documentElement.classList.remove('mobile-sidebar-portal-open');
    const themeMeta = $('meta[name="theme-color"]');
    if (themeMeta) themeMeta.content = getComputedStyle(document.documentElement).getPropertyValue('--bg').trim();
    sidebar.removeAttribute('style');
    backdrop.removeAttribute('style');
  }
  app.classList.toggle('mobile-sidebar-open', open);
  backdrop.hidden = !open;
  backdrop.tabIndex = -1;
  sidebar.inert = !open;
  chatMain.inert = open;
  if (open) {
    sidebar.setAttribute('role', 'dialog');
    sidebar.setAttribute('aria-modal', 'true');
  } else {
    sidebar.removeAttribute('role');
    sidebar.removeAttribute('aria-modal');
  }
  mobileMenuButton.setAttribute('aria-expanded', String(open));
  sidebarToggle.setAttribute('aria-expanded', String(open));
  const label = open ? 'Fermer la navigation' : 'Ouvrir la navigation';
  mobileMenuButton.setAttribute('aria-label', label);
  mobileMenuButton.title = label;
  sidebarToggle.setAttribute('aria-label', open ? 'Fermer la navigation' : 'Navigation masquée');
  sidebarToggle.title = open ? 'Fermer la navigation' : 'Navigation masquée';
  if (focus) {
    if (open) $('#btn-new-chat').focus({ preventScroll: true });
    else mobileMenuButton.focus({ preventScroll: true });
  }
}

function syncSidebarMode() {
  if (isMobileNavigation()) {
    const open = app.classList.contains('mobile-sidebar-open');
    sidebar.inert = !open;
    chatMain.inert = open;
    sidebarToggle.setAttribute('aria-expanded', String(open));
    sidebarToggle.setAttribute('aria-label', open ? 'Fermer la navigation' : 'Navigation masquée');
    if (open) { sidebar.setAttribute('role', 'dialog'); sidebar.setAttribute('aria-modal', 'true'); }
    else { sidebar.removeAttribute('role'); sidebar.removeAttribute('aria-modal'); }
  } else {
    if (sidebarPlaceholder) setMobileSidebar(false, { focus: false });
    app.classList.remove('mobile-sidebar-open');
    $('#sidebar-backdrop').hidden = true;
    sidebar.inert = false;
    chatMain.inert = false;
    mobileMenuButton.setAttribute('aria-expanded', 'false');
    const collapsed = app.classList.contains('sidebar-collapsed');
    sidebarToggle.setAttribute('aria-expanded', String(!collapsed));
    const label = collapsed ? 'Déployer la barre latérale' : 'Replier la barre latérale';
    sidebarToggle.setAttribute('aria-label', label);
    sidebarToggle.title = label;
    sidebar.removeAttribute('role');
    sidebar.removeAttribute('aria-modal');
  }
}

function disposeAllMessages() {
  disposePreviews();
  chatFeed.querySelectorAll('.chat-msg').forEach((node) => node.remove());
}

function startNewConversation({ confirm = true } = {}) {
  if (confirm && state.history.length && !window.confirm('Commencer une nouvelle discussion ? La discussion actuelle restera dans Récents.')) return;
  stopGeneration();
  state.requestSequence += 1;
  disposeAllMessages();
  state.history = [];
  state.conversationId = safeId();
  state.conversationTitle = '';
  state.lastFailedPrompt = '';
  clearActiveSVG();
  promptInput.value = '';
  promptInput.style.height = 'auto';
  promptInput.placeholder = 'Comment puis-je t’aider ?';
  emptyState.hidden = false;
  if (app.classList.contains('mobile-sidebar-open')) setMobileSidebar(false);
  updateComposer();
  promptInput.focus();
}

async function persistConversation() {
  if (!state.history.length) return;
  const firstPrompt = state.history.find((item) => item.type === 'user')?.text;
  const title = state.conversationTitle || firstPrompt?.slice(0, 48) || state.projectName || 'Nouvelle discussion';
  try {
    await saveConversation({
      id: state.conversationId, title, updatedAt: Date.now(),
      messages: state.history, svg: state.svgString, projectName: state.projectName,
    });
    state.conversationTitle = title;
    await refreshRecentList();
  } catch (_) {
    if (!state.storageWarningShown) { toast('Les discussions ne peuvent pas être enregistrées dans ce navigateur.'); state.storageWarningShown = true; }
  }
}

async function refreshRecentList() {
  let items;
  try { items = await listConversations(); }
  catch (_) { recentList.replaceChildren(); $('#recent-empty').hidden = false; return; }
  recentList.replaceChildren();
  $('#recent-empty').hidden = items.length > 0;
  for (const item of items.slice(0, 12)) {
    const li = document.createElement('li');
    const open = document.createElement('button');
    open.type = 'button'; open.className = 'recent-open'; open.textContent = item.title || 'Discussion';
    open.title = item.title || 'Discussion';
    if (item.id === state.conversationId) open.setAttribute('aria-current', 'page');
    open.addEventListener('click', () => openConversation(item.id));
    const rename = document.createElement('button');
    rename.type = 'button'; rename.className = 'recent-action'; rename.textContent = 'Renommer'; rename.setAttribute('aria-label', `Renommer ${item.title || 'la discussion'}`);
    rename.addEventListener('click', async () => {
      const value = window.prompt('Nouveau nom de la discussion', item.title || 'Discussion');
      if (value?.trim()) { item.title = value.trim().slice(0, 80); await saveConversation(item); await refreshRecentList(); }
    });
    const remove = document.createElement('button');
    remove.type = 'button'; remove.className = 'recent-action'; remove.textContent = 'Supprimer'; remove.setAttribute('aria-label', `Supprimer ${item.title || 'la discussion'}`);
    remove.addEventListener('click', async () => {
      if (!window.confirm(`Supprimer « ${item.title || 'Discussion'} » ?`)) return;
      await deleteConversation(item.id); await refreshRecentList();
      if (item.id === state.conversationId) startNewConversation({ confirm: false });
    });
    li.append(open, rename, remove); recentList.append(li);
  }
}

async function openConversation(id) {
  try {
    const item = await getConversation(id);
    if (!item) return;
    stopGeneration();
    disposeAllMessages();
    state.conversationId = item.id;
    state.conversationTitle = item.title || '';
    state.history = Array.isArray(item.messages) ? item.messages : [];
    state.projectName = item.projectName || '';
    state.svgString = '';
    if (item.svg) {
      try { state.svgString = sanitizeSVG(item.svg).svg; state.layers = parseLayers(sanitizeSVG(item.svg).root); }
      catch (_) { state.layers = []; }
    }
    svgChip.hidden = !state.svgString;
    svgChipName.textContent = state.projectName || 'SVG chargé';
    for (const message of state.history) {
      if ((message.type === 'svg' || message.type === 'animation') && message.svg) {
        try { message.svg = sanitizeSVG(message.svg).svg; } catch (_) { message.svg = ''; }
      }
      renderMessage(message);
    }
    emptyState.hidden = state.history.length > 0;
    if (app.classList.contains('mobile-sidebar-open')) setMobileSidebar(false);
    updateComposer();
    await refreshRecentList();
    scrollToLatest('auto');
  } catch (_) { toast('Impossible d’ouvrir cette discussion.'); }
}

function updateGreeting() {
  const hour = new Date().getHours();
  const greeting = hour < 12 ? 'Bonjour' : hour < 18 ? 'Bon après-midi' : 'Bonsoir';
  $('#welcome-greeting').textContent = `${greeting}, Abilan`;
}

function resizeToVisualViewport() {
  // iOS PWA : ne pas dimensionner l'application avec le visualViewport réduit.
  if (isStandalonePWA) {
    app.style.removeProperty('--visual-viewport-height');
    app.style.removeProperty('--visual-viewport-top');
    return;
  }
  const viewport = window.visualViewport;
  if (!viewport) return;
  app.style.setProperty('--visual-viewport-height', `${viewport.height}px`);
  app.style.setProperty('--visual-viewport-top', `${viewport.offsetTop}px`);
}

function registerServiceWorker() {
  if (isNativeApp || !('serviceWorker' in navigator)) return;
  navigator.serviceWorker.register('./sw.js').then((registration) => {
    const updateButton = $('#update-available');
    const showUpdate = () => { if (registration.waiting) updateButton.hidden = false; };
    showUpdate();
    registration.addEventListener('updatefound', () => {
      const installing = registration.installing;
      installing?.addEventListener('statechange', () => { if (installing.state === 'installed' && navigator.serviceWorker.controller) showUpdate(); });
    });
    registration.update().catch(() => {});
    updateButton.addEventListener('click', () => {
      if (!registration.waiting) return;
      state.allowUpdateReload = true;
      registration.waiting.postMessage({ type: 'SKIP_WAITING' });
    });
    navigator.serviceWorker.addEventListener('controllerchange', () => {
      if (!state.allowUpdateReload) return;
      state.allowUpdateReload = false;
      window.location.reload();
    });
  }).catch(() => { /* l’application fonctionne également sans service worker */ });
}

function readInputFile(file) {
  if (!file) return;
  const looksLikeSVG = file.type === 'image/svg+xml' || /\.svg$/i.test(file.name);
  if (!looksLikeSVG) { toast('Choisis un fichier SVG.'); return; }
  if (file.size > SVG_LIMIT) { toast('Le fichier dépasse la limite de 2 Mo.'); return; }
  const reader = new FileReader();
  reader.onload = () => loadSVG(String(reader.result || ''), file.name);
  reader.onerror = () => toast('Impossible de lire ce fichier.');
  reader.readAsText(file);
  fileInput.value = '';
  if (app.classList.contains('mobile-sidebar-open')) setMobileSidebar(false);
}

function importPastedSVG(event) {
  const files = [...(event.clipboardData?.files || [])];
  const svgFile = files.find((file) => file.type === 'image/svg+xml' || /\.svg$/i.test(file.name));
  if (svgFile) { event.preventDefault(); readInputFile(svgFile); return true; }
  const text = event.clipboardData?.getData('text/plain') || event.clipboardData?.getData('text/html') || '';
  if (/<svg[\s>]/i.test(text)) { event.preventDefault(); loadSVG(text, 'collage.svg'); return true; }
  return false;
}

function initEvents() {
  $('#btn-import').addEventListener('click', () => fileInput.click());
  fileInput.addEventListener('change', () => {
    const files = [...(fileInput.files || [])];
    const svg = files.find((file) => file.type === 'image/svg+xml' || /\\.svg$/i.test(file.name));
    const other = files.filter((file) => file !== svg);
    if (svg) readInputFile(svg);
    if (other.length) toast(`${other.length} fichier(s) sélectionné(s). Leur analyse par l’IA sera activée avec le moteur multimodal.`);
    fileInput.value = '';
  });
  $('#svg-chip-clear').addEventListener('click', clearActiveSVG);
  $('#btn-generate').addEventListener('click', () => handleGenerate());
  $('#btn-stop').addEventListener('click', stopGeneration);
  promptInput.addEventListener('keydown', (event) => {
    if (event.key === 'Enter' && !event.shiftKey) { event.preventDefault(); if (!$('#btn-generate').disabled) handleGenerate(); }
  });
  promptInput.addEventListener('input', () => {
    promptInput.style.height = 'auto';
    promptInput.style.height = `${Math.min(promptInput.scrollHeight, 200)}px`;
    updateComposer();
  });
  promptInput.addEventListener('paste', importPastedSVG);
  document.addEventListener('paste', (event) => {
    if (event.target !== promptInput) importPastedSVG(event);
  });
  $('#btn-settings').addEventListener('click', openSettings);
  $$('.modal-close').forEach((button) => button.addEventListener('click', closeSettings));
  $('.modal-backdrop', settingsModal).addEventListener('click', closeSettings);
  $('#btn-save-settings').addEventListener('click', saveSettingsFromUI);
  $('#btn-test-cloudflare').addEventListener('click', async () => {
    const field = $('#cloudflare-api-url');
    const status = $('#cloudflare-connection-status');
    const base = field.value.trim().replace(/\\/$/, '');
    if (!/^https:\\/\\//i.test(base)) { status.textContent = 'Saisis une URL HTTPS workers.dev valide.'; return; }
    status.textContent = 'Test de connexion…';
    try {
      const response = await fetch(`${base}/health`);
      const data = await response.json();
      if (!response.ok || !data.ok) throw new Error(data.error || `HTTP ${response.status}`);
      const providers = (data.configuredProviders || []).join(', ') || 'aucun fournisseur LLM configuré';
      status.textContent = `Connecté. Fournisseurs actifs : ${providers}.`;
    } catch (error) { status.textContent = `Connexion impossible : ${error.message}`; }
  });
  $$('.provider-tab').forEach((tab) => tab.addEventListener('click', () => {
    $$('.provider-tab').forEach((item) => { item.classList.remove('active'); item.setAttribute('aria-selected', 'false'); });
    $$('.provider-panel').forEach((panel) => { panel.classList.remove('active'); panel.hidden = true; });
    tab.classList.add('active'); tab.setAttribute('aria-selected', 'true');
    const panel = $(`#provider-${tab.dataset.provider}`); panel.classList.add('active'); panel.hidden = false;
  }));
  sidebarToggle.addEventListener('click', () => {
    if (isMobileNavigation()) setMobileSidebar(false);
    else setDesktopSidebarCollapsed(!app.classList.contains('sidebar-collapsed'));
  });
  // Open the mobile navigation on pointer press (touch, pen or mouse).
  // Keep click support for keyboard and assistive-technology activation.
  const toggleMobileNavigation = () => {
    if (!isMobileNavigation()) return;
    setMobileSidebar(!app.classList.contains('mobile-sidebar-open'));
  };
  mobileMenuButton.addEventListener('pointerdown', (event) => {
    if (event.pointerType === 'mouse' && event.button !== 0) return;
    event.preventDefault();
    toggleMobileNavigation();
  });
  mobileMenuButton.addEventListener('click', (event) => {
    if (event.detail === 0) toggleMobileNavigation();
  });
  $('#sidebar-backdrop').addEventListener('click', () => setMobileSidebar(false));
  $('#btn-new-chat').addEventListener('click', startNewConversation);
  themeButton.addEventListener('click', toggleTheme);
  $('#btn-scroll-bottom').addEventListener('click', () => scrollToLatest());
  chatFeed.addEventListener('scroll', updateScrollButton, { passive: true });
  $$('.suggestion').forEach((button) => button.addEventListener('click', () => {
    promptInput.value = button.dataset.prompt || '';
    promptInput.dispatchEvent(new Event('input', { bubbles: true }));
    promptInput.focus();
  }));
  $('#app').addEventListener('dragover', (event) => { event.preventDefault(); $('#drop-overlay').hidden = false; });
  $('#app').addEventListener('dragleave', (event) => { if (!app.contains(event.relatedTarget)) $('#drop-overlay').hidden = true; });
  $('#app').addEventListener('drop', (event) => {
    event.preventDefault(); $('#drop-overlay').hidden = true;
    const file = [...(event.dataTransfer?.files || [])].find((item) => item.type === 'image/svg+xml' || /\.svg$/i.test(item.name));
    if (file) readInputFile(file);
    else { const text = event.dataTransfer?.getData('text/plain') || ''; if (/<svg[\s>]/i.test(text)) loadSVG(text, 'depose.svg'); else toast('Dépose un fichier SVG ou du code SVG.'); }
  });
  window.addEventListener('online', updateNetworkStatus);
  window.addEventListener('offline', updateNetworkStatus);
  mobileSidebarQuery.addEventListener?.('change', syncSidebarMode);
  matchMedia('(prefers-color-scheme: dark)').addEventListener?.('change', () => { if (readPref(THEME_KEY, 'system') === 'system') setTheme('system'); });
  document.addEventListener('keydown', (event) => {
    if (event.key === 'Escape') {
      if (!settingsModal.hidden) closeSettings();
      else if (app.classList.contains('mobile-sidebar-open')) setMobileSidebar(false);
    }
    if (event.key === 'Tab' && !settingsModal.hidden) {
      const items = focusable(settingsDialog);
      if (!items.length) { event.preventDefault(); settingsDialog.focus(); return; }
      const first = items[0], last = items.at(-1);
      if (event.shiftKey && document.activeElement === first) { event.preventDefault(); last.focus(); }
      else if (!event.shiftKey && document.activeElement === last) { event.preventDefault(); first.focus(); }
    } else if (event.key === 'Tab' && app.classList.contains('mobile-sidebar-open') && isMobileNavigation()) {
      const items = focusable(sidebar);
      if (!items.length) return;
      const first = items[0], last = items.at(-1);
      if (event.shiftKey && document.activeElement === first) { event.preventDefault(); last.focus(); }
      else if (!event.shiftKey && document.activeElement === last) { event.preventDefault(); first.focus(); }
    }
  });
  window.visualViewport?.addEventListener('resize', resizeToVisualViewport);
  window.visualViewport?.addEventListener('scroll', resizeToVisualViewport);
}

function migrateLegacyStorage() {
  try {
    if (!localStorage.getItem('nexus_ai_settings') && localStorage.getItem(LEGACY_SETTINGS_KEY)) loadSettings();
  } catch (_) { /* stockage local désactivé */ }
}

migrateLegacyStorage();
setTheme();
updateGreeting();
setDesktopSidebarCollapsed(readPref(SIDEBAR_KEY, 'false') === 'true');
syncSidebarMode();
initEvents();
updateNetworkStatus();
resizeToVisualViewport();
refreshRecentList();
registerServiceWorker();
