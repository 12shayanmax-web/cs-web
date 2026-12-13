import { RealtimeVoiceClient } from './realtime.js';
const $ = (selector, root = document) => root.querySelector(selector);
const $$ = (selector, root = document) => [...root.querySelectorAll(selector)];

const screens = ['device-screen', 'quality-screen', 'menu-screen', 'online-screen', 'offline-screen'];
const QUALITY = {
  low: { label: 'ضعیف', scale: '0.72', aa: 'none', ao: 'depth', aoscale: '0.5', shaftscale: '0.35' },
  medium: { label: 'متوسط', scale: '0.95', aa: 'msaa', ao: 'normal', aoscale: '0.65', shaftscale: '0.5' },
  high: { label: 'عالی', scale: '1.3', aa: 'msaa', ao: 'normal', aoscale: '0.75', shaftscale: '0.65' },
};
const DEFAULT_LAYOUT = {
  stick: { left: 10, top: 72 },
  jump: { left: 87, top: 72 },
  crouch: { left: 73, top: 84 },
  pause: { left: 92, top: 8 },
};
const state = {
  device: null,
  quality: null,
  gameStarted: false,
  paused: false,
  layoutPreview: false,
  editingLayout: false,
  speakerEnabled: true,
  volume: 80,
  micStream: null,
  micContext: null,
  micFrame: 0,
  joystickPointer: null,
  lookPointer: null,
  lookPoint: null,
  pressedKeys: new Set(),
  ...loadLayoutPreferences(),
};

function loadLayoutPreferences() {
  try {
    const saved = JSON.parse(localStorage.getItem('csweb.mobileLayout') || '{}');
    const positions = saved.positions || saved; // accepts the earlier positions-only format
    const clamp = (value, min, max, fallback) => Number.isFinite(Number(value)) ? Math.min(max, Math.max(min, Number(value))) : fallback;
    return {
      layout: { ...structuredClone(DEFAULT_LAYOUT), ...positions },
      layoutSize: clamp(saved.size, 75, 135, 100),
      layoutOpacity: clamp(saved.opacity, 35, 100, 80),
    };
  } catch { return { layout: structuredClone(DEFAULT_LAYOUT), layoutSize: 100, layoutOpacity: 80 }; }
}
function saveLayout() {
  try { localStorage.setItem('csweb.mobileLayout', JSON.stringify({ positions: state.layout, size: state.layoutSize, opacity: state.layoutOpacity })); } catch { /* private browsing */ }
}
function showScreen(id) {
  for (const screen of screens) $(`#${screen}`).classList.toggle('active', screen === id);
}
function toast(message) {
  const node = $('#toast');
  node.textContent = message;
  node.classList.add('visible');
  clearTimeout(toast.timer);
  toast.timer = setTimeout(() => node.classList.remove('visible'), 3200);
}
function selectCard(selector, value, attr) {
  $$(selector).forEach((el) => el.classList.toggle('selected', el.dataset[attr] === value));
}

