/* Nexus — interface du studio d’animation SVG */
import { cleanSVG, captureSVGToPNG, buildStandaloneHTML, downloadFile } from './exporter.js';
import { loadSettings, saveSettings, generateAnimation } from './ai.js';

const state = {
  svgString: '',
  svgElement: null,
  layers: [],
  selectedLayerId: null,
  timeline: null,
  isPlaying: false,
  isLooping: true,
  duration: 0,
  lastPNG: null,
  projectName: '',
  requestSequence: 0,
  isGenerating: false,
  shouldAutoScroll: true,
};

const $ = (sel) => document.querySelector(sel);
const $$ = (sel) => document.querySelectorAll(sel);

const app = $('#app');
const fileInput = $('#file-input');
const btnImport = $('#btn-import');
const btnImportSide = $('#btn-import-side');
const btnSettings = $('#btn-settings');
const btnGenerate = $('#btn-generate');
const btnNewChat = $('#btn-new-chat');
const btnSidebarToggle = $('#btn-sidebar-toggle');
const btnMobileMenu = $('#btn-mobile-menu');
const sidebarBackdrop = $('#sidebar-backdrop');
const btnTheme = $('#btn-theme');
const btnScrollBottom = $('#btn-scroll-bottom');
const aiPrompt = $('#ai-prompt');
const svgStage = $('#svg-stage');
const svgChip = $('#svg-chip');
const svgChipName = $('#svg-chip-name');
const svgChipClear = $('#svg-chip-clear');
const modalSettings = $('#modal-settings');
const includePng = $('#include-png');
const chatFeed = $('#chat-messages');

function setStatus() {}
function formatTime(s) { return (s || 0).toFixed(2) + 's'; }

const chatMessages = () => document.getElementById('chat-messages');
const chatTyping = () => document.getElementById('chat-typing');

function escapeChat(s) {
  return String(s).replace(/&/g, '&amp;').replace(/</g, '&lt;').replace(/>/g, '&gt;');
}

function updateScrollButton() {
  if (!chatFeed || !btnScrollBottom) return;
  const distance = chatFeed.scrollHeight - chatFeed.scrollTop - chatFeed.clientHeight;
  const hasMessages = !!chatFeed.querySelector('.chat-msg');
  btnScrollBottom.hidden = !hasMessages || distance < 180;
  state.shouldAutoScroll = distance < 110;
}

function scrollToLatest(behavior = 'smooth') {
  if (!chatFeed) return;
  state.shouldAutoScroll = true;
  chatFeed.scrollTo({ top: chatFeed.scrollHeight, behavior });
  updateScrollButton();
}

function appendChat(role, html) {
  const box = chatMessages();
  if (!box) return null;
  const emptyState = $('#empty-state');
  if (emptyState) emptyState.hidden = true;
  aiPrompt.placeholder = 'Répondre…';
  const div = document.createElement('div');
  div.className = `chat-msg ${role}`;
  div.innerHTML = `<div class="chat-bubble">${html}</div>`;
  box.appendChild(div);
  if (state.shouldAutoScroll) requestAnimationFrame(() => scrollToLatest('smooth'));
  updateScrollButton();
  return div;
}

function showTyping(on) {
  const el = chatTyping();
  if (!el) return;
  el.hidden = !on;
  if (on && state.shouldAutoScroll) requestAnimationFrame(() => scrollToLatest('smooth'));
  updateScrollButton();
}

function syncSendButton() {
  if (!btnGenerate) return;
  btnGenerate.disabled = state.isGenerating || !state.svgElement || !aiPrompt.value.trim();
}

function parseLayers(svgEl) {
  const layers = [];
  const seen = new Set();
  svgEl.querySelectorAll('[id]').forEach((el) => {
    const id = el.getAttribute('id');
    if (!id || seen.has(id) || el === svgEl) return;
    seen.add(id);
    layers.push({ id, tag: el.tagName.toLowerCase(), el });
  });
  return layers;
}

function killTimeline() {
  if (state.timeline) {
    state.timeline.kill();
    state.timeline = null;
  }
  state.isPlaying = false;
  state.duration = 0;
}

function applyGSAPCode(code) {
  if (!state.svgElement) return null;
  killTimeline();
  try {
    const tl = gsap.timeline({ paused: false, repeat: -1 });
    const scope = { tl, gsap, document };
    const fn = new Function(...Object.keys(scope), `"use strict";\n${code}`);
    fn(...Object.values(scope));
    state.timeline = tl;
    state.duration = tl.duration();
    state.isPlaying = true;
    return tl;
  } catch (err) {
    console.error(err);
    appendChat('bot', `Erreur d'animation : ${escapeChat(err.message)}`);
    return null;
  }
}

