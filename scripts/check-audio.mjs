import assert from 'node:assert/strict';
import { PiezoSynth } from '../src/audio/piezo-synth.js';
import { MAZES } from '../src/game/mazes.js';
import { STRINGS, getStrings } from '../src/i18n.js';

// 1. Full EN / RU i18n key parity (outer HUD + accessibility + WebGL notices + LCD)
function flattenKeys(obj, prefix = '') {
  const keys = [];
  for (const [k, v] of Object.entries(obj)) {
    const path = prefix ? `${prefix}.${k}` : k;
    if (v && typeof v === 'object' && !Array.isArray(v)) {
      keys.push(...flattenKeys(v, path));
    } else {
      keys.push(path);
      assert.equal(typeof v, 'string', `i18n value at "${path}" must be a string`);
      assert.ok(v.trim().length > 0, `i18n value at "${path}" must be non-empty`);
    }
  }
  return keys.sort();
}

const ruKeys = flattenKeys(STRINGS.ru);
const enKeys = flattenKeys(STRINGS.en);
assert.deepEqual(ruKeys, enKeys, 'STRINGS.ru and STRINGS.en must have identical key sets');
assert.ok(ruKeys.length >= 68, `Expected at least 68 localized keys, got ${ruKeys.length}`);

for (const requiredKey of ['dpadLabel', 'webglErrorTitle', 'webglErrorBody', 'webglContextLost']) {
  assert.ok(requiredKey in STRINGS.ru, `Missing ru.${requiredKey}`);
  assert.ok(requiredKey in STRINGS.en, `Missing en.${requiredKey}`);
}

for (const maze of MAZES) {
  assert.ok(maze.id in STRINGS.ru.lcd.mazesMap, `Missing ru.lcd.mazesMap.${maze.id}`);
  assert.ok(maze.id in STRINGS.en.lcd.mazesMap, `Missing en.lcd.mazesMap.${maze.id}`);
}

assert.equal(getStrings('en'), STRINGS.en);
assert.equal(getStrings('ru'), STRINGS.ru);
assert.equal(getStrings('unknown'), STRINGS.ru);

// 2. PiezoSynth unit tests with deterministic mock Web Audio API
function createMockAudioEnv({ initialState = 'running', throwOnConstruct = false } = {}) {
  const instances = [];

  class MockParam {
    constructor(initial = 0) {
      this.value = initial;
      this.events = [];
    }
    setValueAtTime(v, t) {
      this.value = v;
      this.events.push(['set', v, t]);
    }
    linearRampToValueAtTime(v, t) {
      this.value = v;
      this.events.push(['linear', v, t]);
    }
    exponentialRampToValueAtTime(v, t) {
      this.value = v;
      this.events.push(['exp', v, t]);
    }
  }

  class MockAudioContext {
    constructor() {
      if (throwOnConstruct) {
        throw new Error('NotAllowedError: AudioContext blocked');
      }
      this.state = initialState;
      this.currentTime = 1.0;
      this.destination = { kind: 'destination' };
      this.oscillators = [];
      this.gains = [];
      this.filters = [];
      this.resumeCalls = 0;
      this.closed = false;
      this._pendingResolvers = [];
      instances.push(this);
    }

    createBiquadFilter() {
      const node = {
        type: '',
        frequency: new MockParam(0),
        Q: new MockParam(0),
        connectedTo: null,
        disconnected: false,
        connect(target) {
          this.connectedTo = target;
        },
        disconnect() {
          this.disconnected = true;
        },
      };
      this.filters.push(node);
      return node;
    }

    createGain() {
      const node = {
        gain: new MockParam(1),
        connectedTo: null,
        disconnected: false,
        connect(target) {
          this.connectedTo = target;
        },
        disconnect() {
          this.disconnected = true;
        },
      };
      this.gains.push(node);
      return node;
    }

    createOscillator() {
      const node = {
        type: 'sine',
        frequency: new MockParam(440),
        connectedTo: null,
        disconnected: false,
        startedAt: null,
        stoppedAt: null,
        stoppedImmediately: false,
        onended: null,
        connect(target) {
          this.connectedTo = target;
        },
        disconnect() {
          this.disconnected = true;
        },
        start(t = 0) {
          this.startedAt = t;
        },
        stop(t) {
          if (t === undefined) {
            this.stoppedImmediately = true;
          } else {
            this.stoppedAt = t;
          }
        },
      };
      this.oscillators.push(node);
      return node;
    }

    resume() {
      this.resumeCalls += 1;
      return new Promise((resolve) => {
        this._pendingResolvers.push(() => {
          this.state = 'running';
          resolve();
        });
      });
    }

    resolveResume() {
      const list = this._pendingResolvers.splice(0);
      for (const fn of list) fn();
    }

    close() {
      this.closed = true;
      this.state = 'closed';
      return Promise.resolve();
    }
  }

  return { MockAudioContext, instances };
}

