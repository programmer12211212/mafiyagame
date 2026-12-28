import { forwardRef, useEffect, useImperativeHandle, useRef } from 'react';
import { BattleAnimationEngine } from '../battle/animationEngine';
import { battleSoundFx } from '../battle/soundFx';
import type { BattleGiftEvent } from '../game/types';

export interface BattleAnimationCanvasHandle {
  enqueueGift: (gift: BattleGiftEvent, side: 'left' | 'right') => void;
  triggerImpact: (side: 'left' | 'right' | 'center', intensity: 'light' | 'heavy' | 'finisher') => void;
  setTimeScale: (scale: number) => void;
}

export const BattleAnimationCanvas = forwardRef<
  BattleAnimationCanvasHandle,
  {
    reducedEffects: boolean;
    muted: boolean;
  }
>(function BattleAnimationCanvas({ reducedEffects, muted }, ref) {
  const canvasRef = useRef<HTMLCanvasElement | null>(null);
  const engineRef = useRef<BattleAnimationEngine | null>(null);

  useEffect(() => {
    const engine = new BattleAnimationEngine();
    engineRef.current = engine;
    engine.attachCanvas(canvasRef.current);

    const handleResize = () => engine.resize();
    const handleVisibility = () => engine.setPaused(document.hidden);
    window.addEventListener('resize', handleResize, { passive: true });
    document.addEventListener('visibilitychange', handleVisibility);

    return () => {
      window.removeEventListener('resize', handleResize);
      document.removeEventListener('visibilitychange', handleVisibility);
      engine.destroy();
      engineRef.current = null;
    };
  }, []);

  useEffect(() => {
    const systemReduced =
      typeof window !== 'undefined' &&
      window.matchMedia?.('(prefers-reduced-motion: reduce)').matches;
    engineRef.current?.setReducedEffects(reducedEffects || Boolean(systemReduced));
  }, [reducedEffects]);

  useEffect(() => {
    battleSoundFx.setMuted(muted);
  }, [muted]);

  useImperativeHandle(
    ref,
    () => ({
      enqueueGift: (gift, side) => {
        engineRef.current?.enqueueGift(gift, side);
      },
      triggerImpact: (side, intensity) => {
        engineRef.current?.triggerImpact(side, intensity);
      },
      setTimeScale: (scale) => {
        engineRef.current?.setTimeScale(scale);
      },
    }),
    []
  );

  return (
    <canvas
      ref={canvasRef}
      aria-hidden="true"
      className="pointer-events-none fixed inset-0 w-full h-full z-40"
    />
  );
});
