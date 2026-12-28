const MUTE_STORAGE_KEY = 'qora_shahar_muted';

class NoirSoundEngine {
  private ctx: AudioContext | null = null;
  private _muted = false;

  constructor() {
    try {
      if (typeof window !== 'undefined' && window.localStorage) {
        this._muted = window.localStorage.getItem(MUTE_STORAGE_KEY) === '1';
      }
    } catch {
      // Ignore storage access restrictions inside embedded webviews
    }
  }

  get muted(): boolean {
    return this._muted;
  }

  set muted(value: boolean) {
    this._muted = value;
    try {
      if (typeof window !== 'undefined' && window.localStorage) {
        window.localStorage.setItem(MUTE_STORAGE_KEY, value ? '1' : '0');
      }
    } catch {
      // Ignore storage errors
    }
  }

  private ensureContext(): AudioContext | null {
    if (this._muted || typeof window === 'undefined') return null;
    if (!this.ctx) {
      const AudioCtx =
        window.AudioContext ||
        (window as unknown as { webkitAudioContext: typeof AudioContext }).webkitAudioContext;
      if (AudioCtx) {
        this.ctx = new AudioCtx();
      }
    }
    if (this.ctx && this.ctx.state === 'suspended') {
      this.ctx.resume().catch(() => {});
    }
    return this.ctx;
  }

  playTone(freq: number, duration = 0.16, type: OscillatorType = 'sine', gainVal = 0.04): void {
    const ctx = this.ensureContext();
    if (!ctx) return;
    const osc = ctx.createOscillator();
    const gain = ctx.createGain();
    osc.type = type;
    osc.frequency.setValueAtTime(freq, ctx.currentTime);
    gain.gain.setValueAtTime(gainVal, ctx.currentTime);
    gain.gain.exponentialRampToValueAtTime(0.0001, ctx.currentTime + duration);
    osc.connect(gain);
    gain.connect(ctx.destination);
    osc.start();
    osc.stop(ctx.currentTime + duration);
  }

  phaseChange(phase: string): void {
    if (phase === 'night') {
      this.playTone(196, 0.35, 'triangle', 0.05);
    } else if (phase === 'morning') {
      this.playTone(392, 0.25, 'sine', 0.045);
      setTimeout(() => this.playTone(493.88, 0.3, 'sine', 0.04), 110);
    } else if (phase === 'voting' || phase === 'confirm') {
      this.playTone(329.63, 0.2, 'triangle', 0.045);
    } else if (phase === 'ended') {
      this.victoryChime();
    }
  }

  actionClick(): void {
    this.playTone(520, 0.08, 'sine', 0.025);
  }

  readyClick(): void {
    this.playTone(440, 0.07, 'triangle', 0.035);
    setTimeout(() => this.playTone(659.25, 0.12, 'sine', 0.03), 65);
  }

  purchaseSuccess(): void {
    this.playTone(523.25, 0.12, 'triangle', 0.045);
    setTimeout(() => this.playTone(659.25, 0.18, 'sine', 0.045), 90);
    setTimeout(() => this.playTone(783.99, 0.24, 'sine', 0.04), 180);
  }

  victoryChime(): void {
    this.playTone(392, 0.18, 'triangle', 0.045);
    setTimeout(() => this.playTone(493.88, 0.2, 'triangle', 0.045), 110);
    setTimeout(() => this.playTone(587.33, 0.28, 'sine', 0.045), 220);
  }
}

export const soundFx = new NoirSoundEngine();
