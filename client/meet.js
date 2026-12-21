// This file is part of Moodle - https://moodle.org/
//
// Moodle is free software: you can redistribute it and/or modify
// it under the terms of the GNU General Public License as published by
// the Free Software Foundation, either version 3 of the License, or
// (at your option) any later version.
//
// Moodle is distributed in the hope that it will be useful,
// but WITHOUT ANY WARRANTY; without even the implied warranty of
// MERCHANTABILITY or FITNESS FOR A PARTICULAR PURPOSE.  See the
// GNU General Public License for more details.
//
// You should have received a copy of the GNU General Public License
// along with Moodle.  If not, see <https://www.gnu.org/licenses/>.

/**
 * AI Virtual Classroom browser client (shares its media, effects and tools with Virtual Meeting; synced to its release 2026-12-08.4).
 * Media: WebRTC to the Cloudflare Realtime SFU (via the Worker's authenticated proxy).
 * Signalling, chat, whiteboard, slides, polls, Q&A, notes and captions: one WebSocket to the room's Durable Object.
 *
 * Bandwidth savers built in (Cloudflare bills only data *delivered* to participants):
 * * Simulcast: cameras are sent in 2-3 qualities; each viewer pulls the smallest one that fits its tile.
 * * Only visible cameras are pulled (max N per person, teachers first); muted/off cameras are never pulled.
 * * Camera policy per room (everyone / teachers only / audio only) + spotlight for one student.
 * * Hidden browser tab or Data Saver = no incoming camera video at all.
 * * Opus mono + DTX (near-zero audio while silent), capped bitrates, low-fps screen share.
 * * Slides render locally from a PDF (bytes once, not a video stream); whiteboard is vector data.
 *
 * @copyright  2026 LMS Hosting Services
 * @license    https://www.gnu.org/copyleft/gpl.html GNU GPL v3 or later
 */
/* eslint-disable no-console */

import { LANGUAGES, REGIONS, findLang, searchLangs, suggested } from './languages.js';
import { T } from './strings.js';
import { callService } from './service.js';

const C = window.AIVC_CONFIG;
const W = C.worker.replace(/\/$/, '');
const ME = C.me;
const EMOJIS = ['👍', '👏', '❤️', '😂', '🎉', '😮', '🤔', '🙌', '🔥', '✅'];
const COLORS = ['#111111', '#e53935', '#1e88e5', '#43a047', '#fb8c00', '#8e24aa', '#ffffff'];

// ------------------------------------------------------------------ tiny DOM helpers
function h(tag, attrs, ...kids) {
  const e = document.createElement(tag);
  for (const [k, v] of Object.entries(attrs || {})) {
    if (v === null || v === undefined || v === false) continue;
    if (k === 'class') e.className = v;
    else if (k === 'style') e.style.cssText = v;
    else if (k.startsWith('on')) e.addEventListener(k.slice(2), v);
    else if (k === 'html') e.innerHTML = v;
    else e.setAttribute(k, v === true ? '' : v);
  }
  for (const k of kids.flat()) if (k !== null && k !== undefined && k !== false) e.append(k.nodeType ? k : document.createTextNode(String(k)));
  return e;
}
const $ = (s, el = document) => el.querySelector(s);
const esc = (s) => String(s).replace(/[&<>"']/g, (c) => ({ '&': '&amp;', '<': '&lt;', '>': '&gt;', '"': '&quot;', "'": '&#39;' }[c]));
const initials = (n) => String(n || '?').split(/\s+/).filter(Boolean).slice(0, 2).map((w) => w[0].toUpperCase()).join('');
const AVATAR_TONES = ['#2f6f5e', '#5b5fa8', '#a0573e', '#3f6f9a', '#7a5a8c', '#4f7a3a', '#8a6a2a', '#9a4a5e'];
const tone = (s) => AVATAR_TONES[[...String(s)].reduce((a, c) => (a * 31 + c.charCodeAt(0)) >>> 0, 7) % AVATAR_TONES.length];
const realPic = (url) => !!url && !/\/u\/f[123](\b|$)|\/theme\/image\.php\/[^/]+\/core\/\d+\/u\//.test(url);
const fmtTime = (ts) => new Date(ts).toLocaleTimeString([], { hour: '2-digit', minute: '2-digit' });
const rid = () => Math.random().toString(36).slice(2, 10) + Date.now().toString(36).slice(-4);
const sleep = (ms) => new Promise((r) => setTimeout(r, ms));
function download(name, text, type = 'text/markdown') {
  const a = h('a', { href: URL.createObjectURL(new Blob([text], { type })), download: name });
  document.body.append(a);
  a.click();
  setTimeout(() => { URL.revokeObjectURL(a.href); a.remove(); }, 1000);
}
function toast(msg, ms = 3500) {
  const t = h('div', { class: 'lm-toast' }, msg);
  $('#lm-toasts').append(t);
  setTimeout(() => t.classList.add('out'), ms);
  setTimeout(() => t.remove(), ms + 400);
}
const lsGet = (k) => { try { return localStorage.getItem('aivirtualclassroom:' + k); } catch (e) { return null; } };
const lsSet = (k, v) => { try { localStorage.setItem('aivirtualclassroom:' + k, v); } catch (e) { /* storage unavailable */ } };


// ------------------------------------------------------------------ icons (one consistent 24px line set)
const ICONS = {
  image: '<rect x="3.5" y="4.5" width="17" height="15" rx="2"/><circle cx="9" cy="9.5" r="1.6"/><path d="M4 18l5-5 3.5 3.5L15 14l5 4.5"/>',
  sun: '<circle cx="12" cy="12" r="4"/><path d="M12 2.5v2M12 19.5v2M4.6 4.6l1.4 1.4M18 18l1.4 1.4M2.5 12h2M19.5 12h2M4.6 19.4L6 18M18 6l1.4-1.4"/>',
  sparkles: '<path d="M12 3l1.8 4.7L18.5 9.5l-4.7 1.8L12 16l-1.8-4.7L5.5 9.5l4.7-1.8z"/><path d="M19 15l.8 2.2L22 18l-2.2.8L19 21l-.8-2.2L16 18l2.2-.8z"/>',
  mic: '<rect x="9" y="3" width="6" height="11" rx="3"/><path d="M5.5 11a6.5 6.5 0 0 0 13 0M12 17.5V21"/>',
  micOff: '<rect x="9" y="3" width="6" height="11" rx="3"/><path d="M5.5 11a6.5 6.5 0 0 0 13 0M12 17.5V21M3.5 3.5l17 17"/>',
  eye: '<path d="M2 12s3.6-7 10-7 10 7 10 7-3.6 7-10 7S2 12 2 12z"/><circle cx="12" cy="12" r="3"/>',
  play: '<path d="M7 4.5v15l12-7.5z"/>',
  coin: '<circle cx="12" cy="12" r="8.5"/><path d="M14.8 9.2c-.5-.9-1.6-1.4-2.8-1.4-1.6 0-2.8.8-2.8 2s1.2 1.7 2.8 2c1.7.3 2.9.9 2.9 2.2s-1.3 2.2-2.9 2.2c-1.3 0-2.4-.6-2.9-1.5M12 6v1.8M12 16.2V18"/>',
  vol: '<path d="M4 9.5h3.5L12 5.5v13l-4.5-4H4z"/><path d="M15.5 9a4 4 0 0 1 0 6M18 6.5a7.5 7.5 0 0 1 0 11"/>',
  volOff: '<path d="M4 9.5h3.5L12 5.5v13l-4.5-4H4z"/><path d="M16 9.5l5 5M21 9.5l-5 5"/>',
  up: '<path d="M6 15l6-6 6 6"/>',
  down: '<path d="M6 9l6 6 6-6"/>',
  quiz: '<rect x="4" y="3.5" width="16" height="17" rx="3"/><path d="M9.5 9.2a2.5 2.5 0 1 1 3.4 2.3c-.6.3-.9.8-.9 1.4v.4"/><circle cx="12" cy="16.6" r=".6" fill="currentColor"/>',
  plus: '<path d="M12 5v14M5 12h14"/>',
  cam: '<rect x="3" y="6" width="13" height="12" rx="2.5"/><path d="M16 10.5l5-3v9l-5-3"/>',
  camOff: '<rect x="3" y="6" width="13" height="12" rx="2.5"/><path d="M16 10.5l5-3v9l-5-3M3.5 3.5l17 17"/>',
  screen: '<rect x="3" y="4" width="18" height="12.5" rx="2"/><path d="M8.5 20.5h7M12 16.5v4M12 13V8M9.5 10.5L12 8l2.5 2.5"/>',
  hand: '<path d="M8 13V6.5a1.5 1.5 0 0 1 3 0V12m0-7V4.5a1.5 1.5 0 0 1 3 0V12m0-6a1.5 1.5 0 0 1 3 0v7.5a7.5 7.5 0 0 1-7.5 7.5h-.4a6.5 6.5 0 0 1-5.5-3l-1.4-2.6a1.6 1.6 0 0 1 2.7-1.7L8 15.5"/>',
  smile: '<circle cx="12" cy="12" r="9"/><path d="M8.5 14.5a4.5 4.5 0 0 0 7 0M9 9.5h.01M15 9.5h.01"/>',
  cc: '<rect x="3" y="5" width="18" height="14" rx="3"/><path d="M10.5 10.2a2.3 2.3 0 1 0 0 3.6M17 10.2a2.3 2.3 0 1 0 0 3.6"/>',
  present: '<rect x="3" y="4" width="18" height="12" rx="2"/><path d="M12 16v4.5M8.5 20.5h7M7.5 12l3-3 2 2 4-4"/>',
  grid: '<rect x="3.5" y="3.5" width="7.5" height="7.5" rx="2"/><rect x="13" y="3.5" width="7.5" height="7.5" rx="2"/><rect x="3.5" y="13" width="7.5" height="7.5" rx="2"/><rect x="13" y="13" width="7.5" height="7.5" rx="2"/>',
  speaker: '<rect x="3" y="3" width="18" height="12" rx="2"/><rect x="3" y="17.5" width="5" height="3.5" rx="1"/><rect x="9.5" y="17.5" width="5" height="3.5" rx="1"/><rect x="16" y="17.5" width="5" height="3.5" rx="1"/>',
  chat: '<path d="M20.5 14.5a2 2 0 0 1-2 2h-10l-5 4v-14a2 2 0 0 1 2-2h13a2 2 0 0 1 2 2z"/><path d="M8 9.5h8M8 12.5h5"/>',
  more: '<circle cx="5.5" cy="12" r="1.3" fill="currentColor"/><circle cx="12" cy="12" r="1.3" fill="currentColor"/><circle cx="18.5" cy="12" r="1.3" fill="currentColor"/>',
  leave: '<path d="M3.5 14.2c4.7-4.6 12.3-4.6 17 0l-1.7 2.2a1 1 0 0 1-1.3.3l-2.6-1.4a1 1 0 0 1-.5-.9v-1.8a10 10 0 0 0-4.8 0v1.8a1 1 0 0 1-.5.9l-2.6 1.4a1 1 0 0 1-1.3-.3z"/>',
  x: '<path d="M6.5 6.5l11 11M17.5 6.5l-11 11"/>',
  check: '<path d="M5 12.5l4.5 4.5L19 7.5"/>',
  search: '<circle cx="11" cy="11" r="6.5"/><path d="M20 20l-4.2-4.2"/>',
  back: '<path d="M14.5 5.5L8 12l6.5 6.5"/>',
  next: '<path d="M9.5 5.5L16 12l-6.5 6.5"/>',
  volume: '<path d="M4 9.5h3.5L12 5.5v13l-4.5-4H4z"/><path d="M15.5 9a4 4 0 0 1 0 6M18 6.5a7.5 7.5 0 0 1 0 11"/>',
  pen: '<path d="M4.5 19.5l4-1 10.5-10.5a2.1 2.1 0 0 0-3-3L5.5 15.5z"/><path d="M14.5 6.5l3 3"/>',
  marker: '<path d="M14 3.5l6.5 6.5-8 8H7v-5.5z"/><path d="M4 20.5h9"/>',
  eraser: '<path d="M9 20h11M5.6 15.4l8.8-8.8a2 2 0 0 1 2.8 0l1.2 1.2a2 2 0 0 1 0 2.8L11 18H8.2z"/>',
  undo: '<path d="M9 14L4 9l5-5"/><path d="M4 9h10.5a5.5 5.5 0 0 1 0 11H12"/>',
  trash: '<path d="M4.5 7h15M10 11v6M14 11v6M6.5 7l1 13h9l1-13M9.5 7V4.5h5V7"/>',
  download: '<path d="M12 4v11M7.5 10.5L12 15l4.5-4.5M5 20h14"/>',
  lock: '<rect x="5" y="11" width="14" height="9.5" rx="2"/><path d="M8.5 11V8a3.5 3.5 0 0 1 7 0v3"/>',
  users: '<circle cx="9" cy="8" r="3.5"/><path d="M2.5 20a6.5 6.5 0 0 1 13 0M16 4.6a3.5 3.5 0 0 1 0 6.8M21.5 20a6.5 6.5 0 0 0-4-6"/>',
  notes: '<path d="M6 3h8.5L19 7.5V21H6z"/><path d="M14 3v5h5M9 12.5h7M9 16.5h5"/>',
  question: '<circle cx="12" cy="12" r="9"/><path d="M9.6 9.4a2.5 2.5 0 1 1 3.4 2.4c-.6.3-1 .8-1 1.4v.6M12 16.8h.01"/>',
  poll: '<path d="M5 20V11M12 20V4.5M19 20v-6"/>',
  door: '<path d="M3.5 20.5h17M6.5 20.5V4.5a1 1 0 0 1 1-1h9a1 1 0 0 1 1 1v16"/><path d="M14 12.5h.01"/>',
  rec: '<circle cx="12" cy="12" r="8"/><circle cx="12" cy="12" r="4" fill="currentColor"/>',
  star: '<path d="M12 3.8l2.5 5.2 5.6.7-4.1 3.9 1 5.6-5-2.7-5 2.7 1-5.6-4.1-3.9 5.6-.7z"/>',
  eject: '<path d="M12 4l7.5 9h-15zM4.5 18.5h15"/>',
  blur: '<circle cx="12" cy="8.5" r="3.5"/><path d="M5 20a7 7 0 0 1 14 0"/><path d="M3 4h.01M3 8h.01M3 12h.01M21 4h.01M21 8h.01M21 12h.01"/>',
  feather: '<path d="M20 4c-6.5 0-12 4.5-12.5 12L4 20M8 16h6c4-2 6-6.5 6-12"/>',
  signal: '<path d="M5 19v-3M10 19v-6M15 19v-9M20 19V5"/>',
  link: '<path d="M10 14a4 4 0 0 0 5.7 0l3-3a4 4 0 0 0-5.7-5.7l-1 1M14 10a4 4 0 0 0-5.7 0l-3 3a4 4 0 0 0 5.7 5.7l1-1"/>',
  stop: '<rect x="6" y="6" width="12" height="12" rx="2.5"/>',
};
function icon(name) {
  const span = document.createElement('span');
  span.className = 'ico';
  span.setAttribute('aria-hidden', 'true');
  span.innerHTML = `<svg viewBox="0 0 24 24" fill="none" stroke="currentColor" stroke-width="1.75" stroke-linecap="round" stroke-linejoin="round">${ICONS[name] || ''}</svg>`;
  return span;
}

// ------------------------------------------------------------------ state
// ---------------------------------------------------------------- AI noise filter (RNNoise)
// Takes keyboards, fans, traffic, dogs and voices in the background out of what others hear. Runs on this device
// in an AudioWorklet (@sapphi-red/web-noise-suppressor 0.4.2, MIT, copied to /client/vendor/rnnoise).
// S.mic stays the raw microphone (mute, speaking ring, captions and recording use it); only the sent track is filtered.
// If anything fails, or the audio engine is suspended, the raw microphone is sent, so nobody is silenced by it.
// 3 Dec: speech gate (runs after the noise filter). Level per 128-sample block; the noise floor follows quiet moments fast
// and rises only 3 dB a second, so steady noise is learned but speech is not. Opens only for sound above floor + 9 dB
// (at least -58 dBFS) that lasts 16 ms (speech does, a key click does not); a 20 ms look-ahead keeps the start of each
// word. Holds 350 ms after the last sound, then fades to -22 dB over 120 ms (never silence).
const GATE_SRC = `class LmGate extends AudioWorkletProcessor {
  constructor() { super(); this.floor = -70; this.hold = 0; this.run = 0; this.g = 1; this.on = true;
    this.D = Math.round(0.02 * sampleRate); this.buf = new Float32Array(this.D); this.w = 0;
    this.port.onmessage = (e) => { if (e.data && typeof e.data.on === 'boolean') this.on = e.data.on; }; }
  process(inputs, outputs) {
    const i = inputs[0] && inputs[0][0], o = outputs[0] && outputs[0][0];
    if (!o) return true;
    const n = o.length; let s = 0; if (i) for (let k = 0; k < n; k++) s += i[k] * i[k];
    const db = 10 * Math.log10(s / n + 1e-12), dt = n / sampleRate;
    this.floor = db < this.floor ? this.floor + (db - this.floor) * 0.2 : this.floor + Math.min(db - this.floor, 3 * dt);
    const above = db > Math.max(this.floor + 9, -58);
    this.run = above ? this.run + dt : 0;
    if (this.run >= 0.016 || (above && this.hold > 0)) this.hold = 0.35; else this.hold -= dt;
    const target = !this.on || this.hold > 0 ? 1 : 0.08;
    const c = target > this.g ? 1 - Math.exp(-1 / (0.003 * sampleRate)) : 1 - Math.exp(-1 / (0.12 * sampleRate));
    let g = this.g, w = this.w; const b = this.buf, D = this.D;
    for (let k = 0; k < n; k++) { const v = i ? i[k] : 0; const d = b[w]; b[w] = v; w = w + 1 === D ? 0 : w + 1; g += (target - g) * c; o[k] = d * g; }
    this.g = g; this.w = w;
    return true;
  }
}
registerProcessor('lm-gate', LmGate);`;
const NS_BASE = C.pdfjs + 'rnnoise/'; // the plugin's client/vendor/rnnoise/
const Denoise = {
  ac: null, wasm: null, src: null, node: null, gate: null, dest: null, raw: null, status: 'starting', waitHooked: false,
  // 3 Dec: what the Sound menu shows, so nobody has to guess whether the filter is really working.
  // The Sound menu shows the status in the person's language (the English codes stay in the console).
  statusText() {
    const st = String(this.status || '');
    if (st.indexOf('failed: ') === 0) return T('js_nsstatus_failed', st.slice(8));
    const k = { 'on': 'on', 'on (without speech gate)': 'ongate', 'off': 'off', 'no microphone': 'nomic',
      'not available in this browser': 'unsupported', 'waiting: click anywhere to start it': 'waiting', 'starting': 'starting' }[st];
    return k ? T('js_nsstatus_' + k) : st;
  },
  say(s) { if (this.status !== s) { this.status = s; console.info('noise filter:', s); try { if (S.room) renderBar(); } catch (e) { /* not in a meeting yet */ } } },
  // The browser keeps audio engines paused until the person clicks or types; start it on the next one.
  waitForGesture() {
    if (this.waitHooked) return;
    this.waitHooked = true;
    const go = () => { window.removeEventListener('pointerdown', go, true); window.removeEventListener('keydown', go, true); this.waitHooked = false;
      if (this.ac) this.ac.resume().then(() => this.apply()).catch(() => {}); };
    window.addEventListener('pointerdown', go, true); window.addEventListener('keydown', go, true);
  },
  async ensure() {
    if (this.wasm) return true;
    if (!window.AudioWorkletNode || !window.WebAssembly) return false;
    const simd = WebAssembly.validate(new Uint8Array([0, 97, 115, 109, 1, 0, 0, 0, 1, 5, 1, 96, 0, 1, 123, 3, 2, 1, 0, 10, 10, 1, 8, 0, 65, 0, 253, 15, 253, 98, 11]));
    const r = await fetch(NS_BASE + (simd ? 'rnnoise_simd.wasm' : 'rnnoise.wasm'));
    if (!r.ok) throw new Error('rnnoise ' + r.status);
    const wasm = await r.arrayBuffer();
    const ac = new (window.AudioContext || window.webkitAudioContext)({ sampleRate: 48000 });
    await ac.audioWorklet.addModule(NS_BASE + 'workletProcessor.js');
    try { const u = URL.createObjectURL(new Blob([GATE_SRC], { type: 'text/javascript' })); await ac.audioWorklet.addModule(u); this.gateOk = true; } catch (e) { console.warn('speech gate', e); }
    ac.onstatechange = () => { if (this.node || ac.state === 'running') this.apply(); };
    this.ac = ac; this.wasm = wasm;
    return true;
  },
  // The track to send for this microphone track.
  async track(raw) {
    this.raw = raw;
    if (!raw || !S.noiseSuppression) { this.detach(); this.say(raw ? 'off' : 'no microphone'); return raw; }
    try {
      if (!(await this.ensure())) { this.say('not available in this browser'); return raw; }
      if (this.ac.state !== 'running') await this.ac.resume().catch(() => {});
      if (this.ac.state !== 'running') { this.say('waiting: click anywhere to start it'); this.waitForGesture(); }
      this.detach();
      this.src = this.ac.createMediaStreamSource(new MediaStream([raw]));
      this.node = new AudioWorkletNode(this.ac, '@sapphi-red/web-noise-suppressor/rnnoise', { processorOptions: { maxChannels: 1, wasmBinary: this.wasm } });
      this.dest = this.dest || this.ac.createMediaStreamDestination();
      this.gate = this.gateOk ? new AudioWorkletNode(this.ac, 'lm-gate') : null;
      if (this.gate) this.src.connect(this.node).connect(this.gate).connect(this.dest); else this.src.connect(this.node).connect(this.dest);
      if (this.ac.state === 'running') { this.say(this.gate ? 'on' : 'on (without speech gate)'); return this.dest.stream.getAudioTracks()[0]; }
      return raw;
    } catch (e) { console.warn('noise filter', e); this.detach(); this.say('failed: ' + (e && e.message || e)); return raw; }
  },
  detach() {
    try { if (this.src) this.src.disconnect(); } catch (e) { /* gone */ }
    try { if (this.node) { this.node.port.postMessage('destroy'); this.node.disconnect(); } } catch (e) { /* gone */ }
    try { if (this.gate) this.gate.disconnect(); } catch (e) { /* gone */ }
    this.src = null; this.node = null; this.gate = null;
  },
  // Pick again what is sent (filter switched on or off, or the audio engine stopped or started).
  async apply() {
    if (!S.audioTx || !this.raw || this.raw.readyState === 'ended') return;
    const t = await this.track(this.raw);
    await S.audioTx.sender.replaceTrack(t).catch(() => {});
  },
};

// ---------------------------------------------------------------- connection details (2026-11-26.3)
// Round trip, jitter, loss, freezes, connection type and video server for this person, from the stats loop (every 4 s).
// "Post to chat" sends a one-line summary so the host can see it. Also lowers the quality of the video this person
// receives one step after 8 s of shaky connection (2%+ loss or freezes), and raises it again after 32 s of clean connection.
const Net = {
  last: null, cur: null, hist: [], el: null, bad: 0, good: 0, cap: null, told: false,
  sample(st) {
    const byId = new Map(); st.forEach((r) => byId.set(r.id, r));
    let pair = null;
    st.forEach((r) => { if (r.type === 'transport' && r.selectedCandidatePairId && byId.get(r.selectedCandidatePairId)) pair = byId.get(r.selectedCandidatePairId); });
    if (!pair) st.forEach((r) => { if (r.type === 'candidate-pair' && r.nominated && r.state === 'succeeded' && (!pair || (r.bytesReceived || 0) > (pair.bytesReceived || 0))) pair = r; });
    const lc = pair ? byId.get(pair.localCandidateId) : null;
    const c = {
      t: Date.now(), rtt: pair && pair.currentRoundTripTime != null ? Math.round(pair.currentRoundTripTime * 1000) : null,
      upCap: pair && pair.availableOutgoingBitrate ? pair.availableOutgoingBitrate : null,
      type: lc ? lc.candidateType : null, proto: lc ? (lc.relayProtocol || lc.protocol) : null,
      recv: 0, lost: 0, arecv: 0, alost: 0, jit: [], frz: 0, fps: [], upLoss: null, limit: null, upH: 0, upFps: 0,
    };
    st.forEach((r) => {
      if (r.type === 'inbound-rtp' && r.kind === 'video') {
        c.recv += r.packetsReceived || 0; c.lost += Math.max(0, r.packetsLost || 0); c.frz += r.freezeCount || 0;
        if (r.jitter != null && r.packetsReceived) c.jit.push(r.jitter * 1000);
        if (r.framesPerSecond) c.fps.push(r.framesPerSecond);
      } else if (r.type === 'inbound-rtp' && r.kind === 'audio') {
        c.arecv += r.packetsReceived || 0; c.alost += Math.max(0, r.packetsLost || 0);
      } else if (r.type === 'remote-inbound-rtp' && r.kind === 'video' && r.fractionLost != null) {
        c.upLoss = Math.max(c.upLoss || 0, r.fractionLost);
      } else if (r.type === 'outbound-rtp' && r.kind === 'video') {
        if ((r.frameHeight || 0) > c.upH) { c.upH = r.frameHeight; c.upFps = Math.round(r.framesPerSecond || 0); }
        c.upFpsMax = Math.max(c.upFpsMax || 0, Math.round(r.framesPerSecond || 0));
        if (r.qualityLimitationReason && r.qualityLimitationReason !== 'none') c.limit = r.qualityLimitationReason;
      }
    });
    const p = this.last; this.last = c;
    if (!p) return this.render();
    const dRecv = c.recv - p.recv, dLost = Math.max(0, c.lost - p.lost);
    const dA = c.arecv - p.arecv, dAL = Math.max(0, c.alost - p.alost);
    const avg = (a) => a.length ? Math.round(a.reduce((x, y) => x + y, 0) / a.length) : null;
    const cur = {
      t: c.t, rtt: c.rtt, type: c.type, proto: c.proto, upCap: c.upCap, upLoss: c.upLoss, limit: c.limit, upH: c.upH, upFps: c.upFps,
      video: dRecv > 30,
      loss: dRecv + dLost > 30 ? dLost / (dRecv + dLost) : null,
      aloss: dA + dAL > 30 ? dAL / (dA + dAL) : null,
      jit: avg(c.jit), fps: avg(c.fps), frz: Math.max(0, c.frz - p.frz), upFpsMax: c.upFpsMax || 0,
      fxFps: Math.round(((Blur.drawn || 0) - (this.lastDrawn || 0)) / Math.max(1, (c.t - p.t) / 1000)),
    };
    this.lastDrawn = Blur.drawn || 0;
    this.hist.push(cur); if (this.hist.length > 15) this.hist.shift();
    this.cur = cur;
    this.adapt(cur);
    this.fxWatch(cur);
    this.camWatch(cur);
    this.qualityWatch(cur);
    this.render();
  },
  // Freezes over the last minute.
  minute() {
    const h = this.hist.filter((x) => Date.now() - x.t < 61000);
    return { frz: h.reduce((a, x) => a + x.frz, 0) };
  },
  rating() {
    const c = this.cur; if (!c) return null;
    const m = this.minute(); const loss = Math.max(c.loss || 0, c.aloss || 0, c.upLoss || 0);
    const netBad = loss >= 0.005 || (c.jit || 0) > 60; // freezes only count against this connection when it is losing packets
    if (loss > 0.05 || (c.rtt || 0) > 400 || (netBad && m.frz >= 3)) return 'poor';
    if (loss > 0.015 || (c.rtt || 0) > 250 || (c.jit || 0) > 40 || (netBad && m.frz >= 1)) return 'fair';
    return 'good';
  },
  adapt(c) {
    if (S.dataSaver || !c.video) { this.bad = 0; return; }
    // Freezes with no loss and normal jitter come from the sender's camera or computer, not this connection.
    const netFrz = c.frz > 0 && ((c.loss || 0) >= 0.005 || (c.jit || 0) > 60);
    const shaky = (c.loss || 0) >= 0.02 || netFrz || ((c.rtt || 0) > 350 && (c.loss || 0) >= 0.01);
    if (shaky) { this.bad++; this.good = 0; } else { this.good++; this.bad = 0; }
    let next = this.cap;
    if (this.bad >= 2 && this.cap !== 'q') { next = this.cap === 'h' ? 'q' : 'h'; this.bad = 0; }
    else if (this.good >= 8 && this.cap) { next = this.cap === 'q' ? 'h' : null; this.good = 0; }
    if (next === this.cap) return;
    const rank = (x) => (x === 'q' ? 0 : x === 'h' ? 1 : 2);
    const lower = rank(next) < rank(this.cap);
    this.cap = next;
    if (lower && !this.told) { this.told = true; toast(T('js_netlowered'), 7000); }
    Promise.resolve(reconcile()).catch(() => {});
  },
  // Is the browser drawing without the graphics card (Chrome's graphics acceleration off, or a blocked driver)?
  // Camera effects then run about 20x slower: measured 1 fps sent with Blur on such a PC (26 Nov).
  softwareGl() {
    if (this._soft != null) return this._soft;
    try {
      const gl = document.createElement('canvas').getContext('webgl', { failIfMajorPerformanceCaveat: true });
      if (!gl) { this._soft = !!document.createElement('canvas').getContext('webgl'); return this._soft; }
      const e = gl.getExtension('WEBGL_debug_renderer_info');
      const r = e ? String(gl.getParameter(e.UNMASKED_RENDERER_WEBGL)) : '';
      this._soft = /swiftshader|llvmpipe|softpipe|software|basic render/i.test(r);
      this._gpu = r.replace(/^ANGLE \(/, '').replace(/\)$/, '').replace(/ \(0x[0-9a-f]+\)/gi, '').replace(/ Direct3D.*$/, '').slice(0, 70);
      const lose = gl.getExtension('WEBGL_lose_context'); if (lose) lose.loseContext();
    } catch (e) { this._soft = false; }
    return this._soft;
  },
  // Webcams that deliver only ~10 fps at 720p (Manila, 26 Nov: "sending 720p 10 fps" with nothing holding it back):
  // ask once for 360p at 30 fps instead, which most laptop cameras can do. Not while effects are on.
  camWatch(c) {
    const raw = S.camRaw;
    const fxOn = !!(S.look || S.smooth || (S.bg && S.bg !== 'none'));
    if (!raw || raw.readyState !== 'live' || raw.__fpsRescue || fxOn || S.camQ !== 'auto' || !c.upFpsMax || c.limit || !raw.applyConstraints) { this.slowCam = 0; return; }
    const st = raw.getSettings ? raw.getSettings() : {};
    this.slowCam = c.upFpsMax < 15 && (st.height || 0) >= 600 ? (this.slowCam || 0) + 1 : 0;
    if (this.slowCam < 3) return;
    raw.__fpsRescue = true;
    raw.applyConstraints({ width: { ideal: 640 }, height: { ideal: 360 }, frameRate: { ideal: 30 } }).then(() => setCamTier(1)).catch(() => {});
  },
  // A chosen Video quality this computer can't keep up with (8 Dec, Abril: 4K camera on Intel HD 4600, "sending
  // 720p 1 fps", then "1440p 14 fps", both held back by the computer): below 15 fps for 12 s, held back by the computer, no effects on (fxWatch
  // handles those) -> one step down (4K -> 1080p -> 720p -> Auto), for this class only; the saved choice stays.
  qualityWatch(c) {
    const fxOn = !FxSafe.off && !!(S.look || S.smooth || (S.bg && S.bg !== 'none'));
    if (S.camQ === 'auto' || fxOn || !S.camOn || !c.upFpsMax || Date.now() - (S.camOpenedAt || 0) < 15000) { this.slowQ = 0; return; }
    this.slowQ = c.upFpsMax < 15 && c.limit === 'cpu' ? (this.slowQ || 0) + 1 : 0;
    if (this.slowQ < 3) return;
    this.slowQ = 0;
    const next = { 2160: '1080', 1080: '720', 720: 'auto' }[S.camQ];
    const fps = c.upFpsMax;
    setCamQuality(next, { save: false, why: T('js_camqstepdown', { fps, from: CAM_Q[S.camQ].label, to: next === 'auto' ? T('js_camqautoshort') : CAM_Q[next].label }) });
  },
  // Effects on, but the video sent is below 8 fps for 12 s: turn them off and say why, so the meeting stays watchable.
  // Frames the camera itself delivers per second (Chrome's track stats), or null where the browser can't tell.
  camFps(t) {
    let n = null;
    try { const tr = S.camRaw; if (tr && tr.stats && tr.stats.totalFrames != null) n = tr.stats.totalFrames; } catch (e) { /* not supported */ }
    const p = this._camN;
    this._camN = n == null ? null : { n, t };
    return p && n != null && n >= p.n && t > p.t ? Math.round((n - p.n) * 1000 / (t - p.t)) : null;
  },
  // 30 Nov: this used to switch every effect off (and save Background = None for next time) whenever the video sent
  // fell under 8 fps for 12 s, whatever the cause. A slow upload, or a webcam that gives few frames in dim light, also
  // does that, so Blur and pictures "stopped working" for people whose computers ran them fine. Now it acts only when
  // the effects are the cause (not held back by the connection, the camera itself delivers enough frames, and Blur
  // draws few), first drops Studio look and Smooth skin and keeps the background, and never saves the change.
  fxWatch(c) {
    const fxOn = !FxSafe.off && !!(S.look || S.smooth || (S.bg && S.bg !== 'none'));
    const camFps = this.camFps(c.t);
    if (!fxOn || !c.upFpsMax || Date.now() - (S.fxBuiltAt || 0) < 15000) { this.slowFx = 0; return; }
    const bgOn = !!(S.bg && S.bg !== 'none' && Blur.video);
    const effectsSlow = c.upFpsMax < 8 && c.limit !== 'bandwidth' && (camFps == null || camFps >= 14) && (!bgOn || c.fxFps < 10);
    this.slowFx = effectsSlow ? (this.slowFx || 0) + 1 : 0;
    if (this.slowFx < 3) return;
    this.slowFx = 0;
    const fps = c.upFpsMax;
    if (bgOn && (S.look || S.smooth)) {
      try { if (S.look) setLook(false); if (S.smooth) setSmooth(false); } catch (e) { /* already off */ }
      toast(T('js_fxlooksoff', fps), 10000);
      return;
    }
    if (S.bg && S.bg !== 'none') {
      try { if (S.look) setLook(false); if (S.smooth) setSmooth(false); } catch (e) { /* already off */ }
      FxSafe.ask(T('js_fxslowask', fps));
      return;
    }
    try { if (S.look) setLook(false); if (S.smooth) setSmooth(false); } catch (e) { /* effects already off */ }
    toast(this.softwareGl()
      ? T('js_fxoffsoftware', fps)
      : T('js_fxoffslow', fps), 14000);
  },
  // Blur's own numbers: frames drawn per second, average time per frame, detail level (1 = best of 4), GPU or CPU model.
  blurText() {
    if (!S.bg || S.bg === 'none' || !this.cur) return '';
    return this.cur.fxFps + ' fps drawn' + (Blur.ms != null ? ', ' + Math.round(Blur.ms) + ' ms per frame, level ' + ((Blur.lvl || 0) + 1) + ' of ' + (Blur.levels || 4) + (Blur.cpuNow ? ', CPU model' : '') : '');
  },
  server() {
    const sid = String(S.sid || ''); const i = sid.indexOf('--');
    return i > 0 ? T('js_netserverlms', sid.slice(0, i)) : sid ? T('js_netservercf') : '–';
  },
  conn() {
    const c = this.cur || this.last; if (!c || !c.type) return '–';
    const pr = (c.proto || '').toUpperCase();
    return (c.type === 'relay' ? T('js_netrelay') : T('js_netdirect')) + (pr ? ' (' + pr + ')' : '');
  },
  pct(x) { return x == null ? '–' : (x * 100).toFixed(x < 0.1 ? 1 : 0) + '%'; },
  rows() {
    const c = this.cur, m = this.minute();
    const held = { bandwidth: T('js_netbyconnection'), cpu: T('js_netbycomputer') };
    const sent = c.upH ? c.upH + 'p, ' + c.upFps + ' fps' + (c.limit ? ' (' + T('js_netheldback', held[c.limit] || c.limit) + ')' : '') : T('js_netcameraoff');
    return [
      [T('js_netrtt'), c.rtt != null ? c.rtt + ' ms' : '–'],
      [T('js_netjitter'), c.jit != null ? c.jit + ' ms' : '–'],
      [T('js_netlossvideo'), c.video ? this.pct(c.loss) : T('js_netnovideo')],
      [T('js_netlosssound'), this.pct(c.aloss)],
      [T('js_netlossup'), this.pct(c.upLoss)],
      [T('js_netfreezes'), String(m.frz)],
      [T('js_netvideoin'), c.fps != null ? c.fps + ' fps' : '–'],
      [T('js_netvideoout'), sent],
      [T('js_netupload'), c.upCap ? (c.upCap / 1e6).toFixed(1) + ' Mbps' : '–'],
      [T('js_netconnection'), this.conn()],
      [T('js_netserver'), this.server()],
      [T('js_netgraphics'), this.softwareGl() ? T('js_netsoftwaregl') : (this._gpu || T('js_netgraphicscard'))],
      [T('js_netblur'), this.blurText() || T('js_off')],
    ];
  },
  summary() {
    const r = this.rating(); if (!r) return '';
    const c = this.cur, m = this.minute(), ua = navigator.userAgent;
    const br = /Edg\//.test(ua) ? 'Edge' : /Chrome\//.test(ua) ? 'Chrome' : /Firefox\//.test(ua) ? 'Firefox' : /Safari\//.test(ua) ? 'Safari' : 'browser';
    const os = /Windows/.test(ua) ? 'Windows' : /iPhone|iPad/.test(ua) ? 'iOS' : /Android/.test(ua) ? 'Android' : /Mac OS/.test(ua) ? 'Mac' : /Linux/.test(ua) ? 'Linux' : '';
    return '📶 Connection check: ' + r.toUpperCase() + ' · round trip ' + (c.rtt != null ? c.rtt + ' ms' : '–') + ' · jitter ' + (c.jit != null ? c.jit + ' ms' : '–')
      + ' · loss in ' + this.pct(c.loss) + ' video, ' + this.pct(c.aloss) + ' sound · loss out ' + this.pct(c.upLoss) + ' · sending ' + (c.upH ? c.upH + 'p ' + c.upFps + ' fps' + (c.limit ? ' (held back by ' + ({ bandwidth: 'connection', cpu: 'computer' }[c.limit] || c.limit) + ')' : '') : 'no video') + (S.bg && S.bg !== 'none' ? ' · effect: ' + (S.bg === 'blur' ? 'blur' : 'background picture') : '') + ' · ' + m.frz + ' freezes in last min · '
      + this.conn() + ' · ' + this.server() + (this.cap ? ' · quality lowered to ' + (this.cap === 'q' ? 'low' : 'medium') : '') + ' · ' + br + (os ? ' on ' + os : '') + (this.softwareGl() ? ', graphics: software only' : (this._gpu ? ', ' + this._gpu : '')) + (S.camRaw && S.camRaw.__fpsRescue ? ' · camera set to 360p for smoother video' : '') + (this.blurText() ? ' · blur: ' + this.blurText() : '');
  },
  open() {
    if (this.el) return this.close();
    this.el = h('div', { class: 'lm-conn', role: 'dialog', 'aria-label': T('js_connectiondetails') });
    document.body.append(this.el); this.render();
  },
  close() { if (this.el) this.el.remove(); this.el = null; },
  render() {
    if (!this.el) return;
    const r = this.rating(), LBL = { good: T('js_netgood'), fair: T('js_netfair'), poor: T('js_netpoor') };
    const head = h('div', { class: 'hd' }, h('b', {}, T('js_connectiondetails')), h('button', { class: 'x', title: T('js_close'), 'aria-label': T('js_close'), onclick: () => this.close() }, '×'));
    if (!r) return this.el.replaceChildren(head, h('p', { class: 'note' }, T('js_netmeasuring')));
    this.el.replaceChildren(head,
      h('span', { class: 'q ' + r }, LBL[r]),
      h('dl', {}, ...this.rows().flatMap(([k, v]) => [h('dt', {}, k), h('dd', {}, v)])),
      this.cap ? h('p', { class: 'note' }, this.cap === 'q' ? T('js_netcaplow') : T('js_netcapmedium')) : '',
      h('p', { class: 'note' }, T('js_netupdates')),
      h('div', { class: 'row' },
        h('button', { class: 'lm-primary', onclick: () => { const s = this.summary(); if (s) { send({ t: 'chat', text: s }); toast(T('js_postedtochat')); } } }, T('js_posttochat')),
        h('button', { class: 'sec', onclick: () => { const s = this.summary(); if (s && navigator.clipboard) navigator.clipboard.writeText(s).then(() => toast(T('js_copied'))).catch(() => {}); } }, T('js_copy'))));
  },
};

// Smooth skin and Studio look are hidden: on many computers they made video lag badly (2026-11-26.2).
const HIDE_LOOKS = false; // shown again for testing at Jamie's request (26 Nov); both still start off for everyone

const S = {
  ws: null, cid: null, joined: false, left: false, ended: false, welcomed: false,
  participants: new Map(), // cid -> p
  room: null, // current room state {key, name, stage, boards, pres, poll, notes, policy, qa, tx}
  bo: { active: false, rooms: {} }, rec: { on: false }, locked: false, lobby: [],
  chat: [], unread: 0,
  pc: null, sid: null, iceServers: null,
  mic: null, cam: null, camRaw: null, screen: null, // local tracks
  audioTx: null, videoTx: null, screenTx: null, // transceivers
  micOn: lsGet('mic') !== '0', camOn: lsGet('cam') === '1', blur: lsGet('blur') === '1', bg: lsGet('bg') || (lsGet('blur') === '1' ? 'blur' : 'none'), smooth: false, look: false,
  blurAmt: Math.max(0, Math.min(1, parseFloat(lsGet('blurAmt') || '0.9'))),
  lookBright: Math.max(0, Math.min(1, parseFloat(lsGet('lookBright') || '0.5'))),
  lookZoom: Math.max(0, Math.min(1, parseFloat(lsGet('lookZoom2') || '0'))),
  noiseSuppression: lsGet('ns') !== '0', dataSaver: lsGet('ds2') === '1', camQ: ['720', '1080', '2160'].includes(lsGet('camQ')) && +lsGet('camQ') <= camQMax() ? lsGet('camQ') : 'auto', camTier: 1, camGot: 0, camReal: new Map(), micId: lsGet('micId') || '', camId: lsGet('camId') || '', spkId: lsGet('spkId') || '', devs: { mic: [], cam: [], spk: [] },
  view: 'auto', hand: false, handCount: 0, tab: 'chat',
  pulls: new Map(), // key -> {sid,name,cid,kind,mid,track,tr,rid}
  speaking: new Map(), lastSpoke: new Map(),
  hidden: false, hiddenTimer: null,
  stats: { rx: 0, tx: 0, rxRate: 0, txRate: 0, last: null },
  captions: new Map(), ccOn: false, recog: null,
  notesV: 0, notesText: '',
  boardTool: { tool: 'pen', color: '#e53935', width: 4 },
};

// ------------------------------------------------------------------ signalling
function send(msg) {
  if (S.ws && S.ws.readyState === 1) S.ws.send(JSON.stringify(msg));
}

// ------------------------------------------------------------------ join token renewal
// Join tokens last an hour. Moodle renews them every 15 minutes while the class is open and checks access each
// time, so someone who is unenrolled, loses the teacher role, or whose guest link was replaced cannot rejoin or
// keep using the class services for long. Reconnects keep the token the connection was made with while it is
// still valid, so the service recognises the same person coming back and drops their old connection.
const Token = {
  lost: false,
  ws: null,
  exp(token) {
    try {
      const p = String(token || '').split('.')[1].replace(/-/g, '+').replace(/_/g, '/');
      return Number(JSON.parse(atob(p)).exp) || 0;
    } catch (e) {
      return 0;
    }
  },
  fresh(token, margin = 60) {
    return Token.exp(token) > Date.now() / 1000 + margin;
  },
  async renew() {
    if (Token.lost || S.left || S.ended) return;
    if (!ME.guest) {
      // Moodle users renew through the plugin's External Service; access is checked again each time.
      if (!C.serviceUrl) return;
      try {
        const j = await callService('mod_aivirtualclassroom_renew_token', { cmid: C.cmid });
        if (j.status === 'ok' && j.token) C.token = j.token;
        else if (j.status === 'access') Token.lost = true;
      } catch (e) {
        // A lapsed login or a moment offline is not a loss of access: try again at the next renewal or reconnect.
      }
      return;
    }
    // Guests have no Moodle session: their invite link renews the token (guest.php checks the link each time).
    if (!C.tokenUrl) return;
    const body = new URLSearchParams();
    body.set('uid', ME.uid);
    body.set('name', ME.name);
    try {
      const r = await fetch(C.tokenUrl, { method: 'POST', credentials: 'same-origin', body });
      const j = await r.json().catch(() => ({}));
      if (r.ok && j.token) C.token = j.token;
      else if (r.status === 403) Token.lost = true;
    } catch (e) {
      // Offline for a moment: try again at the next renewal or reconnect.
    }
  },
  /** The token to (re)connect with. */
  async forSocket() {
    if (Token.fresh(Token.ws)) return Token.ws;
    if (!Token.fresh(C.token)) await Token.renew();
    Token.ws = C.token;
    return Token.ws;
  },
};
setInterval(() => Token.renew(), 15 * 60 * 1000);

async function connect() {
  const token = Token.lost ? '' : await Token.forSocket();
  if (Token.lost) {
    S.ended = true;
    return overlay(T('js_accessended'), T('js_accessendedtext'), true);
  }
  const ws = new WebSocket(W.replace(/^http/, 'ws') + '/ws?token=' + encodeURIComponent(token));
  S.ws = ws;
  ws.onmessage = (e) => {
    try {
      onMessage(JSON.parse(e.data));
    } catch (err) {
      console.error(err);
    }
  };
  ws.onclose = (e) => {
    if (S.left || S.ended || e.code === 4003) return;
    setStatus(T('js_reconnecting'));
    setTimeout(connect, 1500 + Math.random() * 1500);
  };
  ws.onopen = () => setStatus('');
}
setInterval(() => send({ t: 'ping' }), 25000);

function me() {
  return S.participants.get(S.cid);
}
function isMod() {
  return !!ME.mod;
}
function pol() {
  return (S.room && S.room.policy) || { video: C.videoPolicy || 'teachers' };
}
function roomPeers() {
  const key = S.room ? S.room.key : 'main';
  return [...S.participants.values()].filter((p) => p.room === key);
}

async function onMessage(m) {
  switch (m.t) {
    case 'waiting':
      return overlay(T('js_waitingroom'), T('js_pleasewaitateacherwillletyouin'), false);
    case 'denied':
      S.ended = true;
      return overlay(T('js_notadmitted'), T('js_ateacherdidnotadmityoutothis'), true);
    case 'kicked':
      S.ended = true;
      cleanup();
      return overlay(T('js_removedfrommeeting'), T('js_ateacherremovedyoufromthis'), true);
    case 'full':
      S.ended = true;
      return overlay(T('js_classisfull'), m.message || T('js_thisclasshasreachedthestudent'), true);
    case 'plan':
      if (m.allow === false && !S.cid) {
        S.ended = true;
        return overlay(T('js_liveclassespaused'), m.message || T('js_aivirtualclassroomispausedfor'), true);
      }
      S.plan = m;
      if (isMod() && m.message) toast('ℹ️ ' + m.message, 12000);
      return;
    case 'locked':
      if (m.on === undefined) {
        S.ended = true;
        return overlay(T('js_meetinglocked'), T('js_thismeetingislockedaskyour'), true);
      }
      S.locked = m.on;
      toast(m.on ? '🔒 ' + T('js_lockedthemeeting', m.by) : '🔓 ' + T('js_unlockedthemeeting', m.by));
      return renderTop();
    case 'welcome': {
      overlay(null);
      S.cid = m.self.cid;
      S.participants = new Map(m.participants.map((p) => [p.cid, p]));
      S.participants.set(m.self.cid, m.self);
      S.bo = m.bo;
      S.rec = m.rec;
      S.locked = !!m.locked;
      S.chat = m.chat || [];
      setRoom(m.room);
      if (S.ccOn) CC.save();
      if (lsGet('anon') === '1' && !ME.mod) send({ t: 'slateanon', on: true });
      if (lsGet('dname')) send({ t: 'rename', name: lsGet('dname') });
      if (!S.welcomed) {
        S.welcomed = true;
        // 3 Dec: like Google Meet, join muted when 5 or more others are already here (hosts and co-hosts excepted).
        const here = m.participants.filter((p) => p.cid !== m.self.cid && (!p.room || !m.room || p.room === m.room.key)).length;
        if (S.micOn && here >= 5 && !ME.mod) { S.micOn = false; toast(T('js_joinedmuted', here), 8000); }
        renderAll();
        try {
          await startMedia();
        } catch (e) {
          console.error(e);
          setStatus(T('js_audiovideounavailable'));
          toast('⚠️ Audio/video could not connect (' + e.message + '). Chat, whiteboard, slides and notes still work. Try reloading.', 9000);
        }
      } else {
        announceTracks();
      }
      renderAll();
      return;
    }
    case 'join':
      S.participants.set(m.p.cid, m.p);
      if (isMod() && m.p.room === S.room.key && S.participants.size < 30) toast(`${m.p.name} joined`);
      return renderAll();
    case 'leave':
      S.participants.delete(m.cid);
      return renderAll();
    case 'update':
      S.participants.set(m.p.cid, m.p);
      if (m.p.cid === S.cid) ME.name = m.p.name;
      return renderAll();
    case 'rooms': {
      const mine = m.map[S.cid];
      for (const [cid, room] of Object.entries(m.map)) {
        const p = S.participants.get(cid);
        if (p) p.room = room;
      }
      if (mine && S.room && mine !== S.room.key) toast(T('js_movingto', roomLabel(mine)));
      return renderAll();
    }
    case 'roomstate':
      setRoom(m.room);
      S.chat = m.chat || [];
      toast(T('js_youarenowin', m.room.name));
      return renderAll();
    case 'bo':
      S.bo = m.bo;
      if (!m.bo.active) toast(T('js_breakoutroomsclosedbacktothe'));
      return renderAll();
    case 'chat':
      S.chat.push(m);
      if (S.tab !== 'chat' || !panelOpen()) S.unread++;
      if (m.announce) toast(`📣 ${m.name}: ${m.text}`, 8000);
      else if (m.dm && m.cid !== S.cid) toast('✉️ ' + T('js_privatemessagefrom', m.name));
      return renderSide(), renderBar();
    case 'hand': {
      const p = S.participants.get(m.cid);
      const wasUp = !!(p && p.hand);
      if (p) p.hand = m.up;
      if (m.up && !wasUp && p && m.cid !== S.cid) handSound();
      if (m.cid === S.cid) S.hand = m.up;
      if (m.up && isMod() && p && m.cid !== S.cid) toast('✋ ' + T('js_raisedtheirhand', p.name));
      return renderAll();
    }
    case 'emoji':
      return flyEmoji(m.e, m.name);
    case 'forceMute':
      if (m.kind === 'v') {
        if (S.camOn) await toggleCam(false);
        toast(T('js_turnedyourcameraoff', m.by));
      } else {
        if (S.micOn) toggleMic(false);
        toast(T('js_mutedyou', m.by));
      }
      return;
    case 'rec':
      S.rec = m.rec;
      if (m.rec.on) toast('⏺ ' + T('js_startedrecording', m.rec.by));
      return renderTop();
    case 'lobby':
      S.lobby = m.list;
      Knock.update();
      return renderSide(), renderBar();
    case 'stage':
      S.room.stage = m.mode;
      return renderAll();
    case 'pres':
      S.room.pres = m.pres;
      S.room.stage = m.stage;
      return renderAll();
    case 'page':
      if (S.room.pres) { S.room.pres.page = m.page; S.room.pres.step = m.step | 0; }
      if (S.room.pres && S.room.pres.type === 'show' && Slides.show && Slides.show.key === S.room.pres.key) {
        Slides.showGoto(true);
        return renderStage();
      }
      return renderStage();
    case 'wb':
      return Board.remote(m);
    case 'slates':
      S.room.slates = m.slates;
      return renderStage();
    case 'slateboards':
      Object.assign(S.room.boards, m.boards);
      return renderStage();
    case 'quiz':
      return quizMod().then((Q) => Q.onState(m.quiz));
    case 'quizres':
      return quizMod().then((Q) => Q.onResults(m));
    case 'quizstamp':
      return quizMod().then((Q) => Q.onStamp(m));
    case 'poll':
      S.room.poll = m.poll;
      if (m.poll && m.poll.open && m.poll.mine === null && !isMod()) toast('📊 New poll — open the Polls tab', 5000);
      return renderSide(), renderBar();
    case 'qa':
      S.room.qa = m.qa;
      return renderSide();
    case 'policy': {
      const before = S.room.policy;
      S.room.policy = m.policy;
      if (before.video !== m.policy.video || before.spot !== m.policy.spot) applyCameraPolicy();
      if (before.cc !== m.policy.cc && m.policy.cc && !S.ccOn) toggleCaptions(true);
      return renderAll();
    }
    case 'notes':
      return Notes.remote(m);
    case 'notesAck':
      S.notesV = Math.max(S.notesV, m.v);
      return;
    case 'notesFull':
      S.room.notes = { text: m.text, v: m.v };
      return Notes.reset(m.text, m.v);
    case 'allNotes': {
      const md = `# ${C.title} — ${T('js_sharednotes')}\n\n` + m.notes.map((n) => `## ${n.name}\n\n${n.text}\n`).join('\n');
      return download(`${C.title} - shared notes (all rooms).md`, md);
    }
    case 'caption':
      return S.ccOn ? CC.onCaption(m) : undefined;
    case 'ccneed':
      CC.need = m.on;
      return Recog.sync();
    case 'spoke': {
      // The server heard me speak another language than my "I speak" setting (e.g. a guest whose browser is in
      // English): switch, so my captions are labelled and translated correctly for everyone.
      const want = String(m.lang || '').split('-')[0];
      if (!want || CC.prefs.speak.split('-')[0] === want) return undefined;
      const l = suggested().find((x) => x.code.split('-')[0] === want) || findLang(want);
      if (!l) return undefined;
      CC.prefs.speak = l.code;
      CC.save();
      Recog.sync();
      renderBar();
      return toast('💬 ' + T('js_captionsnowuseforyourspeech', l.name), 7000);
    }
    case 'ended':
      S.ended = true;
      cleanup();
      return overlay(T('js_meetingended'), T('js_endedthemeetingforeveryone', m.by), true);
    case 'error':
      return toast('⚠️ ' + m.msg);
  }
}

// AI quiz module, loaded the first time it is needed.
let quizModP = null;
function quizMod() {
  if (!quizModP) {
    quizModP = import(C.pdfjs.replace(/vendor\/$/, '') + 'quiz.js?v=' + (C.v || '')).then((m) => m.init({ h, icon, toast, send, S, C, W, isMod, sleep, renderBar }));
  }
  return quizModP;
}

function setRoom(room) {
  if (room && room.quiz !== undefined) quizMod().then((Q) => Q.onState(room.quiz));
  const prevKey = S.room && S.room.key;
  S.room = room;
  room.boards = room.boards || {};
  if (prevKey !== room.key) {
    Notes.reset(room.notes.text, room.notes.v);
    Captions.clear();
  }
  applyCameraPolicy();
}

function roomLabel(key) {
  if (key === 'main') return T('js_mainroom');
  return (S.bo.rooms && S.bo.rooms[key]) || (C.plan && C.plan.rooms[key]) || key;
}

// ------------------------------------------------------------------ SFU (Cloudflare Realtime)
let chain = Promise.resolve();
function serial(fn) {
  const p = chain.then(fn);
  chain = p.catch(() => {});
  return p;
}

async function api(path, method, body) {
  const r = await fetch(W + '/sfu' + path, {
    method,
    headers: { Authorization: 'Bearer ' + C.token, 'Content-Type': 'application/json' },
    body: body ? JSON.stringify(body) : undefined,
  });
  const j = await r.json().catch(() => ({}));
  if (!r.ok || j.errorCode) throw new Error(j.errorDescription || j.error || 'SFU HTTP ' + r.status);
  return j;
}

// Opus: mono, capped bitrate, DTX (no packets while silent), FEC for lossy links.
function mungeOpus(sdp) {
  const m = sdp.match(/a=rtpmap:(\d+) opus\/48000/i);
  if (!m) return sdp;
  const pt = m[1];
  const rate = ME.mod ? 32000 : 24000;
  return sdp.replace(new RegExp(`a=fmtp:${pt} ([^\\r\\n]*)`), (line, params) => {
    const kv = Object.fromEntries(params.split(';').filter(Boolean).map((x) => x.trim().split('=')));
    Object.assign(kv, { usedtx: '1', stereo: '0', 'sprop-stereo': '0', useinbandfec: '1', maxaveragebitrate: String(rate) });
    return `a=fmtp:${pt} ` + Object.entries(kv).map(([k, v]) => `${k}=${v}`).join(';');
  });
}

// Screen-share sound (music, video soundtracks) goes out in stereo at a higher rate than speech, with no silence
// suppression. Applied to the screen-sound m-section only (by mid), in every description we set.
const MUSIC_BITRATE = 128000;
function mungeMusic(sdp) {
  if (!S.musicMids || !S.musicMids.size) return sdp;
  const parts = sdp.split(/(?=\r?\nm=)/);
  return parts.map((sec) => {
    const mid = (sec.match(/\r?\na=mid:([^\r\n]+)/) || [])[1];
    if (!mid || !S.musicMids.has(mid)) return sec;
    const m = sec.match(/a=rtpmap:(\d+) opus\/48000/i);
    if (!m) return sec;
    return sec.replace(new RegExp(`a=fmtp:${m[1]} ([^\\r\\n]*)`), (line, params) => {
      const kv = Object.fromEntries(params.split(';').filter(Boolean).map((x) => x.trim().split('=')));
      Object.assign(kv, { usedtx: '0', stereo: '1', 'sprop-stereo': '1', useinbandfec: '1', maxaveragebitrate: String(MUSIC_BITRATE) });
      return `a=fmtp:${m[1]} ` + Object.entries(kv).map(([k, v]) => `${k}=${v}`).join(';');
    });
  }).join('');
}

async function initPc() {
  try {
    const r = await fetch(W + '/ice', { headers: { Authorization: 'Bearer ' + C.token } });
    S.iceServers = (await r.json()).iceServers;
  } catch (e) {
    S.iceServers = [{ urls: 'stun:stun.cloudflare.com:3478' }];
  }
  const pc = new RTCPeerConnection({ iceServers: S.iceServers, bundlePolicy: 'max-bundle' });
  S.pc = pc;
  pc.addEventListener('connectionstatechange', () => {
    const st = pc.connectionState;
    if (pc !== S.pc) return;
    if (st === 'failed') reconnectMedia();
    else if (st === 'connected') { setStatus(''); S.mediaRetries = 0; }
  });
  const s = await api('/sessions/new', 'POST');
  S.sid = s.sessionId;
}

// Publish local tracks. entries: [{track, name, enc}]
function publish(entries) {
  return serial(async () => {
    const trs = entries.map((e) => S.pc.addTransceiver(e.track, { direction: 'sendonly', sendEncodings: e.enc }));
    await S.pc.setLocalDescription(await S.pc.createOffer());
    entries.forEach((e, i) => { if (e.music && trs[i].mid) (S.musicMids || (S.musicMids = new Set())).add(trs[i].mid); });
    const res = await api(`/sessions/${S.sid}/tracks/new`, 'POST', {
      sessionDescription: { type: 'offer', sdp: S.pc.localDescription.sdp },
      tracks: trs.map((t, i) => ({ location: 'local', mid: t.mid, trackName: entries[i].name })),
    });
    await S.pc.setRemoteDescription({ type: 'answer', sdp: mungeMusic(mungeOpus(res.sessionDescription.sdp)) });
    return trs;
  });
}

async function renegotiateIfNeeded(res) {
  if (res.requiresImmediateRenegotiation) {
    await S.pc.setRemoteDescription({ type: res.sessionDescription.type, sdp: mungeMusic(res.sessionDescription.sdp) });
    const answer = await S.pc.createAnswer();
    await S.pc.setLocalDescription({ type: 'answer', sdp: mungeMusic(answer.sdp) });
    await api(`/sessions/${S.sid}/renegotiate`, 'PUT', { sessionDescription: { type: 'answer', sdp: S.pc.localDescription.sdp } });
  }
}

// Pull remote tracks. items: [{sid, name, rid?}]
function pull(items) {
  return serial(async () => {
    const res = await api(`/sessions/${S.sid}/tracks/new`, 'POST', {
      tracks: items.map((i) => ({
        location: 'remote', sessionId: i.sid, trackName: i.name,
        ...(i.rid ? { simulcast: { preferredRid: i.rid, priorityOrdering: 'asciibetical' } } : {}),
      })),
    });
    // Screen sound is received in stereo: mark its sections before the descriptions are set.
    for (const t of res.tracks || []) if (t.trackName === 'sa' && t.mid && !t.errorCode) (S.musicMids || (S.musicMids = new Set())).add(t.mid);
    await renegotiateIfNeeded(res);
    return items.map((i) => {
      const t = (res.tracks || []).find((x) => x.trackName === i.name && x.sessionId === i.sid);
      if (!t || t.errorCode || !t.mid) return null;
      const tr = S.pc.getTransceivers().find((x) => x.mid === t.mid);
      return tr ? { mid: t.mid, track: tr.receiver.track, tr } : null;
    });
  });
}

function closeTransceivers(trs) {
  return serial(async () => {
    const mids = trs.map((t) => t.mid).filter(Boolean);
    trs.forEach((t) => {
      try { t.stop(); } catch (e) { /* already stopped */ }
    });
    if (!mids.length) return;
    await S.pc.setLocalDescription(await S.pc.createOffer());
    const res = await api(`/sessions/${S.sid}/tracks/close`, 'PUT', {
      tracks: mids.map((mid) => ({ mid })),
      sessionDescription: { type: 'offer', sdp: S.pc.localDescription.sdp },
      force: false,
    });
    if (res.sessionDescription) await S.pc.setRemoteDescription({ type: res.sessionDescription.type, sdp: mungeMusic(res.sessionDescription.sdp) });
  });
}

function switchLayer(pullRec, ridWanted) {
  return serial(async () => {
    const res = await api(`/sessions/${S.sid}/tracks/update`, 'PUT', {
      tracks: [{ location: 'remote', sessionId: pullRec.sid, trackName: pullRec.name, mid: pullRec.mid,
        simulcast: { preferredRid: ridWanted, priorityOrdering: 'asciibetical' } }],
    });
    await renegotiateIfNeeded(res);
    pullRec.rid = ridWanted;
  });
}

// ------------------------------------------------------------------ local media
function camAllowed() {
  const p = pol();
  if (ME.mod && p.video !== 'none') return true;
  if (p.spot && p.spot === S.cid) return true;
  return p.video === 'all';
}

async function getMic() {
  try {
    const s = await navigator.mediaDevices.getUserMedia(withDev({
      audio: { echoCancellation: true, noiseSuppression: S.noiseSuppression, autoGainControl: true, channelCount: 1 },
    }));
    return s.getAudioTracks()[0];
  } catch (e) {
    toast((T('js_microphonenotavailable') + ' ') + e.message);
    return null;
  }
}

async function getCam() {
  try {
    // Each person's Video quality choice (camera menu), at 30 fps. Auto: trainers Full HD 1080p, students HD 720p.
    const q = camTarget();
    const s = await navigator.mediaDevices.getUserMedia(withDev({
      video: { width: { ideal: q.w }, height: { ideal: q.h }, frameRate: { ideal: 30, max: 30 } },
    }));
    const t = s.getVideoTracks()[0];
    t.contentHint = 'motion';
    // What the camera really opened at, before any effect resizes it. A camera that lists 4K but opens at less
    // (8 Dec, MX Brio: lists 3840x2160, Chrome opens 1920x1080 at most) gets the higher choices greyed out.
    const got = camHeight(t);
    S.camGot = got;
    S.camOpenedAt = Date.now();
    const key = camDevKey(t);
    if (got && got < q.h - 40) S.camReal.set(key, got);
    else if (got > (S.camReal.get(key) || Infinity)) S.camReal.delete(key); // it can do more now (another USB port)
    return t;
  } catch (e) {
    toast((T('js_cameranotavailable') + ' ') + e.message);
    return null;
  }
}

// ---------------------------------------------------------------- video quality (8 Dec, Jamie: 720p / 1080p HD / 4K)
// Each person picks the quality their own camera sends, kept on this computer. The tier actually sent (1 = 720p,
// 2 = 1080p, 4 = 4K) follows the camera's real size, so a camera that can't do 4K is never announced as 4K.
const CAM_Q = { 720: { w: 1280, h: 720, label: T('js_camq_720') }, 1080: { w: 1920, h: 1080, label: T('js_camq_1080') }, 2160: { w: 3840, h: 2160, label: T('js_camq_2160') } };
// Moodle: the site administrator sets the highest quality teachers and students may choose (plugin settings).
function camQMax() {
  const m = parseInt(C.maxCamQ, 10);
  return [720, 1080, 2160].includes(m) ? m : 2160;
}
function camAuto() {
  return ME.mod && camQMax() >= 1080 ? CAM_Q[1080] : CAM_Q[720];
}
function camTarget() {
  return (+S.camQ <= camQMax() && CAM_Q[S.camQ]) || camAuto();
}
function camHeight(t) {
  try { const st = t && t.getSettings ? t.getSettings() : {}; return Math.min(st.width || 0, st.height || 0) || st.height || 0; } catch (e) { return 0; }
}
function tierFor(h) {
  return h >= 1440 ? 4 : h >= 900 ? 2 : 1;
}
function camDevKey(t) {
  try { return (t.getSettings().deviceId || '') || t.label || 'cam'; } catch (e) { return 'cam'; }
}
// The camera's largest size: what it really opened at when asked for more, else what the browser lists.
function camMaxHeight() {
  const t = S.camRaw;
  if (!t) return 0;
  const real = S.camReal.get(camDevKey(t));
  if (real) return real;
  try { const c = t.getCapabilities ? t.getCapabilities() : {}; return (c.height && c.height.max) || 0; } catch (e) { return 0; }
}
// The sent camera changed size: give the simulcast layers that tier's sizes and bit rates, and tell everyone.
async function setCamTier(tier) {
  if (tier === S.camTier) return;
  S.camTier = tier;
  const tx = S.videoTx;
  if (tx && tx.sender) {
    try {
      const p = tx.sender.getParameters();
      const want = camEncodings();
      (p.encodings || []).forEach((e, i) => {
        const w = want.find((x) => x.rid && x.rid === e.rid) || (want.length === 1 && i === 0 ? want[0] : null);
        if (!w) return;
        e.maxBitrate = w.maxBitrate;
        e.maxFramerate = w.maxFramerate;
        if (w.scaleResolutionDownBy) e.scaleResolutionDownBy = w.scaleResolutionDownBy;
      });
      await tx.sender.setParameters(p);
    } catch (e) { console.warn('camera layers', e); }
  }
  announceTracks();
}
async function setCamQuality(q, opt = {}) {
  closePops();
  S.camQ = q;
  if (opt.save !== false) lsSet('camQ', q);
  const t = camTarget();
  if (opt.why) {
    if (S.camOn && S.camRaw) await useCam(S.camId);
    toast(opt.why, 10000);
    renderBar();
    return;
  }
  if (!S.camOn || !S.camRaw) { toast(T('js_camqlater', q === 'auto' ? T('js_camqauto', t.label) : t.label)); renderBar(); return; }
  await useCam(S.camId);
  const got = S.camGot;
  const sent = camHeight(S.camRaw);
  if (got && got < t.h - 40) {
    toast(T('js_camqcamera', got) + (t.h >= 2160 ? ' ' + T('js_camqusb3') : ''), 10000);
  } else if (sent && sent < t.h - 40) {
    toast(T('js_camqfx', { got: sent, max: sent >= 1000 ? '1080p' : '720p', want: t.label }), 8000);
  } else {
    toast(T('js_camqsending', sent ? sent + 'p' : t.label) + (t.h >= 2160 ? ' ' + T('js_camq4knote') : ''), 7000);
  }
  renderBar();
}
function qualityMenu() {
  const max = camMaxHeight();
  const auto = camAuto();
  const item = (q, label) => {
    const need = q === 'auto' ? 0 : CAM_Q[q].h;
    if (need > camQMax()) return ''; // above what the site allows in class: not offered
    const off = !!(max && need && max < need);
    return h('button', {
      class: 'lm-menu-item lm-dev' + (S.camQ === q ? ' sel' : ''), disabled: off,
      title: off ? T('js_camqcameramax', max) : '',
      onclick: () => setCamQuality(q),
    }, h('span', { class: 'lm-dev-dot' }), h('span', { class: 'lm-dev-name' }, label + (off ? ' ' + T('js_camqnotcamera') : '')));
  };
  const got = S.camOn ? camHeight(S.camRaw) : 0;
  return [
    h('div', { class: 'lm-menu-head' }, T('js_camqhead')),
    item('auto', T('js_camqauto', auto.label)), item('720', CAM_Q[720].label), item('1080', CAM_Q[1080].label), item('2160', CAM_Q[2160].label),
    got ? h('div', { class: 'lm-menu-note' }, T('js_camqnow', got)) : '',
  ];
}

// ---------------------------------------------------------------- choosing mic, camera and speaker
// Applies the chosen devices (remembered on this computer). 'ideal' falls back to the default if one is unplugged.
function withDev(c) {
  if (c.audio && typeof c.audio === 'object' && S.micId) c.audio.deviceId = { ideal: S.micId };
  if (c.video && typeof c.video === 'object' && S.camId) c.video.deviceId = { ideal: S.camId };
  return c;
}
async function loadDevices() {
  try {
    const ds = await navigator.mediaDevices.enumerateDevices();
    const pick = (k) => ds.filter((d) => d.kind === k && d.deviceId && d.deviceId !== 'communications');
    S.devs = { mic: pick('audioinput'), cam: pick('videoinput'), spk: pick('audiooutput') };
  } catch (e) { /* not supported */ }
  // Don't redraw while a menu is open (it would close under the pointer).
  if (S.room && !document.querySelector('.lm-pop-wrap.open')) renderBar();
}
try { navigator.mediaDevices.addEventListener('devicechange', () => loadDevices()); } catch (e) { /* not supported */ }
function curDev(kind) {
  const set = (t) => { try { return t && t.getSettings().deviceId; } catch (e) { return ''; } };
  if (kind === 'mic') return set(S.mic) || S.micId;
  if (kind === 'cam') return set(S.camRaw) || S.camId;
  return S.spkId || 'default';
}
function devMenu(kind) {
  const head = { mic: T('js_devmic'), cam: T('js_devcam'), spk: T('js_devspk') }[kind];
  const list = (S.devs && S.devs[kind]) || [];
  if (kind === 'spk' && (!list.length || !('setSinkId' in HTMLMediaElement.prototype))) return [];
  const cur = curDev(kind);
  const rows = list.map((d, i) => h('button', {
    class: 'lm-menu-item lm-dev' + (d.deviceId === cur ? ' sel' : ''),
    onclick: () => { closePops(); pickDev(kind, d.deviceId); },
  }, h('span', { class: 'lm-dev-dot' }), h('span', { class: 'lm-dev-name' }, d.label || head + ' ' + (i + 1))));
  if (!rows.length) rows.push(h('div', { class: 'lm-menu-note' }, T('js_devnone', head.toLowerCase())));
  return [h('div', { class: 'lm-menu-head' }, head), ...rows];
}
async function pickDev(kind, id) {
  if (kind === 'spk') {
    S.spkId = id;
    lsSet('spkId', id);
    for (const el of [...audioEls.values(), ...screenAudioEls.values()]) if (el.setSinkId) el.setSinkId(id).catch(() => {});
  } else if (kind === 'mic') await useMic(id);
  else await useCam(id);
  renderBar();
}
async function useMic(id) {
  const prev = S.micId;
  S.micId = id || '';
  lsSet('micId', S.micId);
  const old = S.mic;
  if (old) old.stop();
  let t = await getMic();
  if (!t && prev !== S.micId) { S.micId = prev; lsSet('micId', prev); t = await getMic(); }
  if (!t) return;
  t.enabled = S.micOn;
  S.mic = t;
  if (S.audioTx) await S.audioTx.sender.replaceTrack(await Denoise.track(t)).catch(() => {});
  watchSpeaking(t, S.cid);
  try { if (Phraser.active) { Phraser.stop(); Phraser.start(); } } catch (e) { /* captions not running */ }
  loadDevices();
}
async function useCam(id) {
  const prev = S.camId;
  S.camId = id || '';
  lsSet('camId', S.camId);
  if (!S.camOn) return;
  // Phones can only open one camera at a time: close the old one first.
  try { Blur.stop(); Smooth.stop(); Look.stop(); } catch (e) { /* effects not loaded */ }
  if (S.cam && S.cam !== S.camRaw) S.cam.stop();
  if (S.camRaw) S.camRaw.stop();
  S.cam = null;
  let raw = await getCam();
  if (!raw && prev !== S.camId) { S.camId = prev; lsSet('camId', prev); raw = await getCam(); }
  S.camRaw = raw;
  S.cam = raw ? await buildCam(raw) : null;
  if (S.videoTx) await S.videoTx.sender.replaceTrack(S.cam).catch(() => {});
  renderTiles();
  loadDevices();
}

// ---------------------------------------------------------------- coming back to the meeting tab
// Some browsers pause videos (or a phone stops the camera) while the tab is in the background.
// When the tab is visible again, restart anything that stopped, and pull again any video that stays black.
function resumeVideos() {
  document.querySelectorAll('video, audio').forEach((v) => { if (v.srcObject && v.paused) v.play().catch(() => {}); });
  const dead = [];
  for (const [k, rec] of S.pulls) if (rec.track && rec.track.readyState === 'ended') { S.pulls.delete(k); dead.push(rec.tr); }
  if (dead.length) Promise.resolve(closeTransceivers(dead.filter(Boolean))).catch(() => {}).then(() => reconcile());
  if (S.camOn && S.camRaw && S.camRaw.readyState === 'ended') useCam(S.camId);
  if (S.mic && S.mic.readyState === 'ended') useMic(S.micId);
  renderTiles();
  clearTimeout(S.blackCheck);
  S.blackCheck = setTimeout(() => {
    if (document.hidden || !S.pulls) return;
    const stuck = [];
    for (const [k, rec] of S.pulls) {
      if (rec.kind !== 'video' || !rec.track) continue;
      const t = [...tileEls.values()].find((x) => x.track === rec.track);
      if (t && t.el.isConnected && !t.el.classList.contains('novideo') && t.video.videoWidth === 0) { S.pulls.delete(k); stuck.push(rec.tr); }
    }
    if (stuck.length) Promise.resolve(closeTransceivers(stuck.filter(Boolean))).catch(() => {}).then(() => reconcile());
  }, 5000);
}
window.addEventListener('pageshow', () => { if (S.room) resumeVideos(); });
window.addEventListener('focus', () => {
  if (!S.room) return;
  document.querySelectorAll('video').forEach((v) => { if (v.srcObject && v.paused) v.play().catch(() => {}); });
});
// Safety net while the meeting is on screen: a paused video is started again.
setInterval(() => {
  if (document.hidden) return;
  document.querySelectorAll('.lm-tile video').forEach((v) => { if (v.srcObject && v.paused) v.play().catch(() => {}); });
}, 3000);

// Simulcast layers by the tier the camera really sends (camera menu → Video quality):
//   4K:    2160p + 1080p + 360p.   1080p: 1080p + 720p + 360p.   720p: 720p + 360p + 180p.
// The smaller layers are for thumbnails, galleries, and main screens too small to show the top layer.
function camEncodings() {
  const t = S.camTier;
  if (C.simulcast === false) return [{ maxBitrate: t === 4 ? 10000000 : t === 2 ? 3000000 : 1500000, maxFramerate: 30 }];
  if (t === 4) {
    return [
      { rid: 'f', maxBitrate: 10000000, maxFramerate: 30 },
      { rid: 'h', maxBitrate: 3000000, maxFramerate: 30, scaleResolutionDownBy: 2 },
      { rid: 'q', maxBitrate: 400000, maxFramerate: 24, scaleResolutionDownBy: 6 },
    ];
  }
  return t === 2
    ? [
      { rid: 'f', maxBitrate: 3000000, maxFramerate: 30 },
      { rid: 'h', maxBitrate: 1500000, maxFramerate: 30, scaleResolutionDownBy: 1.5 },
      { rid: 'q', maxBitrate: 400000, maxFramerate: 24, scaleResolutionDownBy: 3 },
    ]
    : [
      // Same smoothness as the trainer's layers: the small layers are what everyone sees while slides, a screen,
      // the whiteboard or speaker view are on, and 15 fps there made learners and guests look laggy.
      { rid: 'f', maxBitrate: 1500000, maxFramerate: 30 },
      { rid: 'h', maxBitrate: 600000, maxFramerate: 30, scaleResolutionDownBy: 2 },
      { rid: 'q', maxBitrate: 200000, maxFramerate: 24, scaleResolutionDownBy: 4 },
    ];
}

// The tier someone sends: announced as 'v1' / 'v2' / 'v4'. Older clients announce 'v': trainers 1080p, others 720p.
function peerTier(p) {
  const v = p.tr && p.tr.v;
  if (v === 'v4') return 4;
  if (v === 'v2') return 2;
  if (v === 'v1') return 1;
  return p.mod ? 2 : 1;
}

// The top layer only when the main screen is big enough to show it (1080p from 1400 px wide, 4K from 2800 px);
// otherwise the next layer (720p from a 1080p camera, 1080p from a 4K camera).
function bigRid(p) {
  const tier = peerTier(p);
  if (tier === 1) return 'f';
  const el = $('#lm-stage-content');
  const px = (el ? el.clientWidth : window.innerWidth) * (window.devicePixelRatio || 1);
  return px >= (tier === 4 ? 2800 : 1400) ? 'f' : 'h';
}

// The media connection failed (network change, Wi-Fi drop, a media server restart): keep rebuilding it quietly,
// waiting a little longer each time, for about two minutes before asking the user. (Three quick tries used to give
// up after a few seconds, so any drop longer than that needed a page reload.)
const MEDIA_RETRY_S = [1, 2, 3, 5, 8, 10, 15, 15, 15, 15, 15, 15];
async function reconnectMedia() {
  if (S.ended || S.left) return;
  S.mediaRetries = (S.mediaRetries || 0) + 1;
  if (S.mediaRetries > MEDIA_RETRY_S.length) {
    setStatus(T('js_mediaconnectionlost'));
    overlayAction(T('js_connectionlost'), T('js_youraudiovideoconnectiondropped'), T('js_reconnect'), () => location.reload());
    return;
  }
  setStatus(T('js_reconnectingaudioandvideo'));
  const old = S.pc;
  S.pc = null;
  chain = Promise.resolve();
  try { old.close(); } catch (e) { /* closed */ }
  if (S.screen) { S.screen.stop(); S.screen = null; }
  if (S.screenAudio) { S.screenAudio.stop(); S.screenAudio = null; }
  S.audioTx = S.videoTx = S.screenTx = S.screenAudioTx = null;
  S.musicMids = null;
  S.sid = null;
  S.pulls.clear();
  // Wait, but go straight away when the browser says the network is back.
  await new Promise((r) => {
    const t = setTimeout(done, MEDIA_RETRY_S[S.mediaRetries - 1] * 1000);
    function done() { clearTimeout(t); window.removeEventListener('online', done); r(); }
    window.addEventListener('online', done);
  });
  if (S.ended || S.left) return;
  try {
    await startMedia();
  } catch (e) {
    console.error(e);
    reconnectMedia();
  }
}

async function startMedia() {
  setStatus(T('js_connectingmedia'));
  await initPc();
  if (!S.mic) S.mic = await getMic();
  const entries = [];
  if (S.mic) {
    S.mic.enabled = S.micOn;
    entries.push({ track: await Denoise.track(S.mic), name: 'a' });
  }
  if (S.camOn && camAllowed()) {
    await ensureCamTrack();
    if (S.cam) entries.push({ track: S.cam, name: 'v', enc: camEncodings() });
  } else {
    S.camOn = false;
  }
  if (entries.length) {
    const trs = await publish(entries);
    entries.forEach((e, i) => {
      if (e.name === 'a') S.audioTx = trs[i];
      if (e.name === 'v') S.videoTx = trs[i];
    });
    if (S.videoTx) tuneSender(S.videoTx.sender, 'maintain-framerate');
  }
  watchSpeaking(S.mic, S.cid);
  loadDevices();
  announceTracks();
  setStatus('');
  reconcile();
  startStats();
  if (pol().cc) toggleCaptions(true);
}

function tuneSender(sender, pref) {
  try {
    const p = sender.getParameters();
    p.degradationPreference = pref;
    sender.setParameters(p).catch(() => {});
  } catch (e) { /* not supported */ }
}

function announceTracks() {
  if (!S.sid) return;
  send({
    t: 'tracks', sid: S.sid,
    tr: { a: S.audioTx ? 'a' : null, v: S.videoTx ? 'v' + S.camTier : null, s: S.screenTx ? (S.screenAudioTx ? 'sa' : 's') : null, sim: C.simulcast !== false },
    mu: { a: !S.micOn || !S.mic, v: !S.camOn || !S.cam },
  });
}

function toggleMic(on = !S.micOn) {
  S.micOn = on;
  lsSet('mic', on ? '1' : '0');
  if (S.mic) S.mic.enabled = on;
  announceTracks();
  Captions.sync();
  renderBar();
  renderTiles();
}

async function ensureCamTrack() {
  if (S.cam && S.cam.readyState === 'live') return;
  S.camRaw = await getCam();
  S.cam = S.camRaw ? await buildCam(S.camRaw) : null;
  S.fxBuiltAt = Date.now();
}

// Camera effects work on every pixel of every frame. Hosts capture 1080p, which made Blur and Studio look run at about
// 6 fps on an ordinary office PC (measured 26 Nov). While any effect is on, capture 720p instead (less than half the work,
// and the sent video is no sharper at 1080p after the effect); back to the normal size when all effects are off.
async function fitCamForEffects(raw) {
  if (!raw || raw.readyState !== 'live' || !raw.applyConstraints) return;
  const fx = !FxSafe.off && !!(S.look || S.smooth || (S.bg && S.bg !== 'none'));
  if (fx && !fitCamForEffects.warned && Net.softwareGl()) { fitCamForEffects.warned = true; toast(T('js_fxsoftwarewarn'), 14000); }
  const st = raw.getSettings ? raw.getSettings() : {};
  try {
    // Effects run at up to 720p on built-in (Intel) or software graphics and up to 1080p on graphics cards, so Blur
    // keeps its full precision without a 4K picture to process. Back to the chosen quality when effects go off.
    const weakGpu = Net.softwareGl() || /intel/i.test(Net._gpu || '');
    const fxMax = weakGpu ? CAM_Q[720] : CAM_Q[1080];
    if (fx && (st.height || 0) > fxMax.h) {
      raw.__fxSmall = true;
      await raw.applyConstraints({ width: { ideal: fxMax.w }, height: { ideal: fxMax.h }, frameRate: { ideal: 30, max: 30 } });
    } else if (!fx && raw.__fxSmall) {
      raw.__fxSmall = false;
      const t = camTarget();
      await raw.applyConstraints({ width: { ideal: t.w }, height: { ideal: t.h }, frameRate: { ideal: 30, max: 30 } });
    }
  } catch (e) { /* keep the current size */ }
}

// applyConstraints replaces every constraint, so changing one setting (hardware blur) must repeat the size and frame
// rate, or the camera falls back to its default (often 640x480). 30 Nov.
function camSize(raw, extra) {
  const st = raw && raw.getSettings ? raw.getSettings() : {};
  return { width: { ideal: st.width || 1280 }, height: { ideal: st.height || 720 }, frameRate: { ideal: 30, max: 30 }, ...extra };
}
// Camera effects chain: raw camera -> smooth skin (GPU) -> background blur -> sent and shown.
// Does this camera blur the background in hardware (Windows Studio Effects and the like)?
function nativeBlurOk(raw) {
  try { const c = raw && raw.getCapabilities ? raw.getCapabilities() : {}; return !!(c.backgroundBlur && c.backgroundBlur.includes(true)); } catch (e) { return false; }
}
async function buildCam(raw) {
  Blur.failed = false;
  await fitCamForEffects(raw);
  if (raw) setCamTier(tierFor(camHeight(raw))).catch(() => {});
  // 30 Nov: hardware blur that we switched on stayed on the camera after Blur was turned off (or a picture chosen).
  if (raw && raw.__nativeBlur && S.bg !== 'blur') {
    raw.__nativeBlur = false;
    try { await raw.applyConstraints(camSize(raw, { backgroundBlur: false })); } catch (e) { /* the camera keeps its own setting */ }
  }
  let t = raw;
  if (FxSafe.off) return fxPrivacy(t, true); // effects stopped for this class after repeated graphics failures
  // Blur or a background together with Studio look and/or Smooth skin: one merged graphics pass inside Blur (26 Nov),
  // about half the work of three chained stages. Not with the zoom slider (the cut-out model would see a different
  // framing) or when the camera blurs in hardware; any failure falls through to the chain below.
  if (S.bg && S.bg !== 'none' && (S.look || S.smooth) && !(S.bg === 'blur' && nativeBlurOk(raw))) {
    const merged = await Blur.wrap(raw, S.bg, { look: !!S.look, smooth: !!S.smooth });
    if (merged && merged !== raw && !Blur.failed) return merged;
    Blur.failed = false;
  }
  if (S.look) t = await Look.wrap(t);
  if (S.smooth) t = Smooth.wrap(t);
  if (S.bg && S.bg !== 'none') t = await Blur.wrap(t, S.bg);
  return fxPrivacy(t, Blur.failed);
}
// 3 Dec (privacy, Jamie): a background effect was wanted but could not run. In a meeting nothing is sent: video pauses and
// the person is asked. On the join screen (local preview only) the plain camera is shown with a notice.
function fxPrivacy(t, failed) {
  if (!failed || !S.bg || S.bg === 'none' || (t && t.__nativeBlur && S.bg === 'blur')) return t;
  if (S.onFx) { toast(T('js_backgroundeffectsarenot')); return t; }
  if (t && t !== S.camRaw) { try { t.stop(); } catch (e) { /* ignore */ } }
  FxSafe.ask();
  return null;
}
// ------------------------------------------------------------------ background-proof frame clock
// Browsers pause animation frames and video-frame callbacks (and slow timers to once a second) when the tab is
// in the background or another window is in front. Camera effects draw each frame, so the video everyone else
// sees would freeze. A tiny worker keeps time instead: workers are not throttled, so effects keep running.
const Tick = {
  worker: null, subs: new Set(),
  on(fn) {
    this.subs.add(fn);
    if (!this.worker) {
      try {
        this.worker = new Worker(URL.createObjectURL(new Blob(['let t=null;onmessage=(e)=>{clearInterval(t);if(e.data)t=setInterval(()=>postMessage(0),e.data);};'], { type: 'text/javascript' })));
        this.worker.onmessage = () => { for (const f of [...this.subs]) { try { f(); } catch (e) { console.warn('tick', e); } } };
      } catch (e) { this.worker = null; }
    }
    this.sync();
    return () => { this.subs.delete(fn); this.sync(); };
  },
  // Tick whenever effects are running: it takes over when frame callbacks stall (background tab, or a window the browser isn't painting).
  sync() { if (this.worker) this.worker.postMessage(this.subs.size ? 33 : 0); },
};
document.addEventListener('visibilitychange', () => Tick.sync());
// Run fn for every new camera frame: the video's own frame callback when visible, the worker clock when hidden.
function frameLoop(video, fn, alive) {
  let last = -1;
  let lastAt = 0;
  let lastCb = 0;
  const step = (fromTick) => {
    if (!alive()) return off();
    const now = performance.now();
    if (fromTick) {
      // The worker clock draws only when the camera-frame callbacks have stalled. Chrome holds them to about
      // 1 a second when the window isn't being painted (covered by another window), even though the page
      // still counts as visible, which sent effects video at 1 fps (measured 23 Nov).
      if (now - lastCb < 100 || now - lastAt < 30) return;
    } else {
      lastCb = now;
      if (video.currentTime === last) return;
    }
    last = video.currentTime;
    lastAt = now;
    fn();
  };
  const raf = () => {
    if (!alive()) return off();
    if (!document.hidden) step(false);
    if (video.requestVideoFrameCallback) video.requestVideoFrameCallback(raf); else requestAnimationFrame(raf);
  };
  const off = Tick.on(() => step(true));
  raf();
  return off;
}

// ------------------------------------------------------------------ safe failure handling for camera effects
// When the graphics chip stops (studio model error, WebGL context lost, driver reset), the page must never crash:
//  1. switch to the plain camera at once (no new graphics work while the chip recovers);
//  2. stop and release every effect (worker, WebGL contexts, canvas tracks);
//  3. after a pause, and only once a test WebGL context works, turn the effects back on;
//  4. a burst of failures counts once; after 3 failures, effects stay off for this class (the saved choice is kept).
// A marker in this browser notes when camera effects are running. If the page dies with them running, the person
// cut-out runs on the processor the next time the class opens, so a computer that can't run it never crashes twice.
const FxSafe = {
  off: false, count: 0, last: 0, timer: null, tries: 0,
  fail(what, why) {
    const now = Date.now();
    console.warn('camera effects stopped:', what, why || '');
    if (now - this.last < 2000) return; // every canvas reports a GPU reset at once: handle it one time
    this.last = now;
    this.count++;
    // The person model may hold a dead graphics context: drop it so it is rebuilt fresh.
    Blur.dropSegmenter();
    this.toRaw();
    clearTimeout(this.timer);
    if (this.count >= 3) {
      this.off = true;
      if (S.bg && S.bg !== 'none' && !S.onFx) this.ask();
      else toast(T('js_cameraeffectsareoffforthisclass'), 7000);
      if (S.room) renderBar();
      return;
    }
    toast(S.bg && S.bg !== 'none' && !S.onFx ? T('js_fxpausedwhilerestart') : T('js_cameraeffectsstoppedforamoment'), 6000);
    this.tries = 0;
    this.timer = setTimeout(() => this.retry(), 3000);
  },
  retry() {
    if (this.off) return;
    if (!this.gpuOk() && ++this.tries < 5) { this.timer = setTimeout(() => this.retry(), 3000); return; }
    if (!this.gpuOk()) { this.off = true; if (S.bg && S.bg !== 'none' && !S.onFx) this.ask(); else toast(T('js_cameraeffectsareoffforthisclass2'), 6000); return; }
    rebuildCam();
  },
  gpuOk() {
    try {
      const c = document.createElement('canvas');
      const g = c.getContext('webgl');
      const ok = !!g && !g.isContextLost();
      const x = g && g.getExtension('WEBGL_lose_context');
      if (x) x.loseContext();
      return ok;
    } catch (e) { return false; }
  },
  // Pause video and let the person choose (3 Dec, privacy): continue without the background effect, or keep the camera off.
  ask(why) {
    if (this.asking) return;
    this.asking = true;
    if (S.cam && S.cam !== S.camRaw) { try { S.cam.stop(); } catch (e) { /* ignore */ } }
    S.cam = null;
    if (S.videoTx) S.videoTx.sender.replaceTrack(null).catch(() => {});
    try { renderTiles(); } catch (e) { /* not in a meeting yet */ }
    const o = $('#lm-overlay');
    const done = () => { this.asking = false; o.hidden = true; };
    o.hidden = false;
    o.replaceChildren(h('div', { class: 'lm-card' }, h('h2', {}, T('js_fxunavailable')),
      h('p', {}, why || T('js_fxpausedask')),
      h('div', { class: 'row' },
        h('button', { class: 'lm-primary', onclick: async () => { done(); await setBackground('none', false); if (!S.camOn) await toggleCam(true); } }, T('js_fxcontinue')),
        h('button', { onclick: async () => { done(); await toggleCam(false); } }, T('js_fxkeepoff')))));
  },
  // Plain camera now, no graphics work: in the class it is sent as is; on the join screen the preview shows it.
  toRaw() {
    Blur.stop();
    Smooth.stop();
    Look.stop();
    try {
      if (S.onFxRaw) { S.onFxRaw(); return; }
      if (!S.camOn || !S.camRaw) return;
      if (S.bg && S.bg !== 'none') { // 3 Dec (privacy): never fall back to the unblurred room; pause until effects are back
        if (S.cam && S.cam !== S.camRaw) S.cam.stop();
        S.cam = null;
        if (S.videoTx) S.videoTx.sender.replaceTrack(null).catch(() => {});
        renderTiles();
        return;
      }
      if (S.cam && S.cam !== S.camRaw) S.cam.stop();
      S.cam = S.camRaw;
      if (S.videoTx) S.videoTx.sender.replaceTrack(S.cam).catch(() => {});
      renderTiles();
    } catch (e) { console.warn('raw camera', e); }
  },
  // Crash marker: notes which camera effects are running. If the page dies with them on, they start safer next time.
  mark(mode) { lsSet('fxlive', mode || ''); },
  checkLastCrash() {
    const m = lsGet('fxlive');
    if (!m) return;
    this.mark(false);
    if (m === 'standard') Blur.cpu = true; // effects stopped the page last time: run the cut-out on the processor
  },
};

// Effects changes are applied one at a time.
let camBuild = Promise.resolve();
let camBuildNext = null; // a rebuild waiting to start (2 Dec)
function rebuildCam() {
  // 2 Dec: several changes while one is being applied (quick clicks in the background picker) merge into one next
  // rebuild that uses the latest settings. Before, each click queued its own full rebuild, one after another.
  if (!camBuildNext) {
    camBuildNext = camBuild.then(() => { camBuildNext = null; return rebuildCamNow(); }).catch((e) => console.warn('camera effects', e));
    camBuild = camBuildNext;
  }
  return camBuildNext;
}
// Load anything slow (the person cut-out model, the face finder, the background picture) while the current camera
// keeps playing. Only then is the old picture swapped for the new one, so changing effects never freezes video.
async function preloadFx() {
  if (FxSafe.off) return;
  const jobs = [];
  if (S.bg && S.bg !== 'none') {
    jobs.push(Blur.loadSegmenter().catch(() => {}));
    if (S.bg !== 'blur') jobs.push(Backgrounds.image(S.bg).catch(() => null));
  }
  if (S.look) jobs.push(Look.faceFinder());
  await Promise.all(jobs);
}
async function rebuildCamNow() {
  await preloadFx();
  if (S.onFx) return S.onFx(); // join screen preview
  if (!S.camOn || !S.camRaw) return;
  Blur.stop();
  Smooth.stop();
  Look.stop();
  if (S.cam && S.cam !== S.camRaw) S.cam.stop();
  S.cam = await buildCam(S.camRaw);
  S.fxBuiltAt = Date.now(); // the slow-effects check waits for the new picture to settle
  if (S.videoTx) await S.videoTx.sender.replaceTrack(S.cam);
  renderTiles();
}

async function toggleCam(on = !S.camOn) {
  if (on && !camAllowed()) return toast(T('js_yourteacherhasturnedstudent'));
  S.camOn = on;
  if (on) S.camForcedOff = false;
  lsSet('cam', on ? '1' : '0');
  if (on) {
    await ensureCamTrack();
    if (!S.cam) {
      S.camOn = false;
    } else if (S.videoTx) {
      await S.videoTx.sender.replaceTrack(S.cam);
    } else if (S.pc) {
      [S.videoTx] = await publish([{ track: S.cam, name: 'v', enc: camEncodings() }]);
      tuneSender(S.videoTx.sender, 'maintain-framerate');
    }
  } else {
    // Stop sending entirely (no upstream bytes, camera light off).
    if (S.videoTx) await S.videoTx.sender.replaceTrack(null);
    Blur.stop();
    Smooth.stop();
    Look.stop();
    [S.cam, S.camRaw].forEach((t) => t && t.stop());
    S.cam = S.camRaw = null;
  }
  announceTracks();
  renderBar();
  renderTiles();
}

function applyCameraPolicy() {
  if (S.camOn && !camAllowed()) {
    S.camForcedOff = true; // the room setting turned it off, not this person
    toggleCam(false);
    toast(T('js_camerasarelimitedinthisroomto'));
  } else if (S.camForcedOff && !S.camOn && camAllowed()) {
    // Cameras allowed again (e.g. back from "Audio only"): a teacher's camera comes straight back on; anyone else
    // decides for themselves.
    S.camForcedOff = false;
    if (ME.mod) toggleCam(true);
    else toast(T('js_camerasareallowedagainturnyours'), 6000);
  }
  renderBar();
}

// Screen sharing with sound. Chrome and Edge show "Also share tab audio" for a tab and "Also share system audio" for
// the entire screen (Windows; macOS 14.2+ in recent Chrome). Firefox and Safari share pictures only.
// The meeting tab itself is left out of the picker (it would show the meeting inside itself), and where the browser
// supports it, the meeting's own sound (other people's voices) is kept out of shared system sound, so nobody hears
// themselves back.
const isChromium = !!(navigator.userAgentData && navigator.userAgentData.brands && navigator.userAgentData.brands.some((b) => /Chromium/.test(b.brand)));
async function toggleScreen() {
  if (S.screen) return stopScreen();
  if (!ME.mod && !C.studentScreenShare && !pol().present) return toast(T('js_screensharingisforteachersin'));
  try {
    const s = await navigator.mediaDevices.getDisplayMedia({
      video: { frameRate: { ideal: 15, max: 15 }, width: { max: 1920 }, height: { max: 1080 } },
      audio: { echoCancellation: false, noiseSuppression: false, autoGainControl: false, suppressLocalAudioPlayback: false, restrictOwnAudio: true },
      systemAudio: 'include',
      windowAudio: 'window',
      selfBrowserSurface: 'exclude',
      surfaceSwitching: 'include',
    });
    S.screen = s.getVideoTracks()[0];
    S.screen.contentHint = 'detail';
    S.screen.addEventListener('ended', stopScreen);
    S.screenAudio = s.getAudioTracks()[0] || null;
    const entries = [{ track: S.screen, name: 's', enc: [{ maxBitrate: 2000000, maxFramerate: 15 }] }];
    if (S.screenAudio) {
      S.screenAudio.contentHint = 'music';
      entries.push({ track: S.screenAudio, name: 'sa', enc: [{ maxBitrate: MUSIC_BITRATE }], music: true });
    }
    [S.screenTx, S.screenAudioTx = null] = await publish(entries);
    tuneSender(S.screenTx.sender, 'maintain-resolution');
    if (S.screenAudio) Recorder.addAudio(S.screenAudio);
    announceTracks();
    const surface = (S.screen.getSettings() || {}).displaySurface;
    if (S.screenAudio) {
      const ownKept = surface === 'monitor' && !navigator.mediaDevices.getSupportedConstraints().restrictOwnAudio;
      toast(ownKept ? T('js_sharingwithsoundheadphones') : T('js_sharingwithsound'), 6000);
    } else if (isChromium && surface !== 'window') {
      toast(surface === 'monitor' ? T('js_sharingwithoutsoundsystem') : T('js_sharingwithoutsoundtab'), 8000);
    } else {
      toast(T('js_tippresentingslidesasapdf'), 6000);
    }
  } catch (e) {
    if (S.screen) S.screen.stop();
    if (S.screenAudio) S.screenAudio.stop();
    S.screen = S.screenAudio = null;
    S.screenTx = S.screenAudioTx = null;
    if (e.name !== 'NotAllowedError') toast((T('js_couldnotsharescreen') + ' ') + e.message);
  }
  renderAll();
}

async function stopScreen() {
  if (!S.screen) return;
  const trs = [S.screenTx, S.screenAudioTx].filter(Boolean);
  if (S.screenAudioTx && S.musicMids) S.musicMids.delete(S.screenAudioTx.mid);
  S.screen.stop();
  if (S.screenAudio) S.screenAudio.stop();
  S.screen = S.screenAudio = null;
  S.screenTx = S.screenAudioTx = null;
  announceTracks();
  if (trs.length) await closeTransceivers(trs).catch(console.error);
  renderAll();
}

// ------------------------------------------------------------------ background blur
// ------------------------------------------------------------------ Studio look (works on any computer)
// Better lighting and framing, done with one light graphics pass:
//  * lighting: auto exposure (brightens a dark room), gentle white balance, lifted shadows, a touch of contrast and
//    colour, and a soft key light on the middle of the picture;
//  * framing: finds your face a few times a second and keeps you centred and slightly zoomed in, moving smoothly.
//    If face finding is not available, it simply centres and zooms in a little.
// The picture is measured on a tiny 48 x 27 copy and the face finder runs on the processor about 3 times a second,
// so it costs very little and never depends on the graphics chip being fast.
// Studio look's picture shader (shared by Look.wrap and the merged pass inside Blur).
const LOOK_FS = `precision mediump float;varying vec2 uv;uniform sampler2D t;uniform vec4 crop;uniform vec3 gain;uniform float lift;
uniform vec2 fc;uniform float fr;uniform float room;uniform vec2 px;
vec3 grab(vec2 o){return texture2D(t,crop.xy+o*crop.zw).rgb;}
void main(){vec2 q=uv;vec3 c=grab(q);
vec2 e=(uv-fc)/vec2(fr*1.25,fr*2.1);float d=length(e);            /* distance from you (head and shoulders) */
float w=smoothstep(.75,1.7,d)*room;                                 /* how much "room" this pixel is */
vec3 bl=c;if(w>.002){bl=vec3(0.);float n=0.;
for(int i=-2;i<=2;i++){for(int j=-2;j<=2;j++){vec2 o=vec2(float(i),float(j))*px*(1.5+7.*w);bl+=grab(q+o);n+=1.;}}
bl/=n;}
vec3 sm=(grab(q+vec2(px.x,0.))+grab(q-vec2(px.x,0.))+grab(q+vec2(0.,px.y))+grab(q-vec2(0.,px.y)))*.25;
c=mix(c,bl,w*.85);                                                  /* soft background */
c+=(c-sm)*.45*(1.-w);                                               /* crisper you */
c*=gain;
c=c+lift*(1.-c)*(1.-c)*.5;                                          /* lift shadows */
c*=1.+.20*exp(-d*d*1.4)-.26*w;                                      /* key light on you, room a little darker */
float l=dot(c,vec3(.299,.587,.114));c=mix(vec3(l),c,1.10-.25*w);    /* colour on you, calmer room */
c=c*(1.+.35*c)/(1.+.35*c*c+.0001)*1.02;                              /* gentle film curve */
c=mix(vec3(.5),c,1.05);
gl_FragColor=vec4(clamp(c,0.,1.),1.);}`;
const Look = {
  video: null, gl: null, track: null, loopOff: null, face: null, faceLoading: null,
  // Studio look's light, colour and face measuring, for the merged pass inside Blur (all effects in one graphics pass,
  // 26 Nov). Same steps and timings as Look.wrap: light every 400 ms, face every 330 ms, eased so nothing jumps.
  engine(video) {
    const tiny = h('canvas', { width: 48, height: 27 });
    const tx = tiny.getContext('2d', { willReadFrequently: true });
    const vw = video.videoWidth || 1280, vh = video.videoHeight || 720;
    const fw = 256, fh = Math.round(256 * vh / vw);
    const fcv = h('canvas', { width: fw, height: fh });
    const fx = fcv.getContext('2d');
    const cur = { g: [1, 1, 1], lift: 0, fx: 0.5, fy: 0.42, fr: 0.16 };
    const tgt = { g: [1, 1, 1], lift: 0, fx: 0.5, fy: 0.42, fr: 0.16 };
    let lastLight = 0, lastFace = 0, face = null;
    this.faceFinder().then((f) => { face = f || null; }).catch(() => {});
    return (now) => {
      if (video.readyState >= 2 && now - lastLight > 400) {
        lastLight = now;
        tx.drawImage(video, 0, 0, 48, 27);
        const px = tx.getImageData(0, 0, 48, 27).data;
        let r = 0, g = 0, b = 0;
        for (let i = 0; i < px.length; i += 4) { r += px[i]; g += px[i + 1]; b += px[i + 2]; }
        const n = px.length / 4; r /= n * 255; g /= n * 255; b /= n * 255;
        const lum = 0.299 * r + 0.587 * g + 0.114 * b;
        const aim = 0.3 + 0.32 * S.lookBright;
        const ex = Math.max(0.6, Math.min(1.8, aim / Math.max(lum, 0.05)));
        const m = (r + g + b) / 3;
        const wb = [r, g, b].map((c) => Math.max(0.9, Math.min(1.12, Math.pow(m / Math.max(c, 0.02), 0.35))));
        tgt.g = wb.map((k) => k * ex);
        tgt.lift = Math.max(0, Math.min(0.4, (aim - 0.05 - lum) * 1.3));
      }
      if (face && video.readyState >= 2 && now - lastFace > 330) {
        lastFace = now;
        try {
          fx.drawImage(video, 0, 0, fw, fh);
          const res = face.detectForVideo(fcv, now);
          const d = res && res.detections && res.detections[0];
          if (d && d.boundingBox) {
            const bb = d.boundingBox;
            tgt.fx = (bb.originX + bb.width / 2) / fw;
            tgt.fy = (bb.originY + bb.height / 2) / fh;
            tgt.fr = Math.max(0.08, Math.min(0.35, bb.width / fw));
          }
        } catch (e) { /* keep the last position */ }
      }
      cur.lift += (tgt.lift - cur.lift) * 0.06;
      cur.fx += (tgt.fx - cur.fx) * 0.12; cur.fy += (tgt.fy - cur.fy) * 0.12; cur.fr += (tgt.fr - cur.fr) * 0.08;
      cur.g = cur.g.map((k, i) => k + (tgt.g[i] - k) * 0.06);
      return cur;
    };
  },
  async faceFinder() {
    if (this.face !== null) return this.face;
    // The face finder model comes from Google and jsDelivr; the site administrator can turn that off.
    if (!C.cloudEffects) { this.face = false; return false; }
    if (!this.faceLoading) this.faceLoading = (async () => {
      try {
        const base = 'https://cdn.jsdelivr.net/npm/@mediapipe/tasks-vision@0.10.14';
        const v = await import(base + '/vision_bundle.mjs');
        const files = await v.FilesetResolver.forVisionTasks(base + '/wasm');
        this.face = await v.FaceDetector.createFromOptions(files, {
          baseOptions: { modelAssetPath: 'https://storage.googleapis.com/mediapipe-models/face_detector/blaze_face_short_range/float16/latest/blaze_face_short_range.tflite', delegate: 'CPU' },
          runningMode: 'VIDEO', minDetectionConfidence: 0.5,
        });
      } catch (e) {
        console.warn('face finder', e);
        this.face = false; // centre and zoom only
      }
      return this.face;
    })();
    return this.faceLoading;
  },
  async wrap(raw) {
    try {
      const st = raw.getSettings();
      const video = h('video', { muted: true, playsinline: true });
      video.srcObject = new MediaStream([raw]);
      await video.play().catch(() => {});
      const w = video.videoWidth || st.width || 1280;
      const hh = video.videoHeight || st.height || 720;
      const fps = Math.min(30, Math.round(st.frameRate || 30));
      const face = await this.faceFinder();
      const cv = h('canvas', { width: w, height: hh });
      const gl = cv.getContext('webgl', { premultipliedAlpha: false, antialias: false });
      if (!gl) throw new Error('no webgl');
      cv.addEventListener('webglcontextlost', (e) => { e.preventDefault(); if (this.video === video) FxSafe.fail('look', 'graphics reset'); });
      const vs = 'attribute vec2 p;varying vec2 uv;void main(){uv=vec2(p.x*.5+.5,.5-p.y*.5);gl_Position=vec4(p,0.,1.);}';
      // One light graphics pass. Around your face: a soft key light and a touch of sharpening. Away from you: the room
      // goes a little softer, darker and calmer, like a portrait lens. Plus auto exposure, white balance and a gentle
      // film-style tone curve. No cut-out model is needed (the face finder is tiny), so it suits ordinary computers.
      const fs = LOOK_FS;
      const sh = (type, src) => { const x = gl.createShader(type); gl.shaderSource(x, src); gl.compileShader(x); if (!gl.getShaderParameter(x, gl.COMPILE_STATUS)) throw new Error(gl.getShaderInfoLog(x)); return x; };
      const pr = gl.createProgram();
      gl.attachShader(pr, sh(gl.VERTEX_SHADER, vs));
      gl.attachShader(pr, sh(gl.FRAGMENT_SHADER, fs));
      gl.linkProgram(pr);
      gl.useProgram(pr);
      gl.bindBuffer(gl.ARRAY_BUFFER, gl.createBuffer());
      gl.bufferData(gl.ARRAY_BUFFER, new Float32Array([-1, -1, 1, -1, -1, 1, 1, 1]), gl.STATIC_DRAW);
      const loc = gl.getAttribLocation(pr, 'p');
      gl.enableVertexAttribArray(loc);
      gl.vertexAttribPointer(loc, 2, gl.FLOAT, false, 0, 0);
      gl.bindTexture(gl.TEXTURE_2D, gl.createTexture());
      [gl.TEXTURE_WRAP_S, gl.TEXTURE_WRAP_T].forEach((k) => gl.texParameteri(gl.TEXTURE_2D, k, gl.CLAMP_TO_EDGE));
      [gl.TEXTURE_MIN_FILTER, gl.TEXTURE_MAG_FILTER].forEach((k) => gl.texParameteri(gl.TEXTURE_2D, k, gl.LINEAR));
      gl.viewport(0, 0, w, hh);
      const uCrop = gl.getUniformLocation(pr, 'crop');
      const uGain = gl.getUniformLocation(pr, 'gain');
      const uLift = gl.getUniformLocation(pr, 'lift');
      const uFc = gl.getUniformLocation(pr, 'fc');
      const uFr = gl.getUniformLocation(pr, 'fr');
      const uRoom = gl.getUniformLocation(pr, 'room');
      gl.uniform2f(gl.getUniformLocation(pr, 'px'), 1 / w, 1 / hh);
      // Small copies: 48 x 27 to measure the light, 256 wide for the face finder.
      const tiny = h('canvas', { width: 48, height: 27 });
      const tx = tiny.getContext('2d', { willReadFrequently: true });
      const fw = 256, fh = Math.round(256 * hh / w);
      const fcv = h('canvas', { width: fw, height: fh });
      const fx = fcv.getContext('2d');
      // Fixed framing: a steady zoom on the centre of the picture (Zoom slider). The camera never moves or follows you.
      const ZOOM = 1 + 0.4 * S.lookZoom;
      const cur = { z: ZOOM, cx: 0.5, cy: 0.5, g: [1, 1, 1], lift: 0, fx: 0.5, fy: 0.42, fr: 0.16 };
      const tgt = { z: ZOOM, cx: 0.5, cy: 0.5, g: [1, 1, 1], lift: 0, fx: 0.5, fy: 0.42, fr: 0.16 };
      let lastLight = 0, lastFace = 0;
      this.video = video;
      this.gl = gl;
      const draw = () => {
        if (this.video !== video) return;
        try {
          if (gl.isContextLost()) return FxSafe.fail('look', 'graphics lost');
          if (video.readyState < 2) return;
          const now = performance.now();
          if (now - lastLight > 400) {
            // Light: aim the average brightness at a pleasant level, and take out most of a colour cast.
            lastLight = now;
            tx.drawImage(video, 0, 0, 48, 27);
            const px = tx.getImageData(0, 0, 48, 27).data;
            let r = 0, g = 0, b = 0;
            for (let i = 0; i < px.length; i += 4) { r += px[i]; g += px[i + 1]; b += px[i + 2]; }
            const n = px.length / 4; r /= n * 255; g /= n * 255; b /= n * 255;
            const lum = 0.299 * r + 0.587 * g + 0.114 * b;
            // Brighter, like a well-lit video call: aim a little above middle grey.
            // Brightness slider: 0 = darker than the camera, 0.5 = default, 1 = bright.
            const aim = 0.3 + 0.32 * S.lookBright;
            const ex = Math.max(0.6, Math.min(1.8, aim / Math.max(lum, 0.05)));
            const m = (r + g + b) / 3;
            const wb = [r, g, b].map((c) => Math.max(0.9, Math.min(1.12, Math.pow(m / Math.max(c, 0.02), 0.35))));
            tgt.g = wb.map((k) => k * ex);
            tgt.lift = Math.max(0, Math.min(0.4, (aim - 0.05 - lum) * 1.3));
          }
          if (face && now - lastFace > 330) {
            // Framing: centre the face, eyes a little above the middle, face about a quarter of the width.
            lastFace = now;
            fx.drawImage(video, 0, 0, fw, fh);
            const res = face.detectForVideo(fcv, now);
            const d = res && res.detections && res.detections[0];
            if (d && d.boundingBox) {
              const bb = d.boundingBox;
              const fcx = (bb.originX + bb.width / 2) / fw;
              const fcy = (bb.originY + bb.height / 2) / fh;
              // Only used to place the soft key light on your face; the framing stays fixed.
              tgt.fx = fcx; tgt.fy = fcy; tgt.fr = Math.max(0.08, Math.min(0.35, bb.width / fw));
            }
          }
          // Ease towards the targets so nothing jumps.
          tgt.z = 1 + 0.4 * S.lookZoom; // zoom slider: 1x to 1.4x on the centre, never moving
          const ease = 0.08;
          cur.z += (tgt.z - cur.z) * ease;
          cur.cx += (tgt.cx - cur.cx) * ease;
          cur.cy += (tgt.cy - cur.cy) * ease;
          cur.lift += (tgt.lift - cur.lift) * 0.06;
          cur.fx += (tgt.fx - cur.fx) * 0.12; cur.fy += (tgt.fy - cur.fy) * 0.12; cur.fr += (tgt.fr - cur.fr) * 0.08;
          cur.g = cur.g.map((k, i) => k + (tgt.g[i] - k) * 0.06);
          const cw = 1 / cur.z, chh = 1 / cur.z;
          const x0 = Math.max(0, Math.min(1 - cw, cur.cx - cw / 2));
          const y0 = Math.max(0, Math.min(1 - chh, cur.cy - chh / 2));
          gl.texImage2D(gl.TEXTURE_2D, 0, gl.RGB, gl.RGB, gl.UNSIGNED_BYTE, video);
          gl.uniform4f(uCrop, x0, y0, cw, chh);
          gl.uniform3f(uGain, cur.g[0], cur.g[1], cur.g[2]);
          gl.uniform1f(uLift, cur.lift);
          // Your position in the framed picture. With a background effect on, the room is replaced anyway, so the
          // lens softening is left out (it would only blur the edge the cut-out uses).
          gl.uniform2f(uFc, (cur.fx - x0) / cw, (cur.fy - y0) / chh);
          gl.uniform1f(uFr, cur.fr / cw);
          // No "portrait lens": the room around you stays sharp and keeps its colour (Studio look only brightens and
          // zooms). It used to soften and darken the edges of the picture, which looked like blur with blur off.
          gl.uniform1f(uRoom, 0);
          gl.drawArrays(gl.TRIANGLE_STRIP, 0, 4);
        } catch (err) { return FxSafe.fail('look', err && err.message); }
      };
      this.loopOff = frameLoop(video, () => { draw(); if (cv._t) cv._t.requestFrame(); }, () => this.video === video); // hand each drawn frame on (26 Nov)
      let out = cv.captureStream(0).getVideoTracks()[0];
    if (out && typeof out.requestFrame === 'function') { cv._t = out; out.requestFrame(); } else { if (out) out.stop(); out = cv.captureStream(fps).getVideoTracks()[0]; }
      out.contentHint = 'motion';
      this.track = out;
      return out;
    } catch (e) {
      console.warn('studio look', e);
      this.stop();
      return raw;
    }
  },
  stop() {
    if (this.loopOff) { this.loopOff(); this.loopOff = null; }
    if (this.video) this.video.srcObject = null;
    this.video = null;
    if (this.track) { try { this.track.stop(); } catch (e) { /* ignore */ } }
    this.track = null;
    if (this.gl) { try { const x = this.gl.getExtension('WEBGL_lose_context'); if (x) x.loseContext(); } catch (e) { /* ignore */ } }
    this.gl = null;
  },
};
async function setLook(on) {
  S.look = on;
  lsSet('look', on ? '1' : '0');
  if (S.room) renderBar();
  await rebuildCam();
  if (S.room) renderBar();
}

const Blur = {
  segmenter: null, multiclass: false, raf: null, video: null, gl: null, track: null, cpu: false,
  dropSegmenter() {
    if (this.segmenter) { try { this.segmenter.close(); } catch (e) { /* already gone */ } }
    this.segmenter = null;
  },
  loadSegmenter() {
    if (this.segmenter) return Promise.resolve();
    // One load at a time, shared by everyone who asks (preload and the effect itself).
    if (!this.segLoading) this.segLoading = this.loadSegmenterNow().finally(() => { this.segLoading = null; });
    return this.segLoading;
  },
  async loadSegmenterNow() {
    // The background effect models come from Google and jsDelivr; the site administrator can turn that off.
    if (!C.cloudEffects) throw new Error('Background effects are turned off by the site administrator');
    toast(T('js_loadingbackgroundeffectsfirst'));
    const base = 'https://cdn.jsdelivr.net/npm/@mediapipe/tasks-vision@0.10.14';
    const v = await import(base + '/vision_bundle.mjs');
    const files = await v.FilesetResolver.forVisionTasks(base + '/wasm');
    const make = (model) => v.ImageSegmenter.createFromOptions(files, {
      baseOptions: { modelAssetPath: model, delegate: this.cpu ? 'CPU' : 'GPU' },
      runningMode: 'VIDEO', outputCategoryMask: false, outputConfidenceMasks: true,
    });
    // The multiclass model separates hair, face, body and clothes from the background much more cleanly than the
    // basic selfie model; fall back to the basic one on devices that cannot run it.
    // Built-in (Intel) or software graphics: the basic selfie model first. It is 2-3x lighter, so the cut-out is refreshed
    // often enough to follow you (the detailed model fell to the lightest level on Intel UHD, 26 Nov). Strong GPUs keep the detailed one.
    const weak = Net.softwareGl() || /intel/i.test(Net._gpu || '');
    const MULTI = 'https://storage.googleapis.com/mediapipe-models/image_segmenter/selfie_multiclass_256x256/float32/latest/selfie_multiclass_256x256.tflite', SELFIE = 'https://storage.googleapis.com/mediapipe-models/image_segmenter/selfie_segmenter/float16/latest/selfie_segmenter.tflite';
    try {
      this.segmenter = await make(weak ? SELFIE : MULTI);
      this.multiclass = !weak;
    } catch (e) {
      try {
        this.segmenter = await make(weak ? MULTI : SELFIE);
        this.multiclass = weak;
      } catch (e2) {
        // 30 Nov: neither model would start on the graphics chip (some laptops, Macs and tablets), which showed
        // "Background effects are not available". Run the light model on the processor instead.
        if (this.cpu) throw e2;
        this.cpu = true;
        this.segmenter = await make(SELFIE);
        this.multiclass = false;
      }
    }
  },
  async wrap(raw, mode = 'blur', opts = null) {
    // 1) Native platform blur (Chrome on some OSes) costs no CPU.
    if (mode === 'blur') try {
      const caps = raw.getCapabilities ? raw.getCapabilities() : {};
      if (caps.backgroundBlur && caps.backgroundBlur.includes(true)) {
        await raw.applyConstraints(camSize(raw, { backgroundBlur: true }));
        raw.__nativeBlur = true;
        return raw;
      }
    } catch (e) { /* fall through */ }
    // 3 Dec: test switch for the privacy prompt (add #fxfail to the address)
    if (/fxfail/.test(location.hash)) { this.failed = true; return raw; }
    // 2) MediaPipe segmentation on a small copy of the frame, then a GPU compositor that refines the edge with the
    //    full-resolution picture (joint bilateral upsampling), smooths it over time to stop flicker, and blends softly.
    try {
      const studio = false;
      await this.loadSegmenter();
      const st = raw.getSettings();
      const video = h('video', { muted: true, playsinline: true });
      video.srcObject = new MediaStream([raw]);
      await video.play();
      const w = video.videoWidth || st.width || 1280;
      const hh = video.videoHeight || st.height || 720;
      const fps = Math.min(30, Math.round(st.frameRate || 30));
      // Segmentation input: 256 px wide, same aspect as the camera.
      // Square, like the detector's own input (it squares whatever it is given).
      const sw = studio ? 512 : 256;
      const sh = sw;
      const small = h('canvas', { width: sw, height: sh });
      const sctx = small.getContext('2d');
      const mask = new Uint8Array(sw * sh);
      let prev = new Float32Array(sw * sh);
      let prevB = new Float32Array(sw * sh);
      let prevS = new Uint8Array(sw * sh), prevSB = new Uint8Array(sw * sh); // last solid silhouette (0/1), for hole hysteresis
      let havePrev = false;
      // 2 Dec: clean plate. The app learns what the room looks like well away from you, and keeps it up to date.
      const GW = 320, GH = Math.max(9, Math.round(320 * hh / w));
      const gCan = h('canvas', { width: GW, height: GH });
      const gCtx = gCan.getContext('2d', { willReadFrequently: true });
      const plate = new Float32Array(GW * GH * 3), seen = new Uint16Array(GW * GH);
      const gCov = new Float32Array(GW * GH), gCnt = new Float32Array(GW * GH), gDist = new Float32Array(GW * GH);
      const gLum = new Float32Array(GW * GH), gStill = new Uint8Array(GW * GH);
      const pArr = new Float32Array(sw * sh), eDist = new Float32Array(sw * sh), cellOf2 = new Int32Array(sw * sh);
      const soB = new Uint8Array(sw * sh), soL = new Int32Array(sw * sh), soQ = new Int32Array(sw * sh), soM = new Uint8Array(sw * sh), soD = new Float32Array(sw * sh), soO = new Float32Array(sw * sh), soP = new Float32Array(sw * sh); let soR = null, soH = null; const soP2 = new Float32Array(sw * sh);
      // Room evidence from the clean plate (per crop pixel) and the plate-resolution camera picture.
      let plateGd = null;
      const pzRoom = new Float32Array(sw * sh);
      // 2 Dec (v2.3, with ChatGPT): head-anchored accessory memory. Headphones, a hat or a headband are learned in coordinates
      // relative to your face (centre and size of the face), so they move with your head instead of being re-detected
      // every frame. Only class 5 (accessories) seen on you, never matching the room, and seen at the same place on your
      // head from two head positions (so a chair, which stays put while your head moves, never qualifies).
      const AG = 96, AN = AG * AG;
      const acConf = new Float32Array(AN), acAlpha = new Float32Array(AN), acObs = new Uint8Array(AN), acVer = new Uint8Array(AN);
      const acPx = new Float32Array(AN), acPy = new Float32Array(AN);
      const acP = new Float32Array(sw * sh);
      let hd = null, hdSeen = 0, hdStill = 0;
      // Head-anchored lookups for a pixel of this frame's crop (3 Dec, review round 1). acP is built later in the detection,
      // so the room-memory steps that run before it use these instead of last detection's acP (which belonged to the old crop).
      const acCell = (i) => { if (!hd) return -1; const fx = mroi.x + ((i % sw) + 0.5) / sw * mroi.w, fy = mroi.y + (Math.floor(i / sw) + 0.5) / sh * mroi.h;
        const uu = (fx - hd.cx) / hd.fw, vv = (fy - hd.cy) / hd.fh; if (uu < -1.55 || uu >= 1.55 || vv < -1.7 || vv >= 1.2) return -1;
        return Math.floor((vv + 1.7) / 2.9 * AG) * AG + Math.floor((uu + 1.55) / 3.1 * AG); };
      const acAt = (i) => { const c = acCell(i); return c >= 0 && acEst[c] && acObs[c] > 8 && acVer[c] ? acAlpha[c] : 0; };
      const acCon = new Uint8Array(AN), acEst = new Uint8Array(AN); let lpx = -9, lpy = -9;
      // (1) Crop around you: the detector looks at a box around the person found last time, not the whole room, so
      //     ears, hair and fingers get more detail. The detector squares its input anyway, so the box can take your
      //     shape (less stretching than the full 16:9 frame). Normalised 0..1.
      const roi = { x: 0, y: 0, w: 1, h: 1 };
      let mroi = { x: 0, y: 0, w: 1, h: 1 }; // the box the current mask was made in
      // (3) Movement prediction: how fast the top, middle and bottom of you move sideways, used to slide the last
      //     cut-out along on frames where the detector does not run.
      const vel = [0, 0, 0];
      const lastC = [null, null, null];
      let bandY = [0.33, 0.66];
      let segAt = 0;
      // (4) Quality levels: 0 = detector every frame, full edge detail; 3 = for slow computers.
      const TIERS = [{ every: 0, guide: 640, full: true }, { every: 33, guide: 640, full: true }, { every: 50, guide: 480 }, { every: 80, guide: 320 }, { every: 125, guide: 320 }, { every: 200, guide: 256 }]; // last two: lighter levels for built-in graphics (Intel UHD drew Blur at 10 fps, 26 Nov)
      let tier = this.cpu ? 2 : 0;
      let winCost = 0, winN = 0, goodWins = 0, badWins = 0, slowRun = 0, lastTierChange = 0;
      // Where in the picture something is really moving (a waving arm), from a coarse frame-to-frame comparison of the
      // camera picture itself: the outline follows instantly there, and stays steady where nothing moves.
      const MW = 64, MH = Math.max(18, Math.round(64 * hh / w));
      const motCan = h('canvas', { width: MW, height: MH });
      const motCtx = motCan.getContext('2d', { willReadFrequently: true });
      let motPrev = null;
      const motRaw = new Float32Array(MW * MH);
      const motMap = new Float32Array(MW * MH);
      const sstep = (a, b, x) => { const t = Math.max(0, Math.min(1, (x - a) / (b - a))); return t * t * (3 - 2 * t); };
      const clamp01 = (v, lo, hi) => Math.max(lo, Math.min(hi, v));
      // Move the stored smoothing history into a new crop box, so changing the box never makes the cut-out jump.
      const moveRoi = (nx, ny, nw, nh) => {
        if (Math.abs(nx - roi.x) + Math.abs(ny - roi.y) + Math.abs(nw - roi.w) + Math.abs(nh - roi.h) < 1e-4) return;
        for (let y = 0; y < sh; y++) {
          const fy = ny + (y + 0.5) / sh * nh;
          const oy = Math.floor((fy - roi.y) / roi.h * sh);
          for (let x = 0; x < sw; x++) {
            const fx = nx + (x + 0.5) / sw * nw;
            const ox = Math.floor((fx - roi.x) / roi.w * sw);
            prevB[y * sw + x] = (ox >= 0 && oy >= 0 && ox < sw && oy < sh) ? prev[oy * sw + ox] : 0;
            prevSB[y * sw + x] = (ox >= 0 && oy >= 0 && ox < sw && oy < sh) ? prevS[oy * sw + ox] : 0;
          }
        }
      const t = prev; prev = prevB; prevB = t;
        const tS = prevS; prevS = prevSB; prevSB = tS;
        roi.x = nx; roi.y = ny; roi.w = nw; roi.h = nh;
      };
      const full = () => moveRoi(0, 0, 1, 1);
      // A box of size bw x bh centred on (cx, cy), kept inside the frame.
      const boxAt = (cx, cy, bw, bh) => [clamp01(cx - bw / 2, 0, 1 - bw), clamp01(cy - bh / 2, 0, 1 - bh), bw, bh];
      // After each detection: find you, plan the next crop box and measure sideways speed per band.
      const track = (now) => {
        let x0 = sw, x1 = -1, y0 = sh, y1 = -1, n = 0;
        for (let y = 0; y < sh; y++) {
          for (let x = 0; x < sw; x++) {
            if (mask[y * sw + x] > 128) { n++; if (x < x0) x0 = x; if (x > x1) x1 = x; if (y < y0) y0 = y; if (y > y1) y1 = y; }
          }
        }
        if (nobody || n < sw * sh * 0.004) { full(); vel[0] = vel[1] = vel[2] = 0; lastC.fill(null); return; }
        const fx = (x) => roi.x + x / sw * roi.w;
        const fy = (y) => roi.y + y / sh * roi.h;
        const bx0 = fx(x0), bx1 = fx(x1 + 1), by0 = fy(y0), by1 = fy(y1 + 1);
        // Sideways speed of the top, middle and bottom thirds of you.
        const yA = y0 + (y1 - y0) / 3, yB = y0 + 2 * (y1 - y0) / 3;
        bandY = [fy(yA), fy(yB)];
        const sx = [0, 0, 0], sn = [0, 0, 0];
        for (let y = y0; y <= y1; y++) {
          const b = y < yA ? 0 : (y < yB ? 1 : 2);
          for (let x = x0; x <= x1; x++) { if (mask[y * sw + x] > 128) { sx[b] += x; sn[b]++; } }
        }
        const dt = now - segAt;
        for (let b = 0; b < 3; b++) {
          if (sn[b] < 20) { vel[b] = 0; lastC[b] = null; continue; }
          const c = fx(sx[b] / sn[b]);
          if (lastC[b] !== null && dt > 0 && dt < 300) vel[b] = vel[b] * 0.4 + ((c - lastC[b]) / dt) * 0.6; else vel[b] = 0;
          lastC[b] = c;
        }
        // Next crop: the box around you plus a generous margin (wider when moving), at least a third of the frame.
        const speed = Math.max(Math.abs(vel[0]), Math.abs(vel[1]), Math.abs(vel[2])) * 150;
        const tw = clamp01((bx1 - bx0) * 1.3 + 0.1 + speed, 0.35, 1);
        const th = clamp01((by1 - by0) * 1.2 + 0.1, 0.35, 1);
        const [tx, ty] = boxAt((bx0 + bx1) / 2, (by0 + by1) / 2 - 0.03, tw, th);
        // You touch a side of the crop that is not the frame edge: widen straight away, no smoothing.
        const touch = (x0 <= 2 && roi.x > 0.001) || (x1 >= sw - 3 && roi.x + roi.w < 0.999)
          || (y0 <= 2 && roi.y > 0.001) || (y1 >= sh - 3 && roi.y + roi.h < 0.999);
        if (touch) {
          const nw = Math.min(1, Math.max(tw, roi.w) * 1.3);
          const nh = Math.min(1, Math.max(th, roi.h) * 1.3);
          moveRoi(...boxAt((bx0 + bx1) / 2, (by0 + by1) / 2, nw, nh));
        } else if (!(hd && hdStill >= 3) && (Math.abs(tx - roi.x) > 0.03 || Math.abs(ty - roi.y) > 0.03 || Math.abs(tw - roi.w) > 0.015 || Math.abs(th - roi.h) > 0.015)) {
          // Dead zone and easing stop the crop from jittering.
          moveRoi(roi.x + (tx - roi.x) * 0.5, roi.y + (ty - roi.y) * 0.5, roi.w + (tw - roi.w) * 0.5, roi.h + (th - roi.h) * 0.5);
        }
      };
      // Background: picture cover-fitted once, or a blurred copy of the camera each frame.
      let bgCanvas = null;
      if (mode !== 'blur') {
        const src = await Backgrounds.image(mode);
        if (src) {
          bgCanvas = h('canvas', { width: w, height: hh });
          const bx = bgCanvas.getContext('2d');
          const sc = Math.max(w / src.width, hh / src.height);
          bx.drawImage(src, (w - src.width * sc) / 2, (hh - src.height * sc) / 2, src.width * sc, src.height * sc);
        }
      }
      const blurOn = !bgCanvas;
      const out = h('canvas', { width: w, height: hh });
      const gl = out.getContext('webgl', { premultipliedAlpha: false, antialias: false });
      if (!gl) throw new Error('no webgl');
      // If the graphics chip resets (overloaded or driver problem), fall back instead of leaving a frozen picture.
      out.addEventListener('webglcontextlost', (e) => {
        e.preventDefault();
        if (this.video !== video) return;
        FxSafe.fail(studio ? 'studio' : 'background', 'graphics reset');
      });
      // Pass 1 (mid resolution): joint bilateral filter, as in Google's design. Smooths the rough model mask into an
      // even outline, letting it follow real colour edges in the picture (hair, shoulders, fingers) without catching
      // on patterns in the room. Pass 2 (full resolution): composite.
      let gw = Math.min(w, TIERS[tier].guide);
      let gh = Math.round(gw * hh / w);
      // Full-resolution edge only on real graphics cards (built-in Intel or software graphics keep the guide size).
      const fullOk = !(Net.softwareGl() || /intel/i.test(Net._gpu || ''));
      let aw = TIERS[tier].full && fullOk ? w : gw, ah = TIERS[tier].full && fullOk ? hh : gh; // size of the edge picture
      const vs = 'attribute vec2 p;varying vec2 uv;void main(){uv=vec2(p.x*.5+.5,.5-p.y*.5);gl_Position=vec4(p,0.,1.);}';
      // The mask arrives for the crop box (roi); outside it is room, unless the box edge is the frame edge (lim).
      // shf slides each third of you sideways by the predicted movement on frames without a fresh detection.
      const fsGuide = `precision highp float;varying vec2 uv;uniform sampler2D vid,msk;uniform vec2 gpx,bnd;uniform vec3 shf;uniform vec4 roi,lim;uniform float rad;
float mk(vec2 o){float s=mix(mix(shf.x,shf.y,smoothstep(bnd.x-.06,bnd.x+.06,o.y)),shf.z,smoothstep(bnd.y-.06,bnd.y+.06,o.y));
vec2 q=(vec2(o.x-s,o.y)-roi.xy)/roi.zw;if(q.x<lim.x||q.y<lim.y||q.x>lim.z||q.y>lim.w)return 0.;return texture2D(msk,clamp(q,0.,1.)).r;}
void main(){vec3 c0=texture2D(vid,uv).rgb;float s=0.;float ws=0.;float g=0.;float gs=0.;
for(int i=-3;i<=3;i++){for(int j=-3;j<=3;j++){vec2 d=vec2(float(i),float(j));vec2 o=uv+d*gpx*rad;vec3 dc=texture2D(vid,o).rgb-c0;
float m=mk(o);float sp=exp(-dot(d,d)*.18);float w=sp*exp(-dot(dc,dc)*20.);s+=m*w;ws+=w;g+=m*sp;gs+=sp;}}
/* mostly the smooth shape of you (even outline that follows your head), nudged by colour edges so it sits on
   your real edge; colour alone would let a dark room behind dark hair bulge into the outline */
/* colour may pull the outline in freely, but only push it out a little: a room the same colour as your clothes
   (white board behind a white shirt) can't be pulled in with you */
float gm=g/gs;float eW=1.-smoothstep(.2,.48,abs(gm-.5));float r=clamp(gm+clamp(0.5*eW*(s/max(ws,1e-5)-gm),-0.1,0.1),0.,1.);gl_FragColor=vec4(r,0.,r,1.);}`;
      // Edge-aware portrait blur: downsample the background separately, then apply a smooth Gaussian blur.
      // Carrying each pixel's background weight with its colour keeps the subject out of the blur.
      const fsDown = `precision mediump float;varying vec2 uv;uniform sampler2D vid,alp;uniform vec2 vpx;
float al(vec2 p){return texture2D(alp,vec2(p.x,1.-p.y)).r;}
void main(){vec3 s=vec3(0.);float ws=0.;vec3 all=vec3(0.);
for(int i=0;i<4;i++){for(int j=0;j<4;j++){vec2 o=uv+(vec2(float(i),float(j))-1.5)*vpx;vec3 c=texture2D(vid,o).rgb;float w=1.-smoothstep(.12,.45,al(o));
s+=c*w;ws+=w;all+=c;}}
gl_FragColor=vec4(ws>.01?s/ws:all/16.,ws/16.);}`;
      const fsBlur = `precision mediump float;varying vec2 uv;uniform sampler2D src;uniform vec2 dir;
vec4 fb(vec2 p){return texture2D(src,vec2(p.x,1.-p.y));}
void main(){vec3 s=vec3(0.);float ws=0.;float kw=0.;vec3 all=vec3(0.);
for(int i=-6;i<=6;i++){float k=exp(-float(i*i)/14.);vec4 t=fb(uv+dir*float(i));s+=t.rgb*t.a*k;ws+=t.a*k;kw+=k;all+=t.rgb*k;}
gl_FragColor=vec4(ws>.0005?s/ws:all/kw,ws/kw);}`;
      // Composite: you over the blurred room (or the picture), one plain alpha blend, the same alpha in both modes
      // (3 Dec, .11: the edge recolouring, the picture-only colour subtraction and the extra edge mix were removed; they
      // pulled room and skin colours into the edge and thinned the headphones).
      const fs = `precision mediump float;varying vec2 uv;uniform sampler2D vid,alp,bg,blr;uniform float bb,zm;
float al(vec2 p){return texture2D(alp,vec2(p.x,1.-p.y)).r;}
void main(){vec2 U=.5+(uv-.5)/zm;vec3 c=texture2D(vid,U).rgb;float r=al(U);
vec3 room=texture2D(blr,vec2(U.x,1.-U.y)).rgb;

/* unsure = room: the outline sits on the 50% line of the guide (a soft step from 0.3 to 0.7) */
float a=smoothstep(0.3,0.7,r);
vec3 b=bb>.5?room:texture2D(bg,uv).rgb;
gl_FragColor=vec4(mix(b,c,a),1.);}`;
      const sh_ = (type, src) => { const x = gl.createShader(type); gl.shaderSource(x, src); gl.compileShader(x); if (!gl.getShaderParameter(x, gl.COMPILE_STATUS)) throw new Error(gl.getShaderInfoLog(x)); return x; };
      const prog = (f) => { const p = gl.createProgram(); gl.attachShader(p, sh_(gl.VERTEX_SHADER, vs)); gl.attachShader(p, sh_(gl.FRAGMENT_SHADER, f)); gl.linkProgram(p); if (!gl.getProgramParameter(p, gl.LINK_STATUS)) throw new Error('blur pass did not link: ' + gl.getProgramInfoLog(p)); return p; };
      const pG = prog(fsGuide);
      const pr = prog(fs);
      const pD = prog(fsDown);
      const pB = prog(fsBlur);
      const buf = gl.createBuffer();
      gl.bindBuffer(gl.ARRAY_BUFFER, buf);
      gl.bufferData(gl.ARRAY_BUFFER, new Float32Array([-1, -1, 1, -1, -1, 1, 1, 1]), gl.STATIC_DRAW);
      [pG, pr, pD, pB].forEach((p) => { const l = gl.getAttribLocation(p, 'p'); gl.enableVertexAttribArray(l); gl.vertexAttribPointer(l, 2, gl.FLOAT, false, 0, 0); });
      gl.pixelStorei(gl.UNPACK_ALIGNMENT, 1);
      const mkTex = (unit) => {
        const t = gl.createTexture();
        gl.activeTexture(gl.TEXTURE0 + unit);
        gl.bindTexture(gl.TEXTURE_2D, t);
        [gl.TEXTURE_WRAP_S, gl.TEXTURE_WRAP_T].forEach((k) => gl.texParameteri(gl.TEXTURE_2D, k, gl.CLAMP_TO_EDGE));
        [gl.TEXTURE_MIN_FILTER, gl.TEXTURE_MAG_FILTER].forEach((k) => gl.texParameteri(gl.TEXTURE_2D, k, gl.LINEAR));
        return t;
      };
      const tVid = mkTex(0);
      const tMsk = mkTex(1);
      const tBg = mkTex(2);
      const tAlp = mkTex(3);
      gl.texImage2D(gl.TEXTURE_2D, 0, gl.RGBA, aw, ah, 0, gl.RGBA, gl.UNSIGNED_BYTE, null);
      const mkFb = (tex) => {
        const f = gl.createFramebuffer();
        gl.bindFramebuffer(gl.FRAMEBUFFER, f);
        gl.framebufferTexture2D(gl.FRAMEBUFFER, gl.COLOR_ATTACHMENT0, gl.TEXTURE_2D, tex, 0);
        if (gl.checkFramebufferStatus(gl.FRAMEBUFFER) !== gl.FRAMEBUFFER_COMPLETE) throw new Error('blur framebuffer incomplete');
        gl.bindFramebuffer(gl.FRAMEBUFFER, null);
        return f;
      };
      const fb = mkFb(tAlp);
      // Quarter-size blur buffers (A and B, used in turn).
      const bw = Math.max(32, Math.round(w / 4));
      const bh = Math.max(18, Math.round(hh / 4));
      const tA = mkTex(4);
      gl.texImage2D(gl.TEXTURE_2D, 0, gl.RGBA, bw, bh, 0, gl.RGBA, gl.UNSIGNED_BYTE, null);
      const tB = mkTex(5);
      gl.texImage2D(gl.TEXTURE_2D, 0, gl.RGBA, bw, bh, 0, gl.RGBA, gl.UNSIGNED_BYTE, null);
      const fbA = mkFb(tA);
      const fbB = mkFb(tB);
      // Studio look and Smooth skin as extra passes in this same graphics context (26 Nov): the camera frame is uploaded
      // once and the result captured once, instead of three chained stages. Their own shaders (LOOK_FS, SMOOTH_FS).
      // These passes draw with uv.y going up, so their output sits in memory the same way as an uploaded camera frame.
      let pre = null;
      if (opts && (opts.look || opts.smooth)) {
        const vsPre = 'attribute vec2 p;varying vec2 uv;void main(){uv=vec2(p.x*.5+.5,p.y*.5+.5);gl_Position=vec4(p,0.,1.);}';
        const mkPre = (f) => {
          const p = gl.createProgram();
          gl.attachShader(p, sh_(gl.VERTEX_SHADER, vsPre));
          gl.attachShader(p, sh_(gl.FRAGMENT_SHADER, f));
          gl.linkProgram(p);
          if (!gl.getProgramParameter(p, gl.LINK_STATUS)) throw new Error('effect pass did not link');
          const l = gl.getAttribLocation(p, 'p');
          gl.bindBuffer(gl.ARRAY_BUFFER, buf);
          gl.enableVertexAttribArray(l);
          gl.vertexAttribPointer(l, 2, gl.FLOAT, false, 0, 0);
          gl.useProgram(p);
          gl.uniform1i(gl.getUniformLocation(p, 't'), 7);
          gl.uniform2f(gl.getUniformLocation(p, 'px'), 1 / w, 1 / hh);
          return p;
        };
        // The camera picture texture becomes the output of these passes.
        gl.activeTexture(gl.TEXTURE0);
        gl.bindTexture(gl.TEXTURE_2D, tVid);
        gl.texImage2D(gl.TEXTURE_2D, 0, gl.RGBA, w, hh, 0, gl.RGBA, gl.UNSIGNED_BYTE, null);
        const fbVid = mkFb(tVid);
        const passes = [];
        if (opts.look) {
          const p = mkPre(LOOK_FS);
          gl.uniform4f(gl.getUniformLocation(p, 'crop'), 0, 0, 1, 1);
          gl.uniform1f(gl.getUniformLocation(p, 'room'), 0); // a background effect is on: the room is replaced anyway
          passes.push({ p, look: Look.engine(video), uGain: gl.getUniformLocation(p, 'gain'), uLift: gl.getUniformLocation(p, 'lift'), uFc: gl.getUniformLocation(p, 'fc'), uFr: gl.getUniformLocation(p, 'fr') });
          Look.ok = true;
        }
        if (opts.smooth) { passes.push({ p: mkPre(SMOOTH_FS) }); Smooth.ok = true; }
        let tMid = null, fbMid = null;
        if (passes.length > 1) {
          tMid = mkTex(7);
          gl.texImage2D(gl.TEXTURE_2D, 0, gl.RGBA, w, hh, 0, gl.RGBA, gl.UNSIGNED_BYTE, null);
          fbMid = mkFb(tMid);
        }
        const tRaw = mkTex(7);
        pre = () => {
          const now = performance.now();
          gl.activeTexture(gl.TEXTURE7);
          gl.bindTexture(gl.TEXTURE_2D, tRaw);
          gl.texImage2D(gl.TEXTURE_2D, 0, gl.RGB, gl.RGB, gl.UNSIGNED_BYTE, video);
          gl.viewport(0, 0, w, hh);
          passes.forEach((s, i) => {
            if (i > 0) gl.bindTexture(gl.TEXTURE_2D, tMid);
            gl.bindFramebuffer(gl.FRAMEBUFFER, i === passes.length - 1 ? fbVid : fbMid);
            gl.useProgram(s.p);
            if (s.look) {
              const c = s.look(now);
              gl.uniform3f(s.uGain, c.g[0], c.g[1], c.g[2]);
              gl.uniform1f(s.uLift, c.lift);
              gl.uniform2f(s.uFc, c.fx, c.fy);
              gl.uniform1f(s.uFr, c.fr);
            }
            gl.drawArrays(gl.TRIANGLE_STRIP, 0, 4);
          });
          gl.bindFramebuffer(gl.FRAMEBUFFER, null);
          gl.activeTexture(gl.TEXTURE0);
          gl.bindTexture(gl.TEXTURE_2D, tVid);
        };
        // Leave the state as the rest of the setup expects it.
        gl.bindFramebuffer(gl.FRAMEBUFFER, null);
      }
      gl.useProgram(pD);
      gl.uniform1i(gl.getUniformLocation(pD, 'vid'), 0);
      gl.uniform1i(gl.getUniformLocation(pD, 'alp'), 3);
      gl.uniform2f(gl.getUniformLocation(pD, 'vpx'), 1 / w, 1 / hh);
      gl.useProgram(pB);
      const uSrc = gl.getUniformLocation(pB, 'src');
      const uDir = gl.getUniformLocation(pB, 'dir');
      gl.useProgram(pG);
      gl.uniform1i(gl.getUniformLocation(pG, 'vid'), 0);
      gl.uniform1i(gl.getUniformLocation(pG, 'msk'), 1);
      const uGpx = gl.getUniformLocation(pG, 'gpx');
      const uRoi = gl.getUniformLocation(pG, 'roi');
      const uLim = gl.getUniformLocation(pG, 'lim');
      const uShf = gl.getUniformLocation(pG, 'shf');
      const uBnd = gl.getUniformLocation(pG, 'bnd');
      const uRad = gl.getUniformLocation(pG, 'rad');
      gl.uniform1f(uRad, 1.8);
      gl.uniform2f(uGpx, 1 / gw, 1 / gh);
      // Change the edge-detail resolution (quality levels).
      const setGuide = (n, fullRes) => {
        gw = Math.min(w, n);
        gh = Math.round(gw * hh / w);
        aw = fullRes ? w : gw; ah = fullRes ? hh : gh;
        gl.activeTexture(gl.TEXTURE3);
        gl.bindTexture(gl.TEXTURE_2D, tAlp);
        gl.texImage2D(gl.TEXTURE_2D, 0, gl.RGBA, aw, ah, 0, gl.RGBA, gl.UNSIGNED_BYTE, null);
        gl.useProgram(pG);
        gl.uniform2f(uGpx, 1 / gw, 1 / gh);
      };
      const setTier = (t) => {
        t = Math.max(0, Math.min(TIERS.length - 1, t));
        if (t === tier) return;
        tier = t;
        lastTierChange = performance.now();
        goodWins = badWins = 0;
        setGuide(TIERS[t].guide, !!TIERS[t].full && fullOk);
      };
      this.quality = () => ({ tier, roi: { ...roi }, vel: vel.slice() }); // for testing
      this.setTier = setTier;
      gl.useProgram(pr);
      gl.uniform1i(gl.getUniformLocation(pr, 'vid'), 0);
      gl.uniform1i(gl.getUniformLocation(pr, 'bg'), 2);
      gl.uniform1i(gl.getUniformLocation(pr, 'alp'), 3);
      gl.uniform1i(gl.getUniformLocation(pr, 'blr'), 4);
      gl.uniform1f(gl.getUniformLocation(pr, 'bb'), blurOn ? 1 : 0);
      const uZm = gl.getUniformLocation(pr, 'zm');
      gl.uniform1f(uZm, 1);
      let zCur = 1; // Studio look zoom in the merged pass (2 Dec): the cut-out still sees the whole camera picture
      // Blur strength (the slider): the spacing of the blur samples. 0 = light, 1 = strong. Changes live.
      let step = 2;
      const setAmount = (amt) => { step = 1.0 + 2.6 * Math.max(0, Math.min(1, amt)); }; // stronger, closer to Google Meet (2 Dec)
      setAmount(S.blurAmt);
      this.setAmount = setAmount;
      if (bgCanvas) {
        gl.activeTexture(gl.TEXTURE2);
        gl.bindTexture(gl.TEXTURE_2D, tBg);
        gl.texImage2D(gl.TEXTURE_2D, 0, gl.RGB, gl.RGB, gl.UNSIGNED_BYTE, bgCanvas);
      }
      this.video = video;
      this.gl = gl;
      FxSafe.mark(studio ? 'studio' : 'standard');
      let lastT = -1;
      let lastMark = 0;
      let lastSeg = 0;
      let lastFullCheck = 0, nobody = false; // whole-picture check (2 Dec)
      const frame = () => {
        if (this.video !== video) return;
        try {
        if (performance.now() - lastMark > 5000) { lastMark = performance.now(); FxSafe.mark(studio ? 'studio' : 'standard'); }
        if (gl.isContextLost()) return FxSafe.fail(studio ? 'studio' : 'background', 'graphics lost');
        if (video.readyState >= 2 && video.currentTime !== lastT) {
          lastT = video.currentTime;
          // The person cut-out runs about 15 times a second (smoothed between runs); the picture itself is drawn
          // at the full camera frame rate. This halves the work and keeps video smooth on ordinary computers.
          // Recompute the cut-out for each camera frame so it stays aligned with movement and avoids edge halos.
          // Slower computers without graphics
          // acceleration for the detector do it every other frame.
          const t0 = performance.now();
          const segNow = studio || t0 - lastSeg >= TIERS[tier].every;
          if (segNow) {
            lastSeg = t0;
            mroi = { x: roi.x, y: roi.y, w: roi.w, h: roi.h };
            sctx.drawImage(video, roi.x * w, roi.y * hh, roi.w * w, roi.h * hh, 0, 0, sw, sh);
          }
                    // 2 Dec: whole-picture check. The detector normally sees a crop around you (more detail), but a crop shows none
          // of the room, so once you leave it takes the empty chair for you and the crop stays locked on it (measured:
          // whole picture 2% person, crop 18-28%). About 1.5 times a second, also look at the whole picture:
          // - nobody there (no hair or face seen by the detailed model): blur everything and stop
          //   cropping until someone appears;
          // - the whole picture finds far less of a person inside the crop than the crop's own cut-out: the crop is
          //   stale, so start again from the whole picture.
          if (!studio && segNow && t0 - lastFullCheck > 650) {
            lastFullCheck = t0;
            sctx.drawImage(video, 0, 0, w, hh, 0, 0, sw, sh);
            let fullAll = 0, fullIn = 0, headPx = 0, maskIn = 0;
            this.segmenter.segmentForVideo(small, t0 - 1, (res) => {
              const ms = res.confidenceMasks;
              const c0 = ms[0].getAsFloat32Array();
              const hairC = this.multiclass && ms[1] ? ms[1].getAsFloat32Array() : null;
              const faceC = this.multiclass && ms[3] ? ms[3].getAsFloat32Array() : null;
              for (let y = 0; y < sh; y++) {
                const fy = (y + 0.5) / sh;
                const inY = fy >= roi.y && fy <= roi.y + roi.h;
                for (let x = 0; x < sw; x++) {
                  const i = y * sw + x;
                  const p = this.multiclass ? 1 - c0[i] : c0[i];
                  if (p > 0.5) {
                    fullAll++;
                    const fx = (x + 0.5) / sw;
                    if (inY && fx >= roi.x && fx <= roi.x + roi.w) fullIn++;
                  }
                  if (hairC && (hairC[i] > 0.5 || faceC[i] > 0.5)) headPx++;
                }
              }
            });
            for (let i = 0; i < mask.length; i++) if (mask[i] > 128) maskIn++;
            const N = sw * sh;
            const wasNobody = nobody;
            // Detailed model: nobody unless it sees hair or a face (an empty chair scores 2-8% "person" but 0% hair and
            // face), or a big person area (someone close with their head out of shot). Basic model: almost no person.
            nobody = this.multiclass ? (headPx < N * 0.002 && fullAll < N * 0.15) : fullAll < N * 0.015;
            const cropped = roi.w < 0.999 || roi.h < 0.999;
            const maskArea = maskIn * roi.w * roi.h / N;
            const stale = cropped && maskArea > 0.01 && fullIn / N < maskArea * 0.35;
            if (stale || (nobody && cropped) || (wasNobody && !nobody)) {
              full();
              prev.fill(0); havePrev = false;
              vel[0] = vel[1] = vel[2] = 0; lastC.fill(null);
            }
            sctx.drawImage(video, roi.x * w, roi.y * hh, roi.w * w, roi.h * hh, 0, 0, sw, sh);
            mroi = { x: roi.x, y: roi.y, w: roi.w, h: roi.h };
          }
          if (!studio && segNow) this.segmenter.segmentForVideo(small, t0, (res) => {
            const ms = res.confidenceMasks;
            const bgConf = ms[0].getAsFloat32Array();
              const hairConf = this.multiclass && ms[1] ? ms[1].getAsFloat32Array() : null; // multiclass category 1 = hair
          const faceH = this.multiclass && ms[3] ? ms[3].getAsFloat32Array() : null; // face counts as head too (2 Dec)
            // Person = 1 - background (multiclass category 0 is background; the basic model's single mask is the person).
            // (2) Motion map: where the picture changed since the last detection (a coarse 64-wide grid), used by the outline.
            motCtx.drawImage(video, 0, 0, MW, MH);
            const md = motCtx.getImageData(0, 0, MW, MH).data;
            const lum = new Float32Array(MW * MH);
            for (let i = 0; i < lum.length; i++) lum[i] = (md[i * 4] * 0.299 + md[i * 4 + 1] * 0.587 + md[i * 4 + 2] * 0.114) / 255;
            for (let i = 0; i < lum.length; i++) motRaw[i] = motPrev ? sstep(.025, .1, Math.abs(lum[i] - motPrev[i])) : 0;
            motPrev = lum;
            // Spread each moving cell to its neighbours, so the whole edge of a moving arm counts as moving.
            for (let y = 0; y < MH; y++) {
              for (let x = 0; x < MW; x++) {
                let m = 0;
                for (let dy = -1; dy <= 1; dy++) {
                  const yy = Math.min(MH - 1, Math.max(0, y + dy)) * MW;
                  for (let dx = -1; dx <= 1; dx++) m = Math.max(m, motRaw[yy + Math.min(MW - 1, Math.max(0, x + dx))]);
                }
                motMap[y * MW + x] = m;
              }
            }
            // 2 Dec: clean plate. Near your outline, a pixel the model calls "you" that looks exactly like the room learned at that
          // spot is the room (a chair wing or a stair rail touching your head, chair pieces as you walk back in). Never deep
          // inside you, never face or skin. The room is learned only well away from you (8 cells, about 32 camera pixels) and
          // only where the picture has stayed unchanged for 5 frames, so a moving arm or motion blur is never stored as room.
          // Tested on a recorded 3.5-minute routine against the previous engine: chair wing, stair rail and walk-in chair
          // pieces gone, no holes in the person, empty room unchanged; about 9 ms more per frame. Off on the lightest levels.
          {
            for (let i = 0; i < pArr.length; i++) pArr[i] = this.multiclass ? 1 - bgConf[i] : bgConf[i];
            plateGd = null;
            if (tier <= 2) {
              gCtx.drawImage(video, 0, 0, GW, GH);
              const gd = gCtx.getImageData(0, 0, GW, GH).data;
              const p5T = this.multiclass && ms[5] ? ms[5].getAsFloat32Array() : null;
              plateGd = gd;
              const skinC = this.multiclass && ms[2] ? ms[2].getAsFloat32Array() : null;
              const faceC2 = this.multiclass && ms[3] ? ms[3].getAsFloat32Array() : null;
              const NG = GW * GH, NM = sw * sh;
              gCov.fill(0); gCnt.fill(0);
              for (let y = 0; y < sh; y++) {
                const gy = Math.min(GH - 1, ((mroi.y + (y + 0.5) / sh * mroi.h) * GH) | 0) * GW;
                for (let x = 0; x < sw; x++) {
                  const i = y * sw + x;
                  const c = gy + Math.min(GW - 1, ((mroi.x + (x + 0.5) / sw * mroi.w) * GW) | 0);
                  cellOf2[i] = c; gCov[c] += pArr[i]; gCnt[c]++;
                }
              }
              for (let c = 0; c < NG; c++) gDist[c] = (!nobody && gCnt[c] && gCov[c] / gCnt[c] > 0.1) ? 0 : 1e9;
              for (let y = 0; y < GH; y++) for (let x = 0; x < GW; x++) { const c = y * GW + x; let d = gDist[c]; if (!d) continue;
                if (x > 0) d = Math.min(d, gDist[c - 1] + 1); if (y > 0) d = Math.min(d, gDist[c - GW] + 1); gDist[c] = d; }
              for (let y = GH - 1; y >= 0; y--) for (let x = GW - 1; x >= 0; x--) { const c = y * GW + x; let d = gDist[c]; if (!d) continue;
                if (x < GW - 1) d = Math.min(d, gDist[c + 1] + 1); if (y < GH - 1) d = Math.min(d, gDist[c + GW] + 1); gDist[c] = d; }
              for (let c = 0; c < NG; c++) {
                const L = gd[c * 4] * 0.3 + gd[c * 4 + 1] * 0.59 + gd[c * 4 + 2] * 0.11;
                gStill[c] = Math.abs(L - gLum[c]) < 6 ? Math.min(255, gStill[c] + 1) : 0;
                gLum[c] = L;
                if (gDist[c] >= 8 && gStill[c] >= 5) {
                  const k3 = c * 3, al = seen[c] ? 0.05 : 1;
                  plate[k3] += (gd[c * 4] - plate[k3]) * al; plate[k3 + 1] += (gd[c * 4 + 1] - plate[k3 + 1]) * al; plate[k3 + 2] += (gd[c * 4 + 2] - plate[k3 + 2]) * al;
                  if (seen[c] < 1000) seen[c]++;
                }
              }
              for (let i = 0; i < NM; i++) eDist[i] = pArr[i] > 0.5 ? 1e9 : 0;
              for (let y = 0; y < sh; y++) for (let x = 0; x < sw; x++) { const i = y * sw + x; let d = eDist[i]; if (!d) continue;
                if (x > 0) d = Math.min(d, eDist[i - 1] + 1); if (y > 0) d = Math.min(d, eDist[i - sw] + 1); eDist[i] = d; }
              for (let y = sh - 1; y >= 0; y--) for (let x = sw - 1; x >= 0; x--) { const i = y * sw + x; let d = eDist[i]; if (!d) continue;
                if (x < sw - 1) d = Math.min(d, eDist[i + 1] + 1); if (y < sh - 1) d = Math.min(d, eDist[i + sw] + 1); eDist[i] = d; }
              for (let i = 0; i < NM; i++) {
                const p = pArr[i];
                if (p < 0.05 || eDist[i] > 10) continue;
                const c = cellOf2[i];
                if (seen[c] < 15) continue;
                if (faceC2 && faceC2[i] > 0.4) continue;
                if (skinC && skinC[i] > 0.6) continue;
                if (hairConf && hairConf[i] > 0.4) continue; // never trim hair (2 Dec)
                if (acAt(i) > 0) continue; // never trim verified headphones / hat (v2.3)
                if (p5T && p5T[i] > 0.3 && acCell(i) >= 0) continue; // nor what the model sees as headphones / hat this frame, around your head only
                const k3 = c * 3, dr = gd[c * 4] - plate[k3], dg = gd[c * 4 + 1] - plate[k3 + 1], db = gd[c * 4 + 2] - plate[k3 + 2];
                pArr[i] = p * sstep(14, 32, Math.sqrt(dr * dr + dg * dg + db * db));
              }
            }
          }
          // Room evidence (clean plate)
          {
            // background memory (clean plate) as evidence of room; never on skin, face or hair
            pzRoom.fill(0);
            if (plateGd) {
              const skA = this.multiclass && ms[2] ? ms[2].getAsFloat32Array() : null;
              const fcA = this.multiclass && ms[3] ? ms[3].getAsFloat32Array() : null;
              for (let i = 0; i < sw * sh; i++) {
                const c2 = cellOf2[i];
                if (seen[c2] < 15) continue;
                if ((skA && skA[i] > 0.5) || (fcA && fcA[i] > 0.3) || (hairConf && hairConf[i] > 0.3) || acAt(i) > 0) continue;
                const k3 = c2 * 3, dr = plateGd[c2 * 4] - plate[k3], dg = plateGd[c2 * 4 + 1] - plate[k3 + 1], db = plateGd[c2 * 4 + 2] - plate[k3 + 2];
                pzRoom[i] = 1 - sstep(10, 26, Math.sqrt(dr * dr + dg * dg + db * db));
              }
            }
            this.ffDbg = { mask, roi: mroi };
          }
          // v2.3: head-anchored accessory memory, per detection
          {
            const fcA = this.multiclass && ms[3] ? ms[3].getAsFloat32Array() : null;
            const p5A = this.multiclass && ms[5] ? ms[5].getAsFloat32Array() : null;
            acP.fill(0);
            let nF = 0, sx = 0, sy = 0, x0 = 1e9, x1 = -1, y0 = 1e9, y1 = -1;
            if (fcA && !nobody) for (let y = 0; y < sh; y++) for (let x = 0; x < sw; x++) if (fcA[y * sw + x] > 0.5) { nF++; sx += x; sy += y; if (x < x0) x0 = x; if (x > x1) x1 = x; if (y < y0) y0 = y; if (y > y1) y1 = y; }
            if (nF >= 30) {
              const raw = { cx: mroi.x + (sx / nF + 0.5) / sw * mroi.w, cy: mroi.y + (sy / nF + 0.5) / sh * mroi.h, fw: (x1 - x0 + 1) / sw * mroi.w, fh: (y1 - y0 + 1) / sh * mroi.h };
              const pxw = sw / mroi.w, pxh = sh / mroi.h; // mask pixels per frame unit
              if (!hd) hd = raw;
              const dmv = Math.max(Math.abs(raw.cx - hd.cx) * pxw, Math.abs(raw.cy - hd.cy) * pxh), dsc = Math.abs(raw.fw - hd.fw) / hd.fw;
              // still head (within the face detector's own wobble): hold the head position steady; moving: follow at once
              hdStill = (dmv < 1.5 && dsc < 0.04) ? hdStill + 1 : 0;
              const bl = hdStill >= 3 ? 0.1 : 1;
              hd = { cx: hd.cx + (raw.cx - hd.cx) * bl, cy: hd.cy + (raw.cy - hd.cy) * bl, fw: hd.fw + (raw.fw - hd.fw) * bl, fh: hd.fh + (raw.fh - hd.fh) * bl };
              hdSeen = t0;
              const still = hdStill >= 3;
              const cellPos = new Uint8Array(AN); let nEst = 0; // once-per-detection marker per cell
              // learning only from new head positions (3 mask px from the last pose learned), never while still, so a still
              // chair can never become part of you; established cells are capped at 0.75x the face area
              const learnNow = !still && Math.max(Math.abs(hd.cx - lpx) * pxw, Math.abs(hd.cy - lpy) * pxh) > 3;
              let nEstC = 0; for (let c = 0; c < AN; c++) nEstC += acEst[c];
              const cap = 0.75 * (AG / 3.1) * (AG / 2.9);
              for (let y = 0; y < sh; y++) {
                const fyy = mroi.y + (y + 0.5) / sh * mroi.h, vv = (fyy - hd.cy) / hd.fh;
                if (vv < -1.7 || vv >= 1.2) continue;
                const cy2 = Math.floor((vv + 1.7) / 2.9 * AG) * AG;
                for (let x = 0; x < sw; x++) {
                  const fxx = mroi.x + (x + 0.5) / sw * mroi.w, uu = (fxx - hd.cx) / hd.fw;
                  if (uu < -1.55 || uu >= 1.55) continue;
                  const c = cy2 + Math.floor((uu + 1.55) / 3.1 * AG), i = y * sw + x;
                  const pers = pArr[i], p5 = p5A ? p5A[i] : 0, room = pzRoom[i] > 0.6;
                  if (room) { acConf[c] = 0; acAlpha[c] = 0; acObs[c] = 0; acVer[c] = 0; acEst[c] = 0; cellPos[c] = 2; continue; }
                  const cand = p5 > 0.35 && pers > 0.65 && pzRoom[i] < 0.3 && (!fcA || fcA[i] < 0.3);
                  if (cellPos[c] === 0) { // once per cell per detection
                    cellPos[c] = 1;
                    const was = acConf[c] > 0.8 && acObs[c] > 8 && acVer[c];
                    if (!still && acObs[c]) { // moving head: re-check every learned cell; 5 clear misses = not yours
                      if (p5 > 0.25 && pers > 0.5) acCon[c] = 0;
                      else if (p5 < 0.1 && pers < 0.2 && ++acCon[c] >= 5) { acConf[c] = 0; acAlpha[c] = 0; acObs[c] = 0; acVer[c] = 0; acEst[c] = 0; acCon[c] = 0; }
                    }
                    if (cand && !learnNow) { /* still head: keep, do not learn */ }
                    else if (cand) {
                      if (!acObs[c]) { acPx[c] = hd.cx; acPy[c] = hd.cy; }
                      acConf[c] += 0.2 * (1 - acConf[c]); if (acObs[c] < 255) acObs[c]++;
                      if (!acVer[c] && Math.max(Math.abs(hd.cx - acPx[c]) * pxw, Math.abs(hd.cy - acPy[c]) * pxh) >= 3) acVer[c] = 1;
                    } else {
                      if (pers < 0.08 && !(was && still)) acConf[c] *= 0.9; // established + still head: no decay
                    }
                  }
                  if (cand) acAlpha[c] = Math.max(acAlpha[c], pers);
                  if (!acEst[c] && acConf[c] > 0.8 && acObs[c] > 8 && acVer[c] && nEstC < cap) { acEst[c] = 1; nEstC++; }
                  if (acEst[c] && acConf[c] <= 0.8) acEst[c] = 0;
                  const est = acEst[c] && acObs[c] > 8 && acVer[c];
                  if (est) { acP[i] = acAlpha[c]; nEst++; }
                }
              }
              this.acN = nEst; this.acCells = nEstC;
              if (learnNow) { lpx = hd.cx; lpy = hd.cy; }
            } else if (hd && t0 - hdSeen > 250) { hd = null; acConf.fill(0); acAlpha.fill(0); acObs.fill(0); acVer.fill(0); acEst.fill(0); acCon.fill(0); }
          }
          // SOLID SILHOUETTE (3 Dec, Jamie's design, with ChatGPT): one joined shape of you plus anything you wear.
          // Inside is solid, outside is room; only the outline position is smoothed over time.
          {
            const N = sw * sh, CAP = 10;
            const pR = soR; soR = { x: mroi.x, y: mroi.y, w: mroi.w, h: mroi.h };
            // head as one object: face centre and size in camera coordinates
            let hC = null; if (faceH && !nobody) { let n = 0, ax = 0, ay = 0; for (let i = 0; i < N; i++) if (faceH[i] > 0.5) { n++; ax += i % sw; ay += (i - (i % sw)) / sw; }
              if (n > 30) hC = { x: mroi.x + (ax / n + 0.5) / sw * mroi.w, y: mroi.y + (ay / n + 0.5) / sh * mroi.h, sx: Math.sqrt(n) / sw * mroi.w, sy: Math.sqrt(n) / sh * mroi.h }; }
            const pH = soH; soH = hC; let hMov = false, hk = 1;
            if (hC && pH) { const dx = (hC.x - pH.x) / mroi.w * sw, dy = (hC.y - pH.y) / mroi.h * sh; hMov = Math.abs(dx) + Math.abs(dy) > 0.6; hk = Math.max(0.95, Math.min(1.05, 1 + (hC.sx / pH.sx - 1) * 0.8)); if (!hMov) { hC.x = pH.x; hC.y = pH.y; hk = 1; hC.sx = pH.sx; hC.sy = pH.sy; } else { hC.sx = pH.sx * hk; hC.sy = pH.sy * hk; } }
            for (let y = 0; y < sh; y++) { const my = Math.min(MH - 1, Math.floor((mroi.y + (y + 0.5) / sh * mroi.h) * MH)) * MW;
              for (let x = 0; x < sw; x++) { const mx = Math.min(MW - 1, Math.floor((mroi.x + (x + 0.5) / sw * mroi.w) * MW)); soM[y * sw + x] = motMap[my + mx] > 0.3 ? 1 : 0; } }
            // 1. connected hysteresis: pieces start only from sure pixels (over 0.6, over 0.75 on learned room) and grow through likely ones
            // (over 0.3 / 0.45 where it was you last time), so a moving arm joins at once
            soL.fill(0); let qh = 0, qt = 0;
            for (let i = 0; i < N; i++) { const p = nobody ? 0 : (plateGd ? Math.max(pArr[i], acP[i]) : pArr[i]); /* lightest levels: no room memory to check the headphone memory against */ const ch = pzRoom[i] > 0.6; const seed = p > (ch ? 0.75 : 0.6); soB[i] = (seed || (havePrev && prev[i] > 0.5 && p > (ch ? 0.45 : 0.3))) ? 1 : 0; if (seed) { soL[i] = 1; soQ[qt++] = i; } }
            while (qh < qt) { const q = soQ[qh++]; const x = q % sw, y = (q - x) / sw;
              if (x > 0 && soB[q - 1] && !soL[q - 1]) { soL[q - 1] = 1; soQ[qt++] = q - 1; } if (x < sw - 1 && soB[q + 1] && !soL[q + 1]) { soL[q + 1] = 1; soQ[qt++] = q + 1; }
              if (y > 0 && soB[q - sw] && !soL[q - sw]) { soL[q - sw] = 1; soQ[qt++] = q - sw; } if (y < sh - 1 && soB[q + sw] && !soL[q + sw]) { soL[q + sw] = 1; soQ[qt++] = q + sw; } }
            for (let i = 0; i < N; i++) soB[i] = soL[i];
            // 2. pieces: keep the biggest and any piece at least 12% of it
            soL.fill(0); let nl = 0; const sizes = [0];
            for (let s0 = 0; s0 < N; s0++) { if (!soB[s0] || soL[s0]) continue; nl++; qh = 0; qt = 0; soQ[qt++] = s0; soL[s0] = nl;
              while (qh < qt) { const q = soQ[qh++]; const x = q % sw, y = (q - x) / sw;
                if (x > 0 && soB[q - 1] && !soL[q - 1]) { soL[q - 1] = nl; soQ[qt++] = q - 1; } if (x < sw - 1 && soB[q + 1] && !soL[q + 1]) { soL[q + 1] = nl; soQ[qt++] = q + 1; }
                if (y > 0 && soB[q - sw] && !soL[q - sw]) { soL[q - sw] = nl; soQ[qt++] = q - sw; } if (y < sh - 1 && soB[q + sw] && !soL[q + sw]) { soL[q + sw] = nl; soQ[qt++] = q + sw; } }
              sizes.push(qt); }
            let big = 0; for (let l = 1; l <= nl; l++) big = Math.max(big, sizes[l]);
            let area = 0; for (let i = 0; i < N; i++) { if (soB[i] && sizes[soL[i]] < big * 0.12) soB[i] = 0; if (soB[i]) area++; }
            // chamfer distance: soO = distance to you (outside), soD = distance to room (inside)
            const cham = (D, inside) => { for (let i = 0; i < N; i++) D[i] = (soB[i] === inside) ? CAP : 0;
              for (let y = 0; y < sh; y++) for (let x = 0; x < sw; x++) { const i = y * sw + x; let d = D[i]; if (!d) continue;
                if (x > 0) d = Math.min(d, D[i - 1] + 1); if (y > 0) { d = Math.min(d, D[i - sw] + 1); if (x > 0) d = Math.min(d, D[i - sw - 1] + 1.414); if (x < sw - 1) d = Math.min(d, D[i - sw + 1] + 1.414); } D[i] = d; }
              for (let y = sh - 1; y >= 0; y--) for (let x = sw - 1; x >= 0; x--) { const i = y * sw + x; let d = D[i]; if (!d) continue;
                if (x < sw - 1) d = Math.min(d, D[i + 1] + 1); if (y < sh - 1) { d = Math.min(d, D[i + sw] + 1); if (x < sw - 1) d = Math.min(d, D[i + sw + 1] + 1.414); if (x > 0) d = Math.min(d, D[i + sw - 1] + 1.414); } D[i] = d; } };
            // 3. holes: room not reachable from the crop border. Tiny ones (16 mask pixels or less) are filled; small ones (under 4% of
            // you) only where the model on average thinks they are you (over 0.3; over 0.45 if the hole was already open last detection,
            // so it does not flicker). Room seen through the headband, between fingers or by your arm stays room. On the lightest levels
            // (no room memory) small holes are filled as before: measured, opening them there without room evidence added flicker.
            soL.fill(0); qh = 0; qt = 0;
            const seedR = (q) => { if (!soB[q] && !soL[q]) { soL[q] = 1; soQ[qt++] = q; } };
            for (let x = 0; x < sw; x++) { seedR(x); seedR((sh - 1) * sw + x); } for (let y = 0; y < sh; y++) { seedR(y * sw); seedR(y * sw + sw - 1); }
            while (qh < qt) { const q = soQ[qh++]; const x = q % sw, y = (q - x) / sw; if (x > 0) seedR(q - 1); if (x < sw - 1) seedR(q + 1); if (y > 0) seedR(q - sw); if (y < sh - 1) seedR(q + sw); }
            for (let s0 = 0; s0 < N; s0++) { if (soB[s0] || soL[s0]) continue; qh = 0; qt = 0; soQ[qt++] = s0; soL[s0] = 2; let ps = 0, pv = 0;
              while (qh < qt) { const q = soQ[qh++]; ps += Math.max(pArr[q], acP[q]); pv += havePrev ? prevS[q] : 1; const x = q % sw, y = (q - x) / sw;
                if (x > 0 && !soB[q - 1] && !soL[q - 1]) { soL[q - 1] = 2; soQ[qt++] = q - 1; } if (x < sw - 1 && !soB[q + 1] && !soL[q + 1]) { soL[q + 1] = 2; soQ[qt++] = q + 1; }
                if (y > 0 && !soB[q - sw] && !soL[q - sw]) { soL[q - sw] = 2; soQ[qt++] = q - sw; } if (y < sh - 1 && !soB[q + sw] && !soL[q + sw]) { soL[q + sw] = 2; soQ[qt++] = q + sw; } }
              const open = pv / qt < 0.5, mp = ps / qt;
              if (qt <= 16 || (qt < area * 0.04 && (!plateGd || mp > (open ? 0.45 : 0.3)))) for (let j = 0; j < qt; j++) soB[soQ[j]] = 1; }
            prevS.set(soB);
            soP2.set(soP);
            // 4. outline position (signed distance), smoothed only at the edge; inside solid, outside room
            cham(soD, 1); cham(soO, 0);
            for (let i = 0; i < N; i++) {
              const dC = soB[i] ? soD[i] - 0.5 : 0.5 - soO[i];
              let dS = dC;
              if (havePrev && pR && !nobody) {
                const fx = mroi.x + ((i % sw) + 0.5) / sw * mroi.w, fy = mroi.y + (Math.floor(i / sw) + 0.5) / sh * mroi.h;
                let px = fx, py = fy, sc = pR.w / mroi.w;
                if (hC && pH) { const rr = Math.hypot((fx - hC.x) / hC.sx, (fy - hC.y) / hC.sy), t = Math.max(0, Math.min(1, (rr - 1.6) / 0.8)), wH = 1 - t * t * (3 - 2 * t);
                  px = fx + ((pH.x + (fx - hC.x) / hk) - fx) * wH; py = fy + ((pH.y + (fy - hC.y) / hk) - fy) * wH; sc *= 1 + (hk - 1) * wH; }
                const ox = (px - pR.x) / pR.w * sw - 0.5, oy = (py - pR.y) / pR.h * sh - 0.5;
                if (ox >= 0 && oy >= 0 && ox <= sw - 1 && oy <= sh - 1) { const x0 = ox | 0, y0 = oy | 0, ax = ox - x0, ay = oy - y0, q = y0 * sw + x0, x1 = x0 < sw - 1 ? 1 : 0, y1 = y0 < sh - 1 ? sw : 0;
                  const dW = ((soP2[q] * (1 - ax) + soP2[q + x1] * ax) * (1 - ay) + (soP2[q + y1] * (1 - ax) + soP2[q + y1 + x1] * ax) * ay) * sc;
                  const res = dC - dW, k = Math.abs(res) > 2 ? 0.8 : (hMov || soM[i] ? 0.35 : 0.15);
                  const hist = Math.max(dC - 1.5, Math.min(dC + 1.5, dW)); dS = hist + (dC - hist) * k; }
              }
              soP[i] = dS;
              // 3 Dec (.11): the outline sits on the silhouette itself, no outward margin (the margin kept a ring of real room
              // round you: the "halo"), with a soft step 1 mask pixel either side. The basic model (Intel / software graphics)
              // keeps the old half-pixel margin and wider step: its outline is noisier, and without them it flickered 35% more.
              const tt = Math.max(0, Math.min(1, this.multiclass ? (dS + 1) / 2 : (dS + 2) / 3)), v = tt * tt * (3 - 2 * tt);
              prev[i] = v; mask[i] = v * 255;
            }
          }
            havePrev = true;
          });
          // Crop box and slide used for this frame's mask (the mask still belongs to the box it was made in).
          gl.useProgram(pG);
          gl.uniform4f(uRoi, mroi.x, mroi.y, mroi.w, mroi.h);
          // The edge filter's window follows the mask's detail: a tighter crop = finer mask = smaller window.
          gl.uniform1f(uRad, 1.8 * Math.max(0.5, Math.max(mroi.w, mroi.h * hh / w) * (this.radK || 1)));
          gl.uniform4f(uLim, mroi.x <= 0.001 ? -9 : 0, mroi.y <= 0.001 ? -9 : 0, mroi.x + mroi.w >= 0.999 ? 9 : 1, mroi.y + mroi.h >= 0.999 ? 9 : 1);
          gl.uniform2f(uBnd, bandY[0], bandY[1]);
          if (segNow) {
            gl.uniform3f(uShf, 0, 0, 0);
          } else {
            const ago = t0 - segAt;
            const sl = (v) => Math.max(-0.06, Math.min(0.06, v * ago));
            gl.uniform3f(uShf, sl(vel[0]), sl(vel[1]), sl(vel[2]));
          }
          gl.activeTexture(gl.TEXTURE1);
          gl.bindTexture(gl.TEXTURE_2D, tMsk);
          gl.texImage2D(gl.TEXTURE_2D, 0, gl.LUMINANCE, sw, sh, 0, gl.LUMINANCE, gl.UNSIGNED_BYTE, mask);
          // Plan the next crop after this frame's mask is uploaded with the box it was made in.
          if (segNow && !studio) { track(t0); segAt = t0; }
          gl.activeTexture(gl.TEXTURE0);
          gl.bindTexture(gl.TEXTURE_2D, tVid);
          if (pre) pre(); else gl.texImage2D(gl.TEXTURE_2D, 0, gl.RGB, gl.RGB, gl.UNSIGNED_BYTE, video);
          gl.bindFramebuffer(gl.FRAMEBUFFER, fb);
          gl.viewport(0, 0, aw, ah);
          gl.useProgram(pG);
          gl.drawArrays(gl.TRIANGLE_STRIP, 0, 4);
          gl.activeTexture(gl.TEXTURE3);
          gl.bindTexture(gl.TEXTURE_2D, tAlp);
          {
            // Room without you, quarter size (blur mode shows it; picture mode uses it to clean your edge colour) -> A; then blur A->B (across), B->A (down), twice.
            gl.viewport(0, 0, bw, bh);
            gl.bindFramebuffer(gl.FRAMEBUFFER, fbA);
            gl.useProgram(pD);
            gl.drawArrays(gl.TRIANGLE_STRIP, 0, 4);
            gl.useProgram(pB);
            // First round with tightly packed samples (removes fine detail such as book spines, so the wide rounds
            // that follow cannot leave stripes), then two wide rounds; together the same strength as the slider.
            const s0 = Math.min(step, 1);
            const s1 = Math.sqrt(Math.max(0.01, (2 * step * step - s0 * s0) / 2));
            [s0, s1, s1].forEach((st, n) => {
              gl.bindFramebuffer(gl.FRAMEBUFFER, fbB);
              gl.uniform1i(uSrc, 4);
              gl.uniform2f(uDir, st / bw, 0);
              gl.drawArrays(gl.TRIANGLE_STRIP, 0, 4);
              gl.bindFramebuffer(gl.FRAMEBUFFER, fbA);
              gl.uniform1i(uSrc, 5);
              gl.uniform2f(uDir, 0, st / bh);
              gl.drawArrays(gl.TRIANGLE_STRIP, 0, 4);
            });
          }
          gl.bindFramebuffer(gl.FRAMEBUFFER, null);
          gl.viewport(0, 0, w, hh);
          gl.useProgram(pr);
          zCur += ((opts && opts.look ? 1 + 0.4 * S.lookZoom : 1) - zCur) * 0.08;
          gl.uniform1f(uZm, zCur);
          gl.activeTexture(gl.TEXTURE3);
          gl.bindTexture(gl.TEXTURE_2D, tAlp);
          gl.drawArrays(gl.TRIANGLE_STRIP, 0, 4);
          // (4) Quality levels: step down after two slow 30-frame windows (or three very slow frames in a row),
          // step back up after five quick windows. One second between changes.
          const cost = performance.now() - t0;
          slowRun = cost > 60 ? slowRun + 1 : 0;
          Blur.drawn = (Blur.drawn || 0) + 1; // frames drawn, for Connection details
          Blur.ms = Blur.ms == null ? cost : Blur.ms * 0.9 + cost * 0.1; Blur.lvl = tier; Blur.cpuNow = !!this.cpu; Blur.levels = TIERS.length;
          // Hand this exact frame to the meeting (canvas captureStream(fps) sent only 3 of 10 drawn frames on Intel UHD).
          if (out._t) out._t.requestFrame();
          winCost += cost; winN++;
          const now = performance.now();
          if (this.fixedTier != null) { if (tier !== this.fixedTier) setTier(this.fixedTier); } else if (slowRun >= 4 && now - lastTierChange > 1000) { setTier(tier + 1); slowRun = 0; winCost = winN = 0; }
          if (winN >= 30 && this.fixedTier == null) {
            const avg = winCost / winN;
            Blur.stats = { ms: Math.round(avg), tier, cpu: !!this.cpu, at: Date.now() };
            winCost = winN = 0;
            if (avg > 30) { badWins++; goodWins = 0; } else if (avg < 14) { goodWins++; badWins = 0; } else { goodWins = badWins = 0; }
            if (now - lastTierChange > 1000) {
              if (badWins >= 2) setTier(tier + 1);
              else if (goodWins >= 5 && !(this.cpu && tier <= 1)) setTier(tier - 1);
            }
          }
        }
        } catch (err) {
          // Never leave a frozen picture or an endless error loop: hand over to the safe path once.
          return FxSafe.fail(studio ? 'studio' : 'background', err && err.message);
        }
      };
      // Keeps drawing when the tab is in the background, so the class never sees a frozen picture.
      this.loopOff = frameLoop(video, frame, () => this.video === video);
      let t = out.captureStream(0).getVideoTracks()[0];
    if (t && typeof t.requestFrame === 'function') { out._t = t; t.requestFrame(); } else { if (t) t.stop(); t = out.captureStream(fps).getVideoTracks()[0]; }
      t.contentHint = 'motion';
      this.track = t;
      return t;
    } catch (e) {
      console.warn(e);
      this.stop();
      this.failed = true; // 3 Dec (privacy): buildCam never sends this plain camera in a meeting
      return raw;
    }
  },
  // Release everything: the loop, the hidden video, the canvas track and the WebGL context (graphics memory).
  stop() {
    cancelAnimationFrame(this.raf);
    if (this.loopOff) { this.loopOff(); this.loopOff = null; }
    if (this.video) this.video.srcObject = null;
    this.video = null; // set first, so the context-lost event below is ignored
    if (this.track) { try { this.track.stop(); } catch (e) { /* ignore */ } }
    this.track = null;
    if (this.gl) { try { const x = this.gl.getExtension('WEBGL_lose_context'); if (x) x.loseContext(); } catch (e) { /* ignore */ } }
    this.gl = null;
    FxSafe.mark(false);
  },
};
// Runs after Blur exists: if the last page died while effects were running, start safer this time.
FxSafe.checkLastCrash();
window.addEventListener('pagehide', () => FxSafe.mark(false));

function bgLabel() {
  if (!S.bg || S.bg === 'none') return T('js_none');
  if (S.bg === 'blur') return T('js_blur');
  if (S.bg === 'custom') return T('js_yourpicture');
  return (Backgrounds.list.find((b) => b.id === S.bg) || Backgrounds.photos.find((b) => b.id === S.bg) || {}).name || T('js_on');
}

function renameMe() {
  const cur = (S.participants.get(S.cid) || {}).name || ME.name;
  const v = window.prompt(T('js_yournameasothersseeitinthis'), cur);
  if (v === null) return;
  const name = v.replace(/\s+/g, ' ').trim().slice(0, 60);
  lsSet('dname', name);
  send({ t: 'rename', name });
}

async function setBlur(on) {
  return setBackground(on ? 'blur' : 'none');
}

// Blur strength slider (0 = light, 1 = strong). Remembered on this device; applied live.
function setBlurAmount(v) {
  S.blurAmt = Math.max(0, Math.min(1, v));
  lsSet('blurAmt', String(S.blurAmt));
  if (S.bg !== 'blur') return setBackground('blur');
  if (Blur.video && Blur.setAmount) Blur.setAmount(S.blurAmt);
}
function blurSlider() {
  return h('label', { class: 'lm-menu-item lm-slider' }, icon('blur'), h('span', {}, T('js_blurstrength')),
    h('input', { type: 'range', min: 0, max: 100, step: 1, value: Math.round(S.blurAmt * 100), 'aria-label': T('js_blurstrength'),
      oninput: (e) => setBlurAmount(e.target.value / 100) }),
    h('small', { class: 'ends' }, h('span', {}, T('js_light')), h('span', {}, T('js_strong'))));
}

// Studio look sliders (0..1): brightness and zoom. Remembered on this device; applied live.
function setLookValue(key, v) {
  S[key] = Math.max(0, Math.min(1, v));
  lsSet(key === 'lookZoom' ? 'lookZoom2' : key, String(S[key]));
  if (!S.look) setLook(true);
}
function lookSliders() {
  const one = (key, ic, label, lo, hi) => h('label', { class: 'lm-menu-item lm-slider' }, icon(ic), h('span', {}, label),
    h('input', { type: 'range', min: 0, max: 100, step: 1, value: Math.round(S[key] * 100), 'aria-label': label,
      oninput: (e) => setLookValue(key, e.target.value / 100) }),
    h('small', { class: 'ends' }, h('span', {}, lo), h('span', {}, hi)));
  return [one('lookBright', 'sun', T('js_brightness'), T('js_darker'), T('js_brighter')), one('lookZoom', 'search', T('js_zoom'), T('js_fullview'), T('js_close'))];
}

// save = false: a change made automatically for this meeting only (the person's own choice stays for next time).
async function setBackground(mode, save = true) {
  S.bg = mode;
  S.blur = mode === 'blur';
  if (save) {
    lsSet('bg', mode);
    lsSet('blur', S.blur ? '1' : '0');
  }
  if (S.room) renderBar();
  await rebuildCam();
  if (S.room) renderBar();
}

// ------------------------------------------------------------------ virtual backgrounds (green screen without the green screen)
// Built-in pictures are painted in the browser (no downloads); "Your picture" is kept on this device only.
// ------------------------------------------------------------------ class picture (chosen in the waiting room)
// Take a photo with the camera, upload one, or pick a fun avatar. Saved to the person's Moodle files (never their
// Moodle profile), shown on their tile, in People and next to their captions in every class.
const Avatar = {
  FUN: [['🦊', '#ff9f2e', '#ffd28a'], ['🐼', '#8c9eff', '#dfe4ff'], ['🦉', '#a46bff', '#e3d2ff'], ['🐨', '#3fa3ff', '#cfe6ff'],
    ['🐯', '#f78e08', '#ffe1b8'], ['🐙', '#ff5fb0', '#ffd6ea'], ['🦁', '#e2c227', '#fff1b3'], ['🐸', '#2fc46b', '#c9f2d8'],
    ['🐧', '#22c3c3', '#c8f1f1'], ['🦄', '#c6007f', '#ffd1ec'], ['🐶', '#a0573e', '#f2d9cc'], ['🚀', '#0a60e9', '#cfe0ff']],
  face(size) {
    return realPic(ME.pic) ? h('img', { class: 'lm-av-img', src: ME.pic, alt: '', style: `width:${size}px;height:${size}px` })
      : h('span', { class: 'lm-av-txt', style: `width:${size}px;height:${size}px;background:${tone(ME.name)}` }, initials(ME.name));
  },
  fun([e, a, b]) {
    const c = h('canvas', { width: 192, height: 192 });
    const x = c.getContext('2d');
    const g = x.createLinearGradient(0, 0, 192, 192);
    g.addColorStop(0, b); g.addColorStop(1, a);
    x.fillStyle = g;
    x.fillRect(0, 0, 192, 192);
    x.font = '118px "Apple Color Emoji","Segoe UI Emoji","Noto Color Emoji",sans-serif';
    x.textAlign = 'center';
    x.textBaseline = 'middle';
    x.fillText(e, 96, 104);
    return c;
  },
  async save(dataUrl) {
    try {
      const j = await callService('mod_aivirtualclassroom_save_avatar',
        dataUrl ? { cmid: C.cmid, data: dataUrl } : { cmid: C.cmid, remove: true })
        .catch((e) => { throw new Error(e.message || T('js_couldnotsaveyourpicture')); });
      if (!j || !j.pic) throw new Error(T('js_couldnotsaveyourpicture'));
      ME.pic = j.pic;
      C.token = j.token; // the class sees the new picture when you join
      C.customPic = !!j.custom;
      toast(dataUrl ? T('js_picturesavedeveryoneseesitin') : T('js_usingyourmoodlepicture'));
      return true;
    } catch (e) {
      toast('⚠️ ' + e.message);
      return false;
    }
  },
  open(video, redraw) {
    const sheet = h('div', { class: 'lm-sheet lm-av-sheet', role: 'dialog', 'aria-modal': 'true', 'aria-labelledby': 'lm-av-title' });
    const el = h('div', { class: 'lm-sheet-backdrop', onclick: (e) => e.target === el && close() }, sheet);
    const close = () => { el.remove(); if (redraw) redraw(); };
    el.addEventListener('keydown', (e) => e.key === 'Escape' && close());
    const done = async (data) => { sheet.classList.add('busy'); if (await this.save(data)) close(); else sheet.classList.remove('busy'); };
    const snap = () => {
      if (!video || !video.videoWidth) return toast(T('js_turnyourcameraonfirstthentake'));
      const side = Math.min(video.videoWidth, video.videoHeight);
      const c = h('canvas', { width: 384, height: 384 });
      const x = c.getContext('2d');
      x.translate(384, 0); x.scale(-1, 1); // same as the mirrored preview
      x.drawImage(video, (video.videoWidth - side) / 2, (video.videoHeight - side) / 2, side, side, 0, 0, 384, 384);
      done(c.toDataURL('image/jpeg', .9));
    };
    const upload = () => {
      const inp = h('input', { type: 'file', accept: 'image/*' });
      inp.onchange = async () => {
        const f = inp.files && inp.files[0];
        if (!f) return;
        try {
          const bmp = await createImageBitmap(f);
          const side = Math.min(bmp.width, bmp.height);
          const c = h('canvas', { width: 384, height: 384 });
          c.getContext('2d').drawImage(bmp, (bmp.width - side) / 2, (bmp.height - side) / 2, side, side, 0, 0, 384, 384);
          done(c.toDataURL('image/jpeg', .9));
        } catch (e) { toast(T('js_couldnotusethatpicture')); }
      };
      inp.click();
    };
    sheet.replaceChildren(
      h('header', {}, h('h3', { id: 'lm-av-title' }, T('js_yourpictureinclass')), h('button', { class: 'lm-icon-btn', 'aria-label': T('js_close'), onclick: close }, icon('x'))),
      h('div', { class: 'lm-av-now' }, this.face(84), h('p', { class: 'lm-sheet-hint' }, T('js_shownonyourtilewhenyourcamerais'))),
      h('div', { class: 'lm-av-acts' },
        h('button', { class: 'lm-primary', onclick: snap, disabled: !(video && video.videoWidth) }, icon('cam'), T('js_takeaphoto')),
        h('button', { class: 'lm-secondary', onclick: upload }, icon('plus'), T('js_uploadapicture'))),
      h('h4', { class: 'lm-av-h' }, T('js_orpickafunavatar')),
      h('div', { class: 'lm-av-grid' }, ...this.FUN.map((f) => {
        const c = this.fun(f);
        return h('button', { class: 'lm-av-fun', 'aria-label': (T('js_avatar') + ' ') + f[0], onclick: () => done(c.toDataURL('image/jpeg', .92)) }, c);
      })),
      C.customPic ? h('button', { class: 'lm-linkish lm-av-reset', onclick: () => done(null) }, T('js_usemymoodlepictureinstead')) : '');
    document.body.append(el);
  },
};

const Backgrounds = {
  list: [
    { id: 'studio', name: T('js_studio'), paint: (x, w, hh) => Backgrounds.grad(x, w, hh, ['#e9edf2', '#b9c2cc'], 'radial') },
    { id: 'lavender', name: T('js_lavender'), paint: (x, w, hh) => { Backgrounds.grad(x, w, hh, ['#efe6ff', '#b58cf6'], 'linear'); Backgrounds.blobs(x, w, hh, ['#ffffff', '#d9c2ff', '#c6007f'], 9); } },
    { id: 'ocean', name: T('js_ocean'), paint: (x, w, hh) => { Backgrounds.grad(x, w, hh, ['#d6ecff', '#0a60e9'], 'linear'); Backgrounds.blobs(x, w, hh, ['#ffffff', '#8ccaff'], 9); } },
    { id: 'sunset', name: T('js_sunset'), paint: (x, w, hh) => { Backgrounds.grad(x, w, hh, ['#ffe1b8', '#f78e08', '#c6007f'], 'linear'); Backgrounds.blobs(x, w, hh, ['#fff4d6', '#ffd08a'], 8); } },
    { id: 'forest', name: T('js_forest'), paint: (x, w, hh) => { Backgrounds.grad(x, w, hh, ['#d9f2df', '#1f7a4c'], 'linear'); Backgrounds.blobs(x, w, hh, ['#f4ffe9', '#9bd8a5'], 12); } },
  ],
  // Office photos shipped inside the plugin (client/backgrounds), so they load from the client's own Moodle.
  photos: [
    { id: 'office', name: T('js_openplanoffice'), file: 'open-plan' },
    { id: 'executive', name: T('js_executiveoffice'), file: 'executive' },
    { id: 'scandi', name: T('js_homeoffice'), file: 'scandi' },
    { id: 'loft', name: T('js_brickloft'), file: 'loft' },
    { id: 'library', name: T('js_library'), file: 'library' },
    { id: 'plantwall', name: T('js_plantwall'), file: 'plant-wall' },
    { id: 'skyline', name: T('js_cityview'), file: 'skyline' },
    { id: 'cowork', name: T('js_creativestudio'), file: 'cowork' },
    { id: 'coastal', name: T('js_beachoffice'), file: 'coastal' },
    { id: 'training', name: T('js_trainingroom'), file: 'training' },
  ],
  photoUrl(b, thumb) { return new URL(`./backgrounds/${thumb ? 'thumbs/' : ''}${b.file}.jpg`, import.meta.url).href; },
  cache: {},
  grad(x, w, hh, cols, kind) {
    const g = kind === 'radial' ? x.createRadialGradient(w * .5, hh * .35, hh * .1, w * .5, hh * .5, w * .75) : x.createLinearGradient(0, 0, w * .4, hh);
    cols.forEach((c, i) => g.addColorStop(i / (cols.length - 1), c));
    x.fillStyle = g;
    x.fillRect(0, 0, w, hh);
  },
  blobs(x, w, hh, cols, n) {
    let seed = n * 97;
    const rnd = () => ((seed = (seed * 9301 + 49297) % 233280) / 233280);
    x.filter = 'blur(' + Math.round(w / 40) + 'px)';
    for (let i = 0; i < n; i++) {
      x.globalAlpha = .25 + rnd() * .35;
      x.fillStyle = cols[i % cols.length];
      x.beginPath();
      x.arc(rnd() * w, rnd() * hh, (.04 + rnd() * .12) * w, 0, Math.PI * 2);
      x.fill();
    }
    x.filter = 'none';
    x.globalAlpha = 1;
  },
  canvas(id, w = 1920, hh = 1080) {
    const key = id + w;
    if (this.cache[key]) return this.cache[key];
    const b = this.list.find((x) => x.id === id);
    if (!b) return null;
    const c = h('canvas', { width: w, height: hh });
    b.paint(c.getContext('2d'), w, hh);
    return (this.cache[key] = c);
  },
  async image(mode) {
    if (mode === 'custom') {
      const data = this.custom || lsGet('bgimg');
      if (!data) return null;
      if (this.customImg && this.customImg.src === data) return this.customImg;
      const img = new Image();
      img.src = data;
      await img.decode().catch(() => {});
      if (img.width) this.customImg = img;
      return img.width ? img : null;
    }
    const ph = this.photos.find((b) => b.id === mode);
    if (ph) {
      if (this.cache[mode]) return this.cache[mode];
      const img = new Image();
      img.src = this.photoUrl(ph);
      await img.decode().catch(() => {});
      return img.width ? (this.cache[mode] = img) : null;
    }
    return this.canvas(mode);
  },
  upload() {
    const inp = h('input', { type: 'file', accept: 'image/*' });
    inp.onchange = async () => {
      const f = inp.files && inp.files[0];
      if (!f) return;
      try {
        toast(T('js_addingyourpicture'));
        // Shrink the photo off the main thread first (a phone photo can be 12 megapixels), then encode it
        // asynchronously, so nothing freezes while it is added.
        const probe = await createImageBitmap(f);
        const sc = Math.min(1, 1920 / probe.width, 1080 / probe.height);
        const cw = Math.round(probe.width * sc), ch = Math.round(probe.height * sc);
        probe.close && probe.close();
        const bmp = await createImageBitmap(f, { resizeWidth: cw, resizeHeight: ch, resizeQuality: 'high' });
        const c = h('canvas', { width: cw, height: ch });
        c.getContext('2d').drawImage(bmp, 0, 0);
        bmp.close && bmp.close();
        const blob = await new Promise((ok) => c.toBlob(ok, 'image/jpeg', 0.82));
        let data = await new Promise((ok) => { const r = new FileReader(); r.onload = () => ok(r.result); r.readAsDataURL(blob); });
        if (data.length > 2500000) data = c.toDataURL('image/jpeg', .6);
        lsSet('bgimg', data);
        if (lsGet('bgimg') !== data) toast(T('js_thatpictureistoolargetokeepfor'));
        this.custom = data;
        this.close();
        await setBackground('custom');
      } catch (e) {
        toast(T('js_couldnotusethatpicture'));
      }
    };
    inp.click();
  },
  open() {
    this.sheet = h('div', { class: 'lm-sheet', role: 'dialog', 'aria-modal': 'true', 'aria-labelledby': 'lm-bg-title' });
    this.el = h('div', { class: 'lm-sheet-backdrop', onclick: (e) => e.target === this.el && this.close() }, this.sheet);
    this.el.addEventListener('keydown', (e) => e.key === 'Escape' && this.close());
    document.body.append(this.el);
    this.render();
    // Load the person cut-out model while the picker is open, so the first pick is quick (2 Dec).
    if (S.camOn && !FxSafe.off) Blur.loadSegmenter().catch(() => {});
  },
  close() {
    if (this.el) this.el.remove();
    this.el = null;
  },
  // Highlight the chosen tile, and spin on the one being applied, without redrawing the grid (2 Dec).
  mark(mode) {
    if (!this.sheet) return;
    this.sheet.querySelectorAll('.lm-bg-tile[data-mode]').forEach((b) => {
      const m = b.dataset.mode;
      b.classList.toggle('on', m === mode);
      b.setAttribute('aria-pressed', m === mode ? 'true' : 'false');
      b.classList.toggle('busy', m === this.pending);
    });
  },
  render() {
    if (!this.el) return;
    const tile = (mode, label, thumb) => h('button', {
        class: 'lm-bg-tile' + (S.bg === mode ? ' on' : '') + (this.pending === mode ? ' busy' : ''), 'aria-pressed': S.bg === mode ? 'true' : 'false', 'data-mode': mode,
        // 2 Dec: show the choice straight away (with a spinner while it is applied). It used to light up only after the
        // camera had been rebuilt, a few seconds the first time, so people clicked again and again.
        onclick: async () => {
          this.pending = mode;
          this.mark(mode);
          await setBackground(mode);
          if (this.pending === mode) { this.pending = null; this.mark(S.bg); }
        },
        // Start fetching a picture as soon as the pointer is over it.
        onpointerenter: () => { if (mode !== 'none' && mode !== 'blur' && mode !== 'custom') this.image(mode).catch(() => {}); },
      }, thumb, h('span', {}, label));
    const pic = (src) => { const c = h('canvas', { width: 160, height: 90 }); const x = c.getContext('2d'); if (src) { const sc = Math.max(160 / src.width, 90 / src.height); x.drawImage(src, (160 - src.width * sc) / 2, (90 - src.height * sc) / 2, src.width * sc, src.height * sc); } return c; };
    const custom = lsGet('bgimg') || this.custom;
    let customThumb = h('div', { class: 'lm-bg-icon' }, icon('plus'));
    if (custom) { const im = new Image(); im.src = custom; im.className = 'lm-bg-img'; customThumb = im; }
    this.sheet.replaceChildren(
      h('header', {},
        h('h3', { id: 'lm-bg-title' }, T('js_background')),
        h('button', { class: 'lm-icon-btn', 'aria-label': T('js_close'), onclick: () => this.close() }, icon('x'))),
      h('p', { class: 'lm-sheet-hint' }, S.camOn ? T('js_pickabackgroundeveryoneseesit') : T('js_pickabackgrounditisusedwhenyou')),
      h('div', { class: 'lm-bg-grid' },
        tile('none', T('js_none'), h('div', { class: 'lm-bg-icon' }, icon('cam'))),
        tile('blur', T('js_blur'), h('div', { class: 'lm-bg-icon blur' }, icon('blur'))),
        ...this.photos.map((b) => tile(b.id, b.name, h('img', { class: 'lm-bg-img', src: this.photoUrl(b, true), alt: '', loading: 'lazy' }))),
        ...this.list.map((b) => tile(b.id, b.name, pic(this.canvas(b.id, 320, 180)))),
        custom ? tile('custom', T('js_yourpicture'), customThumb) : '',
        h('button', { class: 'lm-bg-tile', onclick: () => this.upload() }, h('div', { class: 'lm-bg-icon' }, icon('plus')), h('span', {}, custom ? T('js_changepicture') : T('js_uploadapicture')))),
      h('p', { class: 'lm-sheet-hint small' }, T('js_yourpicturestaysonthisdevice')));
  },
};

async function setSmooth(on) {
  S.smooth = on;
  lsSet('smooth', on ? '1' : '0');
  if (S.room) renderBar(); // show the new state straight away (the button stayed lit, so a second click turned it back on)
  await rebuildCam();
  if (S.room) renderBar();
  if (on && !Smooth.ok) toast(T('js_smoothskinisnotavailableonthis'));
}

// ------------------------------------------------------------------ smooth skin (one-click touch-up)
// WebGL edge-preserving filter: a bilateral blur applied only to skin tones, blended softly with the
// original, plus a gentle lift of shadows. Eyes, hair, lips and the background stay sharp.
// Runs on the GPU at the camera's own resolution and frame rate (1080p for trainers).
// Smooth skin's shader (shared by Smooth.wrap and the merged pass inside Blur).
const SMOOTH_FS = `precision mediump float;varying vec2 uv;uniform sampler2D t;uniform vec2 px;
float skin(vec3 c){float y=dot(c,vec3(.299,.587,.114));float cb=.5+dot(c,vec3(-.1687,-.3313,.5));float cr=.5+dot(c,vec3(.5,-.4187,-.0813));
return smoothstep(.27,.33,cb)*(1.-smoothstep(.50,.56,cb))*smoothstep(.50,.53,cr)*(1.-smoothstep(.68,.72,cr))*smoothstep(.08,.18,y);}
void main(){vec3 c=texture2D(t,uv).rgb;if(skin(c)<.005){gl_FragColor=vec4(pow(c,vec3(.97)),1.);return;}vec3 acc=c;float ws=1.;
for(int i=-3;i<=3;i++){for(int j=-3;j<=3;j++){if(i==0&&j==0)continue;vec2 o=vec2(float(i),float(j))*px*1.6;vec3 s=texture2D(t,uv+o).rgb;
vec3 d=s-c;float w=exp(-dot(d,d)*90.)*exp(-float(i*i+j*j)*.08);acc+=s*w;ws+=w;}}
vec3 sm=acc/ws;float m=skin(c)*.75;vec3 o=mix(c,sm,m);o=o+(1.-o)*.035*m;o=pow(o,vec3(.97));gl_FragColor=vec4(o,1.);}`;
const Smooth = {
  ok: true, video: null, raf: null, gl: null,
  wrap(raw) {
    try {
      const st = raw.getSettings();
      const w = st.width || 1280;
      const hh = st.height || 720;
      const fps = Math.min(30, Math.round(st.frameRate || 30));
      const video = h('video', { muted: true, playsinline: true });
      video.srcObject = new MediaStream([raw]);
      video.play().catch(() => {});
      const cv = h('canvas', { width: w, height: hh });
      const gl = cv.getContext('webgl', { premultipliedAlpha: false, preserveDrawingBuffer: false, antialias: false });
      if (!gl) throw new Error('no webgl');
      cv.addEventListener('webglcontextlost', (e) => {
        e.preventDefault();
        if (this.video !== video) return;
        FxSafe.fail('smooth', 'graphics reset');
      });
      const vs = 'attribute vec2 p;varying vec2 uv;void main(){uv=vec2(p.x*.5+.5,.5-p.y*.5);gl_Position=vec4(p,0.,1.);}';
      const fs = SMOOTH_FS;
      const sh = (type, src) => { const x = gl.createShader(type); gl.shaderSource(x, src); gl.compileShader(x); if (!gl.getShaderParameter(x, gl.COMPILE_STATUS)) throw new Error(gl.getShaderInfoLog(x)); return x; };
      const pr = gl.createProgram();
      gl.attachShader(pr, sh(gl.VERTEX_SHADER, vs));
      gl.attachShader(pr, sh(gl.FRAGMENT_SHADER, fs));
      gl.linkProgram(pr);
      gl.useProgram(pr);
      const buf = gl.createBuffer();
      gl.bindBuffer(gl.ARRAY_BUFFER, buf);
      gl.bufferData(gl.ARRAY_BUFFER, new Float32Array([-1, -1, 1, -1, -1, 1, 1, 1]), gl.STATIC_DRAW);
      const loc = gl.getAttribLocation(pr, 'p');
      gl.enableVertexAttribArray(loc);
      gl.vertexAttribPointer(loc, 2, gl.FLOAT, false, 0, 0);
      const tex = gl.createTexture();
      gl.bindTexture(gl.TEXTURE_2D, tex);
      [gl.TEXTURE_WRAP_S, gl.TEXTURE_WRAP_T].forEach((k) => gl.texParameteri(gl.TEXTURE_2D, k, gl.CLAMP_TO_EDGE));
      [gl.TEXTURE_MIN_FILTER, gl.TEXTURE_MAG_FILTER].forEach((k) => gl.texParameteri(gl.TEXTURE_2D, k, gl.LINEAR));
      gl.uniform2f(gl.getUniformLocation(pr, 'px'), 1 / w, 1 / hh);
      gl.viewport(0, 0, w, hh);
      this.video = video;
      this.gl = gl;
      const draw = () => {
        if (this.video !== video) return;
        try {
          if (gl.isContextLost()) return FxSafe.fail('smooth', 'graphics lost');
          if (video.readyState >= 2) {
            gl.texImage2D(gl.TEXTURE_2D, 0, gl.RGB, gl.RGB, gl.UNSIGNED_BYTE, video);
            gl.drawArrays(gl.TRIANGLE_STRIP, 0, 4);
          }
        } catch (err) { return FxSafe.fail('smooth', err && err.message); }
      };
      this.loopOff = frameLoop(video, () => { draw(); if (cv._t) cv._t.requestFrame(); }, () => this.video === video); // hand each drawn frame on (26 Nov)
      let out = cv.captureStream(0).getVideoTracks()[0];
    if (out && typeof out.requestFrame === 'function') { cv._t = out; out.requestFrame(); } else { if (out) out.stop(); out = cv.captureStream(fps).getVideoTracks()[0]; }
      out.contentHint = 'motion';
      this.track = out;
      this.ok = true;
      return out;
    } catch (e) {
      console.warn('smooth skin', e);
      this.ok = false;
      return raw;
    }
  },
  stop() {
    cancelAnimationFrame(this.raf);
    if (this.loopOff) { this.loopOff(); this.loopOff = null; }
    if (this.video) this.video.srcObject = null;
    this.video = null;
    if (this.track) { try { this.track.stop(); } catch (e) { /* ignore */ } }
    this.track = null;
    if (this.gl) { try { const x = this.gl.getExtension('WEBGL_lose_context'); if (x) x.loseContext(); } catch (e) { /* ignore */ } }
    this.gl = null;
  },
};

async function setNoiseSuppression(on) {
  S.noiseSuppression = on;
  lsSet('ns', on ? '1' : '0');
  if (S.mic) await S.mic.applyConstraints({ noiseSuppression: on, echoCancellation: true, autoGainControl: true }).catch(() => {});
  Denoise.apply();
}

// ------------------------------------------------------------------ speaking detection
let audioCtx = null;
const analysers = new Map();
function watchSpeaking(track, cid) {
  if (!track || !audioCtx) return;
  try {
    const src = audioCtx.createMediaStreamSource(new MediaStream([track]));
    const an = audioCtx.createAnalyser();
    an.fftSize = 1024;
    src.connect(an);
    analysers.set(cid, { an, buf: new Uint8Array(an.fftSize), track });
  } catch (e) { /* ignore */ }
}
setInterval(() => {
  let changed = false;
  for (const [cid, a] of analysers) {
    if (a.track.readyState === 'ended') {
      analysers.delete(cid);
      continue;
    }
    a.an.getByteTimeDomainData(a.buf);
    let sum = 0;
    for (const v of a.buf) sum += (v - 128) * (v - 128);
    const level = Math.sqrt(sum / a.buf.length);
    const isMe = cid === S.cid;
    // Fast to light up, held 0.7 s after the last sound, so the ring doesn't flash between words.
    a.lvl = Math.max(level, (a.lvl || 0) * 0.6);
    if (a.lvl > 6) a.until = Date.now() + 700;
    const speaking = (a.until || 0) > Date.now() && (!isMe || S.micOn);
    if (speaking) S.lastSpoke.set(cid, Date.now());
    if (!!S.speaking.get(cid) !== speaking) {
      S.speaking.set(cid, speaking);
      changed = true;
    }
  }
  if (changed) {
    document.querySelectorAll('.lm-tile').forEach((t) => t.classList.toggle('speaking', !!S.speaking.get(t.dataset.cid)));
    if (S.view === 'speaker') renderStage();
  }
}, 100);

// ------------------------------------------------------------------ layout & subscriptions
function videoAllowedFor(p) {
  const pp = pol();
  if (!p.tr || !p.tr.v || (p.mu && p.mu.v)) return false;
  if (pp.spot === p.cid) return true;
  if (pp.video === 'all') return true;
  if (pp.video === 'teachers') return p.mod;
  return false;
}

function sortedPeers() {
  const spot = pol().spot;
  return roomPeers().sort((a, b) => (b.cid === spot) - (a.cid === spot) || b.mod - a.mod || a.j - b.j);
}

// Decide what the stage shows and which cameras are visible at which quality.
function layout() {
  const peers = sortedPeers();
  const screenOwner = peers.find((p) => p.tr && p.tr.s);
  const st = S.room ? S.room.stage : 'grid';
  // Auto view: in a big class with only one or two cameras (e.g. "teachers only"), show the camera large.
  const withVideo = peers.filter((p) => (p.cid === S.cid ? S.camOn : videoAllowedFor(p)));
  const autoSpeaker = S.view === 'auto' && peers.length > 6 && withVideo.length > 0 && withVideo.length <= 2;
  let stage = 'gallery';
  if (st === 'wb') stage = 'wb';
  else if (st === 'pres' && S.room.pres) stage = 'pres';
  else if (st === 'slates' && S.room.slates) stage = 'slates';
  else if (screenOwner) stage = 'screen';
  else if (S.view === 'speaker' || pol().spot || autoSpeaker) stage = 'speaker';

  let big = null;
  if (stage === 'speaker') {
    const spot = pol().spot && S.participants.get(pol().spot);
    if (spot && spot.room === S.room.key) big = spot;
    else {
      // Prefer the most recent speaker who has a camera; fall back to the most recent speaker.
      const others = peers.filter((p) => p.cid !== S.cid);
      const rank = (a, b) => (S.lastSpoke.get(b.cid) || 0) - (S.lastSpoke.get(a.cid) || 0) || b.mod - a.mod;
      const cams = others.filter(videoAllowedFor).sort(rank);
      big = cams[0] || others.sort(rank)[0] || peers[0];
    }
  }
  const tiles = stage === 'gallery' ? peers : peers.filter((p) => !big || p.cid !== big.cid);
  const max = Math.max(1, C.maxVideo || 12);
  const blockVideo = S.dataSaver;
  const want = new Map(); // cid -> rid
  if (!blockVideo) {
    if (big && big.cid !== S.cid && videoAllowedFor(big)) want.set(big.cid, bigRid(big));
    const stripMax = stage === 'gallery' ? max : Math.min(max, 6);
    const n = tiles.length;
    const ridFor = stage !== 'gallery' ? 'q' : n <= 4 ? 'f' : n <= 9 ? 'h' : 'q';
    let count = 0;
    for (const p of tiles) {
      if (count >= stripMax) break;
      if (p.cid === S.cid || !videoAllowedFor(p)) continue;
      want.set(p.cid, peerTier(p) >= 2 && ridFor === 'f' ? 'h' : ridFor); // a 1080p or 4K camera's middle layer is HD enough for a gallery tile
      count++;
    }
    // Tab in the background: keep every video running on its smallest layer (no stall when you come back, and
    // almost no data), then switch straight back to full quality when the tab is visible again.
    if (S.hidden) for (const k of want.keys()) want.set(k, 'q');
    // Unsteady connection: cap what this person receives (Net.adapt).
    if (Net.cap) for (const [k, r] of want) if ((r === 'f') || (r === 'h' && Net.cap === 'q')) want.set(k, Net.cap);
  }
  return { stage, big, tiles, want, screenOwner };
}

let reconciling = false;
let reconcileAgain = false;
async function reconcile() {
  if (!S.pc || !S.sid) return;
  if (reconciling) {
    reconcileAgain = true;
    return;
  }
  reconciling = true;
  // The media connection this pass works on. If it is replaced meanwhile (reconnect after a network drop), the
  // pass stops: results from the old connection must never be stored, or those videos would stay black.
  const pc0 = S.pc;
  const stale = () => S.pc !== pc0;
  try {
    do {
      reconcileAgain = false;
      if (stale()) return;
      const L = layout();
      const desired = new Map();
      for (const p of roomPeers()) {
        if (p.cid === S.cid || !p.sid || !p.tr) continue;
        if (p.tr.a) desired.set(`${p.sid}/a`, { sid: p.sid, name: 'a', cid: p.cid, kind: 'audio' });
        if (p.tr.s) desired.set(`${p.sid}/s`, { sid: p.sid, name: 's', cid: p.cid, kind: 'screen' });
        if (p.tr.s === 'sa') desired.set(`${p.sid}/sa`, { sid: p.sid, name: 'sa', cid: p.cid, kind: 'screenaudio' });
        if (L.want.has(p.cid)) desired.set(`${p.sid}/v`, { sid: p.sid, name: 'v', cid: p.cid, kind: 'video', rid: p.tr.sim ? L.want.get(p.cid) : null });
      }
      const remove = [...S.pulls].filter(([k]) => !desired.has(k));
      const add = [...desired].filter(([k]) => !S.pulls.has(k));
      const relayer = [...desired].filter(([k, d]) => S.pulls.has(k) && d.rid && S.pulls.get(k).rid !== d.rid);
      if (remove.length) {
        remove.forEach(([k, v]) => {
          S.pulls.delete(k);
          if (v.kind === 'screenaudio') { detachScreenAudio(v.cid); if (S.musicMids) S.musicMids.delete(v.mid); }
        });
        await closeTransceivers(remove.map(([, v]) => v.tr).filter(Boolean));
        if (stale()) return;
      }
      if (add.length) {
        const res = await pull(add.map(([, v]) => v));
        if (stale()) return;
        add.forEach(([k, v], i) => {
          if (!res[i]) return;
          S.pulls.set(k, { ...v, ...res[i] });
          if (v.kind === 'audio') attachAudio(v.cid, res[i].track);
          if (v.kind === 'screenaudio') attachScreenAudio(v.cid, res[i].track);
        });
      }
      for (const [k, d] of relayer) {
        if (stale()) return;
        await switchLayer(S.pulls.get(k), d.rid).catch((e) => console.warn('layer', e));
      }
      renderTiles();
      renderStage();
    } while (reconcileAgain);
  } catch (e) {
    // A reconnect in the middle is expected (the new connection reconciles itself); anything else is retried.
    if (!stale()) {
      console.error('reconcile', e);
      setTimeout(reconcile, 3000);
    }
  } finally {
    reconciling = false;
    // The new connection may have asked to reconcile while this old pass was still running: do it now.
    if (stale() && S.pc) setTimeout(reconcile, 0);
  }
}

const audioEls = new Map();
function attachAudio(cid, track) {
  let el = audioEls.get(cid);
  if (!el) {
    el = h('audio', { autoplay: true }); if (S.spkId && el.setSinkId) el.setSinkId(S.spkId).catch(() => {});
    $('#lm-audio').append(el);
    audioEls.set(cid, el);
  }
  el.srcObject = new MediaStream([track]);
  el.volume = origVolume(cid, false);
  el.play().catch(() => {});
  watchSpeaking(track, cid);
  Recorder.addAudio(track);
}
// Sound from someone's screen share: its own player, always at full volume (translation never turns it down) and
// not counted as speaking.
const screenAudioEls = new Map();
function attachScreenAudio(cid, track) {
  let el = screenAudioEls.get(cid);
  if (!el) {
    el = h('audio', { autoplay: true }); if (S.spkId && el.setSinkId) el.setSinkId(S.spkId).catch(() => {});
    $('#lm-audio').append(el);
    screenAudioEls.set(cid, el);
  }
  el.srcObject = new MediaStream([track]);
  el.play().catch(() => {});
  Recorder.addAudio(track);
}
function detachScreenAudio(cid) {
  const el = screenAudioEls.get(cid);
  if (!el) return;
  el.srcObject = null;
  el.remove();
  screenAudioEls.delete(cid);
}
function gcAudio() {
  for (const [cid, el] of audioEls) {
    const p = S.participants.get(cid);
    if (!p || p.room !== S.room.key) {
      el.srcObject = null;
      el.remove();
      audioEls.delete(cid);
      analysers.delete(cid);
    }
  }
  for (const cid of [...screenAudioEls.keys()]) {
    const p = S.participants.get(cid);
    if (!p || p.room !== S.room.key) detachScreenAudio(cid);
  }
}

function trackFor(cid, kind) {
  if (cid === S.cid) return kind === 'screen' ? S.screen : S.cam;
  const p = S.participants.get(cid);
  if (!p || !p.sid) return null;
  const rec = S.pulls.get(`${p.sid}/${kind === 'screen' ? 's' : 'v'}`);
  return rec ? rec.track : null;
}

// ------------------------------------------------------------------ rendering
const tileEls = new Map();
function tileEl(p, kind = 'video') {
  const key = p.cid + ':' + kind;
  let t = tileEls.get(key);
  if (!t) {
    const video = h('video', { autoplay: true, playsinline: true, muted: true });
    const av = h('div', { class: 'lm-avatar' });
    const label = h('div', { class: 'lm-label' });
    t = { el: h('div', { class: 'lm-tile', 'data-cid': p.cid }, av, video, label), video, av, label, track: null };
    if (kind === 'screen') t.el.classList.add('screen');
    tileEls.set(key, t);
  }
  const track = trackFor(p.cid, kind);
  if (track !== t.track) {
    t.track = track;
    t.video.srcObject = track ? new MediaStream([track]) : null;
    if (track) t.video.play().catch(() => {});
  }
  const hasVideo = !!track && (kind === 'screen' || (p.cid === S.cid ? S.camOn : !(p.mu && p.mu.v)));
  t.el.classList.toggle('novideo', !hasVideo);
  t.el.classList.toggle('mirror', p.cid === S.cid && kind === 'video');
  t.el.classList.toggle('speaking', !!S.speaking.get(p.cid));
  t.av.innerHTML = realPic(p.pic) ? `<img src="${esc(p.pic)}" alt="">` : `<span style="background:${tone(p.name)}">${esc(initials(p.name))}</span>`;
  const micOff = p.cid === S.cid ? !S.micOn : p.mu && p.mu.a;
  t.label.replaceChildren(
    micOff && kind !== 'screen' ? Object.assign(icon('micOff'), { className: 'ico off' }) : '',
    h('span', { class: 'nm' }, p.name + (kind === 'screen' ? '’s screen' : '') + (p.cid === S.cid ? ' (you)' : '')),
    p.mod && kind !== 'screen' ? h('span', { class: 'role' }, T('js_teacher')) : '');
  t.el.classList.toggle('hand', !!p.hand);
  if (!t.handEl) {
    t.handEl = h('div', { class: 'lm-tile-hand' }, icon('hand'));
    t.el.append(t.handEl);
  }
  return t.el;
}

// Columns that give the largest 16:9 tiles for the grid's real shape: on an upright phone two people stack, on a laptop they sit side by side.
function setGridCols(grid, n) {
  grid = grid || $('#lm-grid');
  if (!grid) return;
  n = n == null ? grid.children.length : n;
  let cols = n <= 1 ? 1 : n <= 4 ? 2 : n <= 9 ? 3 : n <= 16 ? 4 : 5;
  const r = grid.getBoundingClientRect();
  let best = 0;
  if (n >= 1 && r.width > 0 && r.height > 0) {
    for (let c = 1; c <= Math.min(n, 5); c++) {
      const rows = Math.ceil(n / c);
      const tw = Math.min((r.width - (c - 1) * 10) / c, ((r.height - (rows - 1) * 10) / rows) * 16 / 9);
      if (tw > best + 0.5) { best = tw; cols = c; }
    }
  }
  grid.style.setProperty('--cols', cols);
  // 2 Dec: tiles keep the camera's 16:9 shape and the grid is centred, like Google Meet. Before, each tile stretched to
  // fill its cell and the picture was cropped to fit (alone on a wide screen, a third of your height was cut off).
  if (best > 40) {
    grid.style.setProperty('--tile-w', Math.floor(best) + 'px');
    grid.style.setProperty('--tile-h', Math.floor(best * 9 / 16) + 'px');
    grid.classList.add('fit169');
  } else grid.classList.remove('fit169');
  // Also when the grid changes size without the window resizing (a side panel opens or closes).
  if (!grid.__fitRo && window.ResizeObserver) {
    let lastW = 0, lastH = 0;
    grid.__fitRo = new ResizeObserver(([e]) => {
      const { width, height } = e.contentRect;
      if (Math.abs(width - lastW) < 1 && Math.abs(height - lastH) < 1) return;
      lastW = width; lastH = height;
      setGridCols(grid);
    });
    grid.__fitRo.observe(grid);
  }
}
let gridColsTimer = null;
window.addEventListener('resize', () => { clearTimeout(gridColsTimer); gridColsTimer = setTimeout(() => setGridCols(), 120); });

// A bright two-note ding when someone else raises their hand.
let handAc = null;
function handSound() {
  try {
    const ac = handAc || (handAc = new (window.AudioContext || window.webkitAudioContext)());
    if (ac.state === 'suspended') ac.resume();
    const t0 = ac.currentTime + 0.02;
    [[987.77, 0], [1318.51, 0.13]].forEach(([f, d]) => {
      const o = ac.createOscillator(); const g = ac.createGain();
      o.type = 'triangle'; o.frequency.value = f;
      g.gain.setValueAtTime(0, t0 + d); g.gain.linearRampToValueAtTime(0.22, t0 + d + 0.015); g.gain.exponentialRampToValueAtTime(0.001, t0 + d + 0.5);
      o.connect(g).connect(ac.destination); o.start(t0 + d); o.stop(t0 + d + 0.55);
    });
  } catch (e) { /* no audio */ }
}

// The stage the tiles were last laid out for (grid, or the small tiles beside a board or slides).
let tileStage = null;
function renderTiles() {
  if (!S.room) return;
  const L = layout();
  const grid = $('#lm-grid');
  const strip = $('#lm-strip');
  const mainList = L.stage === 'gallery' ? L.tiles : [];
  const stripList = L.stage === 'gallery' ? [] : L.tiles;
  tileStage = L.stage;
  grid.replaceChildren(...mainList.map((p) => tileEl(p)));
  setGridCols(grid, mainList.length);
  const stripKids = stripList.map((p) => tileEl(p));
  if (L.screenOwner && L.stage !== 'screen') stripKids.unshift(tileEl(L.screenOwner, 'screen'));
  strip.replaceChildren(...stripKids);
  strip.hidden = !stripKids.length;
  for (const [key] of tileEls) {
    const cid = key.split(':')[0];
    if (!S.participants.has(cid)) tileEls.delete(key);
  }
  gcAudio();
}

function renderStage() {
  if (!S.room) return;
  const L = layout();
  const stage = $('#lm-stage');
  stage.dataset.mode = L.stage;
  const content = $('#lm-stage-content');
  const tools = $('#lm-stage-tools');
  tools.replaceChildren();
  if (L.stage === 'gallery') {
    content.replaceChildren();
    content.hidden = true;
    $('#lm-grid').hidden = false;
  } else {
    $('#lm-grid').hidden = true;
    content.hidden = false;
    if (L.stage === 'screen') content.replaceChildren(tileEl(L.screenOwner, 'screen'));
    else if (L.stage === 'speaker') content.replaceChildren(L.big ? tileEl(L.big) : '');
    else if (L.stage === 'wb') {
      Object.assign(Board, { lead: null, extra: null, palette: null, stampTools: null, onStamp: null, drawCheck: null, afterDraw: null, noClear: false });
      Board.mount(content, tools, 'wb', 16 / 9);
    }
    else if (L.stage === 'pres') Slides.mount(content, tools);
    else if (L.stage === 'slates') Slates.mount(content, tools);
  }
  if (L.stage !== 'slates') Slates.focus = null;
  if (L.stage !== 'wb' && L.stage !== 'pres' && L.stage !== 'slates') Board.unmount();
  // Opening or closing your own board only calls renderStage: move the tiles (small beside the board, big when closed) and their video at once.
  if (L.stage !== tileStage) { renderTiles(); Promise.resolve(reconcile()).catch(() => {}); }
}

function renderTop() {
  const top = $('#lm-top');
  const bo = S.bo.active && S.bo.closesAt ? Math.max(0, Math.round((S.bo.closesAt - Date.now()) / 1000)) : null;
  const kbps = Math.round(S.stats.rxRate);
  const level = !S.stats.last ? 0 : kbps < 50 ? 1 : kbps < 600 ? 2 : 3;
  top.replaceChildren(
    h('div', { class: 'lm-title' },
      h('span', { class: 'lm-mark', 'aria-hidden': 'true' }),
      h('div', { class: 'lm-titles' }, h('strong', {}, C.title), C.course ? h('span', { class: 'lm-course' }, C.course) : ''),
      S.room ? h('span', { class: 'lm-chip' + (S.room.key !== 'main' ? ' bo' : '') }, S.room.key !== 'main' ? icon('door') : '', S.room.name || roomLabel(S.room.key)) : ''),
    h('div', { class: 'lm-top-right' },
      isMod() ? classLink() : '',
      bo !== null ? h('span', { class: 'lm-chip warn', title: T('js_breakoutroomsclosein') }, `${Math.floor(bo / 60)}:${String(bo % 60).padStart(2, '0')}`) : '',
      S.locked ? h('span', { class: 'lm-chip', title: T('js_meetinglocked') }, icon('lock'), T('js_locked')) : '',
      S.rec.on ? h('span', { class: 'lm-chip rec' }, h('span', { class: 'dot' }), T('js_recording')) : '',
      S.dataSaver ? h('button', { class: 'lm-chip lm-chip-btn', title: T('js_datasaverchiptitle'), onclick: () => setDataSaver(false) }, icon('feather'), T('js_datasaverchip')) : '',
      h('span', { class: 'lm-net lv' + level, title: T('js_receivingkbpssendingkbpsmbthis', { rx: kbps, tx: Math.round(S.stats.txRate), mb: (S.stats.rx / 1048576).toFixed(1) }) },
        h('span', { class: 'bars' }, h('i'), h('i'), h('i')), `${kbps} kbps`),
      h('span', { id: 'lm-status' }, S.statusText || '')));
}
setInterval(() => S.bo.active && S.bo.closesAt && renderTop(), 1000);

// Copy text, with a fallback for browsers or pages where the async clipboard isn't allowed.
function copyText(text, msg) {
  const done = () => toast(msg);
  const fallback = () => {
    const ta = h('textarea', { style: 'position:fixed;left:-9999px' }); ta.value = text; document.body.append(ta); ta.select();
    try { document.execCommand('copy'); done(); } catch (e) { window.prompt(T('js_copythis'), text); }
    ta.remove();
  };
  if (navigator.clipboard && window.isSecureContext) navigator.clipboard.writeText(text).then(done, fallback);
  else fallback();
}

// Teachers: the class link in the top bar with a Copy button, so it's easy to paste into an email or chat.
// Learners open it in Moodle and press Join. When guests are allowed, the guest invite link can be copied too.
function classLink() {
  const url = C.returnUrl;
  const short = url.replace(/^https?:\/\//, '');
  const copy = (text, what) => copyText(text, T('js_copiedpasteitintoanemailorchat', what));
  return h('span', { class: 'lm-linkchip' },
    icon('link'),
    h('span', { class: 'url', title: url }, short),
    h('button', { class: 'cp', title: T('js_copytheclasslink'), 'aria-label': T('js_copytheclasslink'), onclick: () => copy(url, T('js_classlink')) }, T('js_copy')),
    C.guestUrl ? h('button', { class: 'cp', title: T('js_copyareadytosendguestinvite'), onclick: () => copy(C.guestInvite || C.guestUrl, T('js_guestinvite')) }, T('js_guestinvite')) : '');
}

function setStatus(t) {
  S.statusText = t;
  const el = $('#lm-status');
  if (el) el.textContent = t;
}

const iconEl = (n) => icon(n);
function btn(label, icon, onclick, opts = {}) {
  return h('button', { class: 'lm-btn ' + (opts.cls || ''), title: opts.title || label, onclick, disabled: opts.disabled, 'aria-pressed': opts.pressed === undefined ? null : String(!!opts.pressed) },
    h('span', { class: 'i' }, typeof icon === 'string' && ICONS[icon] ? iconEl(icon) : icon), h('span', { class: 'l' }, label), opts.badge ? h('span', { class: 'lm-badge' }, opts.badge) : '');
}

function renderBar() {
  const bar = $('#lm-bar');
  if (!bar) return;
  const canPresent = isMod() || pol().present;
  const pollWaiting = S.room && S.room.poll && S.room.poll.open && S.room.poll.mine === null && !isMod();
  const sideBadge = (S.unread || 0) + (isMod() ? S.lobby.length : 0) + (pollWaiting ? 1 : 0);
  const showingSpeaker = S.room && layout().stage === 'speaker';
  const ccLang = findLang(CC.prefs.show);
  const pop = (b, menu) => h('div', { class: 'lm-pop-wrap' }, b, menu);
  const toggleOpen = (e) => {
    const w = e.currentTarget.closest('.lm-pop-wrap'); const was = w.classList.contains('open'); closePops();
    if (was) return;
    w.classList.add('open');
    // The bar scrolls sideways when the window is narrow, so menus are placed over the button on the page itself.
    const pop = w.querySelector('.lm-pop');
    if (pop && window.innerWidth > 820) {
      const r = w.getBoundingClientRect();
      pop.style.left = Math.max(8, Math.min(window.innerWidth - 8, r.left + r.width / 2)) + 'px';
      requestAnimationFrame(() => {
        const pr = pop.getBoundingClientRect();
        if (pr.right > window.innerWidth - 8) pop.style.left = (parseFloat(pop.style.left) - (pr.right - window.innerWidth + 8)) + 'px';
        if (pr.left < 8) pop.style.left = (parseFloat(pop.style.left) + (8 - pr.left)) + 'px';
      });
    }
  };
  const item = (ic, label, fn, cls) => h('button', { class: 'lm-menu-item ' + (cls || ''), onclick: () => { closePops(); fn(); } }, icon(ic), h('span', {}, label));
  const check = (ic, label, on, fn) => h('label', { class: 'lm-menu-item check' }, icon(ic), h('span', {}, label),
    h('input', { type: 'checkbox', checked: on, onchange: (e) => fn(e.target.checked) }), h('span', { class: 'sw' }));
  const panelBtn = (k, label, ic, badge) => btn(label, ic, () => {
    if (panelOpen() && S.tab === k) return togglePanel(false);
    S.tab = k; if (k === 'chat') S.unread = 0; togglePanel(true); renderSide();
  }, { cls: panelOpen() && S.tab === k ? 'on' : '', badge: badge || null, title: label });
  const bgOn = S.bg && S.bg !== 'none' && S.bg !== 'blur';
  const endMeeting = () => { if (window.confirm(T('js_endthemeetingforeveryone'))) send({ t: 'end' }); };
  const pollBadge = pollWaiting ? '!' : null;
  // Bottom bar, left to right, one job per group:
  //  1 You: mic, camera, screen share      2 Camera look: blur, background, smooth skin, studio look
  //  3 Take part: hand, react, captions, present, view      4 Panels: chat, people, notes, Q&A, polls, breakouts
  //  5 Settings: your name, data saver      6 Teacher: record      7 Leave (and End for teachers)
  // Groups marked lm-fold go into "More" on narrower screens (lm-fold2 only on small ones).
  bar.replaceChildren(
    h('div', { class: 'lm-group' },
      h('div', { class: 'lm-split' },
        btn(S.micOn ? T('js_mute') : T('js_unmute'), S.micOn ? 'mic' : 'micOff', () => toggleMic(), { cls: S.micOn ? '' : 'off', pressed: !S.micOn }),
        pop(h('button', { class: 'lm-split-lang', title: T('js_microphoneoptions'), 'aria-label': T('js_microphoneoptions'), onclick: toggleOpen }, h('span', { class: 'chev' }, icon('next'))),
          h('div', { class: 'lm-pop menu' }, ...devMenu('mic'), ...devMenu('spk'), h('div', { class: 'lm-menu-head' }, T('js_sound')), check('mic', T('js_removebackgroundnoise'), S.noiseSuppression, setNoiseSuppression), h('div', { class: 'lm-menu-note' + (S.noiseSuppression && !/^on/.test(Denoise.status) ? ' warn' : '') }, T('js_ainoisefilter', Denoise.statusText()))))),
      h('div', { class: 'lm-split' }, btn(S.camOn ? T('js_stopvideo') : T('js_startvideo'), S.camOn ? 'cam' : 'camOff', () => toggleCam(), { cls: S.camOn ? '' : 'off', disabled: !camAllowed() && !S.camOn, title: camAllowed() ? T('js_camera') : T('js_camerasareoffinthisroomtosave') }),
        pop(h('button', { class: 'lm-split-lang', title: T('js_cameraoptions'), 'aria-label': T('js_cameraoptions'), onclick: toggleOpen }, h('span', { class: 'chev' }, icon('next'))),
          h('div', { class: 'lm-pop menu' }, ...devMenu('cam'), ...qualityMenu()))),
      btn(S.screen ? T('js_stopshare') : T('js_share'), S.screen ? 'stop' : 'screen', toggleScreen, { cls: S.screen ? 'on' : '', disabled: !isMod() && !C.studentScreenShare && !pol().present })),
    h('div', { class: 'lm-group lm-fold' },
      h('div', { class: 'lm-split' + (S.bg === 'blur' ? ' on' : '') },
        btn(T('js_blur'), 'blur', () => setBackground(S.bg === 'blur' ? 'none' : 'blur'), { cls: S.bg === 'blur' ? 'on' : '', pressed: S.bg === 'blur', title: T('js_bluryourbackground') }),
        pop(h('button', { class: 'lm-split-lang', title: T('js_blurstrength'), 'aria-label': T('js_blurstrength'), onclick: toggleOpen }, h('span', { class: 'chev' }, icon('next'))),
          h('div', { class: 'lm-pop menu' }, blurSlider()))),
      btn(T('js_background'), 'image', () => Backgrounds.open(), { cls: bgOn ? 'on' : '', title: bgOn ? (T('js_background2') + ' ') + bgLabel() : T('js_putapicturebehindyou') }),
      HIDE_LOOKS ? '' : btn(T('js_smoothskin'), 'sparkles', () => setSmooth(!S.smooth), { cls: S.smooth ? 'on' : '', pressed: !!S.smooth, title: T('js_agentletouchupofyourcamera') }),
      HIDE_LOOKS ? '' : h('div', { class: 'lm-split' + (S.look ? ' on' : '') },
        btn(T('js_studiolook'), 'sun', () => setLook(!S.look), { cls: S.look ? 'on' : '', pressed: !!S.look, title: T('js_abrighterpictureandaslightzoom') }),
        pop(h('button', { class: 'lm-split-lang', title: T('js_brightnessandzoom'), 'aria-label': T('js_brightnessandzoom'), onclick: toggleOpen }, h('span', { class: 'chev' }, icon('next'))),
          h('div', { class: 'lm-pop menu' }, ...lookSliders())))),
    h('div', { class: 'lm-group' },
      btn(S.hand ? T('js_lowerhand') : T('js_raisehand'), 'hand', () => { send({ t: 'hand', up: !S.hand }); if (!S.hand) S.handCount++; }, { cls: S.hand ? 'on hand' : '', pressed: S.hand }),
      pop(btn(T('js_react'), 'smile', toggleOpen),
        h('div', { class: 'lm-pop emojis' }, ...EMOJIS.map((em) => h('button', { class: 'lm-emoji-btn', 'aria-label': (T('js_send') + ' ') + em, onclick: () => { send({ t: 'emoji', e: em }); closePops(); } }, em)))),
      h('div', { class: 'lm-split' + (S.ccOn ? ' on' : '') },
        btn(T('js_captions'), 'cc', () => toggleCaptions(), { cls: S.ccOn ? 'on' : '', pressed: S.ccOn, title: T('js_turncaptionsonoroff') }),
        h('button', { class: 'lm-split-lang', title: T('js_choosecaptionlanguage'), 'aria-label': T('js_choosecaptionlanguage'), onclick: () => LangPicker.open('show') },
          ccLang ? h('span', { class: 'flag' }, ccLang.flag || ccLang.cc) : h('span', { class: 'aa' }, 'Aa'),
          h('span', { class: 'chev' }, icon('next')))),
      canPresent ? pop(btn(T('js_present'), 'present', toggleOpen, { cls: S.room && S.room.stage !== 'grid' ? 'on' : '' }),
        h('div', { class: 'lm-pop menu' },
          item('pen', T('js_whiteboard'), () => send({ t: 'stage', mode: 'wb' })),
          isMod() ? item('grid', T('js_studentboardseveryonedrawsyou'), () => {
            const prompt = window.prompt(T('js_whatshouldstudentsanswerontheir'), S.room.slates && S.room.slates.prompt || '');
            if (prompt !== null) send({ t: 'slates', op: 'start', prompt });
          }) : '',
          isMod() && S.room && S.room.slates && S.room.stage !== 'slates' ? item('grid', T('js_backtostudentboards'), () => send({ t: 'slates', op: 'reopen' })) : '',
          item('notes', T('js_presentafilepowerpointpdfword'), () => Slides.pick()),
          isMod() && C.canQuiz ? item('quiz', S.quiz ? T('js_aiquizresults') : T('js_aiquizfromslides'), () => quizMod().then((Q) => (S.quiz ? Q.openResults() : Q.openMaker(Slides)))) : '',
          S.room && S.room.pres ? item('present', T('js_show', S.room.pres.name), () => send({ t: 'stage', mode: 'pres' })) : '',
          S.room && S.room.stage !== 'grid' ? item('grid', T('js_backtovideo'), () => send({ t: 'stage', mode: 'grid' })) : '')) : '',
      btn(showingSpeaker ? T('js_gallery') : T('js_speaker'), showingSpeaker ? 'grid' : 'speaker', () => { S.view = showingSpeaker ? 'gallery' : 'speaker'; renderAll(); }, { title: showingSpeaker ? T('js_galleryview') : T('js_speakerview') })),
    h('div', { class: 'lm-group lm-panels' },
      panelBtn('chat', T('js_chat'), 'chat', S.unread),
      h('span', { class: 'lm-fold2' }, panelBtn('people', T('js_people'), 'users', isMod() && S.lobby.length ? S.lobby.length : null),
        panelBtn('notes', T('js_notes'), 'notes'),
        panelBtn('qa', 'Q&A', 'question'),
        panelBtn('polls', T('js_polls'), 'poll', pollBadge),
        isMod() ? panelBtn('breakouts', T('js_breakouts'), 'door', S.bo && S.bo.active ? '●' : null) : '')),
    h('div', { class: 'lm-group lm-fold' },
      btn(T('js_myname'), 'pen', renameMe, { title: T('js_changeyournameasothersseeitin') }),
      btn(T('js_datasaver'), 'feather', () => setDataSaver(!S.dataSaver), { cls: S.dataSaver ? 'on' : '', pressed: !!S.dataSaver, title: T('js_heareveryoneandseeslidesand') })),
    isMod() ? h('div', { class: 'lm-group lm-fold' },
      btn(Recorder.active ? T('js_stoprec') : T('js_record'), Recorder.active ? 'stop' : 'rec', () => Recorder.toggle(), { cls: Recorder.active ? 'rec on' : '', pressed: !!Recorder.active, title: Recorder.active ? T('js_stoprecording') : T('js_startrecording') })) : '',
    h('div', { class: 'lm-group' },
      h('span', { class: 'lm-more' }, pop(btn(T('js_more'), 'more', toggleOpen),
        h('div', { class: 'lm-pop menu up-right' },
          // 2 Dec: More is shown at every width. Items that are also on the bar on wide screens sit in .lm-more1, which
          // only shows at 1500 px and below; before, More was hidden above 1500 px and Connection details
          // could not be reached at all.
          h('span', { class: 'lm-more1' },
            check('blur', T('js_blurbackground'), S.bg === 'blur', (on) => setBackground(on ? 'blur' : 'none')),
            blurSlider(),
            item('image', bgOn ? (T('js_background2') + ' ') + bgLabel() : T('js_backgroundpicture'), () => Backgrounds.open()),
            HIDE_LOOKS ? '' : check('sparkles', T('js_smoothskin'), S.smooth, setSmooth),
            HIDE_LOOKS ? '' : check('sun', T('js_studiolook'), S.look, setLook),
            ...(HIDE_LOOKS ? [] : lookSliders())),
          h('span', { class: 'lm-more2' },
            item('users', T('js_people'), () => { S.tab = 'people'; togglePanel(true); renderSide(); }),
            item('notes', T('js_notes'), () => { S.tab = 'notes'; togglePanel(true); renderSide(); }),
            item('question', 'Q&A', () => { S.tab = 'qa'; togglePanel(true); renderSide(); }),
            item('poll', T('js_polls'), () => { S.tab = 'polls'; togglePanel(true); renderSide(); }),
            isMod() ? item('door', T('js_breakoutrooms'), () => { S.tab = 'breakouts'; togglePanel(true); renderSide(); }) : ''),
          h('span', { class: 'lm-more1' },
            item('pen', T('js_changemyname'), renameMe),
            check('feather', T('js_datasaver'), S.dataSaver, setDataSaver)),
          item('signal', T('js_connectiondetails'), () => Net.open()),
          isMod() ? h('span', { class: 'lm-more1' },
            item(Recorder.active ? 'stop' : 'rec', Recorder.active ? T('js_stoprecording') : T('js_startrecording'), () => Recorder.toggle(), Recorder.active ? 'danger' : ''),
            item('x', T('js_endmeetingforeveryone'), endMeeting, 'danger')) : ''))),
      isMod() ? h('span', { class: 'lm-fold-end' }, btn(T('js_end'), 'x', endMeeting, { cls: 'end', title: T('js_endthemeetingforeveryone2') })) : '',
      btn(T('js_leave'), 'leave', leave, { cls: 'leave' })),
  );
}
function closePops() {
  document.querySelectorAll('.lm-pop-wrap.open').forEach((x) => x.classList.remove('open'));
}
document.addEventListener('click', (e) => {
  if (!e.target.closest('.lm-pop-wrap')) closePops();
});

function setDataSaver(on, keep = true) {
  S.dataSaver = on;
  if (keep) lsSet('ds2', on ? '1' : '0');
  send({ t: 'stats', rx: S.stats.rx, tx: S.stats.tx, ds: on });
  toast(on ? T('js_datasaveronyouwillheareveryone') : T('js_datasaveroff'));
  renderAll();
  reconcile();
}

function panelOpen() {
  return document.body.classList.contains('panel-open');
}
function togglePanel(force) {
  document.body.classList.toggle('panel-open', force === undefined ? !panelOpen() : force);
  if (panelOpen() && S.tab === 'chat') S.unread = 0;
  renderBar();
}

function renderAll() {
  renderTop();
  renderTiles();
  renderStage();
  renderBar();
  renderSide();
  reconcile();
}

// ------------------------------------------------------------------ side panel
const TABS = () => [
  ['chat', T('js_chat'), 'chat'], ['people', T('js_people'), 'users'], ['notes', T('js_notes'), 'notes'], ['qa', 'Q&A', 'question'], ['polls', T('js_polls'), 'poll'],
  ...(isMod() ? [['breakouts', T('js_breakouts'), 'door']] : []),
];

function renderSide() {
  const side = $('#lm-side');
  if (!side || !S.room) return;
  const tabs = h('div', { class: 'lm-tabs', role: 'tablist' }, ...TABS().map(([k, l, ic]) => {
    let badge = '';
    if (k === 'chat' && S.unread) badge = S.unread;
    if (k === 'people' && isMod() && S.lobby.length) badge = S.lobby.length;
    if (k === 'polls' && S.room.poll && S.room.poll.open && S.room.poll.mine === null && !isMod()) badge = '!';
    return h('button', { class: S.tab === k ? 'active' : '', role: 'tab', 'aria-selected': String(S.tab === k), title: l, onclick: () => { S.tab = k; if (k === 'chat') S.unread = 0; renderSide(); renderBar(); } }, icon(ic), h('span', { class: 'tl' }, l), badge ? h('span', { class: 'lm-badge' }, badge) : '');
  }), h('button', { class: 'lm-close lm-icon-btn', title: T('js_closepanel'), 'aria-label': T('js_closepanel'), onclick: () => togglePanel(false) }, icon('x')));
  const body = h('div', { class: 'lm-side-body' });
  // Remember what the user was typing / which field had focus, so live updates don't wipe it.
  const kept = {};
  side.querySelectorAll('[data-keep]').forEach((el) => {
    kept[el.dataset.keep] = { value: el.value, focus: document.activeElement === el, a: el.selectionStart, b: el.selectionEnd };
  });
  ({ chat: ChatTab, people: PeopleTab, notes: Notes.tab, qa: QaTab, polls: PollTab, breakouts: BreakoutTab }[S.tab] || ChatTab)(body);
  side.replaceChildren(tabs, body);
  side.querySelectorAll('[data-keep]').forEach((el) => {
    const k = kept[el.dataset.keep];
    if (!k) return;
    const authoritative = el.dataset.keep === 'sharednotes' || el.dataset.keep === 'mynotes';
    if (!authoritative) {
      if (el.tagName === 'SELECT') {
        if ([...el.options].some((o) => o.value === k.value)) el.value = k.value;
      } else {
        el.value = k.value;
      }
    }
    if (k.focus) {
      el.focus();
      try { el.setSelectionRange(k.a, k.b); } catch (e) { /* not a text field */ }
    }
  });
  const log = side.querySelector('.lm-chatlog');
  if (log) log.scrollTop = log.scrollHeight;
}

function ChatTab(body) {
  const others = [...S.participants.values()].filter((p) => p.cid !== S.cid);
  const log = h('div', { class: 'lm-chatlog' }, ...S.chat.filter((m) => m.announce || m.dm || m.room === S.room.key).map((m) =>
    h('div', { class: 'lm-msg' + (m.announce ? ' announce' : '') + (m.dm ? ' dm' : '') + (m.cid === S.cid ? ' mine' : '') },
      h('div', { class: 'meta' }, h('b', {}, m.dm ? (m.cid === S.cid ? T('js_to', m.toName) : m.name) : m.name),
        m.dm ? h('span', { class: 'tag' }, T('js_private')) : m.announce ? h('span', { class: 'tag' }, T('js_toallrooms')) : '', h('time', {}, fmtTime(m.ts))),
      h('div', { class: 'text', html: linkify(esc(m.text)) }))));
  const to = h('select', { class: 'lm-to', 'data-keep': 'chatto', 'aria-label': T('js_sendto') }, h('option', { value: '' }, T('js_everyone')),
    ...others.filter((p) => p.room === S.room.key || isMod()).map((p) => h('option', { value: p.cid }, `${p.name} (private)`)));
  const input = h('textarea', { rows: 2, placeholder: T('js_message'), 'data-keep': 'chatinput', 'data-focus': '1', onkeydown: (e) => { if (e.key === 'Enter' && !e.shiftKey) { e.preventDefault(); sendChat(); } } });
  function sendChat() {
    const text = input.value.trim();
    if (!text) return;
    if (to.value) send({ t: 'dm', to: to.value, text });
    else send({ t: 'chat', text });
    input.value = '';
  }
  body.append(log, h('div', { class: 'lm-compose' }, to, input, h('button', { class: 'lm-primary', onclick: sendChat }, T('js_send'))));
}
function linkify(s) {
  return s.replace(/(https?:\/\/[^\s<]+)/g, '<a href="$1" target="_blank" rel="noopener noreferrer">$1</a>');
}

// Someone is waiting to join: a card hosts can't miss (like Google Meet's "Someone wants to join this call"),
// with Admit and Deny right on it, a soft two-note chime for each new arrival, and the tab title flashing when
// the meeting tab is in the background. It stays until everyone waiting has been let in or turned away.
const Knock = {
  seen: new Set(),
  hiddenFor: '',
  el: null,
  titleTimer: null,
  baseTitle: null,
  update() {
    if (!isMod()) return this.close();
    const list = S.lobby || [];
    const fresh = list.filter((l) => !this.seen.has(l.cid));
    list.forEach((l) => this.seen.add(l.cid));
    const key = list.map((l) => l.cid).join(',');
    if (!list.length) { this.hiddenFor = ''; return this.close(); }
    if (fresh.length) { this.hiddenFor = ''; this.chime(); }
    this.flashTitle(list);
    if (this.hiddenFor === key) return;
    this.render(list, key);
  },
  render(list, key) {
    const one = list.length === 1 ? list[0] : null;
    const who = one ? one.name + (one.guest ? ' ' + T('js_knockguest') : '') : T('js_knockpeople', list.length);
    const avs = h('div', { class: 'avs' }, ...list.slice(0, 3).map((l) => h('span', { style: `background:${tone(l.name)}` }, initials(l.name))));
    const card = h('div', { class: 'lm-knock', role: 'alertdialog', 'aria-live': 'assertive', 'aria-label': one ? T('js_knockwantsone', who) : T('js_knockwantsmany', who) },
      h('div', { class: 'top' }, avs,
        h('div', { class: 'tx' }, h('b', {}, one ? T('js_knockwantsone', who) : T('js_knockwantsmany', who)),
          h('span', {}, one ? T('js_knockwaiting') : list.slice(0, 3).map((l) => l.name).join(', ') + (list.length > 3 ? ' ' + T('js_knockandmore', list.length - 3) : ''))),
        h('button', { class: 'x', title: T('js_knockhide'), 'aria-label': T('js_hide'), onclick: () => { this.hiddenFor = key; this.close(); } }, icon('x'))),
      h('div', { class: 'act' },
        one
          ? [h('button', { class: 'deny', onclick: () => send({ t: 'deny', cid: one.cid }) }, T('js_deny')),
            h('button', { class: 'admit', onclick: () => send({ t: 'admit', cid: one.cid }) }, T('js_admit'))]
          : [h('button', { class: 'deny', onclick: () => { S.tab = 'people'; togglePanel(true); renderSide(); } }, T('js_knockviewall')),
            h('button', { class: 'admit', onclick: () => send({ t: 'admit', cid: '*' }) }, T('js_knockadmitall', list.length))]));
    if (this.el) this.el.replaceWith(card); else document.body.append(card);
    this.el = card;
    const b = card.querySelector('.admit');
    if (b && !document.activeElement?.matches('input, textarea, [contenteditable="true"]')) b.focus({ preventScroll: true });
  },
  close() {
    if (this.el) { this.el.remove(); this.el = null; }
    if (!(S.lobby || []).length) this.flashTitle([]);
  },
  chime() {
    try {
      const ac = this.ac || (this.ac = new (window.AudioContext || window.webkitAudioContext)());
      if (ac.state === 'suspended') ac.resume();
      const t0 = ac.currentTime + 0.02;
      [[659.25, 0], [880, 0.16]].forEach(([f, d]) => {
        const o = ac.createOscillator(); const g = ac.createGain();
        o.type = 'sine'; o.frequency.value = f;
        g.gain.setValueAtTime(0, t0 + d); g.gain.linearRampToValueAtTime(0.18, t0 + d + 0.02); g.gain.exponentialRampToValueAtTime(0.001, t0 + d + 0.6);
        o.connect(g).connect(ac.destination); o.start(t0 + d); o.stop(t0 + d + 0.65);
      });
    } catch (e) { /* no audio */ }
  },
  flashTitle(list) {
    if (this.baseTitle === null) this.baseTitle = document.title;
    clearInterval(this.titleTimer); this.titleTimer = null;
    if (!list.length) { document.title = this.baseTitle; return; }
    const msg = list.length === 1 ? `🔔 ${list[0].name} wants to join` : `🔔 ${list.length} people want to join`;
    let on = false;
    this.titleTimer = setInterval(() => {
      if (!document.hidden) { document.title = this.baseTitle; return; }
      on = !on; document.title = on ? msg : this.baseTitle;
    }, 1000);
  },
};

function PeopleTab(body) {
  const mod = isMod();
  const p = pol();
  if (mod && S.lobby.length) {
    body.append(h('h4', {}, T('js_waitingtojoin2', S.lobby.length)),
      ...S.lobby.map((l) => h('div', { class: 'lm-person' }, h('span', { class: 'n' }, l.name, l.guest ? ' (guest)' : ''),
        h('button', { onclick: () => send({ t: 'admit', cid: l.cid }) }, T('js_admit')), h('button', { class: 'danger', onclick: () => send({ t: 'deny', cid: l.cid }) }, T('js_deny')))),
      h('button', { class: 'lm-primary', onclick: () => send({ t: 'admit', cid: '*' }) }, T('js_admiteveryone')));
  }
  if (mod) {
    const sel = (val, opts, on) => h('select', { onchange: (e) => on(e.target.value) }, ...opts.map(([v, l]) => h('option', { value: v, selected: v === val }, l)));
    body.append(h('h4', {}, T('js_roomcontrols')),
      h('div', { class: 'lm-controls' },
        h('label', { class: 'row-label' }, (T('js_cameras') + ' '), sel(p.video, [['teachers', T('js_teachersonly')], ['all', T('js_everyone')], ['none', T('js_audioonly')]], (v) => send({ t: 'policy', video: v })),
          h('button', { title: T('js_applytoeveryroom'), onclick: () => send({ t: 'policy', video: p.video, everywhere: true }) }, T('js_allrooms'))),
        ...[['draw', T('js_studentscandraw')], ['notes', T('js_studentscaneditsharednotes')], ['present', T('js_studentscanpresentandshare')], ['cc', T('js_captionsonforeveryone')]].map(([k, label]) =>
          h('label', { class: 'lm-switchrow' }, h('span', {}, label), h('input', { type: 'checkbox', checked: !!p[k], onchange: (e) => send({ t: 'policy', [k]: e.target.checked }) }), h('span', { class: 'sw' }))),
        h('div', { class: 'row' },
          h('button', { onclick: () => send({ t: 'muteAll' }) }, icon('micOff'), T('js_muteall')),
          h('button', { onclick: () => send({ t: 'lower', cid: '*' }) }, icon('hand'), T('js_lowerall')),
          h('button', { onclick: () => send({ t: 'lock', on: !S.locked }) }, icon('lock'), S.locked ? T('js_unlock') : T('js_lock'))),
        C.guestUrl ? h('button', { onclick: () => copyText(C.guestInvite || C.guestUrl, T('js_guestinvitecopiedpasteitintoan')) }, icon('link'), T('js_copyguestinvite')) : ''));
  }
  const groups = {};
  for (const x of S.participants.values()) (groups[x.room] = groups[x.room] || []).push(x);
  const keys = Object.keys(groups).sort((a, b) => (a === S.room.key ? -1 : b === S.room.key ? 1 : a.localeCompare(b)));
  for (const k of keys) {
    if (!mod && k !== S.room.key) continue;
    const list = groups[k].sort((a, b) => b.hand - a.hand || b.mod - a.mod || a.name.localeCompare(b.name));
    body.append(h('h4', {}, `${roomLabel(k)} (${list.length})`), ...list.map((x) => {
      const actions = mod && x.cid !== S.cid ? [
        x.hand ? h('button', { class: 'lm-icon-btn sm', title: T('js_lowerhand'), onclick: () => send({ t: 'lower', cid: x.cid }) }, icon('hand')) : '',
        h('button', { class: 'lm-icon-btn sm', title: T('js_mute'), onclick: () => send({ t: 'mute', cid: x.cid, kind: 'a' }) }, icon('micOff')),
        h('button', { class: 'lm-icon-btn sm', title: T('js_turncameraoff'), onclick: () => send({ t: 'mute', cid: x.cid, kind: 'v' }) }, icon('camOff')),
        h('button', { class: 'lm-icon-btn sm' + (p.spot === x.cid ? ' on' : ''), title: p.spot === x.cid ? T('js_removespotlight') : T('js_spotlighteveryoneseesthiscamera'), onclick: () => send({ t: 'policy', spot: p.spot === x.cid ? null : x.cid }) }, icon('star')),
        !x.mod ? h('button', { class: 'lm-icon-btn sm danger', title: T('js_removefrommeeting'), onclick: () => window.confirm(T('js_removetheycannotrejointhis', x.name)) && send({ t: 'kick', cid: x.cid }) }, icon('eject')) : '',
      ] : [];
      return h('div', { class: 'lm-person' + (x.hand ? ' hand' : '') },
        h('span', { class: 'av', style: `background:${tone(x.name)}` }, initials(x.name)),
        h('span', { class: 'n' }, h('span', { class: 'nm' }, x.name, x.cid === S.cid ? ' (you)' : ''),
          mod && x.real ? h('span', { class: 'role g', title: T('js_nameinmoodle') }, x.real) : '',
          x.cid === S.cid ? h('button', { class: 'lm-link', onclick: renameMe }, T('js_editname')) : '',
          x.mod ? h('span', { class: 'role' }, T('js_teacher')) : x.guest ? h('span', { class: 'role g' }, T('js_guest')) : ''),
        x.hand ? h('span', { class: 'hand-ic', title: T('js_handraised') }, icon('hand')) : '',
        h('span', { class: 'st' }, icon(x.mu && x.mu.a ? 'micOff' : 'mic')), actions.length ? h('span', { class: 'acts' }, ...actions) : '');
    }));
  }
  if (!mod && C.handGoal) body.append(h('p', { class: 'lm-muted' }, T('js_raiseyourhandatleasttimesto', { goal: C.handGoal, count: S.handCount })));
}

function QaTab(body) {
  const qa = (S.room.qa || []).slice().sort((a, b) => a.answered - b.answered || b.votes - a.votes || a.ts - b.ts);
  const input = h('textarea', { rows: 2, placeholder: T('js_askaquestion'), 'data-keep': 'qainput', 'data-focus': '1' });
  const anon = h('input', { type: 'checkbox' });
  body.append(h('div', { class: 'lm-compose col' }, input,
    h('div', { class: 'row' }, h('label', {}, anon, ' Ask anonymously'),
      h('button', { class: 'lm-primary', onclick: () => { if (input.value.trim()) { send({ t: 'qa', op: 'ask', text: input.value, anon: anon.checked }); input.value = ''; } } }, T('js_ask')))));
  if (!qa.length) body.append(h('p', { class: 'lm-muted' }, T('js_noquestionsyetupvotequestions')));
  for (const q of qa) {
    body.append(h('div', { class: 'lm-q' + (q.answered ? ' answered' : '') },
      h('button', { class: 'vote' + (q.voted ? ' on' : ''), title: T('js_upvote'), 'aria-pressed': String(q.voted), onclick: () => send({ t: 'qa', op: 'up', id: q.id }) }, h('span', { class: 'up' }), h('b', {}, q.votes)),
      h('div', { class: 'body' }, h('div', {}, q.text), h('div', { class: 'meta' }, h('b', {}, q.anon ? (q.name ? T('js_anonymous', q.name) : T('js_anonymous2')) : q.name), h('time', {}, fmtTime(q.ts)), q.answered ? h('span', { class: 'tag ok' }, T('js_answered')) : '')),
      isMod() ? h('button', { class: 'lm-icon-btn sm', title: T('js_markanswered'), onclick: () => send({ t: 'qa', op: 'answered', id: q.id }) }, icon('check')) : '',
      isMod() || q.mine ? h('button', { class: 'lm-icon-btn sm', title: T('js_delete'), onclick: () => send({ t: 'qa', op: 'del', id: q.id }) }, icon('trash')) : ''));
  }
}

function PollTab(body) {
  const p = S.room.poll;
  if (isMod()) {
    const q = h('input', { type: 'text', placeholder: T('js_question'), 'data-keep': 'pollq' });
    const opts = h('textarea', { rows: 4, placeholder: T('js_oneoptionperline'), 'data-keep': 'pollopts' });
    body.append(h('h4', {}, T('js_newpoll')), h('div', { class: 'lm-compose col' }, q, opts,
      h('div', { class: 'row' },
        h('button', { onclick: () => { q.value = T('js_didthatmakesense'); opts.value = T('js_yesmostlynotyet'); } }, T('js_quickcheck')),
        h('button', { class: 'lm-primary', onclick: () => send({ t: 'poll', op: 'new', q: q.value, opts: opts.value.split('\n') }) }, T('js_launchpoll')))));
  }
  if (!p) {
    body.append(h('p', { class: 'lm-muted' }, isMod() ? T('js_launchapolltocheckunderstanding') : T('js_nopollrightnow')));
    return;
  }
  const total = p.counts ? p.counts.reduce((a, b) => a + b, 0) : p.total;
  body.append(h('div', { class: 'lm-poll' }, h('h4', {}, p.q, p.open ? '' : ' (closed)'),
    ...p.opts.map((o, i) => {
      const n = p.counts ? p.counts[i] : null;
      const pct = n !== null && total ? Math.round((n / total) * 100) : 0;
      return h('button', { class: 'opt' + (p.mine === i ? ' mine' : ''), disabled: !p.open, onclick: () => send({ t: 'poll', op: 'vote', i }) },
        h('span', { class: 'bar', style: `width:${pct}%` }), h('span', { class: 't' }, o), n !== null ? h('span', { class: 'c' }, `${pct}%`) : '');
    }),
    h('div', { class: 'lm-muted' }, p.total === 1 ? '1 vote' : `${p.total} votes`, !isMod() && !p.shown ? '. Results appear when the teacher shares them.' : ''),
    isMod() ? h('div', { class: 'row' },
      h('button', { onclick: () => send({ t: 'poll', op: 'show' }) }, p.shown ? T('js_hideresults') : T('js_shareresults')),
      p.open ? h('button', { onclick: () => send({ t: 'poll', op: 'close' }) }, T('js_closevoting')) : '',
      h('button', { class: 'danger', onclick: () => send({ t: 'poll', op: 'remove' }) }, T('js_remove'))) : ''));
}

function BreakoutTab(body) {
  const plan = C.plan || { rooms: {}, assign: {}, counts: {} };
  const roomKeys = Object.keys(plan.rooms);
  if (!S.bo.active) {
    if (!roomKeys.length) {
      // Rooms planned on the course page come first. Teachers who may manage breakout rooms (they get the planning
      // page link) can also set rooms up here, in the class.
      if (S.boSetupHere && C.breakoutsUrl) return BreakoutSetup(body);
      body.append(h('p', {}, T('js_nobreakoutroomsaresetupyeteach')),
        C.breakoutsUrl ? h('a', { href: C.breakoutsUrl, target: '_blank', class: 'lm-primary lm-linkbtn' }, T('js_setupbreakoutrooms')) : '',
        C.breakoutsUrl ? h('button', { class: 'sec', onclick: () => { S.boSetupHere = true; renderSide(); } }, T('js_bosetuphere')) : '');
      return;
    }
    const minutes = h('input', { type: 'number', min: 0, max: 240, value: 10, 'data-keep': 'bomin', style: 'width:5em' });
    body.append(h('p', {}, T('js_oneroomperteacherstudentsgoto')),
      h('ul', { class: 'lm-rooms' }, ...roomKeys.map((k) => h('li', {}, plan.rooms[k], h('span', { class: 'cnt' }, `${plan.counts[k] || 0} students`)))),
      h('div', { class: 'row' }, h('label', {}, (T('js_autocloseafter') + ' '), minutes, ' min (0 = never)')),
      h('div', { class: 'row' },
        h('button', { class: 'lm-primary', onclick: () => send({ t: 'bo-open', rooms: plan.rooms, assign: plan.assign, minutes: +minutes.value }) }, T('js_openbreakoutrooms')),
        C.breakoutsUrl ? h('a', { href: C.breakoutsUrl, target: '_blank', class: 'lm-linkbtn' }, T('js_editassignments')) : ''));
    return;
  }
  const visit = h('select', {}, h('option', { value: 'main' }, T('js_mainroom')), ...Object.entries(S.bo.rooms).map(([k, v]) => h('option', { value: k, selected: S.room.key === k }, v)));
  const msg = h('input', { type: 'text', placeholder: T('js_messagetoeveryroom'), 'data-keep': 'bomsg' });
  const counts = {};
  for (const p of S.participants.values()) counts[p.room] = (counts[p.room] || 0) + 1;
  body.append(h('p', { class: 'lm-live' }, h('span', { class: 'dot' }), T('js_breakoutroomsareopen')),
    h('ul', { class: 'lm-rooms' }, ...Object.entries(S.bo.rooms).map(([k, v]) => h('li', {}, v, h('span', { class: 'cnt' }, `${counts[k] || 0} here`))),
      h('li', {}, T('js_mainroom'), h('span', { class: 'cnt' }, `${counts.main || 0} here`))),
    h('div', { class: 'row' }, visit, h('button', { onclick: () => send({ t: 'visit', room: visit.value }) }, T('js_gotoroom'))),
    h('div', { class: 'row' }, msg, h('button', { onclick: () => { if (msg.value.trim()) { send({ t: 'chat', text: msg.value, announce: true }); msg.value = ''; } } }, T('js_broadcast'))),
    h('div', { class: 'row' },
      h('button', { onclick: () => send({ t: 'bo-extend', minutes: 5 }) }, '+5 min'),
      h('button', { onclick: () => send({ t: 'allNotes' }) }, T('js_exportallroomsnotes')),
      h('button', { class: 'danger', onclick: () => send({ t: 'bo-close' }) }, T('js_closeallrooms'))));
}

// Breakout set-up made in the meeting itself (no planning page): pick the number of rooms,
// name them, then split everyone evenly or move people by hand. Hosts stay in the main room and can visit.
function BreakoutSetup(body) {
  const st = S.boSetup || (S.boSetup = { n: 2, names: [], assign: {} });
  const keys = Array.from({ length: st.n }, (_, i) => 'r' + (i + 1));
  const nameOf = (i) => (st.names[i] || '').trim() || T('js_boroomn', i + 1);
  const people = [];
  const seen = new Set();
  for (const p of S.participants.values()) {
    if (p.mod || seen.has(String(p.uid))) continue;
    seen.add(String(p.uid));
    people.push(p);
  }
  people.sort((a, b) => String(a.name).localeCompare(String(b.name)));
  const split = (shuffle) => {
    const list = people.map((p) => String(p.uid));
    if (shuffle) for (let i = list.length - 1; i > 0; i--) { const j = Math.floor(Math.random() * (i + 1)); [list[i], list[j]] = [list[j], list[i]]; }
    st.assign = {};
    list.forEach((uid, i) => { st.assign[uid] = keys[i % keys.length]; });
    renderSide();
  };
  // Anyone not placed yet (or placed in a room that no longer exists) is filled in evenly.
  const counts = Object.fromEntries(keys.map((k) => [k, 0]));
  for (const p of people) { const k = st.assign[String(p.uid)]; if (k in counts) counts[k]++; }
  for (const p of people) {
    const uid = String(p.uid);
    if (st.assign[uid] in counts) continue;
    const k = keys.reduce((a, b) => (counts[b] < counts[a] ? b : a), keys[0]);
    st.assign[uid] = k;
    counts[k]++;
  }
  const rooms = Object.fromEntries(keys.map((k, i) => [k, nameOf(i)]));
  const n = h('input', { type: 'number', min: 2, max: 10, value: st.n, style: 'width:4.5em', 'aria-label': T('js_bonumrooms'),
    onchange: (e) => { st.n = Math.max(2, Math.min(10, parseInt(e.target.value, 10) || 2)); renderSide(); } });
  const minutes = h('input', { type: 'number', min: 0, max: 240, value: st.min ?? 10, style: 'width:5em', 'aria-label': T('js_boautoclosemin'),
    onchange: (e) => { st.min = Math.max(0, Math.min(240, parseInt(e.target.value, 10) || 0)); } });
  const open = () => {
    const assign = {};
    for (const p of people) assign[String(p.uid)] = st.assign[String(p.uid)];
    send({ t: 'bo-open', rooms, assign, minutes: st.min ?? 10 });
  };
  body.append(h('p', {}, T('js_bosetupintro')),
    h('div', { class: 'row' }, h('label', {}, T('js_borooms') + ' ', n), h('label', {}, T('js_boautoclose') + ' ', minutes, ' ' + T('js_boautoclosenever'))),
    h('div', { class: 'lm-bo-set' }, ...keys.map((k, i) => h('div', { class: 'lm-bo-room' },
      h('input', { type: 'text', value: st.names[i] || '', placeholder: T('js_boroomn', i + 1), maxlength: 60, 'aria-label': T('js_boroomname', i + 1),
        onchange: (e) => { st.names[i] = e.target.value; renderSide(); } }),
      h('ul', { class: 'lm-rooms' }, ...people.filter((p) => st.assign[String(p.uid)] === k).map((p) => h('li', {}, p.name,
        h('select', { 'aria-label': T('js_boroomfor', p.name), onchange: (e) => { st.assign[String(p.uid)] = e.target.value; renderSide(); } },
          ...keys.map((kk, j) => h('option', { value: kk, selected: kk === k }, nameOf(j)))))))))),
    people.length ? '' : h('p', { class: 'lm-muted' }, T('js_bopeopleappear')),
    h('div', { class: 'row' },
      h('button', { onclick: () => split(false) }, T('js_bosplitevenly')),
      h('button', { onclick: () => split(true) }, T('js_boshuffle')),
      h('button', { class: 'lm-primary', disabled: !people.length, onclick: open }, T('js_boopen'))));
}

// ------------------------------------------------------------------ shared + personal notes
const Notes = {
  sub: 'shared',
  el: null,
  mine: C.myNotes || lsGet('notes:' + C.title) || '',
  saveTimer: null,
  saved: '',
  reset(text, v) {
    S.notesText = text || '';
    S.notesV = v || 0;
    if (this.el) this.el.value = S.notesText;
  },
  canEdit() {
    return isMod() || !!pol().notes;
  },
  remote(m) {
    if (m.from === S.cid) return;
    if (m.v !== S.notesV + 1) {
      send({ t: 'notesGet' });
      return;
    }
    S.notesV = m.v;
    const { s, d, i } = m.op;
    S.notesText = S.notesText.slice(0, s) + i + S.notesText.slice(s + d);
    if (this.el) {
      const el = this.el;
      let a = el.selectionStart;
      let b = el.selectionEnd;
      const shift = (pos) => (pos > s ? Math.max(s, pos - d) + i.length : pos);
      a = shift(a);
      b = shift(b);
      el.value = S.notesText;
      if (document.activeElement === el) el.setSelectionRange(a, b);
    }
  },
  onInput(el) {
    const prev = S.notesText;
    const next = el.value;
    let s = 0;
    while (s < prev.length && s < next.length && prev[s] === next[s]) s++;
    let e1 = prev.length;
    let e2 = next.length;
    while (e1 > s && e2 > s && prev[e1 - 1] === next[e2 - 1]) { e1--; e2--; }
    S.notesText = next;
    S.notesV++;
    send({ t: 'notes', s, d: e1 - s, i: next.slice(s, e2) });
  },
  // AI summary of my private notes (plus what was said and shown), added to the end of my notes. Included in the price.
  async summariseMine(btn, ta) {
    if (!Notes.mine || Notes.mine.trim().length < 20) return toast(T('js_writeafewnotesfirstthenaskfora'));
    btn.disabled = true;
    toast(T('js_summarisingyournotes'));
    try {
      const r = await fetch(`${W}/ai/notes`, { method: 'POST', headers: { Authorization: 'Bearer ' + C.token, 'Content-Type': 'application/json' }, body: JSON.stringify({ notes: Notes.mine }) });
      const j = await r.json().catch(() => ({}));
      if (!r.ok || !j.summary) return toast(j.error || T('js_thesummarycouldnotbemaderight'));
      const text = `${Notes.mine.replace(/\s+$/, '')}\n\n--- AI summary of my notes (${new Date().toLocaleTimeString([], { hour: '2-digit', minute: '2-digit' })}) ---\n${j.summary}\n`;
      ta.value = text;
      Notes.saveMine(text);
      ta.scrollTop = ta.scrollHeight;
    } catch (e) {
      toast(T('js_thesummarycouldnotbemaderight'));
    } finally {
      btn.disabled = false;
    }
  },
  saveMine(text) {
    this.mine = text;
    lsSet('notes:' + C.title, text);
    clearTimeout(this.saveTimer);
    if (!C.canSaveNotes) return;
    this.saveTimer = setTimeout(async () => {
      let ok = false;
      try {
        await callService('mod_aivirtualclassroom_save_notes', { cmid: C.cmid, content: text });
        ok = true;
      } catch (e) { /* retried on next keystroke */ }
      const st = $('#lm-notes-status');
      if (st) st.textContent = ok ? (T('js_savedtomoodle') + ' ') + fmtTime(Date.now()) : T('js_notsavedcheckyourconnection');
    }, 1500);
  },
  tab(body) {
    const subtabs = h('div', { class: 'lm-subtabs' },
      h('button', { class: Notes.sub === 'shared' ? 'active' : '', onclick: () => { Notes.sub = 'shared'; renderSide(); } }, T('js_shared', S.room.name || T('js_room'))),
      h('button', { class: Notes.sub === 'mine' ? 'active' : '', onclick: () => { Notes.sub = 'mine'; renderSide(); } }, T('js_mynotes')));
    body.append(subtabs);
    if (Notes.sub === 'shared') {
      const ta = h('textarea', { class: 'lm-notes', 'data-keep': 'sharednotes', readonly: !Notes.canEdit(), placeholder: Notes.canEdit() ? T('js_sharednotesforthisroomeveryone') : T('js_theteachersnotesforthisroom'), oninput: (e) => Notes.onInput(e.target) });
      ta.value = S.notesText;
      Notes.el = ta;
      body.append(ta, h('div', { class: 'row' },
        h('button', { onclick: () => download(`${C.title} - ${S.room.name} notes.md`, `# ${C.title} — ${S.room.name}\n\n${S.notesText}\n`) }, icon('download'), T('js_download')),
        isMod() ? h('button', { onclick: () => send({ t: 'allNotes' }) }, icon('download'), T('js_allrooms')) : '',
        C.exportUrl ? h('a', { class: 'lm-linkbtn', target: '_blank', href: C.exportUrl + '&type=shared' }, T('js_allsessions')) : ''),
      S.room.tx && S.room.tx.length ? h('p', { class: 'lm-muted' }, T('js_captiontranscriptsaresavedwith')) : '');
    } else {
      const ta = h('textarea', { class: 'lm-notes', 'data-keep': 'mynotes', maxlength: 200000, placeholder: T('js_privatenotesonlyyoucanseethese'), oninput: (e) => Notes.saveMine(e.target.value) });
      ta.value = Notes.mine;
      body.append(ta, h('div', { class: 'row' },
        h('button', { onclick: () => download(`${C.title} - my notes.md`, `# ${C.title} — ${T('js_mynotes')}\n\n${Notes.mine}\n`) }, icon('download'), T('js_download')),
        h('button', { onclick: (e) => Notes.summariseMine(e.currentTarget, ta) }, icon('sparkles'), T('js_aisummary')),
        C.exportUrl ? h('a', { class: 'lm-linkbtn', target: '_blank', href: C.exportUrl + '&type=mine' }, T('js_exportfrommoodle')) : '',
        h('span', { id: 'lm-notes-status', class: 'lm-muted' }, C.canSaveNotes ? '' : T('js_savedinthisbrowseronly'))));
    }
  },
};

// ------------------------------------------------------------------ whiteboard (also slide annotations)
const Board = {
  canvas: null, ctx: null, id: null, aspect: 16 / 9, drawing: null, pending: [], flushTimer: null, mine: [], ro: null, host: null,
  strokes(id = this.id) {
    return (S.room.boards[id] = S.room.boards[id] || []);
  },
  canDraw() {
    if (this.drawCheck) return this.drawCheck(this.id);
    return isMod() || !!pol().draw;
  },
  mount(host, tools, id, aspect, under) {
    if (!this.stampTools && S.boardTool.tool.startsWith('stamp:')) S.boardTool.tool = 'pen';
    if (this.host !== host || this.id !== id || !this.canvas || !host.contains(this.canvas)) {
      this.unmount();
      this.host = host;
      this.id = id;
      this.aspect = aspect;
      this.canvas = h('canvas', { class: 'lm-board' + (under ? ' overlay' : '') });
      this.ctx = this.canvas.getContext('2d');
      const wrap = under || h('div', { class: 'lm-board-wrap' });
      if (!under) {
        wrap.style.background = '#fff';
        host.replaceChildren(wrap);
      }
      wrap.append(this.canvas);
      this.ro = new ResizeObserver(() => this.resize());
      this.ro.observe(host);
      this.bind();
      this.resize();
    }
    this.tools(tools);
  },
  unmount() {
    if (this.ro) this.ro.disconnect();
    this.ro = null;
    this.canvas = null;
    this.host = null;
    this.id = null;
  },
  resize() {
    if (!this.canvas || !this.host) return;
    const box = this.canvas.parentNode;
    if (!box) return;
    let w;
    let hh;
    if (box.classList.contains('lm-board-wrap')) {
      const r = this.host.getBoundingClientRect();
      w = Math.min(r.width, r.height * this.aspect);
      hh = w / this.aspect;
      box.style.width = w + 'px';
      box.style.height = hh + 'px';
    } else {
      const r = box.getBoundingClientRect();
      w = r.width;
      hh = r.height;
    }
    const dpr = window.devicePixelRatio || 1;
    this.canvas.width = Math.round(w * dpr);
    this.canvas.height = Math.round(hh * dpr);
    this.canvas.style.width = w + 'px';
    this.canvas.style.height = hh + 'px';
    this.draw();
  },
  draw() {
    if (!this.ctx) return;
    drawStrokes(this.ctx, this.strokes(), this.canvas.width, this.canvas.height);
    if (this.afterDraw) this.afterDraw();
  },
  stroke(s, W2, H2) {
    const c = this.ctx;
    if (!s.p || s.p.length < 2) return;
    c.globalAlpha = s.k === 'hl' ? 0.35 : 1;
    c.strokeStyle = s.c;
    c.lineWidth = (s.k === 'hl' ? s.w * 3 : s.w) * (W2 / 1000);
    c.beginPath();
    c.moveTo((s.p[0] / 10000) * W2, (s.p[1] / 10000) * H2);
    for (let i = 2; i < s.p.length; i += 2) c.lineTo((s.p[i] / 10000) * W2, (s.p[i + 1] / 10000) * H2);
    if (s.p.length === 2) c.lineTo((s.p[0] / 10000) * W2 + 0.1, (s.p[1] / 10000) * H2);
    c.stroke();
    c.globalAlpha = 1;
  },
  pos(e) {
    const r = this.canvas.getBoundingClientRect();
    return [Math.round(((e.clientX - r.left) / r.width) * 10000), Math.round(((e.clientY - r.top) / r.height) * 10000)];
  },
  bind() {
    const cv = this.canvas;
    cv.addEventListener('pointerdown', (e) => {
      const t = S.boardTool;
      if (t.tool.startsWith('stamp:') && this.onStamp) {
        const [x, y] = this.pos(e);
        this.onStamp(t.tool.slice(6), x, y);
        return;
      }
      if (!this.canDraw()) return;
      cv.setPointerCapture(e.pointerId);
      if (t.tool === 'eraser') {
        this.drawing = { eraser: true };
        this.erase(this.pos(e));
        return;
      }
      const s = { id: rid(), c: t.color, w: t.width, k: t.tool === 'hl' ? 'hl' : 'pen', u: ME.uid, p: this.pos(e) };
      this.strokes().push(s);
      this.mine.push(s.id);
      this.drawing = s;
      this.pending = s.p.slice();
      this.flush();
    });
    cv.addEventListener('pointermove', (e) => {
      if (!this.drawing) return;
      if (this.drawing.eraser) return this.erase(this.pos(e));
      const [x, y] = this.pos(e);
      this.drawing.p.push(x, y);
      this.pending.push(x, y);
      this.draw();
      if (!this.flushTimer) this.flushTimer = setTimeout(() => this.flush(), 60);
    });
    const end = () => {
      if (this.drawing && !this.drawing.eraser) this.flush();
      this.drawing = null;
    };
    cv.addEventListener('pointerup', end);
    cv.addEventListener('pointercancel', end);
  },
  flush() {
    clearTimeout(this.flushTimer);
    this.flushTimer = null;
    const s = this.drawing;
    if (!s || !this.pending.length) return;
    send({ t: 'wb', b: this.id, op: 's', id: s.id, c: s.c, w: s.w, k: s.k, p: this.pending });
    this.pending = [];
  },
  erase([x, y]) {
    const hit = this.strokes().filter((s) => {
      for (let i = 0; i < s.p.length; i += 2) if (Math.abs(s.p[i] - x) < 120 && Math.abs(s.p[i + 1] - y) < 200) return true;
      return false;
    }).map((s) => s.id);
    if (!hit.length) return;
    S.room.boards[this.id] = this.strokes().filter((s) => !hit.includes(s.id));
    send({ t: 'wb', b: this.id, op: 'del', ids: hit });
    this.draw();
  },
  remote(m) {
    const list = (S.room.boards[m.b] = S.room.boards[m.b] || []);
    const wasEmpty = !list.length;
    if (m.op === 's') {
      let s = list.find((x) => x.id === m.id);
      if (!s) list.push((s = { id: m.id, c: m.c, w: m.w, k: m.k, u: m.u, p: [] }));
      s.p.push(...m.p);
    } else if (m.op === 'del') {
      S.room.boards[m.b] = list.filter((x) => !m.ids.includes(x.id));
    } else if (m.op === 'clear') {
      S.room.boards[m.b] = [];
    }
    if (m.b === this.id) this.draw();
    if (String(m.b).startsWith('slate:')) {
      // First ink on a board (or a cleared board) changes the grid's counter and labels.
      if (isMod() && !Slates.focus && (wasEmpty !== !(S.room.boards[m.b] || []).length)) renderStage();
      else Slates.changed();
    }
  },
  tools(bar) {
    if (!bar) return;
    const t = S.boardTool;
    const can = this.canDraw();
    const tool = (k, ic, label) => h('button', { class: 'lm-tool' + (t.tool === k ? ' on' : ''), title: label, 'aria-label': label, 'aria-pressed': String(t.tool === k), onclick: () => { t.tool = k; this.tools(bar); } }, icon(ic));
    bar.replaceChildren(
      ...(this.lead || []),
      ...(can ? [
        h('div', { class: 'lm-toolgroup' }, tool('pen', 'pen', T('js_pen')), tool('hl', 'marker', T('js_highlighter')), tool('eraser', 'eraser', T('js_eraser'))),
        h('div', { class: 'lm-toolgroup' }, ...(this.palette || COLORS).map((c) => h('button', { class: 'sw' + (t.color === c ? ' on' : ''), style: `--c:${c}`, title: T('js_colour'), 'aria-label': (T('js_colour') + ' ') + c, onclick: () => { t.color = c; if (t.tool === 'eraser') t.tool = 'pen'; this.tools(bar); } }))),
        h('div', { class: 'lm-toolgroup' }, ...[2, 4, 8].map((w) => h('button', { class: 'lm-tool wd' + (t.width === w ? ' on' : ''), title: `${w}px line`, 'aria-label': T('js_pixelline', w), onclick: () => { t.width = w; this.tools(bar); } }, h('span', { class: 'dotw', style: `--w:${w + 2}px` })))),
        h('button', { class: 'lm-tool', title: T('js_undomylaststroke'), 'aria-label': T('js_undo'), onclick: () => { const id = this.mine.pop(); if (id) { S.room.boards[this.id] = this.strokes().filter((s) => s.id !== id); send({ t: 'wb', b: this.id, op: 'del', ids: [id] }); this.draw(); } } }, icon('undo')),
        ...(this.stampTools ? [h('div', { class: 'lm-toolgroup' }, ...this.stampTools.map((k) => h('button', { class: 'lm-tool stamp' + (t.tool === 'stamp:' + k ? ' on' : ''), title: STAMPS[k].label, 'aria-label': (T('js_stamp') + ' ') + STAMPS[k].label, onclick: () => { t.tool = 'stamp:' + k; this.tools(bar); } }, stampEl(k, true))))] : []),
        isMod() && !this.noClear ? h('button', { class: 'lm-tool', title: T('js_clearforeveryone'), 'aria-label': T('js_clearforeveryone'), onclick: () => window.confirm(T('js_clearthisboardforeveryone')) && send({ t: 'wb', b: this.id, op: 'clear' }) }, icon('trash')) : '',
      ] : [h('span', { class: 'lm-viewonly' }, T('js_viewonly'))]),
      h('button', { class: 'lm-tool', title: T('js_saveasimage'), 'aria-label': T('js_saveasimage'), onclick: () => this.save() }, icon('download')),
      ...(this.extra || []),
    );
  },
  save() {
    const out = h('canvas', { width: this.canvas.width, height: this.canvas.height });
    const c = out.getContext('2d');
    const under = this.canvas.parentNode.querySelector('canvas.lm-slide, img.lm-slide');
    c.fillStyle = '#fff';
    c.fillRect(0, 0, out.width, out.height);
    if (under) c.drawImage(under, 0, 0, out.width, out.height);
    c.drawImage(this.canvas, 0, 0);
    const a = h('a', { href: out.toDataURL('image/png'), download: `${C.title} - ${this.id === 'wb' ? 'whiteboard' : 'slide'}.png` });
    a.click();
  },
};


// Shared stroke renderer (whiteboard, slides, student boards, thumbnails).
function drawStrokes(c, strokes, W2, H2, clear = true) {
  if (clear) c.clearRect(0, 0, W2, H2);
  c.lineCap = 'round';
  c.lineJoin = 'round';
  for (const s of strokes || []) {
    if (!s.p || s.p.length < 2) continue;
    c.globalAlpha = s.k === 'hl' ? 0.35 : 1;
    c.strokeStyle = s.c;
    c.lineWidth = (s.k === 'hl' ? s.w * 3 : s.w) * (W2 / 1000);
    c.beginPath();
    c.moveTo((s.p[0] / 10000) * W2, (s.p[1] / 10000) * H2);
    for (let i = 2; i < s.p.length; i += 2) c.lineTo((s.p[i] / 10000) * W2, (s.p[i + 1] / 10000) * H2);
    if (s.p.length === 2) c.lineTo((s.p[0] / 10000) * W2 + 0.1, (s.p[1] / 10000) * H2);
    c.stroke();
  }
  c.globalAlpha = 1;
}

// Marking stamps. Green for positive, amber for "have another go" — never red on student work.
const STAMPS = {
  tick: { label: T('js_tick'), cls: 'ok', ic: 'check' },
  cross: { label: T('js_notquite'), cls: 'amber', ic: 'x' },
  star: { label: T('js_star'), cls: 'star', ic: 'star' },
  smile: { label: T('js_smiley'), cls: 'ok', ic: 'smile' },
  question: { label: T('js_question'), cls: 'blue', text: '?' },
  great: { label: T('js_greatwork'), cls: 'ok pill', text: T('js_greatwork') },
  nearly: { label: T('js_nearly'), cls: 'amber pill', text: T('js_nearly') },
};
function stampEl(k, small) {
  const d = STAMPS[k];
  return h('span', { class: `lm-stamp ${d.cls}${small ? ' sm' : ''}` }, d.ic ? icon(d.ic) : h('b', {}, d.text));
}
const BOARD_PALETTE = ['#111111', '#1e88e5', '#22c65e', '#f78e08', '#8e24aa'];
const MARK_PALETTE = ['#22c65e', '#f78e08', '#1e88e5', '#8e24aa', '#111111'];

// Student boards: every student draws on their own board; the teacher sees them all and marks them.
const Slates = {
  focus: null, // uid the teacher is marking
  raf: 0,
  get sl() {
    return S.room && S.room.slates;
  },
  board(uid, teacher) {
    return `slate:${this.sl.id}:${uid}${teacher ? ':t' : ''}`;
  },
  students() {
    return roomPeers().filter((p) => !p.mod).sort((a, b) => a.j - b.j);
  },
  label(p) {
    if (!p.anon) return p.name;
    return (T('js_student') + ' ') + (this.students().findIndex((x) => x.uid === p.uid) + 1);
  },
  avatar(p, size) {
    if (p.anon) return h('span', { class: 'av anon', style: `width:${size}px;height:${size}px` }, icon('users'));
    return realPic(p.pic)
      ? h('img', { class: 'av', src: p.pic, alt: '', style: `width:${size}px;height:${size}px` })
      : h('span', { class: 'av', style: `width:${size}px;height:${size}px;background:${tone(p.name)}` }, initials(p.name));
  },
  mark(uid) {
    return (this.sl.marks && this.sl.marks[uid]) || { status: null, stamps: [] };
  },
  changed() {
    cancelAnimationFrame(this.raf);
    this.raf = requestAnimationFrame(() => this.refresh());
  },
  // Redraw thumbnails / overlays without rebuilding the DOM.
  refresh() {
    document.querySelectorAll('canvas[data-slate]').forEach((cv) => {
      const r = cv.getBoundingClientRect();
      const dpr = window.devicePixelRatio || 1;
      const W = Math.max(1, Math.round(r.width * dpr));
      const H = Math.max(1, Math.round(r.height * dpr));
      if (cv.width !== W || cv.height !== H) { cv.width = W; cv.height = H; }
      const c = cv.getContext('2d');
      drawStrokes(c, S.room.boards[cv.dataset.slate] || [], W, H);
      if (cv.dataset.slate2) drawStrokes(c, S.room.boards[cv.dataset.slate2] || [], W, H, false);
    });
  },
  stamps(uid) {
    return h('div', { class: 'lm-stamps' }, ...this.mark(uid).stamps.map((st) => {
      const el = stampEl(st.k);
      el.style.left = st.x / 100 + '%';
      el.style.top = st.y / 100 + '%';
      return el;
    }));
  },
  status(uid, big) {
    const st = this.mark(uid).status;
    if (!st) return '';
    return h('span', { class: 'lm-mark-badge ' + (st === 'correct' ? 'ok' : 'amber') + (big ? ' big' : '') },
      icon(st === 'correct' ? 'check' : 'undo'), st === 'correct' ? T('js_correct') : T('js_haveanothergo'));
  },
  fit(host, wrap) {
    fitSlide(wrap, 16 / 9);
  },
  mount(host, tools) {
    const sl = this.sl;
    if (!sl) return;
    Board.lead = null;
    Board.extra = null;
    Board.palette = null;
    Board.stampTools = null;
    Board.onStamp = null;
    Board.drawCheck = null;
    Board.afterDraw = null;
    Board.noClear = false;
    const shown = sl.show && S.participants.size && roomPeers().find((p) => p.uid === sl.show);
    if (isMod()) return this.focus ? this.mountFocus(host, tools) : this.mountGrid(host, tools);
    if (shown && shown.uid !== ME.uid) return this.mountShown(host, tools, shown);
    return this.mountMine(host, tools);
  },
  mountGrid(host, tools) {
    Board.unmount();
    const sl = this.sl;
    const list = this.students();
    const answered = list.filter((p) => (S.room.boards[this.board(p.uid)] || []).length).length;
    tools.replaceChildren(
      h('span', { class: 'lm-slate-prompt' }, icon('pen'), sl.prompt || T('js_studentboards')),
      h('span', { class: 'lm-slate-count' }, `${answered} of ${list.length} answered`),
      h('div', { class: 'lm-toolgroup' },
        h('button', { class: 'lm-tool txt ok', onclick: () => send({ t: 'slates', op: 'markAll', status: 'correct' }) }, icon('check'), T('js_markallcorrect')),
        h('button', { class: 'lm-tool txt', onclick: () => send({ t: 'slates', op: 'markAll', status: null }) }, T('js_clearmarks'))),
      sl.active
        ? h('button', { class: 'lm-tool txt', onclick: () => send({ t: 'slates', op: 'end' }) }, icon('x'), T('js_finish'))
        : h('button', { class: 'lm-tool txt', onclick: () => send({ t: 'slates', op: 'reopen' }) }, T('js_reopenboards')));
    const n = list.length;
    // Choose columns so every board (16:9 paper + name row) fits the stage without scrolling when possible.
    const box = host.getBoundingClientRect();
    let best = { cols: 1, w: 0 };
    for (let c = 1; c <= Math.max(1, n); c++) {
      const rows = Math.ceil(n / c) || 1;
      const w = Math.min((box.width - (c - 1) * 12) / c, ((box.height - (rows - 1) * 12) / rows - 44) * (16 / 9));
      if (w > best.w) best = { cols: c, w };
    }
    const tileW = Math.max(180, Math.floor(best.w));
    const grid = h('div', { class: 'lm-slate-grid', style: `--cols:${best.cols};--tw:${tileW}px` }, ...list.map((p) => {
      const st = this.mark(p.uid).status;
      return h('button', { class: 'lm-slate' + (st ? ' ' + st : '') + (sl.show === p.uid ? ' shown' : ''), 'aria-label': T('js_opensboard', this.label(p)), onclick: () => { this.focus = p.uid; renderStage(); } },
        h('div', { class: 'paper' },
          h('canvas', { 'data-slate': this.board(p.uid), 'data-slate2': this.board(p.uid, true) }),
          this.stamps(p.uid),
          (S.room.boards[this.board(p.uid)] || []).length ? '' : h('span', { class: 'empty' }, T('js_notstarted'))),
        h('div', { class: 'who' }, this.avatar(p, 26), h('span', { class: 'nm' }, this.label(p)), this.status(p.uid)));
    }));
    if (!n) grid.append(h('p', { class: 'lm-muted' }, T('js_studentboardsappearhereas')));
    host.replaceChildren(grid);
    requestAnimationFrame(() => this.refresh());
  },
  mountFocus(host, tools) {
    const sl = this.sl;
    const list = this.students();
    const i = list.findIndex((p) => p.uid === this.focus);
    const p = list[i];
    if (!p) {
      this.focus = null;
      return this.mountGrid(host, tools);
    }
    let wrap = host.querySelector('.lm-slide-wrap.slate');
    if (!wrap || wrap.dataset.uid !== p.uid) {
      wrap = h('div', { class: 'lm-slide-wrap slate', 'data-uid': p.uid }, h('canvas', { class: 'lm-slide', 'data-slate': this.board(p.uid) }));
      host.replaceChildren(wrap);
      Board.unmount();
    }
    this.fit(host, wrap);
    wrap.querySelectorAll('.lm-stamps').forEach((x) => x.remove());
    wrap.append(this.stamps(p.uid));
    const go = (d) => { const q = list[(i + d + list.length) % list.length]; this.focus = q.uid; renderStage(); };
    Board.palette = MARK_PALETTE;
    if (!MARK_PALETTE.includes(S.boardTool.color)) S.boardTool.color = MARK_PALETTE[0];
    Board.stampTools = ['tick', 'cross', 'star', 'smile', 'question', 'great', 'nearly'];
    Board.noClear = true;
    Board.onStamp = (k, x, y) => send({ t: 'slates', op: 'stamp', uid: p.uid, k, x, y });
    Board.extra = [
      h('div', { class: 'lm-toolgroup' },
        h('button', { class: 'lm-tool txt ok' + (this.mark(p.uid).status === 'correct' ? ' on' : ''), onclick: () => send({ t: 'slates', op: 'mark', uid: p.uid, status: this.mark(p.uid).status === 'correct' ? null : 'correct' }) }, icon('check'), T('js_correct')),
        h('button', { class: 'lm-tool txt amber' + (this.mark(p.uid).status === 'try' ? ' on' : ''), onclick: () => send({ t: 'slates', op: 'mark', uid: p.uid, status: this.mark(p.uid).status === 'try' ? null : 'try' }) }, icon('undo'), T('js_haveanothergo')),
        h('button', { class: 'lm-tool', title: T('js_removelaststamp'), 'aria-label': T('js_removelaststamp'), onclick: () => send({ t: 'slates', op: 'unstamp', uid: p.uid }) }, icon('trash'))),
      h('button', { class: 'lm-tool txt' + (sl.show === p.uid ? ' on' : ''), onclick: () => send({ t: 'slates', op: 'show', uid: sl.show === p.uid ? null : p.uid }) }, icon('present'), sl.show === p.uid ? T('js_stopshowing') : T('js_showtoclass')),
    ];
    // The way back to the grid stays in the toolbar however often the toolbar redraws.
    Board.lead = [h('div', { class: 'lm-toolgroup' },
      h('button', { class: 'lm-tool txt', onclick: () => { this.focus = null; renderStage(); } }, icon('grid'), T('js_allboards')),
      h('button', { class: 'lm-tool', title: T('js_previousstudent'), 'aria-label': T('js_previousstudent'), onclick: () => go(-1) }, icon('back')),
      h('span', { class: 'lm-slate-who' }, this.avatar(p, 24), this.label(p)),
      h('button', { class: 'lm-tool', title: T('js_nextstudent'), 'aria-label': T('js_nextstudent'), onclick: () => go(1) }, icon('next')))];
    Board.mount(host, null, this.board(p.uid, true), 16 / 9, wrap);
    Board.tools(tools);
    requestAnimationFrame(() => { this.refresh(); Board.resize(); });
  },
  mountMine(host, tools) {
    const sl = this.sl;
    const me2 = me();
    Board.palette = BOARD_PALETTE;
    if (!BOARD_PALETTE.includes(S.boardTool.color)) S.boardTool.color = BOARD_PALETTE[0];
    Board.drawCheck = () => sl.active;
    Board.afterDraw = () => this.changed();
    Board.lead = null;
    Board.extra = [
      h('label', { class: 'lm-switchrow lm-anon', title: T('js_hideyournameandpictureonyour') },
        h('span', {}, T('js_hidemyname')), h('input', { type: 'checkbox', checked: !!(me2 && me2.anon), onchange: (e) => { lsSet('anon', e.target.checked ? '1' : '0'); send({ t: 'slateanon', on: e.target.checked }); } }), h('span', { class: 'sw' })),
    ];
    const id = this.board(ME.uid);
    Board.mount(host, tools, id, 16 / 9);
    const wrap = Board.canvas.parentNode;
    if (!wrap.querySelector('canvas.marks')) {
      wrap.append(h('canvas', { class: 'marks', 'data-slate': this.board(ME.uid, true) }));
    }
    wrap.querySelectorAll('.lm-stamps, .lm-slate-head, .lm-mark-badge').forEach((x) => x.remove());
    wrap.append(this.stamps(ME.uid));
    tools.prepend(h('span', { class: 'lm-slate-prompt', title: T('js_onlyyouandyourteachercanseeyour') }, icon('pen'), sl.prompt || T('js_yourboard')),
      this.status(ME.uid, true) || '', sl.active ? '' : h('span', { class: 'lm-viewonly' }, T('js_boardsareclosed')));
    requestAnimationFrame(() => this.refresh());
  },
  mountShown(host, tools, p) {
    Board.unmount();
    tools.replaceChildren(h('span', { class: 'lm-slate-prompt' }, icon('present'), T('js_yourteacherisshowingsboard', this.label(p))));
    const wrap = h('div', { class: 'lm-slide-wrap slate' },
      h('canvas', { class: 'lm-slide', 'data-slate': this.board(p.uid), 'data-slate2': this.board(p.uid, true) }),
      this.stamps(p.uid),
      h('div', { class: 'who float' }, this.avatar(p, 28), h('span', { class: 'nm' }, this.label(p)), this.status(p.uid)));
    host.replaceChildren(wrap);
    this.fit(host, wrap);
    requestAnimationFrame(() => this.refresh());
  },
};
window.addEventListener('resize', () => S.room && S.room.stage === 'slates' && renderStage());

// ------------------------------------------------------------------ presentation (PDF / image), rendered locally
// Fit a slide, picture or PDF page inside the stage, below the toolbar, at its own shape. CSS does the maths
// (container units), so it stays right when the toolbar appears, the window resizes or the side panel opens.
function fitSlide(wrap, ratio) {
  const r = Math.max(.2, Math.min(5, ratio || 16 / 9));
  Object.assign(wrap.style, { width: `min(100cqw, calc(100cqh * ${r.toFixed(4)}))`, height: 'auto', aspectRatio: String(r.toFixed(4)), maxHeight: '100cqh' });
}

const Slides = {
  pdfjs: null, docs: new Map(), renderedKey: null,
  canPresent() {
    return isMod() || !!pol().present;
  },
  async lib() {
    if (!this.pdfjs) {
      this.pdfjs = await import(C.pdfjs + 'pdf.min.js');
      this.pdfjs.GlobalWorkerOptions.workerSrc = C.pdfjs + 'pdf.worker.min.js';
    }
    return this.pdfjs;
  },
  async fetchFile(key) {
    const r = await fetch(`${W}/files/get?key=${encodeURIComponent(key)}`, { headers: { Authorization: 'Bearer ' + C.token } });
    if (!r.ok) throw new Error(T('js_couldnotloadslides'));
    return r.arrayBuffer();
  },
  async doc(pres) {
    if (!this.docs.has(pres.key)) {
      this.docs.set(pres.key, (async () => {
        const data = await this.fetchFile(pres.key);
        if (pres.type === 'image') return { image: URL.createObjectURL(new Blob([data])) };
        if (pres.type === 'show') return { show: this.showUrl(new TextDecoder().decode(data)) };
        const lib = await this.lib();
        return { pdf: await lib.getDocument({ data }).promise };
      })());
    }
    return this.docs.get(pres.key);
  },
  pick() {
    const input = h('input', { type: 'file', accept: '.pptx,.ppt,.pps,.ppsx,.pptm,.odp,.key,.docx,.doc,.odt,.rtf,.txt,.xlsx,.xls,.ods,.csv,application/pdf,image/png,image/jpeg,image/webp,image/gif' });
    input.onchange = () => input.files[0] && this.upload(input.files[0]);
    input.click();
  },
  async upload(file) {
    if (file.size > 50 * 1024 * 1024) return toast(T('js_slidesmustbeunder50mbtipexport'));
    let showType = null;
    let showPages = 1;
    if (/\.(pptx?|ppsx?|pptm|odp|key|docx?|odt|rtf|txt|xlsx?|ods|csv)$/i.test(file.name)) {
      // PowerPoint, Word and Excel: Moodle converts them (PowerPoint keeps animations and transitions when the
      // server has LibreOffice).
      if (!C.slidesUrl) return toast(T('js_onlyteacherscanuploadoffice'));
      const isShow = /\.(pptx?|ppsx?|pptm|odp|key)$/i.test(file.name);
      toast(T('js_preparing', file.name) + (isShow ? ' ' + T('js_animationsandtransitions') : ''), 8000);
      try {
        const fd = new FormData();
        fd.append('file', file);
        fd.append('sesskey', C.sesskey);
        const r = await fetch(C.slidesUrl, { method: 'POST', body: fd, credentials: 'same-origin' });
        if (!r.ok) throw new Error((await r.json().catch(() => ({}))).error || T('js_conversionfailed'));
        showType = r.headers.get('X-LiveLab-Type') === 'show' ? 'show' : 'pdf';
        showPages = parseInt(r.headers.get('X-LiveLab-Pages') || '1', 10) || 1;
        const base = file.name.replace(/\.[^.]+$/, '');
        file = new File([await r.blob()], base + (showType === 'show' ? '.svg' : '.pdf'), { type: showType === 'show' ? 'image/svg+xml' : 'application/pdf' });
      } catch (e) {
        return toast('⚠️ ' + e.message);
      }
    }
    // Pictures: phone photos are often 12 megapixels and 5-10 MB. Everyone would download and decode that, which
    // makes the class lag. Shrink to at most 2560 px (sharper than any screen shows it) before uploading.
    if (!showType && /^image\/(jpeg|png|webp|heic|heif|bmp)$/.test(file.type)) file = await this.shrinkImage(file);
    toast(T('js_uploading', file.name));
    try {
      const r = await fetch(`${W}/files/upload?name=${encodeURIComponent(file.name)}`, {
        method: 'POST', headers: { Authorization: 'Bearer ' + C.token, 'Content-Type': file.type }, body: file,
      });
      const j = await r.json();
      if (!r.ok) throw new Error(j.error || T('js_uploadfailed'));
      let pages = showType === 'show' ? showPages : 1;
      const type = showType === 'show' ? 'show' : file.type === 'application/pdf' ? 'pdf' : 'image';
      if (type === 'pdf') {
        const lib = await this.lib();
        const pdf = await lib.getDocument({ data: await file.arrayBuffer() }).promise;
        pages = pdf.numPages;
        this.docs.set(j.key, Promise.resolve({ pdf }));
      }
      send({ t: 'pres', key: j.key, name: file.name.replace(/\.[^.]+$/, ''), pages, type });
    } catch (e) {
      toast('⚠️ ' + e.message + (file.type.includes('presentation') ? ' (Save PowerPoint/Keynote as PDF first.)' : ''));
    }
  },
  async shrinkImage(file) {
    try {
      const bmp = await createImageBitmap(file);
      const max = 2560;
      const sc = Math.min(1, max / Math.max(bmp.width, bmp.height));
      // Already small and light: send as it is.
      if (sc === 1 && file.size < 1.5 * 1024 * 1024) { bmp.close && bmp.close(); return file; }
      const c = h('canvas', { width: Math.round(bmp.width * sc), height: Math.round(bmp.height * sc) });
      const x = c.getContext('2d');
      x.fillStyle = '#fff'; // transparent PNGs show on white, like a slide
      x.fillRect(0, 0, c.width, c.height);
      x.drawImage(bmp, 0, 0, c.width, c.height);
      bmp.close && bmp.close();
      const blob = await new Promise((ok) => c.toBlob(ok, 'image/jpeg', 0.86));
      if (!blob || blob.size >= file.size) return file;
      return new File([blob], file.name.replace(/\.[^.]+$/, '') + '.jpg', { type: 'image/jpeg' });
    } catch (e) {
      return file;
    }
  },
  go(delta) {
    const p = S.room.pres;
    if (!p || !this.canPresent()) return;
    if (p.type === 'show') {
      // The presenter's slide show plays the next animation or transition, then reports where it is.
      if (this.show && this.show.frame) this.show.frame.contentWindow.postMessage({ lv: 1, cmd: delta > 0 ? 'next' : 'prev' }, '*');
      return;
    }
    const page = Math.max(1, Math.min(p.pages, p.page + delta));
    if (page !== p.page) {
      p.page = page;
      send({ t: 'page', page });
      renderStage();
    }
  },
  async mount(host, tools) {
    const p = S.room.pres;
    if (!p) return;
    const key = `${p.key}#${p.page}`;
    let wrap = host.querySelector('.lm-slide-wrap');
    if (!wrap) {
      wrap = h('div', { class: 'lm-slide-wrap' });
      host.replaceChildren(wrap);
    }
    Object.assign(Board, { palette: null, stampTools: null, onStamp: null, drawCheck: null, afterDraw: null, noClear: false });
    const nav = [
      h('span', { class: 'lm-pres-name' }, p.name),
      h('div', { class: 'lm-toolgroup pager' },
        this.canPresent() ? h('button', { class: 'lm-tool', title: T('js_previousslide'), 'aria-label': T('js_previousslide'), onclick: () => this.go(-1), disabled: p.page <= 1 }, icon('back')) : '',
        h('span', { class: 'pg' }, `${p.page} / ${p.pages}`),
        this.canPresent() ? h('button', { class: 'lm-tool', title: T('js_nextslide'), 'aria-label': T('js_nextslide'), onclick: () => this.go(1), disabled: p.type !== 'show' && p.page >= p.pages }, icon('next')) : ''),
      this.canPresent() ? h('button', { class: 'lm-tool', title: T('js_stoppresenting'), 'aria-label': T('js_stoppresenting'), onclick: () => send({ t: 'pres', clear: true }) }, icon('x')) : '',
    ];
    Board.lead = null;
    Board.extra = nav;
    if (this.renderedKey === key && wrap.querySelector('.lm-slide')) {
      Board.mount(host, tools, `p:${p.key}:${p.page}`, 16 / 9, wrap);
      return;
    }
    this.renderedKey = key;
    try {
      const d = await this.doc(p);
      if (S.room.pres !== p || `${p.key}#${p.page}` !== key) return;
      const r = host.getBoundingClientRect();
      let el;
      if (d.show) {
        const ratio = 16 / 9;
        const w = Math.min(r.width, r.height * ratio);
        fitSlide(wrap, ratio);
        if (!this.show || this.show.key !== p.key || !this.show.frame.isConnected) {
          // Sandboxed: the slide show runs its own script but cannot reach this page, the class or anyone's sign-in.
          const frame = h('iframe', { class: 'lm-slide lm-show', sandbox: 'allow-scripts', src: d.show, title: p.name, tabindex: '-1' });
          this.show = { key: p.key, frame, ready: false, slide: 0, step: 0 };
        }
        el = this.show.frame;
        if (el.parentNode !== wrap) wrap.replaceChildren(el);
        Board.unmount();
        Board.mount(host, tools, `p:${p.key}:${p.page}`, 16 / 9, wrap);
        this.showGoto(false);
        return;
      }
      if (d.image) {
        el = h('img', { class: 'lm-slide', src: d.image, alt: p.name, decoding: 'async' });
        await el.decode().catch(() => new Promise((res) => { el.onload = res; el.onerror = res; }));
        const ratio = el.naturalWidth / el.naturalHeight || 16 / 9;
        const w = Math.min(r.width, r.height * ratio);
        fitSlide(wrap, ratio);
      } else {
        const page = await d.pdf.getPage(p.page);
        const vp1 = page.getViewport({ scale: 1 });
        const ratio = vp1.width / vp1.height;
        const w = Math.min(r.width, r.height * ratio);
        const scale = (w / vp1.width) * (window.devicePixelRatio || 1);
        const vp = page.getViewport({ scale });
        el = h('canvas', { class: 'lm-slide', width: vp.width, height: vp.height });
        await page.render({ canvasContext: el.getContext('2d'), viewport: vp }).promise;
        if (this.canPresent() && this.lastCtx !== key) {
          // Share the slide's words so captions spell jargon correctly and translations use the right terms.
          this.lastCtx = key;
          page.getTextContent().then((tc) => send({ t: 'slidectx', text: tc.items.map((i) => i.str).join(' ').slice(0, 1200) })).catch(() => {});
        }
        fitSlide(wrap, ratio);
      }
      wrap.replaceChildren(el);
      Board.unmount();
      Board.mount(host, tools, `p:${p.key}:${p.page}`, 16 / 9, wrap);
    } catch (e) {
      host.replaceChildren(h('p', { class: 'lm-muted' }, (T('js_couldnotshowslides') + ' ') + e.message));
    }
  },
};
// Animated PowerPoint shows (LibreOffice presentation engine). A small bridge lets the room drive the show and keep
// everyone on the same slide and animation step.
Slides.bridge = `<script type="text/ecmascript"><![CDATA[
(function () {
  function txt() { try { return theMetaDoc.aMetaSlideSet[nCurSlide].slideElement.textContent.replace(/\\s+/g, ' ').trim().slice(0, 1200); } catch (e) { return ''; } }
  // Report once any slide transition has finished, so the slide number is the new one.
  function after(kind) { var t0 = Date.now(); (function w() { var busy = false; try { busy = aSlideShow.isTransitionPlaying(); } catch (e) {} if (busy && Date.now() - t0 < 4000) setTimeout(w, 50); else st(kind); })(); }
  function st(kind) { try { parent.postMessage({ lv: 1, kind: kind, slide: nCurSlide, step: aSlideShow.nCurrentEffect || 0, pages: theMetaDoc.nNumberOfSlides, text: txt() }, '*'); } catch (e) {} }
  function quiet(fn) { try { fn(); } catch (e) {} }
  window.addEventListener('message', function (e) {
    var d = e.data || {}; if (!d.lv) return;
    if (d.cmd === 'next') { quiet(function () { dispatchEffects(1); }); setTimeout(function () { after('moved'); }, 30); }
    else if (d.cmd === 'prev') { quiet(function () { dispatchEffects(-1); }); setTimeout(function () { after('moved'); }, 30); }
    else if (d.cmd === 'goto') {
      quiet(function () {
        var cur = nCurSlide, curStep = aSlideShow.nCurrentEffect || 0;
        if (d.animate && d.slide === cur && d.step === curStep + 1) { aSlideShow.nextEffect(); }
        else if (d.animate && d.slide === cur + 1 && d.step === 0) { switchSlide(1, false); }
        else if (d.slide !== cur || d.step !== curStep) {
          aSlideShow.displaySlide(d.slide, true);
          for (var i = 0; i < d.step; i++) { aSlideShow.nextEffect(); aSlideShow.skipAllPlayingEffects(); }
        }
      });
      setTimeout(function () { after('synced'); }, 30);
    }
  });
  window.addEventListener('load', function () { setTimeout(function () { st('ready'); }, 400); });
})();
]]></script>`;
Slides.showUrl = function (svg) {
  const i = svg.lastIndexOf('</svg>');
  const out = i > 0 ? svg.slice(0, i) + this.bridge + svg.slice(i) : svg;
  return URL.createObjectURL(new Blob([out], { type: 'image/svg+xml' }));
};
Slides.showGoto = function (animate) {
  const p = S.room && S.room.pres;
  const sh = this.show;
  if (!p || !sh || !sh.ready || sh.key !== p.key) return;
  sh.frame.contentWindow.postMessage({ lv: 1, cmd: 'goto', slide: (p.page || 1) - 1, step: p.step | 0, animate }, '*');
};
window.addEventListener('message', (e) => {
  const d = e.data || {};
  const sh = Slides.show;
  if (!d.lv || !d.kind || !sh || !sh.frame || e.source !== sh.frame.contentWindow) return;
  sh.slide = d.slide;
  sh.step = d.step;
  if (d.kind === 'ready') { sh.ready = true; Slides.showGoto(false); return; }
  const p = S.room && S.room.pres;
  if (d.kind === 'moved' && p && p.key === sh.key && Slides.canPresent()) {
    p.page = d.slide + 1;
    p.step = d.step;
    send({ t: 'page', page: p.page, step: p.step });
    if (d.text && Slides.lastCtx !== p.key + '#' + p.page) { Slides.lastCtx = p.key + '#' + p.page; send({ t: 'slidectx', text: d.text }); }
    renderStage();
  }
});

document.addEventListener('keydown', (e) => {
  if (!S.room || S.room.stage !== 'pres' || /INPUT|TEXTAREA|SELECT/.test(document.activeElement.tagName)) return;
  if (e.key === 'ArrowRight' || e.key === 'PageDown') Slides.go(1);
  if (e.key === 'ArrowLeft' || e.key === 'PageUp') Slides.go(-1);
});
window.addEventListener('resize', () => {
  if (S.room && S.room.stage === 'pres') {
    Slides.renderedKey = null;
    renderStage();
  }
});

// ------------------------------------------------------------------ captions, translation and spoken translation
// Pipeline (why it reads well): live words appear instantly from the browser's recognizer; each finished phrase is
// re-transcribed by Whisper on the server (primed with key terms + the slide), then translated as a whole sentence
// by an AI model with the previous lines as context. Lines are only ever appended — no flicker.
const CC = {
  prefs: (() => {
    let p = null;
    try { p = JSON.parse(lsGet('cc') || 'null'); } catch (e) { /* ignore */ }
    const sug = suggested()[0];
    return Object.assign({ speak: sug ? sug.code : 'en-AU', show: '', voice: false, original: true }, p || {});
  })(),
  save() {
    lsSet('cc', JSON.stringify(this.prefs));
    // show '' = "Original language": the server sends no translations to this person.
    send({ t: 'ccprefs', on: S.ccOn, show: this.prefs.show || '' });
  },
  need: false, // someone in my room reads captions → I should upload my speech
  serverAsr: true, // flips off if the server can't recognise (then browser finals are used)
  lines: [], // committed: {id, cid, name, text, original, translated, ts}
  live: new Map(), // cid -> {name, text, ts}
  history: [],
  showLang() {
    return this.prefs.show || this.prefs.speak;
  },
  wantsTranslation(lang) {
    return !!this.prefs.show && langKey(this.prefs.show) !== langKey(lang);
  },
  onCaption(m) {
    // The language each person speaks, for "Hear only the translated voice". Only finished lines count (they carry
    // the language the server detected from the speech).
    if (m.final && m.lang && m.cid !== S.cid && !m.translated && speakerLang.get(m.cid) !== m.lang) {
      speakerLang.set(m.cid, m.lang);
      const el = audioEls.get(m.cid);
      if (el) el.volume = origVolume(m.cid, false);
    }
    if (!m.final) {
      // Don't show half sentences in another language. The speaker's own language setting can be wrong (a guest
      // whose browser says English but who speaks Spanish), so the language detected from their speech counts too.
      if (this.wantsTranslation(m.lang) || this.wantsTranslation(speakerLang.get(m.cid) || m.lang)) {
        this.live.set(m.cid, { name: m.name, text: '…', ts: Date.now() });
      } else {
        this.live.set(m.cid, { name: m.name, text: m.text, ts: Date.now() });
      }
      return this.render();
    }
    this.live.delete(m.cid);
    if (m.translated) {
      // "Original language" chosen: keep captions exactly as spoken, and stop showing the line as waiting.
      if (!this.prefs.show) {
        const pendingLine = this.lines.find((l) => l.id === m.id) || this.history.find((l) => l.id === m.id);
        if (pendingLine) pendingLine.pending = false;
        return this.render();
      }
      // Replace the original line we showed while waiting for the translation.
      // Update the original line in place, wherever it is. A late translation of an older line must never pull the
      // bubble back to a speaker who has already finished (that made captions jump between people).
      const line = this.lines.find((l) => l.id === m.id) || this.history.find((l) => l.id === m.id);
      const alreadyTranslatedLocally = !!(line && line.spoken);
      if (line) Object.assign(line, { text: m.text, original: line.original || m.original, translated: true, pending: false, untranslated: false });
      else this.push({ id: m.id, cid: m.cid, name: m.name, text: m.text, original: m.original, translated: true });
      if (!alreadyTranslatedLocally) { if (line) line.spoken = true; Voice.say(m.text, this.showLang(), m.cid); }
    } else {
      const pending = this.wantsTranslation(m.lang);
      this.push({ id: m.id, cid: m.cid, name: m.name, text: m.text, original: null, translated: false, pending, lang: m.lang });
      if (pending) Local.translate(m, this);
    }
    this.render();
  },
  push(line) {
    line.ts = Date.now();
    this.lines.push(line);
    if (this.lines.length > 3) this.lines.shift();
    this.history.push(line);
    if (this.history.length > 500) this.history.shift();
  },
  clear() {
    this.lines = [];
    this.live.clear();
    this.slots = [];
    const box = $('#lm-captions');
    if (box) box.replaceChildren();
    this.render();
  },
  // Captions: one bubble, for the person speaking now. When someone else starts talking, the same bubble switches
  // to them (name, colour, picture and words change in place). It is built once and then only its words change
  // (two text nodes: finished words and live words), so nothing is redrawn, re-animated or reordered.
  // If two people talk over each other, the bubble stays with the current speaker until they pause.
  slots: [], // {cid, name, parts: Map(id -> line), live, ts, el, done, now, orig, shown}
  slotFor(cid, name) {
    let s = this.slots.find((x) => x.cid === cid);
    if (s) return s;
    const box = $('#lm-captions');
    const fresh = () => {
      const t = { cid, name, parts: new Map(), live: '', ts: Date.now(), el: null, shown: false };
      t.done = document.createTextNode('');
      t.now = document.createTextNode('');
      t.av = h('span', { class: 'cav' });
      t.nm = h('b', {});
      t.orig = h('span', { class: 'orig' });
      t.el = h('div', { class: 'cap out' }, t.av, h('div', { class: 'cmain' }, t.nm,
        h('div', { class: 'cbody' }, h('div', { class: 'cin' }, h('span', { class: 't' }, t.done), h('span', { class: 't live' }, t.now))), t.orig));
      if (box) box.append(t.el);
      return t;
    };
    if (!this.slots.length) {
      s = fresh();
      this.slots.push(s);
    } else {
      s = this.slots[0];
      // Someone is still talking: wait for a short pause before handing the bubble over.
      // Also wait (up to 3 s) for the translation of their last sentence, so it is read before the bubble moves on.
      if (s.shown && s.cid !== cid) {
        const lastPart = [...s.parts.values()].pop();
        if (Date.now() - (s.spoke || 0) < 700) return null;
        if (Date.now() - (s.changed || 0) < 1500) return null; // let people read a sentence (or its translation) that just appeared
        if (lastPart && lastPart.pending && Date.now() - lastPart.ts < 3000) return null;
      }
      Object.assign(s, { cid, name, parts: new Map(), live: '', ts: Date.now(), spoke: 0 });
      s.done.data = '';
      s.now.data = '';
    }
    this.dress(s);
    return s;
  },
  // Start the bubble again (empty) for the same speaker: used after a pause.
  fresh(s) {
    s.parts = new Map();
    s.done.data = '';
    s.now.data = '';
    s.el.classList.remove('fresh');
    void s.el.offsetWidth; // restart the little "new caption" animation
    s.el.classList.add('fresh');
  },
  dress(s) {
    const p = S.participants.get(s.cid) || (s.cid === S.cid ? { name: ME.name, pic: ME.pic } : { name: s.name });
    const col = capColor(s.cid, s.name);
    s.el.style.setProperty('--cc', col);
    s.nm.textContent = s.cid === S.cid ? T('js_you') : (p.name || s.name);
    const pic = realPic(p.pic) ? p.pic : '';
    if (s.av.dataset.pic !== pic || s.av.dataset.col !== col) {
      s.av.dataset.pic = pic;
      s.av.dataset.col = col;
      s.av.replaceChildren(pic ? h('img', { src: pic, alt: '' }) : document.createTextNode(initials(s.name)));
      s.av.style.background = pic ? 'transparent' : col;
    }
  },
  render() {
    const box = $('#lm-captions');
    if (!box) return;
    const now = Date.now();
    // Your own words are never shown to you (you know what you said); everyone else sees them.
    for (const l of this.lines) {
      if (l.slotted || l.cid === S.cid || now - l.ts > 10000) continue;
      const s = this.slotFor(l.cid, l.name);
      if (!s) continue;
      // After a pause of a few seconds, the next words start a fresh caption instead of being added to old ones.
      if (s.parts.size && l.ts - (s.spoke || 0) > PAUSE_MS) this.fresh(s);
      s.parts.set(l.id, l);
      if (s.parts.size > 4) s.parts.delete(s.parts.keys().next().value);
      s.ts = Math.max(s.ts, l.ts);
      s.spoke = Math.max(s.spoke || 0, l.ts);
      l.slotted = true;
    }
    for (const [cid, l] of this.live) {
      if (cid === S.cid || now - l.ts > 6000 || !l.text) continue;
      const s = this.slotFor(cid, l.name);
      if (!s) continue;
      if (s.parts.size && !s.live && l.ts - (s.spoke || 0) > PAUSE_MS) this.fresh(s);
      if (s.live !== l.text) s.spoke = now;
      s.live = l.text;
      s.ts = Math.max(s.ts, l.ts);
    }
    for (const s of this.slots) {
      const lv = this.live.get(s.cid);
      if (!lv || now - lv.ts > 6000) s.live = '';
      // Finished words: the last few sentences, kept short so the bubble stays two or three lines.
      // Only lines in your own language are shown: a line waiting for its translation shows "…", and a line whose
      // translation never arrives is left out, so the speaker's language never appears when you chose a translation.
      let done = [...s.parts.values()].filter((l) => !l.pending && !l.untranslated).map((l) => l.text).join(' ');
      if (done.length > 260) done = '…' + done.slice(done.length - 260).replace(/^\S*\s/, '');
      const waiting = [...s.parts.values()].some((l) => l.pending);
      const live = s.live ? (done ? ' ' : '') + s.live : waiting ? (done ? ' ' : '') + '…' : '';
      if (s.done.data !== done) { s.done.data = done; s.changed = now; }
      if (s.now.data !== live) s.now.data = live;
      // Words start at the top; once they fill two lines the newest line stays at the bottom (like a teleprompter).
      const body = s.done.parentNode.parentNode.parentNode;
      const full = body.firstChild.offsetHeight > body.clientHeight + 1;
      if (body.classList.contains('full') !== full) body.classList.toggle('full', full);
      const last = [...s.parts.values()].pop();
      // One clean line in your language: the original is not repeated under the translation.
      const orig = '';
      if (s.orig.textContent !== orig) s.orig.textContent = orig;
      const pending = !!(last && last.pending);
      const typing = (s.live === '…' || waiting) && !done;
      if (s.el.classList.contains('typing') !== typing) s.el.classList.toggle('typing', typing);
      if (s.el.classList.contains('pending') !== pending) s.el.classList.toggle('pending', pending);
      // Fade out after 14 s of silence; fade back in place when they speak again (no rebuild, no jump).
      const show = (done || live || pending) && now - s.ts < 14000;
      if (s.shown !== !!show) {
        s.shown = !!show;
        s.el.classList.toggle('out', !show);
        if (show) this.dress(s);
      }
    }
    box.hidden = !S.ccOn || !this.slots.some((s) => s.shown);
  },
};
// A pause this long (ms) between someone's sentences starts a fresh caption.
const PAUSE_MS = 2500;
// Caption colours: bright, readable on dark, never red. Same person, same colour, all class.
const CAP_COLORS = ['#a46bff', '#3fa3ff', '#2fc46b', '#ff9f2e', '#ff5fb0', '#22c3c3', '#e2c227', '#8c9eff'];
const capColor = (cid, name) => CAP_COLORS[[...String(name || cid)].reduce((a, c) => (a * 31 + c.charCodeAt(0)) >>> 0, 7) % CAP_COLORS.length];
setInterval(() => CC.render(), 1000);

// On-device translation (Chrome/Edge desktop): shown at once, replaced by the server's translation when it arrives.
const Local = {
  cache: new Map(),
  async translate(m, cc) {
    // 27 Nov (faster captions): on Chrome/Edge desktop, translate on this computer straight away instead of
    // waiting 2.5 s, so the reader sees words at once. The server's translation (better context) replaces it
    // when it arrives. The spoken translation still waits up to 2.5 s for the server's version.
    const t0 = Date.now();
    const find = () => cc.lines.find((l) => l.id === m.id) || cc.history.find((l) => l.id === m.id);
    if (!('Translator' in self)) {
      await sleep(2500);
      const l0 = find();
      if (!l0 || l0.translated) return cc.render();
      return this.giveUp(l0, cc);
    }
    let line = find();
    if (!line || line.translated) return cc.render();
    try {
      const pair = { sourceLanguage: m.lang.split('-')[0], targetLanguage: cc.showLang().split('-')[0] };
      const key = pair.sourceLanguage + '>' + pair.targetLanguage;
      if (!this.cache.has(key)) this.cache.set(key, self.Translator.create(pair));
      const tr = await (await this.cache.get(key)).translate(m.text);
      line = find();
      if (!line || line.translated) return cc.render();
      Object.assign(line, { original: line.text, text: tr, translated: true, local: true, pending: false });
      cc.render();
      await sleep(Math.max(0, 2500 - (Date.now() - t0)));
      if (!line.spoken) { line.spoken = true; Voice.say(line.text, cc.showLang(), m.cid); }
    } catch (e) {
      return this.giveUp(line, cc);
    }
    cc.render();
  },
  // No translation yet: keep waiting for the server's (it can still arrive), but after 6 s stop showing "…".
  // The original is never shown to someone who asked for a translation.
  async giveUp(line, cc) {
    await sleep(3500);
    if (!line.translated) Object.assign(line, { pending: false, untranslated: true });
    cc.render();
  },
};

// Spoken translation: read translated lines aloud in the listener's language and turn the speaker down.
const Voice = {
  queue: 0,
  endAt: 0,
  // True while a translation is being read aloud here, and for a moment after (room echo, recogniser lag).
  speaking() { return this.queue > 0 || ('speechSynthesis' in window && speechSynthesis.speaking) || Date.now() - this.endAt < 700; },
  on() {
    // Only with a translation language chosen ("Original language" has nothing to read aloud).
    return S.ccOn && CC.prefs.voice && !!CC.prefs.show && 'speechSynthesis' in window;
  },
  // Throw away whatever the browser recogniser has half-heard (it may contain the translated voice); it restarts itself.
  flushRecog() {
    try { S.recog && S.recog.abort(); } catch (e) { /* ignore */ }
  },
  pick(lang) {
    const voices = speechSynthesis.getVoices();
    const exact = voices.filter((v) => v.lang.replace('_', '-').toLowerCase() === lang.toLowerCase());
    // Devices name some languages differently: Filipino voices can be "fil" or "tl" (Tagalog), Norwegian "nb" or "no".
    const ALIAS = { fil: ['fil', 'tl'], tl: ['tl', 'fil'], nb: ['nb', 'no'], no: ['no', 'nb'] };
    const bases = ALIAS[lang.split('-')[0].toLowerCase()] || [lang.split('-')[0].toLowerCase()];
    const base = voices.filter((v) => bases.includes(v.lang.replace('_', '-').split('-')[0].toLowerCase()));
    const rank = (v) => (/(natural|neural|premium|enhanced|google|online)/i.test(v.name) ? 0 : 1);
    return [...exact, ...base].sort((a, b) => rank(a) - rank(b))[0] || null;
  },
  say(text, lang, cid) {
    if (!this.on() || cid === S.cid || !text) return;
    if (this.queue > 2) speechSynthesis.cancel(), (this.queue = 0); // fell behind: jump to the newest line
    const u = new SpeechSynthesisUtterance(text);
    u.lang = lang;
    const v = this.pick(lang);
    if (v) u.voice = v;
    u.rate = this.queue ? 1.2 : 1.05;
    if (!this.queue) this.flushRecog();
    this.queue++;
    duck(cid, true);
    u.onend = u.onerror = () => {
      this.queue = Math.max(0, this.queue - 1);
      this.endAt = Date.now();
      if (!this.queue) this.flushRecog();
      if (!this.queue) setTimeout(() => !this.queue && duck(cid, false), 1200);
    };
    speechSynthesis.speak(u);
  },
};
// Speaker volume while translations are read aloud: turned down while a translation plays, or fully muted for
// speakers of another language when "Hear only the translated voice" is on.
const speakerLang = new Map(); // cid -> language they speak (from their captions)
function origVolume(cid, ducked) {
  const mine = CC.showLang().split('-')[0];
  const theirs = String(speakerLang.get(cid) || '').split('-')[0];
  if (Voice.on() && CC.prefs.muteOrig && theirs && theirs !== mine) return 0;
  return ducked ? 0.15 : 1;
}
function duck(cid, on) {
  const el = audioEls.get(cid);
  if (el) el.volume = origVolume(cid, on);
}
function applyOrigVolume() {
  for (const [cid, el] of audioEls) el.volume = origVolume(cid, false);
}

// Phrase detector: cuts my microphone into phrases at natural pauses and sends each one for accurate recognition.
// Same language for captions? Chinese counts as two: Simplified and Traditional (zh-TW, zh-HK) need converting.
function langKey(l) {
  l = String(l || '').toLowerCase();
  const b = l.split('-')[0];
  return b === 'zh' ? (/-(tw|hk|mo|hant)/.test(l) ? 'zh-hant' : 'zh-hans') : b;
}

const Phraser = {
  ctx: null, node: null, active: false, frames: [], pre: [], speaking: false, silence: 0, len: 0, floor: 0.004, queue: Promise.resolve(), seq: 0,
  fails: 0, retry: 0, offLang: '',
  async start() {
    if (this.active || !S.mic) return;
    this.active = true;
    try {
      this.ctx = new AudioContext({ sampleRate: 16000 });
      const code = 'class P extends AudioWorkletProcessor{process(i){if(i[0]&&i[0][0])this.port.postMessage(i[0][0].slice(0));return true}}registerProcessor("p",P)';
      await this.ctx.audioWorklet.addModule(URL.createObjectURL(new Blob([code], { type: 'text/javascript' })));
      const src = this.ctx.createMediaStreamSource(new MediaStream([S.mic]));
      this.node = new AudioWorkletNode(this.ctx, 'p');
      let acc = [];
      this.node.port.onmessage = (e) => {
        acc.push(e.data);
        if (acc.length >= 3) { // ~24 ms frames
          const f = new Float32Array(acc.reduce((n, a) => n + a.length, 0));
          let o = 0;
          for (const a of acc) { f.set(a, o); o += a.length; }
          acc = [];
          this.frame(f);
        }
      };
      src.connect(this.node);
    } catch (e) {
      console.warn('phraser', e);
      this.active = false;
      CC.serverAsr = false;
    }
  },
  stop() {
    this.active = false;
    try { this.ctx && this.ctx.close(); } catch (e) { /* ignore */ }
    this.ctx = null;
    this.frames = [];
    this.speaking = false;
  },
  frame(f) {
    let sum = 0;
    for (let i = 0; i < f.length; i++) sum += f[i] * f[i];
    const rms = Math.sqrt(sum / f.length);
    const ms = (f.length / 16000) * 1000;
    if (!S.micOn) rms > 0 && (this.speaking = false);
    // While the translated voice is playing on this computer, its sound must not be captioned as my speech.
    if (Voice.speaking()) { if (this.speaking) { this.frames = []; this.speaking = false; } return; }
    const voiced = S.micOn && rms > Math.max(0.012, this.floor * 3);
    if (!voiced) this.floor = this.floor * 0.98 + rms * 0.02;
    if (!this.speaking) {
      this.pre.push(f);
      if (this.pre.length > 12) this.pre.shift(); // ~300 ms pre-roll
      if (voiced) {
        this.speaking = true;
        this.frames = this.pre.slice();
        this.pre = [];
        this.len = 0;
        this.silence = 0;
      }
      return;
    }
    this.frames.push(f);
    this.len += ms;
    this.silence = voiced ? 0 : this.silence + ms;
    // End of phrase: a 650 ms pause, or a short breath once the phrase is over 5 s, or a 10 s cap (keeps captions close to the speech).
    // 27 Nov (faster captions): a 450 ms pause, a short breath once the phrase is over 3.5 s, or a 7 s cap.
    if (this.silence > 450 || (this.len > 3500 && this.silence > 200) || this.len > 7000) this.flush();
  },
  flush() {
    const frames = this.frames;
    this.frames = [];
    this.speaking = false;
    if (this.len - this.silence < 300) return; // a cough or a click (short answers like "Sí" still count)
    const wav = toWav(frames);
    const seg = String(++this.seq);
    this.queue = this.queue.then(() => this.upload(wav, seg)); // in order, one at a time
  },
  async upload(wav, seg) {
    try {
      const r = await fetch(`${W}/asr?lang=${encodeURIComponent(CC.prefs.speak)}&seg=${seg}&cid=${encodeURIComponent(S.cid || '')}`, {
        method: 'POST', headers: { Authorization: 'Bearer ' + C.token, 'Content-Type': 'audio/wav' }, body: wav, signal: AbortSignal.timeout ? AbortSignal.timeout(12000) : undefined,
      });
      if (r.status === 422) {
        // The server can't recognise this language (for example Zulu): use the browser's recogniser for it.
        this.offLang = CC.prefs.speak;
        this.off(0);
      } else if (r.status === 409 || r.status === 502 || r.status === 404) {
        this.failed();
      } else {
        this.fails = 0;
      }
    } catch (e) {
      this.failed(); // network blip: this phrase is lost
    }
  },
  failed() {
    // One bad phrase is not a reason to give up. After three in a row, use the browser's lines for a minute, then try again.
    if (++this.fails >= 3) this.off(60000);
  },
  off(ms) {
    CC.serverAsr = false; // fall back to the browser's own final lines
    this.fails = 0;
    this.stop();
    clearTimeout(this.retry);
    if (ms) this.retry = setTimeout(() => { CC.serverAsr = true; Recog.sync(); }, ms);
  },
};
function toWav(frames) {
  const n = frames.reduce((a, f) => a + f.length, 0);
  const buf = new ArrayBuffer(44 + n * 2);
  const v = new DataView(buf);
  const w = (o, s) => [...s].forEach((c, i) => v.setUint8(o + i, c.charCodeAt(0)));
  w(0, 'RIFF'); v.setUint32(4, 36 + n * 2, true); w(8, 'WAVE'); w(12, 'fmt ');
  v.setUint32(16, 16, true); v.setUint16(20, 1, true); v.setUint16(22, 1, true); v.setUint32(24, 16000, true);
  v.setUint32(28, 32000, true); v.setUint16(32, 2, true); v.setUint16(34, 16, true); w(36, 'data'); v.setUint32(40, n * 2, true);
  let o = 44;
  for (const f of frames) for (let i = 0; i < f.length; i++, o += 2) v.setInt16(o, Math.max(-1, Math.min(1, f[i])) * 0x7fff, true);
  return buf;
}

// Browser recognizer: instant interim words (and final lines if the server recognizer is unavailable).
const Recog = {
  sync() {
    const SR = window.SpeechRecognition || window.webkitSpeechRecognition;
    const speaking = (S.ccOn || CC.need) && S.micOn;
    // A new speaking language the server can recognise: switch server recognition back on.
    if (Phraser.offLang && Phraser.offLang !== CC.prefs.speak) { Phraser.offLang = ''; CC.serverAsr = true; }
    // Accurate server recognition while someone is reading captions.
    if (speaking && CC.serverAsr) Phraser.start();
    else Phraser.stop();
    const want = speaking && !!SR;
    if (want && !S.recog) {
      const r = new SR();
      r.continuous = true;
      r.interimResults = true;
      r.lang = CC.prefs.speak;
      let last = 0;
      r.onresult = (ev) => {
        for (let i = ev.resultIndex; i < ev.results.length; i++) {
          const res = ev.results[i];
          const text = res[0].transcript.trim();
          if (!text) continue;
          const final = res.isFinal && !CC.serverAsr;
          // Never caption the translated voice coming out of this computer's own speakers.
          if (Voice.speaking()) continue;
          if (final || Date.now() - last > 350) {
            last = Date.now();
            // With server recognition on, the server sends the real words; the browser only signals "speaking…".
            // (Mixing two recognisers' words in one caption is what jumbled captions.)
            send({ t: 'caption', text: CC.serverAsr ? '…' : text, final, lang: CC.prefs.speak });
            if (S.ccOn && !res.isFinal) CC.onCaption({ cid: S.cid, name: ME.name, text, lang: CC.prefs.speak, final: false });
          }
        }
      };
      r.onend = () => {
        if (S.recog === r) setTimeout(() => { try { r.start(); } catch (e) { /* already running */ } }, 250);
      };
      r.onerror = (e) => {
        if (e.error === 'not-allowed' || e.error === 'service-not-allowed' || e.error === 'language-not-supported') {
          S.recog = null;
        }
      };
      S.recog = r;
      try { r.start(); } catch (e) { /* ignore */ }
    } else if ((!want || (S.recog && S.recog.lang !== CC.prefs.speak)) && S.recog) {
      const r = S.recog;
      S.recog = null;
      try { r.stop(); } catch (e) { /* ignore */ }
      if (want) Recog.sync();
    }
  },
};
const Captions = {
  show: (cid, name, text, final) => CC.onCaption({ cid, name, text, final, lang: CC.prefs.speak }),
  clear: () => CC.clear(),
  sync: () => Recog.sync(),
  render: () => CC.render(),
};

function toggleCaptions(on = !S.ccOn) {
  const firstTime = on && !lsGet('cc');
  S.ccOn = on;
  CC.save();
  applyOrigVolume(); // captions off: nobody stays muted for a translation that is no longer read
  if (!on && 'speechSynthesis' in window) speechSynthesis.cancel();
  Recog.sync();
  CC.render();
  renderBar();
  if (firstTime && !LangPicker.el) LangPicker.open('show');
}

// ------------------------------------------------------------------ language picker: one question, one list
// Main question: "Which language do you want the class in?" → captions and (optionally) voice in that language.
// The microphone language is auto-detected and shown as a single small line, for the rare case it's wrong.
const LangPicker = {
  open(mode = 'show') {
    this.mode = mode; // 'show' (the main question) or 'speak' (microphone language)
    this.q = '';
    this.sheet = h('div', { class: 'lm-sheet', role: 'dialog', 'aria-modal': 'true', 'aria-labelledby': 'lm-sheet-title' });
    this.el = h('div', { class: 'lm-sheet-backdrop', onclick: (e) => e.target === this.el && this.close() }, this.sheet);
    this.el.addEventListener('keydown', (e) => e.key === 'Escape' && this.close());
    document.body.append(this.el);
    this.render();
    setTimeout(() => { const i = this.sheet.querySelector('input[type=search]'); if (i) i.focus(); }, 40);
  },
  close() {
    if (this.el) this.el.remove();
    this.el = null;
  },
  pick(code) {
    if (this.mode === 'speak') {
      CC.prefs.speak = code;
      this.mode = 'show';
    } else {
      CC.prefs.show = code;
      if (code && 'Translator' in self) {
        // On-device translation packs (Chrome/Edge desktop) download after a click: start it now.
        self.Translator.create({ sourceLanguage: 'en', targetLanguage: code.split('-')[0] }).catch(() => {});
      }
    }
    if (!S.ccOn) S.ccOn = true;
    CC.save();
    applyOrigVolume();
    Recog.sync();
    renderBar();
    this.q = '';
    this.render();
  },
  groups(current) {
    const row = (l) => h('button', { class: 'lm-lang' + (l.code === current ? ' on' : ''), role: 'option', 'aria-selected': String(l.code === current), onclick: () => this.pick(l.code) },
      h('span', { class: 'flag', 'aria-hidden': 'true' }, l.flag || l.cc),
      h('span', { class: 'nm' }, h('span', { class: 'n1' }, l.name, h('span', { class: 'ct' }, l.country)), l.native !== l.name ? h('span', { class: 'n2' }, l.native) : ''),
      l.code === current ? h('span', { class: 'tick' }, icon('check')) : '');
    const out = [];
    if (!this.q) {
      const sug = suggested();
      if (sug.length) out.push(h('div', { class: 'grp' }, h('h5', {}, T('js_suggested')), ...sug.map(row)));
    }
    const list = searchLangs(this.q);
    for (const r of REGIONS) {
      const items = list.filter((l) => l.region === r);
      if (items.length) out.push(h('div', { class: 'grp' }, h('h5', {}, r), ...items.map(row)));
    }
    if (!list.length) out.push(h('p', { class: 'empty' }, T('js_nothingmatchestrythelanguagein', this.q)));
    return out;
  },
  render() {
    const p = CC.prefs;
    const speakMode = this.mode === 'speak';
    const current = speakMode ? p.speak : p.show;
    const chosen = p.show ? findLang(p.show) : null;
    const chosenName = chosen ? chosen.name.replace(/ \(.*\)$/, '') : null;
    const listEl = h('div', { class: 'lm-lang-list', role: 'listbox', 'aria-label': speakMode ? T('js_microphonelanguage') : T('js_classlanguage'), onkeydown: (e) => {
      const all = [...this.sheet.querySelectorAll('.lm-lang')];
      const i = all.indexOf(document.activeElement);
      if (e.key === 'ArrowDown' && i < all.length - 1) { e.preventDefault(); all[i + 1].focus(); }
      if (e.key === 'ArrowUp') { e.preventDefault(); (i > 0 ? all[i - 1] : this.sheet.querySelector('input[type=search]')).focus(); }
    } });
    const fill = () => listEl.replaceChildren(
      !speakMode && !this.q ? h('button', { class: 'lm-lang same' + (!p.show ? ' on' : ''), onclick: () => this.pick('') },
        h('span', { class: 'flag' }, icon('cc')), h('span', { class: 'nm' }, h('span', { class: 'n1' }, T('js_originallanguage')), h('span', { class: 'n2' }, T('js_captionsexactlyasspokenno'))),
        !p.show ? h('span', { class: 'tick' }, icon('check')) : '') : '',
      ...this.groups(current));
    fill();
    const input = h('input', { type: 'search', value: this.q, placeholder: T('js_typealanguageorcountryegthai'),
      'aria-label': T('js_searchlanguagesandcountries'), autocomplete: 'off',
      oninput: (e) => { this.q = e.target.value; fill(); },
      onkeydown: (e) => {
        if (e.key === 'Enter') { const f = searchLangs(this.q)[0]; if (f) this.pick(f.code); }
        if (e.key === 'ArrowDown') { e.preventDefault(); const b = listEl.querySelector('.lm-lang'); if (b) b.focus(); }
      } });
    const toggle = (on, title, sub, fn, disabled) => h('button', { class: 'lm-bigtoggle' + (on ? ' on' : ''), 'aria-pressed': String(on), disabled, onclick: fn },
      h('span', { class: 'ic' }, icon(title.startsWith(T('js_hearonly')) ? 'micOff' : title.startsWith(T('js_hear')) ? 'volume' : 'cc')),
      h('span', { class: 'tx' }, h('b', {}, title), h('small', {}, sub)),
      h('span', { class: 'state' }, on ? T('js_on') : T('js_off')));
    this.sheet.replaceChildren(
      h('header', {},
        speakMode ? h('button', { class: 'lm-icon-btn', 'aria-label': T('js_back'), onclick: () => { this.mode = 'show'; this.q = ''; this.render(); } }, icon('back')) : '',
        h('h3', { id: 'lm-sheet-title' }, speakMode ? T('js_whichlanguagedoyouspeak') : T('js_whichlanguagedoyouwanttheclass')),
        h('button', { class: 'lm-icon-btn', 'aria-label': T('js_close'), onclick: () => this.close() }, icon('x'))),
      speakMode
        ? h('p', { class: 'lm-sheet-hint' }, T('js_usedtoturnyourvoiceintocaptions'))
        : h('p', { class: 'lm-sheet-hint' }, T('js_pickyourlanguageandeverything')),
      h('div', { class: 'lm-search' }, icon('search'), input),
      listEl,
      speakMode ? '' : h('footer', {},
        h('div', { class: 'lm-toggles' },
          toggle(S.ccOn, chosenName ? T('js_captionsin', chosenName) : T('js_captions'), T('js_wordsappearonscreenaspeople'),
            () => { toggleCaptions(!S.ccOn); this.render(); }),
          toggle(S.ccOn && p.voice, chosenName ? T('js_heartheclassin', chosenName) : T('js_heartheclassinmylanguage'),
            chosenName ? T('js_avoicereadsthetranslationthe') : T('js_choosealanguageabovefirst'),
            () => { p.voice = !(S.ccOn && p.voice); if (p.voice && !S.ccOn) toggleCaptions(true); if (!p.voice) speechSynthesis.cancel(); CC.save(); applyOrigVolume(); this.render(); },
            !chosenName),
          S.ccOn && p.voice ? toggle(!!p.muteOrig, T('js_hearonlythetranslatedvoice'),
            T('js_mutesspeakerswhouseanother'),
            () => { p.muteOrig = !p.muteOrig; CC.save(); applyOrigVolume(); this.render(); }) : ''),
        h('div', { class: 'lm-sheet-foot' },
          h('button', { class: 'lm-link', onclick: () => { this.mode = 'speak'; this.q = ''; this.render(); } },
            icon('mic'), (T('js_yourmicrophone') + ' '), h('b', {}, langLabel(p.speak)), h('span', { class: 'chg' }, T('js_change'))),
          h('button', { class: 'lm-primary', onclick: () => this.close() }, T('js_done')))),
    );
  },
};
function langLabel(code) {
  const l = findLang(code);
  return l ? `${l.flag} ${l.name}${LANGUAGES.filter((x) => x.name === l.name).length > 1 ? ' (' + l.country + ')' : ''}` : code;
}

// ------------------------------------------------------------------ flying emojis
function flyEmoji(e, name) {
  const layer = $('#lm-emoji-layer');
  const el = h('div', { class: 'lm-fly', style: `left:${8 + Math.random() * 80}%;--drift:${Math.round(Math.random() * 80 - 40)}px` }, h('span', { class: 'e' }, e), h('span', { class: 'n' }, name));
  layer.append(el);
  setTimeout(() => el.remove(), 7200);
}

// ------------------------------------------------------------------ recording (composited in the moderator's browser, streamed to R2)
const Recorder = {
  active: false, mr: null, key: null, uploadId: null, parts: [], buf: [], bufSize: 0, partNo: 1, queue: Promise.resolve(),
  started: 0, ac: null, dest: null, sources: new Map(), ticker: null, canvas: null,
  PART: 8 * 1024 * 1024,
  async toggle() {
    return this.active ? this.stop() : this.start();
  },
  addAudio(track) {
    if (!this.active || !track || this.sources.has(track.id)) return;
    try {
      const src = this.ac.createMediaStreamSource(new MediaStream([track]));
      src.connect(this.dest);
      this.sources.set(track.id, src);
    } catch (e) { /* ignore */ }
  },
  async rec(path, body, method = 'POST') {
    const r = await fetch(W + path, { method, headers: { Authorization: 'Bearer ' + C.token, 'Content-Type': 'application/json' }, body: body ? JSON.stringify(body) : undefined });
    const j = await r.json();
    if (!r.ok) throw new Error(j.error || T('js_recordingerror'));
    return j;
  },
  async start() {
    if (!window.MediaRecorder) return toast(T('js_recordingisnotsupportedinthis'));
    const mime = ['video/webm;codecs=vp9,opus', 'video/webm;codecs=vp8,opus', 'video/webm', 'video/mp4'].find((m) => MediaRecorder.isTypeSupported(m));
    if (!mime) return toast(T('js_recordingisnotsupportedinthis'));
    try {
      const j = await this.rec('/rec/create', { mime });
      Object.assign(this, { key: j.key, uploadId: j.uploadId, parts: [], buf: [], bufSize: 0, partNo: 1, queue: Promise.resolve(), started: Date.now() });
    } catch (e) {
      return toast('⚠️ ' + e.message);
    }
    this.canvas = h('canvas', { width: 1280, height: 720 });
    const ctx = this.canvas.getContext('2d');
    this.ac = new AudioContext();
    this.dest = this.ac.createMediaStreamDestination();
    this.sources = new Map();
    this.active = true;
    if (S.mic) this.addAudio(S.mic);
    if (S.screenAudio) this.addAudio(S.screenAudio);
    for (const p of S.pulls.values()) if (p.kind === 'audio' || p.kind === 'screenaudio') this.addAudio(p.track);
    const stream = new MediaStream([...this.canvas.captureStream(15).getVideoTracks(), ...this.dest.stream.getAudioTracks()]);
    this.mr = new MediaRecorder(stream, { mimeType: mime, videoBitsPerSecond: 1200000, audioBitsPerSecond: 64000 });
    this.mr.ondataavailable = (e) => {
      if (e.data && e.data.size) {
        this.buf.push(e.data);
        this.bufSize += e.data.size;
        this.flush(false);
      }
    };
    this.mr.start(3000);
    // Worker-driven timer keeps drawing even when the tab is in the background.
    const blob = new Blob(['setInterval(()=>postMessage(0),66)'], { type: 'text/javascript' });
    this.ticker = new Worker(URL.createObjectURL(blob));
    this.ticker.onmessage = () => {
      try { this.draw(ctx); } catch (e) { if (!this.drawErr) { this.drawErr = true; console.error('recording frame', e); } }
    };
    send({ t: 'rec', on: true });
    renderBar();
    window.addEventListener('beforeunload', this.warn);
  },
  warn(e) {
    e.preventDefault();
    e.returnValue = '';
  },
  draw(ctx) {
    const W2 = 1280;
    const H2 = 720;
    ctx.fillStyle = '#111';
    ctx.fillRect(0, 0, W2, H2);
    const stageEl = $('#lm-stage-content');
    const stageVisible = stageEl && !stageEl.hidden;
    const tiles = [...document.querySelectorAll(stageVisible ? '#lm-strip .lm-tile' : '#lm-grid .lm-tile')];
    const fit = (src, sw, sh, x, y, w, hh, cover) => {
      if (!sw || !sh) return;
      const r = cover ? Math.max(w / sw, hh / sh) : Math.min(w / sw, hh / sh);
      const dw = sw * r;
      const dh = sh * r;
      ctx.save();
      ctx.beginPath();
      ctx.rect(x, y, w, hh);
      ctx.clip();
      ctx.drawImage(src, x + (w - dw) / 2, y + (hh - dh) / 2, dw, dh);
      ctx.restore();
    };
    const drawTile = (t, x, y, w, hh) => {
      const v = t.querySelector('video');
      const nmEl = t.querySelector('.lm-label .nm');
      const name = (nmEl ? nmEl.textContent : t.querySelector('.lm-label').textContent).replace(/ \(you\)$/, '');
      const teacher = !!t.querySelector('.lm-label .role');
      ctx.fillStyle = '#18241f';
      ctx.fillRect(x, y, w, hh);
      if (!t.classList.contains('novideo') && v && v.videoWidth) fit(v, v.videoWidth, v.videoHeight, x, y, w, hh, !t.classList.contains('screen'));
      else {
        // No camera: the profile picture in a circle (or initials), like the live tile.
        const d = Math.round(Math.min(w, hh) * 0.42);
        const cx = x + w / 2;
        const cy = y + hh / 2 - 10;
        const img = t.querySelector('.lm-avatar img');
        ctx.save();
        ctx.beginPath();
        ctx.arc(cx, cy, d / 2, 0, Math.PI * 2);
        ctx.clip();
        if (img && img.complete && img.naturalWidth) ctx.drawImage(img, cx - d / 2, cy - d / 2, d, d);
        else {
          ctx.fillStyle = tone(name);
          ctx.fillRect(cx - d / 2, cy - d / 2, d, d);
          ctx.fillStyle = '#fff';
          ctx.font = `600 ${Math.round(d / 2.6)}px T('js_instrumentsans'), sans-serif`;
          ctx.textAlign = 'center';
          ctx.textBaseline = 'middle';
          ctx.fillText(initials(name), cx, cy + 1);
          ctx.textBaseline = 'alphabetic';
        }
        ctx.restore();
      }
      const label = name.slice(0, 40) + (teacher ? '  ·  Teacher' : '');
      ctx.font = `500 15px T('js_instrumentsans'), sans-serif`;
      const lw = Math.min(w - 16, ctx.measureText(label).width + 20);
      ctx.fillStyle = 'rgba(10,16,14,.72)';
      ctx.beginPath();
      if (ctx.roundRect) ctx.roundRect(x + 8, y + hh - 34, lw, 26, 8); else ctx.rect(x + 8, y + hh - 34, lw, 26);
      ctx.fill();
      ctx.fillStyle = '#ecefe4';
      ctx.textAlign = 'left';
      ctx.fillText(label, x + 18, y + hh - 16, w - 36);
    };
    const slide = stageVisible && stageEl.querySelector('canvas.lm-slide, img.lm-slide');
    const board = stageVisible && stageEl.querySelector('canvas.lm-board');
    const vid = stageVisible && stageEl.querySelector('.lm-tile');
    if (stageVisible && (slide || board || vid)) {
      const sw = tiles.length ? 1000 : W2;
      if (slide || board) {
        ctx.fillStyle = '#fff';
        const ref = slide || board;
        const rw = ref.width || ref.naturalWidth;
        const rh = ref.height || ref.naturalHeight;
        const r = Math.min(sw / rw, H2 / rh);
        const x = (sw - rw * r) / 2;
        const y = (H2 - rh * r) / 2;
        ctx.fillRect(x, y, rw * r, rh * r);
        if (slide) ctx.drawImage(slide, x, y, rw * r, rh * r);
        if (board) ctx.drawImage(board, x, y, rw * r, rh * r);
      } else if (vid) drawTile(vid, 0, 0, sw, H2);
      tiles.slice(0, 4).forEach((t, i) => drawTile(t, 1000, i * 180, 280, 180));
    } else {
      // Gallery, or a stage with nothing on it yet: show everyone rather than an empty frame.
      if (!tiles.length && stageVisible) tiles.push(...document.querySelectorAll('#lm-strip .lm-tile'));
      const n = Math.min(tiles.length, 16);
      const cols = n <= 1 ? 1 : n <= 4 ? 2 : n <= 9 ? 3 : 4;
      const rows = Math.max(1, Math.ceil(n / cols));
      const w = W2 / cols;
      const hh = H2 / rows;
      tiles.slice(0, 16).forEach((t, i) => drawTile(t, (i % cols) * w + 2, Math.floor(i / cols) * hh + 2, w - 4, hh - 4));
    }
    const cap = $('#lm-captions');
    if (cap && !cap.hidden && cap.textContent) {
      ctx.fillStyle = 'rgba(0,0,0,.7)';
      ctx.fillRect(140, H2 - 90, 1000, 60);
      ctx.fillStyle = '#fff';
      ctx.font = '22px sans-serif';
      ctx.textAlign = 'center';
      ctx.fillText(cap.lastChild.textContent.slice(-90), W2 / 2, H2 - 52);
    }
    ctx.fillStyle = '#e53935';
    ctx.beginPath();
    ctx.arc(24, 24, 8, 0, Math.PI * 2);
    ctx.fill();
  },
  flush(final) {
    // R2 multipart: every part except the last must be the same size.
    while (this.bufSize >= this.PART || (final && this.bufSize > 0)) {
      const blob = new Blob(this.buf);
      const size = Math.min(this.PART, blob.size);
      const part = blob.slice(0, size);
      const rest = blob.slice(size);
      this.buf = rest.size ? [rest] : [];
      this.bufSize = rest.size;
      const n = this.partNo++;
      this.queue = this.queue.then(() => this.uploadPart(n, part));
    }
  },
  async uploadPart(n, blob) {
    for (let attempt = 1; attempt <= 5; attempt++) {
      try {
        const r = await fetch(`${W}/rec/part?key=${encodeURIComponent(this.key)}&uploadId=${encodeURIComponent(this.uploadId)}&n=${n}`, {
          method: 'PUT', headers: { Authorization: 'Bearer ' + C.token }, body: blob,
        });
        if (!r.ok) throw new Error('HTTP ' + r.status);
        this.parts.push(await r.json());
        return;
      } catch (e) {
        await sleep(1000 * attempt);
      }
    }
    toast('⚠️ Part of the recording failed to upload.');
  },
  async stop() {
    if (!this.active) return;
    this.active = false;
    renderBar();
    send({ t: 'rec', on: false });
    toast(T('js_savingrecording'));
    await new Promise((res) => {
      this.mr.onstop = res;
      this.mr.stop();
    });
    this.ticker.terminate();
    this.flush(true);
    await this.queue;
    window.removeEventListener('beforeunload', this.warn);
    if (!this.parts.length) {
      this.rec('/rec/abort', { key: this.key, uploadId: this.uploadId }).catch(() => {});
      this.ac.close().catch(() => {});
      return toast('⚠️ Nothing was recorded, so there is nothing to save.', 8000);
    }
    try {
      this.parts.sort((a, b) => a.partNumber - b.partNumber);
      await this.rec('/rec/complete', { key: this.key, uploadId: this.uploadId, parts: this.parts, seconds: (Date.now() - this.started) / 1000, started: this.started / 1000 });
      toast('✅ Recording saved. Students will be emailed a link.', 6000);
    } catch (e) {
      toast('⚠️ Recording could not be saved: ' + e.message, 8000);
    }
    this.ac.close().catch(() => {});
  },
};

// ------------------------------------------------------------------ stats / bandwidth meter
function startStats() {
  if (S.statsOn) return;
  S.statsOn = true;
  let lastReport = 0;
  setInterval(async () => {
    if (!S.pc) return;
    let rx = 0;
    let tx = 0;
    let lost = 0;
    let recv = 0;
    let cpuLimited = false;
    const st = await S.pc.getStats();
    try { Net.sample(st); } catch (e) { console.warn('connection details', e); }
    st.forEach((r) => {
      if (r.type === 'transport') {
        rx += r.bytesReceived || 0;
        tx += r.bytesSent || 0;
      }
      if (r.type === 'outbound-rtp' && r.kind === 'video' && r.qualityLimitationReason === 'cpu') cpuLimited = true;
      if (r.type === 'inbound-rtp' && r.kind === 'video') {
        lost += r.packetsLost || 0;
        recv += r.packetsReceived || 0;
      }
    });
    if (!rx && !tx) {
      st.forEach((r) => {
        if (r.type === 'candidate-pair' && r.nominated) {
          rx += r.bytesReceived || 0;
          tx += r.bytesSent || 0;
        }
      });
    }
    const now = Date.now();
    if (S.stats.last) {
      const dt = (now - S.stats.last.t) / 1000;
      S.stats.rxRate = Math.max(0, ((rx - S.stats.last.rx) * 8) / 1000 / dt);
      S.stats.txRate = Math.max(0, ((tx - S.stats.last.tx) * 8) / 1000 / dt);
    }
    // Poor connection? Suggest data saver once.
    if (S.stats.last && recv - S.stats.last.recv > 200) {
      const lossRate = (lost - S.stats.last.lost) / Math.max(1, recv - S.stats.last.recv + lost - S.stats.last.lost);
      if (lossRate > 0.08 && !S.dataSaver && !S.suggestedSaver) {
        S.suggestedSaver = true;
        overlayAction(T('js_weakconnection'), T('js_turnondatasaveryouwillstillhear'), T('js_turnondatasaver'), () => { overlay(null); setDataSaver(true, false); }, true);
      }
    }
    // Smooth skin / Studio look are slowing this computer down (choppy video): turn them off.
    S.cpuTicks = cpuLimited && !document.hidden && (S.smooth || S.look) ? (S.cpuTicks || 0) + 1 : 0;
    if (S.cpuTicks >= 3) {
      S.cpuTicks = 0;
      if (S.smooth) setSmooth(false);
      if (S.look) setLook(false);
      toast(T('js_fxcpulooksoff'), 9000);
    }
    S.stats.last = { t: now, rx, tx, lost, recv };
    S.stats.rx = rx;
    S.stats.tx = tx;
    renderTop();
    if (now - lastReport > 30000) {
      lastReport = now;
      send({ t: 'stats', rx, tx, ds: S.dataSaver });
    }
  }, 4000);
}

// Tab hidden for more than 5 seconds: cameras drop to their smallest layer (they keep playing, so there is no
// stall when you come back). Visible again: straight back to full quality.
document.addEventListener('visibilitychange', () => {
  clearTimeout(S.hiddenTimer);
  if (document.hidden) {
    S.hiddenTimer = setTimeout(() => {
      S.hidden = true;
      reconcile();
    }, 5000);
  } else {
    resumeVideos();
    if (S.hidden) {
      S.hidden = false;
      reconcile();
    }
  }
});

// ------------------------------------------------------------------ overlays, join screen, leave
function overlay(title, text, final) {
  const o = $('#lm-overlay');
  if (!title) {
    o.hidden = true;
    return;
  }
  o.hidden = false;
  o.replaceChildren(h('div', { class: 'lm-card' }, h('h2', {}, title), h('p', {}, text),
    final ? h('a', { class: 'lm-primary lm-linkbtn', href: C.returnUrl }, T('js_backtocourse')) : h('div', { class: 'lm-spinner' })));
}
function overlayAction(title, text, label, fn, dismissable) {
  const o = $('#lm-overlay');
  o.hidden = false;
  o.replaceChildren(h('div', { class: 'lm-card' }, h('h2', {}, title), h('p', {}, text),
    h('div', { class: 'row' }, h('button', { class: 'lm-primary', onclick: fn }, label), dismissable ? h('button', { onclick: () => overlay(null) }, T('js_notnow')) : '')));
}

function cleanup() {
  try {
    if (Recorder.active) Recorder.stop();
    [S.mic, S.cam, S.camRaw, S.screen, S.screenAudio].forEach((t) => t && t.stop());
    Blur.stop();
    Smooth.stop();
    Look.stop();
    if (S.recog) {
      const r = S.recog;
      S.recog = null;
      r.stop();
    }
    if (S.pc) S.pc.close();
  } catch (e) { /* ignore */ }
}

async function leave() {
  if (Recorder.active) await Recorder.stop();
  S.left = true;
  send({ t: 'stats', rx: S.stats.rx, tx: S.stats.tx });
  await sleep(150);
  try { S.ws.close(1000); } catch (e) { /* ignore */ }
  cleanup();
  location.href = C.returnUrl;
}

function shell() {
  document.body.className = 'lm';
  $('#aivirtualclassroom-app').replaceChildren(
    h('header', { id: 'lm-top' }),
    h('div', { id: 'lm-body' },
      h('main', { id: 'lm-stage' },
        h('div', { id: 'lm-stage-tools', class: 'lm-stage-tools' }),
        h('div', { id: 'lm-grid' }),
        h('div', { id: 'lm-stage-content', hidden: true }),
        h('div', { id: 'lm-strip', hidden: true }),
        h('div', { id: 'lm-captions', hidden: true, 'aria-live': 'polite' }),
        h('div', { id: 'lm-emoji-layer' })),
      h('aside', { id: 'lm-side' })),
    h('footer', { id: 'lm-bar' }),
    h('div', { id: 'lm-audio', hidden: true }),
    h('div', { id: 'lm-toasts', 'aria-live': 'polite' }),
    h('div', { id: 'lm-overlay', hidden: true }),
  );
}

async function prejoin() {
  shell();
  const o = $('#lm-overlay');
  o.hidden = false;
  o.classList.add('join');
  const video = h('video', { autoplay: true, playsinline: true, muted: true, class: 'mirror' });
  let preview = null;
  const camOk = ME.mod ? C.videoPolicy !== 'none' : C.videoPolicy === 'all';
  if (!camOk) S.camOn = false;
  let fxTrack = null;
  // Show the camera with the same effects (studio look, smooth skin, background) the class will see.
  async function applyFx() {
    Blur.stop();
    Smooth.stop();
    Look.stop();
    if (fxTrack && preview && fxTrack !== preview.getVideoTracks()[0]) fxTrack.stop();
    fxTrack = null;
    if (!preview) return;
    const raw = preview.getVideoTracks()[0];
    fxTrack = await buildCam(raw);
    video.srcObject = new MediaStream([fxTrack]);
  }
  S.onFx = async () => { await applyFx(); draw(); };
  // Safe path after an effects failure: show the plain camera straight away.
  S.onFxRaw = () => { if (preview) { fxTrack = null; video.srcObject = preview; } };
  async function showPreview() {
    Blur.stop();
    Smooth.stop();
    Look.stop();
    if (preview) preview.getTracks().forEach((t) => t.stop());
    preview = null;
    video.srcObject = null;
    if (S.camOn) {
      try {
        preview = await navigator.mediaDevices.getUserMedia(withDev({ video: { width: 1280, height: 720 } }));
        video.srcObject = preview;
        await applyFx();
      } catch (e) { toast((T('js_camerablocked') + ' ') + e.message); }
    }
    draw();
  }
  const draw = () => {
    const ccLang = findLang(CC.prefs.show);
    o.replaceChildren(h('div', { class: 'lm-card join' },
      h('div', { class: 'lm-preview' + (S.camOn ? '' : ' off') },
        video,
        S.camOn ? '' : h('div', { class: 'lm-preview-off' }, realPic(ME.pic) ? h('img', { class: 'av', src: ME.pic, alt: '', style: 'object-fit:cover' }) : h('span', { class: 'av', style: `background:${tone(ME.name)}` }, initials(ME.name)), h('span', {}, camOk ? T('js_cameraisoff') : T('js_camerasareoffinthisclass'))),
        h('div', { class: 'lm-preview-ctl' },
          h('button', { class: 'lm-round' + (S.micOn ? '' : ' off'), 'aria-pressed': String(!S.micOn), title: S.micOn ? T('js_turnmicrophoneoff') : T('js_turnmicrophoneon'), onclick: () => { S.micOn = !S.micOn; lsSet('mic', S.micOn ? '1' : '0'); draw(); } }, icon(S.micOn ? 'mic' : 'micOff')),
          h('button', { class: 'lm-round' + (S.camOn ? '' : ' off'), disabled: !camOk, title: camOk ? (S.camOn ? T('js_turncameraoff') : T('js_turncameraon')) : T('js_camerasareoffinthisclass'), onclick: async () => { S.camOn = !S.camOn; lsSet('cam', S.camOn ? '1' : '0'); await showPreview(); } }, icon(S.camOn ? 'cam' : 'camOff'))),
        h('div', { class: 'lm-preview-name' }, lsGet('dname') || ME.name,
          h('button', { class: 'lm-preview-edit', title: T('js_changethenameotherssee'), 'aria-label': T('js_changethenameotherssee'), onclick: (e) => {
            const v = window.prompt(T('js_yournameasothersseeitinthis'), lsGet('dname') || ME.name);
            if (v === null) return;
            lsSet('dname', v.replace(/\s+/g, ' ').trim().slice(0, 60));
            e.currentTarget.parentNode.firstChild.textContent = lsGet('dname') || ME.name;
          } }, icon('pen')))),
      h('div', { class: 'lm-join-side' },
        C.course ? h('div', { class: 'lm-join-course' }, C.course) : '',
        h('h1', {}, C.title),
        h('p', { class: 'lm-join-lede' }, T('js_checkhowyoulookandsoundthenjoin')),
        h('div', { class: 'lm-join-opts' },
          h('button', { class: 'lm-opt', onclick: () => { LangPicker.open('show'); const watch = setInterval(() => { if (!LangPicker.el) { clearInterval(watch); draw(); } }, 300); } },
            h('span', { class: 'ic' }, icon('cc')),
            h('span', { class: 'tx' }, h('b', {}, T('js_captionsandlanguage')), h('small', {}, ccLang ? `${ccLang.flag} ${ccLang.name}${CC.prefs.voice ? ', spoken aloud' : ''}` : (S.ccOn ? T('js_onoriginallanguage') : T('js_off')))),
            h('span', { class: 'go' }, icon('next'))),
          h('label', { class: 'lm-opt' },
            h('span', { class: 'ic' }, icon('feather')),
            h('span', { class: 'tx' }, h('b', {}, T('js_datasaver')), h('small', {}, T('js_heareveryoneandseeslideswithout'))),
            h('input', { type: 'checkbox', checked: S.dataSaver, onchange: (e) => { S.dataSaver = e.target.checked; lsSet('ds2', e.target.checked ? '1' : '0'); } }), h('span', { class: 'sw' })),
          C.canAvatar ? h('button', { class: 'lm-opt', onclick: () => Avatar.open(video, draw) },
            h('span', { class: 'ic av' }, Avatar.face(30)),
            h('span', { class: 'tx' }, h('b', {}, T('js_yourpictureinclass')), h('small', {}, C.customPic ? T('js_shownonyourtileandnexttoyour') : T('js_addaphotoorafunavatarforyour'))),
            h('span', { class: 'go' }, icon('next'))) : '',
          camOk ? h('button', { class: 'lm-opt', onclick: () => Backgrounds.open() },
            h('span', { class: 'ic' }, icon('blur')),
            h('span', { class: 'tx' }, h('b', {}, T('js_background')), h('small', {}, bgLabel())),
            h('span', { class: 'go' }, icon('next'))) : '',
          camOk && !HIDE_LOOKS ? h('label', { class: 'lm-opt' },
            h('span', { class: 'ic' }, icon('sun')),
            h('span', { class: 'tx' }, h('b', {}, T('js_studiolook')), h('small', {}, T('js_abrighterpictureandaslightzoom'))),
            h('input', { type: 'checkbox', checked: S.look, onchange: (e) => setLook(e.target.checked) }), h('span', { class: 'sw' })) : '',
          camOk && !HIDE_LOOKS ? h('label', { class: 'lm-opt' },
            h('span', { class: 'ic' }, icon('sparkles')),
            h('span', { class: 'tx' }, h('b', {}, T('js_smoothskin')), h('small', {}, T('js_agentletouchupofyourcamera'))),
            h('input', { type: 'checkbox', checked: S.smooth, onchange: (e) => setSmooth(e.target.checked) }), h('span', { class: 'sw' })) : ''),
        !camOk ? h('p', { class: 'lm-join-note' }, C.videoPolicy === 'none' ? T('js_thisclassisaudioonlytokeepit') : T('js_studentcamerasareoffinthisclass')) : '',
        h('button', { class: 'lm-primary big', onclick: async () => {
          S.onFx = null;
          S.onFxRaw = null;
          Blur.stop();
          Smooth.stop();
          Look.stop();
          if (fxTrack) fxTrack.stop();
          if (preview) preview.getTracks().forEach((t) => t.stop());
          audioCtx = new (window.AudioContext || window.webkitAudioContext)();
          await audioCtx.resume().catch(() => {});
          o.classList.remove('join');
          overlay(T('js_joining'), T('js_connectingtotheclassroom'), false);
          connect();
        } }, T('js_joinnow')),
        h('a', { href: C.returnUrl, class: 'lm-back' }, T('js_backtocourse')))));
  };
  await showPreview();
}

// Read-only handle for diagnostics in browser devtools.
Object.defineProperty(window, '__aivirtualclassroom', { get: () => S });
prejoin();
