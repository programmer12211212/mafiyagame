interface TelegramWebAppThemeParams {
  bg_color?: string;
  text_color?: string;
  hint_color?: string;
  link_color?: string;
  button_color?: string;
  button_text_color?: string;
  secondary_bg_color?: string;
}

interface TelegramSafeAreaInset {
  top?: number;
  bottom?: number;
  left?: number;
  right?: number;
}

interface TelegramWebAppInstance {
  initData?: string;
  initDataUnsafe?: {
    user?: {
      id: number;
      first_name?: string;
      last_name?: string;
      username?: string;
      photo_url?: string;
      language_code?: string;
    };
    start_param?: string;
  };
  colorScheme?: 'light' | 'dark';
  themeParams?: TelegramWebAppThemeParams;
  viewportHeight?: number;
  viewportStableHeight?: number;
  safeAreaInset?: TelegramSafeAreaInset;
  contentSafeAreaInset?: TelegramSafeAreaInset;
  platform?: string;
  isVersionAtLeast?: (version: string) => boolean;
  HapticFeedback?: {
    impactOccurred?: (style: 'light' | 'medium' | 'heavy' | 'rigid' | 'soft') => void;
    notificationOccurred?: (type: 'error' | 'success' | 'warning') => void;
    selectionChanged?: () => void;
  };
  ready: () => void;
  expand: () => void;
  requestFullscreen?: () => void;
  disableVerticalSwipes?: () => void;
  close?: () => void;
  openTelegramLink?: (url: string) => void;
  openInvoice?: (url: string, callback?: (status: string) => void) => void;
  setHeaderColor?: (color: string) => void;
  setBackgroundColor?: (color: string) => void;
  onEvent?: (eventType: string, handler: () => void) => void;
  offEvent?: (eventType: string, handler: () => void) => void;
}

declare global {
  interface Window {
    Telegram?: {
      WebApp?: TelegramWebAppInstance;
    };
  }
}

export interface TelegramMiniAppInit {
  available: boolean;
  isTelegramWebApp: boolean;
  initData: string;
  /** Non-authoritative UI hint ONLY used to detect if a stale cookie belongs to a different Telegram ID. */
  unsafeUserId: string | null;
  /** Non-authoritative start_param hint from Telegram Mini App launch URL. Server verifies values strictly. */
  startParam: string | null;
  colorScheme: 'light' | 'dark';
  platform: string;
}

let lastViewportSyncHandler: (() => void) | null = null;
let lastSafeAreaHandler: (() => void) | null = null;

function applyTelegramSafeAreas(tg: TelegramWebAppInstance): void {
  const root = document.documentElement;
  const sa = tg.safeAreaInset ?? {};
  const csa = tg.contentSafeAreaInset ?? {};
  const safeTop = Math.max(0, Math.round(sa.top || 0));
  const safeBottom = Math.max(0, Math.round(sa.bottom || 0));
  const contentTop = Math.max(0, Math.round(csa.top || 0));
  const contentBottom = Math.max(0, Math.round(csa.bottom || 0));
  // Telegram contentSafeAreaInset is relative to safeAreaInset in fullscreen mode, so sum both.
  const totalTop = safeTop + contentTop;
  const totalBottom = safeBottom + contentBottom;
  root.style.setProperty('--tg-safe-top', `${safeTop}px`);
  root.style.setProperty('--tg-safe-bottom', `${safeBottom}px`);
  root.style.setProperty('--tg-content-safe-top', `${contentTop}px`);
  root.style.setProperty('--tg-content-safe-bottom', `${contentBottom}px`);
  root.style.setProperty('--tg-total-safe-top', `${totalTop}px`);
  root.style.setProperty('--tg-total-safe-bottom', `${totalBottom}px`);
  if ((tg as { isFullscreen?: boolean }).isFullscreen) {
    root.dataset.tgFullscreen = 'true';
  } else {
    delete root.dataset.tgFullscreen;
  }
}

