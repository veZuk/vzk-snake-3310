// Procedural 3310 ceramic piezo buzzer synthesizer (Web Audio API)

const MASTER_GAIN = 0.14;
const RESUME_MAX_STALE_MS = 120;

export class PiezoSynth {
  constructor() {
    this.ctx = null;
    this.enabled = true;
    this.masterGain = null;
    this.bandpass = null;
    this._activeNodes = new Set();
    this._resumePromise = null;
    this._generation = 0;
  }

  setEnabled(enabled) {
    this.enabled = Boolean(enabled);
    if (!this.enabled) {
      this._generation += 1;
      this._stopActive();
    }
    this._syncMasterGain();
  }

  _syncMasterGain() {
    if (!this.ctx || !this.masterGain || this.ctx.state === 'closed') return;
    try {
      const target = this.enabled ? MASTER_GAIN : 0;
      this.masterGain.gain.setValueAtTime(target, this.ctx.currentTime);
    } catch {
      // Ignore parameter errors on closing/suspended contexts
    }
  }

  _stopActive() {
    for (const entry of this._activeNodes) {
      try {
        entry.osc.onended = null;
        entry.osc.stop();
      } catch {
        // Ignore already-stopped oscillators
      }
      try {
        entry.osc.disconnect();
        entry.env.disconnect();
      } catch {
        // Ignore already-disconnected nodes
      }
    }
    this._activeNodes.clear();
  }

  _interruptForMotif() {
    this._generation += 1;
    this._stopActive();
  }

  unlock() {
    if (typeof window === 'undefined') return;
    if (
      !this.ctx &&
      typeof navigator !== 'undefined' &&
      navigator.userActivation &&
      !navigator.userActivation.isActive &&
      !navigator.userActivation.hasBeenActive
    ) {
      return;
    }
    const AudioCtx = window.AudioContext || window.webkitAudioContext;
    if (!AudioCtx) return;

    if (!this.ctx) {
      try {
        const ctx = new AudioCtx();
        // Slight bandpass resonance gives classic 3310 ceramic piezo timbre
        const bandpass = ctx.createBiquadFilter();
        bandpass.type = 'bandpass';
        bandpass.frequency.value = 2350;
        bandpass.Q.value = 0.85;

        const masterGain = ctx.createGain();
        masterGain.gain.value = this.enabled ? MASTER_GAIN : 0;

        bandpass.connect(masterGain);
        masterGain.connect(ctx.destination);

        this.ctx = ctx;
        this.bandpass = bandpass;
        this.masterGain = masterGain;
      } catch {
        this.ctx = null;
        this.bandpass = null;
        this.masterGain = null;
        return;
      }
    }

    // Resume both 'suspended' and iOS WebKit 'interrupted' contexts
    if (this.ctx.state !== 'running' && this.ctx.state !== 'closed') {
      if (!this._resumePromise) {
        try {
          const p = this.ctx.resume();
          if (p && typeof p.then === 'function') {
            this._resumePromise = p.then(
              () => {
                this._resumePromise = null;
              },
              () => {
                this._resumePromise = null;
              },
            );
          }
        } catch {
          // Ignore resume failures in restricted environments
        }
      }
    }
  }

  _scheduleTone(freq, startOffset, duration, gainPeak) {
    if (!this.enabled || !this.ctx || !this.bandpass || this.ctx.state !== 'running') return;

    const now = this.ctx.currentTime + startOffset;
    const osc = this.ctx.createOscillator();
    const env = this.ctx.createGain();
    const attackEnd = Math.min(duration * 0.4, 0.004);
    const sustainEnd = Math.max(attackEnd, duration - 0.008);

    osc.type = 'square';
    osc.frequency.setValueAtTime(freq, now);

    env.gain.setValueAtTime(0.0001, now);
    env.gain.linearRampToValueAtTime(gainPeak, now + attackEnd);
    env.gain.setValueAtTime(gainPeak, now + sustainEnd);
    env.gain.exponentialRampToValueAtTime(0.0001, now + duration);

    const entry = { osc, env };
    this._activeNodes.add(entry);

    osc.connect(env);
    env.connect(this.bandpass);
    osc.onended = () => {
      this._activeNodes.delete(entry);
      try {
        osc.disconnect();
        env.disconnect();
      } catch {
        // Ignore already-disconnected nodes
      }
    };

    osc.start(now);
    osc.stop(now + duration + 0.01);
  }

