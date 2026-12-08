import './style.css';
import { PiezoSynth } from './audio/piezo-synth.js';
import { SnakeEngine } from './game/snake-engine.js';
import { getStrings } from './i18n.js';
import { LcdRenderer } from './lcd/lcd-renderer.js';
import { Phone3310 } from './scene/phone-3310.js';
import { PhoneStage } from './scene/stage.js';

const canvas = document.getElementById('scene-canvas');
const webglFallbackEl = document.getElementById('webgl-fallback');
const webglErrorTitleEl = document.getElementById('webgl-error-title');
const webglErrorBodyEl = document.getElementById('webgl-error-body');
const webglContextBannerEl = document.getElementById('webgl-context-banner');
const btnPad = document.getElementById('btn-pad');
const btnBacklight = document.getElementById('btn-backlight');
const btnSound = document.getElementById('btn-sound');
const brandSub = document.getElementById('brand-sub');
const hudToolbar = document.getElementById('hud-toolbar');
const groupCam = document.getElementById('group-cam');
const groupLang = document.getElementById('group-lang');
const groupCovers = document.getElementById('group-covers');
const touchPadEl = document.getElementById('touch-pad');
const dpadZone = document.getElementById('dpad-zone');
const padLabelSelect = document.getElementById('pad-label-select');
const padLabelBack = document.getElementById('pad-label-back');
const dpadButtons = Array.from(document.querySelectorAll('[data-pad-dir]'));
const padActionButtons = Array.from(document.querySelectorAll('[data-pad-action]'));
const camButtons = Array.from(document.querySelectorAll('[data-cam]'));
const langButtons = Array.from(document.querySelectorAll('[data-lang]'));
const coverButtons = Array.from(document.querySelectorAll('[data-cover]'));

const hintEls = {
  move: document.getElementById('hint-move'),
  select: document.getElementById('hint-select'),
  pause: document.getElementById('hint-pause'),
  cam: document.getElementById('hint-cam'),
  led: document.getElementById('hint-led'),
  sound: document.getElementById('hint-sound'),
  pad: document.getElementById('hint-pad'),
  touch: document.getElementById('hint-touch'),
};

function getSafeStorage() {
  try {
    return window.localStorage;
  } catch {
    return undefined;
  }
}

const safeStorage = getSafeStorage();

function loadSavedLang() {
  try {
    const saved = safeStorage?.getItem('snake3310_lang');
    return saved === 'en' ? 'en' : 'ru';
  } catch {
    return 'ru';
  }
}

function loadSavedPadPref() {
  try {
    const saved = safeStorage?.getItem('snake3310_pad');
    if (saved === 'on') return true;
    if (saved === 'off') return false;
  } catch {
    // Ignore restricted storage
  }
  const coarsePointer = window.matchMedia?.('(hover: none) and (pointer: coarse)')?.matches ?? false;
  const mobilePortrait = window.innerWidth <= 680 && window.innerHeight > window.innerWidth;
  return coarsePointer || mobilePortrait;
}

let currentLang = loadSavedLang();
let padEnabled = loadSavedPadPref();

const synth = new PiezoSynth();
const lcd = new LcdRenderer(currentLang);

let backlightOn = true;

const engine = new SnakeEngine({
  storage: safeStorage,
  onEvent(evt) {
    switch (evt.type) {
      case 'nav':
        synth.playNav();
        break;
      case 'select':
        synth.playSelect();
        break;
      case 'back':
        synth.playBack();
        break;
      case 'start':
        synth.playStart();
        break;
      case 'eat':
        synth.playEat();
        break;
      case 'bonus-spawn':
        synth.playBonusSpawn();
        break;
      case 'bonus':
        synth.playBonusEat();
        break;
      case 'gameover':
        synth.playGameOver();
        break;
      case 'victory':
        synth.playVictory();
        break;
      case 'sound-toggle':
        synth.setEnabled(evt.enabled);
        syncHudButtons();
        if (evt.enabled) synth.playSelect();
        break;
    }
  },
});