export function setTelegramVerticalSwipesEnabled(enabled: boolean): void {
  try {
    const tg = window.Telegram?.WebApp as
      | (TelegramWebAppInstance & { enableVerticalSwipes?: () => void })
      | undefined;
    if (!tg || (typeof tg.isVersionAtLeast === 'function' && !tg.isVersionAtLeast('7.7'))) {
      return;
    }
    if (enabled) {
      tg.enableVerticalSwipes?.();
    } else {
      tg.disableVerticalSwipes?.();
    }
  } catch {
    // Ignore outside Telegram client
  }
}

function applyTelegramThemeAndViewport(tg: TelegramWebAppInstance): void {
  const root = document.documentElement;
  if (tg.colorScheme) {
    root.dataset.tgColorScheme = tg.colorScheme;
  }
  const tp = tg.themeParams;
  if (tp) {
    if (tp.bg_color) root.style.setProperty('--tg-theme-bg-color', tp.bg_color);
    if (tp.text_color) root.style.setProperty('--tg-theme-text-color', tp.text_color);
    if (tp.hint_color) root.style.setProperty('--tg-theme-hint-color', tp.hint_color);
    if (tp.button_color) root.style.setProperty('--tg-theme-button-color', tp.button_color);
    if (tp.button_text_color) {
      root.style.setProperty('--tg-theme-button-text-color', tp.button_text_color);
    }
    if (tp.secondary_bg_color) {
      root.style.setProperty('--tg-theme-secondary-bg-color', tp.secondary_bg_color);
    }
  }
  const syncHeight = () => {
    const h = tg.viewportStableHeight || tg.viewportHeight;
    if (typeof h === 'number' && h > 200) {
      root.style.setProperty('--tg-viewport-height', `${Math.round(h)}px`);
    }
  };
  const syncSafeArea = () => applyTelegramSafeAreas(tg);

  if (lastViewportSyncHandler) {
    tg.offEvent?.('viewportChanged', lastViewportSyncHandler);
  }
  if (lastSafeAreaHandler) {
    tg.offEvent?.('safeAreaChanged', lastSafeAreaHandler);
    tg.offEvent?.('contentSafeAreaChanged', lastSafeAreaHandler);
    tg.offEvent?.('fullscreenChanged', lastSafeAreaHandler);
  }
  lastViewportSyncHandler = syncHeight;
  lastSafeAreaHandler = syncSafeArea;
  syncHeight();
  syncSafeArea();
  tg.onEvent?.('viewportChanged', syncHeight);
  tg.onEvent?.('safeAreaChanged', syncSafeArea);
  tg.onEvent?.('contentSafeAreaChanged', syncSafeArea);
  tg.onEvent?.('fullscreenChanged', syncSafeArea);
}

export function triggerTelegramHaptic(
  kind: 'light' | 'medium' | 'heavy' | 'success' | 'error' | 'selection'
): void {
  try {
    const tg = window.Telegram?.WebApp;
    if (!tg || (typeof tg.isVersionAtLeast === 'function' && !tg.isVersionAtLeast('6.1'))) {
      return;
    }
    const hf = tg.HapticFeedback;
    if (!hf) return;
    if (kind === 'selection') {
      hf.selectionChanged?.();
    } else if (kind === 'success' || kind === 'error') {
      hf.notificationOccurred?.(kind);
    } else {
      hf.impactOccurred?.(kind);
    }
  } catch {
    // Ignore outside Telegram client
  }
}

