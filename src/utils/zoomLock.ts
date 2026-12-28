const ZOOM_KEY_VALUES = new Set(['+', '=', '-', '_', '0']);
const ZOOM_KEY_CODES = new Set([
  'Equal',
  'Minus',
  'Digit0',
  'NumpadAdd',
  'NumpadSubtract',
  'Numpad0',
]);

export interface ZoomKeyLikeEvent {
  ctrlKey: boolean;
  metaKey: boolean;
  altKey?: boolean;
  key?: string;
  code?: string;
}

export interface ZoomWheelLikeEvent {
  ctrlKey: boolean;
  metaKey: boolean;
}

export interface TouchLikeEvent {
  touches?: { length: number } | null;
}

export function isBlockedZoomKeyEvent(e: ZoomKeyLikeEvent): boolean {
  if (!e.ctrlKey && !e.metaKey) return false;
  if (e.altKey) return false;
  if (e.key && ZOOM_KEY_VALUES.has(e.key)) return true;
  if (e.code && ZOOM_KEY_CODES.has(e.code)) return true;
  return false;
}

export function isBlockedZoomWheelEvent(e: ZoomWheelLikeEvent): boolean {
  return Boolean(e.ctrlKey || e.metaKey);
}

export function isPinchTouchEvent(e: TouchLikeEvent): boolean {
  return Boolean(e.touches && e.touches.length > 1);
}

export function createDoubleTapGuard(maxDelayMs = 320, maxDistancePx = 48) {
  let lastTouchEndAt = 0;
  let lastX = 0;
  let lastY = 0;

  return (params: {
    now: number;
    touchesLength: number;
    changedTouchesLength: number;
    clientX: number;
    clientY: number;
    isInteractiveTarget: boolean;
  }): boolean => {
    if (params.touchesLength > 0 || params.changedTouchesLength !== 1) {
      lastTouchEndAt = 0;
      return false;
    }

    const elapsed = params.now - lastTouchEndAt;
    const dist = Math.hypot(params.clientX - lastX, params.clientY - lastY);

    lastTouchEndAt = params.now;
    lastX = params.clientX;
    lastY = params.clientY;

    // Interactive buttons/inputs rely on CSS touch-action: pan-x pan-y so rapid taps stay clickable
    if (params.isInteractiveTarget) {
      return false;
    }

    return elapsed > 0 && elapsed <= maxDelayMs && dist <= maxDistancePx;
  };
}

let uninstallZoomLock: (() => void) | null = null;

export function installZoomLock(): () => void {
  if (typeof window === 'undefined' || typeof document === 'undefined') {
    return () => {};
  }
  if (uninstallZoomLock) {
    return uninstallZoomLock;
  }

  const shouldBlockDoubleTap = createDoubleTapGuard();

  const onKeyDown = (e: KeyboardEvent) => {
    if (isBlockedZoomKeyEvent(e)) {
      e.preventDefault();
      e.stopPropagation();
    }
  };

  const onWheel = (e: WheelEvent) => {
    if (isBlockedZoomWheelEvent(e)) {
      e.preventDefault();
    }
  };

  const onTouchStartOrMove = (e: TouchEvent) => {
    if (isPinchTouchEvent(e)) {
      e.preventDefault();
    }
  };

  const onTouchEnd = (e: TouchEvent) => {
    const touch = e.changedTouches?.[0];
    if (!touch) return;
    const targetEl = e.target instanceof Element ? e.target : null;
    const isInteractiveTarget = Boolean(
      targetEl?.closest('button, a, input, select, textarea, label, [role="button"]')
    );
    const block = shouldBlockDoubleTap({
      now: Date.now(),
      touchesLength: e.touches.length,
      changedTouchesLength: e.changedTouches.length,
      clientX: touch.clientX,
      clientY: touch.clientY,
      isInteractiveTarget,
    });
    if (block) {
      e.preventDefault();
    }
  };

  const onGesture = (e: Event) => {
    e.preventDefault();
  };

  const onViewportChange = () => {
    if (window.scrollX !== 0) {
      window.scrollTo(0, window.scrollY);
    }
  };

  window.addEventListener('keydown', onKeyDown, { capture: true });
  window.addEventListener('wheel', onWheel, { passive: false, capture: true });
  document.addEventListener('wheel', onWheel, { passive: false, capture: true });
  document.addEventListener('touchstart', onTouchStartOrMove, { passive: false, capture: true });
  document.addEventListener('touchmove', onTouchStartOrMove, { passive: false, capture: true });
  document.addEventListener('touchend', onTouchEnd, { passive: false, capture: true });
  document.addEventListener('gesturestart', onGesture, { passive: false, capture: true });
  document.addEventListener('gesturechange', onGesture, { passive: false, capture: true });
  document.addEventListener('gestureend', onGesture, { passive: false, capture: true });

  const vv = window.visualViewport;
  vv?.addEventListener('resize', onViewportChange);
  vv?.addEventListener('scroll', onViewportChange);

  uninstallZoomLock = () => {
    window.removeEventListener('keydown', onKeyDown, { capture: true });
    window.removeEventListener('wheel', onWheel, { capture: true });
    document.removeEventListener('wheel', onWheel, { capture: true });
    document.removeEventListener('touchstart', onTouchStartOrMove, { capture: true });
    document.removeEventListener('touchmove', onTouchStartOrMove, { capture: true });
    document.removeEventListener('touchend', onTouchEnd, { capture: true });
    document.removeEventListener('gesturestart', onGesture, { capture: true });
    document.removeEventListener('gesturechange', onGesture, { capture: true });
    document.removeEventListener('gestureend', onGesture, { capture: true });
    vv?.removeEventListener('resize', onViewportChange);
    vv?.removeEventListener('scroll', onViewportChange);
    uninstallZoomLock = null;
  };

  return uninstallZoomLock;
}
