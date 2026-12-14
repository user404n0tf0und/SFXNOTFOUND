/* SFXNOTFOUND renderer */
const $ = (s, r = document) => r.querySelector(s);
const $$ = (s, r = document) => [...r.querySelectorAll(s)];

const PALETTE = ['#8b7bff', '#4fd6ff', '#ff5d9e', '#f5c56b', '#3ee6a5', '#ff8a4c', '#c86bff', '#6b8bff', '#ff5d5d', '#a3e635'];
const ICONS = {
  note: '<svg viewBox="0 0 24 24"><path d="M9 18V5l12-2v13"/><circle cx="6" cy="18" r="3"/><circle cx="18" cy="16" r="3"/></svg>',
  play: '<svg viewBox="0 0 24 24"><path d="M7 5l12 7-12 7z"/></svg>',
  edit: '<svg viewBox="0 0 24 24"><path d="M4 20h4L19 9l-4-4L4 16z"/></svg>',
  star: '<svg viewBox="0 0 24 24"><path d="M12 3l2.8 5.7 6.2.9-4.5 4.4 1 6.2L12 17.3 6.5 20.2l1-6.2L3 9.6l6.2-.9z"/></svg>',
  trash: '<svg viewBox="0 0 24 24"><path d="M4 7h16M9 7V4h6v3M6 7l1 13h10l1-13"/></svg>',
  cut: '<svg viewBox="0 0 24 24"><circle cx="6" cy="6" r="3"/><circle cx="6" cy="18" r="3"/><path d="M20 4L8.1 15.9M14.5 14.5L20 20M8.1 8.1L12 12"/></svg>',
  loop: '<svg viewBox="0 0 24 24"><path d="M17 2l4 4-4 4"/><path d="M3 11V9a3 3 0 0 1 3-3h15M7 22l-4-4 4-4"/><path d="M21 13v2a3 3 0 0 1-3 3H3"/></svg>',
  stop: '<svg viewBox="0 0 24 24"><path d="M6 6l12 12M18 6L6 18"/></svg>',
  grid: '<svg viewBox="0 0 24 24"><rect x="3" y="3" width="7" height="7" rx="1.5"/><rect x="14" y="3" width="7" height="7" rx="1.5"/><rect x="3" y="14" width="7" height="7" rx="1.5"/><rect x="14" y="14" width="7" height="7" rx="1.5"/></svg>',
  plus: '<svg viewBox="0 0 24 24"><path d="M12 5v14M5 12h14"/></svg>'
};

let lib = { sounds: [], settings: {} };
let filterCat = '__all';
let query = '';
const playing = new Map(); // instanceId -> { sound, nodes: [{el, gain}], started }
let instSeq = 0;

const S = () => lib.settings;
const defaults = { duck: true, duckLevel: 0.3, masterVol: 0.8, outMain: '', outSecond: 'none', secVol: 1, mode: 'overlap', stopKey: '', pinned: false, totalPlays: 0 };

