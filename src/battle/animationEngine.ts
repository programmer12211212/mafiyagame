import type { BattleGiftEvent } from '../game/types';
import { isBigAnimationGift } from './giftRules';
import { getFallbackManifest, loadGiftManifest, type GiftAnimationManifest } from './giftPresets';
import { battleSoundFx } from './soundFx';

interface SnowFlake {
  x: number;
  y: number;
  r: number;
  vx: number;
  vy: number;
  alpha: number;
  swayOffset: number;
}

interface SparkParticle {
  x: number;
  y: number;
  vx: number;
  vy: number;
  size: number;
  alpha: number;
  color: string;
  life: number;
  maxLife: number;
  streak: boolean;
}

interface ActiveShowcase {
  gift: BattleGiftEvent;
  manifest: GiftAnimationManifest;
  side: 'left' | 'right';
  isHero: boolean;
  startedAt: number;
  durationMs: number;
  imageEl: HTMLImageElement | null;
}

const imageCache = new Map<string, HTMLImageElement>();

function getOrLoadImage(url: string): HTMLImageElement | null {
  if (!url) return null;
  const cached = imageCache.get(url);
  if (cached) return cached;
  const img = new Image();
  img.crossOrigin = 'anonymous';
  img.src = url;
  imageCache.set(url, img);
  return img;
}

export class BattleAnimationEngine {
  private canvas: HTMLCanvasElement | null = null;
  private ctx: CanvasRenderingContext2D | null = null;
  private rafId: number | null = null;
  private lastTs = 0;
  private timeScale = 1;
  private windGust = 0;
  private snow: SnowFlake[] = [];
  private sparks: SparkParticle[] = [];
  private activeEffects: ActiveShowcase[] = [];
  private epicQueue: Array<{ gift: BattleGiftEvent; side: 'left' | 'right'; manifest: GiftAnimationManifest }> = [];
  private activeEpic: ActiveShowcase | null = null;
  private reducedEffects = false;
  private paused = false;
  private width = 360;
  private height = 640;

  attachCanvas(canvas: HTMLCanvasElement | null): void {
    this.canvas = canvas;
    this.ctx = canvas ? canvas.getContext('2d') : null;
    this.resize();
    this.seedSnow();
    this.ensureLoop();
  }

  resize(): void {
    if (!this.canvas) return;
    const rect = this.canvas.getBoundingClientRect();
    const isMobile = (rect.width || window.innerWidth) < 768;
    const dpr = Math.min(window.devicePixelRatio || 1, isMobile ? 1.5 : 1.75);
    this.width = Math.max(320, rect.width || window.innerWidth);
    this.height = Math.max(320, rect.height || window.innerHeight);
    this.canvas.width = Math.round(this.width * dpr);
    this.canvas.height = Math.round(this.height * dpr);
    if (this.ctx) {
      this.ctx.setTransform(dpr, 0, 0, dpr, 0, 0);
    }
    this.seedSnow();
  }

  private seedSnow(): void {
    if (this.reducedEffects) {
      this.snow = [];
      return;
    }
    const isMobile = this.width < 768;
    const count = isMobile ? 34 : 68;
    const flakes: SnowFlake[] = [];
    for (let i = 0; i < count; i++) {
      const depth = Math.random();
      flakes.push({
        x: Math.random() * this.width,
        y: Math.random() * this.height,
        r: 1.0 + depth * 2.2,
        vx: -0.3 - depth * 0.45,
        vy: 0.55 + depth * 1.35,
        alpha: 0.16 + depth * 0.42,
        swayOffset: Math.random() * Math.PI * 2,
      });
    }
    this.snow = flakes;
  }

  setReducedEffects(reduced: boolean): void {
    this.reducedEffects = reduced;
    if (reduced) {
      this.snow = [];
      this.sparks = [];
      this.epicQueue = [];
      this.activeEpic = null;
      this.activeEffects = [];
      this.timeScale = 1;
      this.clearCanvas();
    } else {
      this.seedSnow();
      this.ensureLoop();
    }
  }

  setPaused(paused: boolean): void {
    this.paused = paused;
    if (!paused && !this.reducedEffects) {
      this.lastTs = 0;
      this.ensureLoop();
    }
  }

  setTimeScale(scale: number): void {
    this.timeScale = Math.max(0.18, Math.min(1, scale));
  }

