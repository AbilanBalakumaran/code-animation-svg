/**
 * SVG Motion Studio — Main application logic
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
  isLooping: false,
  duration: 0,
  lastPNG: null,
  projectName: '',
};

const $ = (sel) => document.querySelector(sel);
const $$ = (sel) => document.querySelectorAll(sel);

const dropZone = $('#drop-zone');
const fileInput = $('#file-input');
const btnBrowse = $('#btn-browse');
const svgPaste = $('#svg-paste');
const btnLoadPaste = $('#btn-load-paste');
const btnClean = $('#btn-clean-svg');
const layersList = $('#layers-list');
const layerCount = $('#layer-count');
const svgStage = $('#svg-stage');
const svgInfo = $('#svg-info');
const targetLayerEl = $('#target-layer');
const btnPlay = $('#btn-play');
const iconPlay = $('#icon-play');
const iconPause = $('#icon-pause');
const btnRestart = $('#btn-restart');
const btnLoop = $('#btn-loop');
const scrubber = $('#scrubber');
const timeCurrent = $('#time-current');
const timeTotal = $('#time-total');
const speedSelect = $('#speed');
const btnCapture = $('#btn-capture');
const btnGenerate = $('#btn-generate');
const aiPrompt = $('#ai-prompt');
const includePng = $('#include-png');
const aiStatus = $('#ai-status');
const gsapCode = $('#gsap-code');
const btnApplyCode = $('#btn-apply-code');
const btnClearCode = $('#btn-clear-code');
const btnExport = $('#btn-export');
const btnSettings = $('#btn-settings');
const modalSettings = $('#modal-settings');
const statusText = $('#status-text');
const projectNameEl = $('#project-name');

function setStatus(msg) { statusText.textContent = msg; }
function setAiStatus(msg, type = '') {
  aiStatus.textContent = msg;
  aiStatus.className = 'ai-status chat-status' + (type ? ` ${type}` : '');
}
function formatTime(s) { return (s || 0).toFixed(2) + 's'; }

const chatMessages = () => document.getElementById('chat-messages');
const chatTyping = () => document.getElementById('chat-typing');

function appendChat(role, html) {
  const box = chatMessages();
  if (!box) return;
  const div = document.createElement('div');
  div.className = `chat-msg ${role}`;
  if (role === 'bot') {
    div.innerHTML = `
      <div class="chat-avatar">
        <svg viewBox="0 0 40 40" width="28" height="28">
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

function escapeChat(s) {
  return String(s).replace(/&/g,'&amp;').replace(/</g,'&lt;').replace(/>/g,'&gt;');
}

function parseLayers(svgEl) {
  const layers = [];
  const seen = new Set();
  svgEl.querySelectorAll('[id]').forEach((el) => {
    const id = el.getAttribute('id');
    if (!id || seen.has(id)) return;
    if (el === svgEl) return;
    seen.add(id);
    layers.push({ id, tag: el.tagName.toLowerCase(), el });
  });
  return layers;
}

function renderLayersList() {
  layerCount.textContent = state.layers.length;
  if (!state.layers.length) {
    layersList.innerHTML = '<li class="empty-state">Aucun calque nommé trouvé</li>';
    return;
  }
  layersList.innerHTML = state.layers
    .map(
      (l) =>
        `<li data-id="${escapeAttr(l.id)}" class="${state.selectedLayerId === l.id ? 'active' : ''}">
          <span class="layer-icon">${iconForTag(l.tag)}</span>
          <span>#${escapeHtml(l.id)}</span>
          <span style="margin-left:auto;opacity:.4;font-size:10px">${l.tag}</span>
        </li>`
    )
    .join('');
  layersList.querySelectorAll('li[data-id]').forEach((li) => {
    li.addEventListener('click', () => selectLayer(li.dataset.id));
  });
}

function iconForTag(tag) {
  const map = { g: '◻', path: '⌒', circle: '●', rect: '■', ellipse: '⬭', line: '／', polygon: '⬠', polyline: '⌞', text: 'T', image: '▣', use: '⇢' };
  return map[tag] || '•';
}
function escapeHtml(s) {
  return String(s).replace(/&/g, '&amp;').replace(/</g, '&lt;').replace(/>/g, '&gt;');
}
function escapeAttr(s) {
  return String(s).replace(/"/g, '&quot;');
}

function selectLayer(id) {
  state.selectedLayerId = id;
  targetLayerEl.textContent = id ? `#${id}` : 'Scène entière';
  renderLayersList();
  if (state.svgElement) {
    state.svgElement.querySelectorAll('.sms-highlight').forEach((e) => {
      e.classList.remove('sms-highlight');
      e.style.outline = '';
    });
    if (id) {
      const el = state.svgElement.querySelector(`#${CSS.escape(id)}`);
      if (el) {
        el.classList.add('sms-highlight');
        el.style.outline = '2px solid #ffd044';
        el.style.outlineOffset = '2px';
      }
    }
  }
}

function loadSVG(raw, name = '') {
  let cleaned = raw.trim();
  if (!cleaned.includes('<svg')) {
    setStatus('Contenu SVG invalide');
    return;
  }
  cleaned = cleaned.replace(/<script[\s\S]*?<\/script>/gi, '');
  state.svgString = cleaned;
  state.projectName = name || 'untitled';
  projectNameEl.textContent = state.projectName;
  const parser = new DOMParser();
  const doc = parser.parseFromString(cleaned, 'image/svg+xml');
  const svgEl = doc.querySelector('svg');
  if (!svgEl || doc.querySelector('parsererror')) {
    setStatus('Erreur de parsing SVG');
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
  selectLayer(null);
  renderLayersList();
  const vb = imported.getAttribute('viewBox') || '';
  const w = imported.getAttribute('width') || '';
  const h = imported.getAttribute('height') || '';
  svgInfo.textContent = `viewBox: ${vb || '—'}  ·  ${w}×${h}`;
  btnClean.disabled = false;
  btnGenerate.disabled = false;
  setStatus(`SVG chargé — ${state.layers.length} calque(s)`);
  killTimeline();
  gsapCode.value = '';
  saveRecentProject(name, cleaned);
}

function killTimeline() {
  if (state.timeline) {
    state.timeline.kill();
    state.timeline = null;
  }
  state.isPlaying = false;
  state.duration = 0;
  updatePlayUI();
  scrubber.value = 0;
  timeCurrent.textContent = '0.00s';
  timeTotal.textContent = '0.00s';
}

function applyGSAPCode(code) {
  if (!state.svgElement) {
    setStatus('Chargez un SVG d\'abord');
    return;
  }
  killTimeline();
  try {
    const tl = gsap.timeline({
      paused: true,
      repeat: state.isLooping ? -1 : 0,
      onUpdate: () => {
        if (!state.timeline) return;
        const t = state.timeline.time();
        const d = state.timeline.duration() || 0.001;
        scrubber.value = Math.round((t / d) * 1000);
        timeCurrent.textContent = formatTime(t);
      },
      onComplete: () => {
        if (!state.isLooping) {
          state.isPlaying = false;
          updatePlayUI();
        }
      },
    });
    const scope = { tl, gsap, document };
    const fn = new Function(...Object.keys(scope), `"use strict";\n${code}`);
    fn(...Object.values(scope));
    state.timeline = tl;
    state.duration = tl.duration();
    timeTotal.textContent = formatTime(state.duration);
    scrubber.value = 0;
    setStatus(`Timeline créée — ${state.duration.toFixed(2)}s`);
  } catch (err) {
    console.error(err);
    setStatus('Erreur GSAP: ' + err.message);
    setAiStatus('Erreur d\'exécution: ' + err.message, 'error');
  }
}

function updatePlayUI() {
  if (state.isPlaying) {
    iconPlay.style.display = 'none';
    iconPause.style.display = 'block';
  } else {
    iconPlay.style.display = 'block';
    iconPause.style.display = 'none';
  }
  btnLoop.dataset.active = state.isLooping ? 'true' : 'false';
}

function togglePlay() {
  if (!state.timeline) return;
  if (state.isPlaying) {
    state.timeline.pause();
    state.isPlaying = false;
  } else {
    if (state.timeline.progress() >= 1 && !state.isLooping) {
      state.timeline.restart();
    } else {
      state.timeline.play();
    }
    state.isPlaying = true;
  }
  updatePlayUI();
}

async function handleGenerate() {
  const prompt = aiPrompt.value.trim();
  if (!prompt) {
    setAiStatus('Écrivez un prompt d\'abord.', 'error');
    return;
  }
  if (!state.svgElement) {
    setAiStatus('Chargez un SVG d\'abord.', 'error');
    appendChat('bot', 'Charge un SVG dans le panneau de gauche pour que je puisse animer.');
    return;
  }

  // Affiche le message utilisateur
  appendChat('user', escapeChat(prompt));
  aiPrompt.value = '';
  btnGenerate.disabled = true;
  showTyping(true);
  setAiStatus('Génération en cours…', 'loading');

  let imageDataUrl = null;
  if (includePng.checked) {
    try {
      setAiStatus('Capture PNG…', 'loading');
      imageDataUrl = await captureSVGToPNG(state.svgElement, 1.5);
      state.lastPNG = imageDataUrl;
    } catch (e) {
      console.warn('PNG capture failed', e);
      setAiStatus('Capture PNG échouée, poursuite sans image…', 'loading');
    }
  }

  try {
    const code = await generateAnimation({
      prompt,
      targetSelector: state.selectedLayerId ? `#${state.selectedLayerId}` : null,
      layerList: state.layers.map((l) => l.id),
      svgSnippet: state.svgString.slice(0, 6000),
      imageDataUrl,
      onStatus: (m) => setAiStatus(m, 'loading'),
    });
    gsapCode.value = code;
    applyGSAPCode(code);

    const preview = escapeChat(code.length > 280 ? code.slice(0, 280) + '…' : code);
    appendChat('bot', `
      Animation générée et appliquée ✨<br>
      <pre>${preview}</pre>
      <div class="code-actions">
        <button class="btn btn-secondary btn-sm" onclick="document.querySelector('[data-tab=code]').click()">Voir le code</button>
      </div>
    `);
    setAiStatus('Animation appliquée.', 'success');
  } catch (err) {
    console.error(err);
    appendChat('bot', `Erreur : ${escapeChat(err.message || 'Erreur IA')}`);
    setAiStatus(err.message || 'Erreur IA', 'error');
  } finally {
    showTyping(false);
    btnGenerate.disabled = false;
    aiPrompt.focus();
  }
}

function switchTab(name) {
  $$('.tab').forEach((t) => t.classList.toggle('active', t.dataset.tab === name));
  $$('.tab-content').forEach((c) => {
    c.classList.toggle('active', c.id === `tab-${name}`);
  });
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
  setStatus('Paramètres IA enregistrés');
}

const RECENT_KEY = 'sms_recent';
function saveRecentProject(name, svg) {
  try {
    let list = JSON.parse(localStorage.getItem(RECENT_KEY) || '[]');
    list = list.filter((p) => p.name !== name);
    list.unshift({ name: name || 'untitled', svg: svg.slice(0, 200000), ts: Date.now() });
    list = list.slice(0, 5);
    localStorage.setItem(RECENT_KEY, JSON.stringify(list));
  } catch (_) {}
}

function initEvents() {
  btnBrowse.addEventListener('click', (e) => { e.stopPropagation(); fileInput.click(); });
  dropZone.addEventListener('click', () => fileInput.click());
  fileInput.addEventListener('change', () => {
    const file = fileInput.files?.[0];
    if (!file) return;
    const reader = new FileReader();
    reader.onload = () => loadSVG(reader.result, file.name);
    reader.readAsText(file);
    fileInput.value = '';
  });
  ['dragenter', 'dragover'].forEach((ev) => {
    dropZone.addEventListener(ev, (e) => { e.preventDefault(); dropZone.classList.add('dragover'); });
  });
  ['dragleave', 'drop'].forEach((ev) => {
    dropZone.addEventListener(ev, (e) => { e.preventDefault(); dropZone.classList.remove('dragover'); });
  });
  dropZone.addEventListener('drop', (e) => {
    const file = e.dataTransfer?.files?.[0];
    if (file && (file.type.includes('svg') || file.name.endsWith('.svg'))) {
      const reader = new FileReader();
      reader.onload = () => loadSVG(reader.result, file.name);
      reader.readAsText(file);
    }
  });
  btnLoadPaste.addEventListener('click', () => {
    const raw = svgPaste.value.trim();
    if (raw) loadSVG(raw, 'pasted.svg');
  });
  btnClean.addEventListener('click', () => {
    if (!state.svgString) return;
    const cleaned = cleanSVG(state.svgString);
    loadSVG(cleaned, state.projectName);
    setStatus('SVG nettoyé');
  });
  $$('.tab').forEach((t) => {
    t.addEventListener('click', () => switchTab(t.dataset.tab));
  });
  btnPlay.addEventListener('click', togglePlay);
  btnRestart.addEventListener('click', () => {
    if (!state.timeline) return;
    state.timeline.restart();
    state.isPlaying = true;
    updatePlayUI();
  });
  btnLoop.addEventListener('click', () => {
    state.isLooping = !state.isLooping;
    if (state.timeline) state.timeline.repeat(state.isLooping ? -1 : 0);
    updatePlayUI();
  });
  scrubber.addEventListener('input', () => {
    if (!state.timeline) return;
    const progress = scrubber.value / 1000;
    state.timeline.progress(progress);
    state.timeline.pause();
    state.isPlaying = false;
    updatePlayUI();
    timeCurrent.textContent = formatTime(state.timeline.time());
  });
  speedSelect.addEventListener('change', () => {
    if (state.timeline) state.timeline.timeScale(parseFloat(speedSelect.value));
  });
  btnCapture.addEventListener('click', async () => {
    if (!state.svgElement) return;
    try {
      setStatus('Capture PNG…');
      const dataUrl = await captureSVGToPNG(state.svgElement, 2);
      state.lastPNG = dataUrl;
      const a = document.createElement('a');
      a.href = dataUrl;
      a.download = (state.projectName || 'capture').replace(/\.svg$/i, '') + '-capture.png';
      a.click();
      setStatus('PNG capturé et téléchargé');
      includePng.checked = true;
    } catch (e) {
      setStatus('Échec capture: ' + e.message);
    }
  });
  btnGenerate.addEventListener('click', handleGenerate);
  btnApplyCode.addEventListener('click', () => {
    const code = gsapCode.value.trim();
    if (code) applyGSAPCode(code);
  });
  btnClearCode.addEventListener('click', () => {
    gsapCode.value = '';
    killTimeline();
  });
  btnExport.addEventListener('click', () => {
    if (!state.svgString) {
      setStatus('Rien à exporter');
      return;
    }
    const code = gsapCode.value.trim();
    const html = buildStandaloneHTML(state.svgString, code, state.projectName || 'SVG Animation');
    const fname = (state.projectName || 'animation').replace(/\.svg$/i, '') + '-standalone.html';
    downloadFile(html, fname, 'text/html');
    setStatus('Export HTML téléchargé');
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
  document.addEventListener('keydown', (e) => {
    if (e.target === aiPrompt && e.key === 'Enter' && !e.shiftKey) {
      e.preventDefault();
      if (!btnGenerate.disabled) handleGenerate();
      return;
    }
    if (e.target.matches('textarea, input')) return;
    if (e.code === 'Space') {
      e.preventDefault();
      togglePlay();
    }
  });
}

function init() {
  initEvents();
  setStatus('Prêt — importez un SVG pour commencer');
}

init();