// Setup flow: device first, then graphics profile.
$$('[data-device]').forEach((button) => button.addEventListener('click', () => {
  state.device = button.dataset.device;
  selectCard('[data-device]', state.device, 'device');
  $('#device-continue').disabled = false;
}));
$('#device-continue').addEventListener('click', () => {
  if (!state.device) return;
  const preferred = state.device === 'mobile' ? 'low' : 'medium';
  state.quality = preferred;
  selectCard('[data-quality]', preferred, 'quality');
  $('#quality-continue').disabled = false;
  showScreen('quality-screen');
  document.body.dataset.device = state.device;
});
$$('[data-quality]').forEach((button) => button.addEventListener('click', () => {
  state.quality = button.dataset.quality;
  selectCard('[data-quality]', state.quality, 'quality');
  $('#quality-continue').disabled = false;
}));
$('#back-to-device').addEventListener('click', () => showScreen('device-screen'));
$('#quality-continue').addEventListener('click', () => {
  if (!state.quality) return;
  $('#selected-device-label').textContent = state.device === 'mobile' ? 'موبایل' : 'رایانه';
  $('#selected-quality-label').textContent = `کیفیت ${QUALITY[state.quality].label}`;
  $('#mobile-settings').hidden = state.device !== 'mobile';
  showScreen('menu-screen');
});
$('#change-setup').addEventListener('click', () => showScreen('device-screen'));
const realtime = new RealtimeVoiceClient({
  status(message) {
    $('#connection-status').textContent = message;
    const connected = message.includes('وصل') || message.includes('متصل');
    $('#connection-indicator').classList.toggle('connected', connected);
  },
  error(message) {
    toast(message);
    $('#voice-status').textContent = message;
  },
  notice(message) {
    toast(message);
  },
  mic(enabled) {
    const button = $('#mic-toggle');
    button.setAttribute('aria-pressed', String(enabled));
    button.textContent = enabled ? 'خاموش‌کردن میکروفون' : 'روشن‌کردن میکروفون';
    button.disabled = !realtime.room;
    $('#voice-status').textContent = enabled
      ? 'میکروفون روشن است؛ صدای تو فقط به اعضای همین اتاق ارسال می‌شود'
      : 'میکروفون خاموش است؛ صدایی ارسال نمی‌شود';
  },
  speaker(enabled) {
    $('#speaker-toggle').setAttribute('aria-pressed', String(enabled));
    $('#speaker-toggle').textContent = enabled ? 'صدای دیگران: روشن' : 'صدای دیگران: خاموش';
  },
  room(room) {
    renderActiveRoom(room);
  },
  rooms(rooms) {
    renderPublicRooms(rooms);
  }
});