  destroy(): void {
    if (this.rafId !== null) {
      cancelAnimationFrame(this.rafId);
      this.rafId = null;
    }
    this.snow = [];
    this.sparks = [];
    this.activeEffects = [];
    this.epicQueue = [];
    this.activeEpic = null;
  }

  triggerImpact(side: 'left' | 'right' | 'center', intensity: 'light' | 'heavy' | 'finisher'): void {
    if (this.paused || this.reducedEffects) return;
    const originX =
      side === 'center' ? this.width * 0.5 : this.width * (side === 'left' ? 0.28 : 0.72);
    const originY = this.height * 0.42;
    const isMobile = this.width < 768;
    const budget = isMobile ? 120 : 220;
    const desired = intensity === 'finisher' ? 84 : intensity === 'heavy' ? 46 : 20;
    const spawnCount = Math.min(Math.max(0, budget - this.sparks.length), desired);

    this.windGust = Math.max(this.windGust, intensity === 'finisher' ? 6.8 : intensity === 'heavy' ? 4.4 : 2.1);

    const palette =
      intensity === 'finisher'
        ? ['#E8BF73', '#B52A2E', '#F0E6D2']
        : ['#E8BF73', '#D8A858', '#C8DDF0'];

    for (let i = 0; i < spawnCount; i++) {
      const ang = Math.random() * Math.PI * 2;
      const spd = (intensity === 'finisher' ? 3.5 : 2.1) + Math.random() * (intensity === 'light' ? 3.2 : 6.6);
      this.sparks.push({
        x: originX + (Math.random() - 0.5) * 32,
        y: originY + (Math.random() - 0.5) * 24,
        vx: Math.cos(ang) * spd,
        vy: Math.sin(ang) * spd - 0.9,
        size: intensity === 'finisher' ? 2.4 + Math.random() * 2.8 : 1.6 + Math.random() * 2.2,
        alpha: 1,
        color: palette[i % palette.length],
        life: 0,
        maxLife: (intensity === 'finisher' ? 1050 : 580) + Math.random() * 340,
        streak: Math.random() > 0.28,
      });
    }
    this.ensureLoop();
  }

  private checkIsBig(gift: BattleGiftEvent): boolean {
    return isBigAnimationGift({
      heartPrice: gift.heartCost,
      tier: gift.giftTier,
      category: gift.giftCategory,
      effectType: gift.effectType,
    });
  }

  enqueueGift(gift: BattleGiftEvent, side: 'left' | 'right'): void {
    if (this.paused) return;
    const isBig = this.checkIsBig(gift);
    const fallback = getFallbackManifest(gift.giftTier);
    battleSoundFx.play(isBig && gift.heartCost >= 1000 ? 'finisher' : isBig ? 'strike-heavy' : fallback.soundCue);

    if (this.reducedEffects) return;

    void loadGiftManifest(gift.giftAnimation, gift.giftTier).then((manifest) => {
      if (this.paused || this.reducedEffects) return;
      if (isBig) {
        if (this.epicQueue.length > 8) this.epicQueue.shift();
        this.epicQueue.push({ gift, side, manifest });
      } else {
        const compressed =
          this.activeEffects.length >= 4 ? Math.min(manifest.durationMs, 800) : manifest.durationMs;
        this.spawnShow(gift, side, manifest, compressed);
      }
      this.ensureLoop();
    });
  }

  private spawnShow(
    gift: BattleGiftEvent,
    side: 'left' | 'right',
    manifest: GiftAnimationManifest,
    durationMs: number
  ): void {
    const isHero = this.checkIsBig(gift);
    const finalDuration = isHero ? Math.max(durationMs, gift.heartCost >= 1000 ? 2700 : 1950) : durationMs;
    const show: ActiveShowcase = {
      gift,
      manifest,
      side,
      isHero,
      startedAt: performance.now(),
      durationMs: finalDuration,
      imageEl: getOrLoadImage(gift.giftImage),
    };

    if (isHero) {
      this.activeEpic = show;
      this.triggerImpact('center', gift.heartCost >= 1000 ? 'finisher' : 'heavy');
    } else {
      this.activeEffects.push(show);
      this.triggerImpact(side, gift.giftTier === 'rare' ? 'heavy' : 'light');
    }
  }

  private clearCanvas(): void {
    if (!this.ctx) return;
    this.ctx.clearRect(0, 0, this.width, this.height);
  }

