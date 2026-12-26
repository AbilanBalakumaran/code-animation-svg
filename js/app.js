/**
 * SVG Anime Chat — full-screen chatbot
 */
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
};

const $ = (sel) => document.querySelector(sel);
const $$ = (sel) => document.querySelectorAll(sel);

const fileInput = $('#file-input');
const btnImport = $('#btn-import');
const btnSettings = $('#btn-settings');
const aiPrompt = $('#ai-prompt');
const btnGenerate = $('#btn-generate');
const svgStage = $('#svg-stage');
const svgChip = $('#svg-chip');
const svgChipName = $('#svg-chip-name');
const svgChipClear = $('#svg-chip-clear');
const modalSettings = $('#modal-settings');
const includePng = $('#include-png');

function setStatus() {}
function formatTime(s) { return (s || 0).toFixed(2) + 's'; }

const chatMessages = () => document.getElementById('chat-messages');
const chatTyping = () => document.getElementById('chat-typing');

function escapeChat(s) {
  return String(s).replace(/&/g,'&amp;').replace(/</g,'&lt;').replace(/>/g,'&gt;');
}

function appendChat(role, html) {
  const box = chatMessages();
  if (!box) return null;
  const div = document.createElement('div');
  div.className = `chat-msg ${role}`;
  if (role === 'bot') {
    div.innerHTML = `
      <div class="chat-avatar">
        <svg viewBox="0 0 40 40" width="32" height="32">
          <circle cx="20" cy="20" r="18" fill="#de2c42"/>
          <circle cx="14" cy="17" r="2.2" fill="#0a0f1c"/>
          <circle cx="26" cy="17" r="2.2" fill="#0a0f1c"/>
          <path d="M14 24 Q20 28 26 24" stroke="#0a0f1c" stroke-width="1.8" fill="none" stroke-linecap="round"/>
        </svg>
      </div>
      <div class="chat-bubble">${html}</div>`;
  } else {
    div.innerHTML = `<div class="chat-bubble">${html}</div>`;
  }
  box.appendChild(div);
  box.scrollTop = box.scrollHeight;
  return div;
}

function showTyping(on) {
  const el = chatTyping();
  if (!el) return;
  el.hidden = !on;
  if (on) {
    const box = chatMessages();
    if (box) box.scrollTop = box.scrollHeight;
  }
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
    const tl = gsap.timeline({
      paused: false,
      repeat: -1,
    });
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
  btnGenerate.disabled = false;

  const clone = imported.cloneNode(true);
  clone.removeAttribute('width');
  clone.removeAttribute('height');
  clone.style.maxWidth = '100%';
  clone.style.maxHeight = '180px';
  appendChat('bot', `
    SVG chargé : <strong>${escapeChat(state.projectName)}</strong>
    (${state.layers.length} calque${state.layers.length > 1 ? 's' : ''})<br>
    <div class="svg-preview"></div>
    Dis-moi comment tu veux l'animer.
  `);
  const last = chatMessages().lastElementChild;
  const preview = last?.querySelector('.svg-preview');
  if (preview) preview.appendChild(clone);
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
    <button type="button" data-act="replay">▶ Rejouer</button>
    <button type="button" data-act="code">Voir le code</button>
  `;

  const msg = appendChat('bot', `Voici l'animation ✨`);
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
    if (act === 'replay' && localTl) {
      localTl.restart();
    }
    if (act === 'code') {
      appendChat('bot', `<pre style="white-space:pre-wrap;font-size:11px;max-height:160px;overflow:auto">${escapeChat(code)}</pre>`);
    }
  });

  applyGSAPCode(code);
}

async function handleGenerate() {
  const prompt = aiPrompt.value.trim();
  if (!prompt) return;

  if (!state.svgElement) {
    appendChat('user', escapeChat(prompt));
    aiPrompt.value = '';
    appendChat('bot', 'Importe d\'abord un SVG avec le bouton ⬆ en haut, puis redemande-moi.');
    return;
  }

  appendChat('user', escapeChat(prompt));
  aiPrompt.value = '';
  btnGenerate.disabled = true;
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
    showTyping(false);
    appendAnimatedPreview(code);
  } catch (err) {
    console.error(err);
    showTyping(false);
    appendChat('bot', `Erreur : ${escapeChat(err.message || 'IA indisponible')}`);
  } finally {
    btnGenerate.disabled = !state.svgElement;
    aiPrompt.focus();
  }
}

function openSettings() {
  const s = loadSettings();
  $('#gemini-key').value = s.geminiKey;
  $('#gemini-model').value = s.geminiModel;
  $('#local-url').value = s.localUrl;
  $('#local-model').value = s.localModel;
  $$('.provider-tab').forEach((t) => {
    t.classList.toggle('active', t.dataset.provider === s.provider);
  });
  $$('.provider-panel').forEach((p) => {
    p.classList.toggle('active', p.id === `provider-${s.provider}`);
  });
  modalSettings.hidden = false;
}

function closeSettings() { modalSettings.hidden = true; }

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

function initEvents() {
  btnImport.addEventListener('click', () => fileInput.click());
  fileInput.addEventListener('change', () => {
    const file = fileInput.files?.[0];
    if (!file) return;
    const reader = new FileReader();
    reader.onload = () => loadSVG(reader.result, file.name);
    reader.readAsText(file);
    fileInput.value = '';
  });

  svgChipClear.addEventListener('click', () => {
    state.svgString = '';
    state.svgElement = null;
    state.layers = [];
    killTimeline();
    svgStage.innerHTML = '';
    svgChip.hidden = true;
    btnGenerate.disabled = true;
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
    aiPrompt.style.height = Math.min(aiPrompt.scrollHeight, 140) + 'px';
  });

  btnSettings.addEventListener('click', openSettings);
  $$('.modal-close').forEach((b) => b.addEventListener('click', closeSettings));
  modalSettings.querySelector('.modal-backdrop').addEventListener('click', closeSettings);
  $('#btn-save-settings').addEventListener('click', saveSettingsFromUI);
  $$('.provider-tab').forEach((t) => {
    t.addEventListener('click', () => {
      $$('.provider-tab').forEach((x) => x.classList.remove('active'));
      t.classList.add('active');
      $$('.provider-panel').forEach((p) => {
        p.classList.toggle('active', p.id === `provider-${t.dataset.provider}`);
      });
    });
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

initEvents();