const nicknameInput = $('#online-nickname');
try {
  nicknameInput.value = localStorage.getItem('csweb.nickname') || '';
} catch { /* storage may be disabled */ }
function getOnlineNickname() {
  const value = nicknameInput.value.trim().slice(0, 20);
  if (!value) {
    nicknameInput.focus();
    throw new Error('اول یک نام نمایشی وارد کن');
  }
  try { localStorage.setItem('csweb.nickname', value); } catch { /* storage may be disabled */ }
  return value;
}
function renderActiveRoom(room) {
  const panel = $('#room-panel');
  panel.hidden = !room;
  $('#mic-toggle').disabled = !room;
  if (!room) {
    $('#room-players').replaceChildren();
    return;
  }
  $('#active-room-name').textContent = room.name || 'اتاق آنلاین';
  $('#room-code-value').textContent = room.code || '------';
  const players = Array.isArray(room.players) ? room.players : [];
  $('#room-player-count').textContent = players.length.toLocaleString('fa-IR') + ' / ' + Number(room.maxPlayers || 6).toLocaleString('fa-IR');
  const list = $('#room-players');
  list.replaceChildren();
  for (const player of players) {
    const card = document.createElement('div');
    card.className = 'room-player';
    const avatar = document.createElement('span');
    avatar.className = 'room-player-avatar';
    avatar.textContent = (player.nickname || 'P').slice(0, 2).toUpperCase();
    const name = document.createElement('span');
    name.className = 'room-player-name';
    name.textContent = player.nickname || 'بازیکن';
    const role = document.createElement('span');
    role.className = 'room-player-role';
    role.textContent = player.id === room.hostId ? 'میزبان' : 'بازیکن';
    const mic = document.createElement('span');
    mic.className = 'room-player-mic';
    mic.textContent = player.muted ? '×' : '♫';
    mic.title = player.muted ? 'میکروفون خاموش' : 'میکروفون روشن';
    card.append(avatar, name, role, mic);
    list.append(card);
  }
}
function renderPublicRooms(rooms) {
  const list = $('#public-room-list');
  const items = Array.isArray(rooms) ? rooms : [];
  $('#room-list-count').textContent = items.length.toLocaleString('fa-IR') + ' اتاق';
  list.replaceChildren();
  if (!items.length) {
    const empty = document.createElement('p');
    empty.className = 'empty-rooms';
    empty.textContent = 'فعلاً اتاق بازی برای ورود وجود ندارد؛ می‌توانی اولین اتاق را بسازی';
    list.append(empty);
    return;
  }
  for (const room of items) {
    const card = document.createElement('div');
    card.className = 'public-room';
    const info = document.createElement('div');
    info.className = 'public-room-info';
    const title = document.createElement('b');
    title.textContent = room.name || 'اتاق دوستان';
    const detail = document.createElement('small');
    detail.textContent = Number(room.players || 0).toLocaleString('fa-IR') + ' از ' + Number(room.maxPlayers || 6).toLocaleString('fa-IR') + ' بازیکن';
    info.append(title, detail);
    const code = document.createElement('span');
    code.className = 'public-room-code';
    code.textContent = room.code || '';
    const button = document.createElement('button');
    button.type = 'button';
    button.textContent = 'پیوستن';
    button.disabled = Boolean(realtime.room) || Number(room.players) >= Number(room.maxPlayers);
    button.addEventListener('click', async () => {
      try {
        await realtime.joinRoom(room.code, getOnlineNickname());
      } catch (error) {
        toast(error.message || 'اتصال به اتاق انجام نشد');
      }
    });
    card.append(info, code, button);
    list.append(card);
  }
}
async function connectRealtime() {
  try {
    await realtime.connect();
    realtime.refreshRooms();
  } catch (error) {
    $('#connection-status').textContent = error.message || 'اتصال به سرور برقرار نشد';
    $('#connection-indicator').classList.remove('connected');
  }
}
$('#open-online').addEventListener('click', () => {
  showScreen('online-screen');
  connectRealtime();
});
$('#refresh-rooms').addEventListener('click', connectRealtime);
$('#create-room').addEventListener('click', async () => {
  try {
    const nickname = getOnlineNickname();
    await realtime.createRoom($('#room-name').value.trim() || 'اتاق دوستان', nickname);
  } catch (error) {
    toast(error.message || 'ساخت اتاق انجام نشد');
  }
});
$('#join-room').addEventListener('click', async () => {
  try {
    const code = $('#room-code').value.trim().toUpperCase();
    if (code.length !== 6) throw new Error('کد اتاق باید ۶ حرف یا عدد داشته باشد');
    await realtime.joinRoom(code, getOnlineNickname());
  } catch (error) {
    toast(error.message || 'ورود به اتاق انجام نشد');
  }
});
$('#leave-room').addEventListener('click', () => realtime.leaveRoom());
$('#mic-toggle').addEventListener('click', async () => {
  const button = $('#mic-toggle');
  button.disabled = true;
  try {
    await realtime.setMicrophone(!realtime.micEnabled);
  } catch (error) {
    toast(error.message || 'دسترسی به میکروفون انجام نشد');
    $('#voice-status').textContent = error.message || 'میکروفون در دسترس نیست';
  } finally {
    button.disabled = !realtime.room;
  }
});
$('#speaker-toggle').addEventListener('click', () => realtime.setSpeaker(!realtime.speakerEnabled));
$('#copy-room-code').addEventListener('click', async () => {
  const code = $('#room-code-value').textContent;
  if (!code || code === '------') return;
  try {
    await navigator.clipboard.writeText(code);
    toast('کد اتاق کپی شد');
  } catch {
    toast('کپی خودکار ممکن نیست؛ کد را دستی بردار');
  }
});
window.addEventListener('pagehide', () => { realtime.close().catch(() => {}); });
$('#online-back').addEventListener('click', () => showScreen('menu-screen'));
$('#open-offline').addEventListener('click', () => showScreen('offline-screen'));
$('#offline-back').addEventListener('click', () => showScreen('menu-screen'));