async function withMockBrowser(AudioContextCtor, fn) {
  const prevWindow = globalThis.window;
  const prevNavDesc = Object.getOwnPropertyDescriptor(globalThis, 'navigator');
  globalThis.window = { AudioContext: AudioContextCtor };
  Object.defineProperty(globalThis, 'navigator', {
    configurable: true,
    writable: true,
    value: { userActivation: { isActive: true, hasBeenActive: true } },
  });
  try {
    await fn();
  } finally {
    if (prevWindow === undefined) {
      delete globalThis.window;
    } else {
      globalThis.window = prevWindow;
    }
    if (prevNavDesc) {
      Object.defineProperty(globalThis, 'navigator', prevNavDesc);
    } else {
      delete globalThis.navigator;
    }
  }
}

// 2a. Throwing AudioContext constructor must NOT crash input path
{
  const { MockAudioContext } = createMockAudioEnv({ throwOnConstruct: true });
  await withMockBrowser(MockAudioContext, async () => {
    const synth = new PiezoSynth();
    synth.unlock();
    assert.equal(synth.ctx, null);
    synth.playStart(); // safe no-op
    synth.dispose();
  });
}

// 2b. First-gesture async resume() plays queued tones when resolved promptly
{
  const { MockAudioContext, instances } = createMockAudioEnv({ initialState: 'suspended' });
  await withMockBrowser(MockAudioContext, async () => {
    const synth = new PiezoSynth();
    synth.unlock();
    assert.equal(instances.length, 1);
    const ctx = instances[0];
    assert.equal(ctx.state, 'suspended');
    assert.equal(ctx.resumeCalls, 1);

    // Trigger start motif synchronously while resume() is in flight
    synth.playStart();
    assert.equal(ctx.oscillators.length, 0, 'Must wait for running state before creating oscillators');

    const pending = synth._resumePromise;
    ctx.resolveResume();
    await pending;
    await Promise.resolve();
    assert.equal(ctx.oscillators.length, 3, 'All 3 playStart notes must schedule once resume resolves');
    synth.dispose();
  });
}

// 2c. Stale resume (>120ms) discards deferred tones instead of delayed audio burst
{
  const { MockAudioContext, instances } = createMockAudioEnv({ initialState: 'suspended' });
  await withMockBrowser(MockAudioContext, async () => {
    const origNow = Date.now;
    let fakeNow = 10000;
    Date.now = () => fakeNow;
    try {
      const synth = new PiezoSynth();
      synth.unlock();
      const ctx = instances[0];
      synth.playNav();

      const pending = synth._resumePromise;
      fakeNow += 250; // Simulate slow resume (> 120ms)
      ctx.resolveResume();
      await pending;
      await Promise.resolve();
      assert.equal(ctx.oscillators.length, 0, 'Stale queued tones must be discarded');
      synth.dispose();
    } finally {
      Date.now = origNow;
    }
  });
}

// 2d. iOS WebKit 'interrupted' context resumes cleanly on unlock()
{
  const { MockAudioContext, instances } = createMockAudioEnv({ initialState: 'running' });
  await withMockBrowser(MockAudioContext, async () => {
    const synth = new PiezoSynth();
    synth.unlock();
    const ctx = instances[0];
    ctx.state = 'interrupted';

    synth.unlock();
    assert.equal(ctx.resumeCalls, 1, 'unlock() must call resume() on iOS interrupted state');
    synth.playSelect();
    const pending = synth._resumePromise;
    ctx.resolveResume();
    await pending;
    await Promise.resolve();
    assert.equal(ctx.oscillators.length, 2, 'Queued tones must play after recovering from interrupted');
    synth.dispose();
  });
}