/* ---------------- utils ---------------- */
const esc = (s) => String(s ?? '').replace(/[&<>"']/g, (c) => ({ '&': '&amp;', '<': '&lt;', '>': '&gt;', '"': '&quot;', "'": '&#39;' }[c]));
const fmtTime = (t) => { if (!isFinite(t) || t <= 0) return '–'; const m = Math.floor(t / 60); const s = Math.floor(t % 60); return `${m}:${String(s).padStart(2, '0')}`; };
const prettyKey = (acc) => (acc || '').replace(/num(\d)/g, 'Num $1').replace(/numadd/, 'Num +').replace(/numsub/, 'Num −').replace(/nummult/, 'Num *').replace(/numdiv/, 'Num /').replace(/numdec/, 'Num .').replace(/\+/g, ' + ').replace(/ \+  \+ /, ' + +');
const soundUrl = (s) => 'gbsound://lib/' + encodeURIComponent(s.file);
let saveT;
function save() { clearTimeout(saveT); saveT = setTimeout(() => window.gb.saveLibrary(lib), 250); }
function toast(msg) { const t = $('#toast'); t.textContent = msg; t.classList.add('show'); clearTimeout(t._t); t._t = setTimeout(() => t.classList.remove('show'), 2400); }
function setRangeFill(el) { const p = ((el.value - el.min) / (el.max - el.min)) * 100; el.style.setProperty('--p', p + '%'); }

/* ---------------- audio engine ---------------- */
const ctxMain = new AudioContext({ latencyHint: 'interactive' });
let ctxSec = null;

async function applyOutputs() {
  try { await ctxMain.setSinkId(S().outMain || ''); } catch (e) { console.warn(e); toast('Main output unavailable, using default'); }
  if (S().outSecond && S().outSecond !== 'none') {
    if (!ctxSec) ctxSec = new AudioContext({ latencyHint: 'interactive' });
    try { await ctxSec.setSinkId(S().outSecond); } catch (e) { console.warn(e); toast('Second output unavailable'); }
  } else if (ctxSec) {
    ctxSec.close(); ctxSec = null;
  }
}

// Trim helpers: sound.start / sound.end are seconds (end 0 = play to the end)
const trimStart = (s) => Math.max(0, s.start || 0);
const trimEnd = (s, dur) => (s.end && s.end > trimStart(s) ? Math.min(s.end, dur || s.end) : (dur || s.duration || 0));
const isTrimmed = (s) => (s.start || 0) > 0.01 || (s.end || 0) > 0;
const clipLength = (s) => Math.max(0, trimEnd(s, s.duration) - trimStart(s));

// Master bus per output: limiter so overlapping/boosted sounds don't clip (that's the crunchy distortion),
// plus a soft safety clipper for extreme pile-ups. Below the threshold the sound passes through untouched.
function softClipCurve() {
  const n = 4096, c = new Float32Array(n), k = 0.9;
  for (let i = 0; i < n; i++) { const x = (i / (n - 1)) * 2 - 1, a = Math.abs(x); c[i] = a <= k ? x : Math.sign(x) * (k + (1 - k) * Math.tanh((a - k) / (1 - k))); }
  return c;
}
function busFor(ctx) {
  if (ctx._bus) return ctx._bus;
  const lim = ctx.createDynamicsCompressor();
  lim.threshold.value = -6; lim.knee.value = 4; lim.ratio.value = 12; lim.attack.value = 0.003; lim.release.value = 0.25;
  const clip = ctx.createWaveShaper(); clip.curve = softClipCurve(); clip.oversample = '4x';
  lim.connect(clip).connect(ctx.destination);
  ctx._bus = lim; ctx._out = clip;
  return lim;
}

function makeNode(ctx, sound, vol) {
  const el = new Audio();
  el.crossOrigin = 'anonymous';
  const st = trimStart(sound);
  // #t= tells Chromium where to start; the loadedmetadata seek is a backup in case it's ignored
  el.src = soundUrl(sound) + (st > 0 ? `#t=${st}` : '');
  if (st > 0) el.addEventListener('loadedmetadata', () => { if (el.currentTime < st - 0.05) el.currentTime = st; }, { once: true });
  // when trimmed we handle looping ourselves so it loops the clip, not the whole file
  el.loop = !!sound.loop && !isTrimmed(sound);
  el.preload = 'auto';
  const src = ctx.createMediaElementSource(el);
  const gain = ctx.createGain();
  gain.gain.value = vol;
  src.connect(gain).connect(busFor(ctx));
  return { el, gain, ctx };
}

function stopInstance(id) {
  const inst = playing.get(id);
  if (!inst) return;
  inst.nodes.forEach((n) => { try { n.el.pause(); n.el.src = ''; n.gain.disconnect(); } catch {} });
  playing.delete(id);
  applyDucking();
}

function stopAll() {
  [...playing.keys()].forEach(stopInstance);
  refreshPlayingUI();
}

function stopSound(soundId) {
  for (const [id, inst] of playing) if (inst.sound.id === soundId) stopInstance(id);
}

function play(sound, opts = {}) {
  if (!sound) return;
  if (ctxMain.state === 'suspended') ctxMain.resume();
  if (ctxSec && ctxSec.state === 'suspended') ctxSec.resume();

  const mode = S().mode;
  if (mode === 'solo') stopAll();
  else if (mode === 'restart') stopSound(sound.id);

  const nodes = [makeNode(ctxMain, sound, 0)];
  if (ctxSec) nodes.push(makeNode(ctxSec, sound, 0));

  const id = ++instSeq;
  playing.set(id, { sound, nodes, started: performance.now(), preview: !!opts.preview });
  applyDucking(true);
  const main = nodes[0].el;
  main.addEventListener('ended', () => { stopInstance(id); refreshPlayingUI(); });
  main.addEventListener('error', () => { stopInstance(id); refreshPlayingUI(); toast(`Couldn't play "${sound.name}"`); });
  nodes.forEach((n) => n.el.play().catch(() => {}));

  if (!opts.preview) {
    sound.plays = (sound.plays || 0) + 1;
    S().totalPlays = (S().totalPlays || 0) + 1;
    $('#statPlays').textContent = S().totalPlays;
    save();
  }

  const pad = $(`.pad[data-id="${sound.id}"]`);
  if (pad) { pad.classList.remove('flash'); void pad.offsetWidth; pad.classList.add('flash'); }
  refreshPlayingUI();
  return id;
}

/* Ducking: while a one-shot sound plays, looping sounds (music beds) drop to duckLevel */
function targetGain(inst, outIndex, ducking) {
  let v = (inst.sound.volume ?? 1) * (outIndex === 0 ? S().masterVol : S().secVol);
  if (ducking && inst.sound.loop) v *= S().duckLevel;
  return v;
}
function applyDucking(instant) {
  const ducking = S().duck && [...playing.values()].some((p) => !p.sound.loop);
  for (const inst of playing.values()) {
    inst.nodes.forEach((n, i) => {
      const v = targetGain(inst, i, ducking);
      const t = n.ctx.currentTime;
      if (instant && n.gain.gain.value === 0) n.gain.gain.setValueAtTime(v, t);
      else n.gain.gain.setTargetAtTime(v, t, ducking ? 0.06 : 0.25); // duck fast, recover smoothly
    });
  }
}
const updateLiveVolumes = () => applyDucking();

// Enforce trim end points + clip looping. setInterval (not rAF) so it keeps working while minimized.
setInterval(() => {
  for (const [id, p] of playing) {
    if (!isTrimmed(p.sound)) continue;
    const el = p.nodes[0].el;
    if (!el.duration) continue;
    const end = trimEnd(p.sound, el.duration);
    if (el.currentTime >= end - 0.005) {
      if (p.sound.loop && !p.preview) p.nodes.forEach((n) => { n.el.currentTime = trimStart(p.sound); });
      else { stopInstance(id); refreshPlayingUI(); }
    }
  }
}, 10);

/* ---------------- playback UI loop ---------------- */
function refreshPlayingUI() {
  const active = new Set([...playing.values()].map((p) => p.sound.id));
  $$('.pad[data-id]').forEach((p) => p.classList.toggle('playing', active.has(p.dataset.id)));
  const np = $('#nowPlaying');
  if (!playing.size) { np.innerHTML = '<div class="np-empty">Silence. For now.</div>'; return; }
  np.innerHTML = [...playing.entries()].reverse().map(([id, p]) => `
    <div class="np-item" style="--c:${p.sound.color}" data-inst="${id}">
      <div style="flex:1;min-width:0">
        <div class="np-name">${esc(p.sound.emoji ? p.sound.emoji + ' ' : '')}${esc(p.sound.name)}</div>
        <div class="np-bar"><i></i></div>
      </div>
      <button data-stop="${id}" title="Stop">${ICONS.stop}</button>
    </div>`).join('');
}

function tick() {
  const latest = new Map();
  for (const [id, p] of playing) {
    const el = p.nodes[0].el;
    const st = trimStart(p.sound), en = trimEnd(p.sound, el.duration);
    const pct = en > st ? Math.min(100, Math.max(0, ((el.currentTime - st) / (en - st)) * 100)) : 0;
    if (p.preview && trimEditor) trimEditor.setPlayhead(el.currentTime);
    latest.set(p.sound.id, pct);
    const bar = $(`.np-item[data-inst="${id}"] .np-bar i`);
    if (bar) bar.style.width = pct + '%';
  }
  $$('.pad[data-id]').forEach((pad) => {
    const bar = pad.querySelector('.progress');
    if (bar) bar.style.width = (latest.get(pad.dataset.id) ?? 0) + '%';
  });
  requestAnimationFrame(tick);
}

/* ---------------- rendering ---------------- */
function categories() {
  const map = new Map();
  lib.sounds.forEach((s) => { const c = (s.category || '').trim(); if (c) map.set(c, (map.get(c) || 0) + 1); });
  return [...map.entries()].sort((a, b) => a[0].localeCompare(b[0]));
}

function renderCats() {
  const cats = categories();
  const favs = lib.sounds.filter((s) => s.fav).length;
  const items = [
    { key: '__all', label: 'All sounds', count: lib.sounds.length, icon: ICONS.grid },
    { key: '__fav', label: 'Favorites', count: favs, icon: ICONS.star },
    ...cats.map(([c, n]) => ({ key: c, label: c, count: n }))
  ];
  if (!items.some((i) => i.key === filterCat)) filterCat = '__all';
  $('#cats').innerHTML = items.map((i) => `
    <button class="cat ${i.key === filterCat ? 'active' : ''}" data-cat="${esc(i.key)}">
      ${i.icon || '<span class="dot"></span>'}<span>${esc(i.label)}</span><span class="count">${i.count}</span>
    </button>`).join('');
  $('#catList').innerHTML = cats.map(([c]) => `<option value="${esc(c)}">`).join('');
  $('#statCount').textContent = lib.sounds.length;
  $('#statPlays').textContent = S().totalPlays || 0;
}

function visibleSounds() {
  const q = query.toLowerCase();
  return lib.sounds.filter((s) => {
    if (filterCat === '__fav' && !s.fav) return false;
    if (filterCat !== '__all' && filterCat !== '__fav' && (s.category || '') !== filterCat) return false;
    if (q && !(`${s.name} ${s.category || ''} ${s.hotkey || ''}`.toLowerCase().includes(q))) return false;
    return true;
  });
}

function renderGrid() {
  const list = visibleSounds();
  const grid = $('#grid');
  $('#empty').classList.toggle('hidden', lib.sounds.length > 0);
  if (!lib.sounds.length) { grid.innerHTML = ''; return; }
  const active = new Set([...playing.values()].map((p) => p.sound.id));
  grid.innerHTML = list.map((s, i) => `
    <div class="pad ${active.has(s.id) ? 'playing' : ''}" data-id="${s.id}" draggable="true" style="--c:${s.color};animation-delay:${Math.min(i * 18, 300)}ms">
      <div class="pad-top">
        <div class="pad-emoji">${s.emoji ? esc(s.emoji) : ICONS.note}</div>
        ${s.fav ? `<div class="pad-fav">${ICONS.star}</div>` : ''}
        <div class="pad-actions">
          <button data-act="fav" title="Favorite">${ICONS.star}</button>
          <button data-act="edit" title="Edit">${ICONS.edit}</button>
        </div>
      </div>
      <div class="pad-bottom">
        <div class="pad-name" title="${esc(s.name)}">${esc(s.name)}</div>
        <div class="pad-meta">
          <span>${fmtTime(isTrimmed(s) ? clipLength(s) : s.duration)}</span>
          ${isTrimmed(s) ? `<span class="cut" title="Trimmed">${ICONS.cut}</span>` : ''}
          ${s.loop ? `<span class="loop">${ICONS.loop}</span>` : ''}
          ${s.hotkey ? `<kbd>${esc(prettyKey(s.hotkey))}</kbd>` : ''}
        </div>
      </div>
      <div class="progress"></div>
    </div>`).join('') + `
    <div class="pad add-tile" id="addTile">${ICONS.plus}<span>Add sounds</span></div>`;
  if (!list.length) grid.insertAdjacentHTML('afterbegin', `<div style="grid-column:1/-1;color:var(--faint);padding:8px 4px">Nothing matches “${esc(query)}”.</div>`);
}

function renderAll() { renderCats(); renderGrid(); $('#stopKey').textContent = S().stopKey ? prettyKey(S().stopKey) : ''; }

/* ---------------- hotkeys ---------------- */
async function syncHotkeys() {
  const map = {};
  lib.sounds.forEach((s) => { if (s.hotkey && !isBareTypingAccel(s.hotkey)) map[s.hotkey] = s.id; });
  if (S().stopKey) map[S().stopKey] = '__stop';
  const failed = await window.gb.setHotkeys(map);
  if (failed.length) toast(`Hotkey taken by another app: ${failed.map(prettyKey).join(', ')}`);
}

window.gb.onHotkey((id) => {
  if (id === '__stop') return stopAll();
  play(lib.sounds.find((s) => s.id === id));
});

const CODE_MAP = {
  Space: 'Space', Tab: 'Tab', Enter: 'Enter', Backspace: 'Backspace', Delete: 'Delete', Insert: 'Insert', Home: 'Home', End: 'End',
  PageUp: 'PageUp', PageDown: 'PageDown', ArrowUp: 'Up', ArrowDown: 'Down', ArrowLeft: 'Left', ArrowRight: 'Right',
  Minus: '-', Equal: '=', BracketLeft: '[', BracketRight: ']', Backslash: '\\', Semicolon: ';', Quote: "'", Comma: ',', Period: '.', Slash: '/', Backquote: '`',
  NumpadAdd: 'numadd', NumpadSubtract: 'numsub', NumpadMultiply: 'nummult', NumpadDivide: 'numdiv', NumpadDecimal: 'numdec', NumpadEnter: 'Enter',
  Pause: 'Pause', ScrollLock: 'Scrolllock', PrintScreen: 'PrintScreen'
};
function keyName(code) {
  if (/^Key[A-Z]$/.test(code)) return code.slice(3);
  if (/^Digit\d$/.test(code)) return code.slice(5);
  if (/^Numpad\d$/.test(code)) return 'num' + code.slice(6);
  if (/^F\d{1,2}$/.test(code)) return code;
  return CODE_MAP[code] || null;
}
const MOD_CODES = { ControlLeft: 'Ctrl', ControlRight: 'Ctrl', AltLeft: 'Alt', AltRight: 'Alt', ShiftLeft: 'Shift', ShiftRight: 'Shift', MetaLeft: 'Super', MetaRight: 'Super' };
const MOD_ORDER = ['Ctrl', 'Alt', 'Shift', 'Super'];
// keys you type with: binding one of these on its own would hijack it in every app
const isTypingKey = (k) => /^[A-Z0-9]$/.test(k) || ['Space', 'Tab', 'Enter', 'Backspace', 'Delete', 'Insert', 'Home', 'End', 'PageUp', 'PageDown', 'Up', 'Down', 'Left', 'Right', '-', '=', '[', ']', '\\', ';', "'", ',', '.', '/', '`'].includes(k);
const isBareTypingAccel = (acc) => !!acc && !acc.includes('+') && isTypingKey(acc);

let capturing = null; // { btn, onSet, mods:Set }
function startCapture(btn, onSet) {
  if (capturing) endCapture();
  capturing = { btn, onSet, mods: new Set() };
  btn.classList.add('rec');
  btn.textContent = 'Press a combo, e.g. Ctrl + I  (Esc cancels)';
  window.gb.setHotkeys({}); // release global keys so we can record them
}
function endCapture() {
  if (!capturing) return;
  capturing.btn.classList.remove('rec');
  capturing = null;
  syncHotkeys();
}
function paintKeyBtn(btn, acc) {
  btn.classList.toggle('has', !!acc);
  btn.textContent = acc ? prettyKey(acc) : 'Click, then press keys';
}
function heldMods(e) {
  const m = new Set(capturing ? capturing.mods : []);
  if (e.ctrlKey) m.add('Ctrl'); if (e.altKey) m.add('Alt'); if (e.shiftKey) m.add('Shift'); if (e.metaKey) m.add('Super');
  return MOD_ORDER.filter((x) => m.has(x));
}
document.addEventListener('keydown', (e) => {
  if (!capturing) return;
  e.preventDefault(); e.stopPropagation();
  if (e.code === 'Escape') { const { btn, onSet } = capturing; endCapture(); onSet(undefined, btn); return; }
  // Modifiers "stick" while recording: hold Ctrl and press I, or tap Ctrl then I, both give Ctrl + I
  if (MOD_CODES[e.code]) {
    capturing.mods.add(MOD_CODES[e.code]);
    capturing.btn.textContent = heldMods(e).join(' + ') + ' + …';
    return;
  }
  const key = keyName(e.code);
  if (!key) return;
  const mods = heldMods(e);
  if (!mods.length && isTypingKey(key)) {
    capturing.btn.textContent = `"${key}" alone would block typing. Add Ctrl, Alt or Shift`;
    return; // keep recording
  }
  const acc = [...mods, key].join('+');
  const { btn, onSet } = capturing;
  endCapture();
  onSet(acc, btn);
  if (!mods.length && /^num/.test(key)) toast('Numpad key without Ctrl/Alt: that key stops typing numbers while SFXNOTFOUND runs');
}, true);

/* ---------------- edit modal ---------------- */
const trimEditor = new TrimEditor($('#trim'), async (url) => {
  const res = await fetch(url);
  return ctxMain.decodeAudioData(await res.arrayBuffer());
});
let previewInst = null;
function stopPreview() { if (previewInst) { stopInstance(previewInst); previewInst = null; refreshPlayingUI(); } trimEditor.setPlayhead(-1); }
$('#trimReset').addEventListener('click', () => trimEditor.reset());
let editing = null; let edHotkey = ''; let edColor = ''; let delArmed = false;
function openEdit(sound) {
  editing = sound; edHotkey = sound.hotkey || ''; edColor = sound.color; delArmed = false;
  $('#edName').value = sound.name;
  $('#edEmoji').value = sound.emoji || '';
  $('#edCat').value = sound.category || '';
  $('#edVol').value = Math.round((sound.volume ?? 1) * 100); setRangeFill($('#edVol'));
  $('#edVolVal').textContent = $('#edVol').value + '%';
  $('#edLoop').checked = !!sound.loop;
  $('#edFav').checked = !!sound.fav;
  $('#edDelete').lastChild.textContent = 'Delete';
  paintKeyBtn($('#edKey'), edHotkey);
  $('#edColors').innerHTML = PALETTE.map((c) => `<button class="swatch ${c === edColor ? 'sel' : ''}" data-c="${c}" style="background:${c};color:${c}"></button>`).join('');
  $('#editModal').classList.remove('hidden');
  trimEditor.load(soundUrl(sound), sound.file, sound.start, sound.end, sound.color);
  setTimeout(() => $('#edName').select(), 30);
}
function closeModals() { stopPreview(); endCapture(); $$('.modal').forEach((m) => m.classList.add('hidden')); editing = null; }

$('#edColors').addEventListener('click', (e) => {
  const b = e.target.closest('.swatch'); if (!b) return;
  edColor = b.dataset.c; $$('.swatch').forEach((s) => s.classList.toggle('sel', s === b));
  trimEditor.color = edColor; trimEditor.draw();
});
$('#edVol').addEventListener('input', (e) => { setRangeFill(e.target); $('#edVolVal').textContent = e.target.value + '%'; });
$('#edKey').addEventListener('click', (e) => startCapture(e.currentTarget, (acc, btn) => { if (acc !== undefined) edHotkey = acc; paintKeyBtn(btn, edHotkey); }));
$('#edKeyClear').addEventListener('click', () => { edHotkey = ''; paintKeyBtn($('#edKey'), ''); });
$('#edPreview').addEventListener('click', () => {
  if (!editing) return;
  stopPreview();
  const t = trimEditor.values() || {};
  previewInst = play({ ...editing, volume: $('#edVol').value / 100, loop: false, start: t.start ?? editing.start, end: t.end ?? editing.end }, { preview: true });
});
$('#edSave').addEventListener('click', () => {
  if (!editing) return;
  const s = editing;
  s.name = $('#edName').value.trim() || s.name;
  s.emoji = [...$('#edEmoji').value.trim()].slice(0, 2).join('');
  s.category = $('#edCat').value.trim();
  s.volume = $('#edVol').value / 100;
  s.loop = $('#edLoop').checked;
  s.fav = $('#edFav').checked;
  s.color = edColor;
  const t = trimEditor.values();
  if (t) { s.start = t.start; s.end = t.end; }
  if (edHotkey && edHotkey === S().stopKey) { toast('That key is your Stop-all key'); return; }
  if (edHotkey) lib.sounds.forEach((o) => { if (o !== s && o.hotkey === edHotkey) { o.hotkey = ''; toast(`Moved ${prettyKey(edHotkey)} from "${o.name}"`); } });
  s.hotkey = edHotkey;
  save(); syncHotkeys(); closeModals(); renderAll();
});
$('#edDelete').addEventListener('click', () => {
  if (!editing) return;
  if (!delArmed) { delArmed = true; $('#edDelete').lastChild.textContent = 'Click again to delete'; return; }
  deleteSound(editing); closeModals();
});

function deleteSound(s) {
  stopSound(s.id);
  lib.sounds = lib.sounds.filter((x) => x !== s);
  window.gb.deleteSound(s.file);
  save(); syncHotkeys(); renderAll(); refreshPlayingUI();
  toast(`Deleted "${s.name}"`);
}

/* ---------------- settings modal ---------------- */
async function openSettings() {
  let devices = [];
  try { devices = (await navigator.mediaDevices.enumerateDevices()).filter((d) => d.kind === 'audiooutput'); } catch {}
  const opts = (sel) => devices.filter((d) => d.deviceId !== 'communications').map((d) => `<option value="${esc(d.deviceId === 'default' ? '' : d.deviceId)}" ${((d.deviceId === 'default' ? '' : d.deviceId) === sel) ? 'selected' : ''}>${esc(d.label || 'Output ' + d.deviceId.slice(0, 6))}</option>`).join('');
  $('#outMain').innerHTML = (devices.some((d) => d.deviceId === 'default') ? '' : '<option value="">System default</option>') + opts(S().outMain);
  $('#outSecond').innerHTML = `<option value="none" ${S().outSecond === 'none' ? 'selected' : ''}>Off</option>` + opts(S().outSecond);
  $('#secVol').value = Math.round(S().secVol * 100); setRangeFill($('#secVol')); $('#secVolVal').textContent = $('#secVol').value + '%';
  $('#mode').value = S().mode;
  paintKeyBtn($('#stopKeyCap'), S().stopKey);
  $('#duckOn').checked = !!S().duck;
  $('#duckLevel').value = Math.round((1 - S().duckLevel) * 100); setRangeFill($('#duckLevel'));
  $('#duckVal').textContent = S().duck ? `−${$('#duckLevel').value}%` : 'Off';
  $('#duckLevel').disabled = !S().duck;
  $('#setModal').classList.remove('hidden');
}
$('#outMain').addEventListener('change', (e) => { S().outMain = e.target.value; save(); applyOutputs(); });
$('#outSecond').addEventListener('change', (e) => {
  if (e.target.value !== 'none' && e.target.value === S().outMain) toast('Second output is the same as main, you will hear it twice');
  S().outSecond = e.target.value; save(); applyOutputs();
});
$('#secVol').addEventListener('input', (e) => { setRangeFill(e.target); S().secVol = e.target.value / 100; $('#secVolVal').textContent = e.target.value + '%'; updateLiveVolumes(); save(); });
$('#duckOn').addEventListener('change', (e) => {
  S().duck = e.target.checked; $('#duckLevel').disabled = !S().duck;
  $('#duckVal').textContent = S().duck ? `−${$('#duckLevel').value}%` : 'Off';
  applyDucking(); save();
});
$('#duckLevel').addEventListener('input', (e) => {
  setRangeFill(e.target); S().duckLevel = 1 - e.target.value / 100;
  $('#duckVal').textContent = `−${e.target.value}%`; applyDucking(); save();
});
$('#mode').addEventListener('change', (e) => { S().mode = e.target.value; save(); });
$('#stopKeyCap').addEventListener('click', (e) => startCapture(e.currentTarget, (acc, btn) => {
  if (acc !== undefined) {
    const clash = lib.sounds.find((s) => s.hotkey === acc);
    if (clash) { toast(`Already used by "${clash.name}"`); paintKeyBtn(btn, S().stopKey); return; }
    S().stopKey = acc; save(); renderAll();
  }
  paintKeyBtn(btn, S().stopKey);
}));
$('#stopKeyClear').addEventListener('click', () => { S().stopKey = ''; save(); syncHotkeys(); renderAll(); paintKeyBtn($('#stopKeyCap'), ''); });
navigator.mediaDevices?.addEventListener?.('devicechange', () => { if (!$('#setModal').classList.contains('hidden')) openSettings(); });

/* ---------------- adding sounds ---------------- */
function probeDuration(sound) {
  return new Promise((res) => {
    const a = new Audio(); a.preload = 'metadata';
    a.onloadedmetadata = () => res(a.duration); a.onerror = () => res(0);
    a.src = soundUrl(sound);
    setTimeout(() => res(0), 5000);
  });
}
/* ---------------- converting video clips / other formats to MP3 ---------------- */
function encodeMp3(audioBuf, onProgress) {
  return new Promise((resolve, reject) => {
    const w = new Worker('convert-worker.js');
    const channels = [];
    for (let c = 0; c < Math.min(2, audioBuf.numberOfChannels); c++) channels.push(audioBuf.getChannelData(c).slice());
    w.onmessage = (e) => {
      if (e.data.progress != null) onProgress(e.data.progress);
      if (e.data.done) { w.terminate(); resolve(e.data.done); }
      if (e.data.error) { w.terminate(); reject(new Error(e.data.error)); }
    };
    w.onerror = (e) => { w.terminate(); reject(new Error(e.message)); };
    w.postMessage({ channels, sampleRate: audioBuf.sampleRate, kbps: 192 }, channels.map((c) => c.buffer));
  });
}
async function convertItem(it) {
  try {
    toast(`Converting "${it.name}"…`);
    const res = await fetch(soundUrl(it));
    const buf = await ctxMain.decodeAudioData(await res.arrayBuffer());
    const mp3 = await encodeMp3(buf, (p) => toast(`Converting "${it.name}"… ${p}%`));
    it.file = await window.gb.saveConverted(it.id, it.file, mp3);
    it.convert = false;
    return true;
  } catch (e) {
    console.warn('convert failed', e);
    window.gb.discardFile(it.file);
    toast(`Couldn't get audio out of "${it.name}". The file may have no sound track, or the format isn't supported.`);
    return false;
  }
}

async function addImported(items) {
  const errs = items.filter((i) => i.error);
  if (errs.length) toast(errs.map((e) => e.error).join(' · '));
  items = items.filter((i) => !i.error);
  const ok = [];
  for (const it of items) if (!it.convert || await convertItem(it)) ok.push(it);
  items = ok;
  if (!items.length) { if (!errs.length) toast('No audio or video files found'); return; }
  const cat = (filterCat !== '__all' && filterCat !== '__fav') ? filterCat : '';
  for (const it of items) {
    const m = it.meta || {};
    const s = {
      id: it.id, file: it.file, name: m.name || it.name, emoji: m.emoji || '',
      color: PALETTE.includes(m.color) ? m.color : PALETTE[lib.sounds.length % PALETTE.length],
      volume: typeof m.volume === 'number' ? Math.min(1.5, Math.max(0, m.volume)) : 1,
      hotkey: '', category: it.meta ? (m.category || '') : cat, fav: filterCat === '__fav', loop: !!m.loop,
      start: +m.start || 0, end: +m.end || 0, plays: 0, duration: 0, added: Date.now()
    };
    lib.sounds.push(s);
  }
  renderAll(); save();
  const packs = items.filter((i) => i.meta).length;
  toast(packs ? `Imported ${items.length} sound${items.length > 1 ? 's' : ''} from pack` : `Added ${items.length} sound${items.length > 1 ? 's' : ''}`);
  for (const it of items) {
    const s = lib.sounds.find((x) => x.id === it.id);
    if (s) s.duration = await probeDuration(s);
  }
  renderGrid(); save();
}
window.gb.onImported(({ items, failed }) => {
  if (failed) toast("Some files weren't valid SFXNOTFOUND packs");
  if (items.length) addImported(items);
});
async function pickAndAdd() { addImported(await window.gb.pickSounds()); }

// External file drag & drop
let dragDepth = 0;
const isFileDrag = (e) => e.dataTransfer && [...e.dataTransfer.types].includes('Files');
window.addEventListener('dragenter', (e) => { if (!isFileDrag(e)) return; e.preventDefault(); dragDepth++; $('#drop').classList.remove('hidden'); });
window.addEventListener('dragleave', (e) => { if (!isFileDrag(e)) return; dragDepth--; if (dragDepth <= 0) { dragDepth = 0; $('#drop').classList.add('hidden'); } });
window.addEventListener('dragover', (e) => { if (isFileDrag(e)) e.preventDefault(); });
window.addEventListener('drop', async (e) => {
  if (!isFileDrag(e)) return;
  e.preventDefault(); dragDepth = 0; $('#drop').classList.add('hidden');
  const files = [...e.dataTransfer.files];
  if (files.length) addImported(await window.gb.importFiles(files));
});

// Reorder pads by dragging
let dragId = null;
$('#grid').addEventListener('dragstart', (e) => {
  const pad = e.target.closest('.pad[data-id]'); if (!pad) return;
  dragId = pad.dataset.id; pad.classList.add('dragging');
  e.dataTransfer.effectAllowed = 'move'; e.dataTransfer.setData('text/plain', dragId);
});
$('#grid').addEventListener('dragend', () => { dragId = null; $$('.pad').forEach((p) => p.classList.remove('dragging', 'drop-target')); });
$('#grid').addEventListener('dragover', (e) => {
  if (!dragId) return; e.preventDefault();
  const pad = e.target.closest('.pad[data-id]');
  $$('.pad').forEach((p) => p.classList.toggle('drop-target', p === pad && pad.dataset.id !== dragId));
});
$('#grid').addEventListener('drop', (e) => {
  if (!dragId) return; e.preventDefault();
  const pad = e.target.closest('.pad[data-id]');
  if (pad && pad.dataset.id !== dragId) {
    const from = lib.sounds.findIndex((s) => s.id === dragId);
    const [moved] = lib.sounds.splice(from, 1);
    const to = lib.sounds.findIndex((s) => s.id === pad.dataset.id);
    lib.sounds.splice(from <= to ? to + 1 : to, 0, moved);
    save(); renderGrid();
  }
});

/* ---------------- interactions ---------------- */
$('#grid').addEventListener('click', (e) => {
  if (e.target.closest('#addTile')) return pickAndAdd();
  const pad = e.target.closest('.pad[data-id]'); if (!pad) return;
  const s = lib.sounds.find((x) => x.id === pad.dataset.id); if (!s) return;
  const act = e.target.closest('[data-act]')?.dataset.act;
  if (act === 'edit') return openEdit(s);
  if (act === 'fav') { s.fav = !s.fav; save(); return renderAll(); }
  // clicking a looping sound that's playing stops it
  if (s.loop && [...playing.values()].some((p) => p.sound.id === s.id)) { stopSound(s.id); return refreshPlayingUI(); }
  play(s);
});

// Context menu
$('#grid').addEventListener('contextmenu', (e) => {
  const pad = e.target.closest('.pad[data-id]'); if (!pad) return;
  e.preventDefault();
  const s = lib.sounds.find((x) => x.id === pad.dataset.id);
  const m = $('#ctx');
  m.innerHTML = `
    <button data-m="play">${ICONS.play}Play</button>
    <button data-m="edit">${ICONS.edit}Edit…</button>
    <button data-m="fav">${ICONS.star}${s.fav ? 'Unfavorite' : 'Favorite'}</button>
    <hr><button data-m="del" class="red">${ICONS.trash}Delete</button>`;
  m.classList.remove('hidden');
  const r = m.getBoundingClientRect();
  m.style.left = Math.min(e.clientX, innerWidth - r.width - 8) + 'px';
  m.style.top = Math.min(e.clientY, innerHeight - r.height - 8) + 'px';
  m.onclick = (ev) => {
    const a = ev.target.closest('[data-m]')?.dataset.m; if (!a) return;
    m.classList.add('hidden');
    if (a === 'play') play(s);
    if (a === 'edit') openEdit(s);
    if (a === 'fav') { s.fav = !s.fav; save(); renderAll(); }
    if (a === 'del') deleteSound(s);
  };
});
document.addEventListener('click', (e) => { if (!e.target.closest('#ctx')) $('#ctx').classList.add('hidden'); });

$('#cats').addEventListener('click', (e) => { const b = e.target.closest('[data-cat]'); if (!b) return; filterCat = b.dataset.cat; renderAll(); });
$('#nowPlaying').addEventListener('click', (e) => { const b = e.target.closest('[data-stop]'); if (!b) return; stopInstance(+b.dataset.stop); refreshPlayingUI(); });
$('#search').addEventListener('input', (e) => { query = e.target.value; renderGrid(); });
$('#addBtn').addEventListener('click', pickAndAdd);
$('#emptyAdd').addEventListener('click', pickAndAdd);
$('#stopBtn').addEventListener('click', stopAll);
$('#settingsBtn').addEventListener('click', openSettings);
const LINK_TIPS = {
  YouTube: "YouTube doesn't allow downloading from its site, so those links can't be added. Got the sound as a file? Drop it in.",
  Medal: 'Medal links are web pages, not files. Medal already saves your clips as .mp4 on your PC: find your clips folder in the Medal settings, then drag the clip into this window.',
  TikTok: "TikTok links are web pages, and TikTok doesn't allow downloading from its site. Got the sound as a file? Drop it in.",
  Spotify: "Spotify songs are copy-protected and can't be added. Use an MP3 you own.",
  SoundCloud: "SoundCloud links are web pages. If the artist allows downloads, download the file first and drop it in.",
  Instagram: "Instagram links are web pages, and Instagram doesn't allow downloading from its site.",
  'that site': "That link is a web page, not a file. Paste a link that ends in the file itself (like .mp3 or .mp4), or download it and drop it in."
};
function openLink() {
  $('#linkUrl').value = ''; $('#linkMsg').textContent = ''; $('#linkMsg').className = 'link-msg';
  $('#linkGo').disabled = false; $('#linkGo').textContent = 'Add';
  $('#linkModal').classList.remove('hidden'); setTimeout(() => $('#linkUrl').focus(), 30);
}
async function addFromLink() {
  const url = $('#linkUrl').value.trim();
  if (!url) return;
  $('#linkGo').disabled = true; $('#linkGo').textContent = 'Downloading…'; $('#linkMsg').textContent = '';
  const r = await window.gb.fromUrl(url);
  $('#linkGo').disabled = false; $('#linkGo').textContent = 'Add';
  if (r.error) {
    $('#linkMsg').className = 'link-msg err';
    $('#linkMsg').textContent = r.error === 'page' ? LINK_TIPS[r.site] || LINK_TIPS['that site'] : r.error;
    return;
  }
  closeModals();
  addImported(r.items);
}
$('#linkBtn').addEventListener('click', openLink);
$('#linkGo').addEventListener('click', addFromLink);
$('#linkUrl').addEventListener('keydown', (e) => { if (e.key === 'Enter') addFromLink(); });

$('#packImport').addEventListener('click', async () => {
  const r = await window.gb.importPack();
  if (r && r.error) return toast(r.error);
  if (r && r.items) addImported(r.items);
});
$('#packExport').addEventListener('click', async () => {
  const list = visibleSounds();
  if (!list.length) return toast('Nothing to export here');
  const label = filterCat === '__all' ? 'SFXNOTFOUND pack' : filterCat === '__fav' ? 'Favorites' : filterCat;
  const meta = list.map(({ file, name, emoji, color, volume, category, loop, start, end }) => ({ file, name, emoji, color, volume, category, loop, start, end }));
  const r = await window.gb.exportPack(meta, label);
  if (r && r.error) toast(r.error);
  else if (r && r.count) toast(`Exported ${r.count} sound${r.count > 1 ? 's' : ''} to ${r.name}`);
});
$('#folderBtn').addEventListener('click', () => window.gb.openFolder());
$('#masterVol').addEventListener('input', (e) => {
  setRangeFill(e.target); S().masterVol = e.target.value / 100;
  $('#masterVolVal').textContent = e.target.value + '%'; updateLiveVolumes(); save();
});
$$('[data-close]').forEach((b) => b.addEventListener('click', closeModals));
$$('.modal').forEach((m) => m.addEventListener('mousedown', (e) => { if (e.target === m) closeModals(); }));

document.addEventListener('keydown', (e) => {
  if (capturing) return;
  if (e.ctrlKey && e.code === 'KeyF') { e.preventDefault(); $('#search').focus(); $('#search').select(); }
  if (e.code === 'Escape') {
    if (!$('#ctx').classList.contains('hidden')) return $('#ctx').classList.add('hidden');
    if ($$('.modal').some((m) => !m.classList.contains('hidden'))) return closeModals();
    if (document.activeElement === $('#search') && query) { $('#search').value = ''; query = ''; return renderGrid(); }
    stopAll();
  }
  if (e.code === 'Enter' && !$('#editModal').classList.contains('hidden') && document.activeElement.tagName === 'INPUT') $('#edSave').click();
});

// window controls
$('#minBtn').onclick = () => window.gb.win.min();
$('#maxBtn').onclick = () => window.gb.win.max();
$('#closeBtn').onclick = () => window.gb.win.close();
$('#pinBtn').onclick = () => { S().pinned = !S().pinned; window.gb.win.top(S().pinned); $('#pinBtn').classList.toggle('on', S().pinned); toast(S().pinned ? 'Always on top: on' : 'Always on top: off'); save(); };
$('.titlebar').addEventListener('dblclick', (e) => { if (!e.target.closest('.win-btns')) window.gb.win.max(); });

/* ---------------- what's new ---------------- */
const cmpVer = (a, b) => { const x = a.split('.').map(Number), y = b.split('.').map(Number); for (let i = 0; i < 3; i++) if ((x[i] || 0) !== (y[i] || 0)) return (x[i] || 0) - (y[i] || 0); return 0; };
function parseChangelog(md) {
  return md.split(/^## /m).slice(1).map((chunk) => {
    const [head, ...rest] = chunk.split('\n');
    return { version: head.trim(), body: rest.join('\n').trim() };
  }).filter((x) => /^\d+\.\d+\.\d+$/.test(x.version));
}
function mdToHtml(md) {
  const inline = (t) => esc(t).replace(/\*\*(.+?)\*\*/g, '<b>$1</b>').replace(/`(.+?)`/g, '<code>$1</code>');
  let html = '', inList = false;
  for (const line of md.split('\n')) {
    const li = /^\s*[-*]\s+(.*)$/.exec(line), h = /^###\s+(.*)$/.exec(line);
    if (!li && inList) { html += '</ul>'; inList = false; }
    if (h) html += `<h4>${inline(h[1])}</h4>`;
    else if (li) { if (!inList) { html += '<ul>'; inList = true; } html += `<li>${inline(li[1])}</li>`; }
    else if (line.trim()) html += `<p>${inline(line)}</p>`;
  }
  return html + (inList ? '</ul>' : '');
}
async function showNews(fromVersion) {
  const all = parseChangelog(await window.gb.changelog());
  const cur = await window.gb.version();
  let list = fromVersion ? all.filter((x) => cmpVer(x.version, fromVersion) > 0 && cmpVer(x.version, cur) <= 0) : all;
  list = list.slice(0, fromVersion ? 5 : 20);
  if (!list.length) return;
  $('#newsTitle').textContent = fromVersion ? `Updated to v${cur}` : "What's new";
  $('#newsBody').innerHTML = list.map((x, i) => `<div class="ver">v${esc(x.version)}${i === 0 && x.version === cur ? ' <small>current</small>' : ''}</div>${mdToHtml(x.body)}`).join('');
  $$('.modal').forEach((m) => m.classList.add('hidden'));
  $('#newsModal').classList.remove('hidden');
}
$('#newsBtn').addEventListener('click', () => showNews(null));

/* ---------------- updates ---------------- */
let updDismissed = false;
function showUpd(u) {
  const bar = $('#updBar');
  const status = $('#updStatus');
  if (u.state === 'checking') { status.textContent = 'Checking…'; return; }
  if (u.state === 'none') { status.textContent = "You're on the latest version ✓"; return; }
  if (u.state === 'error') { status.textContent = "Couldn't check for updates right now"; console.warn('update error', u.message); return; }
  if (u.state === 'downloading') {
    if (u.version) { bar.dataset.ver = u.version; $('#updSub').textContent = u.notes || ''; }
    const v = bar.dataset.ver ? ' v' + bar.dataset.ver : '';
    status.textContent = `Downloading${v}… ${u.percent || 0}%`;
    $('#updTitle').textContent = `Downloading update${v}… ${u.percent || 0}%`;
    $('#updProg').style.width = (u.percent || 0) + '%';
    bar.classList.remove('ready'); $('#updGo').classList.add('hidden');
    if (!updDismissed) bar.classList.remove('hidden');
    return;
  }
  if (u.state === 'ready') {
    const v = u.version || bar.dataset.ver || '';
    status.textContent = `v${v} is ready, restart to install`;
    $('#updTitle').textContent = `SFXNOTFOUND v${v} is ready`;
    $('#updSub').textContent = u.notes || 'Restart to get the new version.';
    bar.classList.add('ready'); $('#updGo').classList.remove('hidden');
    updDismissed = false; bar.classList.remove('hidden');
  }
}
window.gb.onUpdate(showUpd);
$('#updGo').addEventListener('click', () => { stopAll(); $('#updTitle').textContent = 'Restarting…'; window.gb.installUpdate(); });
$('#updX').addEventListener('click', () => {
  updDismissed = true; $('#updBar').classList.add('hidden');
  if ($('#updBar').classList.contains('ready')) toast('It will install next time you close SFXNOTFOUND');
});
$('#updCheck').addEventListener('click', async () => {
  $('#updStatus').textContent = 'Checking…';
  const r = await window.gb.checkUpdate();
  if (r && r.state === 'dev') $('#updStatus').textContent = 'Dev mode, updates only work in the installed app';
  if (r && r.state === 'error') $('#updStatus').textContent = "Couldn't check for updates right now";
});

/* ---------------- boot ---------------- */
(async function init() {
  lib = await window.gb.getLibrary();
  lib.sounds = lib.sounds || [];
  lib.settings = { ...defaults, ...(lib.settings || {}) };
  $('#masterVol').value = Math.round(S().masterVol * 100); setRangeFill($('#masterVol'));
  $('#masterVolVal').textContent = $('#masterVol').value + '%';
  if (S().pinned) { window.gb.win.top(true); $('#pinBtn').classList.add('on'); }
  const fixed = lib.sounds.filter((x) => isBareTypingAccel(x.hotkey));
  if (fixed.length) {
    fixed.forEach((x) => { x.hotkey = ''; });
    if (isBareTypingAccel(S().stopKey)) S().stopKey = '';
    save();
    setTimeout(() => toast(`Removed single-key hotkeys that were blocking typing (${fixed.map((x) => x.name).join(', ')}). Set them again with Ctrl/Alt/Shift.`), 800);
  }
  renderAll();
  $('#verLbl').textContent = 'v' + await window.gb.version();
  await applyOutputs();
  syncHotkeys();
  requestAnimationFrame(tick);
  // After an update, show what changed (once). Fresh installs skip this.
  const cur = await window.gb.version();
  const seen = S().lastSeenVersion || (lib.sounds.length ? '1.2.1' : null);
  if (seen && cmpVer(cur, seen) > 0) setTimeout(() => showNews(seen), 900);
  S().lastSeenVersion = cur; save();
  // fill in durations for anything missing
  for (const s of lib.sounds) if (!s.duration) { s.duration = await probeDuration(s); }
  renderGrid(); save();
})();
