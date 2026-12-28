import type { GiftSoundCue } from './giftPresets';

/**
 * Procedural Web Audio API 1930s noir foley engine.
 * Zero external copyrighted audio files — works offline with instant response.
 */
class BattleSoundEngine {
  private ctx: AudioContext | null = null;
  private noiseBuffer: AudioBuffer | null = null;
  private muted = false;

  setMuted(muted: boolean): void {
    this.muted = muted;
  }

  isMuted(): boolean {
    return this.muted;
  }

  private getContext(): AudioContext | null {
    if (this.muted || typeof window === 'undefined') return null;
    const AudioCtor =
      window.AudioContext ||
      (window as unknown as { webkitAudioContext?: typeof AudioContext }).webkitAudioContext;
    if (!AudioCtor) return null;
    if (!this.ctx) {
      this.ctx = new AudioCtor();
    }
    if (this.ctx.state === 'suspended') {
      void this.ctx.resume().catch(() => {});
    }
    return this.ctx;
  }

  private getNoiseBuffer(ctx: AudioContext): AudioBuffer {
    if (this.noiseBuffer && this.noiseBuffer.sampleRate === ctx.sampleRate) {
      return this.noiseBuffer;
    }
    const len = ctx.sampleRate * 1.5;
    const buf = ctx.createBuffer(1, len, ctx.sampleRate);
    const data = buf.getChannelData(0);
    let lastOut = 0;
    // Soft brown/pinkish noise for winter wind, coat whoosh, leather thuds
    for (let i = 0; i < len; i++) {
      const white = Math.random() * 2 - 1;
      lastOut = (lastOut + 0.055 * white) / 1.055;
      data[i] = lastOut * 2.8;
    }
    this.noiseBuffer = buf;
    return buf;
  }

  play(cue: GiftSoundCue): void {
    const ctx = this.getContext();
    if (!ctx) return;
    const now = ctx.currentTime;

    const tone = (
      freqStart: number,
      freqEnd: number,
      startOffset: number,
      duration: number,
      type: OscillatorType = 'triangle',
      gainPeak = 0.08
    ) => {
      const osc = ctx.createOscillator();
      const gain = ctx.createGain();
      osc.type = type;
      osc.frequency.setValueAtTime(freqStart, now + startOffset);
      if (freqEnd !== freqStart) {
        osc.frequency.exponentialRampToValueAtTime(Math.max(24, freqEnd), now + startOffset + duration);
      }
      gain.gain.setValueAtTime(0.0001, now + startOffset);
      gain.gain.exponentialRampToValueAtTime(gainPeak, now + startOffset + 0.015);
      gain.gain.exponentialRampToValueAtTime(0.0001, now + startOffset + duration);
      osc.connect(gain);
      gain.connect(ctx.destination);
      osc.start(now + startOffset);
      osc.stop(now + startOffset + duration + 0.03);
    };

    const noiseBurst = (
      startOffset: number,
      duration: number,
      filterFreq: number,
      filterType: BiquadFilterType = 'bandpass',
      q = 1.4,
      gainPeak = 0.14
    ) => {
      const src = ctx.createBufferSource();
      src.buffer = this.getNoiseBuffer(ctx);
      const filter = ctx.createBiquadFilter();
      filter.type = filterType;
      filter.frequency.setValueAtTime(filterFreq, now + startOffset);
      filter.Q.setValueAtTime(q, now + startOffset);
      const gain = ctx.createGain();
      gain.gain.setValueAtTime(0.0001, now + startOffset);
      gain.gain.exponentialRampToValueAtTime(gainPeak, now + startOffset + 0.012);
      gain.gain.exponentialRampToValueAtTime(0.0001, now + startOffset + duration);
      src.connect(filter);
      filter.connect(gain);
      gain.connect(ctx.destination);
      src.start(now + startOffset);
      src.stop(now + startOffset + duration + 0.04);
    };

    switch (cue) {
      case 'pop':
      case 'strike-light':
        noiseBurst(0, 0.09, 900, 'bandpass', 1.2, 0.11);
        tone(145, 58, 0, 0.11, 'triangle', 0.12);
        break;
      case 'chime':
      case 'sparkle':
      case 'coin-clink':
        // Brass coin clink on wet stone
        tone(2240, 2190, 0, 0.16, 'sine', 0.045);
        tone(3480, 3420, 0.03, 0.18, 'triangle', 0.03);
        noiseBurst(0, 0.05, 2400, 'highpass', 1, 0.04);
        break;
      case 'whoosh':
        noiseBurst(0, 0.24, 480, 'bandpass', 0.9, 0.12);
        break;
      case 'fanfare':
      case 'rocket':
      case 'strike-heavy':
        noiseBurst(0, 0.2, 620, 'lowpass', 1.0, 0.2);
        tone(130, 42, 0, 0.26, 'sine', 0.16);
        tone(260, 88, 0.01, 0.16, 'sawtooth', 0.035);
        break;
      case 'intro-slam':
        // Cast-iron VS stamp hitting snowy cobblestone
        noiseBurst(0, 0.34, 420, 'lowpass', 0.9, 0.24);
        tone(110, 36, 0, 0.36, 'triangle', 0.18);
        tone(520, 180, 0.01, 0.18, 'square', 0.025);
        break;
      case 'countdown':
        // Heavy pocket-watch iron tick
        noiseBurst(0, 0.04, 1800, 'bandpass', 3.0, 0.09);
        tone(392, 340, 0, 0.08, 'triangle', 0.06);
        break;
      case 'roar':
      case 'finisher':
        // Slow-motion cinema sub-drop + wind gust
        noiseBurst(0, 0.9, 320, 'lowpass', 0.8, 0.22);
        tone(96, 30, 0, 0.92, 'sine', 0.22);
        tone(146.83, 68, 0.06, 0.72, 'triangle', 0.07);
        break;
      case 'stamp':
        // Rubber ink stamp slamming onto archival ledger paper
        noiseBurst(0, 0.14, 700, 'lowpass', 1.1, 0.24);
        tone(155, 52, 0, 0.14, 'triangle', 0.15);
        break;
      case 'victory':
        // Moody D-minor-9 noir brass/piano victory chord
        tone(146.83, 146.83, 0, 1.1, 'triangle', 0.075);
        tone(220.0, 220.0, 0.09, 1.0, 'triangle', 0.055);
        tone(261.63, 261.63, 0.18, 0.95, 'sine', 0.055);
        tone(329.63, 329.63, 0.28, 0.9, 'sine', 0.05);
        break;
      case 'defeat':
        // Somber descending noir cadence
        tone(196.0, 185.0, 0, 0.55, 'triangle', 0.065);
        tone(164.81, 146.83, 0.28, 0.85, 'sine', 0.06);
        break;
    }
  }
}

export const battleSoundFx = new BattleSoundEngine();