synth.setEnabled(engine.soundEnabled);

const phone = new Phone3310(lcd);

function triggerPhoneKey(keyId) {
  synth.unlock();
  phone.triggerKeyPress(keyId);

  switch (keyId) {
    case '2':
    case 'up':
      engine.setDirection('up');
      break;
    case '8':
    case 'down':
      engine.setDirection('down');
      break;
    case '4':
      engine.setDirection('left');
      break;
    case '6':
      engine.setDirection('right');
      break;
    case 'select':
    case '5':
      engine.pressSelect();
      break;
    case 'back':
      engine.pressBack();
      break;
    case 'star':
      toggleBacklight();
      synth.playKeyClick();
      break;
    case 'hash':
      engine.toggleSound();
      break;
    default:
      synth.playKeyClick();
      break;
  }
}

let rafId = null;
let stage = null;
let webglUnavailable = false;
let lastTime = performance.now();
const startTime = lastTime;
let lcdPersistenceTailMs = 0;

function stopAnimationLoop() {
  if (rafId !== null) {
    cancelAnimationFrame(rafId);
    rafId = null;
  }
}

function startAnimationLoop() {
  if (!stage || stage.contextLost || rafId !== null) return;
  lastTime = performance.now();
  rafId = requestAnimationFrame(animate);
}

try {
  stage = new PhoneStage(canvas, phone, {
    onKeyClick: triggerPhoneKey,
    onContextLost() {
      if (engine.mode === 'playing') {
        engine.pauseToMenu();
      }
      resetTouchPadState();
      stopAnimationLoop();
      if (webglContextBannerEl) webglContextBannerEl.hidden = false;
    },
    onContextRestored() {
      if (webglContextBannerEl) webglContextBannerEl.hidden = true;
      lcd.render(engine, Math.max(0, performance.now() - startTime));
      lcd.stepPersistence(1, true);
      phone.updateLcd(true);
      startAnimationLoop();
    },
  });
} catch {
  webglUnavailable = true;
  stage = null;
  if (webglFallbackEl) webglFallbackEl.hidden = false;
}

function isTouchPadEffectivelyVisible() {
  return Boolean(stage && padEnabled && stage.cameraMode !== 'orbit');
}

function setCamera(mode) {
  if (!stage) return;
  stage.setCameraMode(mode);
  for (const btn of camButtons) {
    const active = btn.dataset.cam === mode;
    btn.classList.toggle('active', active);
    btn.setAttribute('aria-pressed', String(active));
  }
  syncTouchPadVisibility(false);
}

function syncTouchPadVisibility(snapCamera = false) {
  const showPad = isTouchPadEffectivelyVisible();
  if (!showPad) {
    resetTouchPadState();
  }
  touchPadEl.hidden = !showPad;
  document.body.classList.toggle('pad-visible', showPad);
  stage?.setTouchPadVisible(showPad, snapCamera);
  syncHudButtons();
}

function setPadEnabled(enabled, persist = true) {
  if (!stage) return;
  padEnabled = Boolean(enabled);
  if (persist) {
    try {
      safeStorage?.setItem('snake3310_pad', padEnabled ? 'on' : 'off');
    } catch {
      // Ignore restricted storage
    }
  }
  // If user turns pad ON while in 3D Orbit, switch smoothly back to Play so the pad appears immediately
  if (padEnabled && stage.cameraMode === 'orbit') {
    setCamera('play');
    return;
  }
  syncTouchPadVisibility(false);
}

function toggleBacklight() {
  backlightOn = !backlightOn;
  phone.setBacklight(backlightOn);
  syncHudButtons();
}