export function initTelegramMiniApp(): TelegramMiniAppInit {
  const tg = window.Telegram?.WebApp;
  if (!tg) {
    return {
      available: false,
      isTelegramWebApp: false,
      initData: '',
      unsafeUserId: null,
      startParam: null,
      colorScheme: 'dark',
      platform: 'browser',
    };
  }
  try {
    tg.ready();
    tg.expand();
    // Do NOT force requestFullscreen() on launch: it places the WebView behind
    // iOS/Android status bars and Telegram's floating "Close" bar where users get stuck.
    // If Telegram itself opens in fullscreen (e.g. BotFather setting), exitFullscreen isn't
    // called, and CSS safe-area offsets (--app-safe-top) keep all controls cleanly below it.
    setTelegramVerticalSwipesEnabled(true);
    tg.setHeaderColor?.('#101916');
    tg.setBackgroundColor?.('#0B100E');
    applyTelegramThemeAndViewport(tg);
  } catch {
    // Ignore outside Telegram client
  }

  const initData = tg.initData ?? '';
  const unsafeId =
    typeof tg.initDataUnsafe?.user?.id === 'number' && tg.initDataUnsafe.user.id > 0
      ? String(tg.initDataUnsafe.user.id)
      : null;

  let startParam: string | null =
    typeof tg.initDataUnsafe?.start_param === 'string' && tg.initDataUnsafe.start_param.trim()
      ? tg.initDataUnsafe.start_param.trim()
      : null;
  if (!startParam) {
    try {
      const urlParam = new URLSearchParams(window.location.search).get('startapp');
      if (urlParam && urlParam.trim()) startParam = urlParam.trim();
    } catch {
      // Ignore invalid URL
    }
  }

  return {
    available: Boolean(initData),
    isTelegramWebApp: Boolean(initData),
    initData,
    unsafeUserId: unsafeId,
    startParam,
    colorScheme: tg.colorScheme === 'light' ? 'light' : 'dark',
    platform: tg.platform || 'telegram',
  };
}

export function buildTelegramShareUrl(shareUrl: string, text: string): string {
  const params = new URLSearchParams({ url: shareUrl, text });
  return `https://t.me/share/url?${params.toString()}`;
}

export function tryOpenTelegramLink(url: string): boolean {
  const tg = window.Telegram?.WebApp;
  if (tg && typeof tg.openTelegramLink === 'function' && url.startsWith('https://t.me/')) {
    try {
      tg.openTelegramLink(url);
      return true;
    } catch {
      return false;
    }
  }
  return false;
}

export function sanitizeTelegramUsername(raw?: string | null): string | null {
  if (!raw || typeof raw !== 'string') return null;
  const cleaned = raw
    .trim()
    .replace(/^https?:\/\/(t\.me|telegram\.me)\//i, '')
    .replace(/^@+/, '')
    .split(/[/?#]/)[0]
    .trim();
  if (!/^[a-zA-Z0-9_]{5,32}$/.test(cleaned)) return null;
  return cleaned;
}

function formatUzbekAmount(value: number): string {
  const safe = Number.isFinite(value) ? Math.trunc(value) : 0;
  return safe.toString().replace(/\B(?=(\d{3})+(?!\d))/g, ' ');
}

export function buildAdminHeartOrderMessage(heartsAmount: number, uzsPrice: number): string {
  return `Assalomu alaykum! ${formatUzbekAmount(heartsAmount)} 🚬 sotib olmoqchiman, narxi: ${formatUzbekAmount(uzsPrice)} so‘m ekan, men bunga roziman. Iltimos karta raqam bering.`;
}

export function buildAdminHeartOrderTelegramUrl(
  adminUsername: string,
  heartsAmount: number,
  uzsPrice: number
): string | null {
  const clean = sanitizeTelegramUsername(adminUsername);
  if (!clean) return null;
  const message = buildAdminHeartOrderMessage(heartsAmount, uzsPrice);
  return `https://t.me/${clean}?text=${encodeURIComponent(message)}`;
}

export function openTelegramInvoice(
  url: string,
  onClosed?: (status: string) => void
): boolean {
  const tg = window.Telegram?.WebApp;
  if (tg && typeof tg.openInvoice === 'function') {
    try {
      tg.openInvoice(url, (status) => {
        onClosed?.(status);
      });
      return true;
    } catch {
      return false;
    }
  }
  return false;
}

export function closeTelegramMiniApp(): void {
  try {
    window.Telegram?.WebApp?.close?.();
  } catch {
    // Ignore outside Telegram
  }
}