  private ensureLoop(): void {
    if (this.rafId !== null || this.paused || this.reducedEffects) return;
    const step = (now: number) => {
      this.rafId = null;
      const rawDt = this.lastTs ? Math.min(50, now - this.lastTs) : 16.6;
      this.lastTs = now;
      this.renderFrame(now, rawDt * this.timeScale);
      if (
        !this.paused &&
        !this.reducedEffects &&
        (this.snow.length > 0 ||
          this.sparks.length > 0 ||
          this.activeEffects.length > 0 ||
          this.activeEpic !== null ||
          this.epicQueue.length > 0)
      ) {
        this.rafId = requestAnimationFrame(step);
      }
    };
    this.rafId = requestAnimationFrame(step);
  }

  private renderFrame(now: number, dt: number): void {
    if (!this.ctx) return;
    const ctx = this.ctx;
    this.clearCanvas();
    if (this.paused || this.reducedEffects) return;

    const factor = dt / 16.6;
    this.windGust *= Math.pow(0.92, factor);

    for (const f of this.snow) {
      f.x += (f.vx - this.windGust * 0.95 + Math.sin(now * 0.001 + f.swayOffset) * 0.25) * factor;
      f.y += (f.vy + Math.abs(this.windGust) * 0.35) * factor;
      if (f.y > this.height + 6) {
        f.y = -6;
        f.x = Math.random() * this.width;
      }
      if (f.x < -10) f.x = this.width + 8;
      if (f.x > this.width + 10) f.x = -8;
      ctx.globalAlpha = f.alpha;
      ctx.fillStyle = '#DAE7F5';
      ctx.beginPath();
      ctx.arc(f.x, f.y, f.r, 0, Math.PI * 2);
      ctx.fill();
    }
    ctx.globalAlpha = 1;

    if (!this.activeEpic && this.epicQueue.length > 0) {
      const next = this.epicQueue.shift()!;
      const compressed =
        this.epicQueue.length >= 3 ? Math.min(next.manifest.durationMs, 1250) : next.manifest.durationMs;
      this.spawnShow(next.gift, next.side, next.manifest, compressed);
    }

    const survivingSparks: SparkParticle[] = [];
    for (const p of this.sparks) {
      p.life += dt;
      if (p.life >= p.maxLife) continue;
      p.vx *= Math.pow(0.955, factor);
      p.vy = p.vy * Math.pow(0.96, factor) + 0.14 * factor;
      p.x += p.vx * factor;
      p.y += p.vy * factor;
      const progress = p.life / p.maxLife;
      p.alpha = Math.max(0, 1 - progress * progress);

      ctx.save();
      ctx.globalAlpha = p.alpha;
      if (p.streak) {
        ctx.strokeStyle = p.color;
        ctx.lineWidth = p.size;
        ctx.beginPath();
        ctx.moveTo(p.x, p.y);
        ctx.lineTo(p.x - p.vx * 2.1, p.y - p.vy * 2.1);
        ctx.stroke();
      } else {
        ctx.fillStyle = p.color;
        ctx.beginPath();
        ctx.arc(p.x, p.y, p.size, 0, Math.PI * 2);
        ctx.fill();
      }
      ctx.restore();
      survivingSparks.push(p);
    }
    this.sparks = survivingSparks;

    const survivingEffects: ActiveShowcase[] = [];
    for (const eff of this.activeEffects) {
      const elapsed = (now - eff.startedAt) * this.timeScale;
      if (elapsed < eff.durationMs) {
        this.drawShowcase(eff, elapsed / eff.durationMs);
        survivingEffects.push(eff);
      }
    }
    this.activeEffects = survivingEffects;

    if (this.activeEpic) {
      const elapsed = (now - this.activeEpic.startedAt) * this.timeScale;
      if (elapsed < this.activeEpic.durationMs) {
        this.drawShowcase(this.activeEpic, elapsed / this.activeEpic.durationMs);
      } else {
        this.activeEpic = null;
      }
    }
  }