function syncHudButtons() {
  const showPad = isTouchPadEffectivelyVisible();
  btnPad.classList.toggle('active', showPad);
  btnPad.setAttribute('aria-pressed', String(showPad));
  btnBacklight.classList.toggle('active', backlightOn);
  btnBacklight.setAttribute('aria-pressed', String(backlightOn));
  btnSound.classList.toggle('active', engine.soundEnabled);
  btnSound.setAttribute('aria-pressed', String(engine.soundEnabled));

  if (webglUnavailable) {
    for (const btn of [...camButtons, ...coverButtons, btnPad, btnBacklight, btnSound]) {
      btn.disabled = true;
    }
  }
}

function setLanguage(lang) {
  currentLang = lang === 'en' ? 'en' : 'ru';
  lcd.setLang(currentLang);
  try {
    safeStorage?.setItem('snake3310_lang', currentLang);
  } catch {
    // Ignore restricted storage
  }

  const s = getStrings(currentLang);
  document.documentElement.lang = currentLang;
  document.title = s.pageTitle;
  canvas.setAttribute('aria-label', s.canvasLabel);
  brandSub.textContent = s.brandSub;
  hudToolbar.setAttribute('aria-label', s.toolbarLabel);
  groupCam.setAttribute('aria-label', s.camGroupLabel);
  groupLang.setAttribute('aria-label', s.langGroupLabel);
  groupCovers.setAttribute('aria-label', s.coverGroupLabel);

  if (webglErrorTitleEl) {
    webglErrorTitleEl.textContent =
      s.webglErrorTitle ?? (currentLang === 'en' ? 'WebGL unavailable' : 'WebGL недоступен');
  }
  if (webglErrorBodyEl) {
    webglErrorBodyEl.textContent =
      s.webglErrorBody ??
      (currentLang === 'en'
        ? 'Could not initialize the 3D renderer. Enable hardware acceleration or WebGL in your browser settings and reload the page.'
        : 'Не удалось инициализировать 3D-рендерер. Включите аппаратное ускорение или WebGL в настройках браузера и перезагрузите страницу.');
  }
  if (webglContextBannerEl) {
    webglContextBannerEl.textContent =
      s.webglContextLost ??
      (currentLang === 'en'
        ? 'WebGL context lost — waiting to restore…'
        : 'Контекст WebGL потерян — ожидание восстановления…');
  }

  for (const btn of camButtons) {
    if (btn.dataset.cam === 'play') {
      btn.textContent = s.camPlay;
      btn.title = s.camPlayTitle;
    } else if (btn.dataset.cam === 'closeup') {
      btn.textContent = s.camCloseup;
      btn.title = s.camCloseupTitle;
    } else if (btn.dataset.cam === 'orbit') {
      btn.textContent = s.camOrbit;
      btn.title = s.camOrbitTitle;
    }
  }

  for (const btn of langButtons) {
    const active = btn.dataset.lang === currentLang;
    btn.classList.toggle('active', active);
    btn.setAttribute('aria-pressed', String(active));
    btn.title = btn.dataset.lang === 'en' ? s.langEnTitle : s.langRuTitle;
  }

  for (const btn of coverButtons) {
    const coverTitle = s.covers[btn.dataset.cover];
    if (coverTitle) {
      btn.title = coverTitle;
      btn.setAttribute('aria-label', coverTitle);
    }
  }

  btnPad.textContent = s.padLabel;
  btnPad.title = s.padTitle;
  touchPadEl.setAttribute('aria-label', s.padGroupLabel);
  dpadZone.setAttribute(
    'aria-label',
    s.dpadLabel ?? (currentLang === 'en' ? 'Directional pad' : 'Крестовина управления'),
  );
  padLabelSelect.textContent = s.padSelect;
  padLabelBack.textContent = s.padBack;
  for (const btn of dpadButtons) {
    const d = btn.dataset.padDir;
    const label = d === 'up' ? s.padUp : d === 'down' ? s.padDown : d === 'left' ? s.padLeft : s.padRight;
    btn.setAttribute('aria-label', label);
  }
  for (const btn of padActionButtons) {
    btn.setAttribute('aria-label', btn.dataset.padAction === 'select' ? s.padSelectTitle : s.padBackTitle);
  }

  btnBacklight.title = s.ledTitle;
  btnSound.textContent = s.soundLabel;
  btnSound.title = s.soundTitle;

  hintEls.move.textContent = s.hintMove;
  hintEls.select.textContent = s.hintSelect;
  hintEls.pause.textContent = s.hintPause;
  hintEls.cam.textContent = s.hintCam;
  hintEls.led.textContent = s.hintLed;
  if (hintEls.sound) hintEls.sound.textContent = s.soundLabel.toLowerCase();
  if (hintEls.pad) hintEls.pad.textContent = s.padLabel.toLowerCase();
  hintEls.touch.textContent = s.hintTouch;
}