function loadSVG(raw, name = '') {
  let cleaned = raw.trim();
  if (!cleaned.includes('<svg')) {
    appendChat('bot', 'Ce fichier ne semble pas être un SVG valide.');
    return;
  }
  cleaned = cleaned.replace(/<script[\s\S]*?<\/script>/gi, '');
  state.svgString = cleaned;
  state.projectName = name || 'untitled.svg';

  const parser = new DOMParser();
  const doc = parser.parseFromString(cleaned, 'image/svg+xml');
  const svgEl = doc.querySelector('svg');
  if (!svgEl || doc.querySelector('parsererror')) {
    appendChat('bot', 'Impossible de lire ce SVG.');
    return;
  }
  if (!svgEl.getAttribute('xmlns')) {
    svgEl.setAttribute('xmlns', 'http://www.w3.org/2000/svg');
  }

  svgStage.innerHTML = '';
  const imported = document.importNode(svgEl, true);
  svgStage.appendChild(imported);
  state.svgElement = imported;
  state.layers = parseLayers(imported);
  state.selectedLayerId = null;
  killTimeline();

  svgChip.hidden = false;
  svgChipName.textContent = state.projectName.length > 28
    ? state.projectName.slice(0, 25) + '…'
    : state.projectName;
  syncSendButton();

  const clone = imported.cloneNode(true);
  clone.removeAttribute('width');
  clone.removeAttribute('height');
  clone.style.maxWidth = '100%';
  clone.style.maxHeight = '180px';
  appendChat('bot', `SVG chargé : <strong>${escapeChat(state.projectName)}</strong> (${state.layers.length} calque${state.layers.length > 1 ? 's' : ''})<br>Dis-moi comment tu veux l'animer.`);
  const last = chatMessages().lastElementChild;
  const preview = document.createElement('div');
  preview.className = 'svg-preview';
  preview.appendChild(clone);
  last?.querySelector('.chat-bubble')?.appendChild(preview);
}

function appendAnimatedPreview(code) {
  if (!state.svgElement) return;

  const display = state.svgElement.cloneNode(true);
  display.removeAttribute('width');
  display.removeAttribute('height');
  display.style.maxWidth = '100%';
  display.style.maxHeight = '220px';

  const uid = 'p' + Date.now().toString(36);
  display.querySelectorAll('[id]').forEach((el) => {
    const old = el.getAttribute('id');
    el.setAttribute('id', uid + '-' + old);
  });

  const wrap = document.createElement('div');
  wrap.className = 'svg-preview';
  wrap.appendChild(display);

  const actions = document.createElement('div');
  actions.className = 'preview-actions';
  actions.innerHTML = `
    <button type="button" data-act="replay">Rejouer</button>
    <button type="button" data-act="code">Voir le code</button>
  `;

  const msg = appendChat('bot', 'Voici l’animation générée.');
  const bubble = msg.querySelector('.chat-bubble');
  bubble.appendChild(wrap);
  bubble.appendChild(actions);

  let localTl = null;
  try {
    let localCode = code;
    state.layers.forEach((l) => {
      const re = new RegExp(`#${l.id}\\b`, 'g');
      localCode = localCode.replace(re, `#${uid}-${l.id}`);
    });
    localTl = gsap.timeline({ repeat: -1 });
    const scope = { tl: localTl, gsap, document };
    const fn = new Function(...Object.keys(scope), `"use strict";\n${localCode}`);
    fn(...Object.values(scope));
  } catch (e) {
    console.warn(e);
  }

  actions.addEventListener('click', (e) => {
    const act = e.target.closest('button')?.dataset.act;
    if (act === 'replay' && localTl) localTl.restart();
    if (act === 'code') {
      const pre = document.createElement('pre');
      pre.textContent = code;
      appendChat('bot', 'Code GSAP');
      chatMessages().lastElementChild.querySelector('.chat-bubble').appendChild(pre);
    }
  });

  applyGSAPCode(code);
}

async function handleGenerate() {
  const prompt = aiPrompt.value.trim();
  if (!prompt || !state.svgElement || state.isGenerating) return;

  appendChat('user', escapeChat(prompt));
  aiPrompt.value = '';
  aiPrompt.style.height = 'auto';
  state.isGenerating = true;
  syncSendButton();
  const requestId = ++state.requestSequence;
  showTyping(true);

  try {
    const code = await generateAnimation({
      prompt,
      targetSelector: state.selectedLayerId ? `#${state.selectedLayerId}` : null,
      layerList: state.layers.map((l) => l.id),
      svgSnippet: state.svgString.slice(0, 6000),
      imageDataUrl: null,
      onStatus: () => {},
    });
    if (requestId !== state.requestSequence) return;
    showTyping(false);
    appendAnimatedPreview(code);
  } catch (err) {
    if (requestId !== state.requestSequence) return;
    console.error(err);
    showTyping(false);
    appendChat('bot', `Erreur : ${escapeChat(err.message || 'IA indisponible')}`);
  } finally {
    if (requestId === state.requestSequence) {
      state.isGenerating = false;
      showTyping(false);
      syncSendButton();
      aiPrompt.focus();
    }
  }
}