  private drawShowcase(eff: ActiveShowcase, t: number): void {
    if (!this.ctx) return;
    const ctx = this.ctx;
    const isHero = eff.isHero;
    const isUltra = eff.gift.heartCost >= 1000;
    const easeOut = 1 - Math.pow(1 - Math.min(1, t * 2.6), 3);
    const fadeOut = t > 0.78 ? Math.max(0, 1 - (t - 0.78) / 0.22) : 1;

    const cx = isHero ? this.width * 0.5 : this.width * (eff.side === 'left' ? 0.28 : 0.72);
    const cy = (isHero ? this.height * 0.36 : this.height * 0.42) - (isHero ? 0 : t * 44);

    ctx.save();
    ctx.globalAlpha = fadeOut;

    if (isHero) {
      const radialRadius = isUltra ? Math.min(260, this.width * 0.55) : Math.min(190, this.width * 0.42);
      const grad = ctx.createRadialGradient(cx, cy, 8, cx, cy, radialRadius);
      const glowRgb =
        eff.gift.effectType === 'freeze_half_10s'
          ? '137, 168, 196'
          : eff.gift.effectType === 'bomb_minus_5pct'
            ? '181, 42, 46'
            : '216, 168, 88';
      grad.addColorStop(0, `rgba(${glowRgb}, ${isUltra ? 0.34 : 0.24})`);
      grad.addColorStop(1, `rgba(${glowRgb}, 0)`);
      ctx.fillStyle = grad;
      ctx.beginPath();
      ctx.arc(cx, cy, radialRadius, 0, Math.PI * 2);
      ctx.fill();
    }

    const shockCount = isUltra ? 3 : isHero ? 2 : eff.manifest.shockwaves;
    if (shockCount > 0) {
      for (let w = 0; w < shockCount; w++) {
        const wt = Math.max(0, t - w * 0.13);
        if (wt > 0 && wt < 0.82) {
          const r = (isUltra ? 185 : isHero ? 140 : 76) * wt + 22;
          ctx.beginPath();
          ctx.arc(cx, cy, r, 0, Math.PI * 2);
          ctx.strokeStyle =
            eff.gift.effectType === 'freeze_half_10s'
              ? '#89A8C4'
              : eff.gift.effectType === 'bomb_minus_5pct'
                ? '#B52A2E'
                : eff.manifest.glowColor;
          ctx.globalAlpha = Math.max(0, (1 - wt / 0.82) * 0.55 * fadeOut);
          ctx.lineWidth = isUltra ? 2.6 : isHero ? 2 : 1.25;
          ctx.stroke();
        }
      }
    }

    ctx.globalAlpha = fadeOut;
    const baseSize = isUltra ? Math.min(156, this.width * 0.38) : isHero ? Math.min(126, this.width * 0.31) : 66;
    const size = baseSize * (0.68 + easeOut * 0.36);

    if (eff.imageEl && eff.imageEl.complete && eff.imageEl.naturalWidth > 0) {
      ctx.drawImage(eff.imageEl, cx - size / 2, cy - size / 2, size, size);
    } else {
      const iconSize = Math.round(size * 0.78);
      ctx.font = `${iconSize}px "Apple Color Emoji", "Segoe UI Emoji", "Noto Color Emoji", sans-serif`;
      ctx.textAlign = 'center';
      ctx.textBaseline = 'middle';
      ctx.fillText(eff.gift.giftIcon || '🎁', cx, cy);
    }

    const comboText = eff.gift.comboCount > 1 ? ` ×${eff.gift.comboCount}` : '';
    const effectTag = eff.gift.effectSummary
      ? ` · ${eff.gift.effectSummary}`
      : eff.gift.pointsAwarded > 0
        ? ` · +${eff.gift.pointsAwarded} ball`
        : '';
    const label = `${eff.gift.senderDisplayName} · ${eff.gift.giftIcon} ${eff.gift.giftName}${comboText}${effectTag}`;
    ctx.font = `600 ${isHero ? 13 : 11}px "Plus Jakarta Sans", system-ui, sans-serif`;
    const metrics = ctx.measureText(label);
    const boxW = Math.min(this.width - 28, metrics.width + 26);
    const boxH = isHero ? 30 : 26;
    const boxX = cx - boxW / 2;
    const boxY = cy + size / 2 + 10;

    ctx.fillStyle = 'rgba(13, 16, 22, 0.92)';
    ctx.strokeStyle = isHero ? 'rgba(216, 168, 88, 0.85)' : 'rgba(196, 158, 92, 0.6)';
    ctx.lineWidth = isHero ? 1.5 : 1;
    ctx.fillRect(boxX, boxY, boxW, boxH);
    ctx.strokeRect(boxX, boxY, boxW, boxH);

    ctx.fillStyle = '#F0E6D2';
    ctx.textAlign = 'center';
    ctx.textBaseline = 'middle';
    ctx.fillText(label, cx, boxY + boxH / 2, boxW - 14);

    ctx.restore();
  }
}