// Toolbar buttons (only blur pointer clicks so keyboard Tab/Enter/Space users retain focus)
for (const btn of camButtons) {
  btn.addEventListener('click', (e) => {
    setCamera(btn.dataset.cam);
    if (e.detail > 0) btn.blur();
  });
}

for (const btn of langButtons) {
  btn.addEventListener('click', (e) => {
    setLanguage(btn.dataset.lang);
    if (e.detail > 0) btn.blur();
  });
}

for (const btn of coverButtons) {
  btn.addEventListener('click', (e) => {
    if (!stage) return;
    const id = btn.dataset.cover;
    phone.setCover(id);
    for (const other of coverButtons) {
      const active = other === btn;
      other.classList.toggle('active', active);
      other.setAttribute('aria-pressed', String(active));
    }
    if (e.detail > 0) btn.blur();
  });
}

btnPad.addEventListener('click', (e) => {
  setPadEnabled(!isTouchPadEffectivelyVisible(), true);
  if (e.detail > 0) btnPad.blur();
});

btnBacklight.addEventListener('click', (e) => {
  if (!stage) return;
  toggleBacklight();
  if (e.detail > 0) btnBacklight.blur();
});

btnSound.addEventListener('click', (e) => {
  if (!stage) return;
  synth.unlock();
  engine.toggleSound();
  if (e.detail > 0) btnSound.blur();
});

// Ergonomic zero-latency on-screen D-pad (supports tap, thumb-glide, AND keyboard activation)
function pulseHaptic() {
  try {
    navigator.vibrate?.(8);
  } catch {
    // Ignore unsupported platforms
  }
}

const DIR_TO_KEY = { up: '2', down: '8', left: '4', right: '6' };
let activeDpadPointer = null;
let activeDpadDir = null;
let lastDpadPointerDownTs = -Infinity;

function setDpadVisual(dir) {
  for (const btn of dpadButtons) {
    btn.classList.toggle('pressed', btn.dataset.padDir === dir);
  }
}

function resetTouchPadState() {
  activeDpadPointer = null;
  activeDpadDir = null;
  setDpadVisual(null);
  for (const btn of padActionButtons) {
    btn.classList.remove('pressed');
  }
}

function resolveDpadDirection(clientX, clientY, targetEl) {
  const directDir = targetEl?.closest?.('[data-pad-dir]')?.dataset?.padDir;
  if (directDir) return directDir;
  const rect = dpadZone.getBoundingClientRect();
  if (!rect.width || !rect.height) return null;
  const cx = rect.left + rect.width * 0.5;
  const cy = rect.top + rect.height * 0.5;
  const dx = clientX - cx;
  const dy = clientY - cy;
  if (Math.hypot(dx, dy) < 14) return null;
  if (Math.abs(dx) > Math.abs(dy)) {
    return dx > 0 ? 'right' : 'left';
  }
  return dy > 0 ? 'down' : 'up';
}

function emitDpadDirection(dir) {
  if (!dir || dir === activeDpadDir) return;
  activeDpadDir = dir;
  setDpadVisual(dir);
  synth.unlock();
  phone.triggerKeyPress(DIR_TO_KEY[dir]);
  engine.setDirection(dir);
  pulseHaptic();
}

