import { useEffect, useMemo, useRef } from 'react';
import type { GamePhase, SnowIntensity, WinterThemeSettings } from '../game/types';

interface WinterThemeLayerProps {
  settings: WinterThemeSettings;
  gamePhase: GamePhase | null;
}

interface Flake {
  x: number;
  y: number;
  r: number;
  speedY: number;
  driftAmp: number;
  driftFreq: number;
  phase: number;
  opacity: number;
  depth: number;
}

interface WindowLight {
  x: number;
  y: number;
  w: number;
  h: number;
  group: 'a' | 'b';
  warm: boolean;
}

const INTENSITY_BASE_COUNT: Record<SnowIntensity, number> = {
  low: 36,
  medium: 72,
  high: 118,
};

const CITY_BUILDINGS: Array<{ x: number; w: number; h: number; pitched?: boolean }> = [
  { x: 0, w: 68, h: 120 },
  { x: 64, w: 54, h: 168 },
  { x: 112, w: 72, h: 138, pitched: true },
  { x: 178, w: 48, h: 196 },
  { x: 220, w: 80, h: 148 },
  { x: 294, w: 58, h: 224 },
  { x: 348, w: 64, h: 162, pitched: true },
  { x: 406, w: 76, h: 186 },
  { x: 478, w: 52, h: 248 },
  { x: 526, w: 84, h: 170 },
  { x: 604, w: 62, h: 208 },
  { x: 660, w: 70, h: 144, pitched: true },
  { x: 724, w: 58, h: 230 },
  { x: 778, w: 82, h: 178 },
  { x: 856, w: 64, h: 214 },
  { x: 916, w: 74, h: 152, pitched: true },
  { x: 984, w: 56, h: 240 },
  { x: 1036, w: 82, h: 172 },
  { x: 1112, w: 64, h: 202 },
  { x: 1170, w: 76, h: 156 },
  { x: 1242, w: 68, h: 220 },
  { x: 1304, w: 74, h: 146, pitched: true },
  { x: 1372, w: 68, h: 184 },
];

const PINE_TREES: Array<{ x: number; scale: number }> = [
  { x: 26, scale: 1.05 },
  { x: 74, scale: 0.78 },
  { x: 156, scale: 0.66 },
  { x: 392, scale: 0.56 },
  { x: 638, scale: 0.52 },
  { x: 888, scale: 0.58 },
  { x: 1148, scale: 0.68 },
  { x: 1288, scale: 0.85 },
  { x: 1352, scale: 1.08 },
  { x: 1412, scale: 0.92 },
];

function createFlake(width: number, height: number, scatterY = false): Flake {
  const depth = 0.4 + Math.random() * 0.8;
  return {
    x: Math.random() * width,
    y: scatterY ? Math.random() * height : -10 - Math.random() * 40,
    r: 0.75 + depth * 1.45,
    speedY: (22 + Math.random() * 30) * depth,
    driftAmp: (7 + Math.random() * 14) * depth,
    driftFreq: 0.5 + Math.random() * 0.8,
    phase: Math.random() * Math.PI * 2,
    opacity: Math.min(0.62, 0.2 + depth * 0.34),
    depth,
  };
}

function getPhaseSnowFactor(phase: GamePhase | null): { countMult: number; speedMult: number; wind: number } {
  if (phase === 'night') {
    return { countMult: 1.38, speedMult: 1.48, wind: 22 };
  }
  if (phase === 'morning' || phase === 'discussion' || phase === 'voting' || phase === 'confirm') {
    return { countMult: 0.68, speedMult: 0.66, wind: 7 };
  }
  return { countMult: 1.0, speedMult: 1.0, wind: 13 };
}