// Game frame is the uploaded Three.js project, pinned as a Git submodule in this repository.
const frame = $('#game-frame');
function gameWindow() { try { return frame.contentWindow; } catch { return null; } }
function getGame() { return gameWindow()?.__game || null; }
function getInput() { return getGame()?.input || null; }
function setGameVolume() {
  const audio = getGame()?.audio;
  if (!audio) return;
  audio.setMuted(!state.speakerEnabled || state.volume === 0);
  if (audio.master && audio.ctx) audio.master.gain.setTargetAtTime(state.speakerEnabled ? state.volume / 100 * 0.9 : 0, audio.ctx.currentTime, 0.06);
}
function buildGameUrl() {
  const q = QUALITY[state.quality] || QUALITY.medium;
  const params = new URLSearchParams({ scale: q.scale, aa: q.aa, ao: q.ao, aoscale: q.aoscale, shaftscale: q.shaftscale });
  if (state.device === 'mobile') params.set('mobile', '1');
  return `./game/?${params.toString()}`;
}
function localizeGameFrame() {
  const doc = frame.contentDocument;
  if (!doc) return;
  const mapLine = $('.map', doc);
  const cta = $('.cta', doc);
  const hint = $('.hint', doc);
  const loading = $('#loading', doc);
  if (mapLine) mapLine.innerHTML = 'CSWEB <span>حالت آفلاین</span> · تمرین محلی';
  if (cta) cta.textContent = 'برای شروع لمس کن';
  if (hint) hint.textContent = state.device === 'mobile' ? 'حرکت با جوی‌استیک · چرخاندن دید با کشیدن انگشت' : 'W A S D حرکت · ماوس چرخاندن دید · Esc توقف';
  if (loading) loading.textContent = 'در حال آماده‌سازی محیط سه‌بعدی…';
}
function launchGame() {
  $('#offline-screen').classList.remove('active');
  $('#game-screen').hidden = false;
  document.body.classList.add('in-game');
  state.gameStarted = false;
  $('#touch-hint').classList.remove('dismissed');
  $('#touch-layer').hidden = state.device !== 'mobile';
  $('#touch-layer').classList.remove('active');
  frame.addEventListener('load', onFrameLoad, { once: true });
  frame.src = buildGameUrl();
}
function onFrameLoad() {
  localizeGameFrame();
  const inputWatcher = () => {
    const input = getInput();
    if (input?.forceLocked) {
      state.gameStarted = true;
      $('#touch-hint').classList.add('dismissed');
      $('#touch-layer').classList.toggle('active', state.device === 'mobile');
      setGameVolume();
      return;
    }
    if (!$('#game-screen').hidden) setTimeout(inputWatcher, 220);
  };
  setTimeout(inputWatcher, 220);
}
$('#launch-game').addEventListener('click', launchGame);
$('#leave-game').addEventListener('click', leaveGame);
function leaveGame() {
  releaseAllKeys();
  try { frame.contentDocument?.exitPointerLock?.(); } catch { /* frame may already be navigating */ }
  state.gameStarted = false;
  state.paused = false;
  $('#touch-layer').classList.remove('active');
  $('#game-screen').hidden = true;
  document.body.classList.remove('in-game');
  frame.src = 'about:blank';
  showScreen('menu-screen');
}

// Settings panel and audio controls.
const settingsPanel = $('#settings-panel');
function openSettings() {
  settingsPanel.hidden = false;
  $('#settings-backdrop').hidden = false;
  $('#mobile-settings').hidden = state.device !== 'mobile';
  $('#speaker-switch').setAttribute('aria-checked', String(state.speakerEnabled));
}
function closeSettings() {
  settingsPanel.hidden = true;
  $('#settings-backdrop').hidden = true;
  if (state.editingLayout) { state.editingLayout = false; touchLayer.classList.remove('editing'); $('#edit-hint').hidden = true; saveLayout(); }
  if (state.paused) resumeMobileGame();
  else if (!$('#game-screen').hidden) setGameVolume();
  if (state.micStream) stopMicTest();
}
function resumeMobileGame() {
  const input = getInput();
  if (input) { input.forceLocked = true; input.enabled = true; }
  state.paused = false;
  state.gameStarted = true;
  $('#touch-layer').classList.toggle('active', state.device === 'mobile');
}
$('#open-settings').addEventListener('click', openSettings);
$('#game-settings').addEventListener('click', openSettings);
$('#mobile-pause').addEventListener('click', () => {
  if (state.editingLayout) return;
  const input = getInput();
  if (input) { input.forceLocked = false; input.enabled = false; }
  releaseAllKeys();
  state.paused = true;
  state.gameStarted = false;
  $('#touch-layer').classList.remove('active');
  openSettings();
});
$('#close-settings').addEventListener('click', closeSettings);
$('#settings-done').addEventListener('click', closeSettings);
$('#settings-backdrop').addEventListener('click', closeSettings);
$('#speaker-switch').addEventListener('click', () => {
  state.speakerEnabled = !state.speakerEnabled;
  $('#speaker-switch').setAttribute('aria-checked', String(state.speakerEnabled));
  setGameVolume();
});
$('#volume-slider').addEventListener('input', (event) => {
  state.volume = Number(event.target.value);
  $('#volume-value').textContent = `${state.volume}%`;
  setGameVolume();
});
$('#speaker-test').addEventListener('click', () => {
  if (!state.speakerEnabled || state.volume === 0) { toast('ابتدا بلندگو را روشن کن'); return; }
  try {
    const AudioCtx = window.AudioContext || window.webkitAudioContext;
    const ctx = new AudioCtx();
    const oscillator = ctx.createOscillator();
    const gain = ctx.createGain();
    oscillator.type = 'sine'; oscillator.frequency.value = 660;
    gain.gain.value = state.volume / 100 * 0.12;
    oscillator.connect(gain); gain.connect(ctx.destination);
    oscillator.start(); oscillator.stop(ctx.currentTime + 0.22);
    oscillator.onended = () => ctx.close();
  } catch { toast('پخش صدای آزمایشی در این مرورگر پشتیبانی نمی‌شود'); }
});