function openSettings() {
  const s = loadSettings();
  $('#gemini-key').value = s.geminiKey;
  $('#gemini-model').value = s.geminiModel;
  $('#local-url').value = s.localUrl;
  $('#local-model').value = s.localModel;
  $$('.provider-tab').forEach((t) => {
    const active = t.dataset.provider === s.provider;
    t.classList.toggle('active', active);
    t.setAttribute('aria-selected', String(active));
  });
  $$('.provider-panel').forEach((p) => {
    p.classList.toggle('active', p.id === `provider-${s.provider}`);
  });
  modalSettings.hidden = false;
  $('.modal-close')?.focus();
}

function closeSettings() {
  modalSettings.hidden = true;
  btnSettings?.focus();
}

function saveSettingsFromUI() {
  const provider = document.querySelector('.provider-tab.active')?.dataset.provider || 'gemini';
  saveSettings({
    provider,
    geminiKey: $('#gemini-key').value.trim(),
    geminiModel: $('#gemini-model').value.trim() || 'gemini-2.0-flash',
    localUrl: $('#local-url').value.trim() || 'http://localhost:11434/v1/chat/completions',
    localModel: $('#local-model').value.trim() || 'gemma2:9b',
  });
  closeSettings();
  appendChat('bot', 'Paramètres enregistrés.');
}

const THEME_KEY = 'nexus_theme_preference';
const SIDEBAR_KEY = 'nexus_sidebar_collapsed';
const themeModes = ['system', 'light', 'dark'];
const themeNames = { system: 'système', light: 'clair', dark: 'sombre' };

function readPreference(key, fallback) {
  try { return localStorage.getItem(key) || fallback; } catch (_) { return fallback; }
}

function updateTheme(mode = readPreference(THEME_KEY, 'system')) {
  if (!themeModes.includes(mode)) mode = 'system';
  const prefersDark = window.matchMedia?.('(prefers-color-scheme: dark)').matches;
  const resolved = mode === 'system' ? (prefersDark ? 'dark' : 'light') : mode;
  app.dataset.theme = resolved;
  const themeMeta = document.querySelector('meta[name="theme-color"]');
  if (themeMeta) themeMeta.content = resolved === 'dark' ? '#1B1F24' : '#F8FAFC';
  const label = `Thème : ${themeNames[mode]}. Changer le thème`;
  btnTheme.setAttribute('aria-label', label);
  btnTheme.title = `Thème : ${themeNames[mode]}`;
  const path = mode === 'dark'
    ? '<path d="M20.9 13A9 9 0 0 1 11 3.1 9 9 0 1 0 20.9 13Z"/>'
    : mode === 'light'
      ? '<circle cx="12" cy="12" r="4"/><path d="M12 2v2m0 16v2M4.93 4.93l1.42 1.42m11.3 11.3 1.42 1.42M2 12h2m16 0h2M4.93 19.07l1.42-1.42m11.3-11.3 1.42-1.42"/>'
      : '<circle cx="12" cy="12" r="9"/><path d="M12 3a9 9 0 0 0 0 18Z"/>';
  btnTheme.innerHTML = `<svg class="theme-icon" viewBox="0 0 24 24" aria-hidden="true">${path}</svg>`;
}

function toggleTheme() {
  const current = readPreference(THEME_KEY, 'system');
  const next = themeModes[(themeModes.indexOf(current) + 1) % themeModes.length];
  try { localStorage.setItem(THEME_KEY, next); } catch (_) { /* storage may be unavailable */ }
  updateTheme(next);
}

function setSidebarCollapsed(collapsed) {
  app.classList.toggle('sidebar-collapsed', collapsed);
  btnSidebarToggle.setAttribute('aria-expanded', String(!collapsed));
  const label = collapsed ? 'Déployer la barre latérale' : 'Replier la barre latérale';
  btnSidebarToggle.setAttribute('aria-label', label);
  btnSidebarToggle.title = label;
  try { localStorage.setItem(SIDEBAR_KEY, String(collapsed)); } catch (_) { /* storage may be unavailable */ }
}

function setMobileSidebar(open) {
  app.classList.toggle('mobile-sidebar-open', open);
  sidebarBackdrop.hidden = !open;
  btnMobileMenu.setAttribute('aria-expanded', String(open));
  btnMobileMenu.setAttribute('aria-label', open ? 'Fermer la navigation' : 'Ouvrir la navigation');
  btnMobileMenu.title = open ? 'Fermer la navigation' : 'Ouvrir la navigation';
  if (open) $('#btn-new-chat')?.focus();
  else btnMobileMenu.focus();
}