dpadZone.addEventListener('pointerdown', (e) => {
  if (e.pointerType === 'mouse' && e.button !== 0) return;
  if (activeDpadPointer !== null) return;
  e.preventDefault();
  lastDpadPointerDownTs = performance.now();
  activeDpadPointer = e.pointerId;
  activeDpadDir = null;
  try {
    dpadZone.setPointerCapture?.(e.pointerId);
  } catch {
    // Synthetic or already-ended pointers cannot be captured
  }
  const dir = resolveDpadDirection(e.clientX, e.clientY, e.target);
  emitDpadDirection(dir);
});

dpadZone.addEventListener('pointermove', (e) => {
  if (e.pointerId !== activeDpadPointer) return;
  e.preventDefault();
  // During thumb-glide, resolve direction geometrically from D-pad center so gliding across arms feels fluid
  const dir = resolveDpadDirection(e.clientX, e.clientY, null);
  emitDpadDirection(dir);
});

const releaseDpad = (e) => {
  if (activeDpadPointer === null || e.pointerId !== activeDpadPointer) return;
  activeDpadPointer = null;
  activeDpadDir = null;
  setDpadVisual(null);
};

dpadZone.addEventListener('pointerup', releaseDpad);
dpadZone.addEventListener('pointercancel', releaseDpad);
dpadZone.addEventListener('lostpointercapture', releaseDpad);

// Keyboard / assistive-tech activation for D-pad buttons without double-firing on touch/mouse
for (const btn of dpadButtons) {
  btn.addEventListener('click', (e) => {
    if (e.detail !== 0 || performance.now() - lastDpadPointerDownTs < 400) return;
    const dir = btn.dataset.padDir;
    if (!dir) return;
    synth.unlock();
    phone.triggerKeyPress(DIR_TO_KEY[dir]);
    engine.setDirection(dir);
  });
}

// Zero-latency on-screen Navi (OK) & Back (C) buttons (pointer + keyboard click)
for (const btn of padActionButtons) {
  const action = btn.dataset.padAction;
  let lastActionPointerDownTs = -Infinity;

  const fireAction = () => {
    synth.unlock();
    if (action === 'select') {
      phone.triggerKeyPress('select');
      engine.pressSelect();
    } else {
      phone.triggerKeyPress('back');
      engine.pressBack();
    }
  };

  btn.addEventListener('pointerdown', (e) => {
    if (e.pointerType === 'mouse' && e.button !== 0) return;
    e.preventDefault();
    lastActionPointerDownTs = performance.now();
    btn.classList.add('pressed');
    pulseHaptic();
    fireAction();
  });

  btn.addEventListener('click', (e) => {
    if (e.detail !== 0 || performance.now() - lastActionPointerDownTs < 400) return;
    fireAction();
  });

  const clearPressed = () => btn.classList.remove('pressed');
  btn.addEventListener('pointerup', clearPressed);
  btn.addEventListener('pointercancel', clearPressed);
  btn.addEventListener('pointerleave', clearPressed);
}

// Unlock Web Audio as early as possible on the very first real user gesture anywhere on the page
const onEarlyAudioUnlock = () => {
  synth.unlock();
};

const onWindowPointerEnd = (e) => {
  releaseDpad(e);
};