// Local microphone meter. No audio is sent to another player.
async function stopMicTest({ updateStatus = true } = {}) {
  if (state.micFrame) cancelAnimationFrame(state.micFrame);
  state.micFrame = 0;
  state.micStream?.getTracks().forEach((track) => track.stop());
  state.micStream = null;
  if (state.micContext) await state.micContext.close().catch(() => {});
  state.micContext = null;
  $('#mic-meter-fill').style.width = '0%';
  if (updateStatus) $('#mic-status').textContent = 'آزمایش متوقف شد';
  $('#mic-test').textContent = 'شروع تست';
  $('#mic-test').dataset.active = 'false';
}
$('#mic-test').addEventListener('click', async () => {
  if (state.micStream) { await stopMicTest(); return; }
  if (!navigator.mediaDevices?.getUserMedia) { $('#mic-status').textContent = 'دسترسی میکروفون در این مرورگر در دسترس نیست'; return; }
  try {
    state.micStream = await navigator.mediaDevices.getUserMedia({ audio: true });
    const AudioCtx = window.AudioContext || window.webkitAudioContext;
    state.micContext = new AudioCtx();
    const source = state.micContext.createMediaStreamSource(state.micStream);
    const analyser = state.micContext.createAnalyser(); analyser.fftSize = 512;
    source.connect(analyser);
    const samples = new Uint8Array(analyser.frequencyBinCount);
    $('#mic-status').textContent = 'میکروفون فعاله؛ صحبت کن';
    $('#mic-test').textContent = 'توقف تست';
    $('#mic-test').dataset.active = 'true';
    const renderMeter = () => {
      if (!state.micStream) return;
      analyser.getByteTimeDomainData(samples);
      let sum = 0;
      for (const value of samples) { const n = (value - 128) / 128; sum += n * n; }
      const level = Math.min(100, Math.round(Math.sqrt(sum / samples.length) * 260));
      $('#mic-meter-fill').style.width = `${level}%`;
      state.micFrame = requestAnimationFrame(renderMeter);
    };
    renderMeter();
  } catch (error) {
    const message = error?.name === 'NotAllowedError' ? 'اجازه میکروفون داده نشد' : 'میکروفون پیدا نشد یا قابل دسترسی نیست';
    await stopMicTest({ updateStatus: false });
    $('#mic-status').textContent = message;
  }
});