function startNewConversation() {
  state.requestSequence += 1;
  state.isGenerating = false;
  showTyping(false);
  chatFeed.querySelectorAll('.chat-msg').forEach((message) => message.remove());
  const emptyState = $('#empty-state');
  if (emptyState) emptyState.hidden = false;
  aiPrompt.placeholder = 'Comment puis-je vous aider ?';
  aiPrompt.value = '';
  aiPrompt.style.height = 'auto';
  syncSendButton();
  state.shouldAutoScroll = true;
  btnScrollBottom.hidden = true;
  setMobileSidebar(false);
  aiPrompt.focus();
}

function updateGreeting() {
  const hour = new Date().getHours();
  const greeting = hour < 12 ? 'Bonjour' : hour < 18 ? 'Bon après-midi' : 'Bonsoir';
  const target = $('#welcome-greeting');
  if (target) target.textContent = `${greeting}, Abilan`;
}

function initEvents() {
  btnImport.addEventListener('click', () => fileInput.click());
  btnImportSide.addEventListener('click', () => fileInput.click());
  fileInput.addEventListener('change', () => {
    const file = fileInput.files?.[0];
    if (!file) return;
    const reader = new FileReader();
    reader.onload = () => loadSVG(reader.result, file.name);
    reader.readAsText(file);
    fileInput.value = '';
    setMobileSidebar(false);
  });

  svgChipClear.addEventListener('click', () => {
    state.svgString = '';
    state.svgElement = null;
    state.layers = [];
    killTimeline();
    svgStage.innerHTML = '';
    svgChip.hidden = true;
    syncSendButton();
  });

  btnGenerate.addEventListener('click', handleGenerate);
  aiPrompt.addEventListener('keydown', (e) => {
    if (e.key === 'Enter' && !e.shiftKey) {
      e.preventDefault();
      if (!btnGenerate.disabled) handleGenerate();
    }
  });
  aiPrompt.addEventListener('input', () => {
    aiPrompt.style.height = 'auto';
    aiPrompt.style.height = Math.min(aiPrompt.scrollHeight, 200) + 'px';
    syncSendButton();
  });

  btnSettings.addEventListener('click', openSettings);
  $$('.modal-close').forEach((b) => b.addEventListener('click', closeSettings));
  modalSettings.querySelector('.modal-backdrop').addEventListener('click', closeSettings);
  $('#btn-save-settings').addEventListener('click', saveSettingsFromUI);
  $$('.provider-tab').forEach((t) => {
    t.addEventListener('click', () => {
      $$('.provider-tab').forEach((x) => {
        x.classList.remove('active');
        x.setAttribute('aria-selected', 'false');
      });
      t.classList.add('active');
      t.setAttribute('aria-selected', 'true');
      $$('.provider-panel').forEach((p) => {
        p.classList.toggle('active', p.id === `provider-${t.dataset.provider}`);
      });
    });
  });

  btnSidebarToggle.addEventListener('click', () => setSidebarCollapsed(!app.classList.contains('sidebar-collapsed')));
  btnMobileMenu.addEventListener('click', () => setMobileSidebar(!app.classList.contains('mobile-sidebar-open')));
  sidebarBackdrop.addEventListener('click', () => setMobileSidebar(false));
  btnNewChat.addEventListener('click', startNewConversation);
  btnTheme.addEventListener('click', toggleTheme);
  btnScrollBottom.addEventListener('click', () => scrollToLatest('smooth'));
  chatFeed.addEventListener('scroll', updateScrollButton, { passive: true });
  $$('.suggestion').forEach((button) => {
    button.addEventListener('click', () => {
      aiPrompt.value = button.dataset.prompt || '';
      aiPrompt.dispatchEvent(new Event('input', { bubbles: true }));
      aiPrompt.focus();
    });
  });

  document.addEventListener('keydown', (e) => {
    if (e.key === 'Escape') {
      if (!modalSettings.hidden) closeSettings();
      else if (app.classList.contains('mobile-sidebar-open')) setMobileSidebar(false);
    }
  });

  document.addEventListener('paste', (e) => {
    if (document.activeElement === aiPrompt) return;
    const text = e.clipboardData?.getData('text') || '';
    if (text.includes('<svg')) {
      e.preventDefault();
      loadSVG(text, 'pasted.svg');
    }
  });
}

setSidebarCollapsed(readPreference(SIDEBAR_KEY, 'false') === 'true');
updateTheme();
updateGreeting();
if (window.matchMedia) {
  window.matchMedia('(prefers-color-scheme: dark)').addEventListener?.('change', () => {
    if (readPreference(THEME_KEY, 'system') === 'system') updateTheme('system');
  });
}
initEvents();
