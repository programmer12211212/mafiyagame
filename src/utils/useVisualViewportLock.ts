import { useEffect } from 'react';
import { setTelegramVerticalSwipesEnabled } from './telegram';

/**
 * Locks outer document scrolling while inside a game or lobby table and keeps
 * `--app-vvh` / `--app-vvt` aligned with `window.visualViewport` so opening the
 * mobile soft keyboard shrinks only the active shell without jumping the table.
 */
export function useVisualViewportLock(active = true): void {
  useEffect(() => {
    if (!active || typeof window === 'undefined') return;

    const root = document.documentElement;
    const body = document.body;
    root.dataset.gameActive = 'true';
    body.dataset.gameActive = 'true';
    setTelegramVerticalSwipesEnabled(false);

    let baselineHeight = window.visualViewport?.height || window.innerHeight;

    const applyMetrics = () => {
      const vv = window.visualViewport;
      const height = vv ? Math.round(vv.height) : window.innerHeight;
      const offsetTop = vv ? Math.max(0, Math.round(vv.offsetTop)) : 0;

      if (height > baselineHeight) {
        baselineHeight = height;
      }

      root.style.setProperty('--app-vvh', `${height}px`);
      root.style.setProperty('--app-vvt', `${offsetTop}px`);

      const keyboardLikelyOpen = baselineHeight - height > 120;
      if (keyboardLikelyOpen) {
        root.dataset.keyboardOpen = 'true';
      } else {
        delete root.dataset.keyboardOpen;
      }
    };

    const handleOrientation = () => {
      window.setTimeout(() => {
        baselineHeight = window.visualViewport?.height || window.innerHeight;
        applyMetrics();
      }, 150);
    };

    applyMetrics();

    const vv = window.visualViewport;
    if (vv) {
      vv.addEventListener('resize', applyMetrics);
      vv.addEventListener('scroll', applyMetrics);
    }
    window.addEventListener('resize', applyMetrics);
    window.addEventListener('orientationchange', handleOrientation);

    return () => {
      if (vv) {
        vv.removeEventListener('resize', applyMetrics);
        vv.removeEventListener('scroll', applyMetrics);
      }
      window.removeEventListener('resize', applyMetrics);
      window.removeEventListener('orientationchange', handleOrientation);
      root.style.removeProperty('--app-vvh');
      root.style.removeProperty('--app-vvt');
      delete root.dataset.gameActive;
      delete root.dataset.keyboardOpen;
      delete body.dataset.gameActive;
      setTelegramVerticalSwipesEnabled(true);
    };
  }, [active]);
}