// Keyboard controls: Arrows, WASD, classic 2/4/6/8 keypad, Enter/Space/5, P/Esc/Backspace/C, V/L/G/M
const onKeyDown = (e) => {
  if (!stage || e.metaKey || e.ctrlKey || e.altKey) return;
  synth.unlock();

  const code = e.code;

  if (code === 'ArrowUp' || code === 'KeyW' || code === 'Digit2' || code === 'Numpad2') {
    e.preventDefault();
    if (e.repeat && engine.mode === 'playing') return;
    phone.triggerKeyPress(code === 'ArrowUp' ? 'up' : '2');
    engine.setDirection('up');
    return;
  }
  if (code === 'ArrowDown' || code === 'KeyS' || code === 'Digit8' || code === 'Numpad8') {
    e.preventDefault();
    if (e.repeat && engine.mode === 'playing') return;
    phone.triggerKeyPress(code === 'ArrowDown' ? 'down' : '8');
    engine.setDirection('down');
    return;
  }
  if (code === 'ArrowLeft' || code === 'KeyA' || code === 'Digit4' || code === 'Numpad4') {
    e.preventDefault();
    if (e.repeat && engine.mode === 'playing') return;
    phone.triggerKeyPress('4');
    engine.setDirection('left');
    return;
  }
  if (code === 'ArrowRight' || code === 'KeyD' || code === 'Digit6' || code === 'Numpad6') {
    e.preventDefault();
    if (e.repeat && engine.mode === 'playing') return;
    phone.triggerKeyPress('6');
    engine.setDirection('right');
    return;
  }

  // Discrete action/toggle keys must not rapid-fire when held down
  if (e.repeat) return;

  if (
    code === 'Enter' ||
    code === 'NumpadEnter' ||
    code === 'Space' ||
    code === 'Digit5' ||
    code === 'Numpad5'
  ) {
    if (
      (code === 'Enter' || code === 'NumpadEnter' || code === 'Space') &&
      e.target?.closest?.('button, a, input, select, textarea')
    ) {
      return;
    }
    e.preventDefault();
    phone.triggerKeyPress(code === 'Digit5' || code === 'Numpad5' ? '5' : 'select');
    engine.pressSelect();
    return;
  }

  if (e.target?.closest?.('input, select, textarea')) return;

  if (code === 'Escape' || code === 'KeyP' || code === 'Backspace' || code === 'KeyC') {
    e.preventDefault();
    phone.triggerKeyPress('back');
    engine.pressBack();
    return;
  }
  if (code === 'KeyV') {
    e.preventDefault();
    const next = stage.cycleCameraMode();
    setCamera(next);
    return;
  }
  if (code === 'KeyL') {
    e.preventDefault();
    toggleBacklight();
    return;
  }
  if (code === 'KeyG') {
    e.preventDefault();
    setPadEnabled(!isTouchPadEffectivelyVisible(), true);
    return;
  }
  if (code === 'KeyM') {
    e.preventDefault();
    engine.toggleSound();
  }
};

// Touch swipe support on mobile/touchscreens (works cleanly in Play & Closeup modes on empty screen/LCD area)
let touchStart = null;
const onTouchStart = (e) => {
  synth.unlock();
  if (
    !stage ||
    e.touches.length !== 1 ||
    stage.lastDownHitKey ||
    e.target?.closest?.('.hud-top, .hud-bottom, .touch-pad')
  ) {
    touchStart = null;
    return;
  }
  const t = e.touches[0];
  touchStart = { id: t.identifier, x: t.clientX, y: t.clientY };
};

const onTouchCancel = () => {
  touchStart = null;
};

const onTouchEnd = (e) => {
  if (!stage || !touchStart || stage.cameraMode === 'orbit' || stage.lastDownHitKey) {
    touchStart = null;
    return;
  }
  const t = Array.from(e.changedTouches).find((item) => item.identifier === touchStart.id);
  if (!t) return;

  const dx = t.clientX - touchStart.x;
  const dy = t.clientY - touchStart.y;
  touchStart = null;

  if (Math.hypot(dx, dy) < 22) return;
  synth.unlock();

  if (Math.abs(dx) > Math.abs(dy)) {
    const dir = dx > 0 ? 'right' : 'left';
    phone.triggerKeyPress(dir === 'right' ? '6' : '4');
    engine.setDirection(dir);
  } else {
    const dir = dy > 0 ? 'down' : 'up';
    phone.triggerKeyPress(dir === 'down' ? '8' : '2');
    engine.setDirection(dir);
  }
};