// Mobile touch layout: a virtual movement stick, look drag surface, jump/crouch and a pause key.
const touchLayer = $('#touch-layer');
const stick = $('#mobile-stick');
const knob = $('#stick-knob');
const lookZone = $('#look-zone');
const controls = { stick, jump: $('#mobile-jump'), crouch: $('#mobile-crouch'), pause: $('#mobile-pause') };
function applyLayout() {
  for (const [key, element] of Object.entries(controls)) {
    const pos = state.layout[key] || DEFAULT_LAYOUT[key];
    element.style.left = `${pos.left}%`;
    element.style.top = `${pos.top}%`;
  }
  touchLayer.style.setProperty('--control-scale', String(state.layoutSize / 100));
  touchLayer.style.setProperty('--control-opacity', String(state.layoutOpacity / 100));
  $('#control-size').value = String(state.layoutSize);
  $('#control-size-value').textContent = `${state.layoutSize}%`;
  $('#control-opacity').value = String(state.layoutOpacity);
  $('#control-opacity-value').textContent = `${state.layoutOpacity}%`;
}
applyLayout();
$('#control-size').addEventListener('input', (event) => { state.layoutSize = Number(event.target.value); applyLayout(); saveLayout(); });
$('#control-opacity').addEventListener('input', (event) => { state.layoutOpacity = Number(event.target.value); applyLayout(); saveLayout(); });
$('#edit-layout').addEventListener('click', () => {
  if (state.device !== 'mobile') { toast('چیدمان لمسی فقط برای موبایل فعال است'); return; }
  if ($('#game-screen').hidden) {
    state.layoutPreview = true;
    $('#game-screen').hidden = false;
    $('#game-screen').classList.add('layout-preview');
    touchLayer.hidden = false;
  }
  releaseAllKeys();
  settingsPanel.hidden = true;
  $('#settings-backdrop').hidden = true;
  state.editingLayout = true;
  touchLayer.classList.add('active', 'editing');
  $('#edit-hint').hidden = false;
});
function finishLayoutEdit() {
  state.editingLayout = false;
  touchLayer.classList.remove('editing');
  $('#edit-hint').hidden = true;
  saveLayout();
  if (state.layoutPreview) {
    state.layoutPreview = false;
    $('#game-screen').classList.remove('layout-preview');
    $('#game-screen').hidden = true;
    touchLayer.classList.remove('active');
    touchLayer.hidden = true;
  } else if (!state.gameStarted) touchLayer.classList.remove('active');
  openSettings();
}
$('#finish-layout-edit').addEventListener('click', () => { finishLayoutEdit(); releaseAllKeys(); });
$('#reset-layout').addEventListener('click', () => {
  state.layout = structuredClone(DEFAULT_LAYOUT); state.layoutSize = 100; state.layoutOpacity = 80;
  saveLayout(); applyLayout(); toast('چیدمان به حالت اولیه برگشت');
});
function setKey(code, down) {
  const input = getInput();
  if (!input) return;
  if (down) {
    if (!input.keys.has(code)) input.pressed.add(code);
    input.keys.add(code);
  } else {
    input.keys.delete(code);
    input.pressed.delete(code);
  }
}
function releaseAllKeys() {
  for (const code of ['KeyW', 'KeyA', 'KeyS', 'KeyD', 'Space', 'KeyC']) setKey(code, false);
  state.pressedKeys.clear();
  state.joystickPointer = null; state.lookPointer = null; state.lookPoint = null;
  knob.style.transform = 'translate(-50%, -50%)';
}
function updateStick(event) {
  const rect = stick.getBoundingClientRect();
  const radius = rect.width * 0.34;
  const cx = rect.left + rect.width / 2;
  const cy = rect.top + rect.height / 2;
  let dx = event.clientX - cx, dy = event.clientY - cy;
  const length = Math.hypot(dx, dy);
  if (length > radius) { dx = dx / length * radius; dy = dy / length * radius; }
  knob.style.transform = `translate(calc(-50% + ${dx}px), calc(-50% + ${dy}px))`;
  const nx = dx / radius, ny = dy / radius;
  const next = new Set();
  if (ny < -0.28) next.add('KeyW');
  if (ny > 0.28) next.add('KeyS');
  if (nx < -0.28) next.add('KeyA');
  if (nx > 0.28) next.add('KeyD');
  for (const code of ['KeyW', 'KeyA', 'KeyS', 'KeyD']) setKey(code, next.has(code));
}
stick.addEventListener('pointerdown', (event) => {
  if (state.editingLayout) return;
  event.preventDefault(); event.stopPropagation();
  state.joystickPointer = event.pointerId;
  stick.setPointerCapture(event.pointerId);
  updateStick(event);
});
stick.addEventListener('pointermove', (event) => {
  if (state.joystickPointer !== event.pointerId || state.editingLayout) return;
  event.preventDefault(); updateStick(event);
});
function endStick(event) {
  if (state.joystickPointer !== event.pointerId) return;
  state.joystickPointer = null;
  for (const code of ['KeyW', 'KeyA', 'KeyS', 'KeyD']) setKey(code, false);
  knob.style.transform = 'translate(-50%, -50%)';
}
stick.addEventListener('pointerup', endStick);
stick.addEventListener('pointercancel', endStick);
lookZone.addEventListener('pointerdown', (event) => {
  if (state.editingLayout || state.device !== 'mobile' || $('#game-screen').hidden) return;
  if (event.clientX < innerWidth * 0.44) return;
  state.lookPointer = event.pointerId;
  state.lookPoint = { x: event.clientX, y: event.clientY };
  lookZone.setPointerCapture(event.pointerId);
});
lookZone.addEventListener('pointermove', (event) => {
  if (state.lookPointer !== event.pointerId || !state.lookPoint || state.editingLayout) return;
  const dx = event.clientX - state.lookPoint.x;
  const dy = event.clientY - state.lookPoint.y;
  state.lookPoint = { x: event.clientX, y: event.clientY };
  const input = getInput();
  if (input?.enabled) { input.mouseDX += dx * 2.0; input.mouseDY += dy * 2.0; }
});
function endLook(event) { if (state.lookPointer === event.pointerId) { state.lookPointer = null; state.lookPoint = null; } }
lookZone.addEventListener('pointerup', endLook);
lookZone.addEventListener('pointercancel', endLook);
for (const [button, code] of [[controls.jump, 'Space'], [controls.crouch, 'KeyC']]) {
  button.addEventListener('pointerdown', (event) => {
    if (state.editingLayout) return;
    event.preventDefault(); event.stopPropagation(); button.setPointerCapture(event.pointerId); setKey(code, true);
  });
  const up = (event) => { setKey(code, false); };
  button.addEventListener('pointerup', up); button.addEventListener('pointercancel', up); button.addEventListener('lostpointercapture', up);
}