  _tone(freq, startOffset, duration, gainPeak = 0.85) {
    if (!this.enabled || !this.ctx || !this.bandpass) return;

    if (this.ctx.state === 'running') {
      this._scheduleTone(freq, startOffset, duration, gainPeak);
      return;
    }

    if (this.ctx.state !== 'closed' && this._resumePromise) {
      const requestedAt = Date.now();
      const gen = this._generation;
      this._resumePromise.then(() => {
        if (!this.enabled || gen !== this._generation) return;
        if (Date.now() - requestedAt > RESUME_MAX_STALE_MS) return;
        this._scheduleTone(freq, startOffset, duration, gainPeak);
      });
    }
  }

  dispose() {
    this._generation += 1;
    this._stopActive();
    this._resumePromise = null;
    try {
      this.bandpass?.disconnect();
      this.masterGain?.disconnect();
    } catch {
      // Ignore disconnect errors
    }
    const ctx = this.ctx;
    this.ctx = null;
    this.bandpass = null;
    this.masterGain = null;
    if (ctx && ctx.state !== 'closed' && typeof ctx.close === 'function') {
      try {
        const p = ctx.close();
        if (p && typeof p.catch === 'function') p.catch(() => {});
      } catch {
        // Ignore close errors
      }
    }
  }

  playKeyClick() {
    this._tone(1680, 0, 0.022, 0.35);
  }

  playNav() {
    this._tone(1320, 0, 0.032, 0.45);
  }

  playSelect() {
    this._tone(1568, 0, 0.04, 0.5);
    this._tone(2093, 0.045, 0.055, 0.55);
  }

  playBack() {
    this._tone(1318, 0, 0.04, 0.45);
    this._tone(988, 0.042, 0.055, 0.45);
  }

  playStart() {
    // Short cheerful retro game start motif
    this._interruptForMotif();
    this._tone(1318.5, 0.0, 0.055, 0.6);
    this._tone(1568.0, 0.06, 0.055, 0.6);
    this._tone(2093.0, 0.12, 0.095, 0.7);
  }

  playEat() {
    // Classic Snake quick upward two-chirp blip
    this._tone(1480, 0.0, 0.038, 0.65);
    this._tone(2217, 0.04, 0.052, 0.72);
  }

  playBonusSpawn() {
    // Offset cleanly past playEat (0..0.092s) so same-tick 5th-food bonus spawn stays monophonic
    this._tone(1760, 0.105, 0.035, 0.42);
    this._tone(2349, 0.15, 0.04, 0.42);
  }

  playBonusEat() {
    // Classic jubilant 4-note bonus critter arpeggio
    this._interruptForMotif();
    this._tone(1568, 0.0, 0.045, 0.7);
    this._tone(1976, 0.048, 0.045, 0.7);
    this._tone(2349, 0.096, 0.045, 0.75);
    this._tone(3136, 0.145, 0.11, 0.8);
  }

  playGameOver() {
    // Classic descending crash buzz-jingle
    this._interruptForMotif();
    this._tone(784, 0.0, 0.11, 0.75);
    this._tone(698, 0.12, 0.11, 0.72);
    this._tone(587, 0.24, 0.12, 0.7);
    this._tone(440, 0.37, 0.26, 0.75);
  }

  playVictory() {
    this._interruptForMotif();
    const notes = [
      [1318.5, 0.0, 0.08],
      [1568.0, 0.09, 0.08],
      [2093.0, 0.18, 0.08],
      [2637.0, 0.27, 0.12],
      [2093.0, 0.41, 0.08],
      [2637.0, 0.50, 0.24],
    ];
    for (const [f, t, d] of notes) {
      this._tone(f, t, d, 0.75);
    }
  }
}