const onResize = () => stage?.resize();

const pauseAndResetTransientInput = () => {
  if (engine.mode === 'playing') {
    engine.pauseToMenu();
  }
  resetTouchPadState();
  touchStart = null;
};

const onWindowBlur = () => {
  pauseAndResetTransientInput();
};

const onVisibilityChange = () => {
  if (document.hidden) {
    pauseAndResetTransientInput();
  }
};

window.addEventListener('pointerdown', onEarlyAudioUnlock, { capture: true, passive: true });
window.addEventListener('keydown', onEarlyAudioUnlock, { capture: true });
window.addEventListener('pointerup', onWindowPointerEnd);
window.addEventListener('pointercancel', onWindowPointerEnd);
window.addEventListener('keydown', onKeyDown);
window.addEventListener('touchstart', onTouchStart, { passive: true });
window.addEventListener('touchcancel', onTouchCancel, { passive: true });
window.addEventListener('touchend', onTouchEnd, { passive: true });
window.addEventListener('resize', onResize);
window.visualViewport?.addEventListener('resize', onResize);
window.addEventListener('blur', onWindowBlur);
document.addEventListener('visibilitychange', onVisibilityChange);

// Prime initial LCD frame, touch pad state, & language immediately so there is no jump or flash on first paint
setLanguage(currentLang);
syncTouchPadVisibility(true);
lcd.render(engine, 0);
lcd.stepPersistence(1, true);
phone.updateLcd(true);
syncHudButtons();

function disposeApp() {
  stopAnimationLoop();
  window.removeEventListener('pointerdown', onEarlyAudioUnlock, { capture: true });
  window.removeEventListener('keydown', onEarlyAudioUnlock, { capture: true });
  window.removeEventListener('pointerup', onWindowPointerEnd);
  window.removeEventListener('pointercancel', onWindowPointerEnd);
  window.removeEventListener('keydown', onKeyDown);
  window.removeEventListener('touchstart', onTouchStart);
  window.removeEventListener('touchcancel', onTouchCancel);
  window.removeEventListener('touchend', onTouchEnd);
  window.removeEventListener('resize', onResize);
  window.visualViewport?.removeEventListener('resize', onResize);
  window.removeEventListener('blur', onWindowBlur);
  document.removeEventListener('visibilitychange', onVisibilityChange);
  stage?.dispose();
  phone.dispose();
  synth.dispose?.();
  delete window.__SNAKE_3310__;
}

// Expose lightweight debug handle for automated inspection if needed
window.__SNAKE_3310__ = {
  engine,
  lcd,
  phone,
  stage,
  setCamera,
  dispose: disposeApp,
};

function animate(now) {
  rafId = requestAnimationFrame(animate);
  const dtMs = Math.min(100, Math.max(0, now - lastTime));
  lastTime = now;
  const dtSec = dtMs / 1000;
  const elapsedMs = Math.max(0, now - startTime);
  const elapsedSec = elapsedMs / 1000;

  engine.update(dtMs);
  const renderedDirty = lcd.render(engine, elapsedMs);
  const persistenceDirty = lcd.stepPersistence(dtSec, false);

  let lcdDirty = true;
  if (typeof persistenceDirty === 'boolean') {
    lcdDirty = persistenceDirty || renderedDirty === true;
  } else if (typeof renderedDirty === 'boolean') {
    if (renderedDirty) {
      lcdPersistenceTailMs = 450;
    } else if (lcdPersistenceTailMs > 0) {
      lcdPersistenceTailMs = Math.max(0, lcdPersistenceTailMs - dtMs);
    }
    lcdDirty = renderedDirty || lcdPersistenceTailMs > 0;
  }

  phone.update(dtSec, lcdDirty);
  stage.update(dtSec, elapsedSec);
}

if (stage) {
  startAnimationLoop();
}

if (import.meta.hot) {
  import.meta.hot.dispose(disposeApp);
}