// Drag controls while editing. Positions are stored as percentages of the game viewport.
for (const [key, element] of Object.entries(controls)) {
  let drag = null;
  element.addEventListener('pointerdown', (event) => {
    if (!state.editingLayout) return;
    event.preventDefault(); event.stopPropagation();
    element.setPointerCapture(event.pointerId);
    const stage = $('#game-screen').getBoundingClientRect();
    const rect = element.getBoundingClientRect();
    drag = { offsetX: event.clientX - rect.left, offsetY: event.clientY - rect.top, stage };
  });
  element.addEventListener('pointermove', (event) => {
    if (!drag || !state.editingLayout) return;
    const x = Math.max(element.offsetWidth / 2, Math.min(drag.stage.width - element.offsetWidth / 2, event.clientX - drag.stage.left - drag.offsetX + element.offsetWidth / 2));
    const y = Math.max(element.offsetHeight / 2, Math.min(drag.stage.height - element.offsetHeight / 2, event.clientY - drag.stage.top - drag.offsetY + element.offsetHeight / 2));
    const left = Math.round(x / drag.stage.width * 100);
    const top = Math.round(y / drag.stage.height * 100);
    element.style.left = `${left}%`; element.style.top = `${top}%`;
    state.layout[key] = { left, top };
  });
  const release = () => { if (drag) { drag = null; saveLayout(); } };
  element.addEventListener('pointerup', release);
  element.addEventListener('pointercancel', release);
}

// Keep the game tab readable on phones and reset pressed state when the browser loses focus.
window.addEventListener('blur', releaseAllKeys);
document.addEventListener('visibilitychange', () => { if (document.hidden) { releaseAllKeys(); if (state.micStream) stopMicTest(); } });
window.addEventListener('pagehide', () => { releaseAllKeys(); if (state.micStream) stopMicTest(); });
window.addEventListener('resize', applyLayout);

// Start from the requested device-choice screen; do not silently guess the player's input device.
$('#device-screen').classList.add('active');