export function WinterThemeLayer({ settings, gamePhase }: WinterThemeLayerProps) {
  const canvasRef = useRef<HTMLCanvasElement | null>(null);
  const phaseRef = useRef<GamePhase | null>(gamePhase);
  phaseRef.current = gamePhase;

  const isNightPhase = gamePhase === 'night';
  const isDayPhase =
    gamePhase === 'morning' ||
    gamePhase === 'discussion' ||
    gamePhase === 'voting' ||
    gamePhase === 'confirm';

  const windowLights = useMemo<WindowLight[]>(() => {
    const lights: WindowLight[] = [];
    CITY_BUILDINGS.forEach((b, bIdx) => {
      const cols = Math.max(2, Math.floor((b.w - 18) / 16));
      const rows = Math.max(2, Math.floor((b.h - 46) / 22));
      for (let r = 0; r < rows; r++) {
        for (let c = 0; c < cols; c++) {
          const seed = (bIdx * 31 + r * 17 + c * 13) % 11;
          if (seed === 0 || seed === 3 || seed === 7) {
            lights.push({
              x: b.x + 11 + c * 15,
              y: 280 - b.h + 20 + r * 21,
              w: 6,
              h: 9,
              group: (bIdx + r + c) % 2 === 0 ? 'a' : 'b',
              warm: seed !== 7,
            });
          }
        }
      }
    });
    return lights;
  }, []);

  useEffect(() => {
    if (!settings.enabled || !settings.snowEnabled) {
      return;
    }

    const canvas = canvasRef.current;
    if (!canvas) return;
    const ctx = canvas.getContext('2d');
    if (!ctx) return;

    const motionQuery =
      typeof window.matchMedia === 'function'
        ? window.matchMedia('(prefers-reduced-motion: reduce)')
        : null;

    if (motionQuery?.matches) {
      ctx.clearRect(0, 0, canvas.width, canvas.height);
      return;
    }

    let rafId = 0;
    let lastTime = performance.now();
    let elapsed = 0;
    let width = window.innerWidth;
    let height = window.innerHeight;
    let flakes: Flake[] = [];
    let paused = document.hidden;

    const computeTargetCount = () => {
      const isMobile = width < 768;
      const base = INTENSITY_BASE_COUNT[settings.snowIntensity] ?? INTENSITY_BASE_COUNT.medium;
      const mobileFactor = isMobile ? 0.5 : 1.0;
      const phaseFactor = getPhaseSnowFactor(phaseRef.current).countMult;
      return Math.max(12, Math.round(base * mobileFactor * phaseFactor));
    };

    const resize = () => {
      width = window.innerWidth;
      height = window.innerHeight;
      const dpr = Math.min(window.devicePixelRatio || 1, 1.5);
      canvas.width = Math.round(width * dpr);
      canvas.height = Math.round(height * dpr);
      canvas.style.width = `${width}px`;
      canvas.style.height = `${height}px`;
      ctx.setTransform(dpr, 0, 0, dpr, 0, 0);

      const target = computeTargetCount();
      if (flakes.length === 0) {
        flakes = Array.from({ length: target }, () => createFlake(width, height, true));
      } else if (flakes.length < target) {
        while (flakes.length < target) flakes.push(createFlake(width, height, true));
      } else if (flakes.length > target) {
        flakes.length = target;
      }
    };

    const drawFrame = (now: number) => {
      if (paused) return;
      const dt = Math.min(0.05, Math.max(0.001, (now - lastTime) / 1000));
      lastTime = now;
      elapsed += dt;

      const phaseCfg = getPhaseSnowFactor(phaseRef.current);
      const target = computeTargetCount();
      while (flakes.length < target) flakes.push(createFlake(width, height, false));
      if (flakes.length > target) flakes.length = target;

      ctx.clearRect(0, 0, width, height);

      for (let i = 0; i < flakes.length; i++) {
        const f = flakes[i];
        f.y += f.speedY * phaseCfg.speedMult * dt;
        const swayX = Math.sin(elapsed * f.driftFreq + f.phase) * f.driftAmp;
        f.x += (phaseCfg.wind * f.depth + swayX * 0.45) * dt;

        if (f.y > height + 12) {
          f.y = -8 - Math.random() * 16;
          f.x = Math.random() * width;
        }
        if (f.x > width + 14) {
          f.x = -12;
        } else if (f.x < -14) {
          f.x = width + 12;
        }

        ctx.beginPath();
        ctx.arc(f.x, f.y, f.r, 0, Math.PI * 2);
        ctx.fillStyle =
          f.depth > 1.05
            ? `rgba(242, 248, 255, ${f.opacity.toFixed(2)})`
            : `rgba(196, 228, 252, ${f.opacity.toFixed(2)})`;
        ctx.fill();
      }

      rafId = window.requestAnimationFrame(drawFrame);
    };

    const onVisibilityChange = () => {
      paused = document.hidden;
      if (paused) {
        window.cancelAnimationFrame(rafId);
        rafId = 0;
      } else if (!motionQuery?.matches) {
        lastTime = performance.now();
        rafId = window.requestAnimationFrame(drawFrame);
      }
    };

    const onMotionChange = () => {
      if (motionQuery?.matches) {
        window.cancelAnimationFrame(rafId);
        rafId = 0;
        ctx.clearRect(0, 0, width, height);
      } else if (!paused && rafId === 0) {
        lastTime = performance.now();
        rafId = window.requestAnimationFrame(drawFrame);
      }
    };

    resize();
    if (!paused) {
      rafId = window.requestAnimationFrame(drawFrame);
    }

    window.addEventListener('resize', resize, { passive: true });
    document.addEventListener('visibilitychange', onVisibilityChange);
    motionQuery?.addEventListener?.('change', onMotionChange);

    return () => {
      window.cancelAnimationFrame(rafId);
      window.removeEventListener('resize', resize);
      document.removeEventListener('visibilitychange', onVisibilityChange);
      motionQuery?.removeEventListener?.('change', onMotionChange);
    };
  }, [settings.enabled, settings.snowEnabled, settings.snowIntensity]);

  if (!settings.enabled) {
    return null;
  }

  return (
    <>
      <div
        className={`winter-backdrop fixed inset-0 z-0 pointer-events-none overflow-hidden select-none ${
          isNightPhase ? 'winter-phase-night' : isDayPhase ? 'winter-phase-day' : ''
        }`}
        aria-hidden="true"
      >
        {/* Midnight sky gradient */}
        <div className="winter-sky absolute inset-0" />

        {/* Distant moon halo */}
        <div className="winter-moon absolute top-10 right-[10%] w-24 h-24 sm:w-32 sm:h-32 rounded-full" />

        {/* Subtle stars */}
        <div className="winter-stars absolute inset-0" />

        {/* Slow drifting mist layers */}
        <div className="winter-fog winter-fog-back absolute inset-x-[-20%] bottom-[16%] h-44" />
        <div className="winter-fog winter-fog-front absolute inset-x-[-25%] bottom-0 h-36" />

        {/* Snowy city skyline silhouette + flickering warm lights + pines */}
        <svg
          className="winter-skyline absolute inset-x-0 bottom-0 w-full h-[210px] sm:h-[260px]"
          viewBox="0 0 1440 280"
          preserveAspectRatio="xMidYMax slice"
          fill="none"
        >
          <defs>
            <linearGradient id="winterCityGrad" x1="0" y1="0" x2="0" y2="1">
              <stop offset="0%" stopColor="#0e223d" />
              <stop offset="100%" stopColor="#050b16" />
            </linearGradient>
            <linearGradient id="winterSnowCap" x1="0" y1="0" x2="0" y2="1">
              <stop offset="0%" stopColor="#f1f8ff" stopOpacity="0.92" />
              <stop offset="100%" stopColor="#b8dcf7" stopOpacity="0.58" />
            </linearGradient>
          </defs>

          {/* Ground snow drift */}
          <path
            d="M0 248 Q220 232 460 246 T940 242 T1440 250 L1440 280 L0 280 Z"
            fill="#0a162a"
          />

          {/* Buildings */}
          {CITY_BUILDINGS.map((b, idx) => {
            const topY = 280 - b.h;
            return (
              <g key={`b-${idx}`}>
                <rect
                  x={b.x}
                  y={topY}
                  width={b.w}
                  height={b.h}
                  fill="url(#winterCityGrad)"
                  stroke="rgba(148, 207, 255, 0.14)"
                  strokeWidth="1"
                />
                {b.pitched ? (
                  <>
                    <polygon
                      points={`${b.x - 4},${topY + 2} ${b.x + b.w / 2},${topY - 22} ${b.x + b.w + 4},${topY + 2}`}
                      fill="#0d1e36"
                    />
                    <polyline
                      points={`${b.x - 3},${topY + 2} ${b.x + b.w / 2},${topY - 21} ${b.x + b.w + 3},${topY + 2}`}
                      stroke="url(#winterSnowCap)"
                      strokeWidth="4"
                      strokeLinecap="round"
                      strokeLinejoin="round"
                    />
                  </>
                ) : (
                  <rect
                    x={b.x - 1}
                    y={topY - 2}
                    width={b.w + 2}
                    height="5"
                    rx="2.5"
                    fill="url(#winterSnowCap)"
                  />
                )}
              </g>
            );
          })}

          {/* Twinkling warm city windows (grouped for 60 FPS compositing) */}
          <g className="winter-window-group-a winter-window-light">
            {windowLights
              .filter((win) => win.group === 'a')
              .map((win, idx) => (
                <rect
                  key={`wa-${idx}`}
                  x={win.x}
                  y={win.y}
                  width={win.w}
                  height={win.h}
                  rx="1"
                  fill={win.warm ? '#f8c873' : '#9ed9ff'}
                />
              ))}
          </g>
          <g className="winter-window-group-b winter-window-light">
            {windowLights
              .filter((win) => win.group === 'b')
              .map((win, idx) => (
                <rect
                  key={`wb-${idx}`}
                  x={win.x}
                  y={win.y}
                  width={win.w}
                  height={win.h}
                  rx="1"
                  fill={win.warm ? '#f8c873' : '#9ed9ff'}
                />
              ))}
          </g>

          {/* Snowy foreground pine silhouettes */}
          {PINE_TREES.map((tree, idx) => {
            const baseY = 278;
            const s = tree.scale;
            return (
              <g
                key={`p-${idx}`}
                transform={`translate(${tree.x}, ${baseY}) scale(${s})`}
              >
                <rect x="-3" y="-14" width="6" height="16" fill="#071120" />
                <polygon points="-24,-10 0,-46 24,-10" fill="#081a2c" />
                <polygon points="-19,-28 0,-64 19,-28" fill="#0b2238" />
                <polygon points="-14,-46 0,-78 14,-46" fill="#0e2a45" />
                <path
                  d="M-12,-48 Q0,-64 12,-48 L8,-47 Q0,-56 -8,-47 Z"
                  fill="rgba(232,244,255,0.72)"
                />
                <path
                  d="M-17,-30 Q0,-45 17,-30 L12,-29 Q0,-38 -12,-29 Z"
                  fill="rgba(220,238,255,0.62)"
                />
              </g>
            );
          })}

          {/* Bottom frost bank */}
          <path
            d="M0 266 Q240 256 490 268 T980 263 T1440 270 L1440 280 L0 280 Z"
            fill="rgba(226, 242, 255, 0.24)"
          />
        </svg>
      </div>

      {/* Canvas snowfall */}
      {settings.snowEnabled && (
        <canvas
          ref={canvasRef}
          aria-hidden="true"
          className="winter-snow-canvas fixed inset-0 pointer-events-none z-30"
        />
      )}
    </>
  );
}