// 2e. Muting immediately silences in-flight jingles, zeros masterGain, and cancels pending tones
{
  const { MockAudioContext, instances } = createMockAudioEnv({ initialState: 'running' });
  await withMockBrowser(MockAudioContext, async () => {
    const synth = new PiezoSynth();
    synth.unlock();
    const ctx = instances[0];

    synth.playGameOver();
    assert.equal(ctx.oscillators.length, 4);
    assert.equal(synth._activeNodes.size, 4);

    synth.setEnabled(false);
    assert.equal(synth.masterGain.gain.value, 0, 'masterGain must drop to 0 on mute');
    assert.equal(synth._activeNodes.size, 0, 'All active oscillators must be cleared on mute');
    for (const osc of ctx.oscillators) {
      assert.equal(osc.stoppedImmediately, true, 'In-flight oscillator must be stopped on mute');
      assert.equal(osc.disconnected, true, 'In-flight oscillator must be disconnected on mute');
    }

    // Re-enabling restores masterGain and allows fresh tones
    synth.setEnabled(true);
    assert.ok(synth.masterGain.gain.value > 0);
    synth.playKeyClick();
    assert.equal(ctx.oscillators.length, 5);
    synth.dispose();
  });
}

// 2f. Pre-muted synth initializes masterGain at 0 on unlock() & cancels pending tones if muted mid-resume
{
  const { MockAudioContext, instances } = createMockAudioEnv({ initialState: 'suspended' });
  await withMockBrowser(MockAudioContext, async () => {
    const synth = new PiezoSynth();
    synth.setEnabled(false);
    synth.unlock();
    const ctx = instances[0];
    assert.equal(synth.masterGain.gain.value, 0, 'Pre-muted synth must start with masterGain=0');

    // Re-enable, queue a tone while suspended, mute & unmute before resume -> stale pre-mute tone stays cancelled
    synth.setEnabled(true);
    synth.playNav();
    synth.setEnabled(false);
    synth.setEnabled(true);
    const pending = synth._resumePromise;
    ctx.resolveResume();
    await pending;
    await Promise.resolve();
    assert.equal(ctx.oscillators.length, 0, 'Pre-mute queued tone must stay cancelled even if unmuted before resume');
    synth.dispose();
  });
}

// 2g. Monophonic non-overlap for same-tick playEat + playBonusSpawn, motif interruption, onended & dispose()
{
  const { MockAudioContext, instances } = createMockAudioEnv({ initialState: 'running' });
  await withMockBrowser(MockAudioContext, async () => {
    const synth = new PiezoSynth();
    synth.unlock();
    const ctx = instances[0];

    synth.playEat();
    synth.playBonusSpawn();
    assert.equal(ctx.oscillators.length, 4);
    const eatLastStop = Math.max(ctx.oscillators[0].stoppedAt, ctx.oscillators[1].stoppedAt);
    const bonusFirstStart = Math.min(ctx.oscillators[2].startedAt, ctx.oscillators[3].startedAt);
    assert.ok(
      bonusFirstStart >= eatLastStop,
      `playBonusSpawn (${bonusFirstStart}) must start after playEat ends (${eatLastStop})`,
    );

    // High-priority motif interrupts prior active oscillators
    synth.playVictory();
    for (let i = 0; i < 4; i++) {
      assert.equal(ctx.oscillators[i].stoppedImmediately, true);
    }
    assert.equal(synth._activeNodes.size, 6);

    // Firing onended cleans up node tracking & disconnects
    const firstVictoryOsc = ctx.oscillators[4];
    firstVictoryOsc.onended();
    assert.equal(firstVictoryOsc.disconnected, true);
    assert.equal(synth._activeNodes.size, 5);

    // dispose() stops remaining nodes, disconnects graph, closes context, and is idempotent
    synth.dispose();
    assert.equal(synth._activeNodes.size, 0);
    assert.equal(ctx.closed, true);
    assert.equal(ctx.filters[0].disconnected, true);
    assert.equal(ctx.gains[0].disconnected, true);
    assert.equal(synth.ctx, null);
    synth.dispose(); // idempotent
  });
}

console.log(`check-audio: OK (${ruKeys.length} EN/RU i18n keys matched, PiezoSynth lifecycle/resume/mute/monophony/dispose verified)`);
