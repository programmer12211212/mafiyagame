import { lazy, Suspense, useCallback, useEffect, useRef, useState } from 'react';
import {
  api,
  configureAuthHandlers,
  MafiaWebSocket,
  setAuthToken,
  setWsToken,
  type SocketVoiceEvent,
} from './api/client';
import { AuthScreen } from './components/AuthScreen';
import { BonusGiftModal } from './components/BonusGiftModal';
import { HeaderBar, type AppTab } from './components/HeaderBar';
import { LevelUpModal } from './components/LevelUpModal';
import { NotificationsDrawer } from './components/NotificationsDrawer';
import { PlayerDossierModal } from './components/PlayerDossierModal';
import { RoomsView } from './components/RoomsView';
import { ToastProvider, useToast } from './components/UiPrimitives';
import { WinterThemeLayer } from './components/WinterThemeLayer';
import type {
  AppNotification,
  AvatarId,
  BattleGiftEvent,
  BattleSnapshot,
  BattleSummary,
  BonusReceivedPayload,
  GiftCatalogItem,
  LevelUpPayload,
  RoomStateSnapshot,
  RoomSummary,
  UserProfile,
  WinterThemeSettings,
} from './game/types';
import { initTelegramMiniApp } from './utils/telegram';

const AdminView = lazy(() =>
  import('./components/AdminView').then((m) => ({ default: m.AdminView }))
);
const BattleArenaView = lazy(() =>
  import('./components/BattleArenaView').then((m) => ({ default: m.BattleArenaView }))
);
const BattleLobbyView = lazy(() =>
  import('./components/BattleLobbyView').then((m) => ({ default: m.BattleLobbyView }))
);
const GameTableView = lazy(() =>
  import('./components/GameTableView').then((m) => ({ default: m.GameTableView }))
);
const LobbyView = lazy(() =>
  import('./components/LobbyView').then((m) => ({ default: m.LobbyView }))
);
const ProfileView = lazy(() =>
  import('./components/ProfileView').then((m) => ({ default: m.ProfileView }))
);
const RulesView = lazy(() =>
  import('./components/RulesView').then((m) => ({ default: m.RulesView }))
);
const SettingsView = lazy(() =>
  import('./components/SettingsView').then((m) => ({ default: m.SettingsView }))
);
const ShopView = lazy(() =>
  import('./components/ShopView').then((m) => ({ default: m.ShopView }))
);
const VipView = lazy(() =>
  import('./components/VipView').then((m) => ({ default: m.VipView }))
);
const WallOfFameModal = lazy(() =>
  import('./components/WallOfFameModal').then((m) => ({ default: m.WallOfFameModal }))
);

function ViewLoadingFallback() {
  return (
    <div className="min-h-[45vh] flex items-center justify-center px-6 py-12">
      <div className="flex flex-col items-center gap-2 text-center">
        <div className="h-6 w-6 rounded-full border-2 border-[#D5AF65]/30 border-t-[#E6C785] animate-spin" />
        <span className="text-xs text-[#9299A6]">Yuklanmoqda...</span>
      </div>
    </div>
  );
}

const DEFAULT_WINTER_THEME: WinterThemeSettings = {
  enabled: false,
  snowEnabled: true,
  snowIntensity: 'medium',
};

function parseIncomingInviteHints(startParam?: string | null): {
  referralCode: string | null;
  roomInviteToken: string | null;
  battleInviteToken: string | null;
  openBattleTab: boolean;
} {
  let referralCode: string | null = null;
  let roomInviteToken: string | null = null;
  let battleInviteToken: string | null = null;
  let openBattleTab = false;

  const path = window.location.pathname || '';
  const refMatch = /^\/invite\/([A-Za-z0-9_-]{4,32})/.exec(path);
  if (refMatch) referralCode = refMatch[1].toUpperCase();
  const roomMatch = /^\/room-invite\/([A-Za-z0-9_-]{8,48})/.exec(path);
  if (roomMatch) roomInviteToken = roomMatch[1];
  const battleMatch = /^\/battle-invite\/([A-Za-z0-9_-]{8,48})/.exec(path);
  if (battleMatch) battleInviteToken = battleMatch[1];

  const searchTab = new URLSearchParams(window.location.search).get('tab');
  if (searchTab === 'battle') openBattleTab = true;

  if (startParam) {
    if (startParam.startsWith('ref_') && startParam.length >= 8) {
      referralCode = startParam.slice(4).toUpperCase();
    } else if (startParam.startsWith('room_') && startParam.length >= 13) {
      roomInviteToken = startParam.slice(5);
    } else if (startParam.startsWith('battle_') && startParam.length >= 13) {
      battleInviteToken = startParam.slice(7);
    } else if (startParam === 'battle') {
      openBattleTab = true;
    }
  }

  return { referralCode, roomInviteToken, battleInviteToken, openBattleTab };
}

function AppShell() {
  const { pushToast } = useToast();
  const [user, setUser] = useState<UserProfile | null>(null);
  const [booting, setBooting] = useState(true);
  const [telegramInitData, setTelegramInitData] = useState('');
  const [telegramStartParam, setTelegramStartParam] = useState<string | null>(null);
  const [referralCode, setReferralCode] = useState<string | null>(null);
  const [roomInviteHint, setRoomInviteHint] = useState<string | null>(null);
  const [telegramAuthError, setTelegramAuthError] = useState<string | null>(null);
  const [activeTab, setActiveTab] = useState<AppTab>('rooms');
  const [rooms, setRooms] = useState<RoomSummary[]>([]);
  const [loadingRooms, setLoadingRooms] = useState(false);
  const [activeRoom, setActiveRoom] = useState<RoomStateSnapshot | null>(null);
  const [battleEnabled, setBattleEnabled] = useState(true);
  const [battleGifts, setBattleGifts] = useState<GiftCatalogItem[]>([]);
  const [liveBattles, setLiveBattles] = useState<BattleSummary[]>([]);
  const [activeBattle, setActiveBattle] = useState<BattleSnapshot | null>(null);
  const [incomingBattleGifts, setIncomingBattleGifts] = useState<BattleGiftEvent[]>([]);
  const [battleLobbyRefresh, setBattleLobbyRefresh] = useState(0);
  const [wsConnected, setWsConnected] = useState(false);
  const [winterTheme, setWinterTheme] = useState<WinterThemeSettings>(DEFAULT_WINTER_THEME);
  const [notifications, setNotifications] = useState<AppNotification[]>([]);
  const [showNotifications, setShowNotifications] = useState(false);
  const [activeBonusGift, setActiveBonusGift] = useState<BonusReceivedPayload | null>(null);
  const [levelUpPayload, setLevelUpPayload] = useState<LevelUpPayload | null>(null);
  const [showWallOfFame, setShowWallOfFame] = useState(false);
  const [dossierTarget, setDossierTarget] = useState<{
    userId: string;
    displayName: string;
    username: string;
    avatarId: AvatarId;
    avatarUrl?: string | null;
  } | null>(null);

  const wsRef = useRef<MafiaWebSocket | null>(null);
  const voiceHandlerRef = useRef<((ev: SocketVoiceEvent) => void) | null>(null);
  const pendingRoomInviteRef = useRef<string | null>(null);
  const pendingBattleInviteRef = useRef<string | null>(null);
  const activeRoomIdRef = useRef<string | null>(null);
  const activeBattleIdRef = useRef<string | null>(null);
  const lastBattleSeqRef = useRef<number>(0);
  const shownGiftIdsRef = useRef<Set<string>>(new Set());
  const inTimedGameRef = useRef(false);
  const activeTabRef = useRef<AppTab>('rooms');
  const liveBattlesInFlightRef = useRef<Promise<void> | null>(null);
  const lastLiveBattlesFetchAtRef = useRef(0);
  const liveBattlesTrailingTimerRef = useRef<number | null>(null);

  useEffect(() => {
    activeRoomIdRef.current = activeRoom?.id ?? null;
  }, [activeRoom?.id]);

  useEffect(() => {
    activeBattleIdRef.current = activeBattle?.id ?? null;
  }, [activeBattle?.id]);

  useEffect(() => {
    activeTabRef.current = activeTab;
  }, [activeTab]);

  useEffect(() => {
    inTimedGameRef.current = Boolean(
      activeRoom &&
        activeRoom.phase !== 'lobby' &&
        activeRoom.phase !== 'countdown' &&
        activeRoom.phase !== 'ended'
    );
  }, [activeRoom]);

  useEffect(() => {
    let active = true;
    api
      .getTheme()
      .then((res) => {
        if (active && res.winterTheme) {
          setWinterTheme(res.winterTheme);
        }
      })
      .catch(() => {
        // Ignore transient network errors; keep default off state
      });
    return () => {
      active = false;
    };
  }, []);

  useEffect(() => {
    if (typeof document === 'undefined') return;
    document.documentElement.dataset.winterTheme = winterTheme.enabled ? 'on' : 'off';
    return () => {
      document.documentElement.dataset.winterTheme = 'off';
    };
  }, [winterTheme.enabled]);

  const registerVoiceHandler = useCallback((fn: ((ev: SocketVoiceEvent) => void) | null) => {
    voiceHandlerRef.current = fn;
  }, []);

  const sendVoiceSignal = useCallback((msg: Record<string, unknown>) => {
    return wsRef.current?.sendVoiceRaw(msg) ?? false;
  }, []);

  const loadNotifications = useCallback(async () => {
    try {
      const res = await api.getNotifications();
      setNotifications(res.notifications);
      const unreadGift = res.notifications.find(
        (n) => !n.isRead && n.title.startsWith('🎁') && !shownGiftIdsRef.current.has(n.id)
      );
      if (unreadGift && !inTimedGameRef.current) {
        shownGiftIdsRef.current.add(unreadGift.id);
        const lines = unreadGift.body.split('\n').filter(Boolean);
        const amtMatch = /(\d+)\s*(?:🚬|❤️)/.exec(unreadGift.body);
        const parsedAmount = amtMatch ? Number(amtMatch[1]) : 0;
        const firstLine = (lines[0] || 'Maxsus bonus').replace(/!$/, '');
        const middleLines = lines.slice(1).filter(
          (l) => !l.includes('qo‘shildi') && !l.includes('maroqli vaqt')
        );
        setActiveBonusGift({
          notificationId: unreadGift.id,
          title: unreadGift.title,
          bonusTitle: firstLine,
          amount: parsedAmount,
          message: middleLines.length > 0 ? middleLines.join('\n') : null,
        });
      }
    } catch {
      // Ignore if offline/unauthenticated
    }
  }, []);

  const loadBattleConfig = useCallback(async () => {
    try {
      const cfg = await api.getBattleConfig();
      setBattleEnabled(cfg.settings.enabled);
      setBattleGifts(cfg.gifts);
    } catch {
      // Ignore if unauthenticated
    }
  }, []);

  const handleLiveBattlesUpdated = useCallback((live: BattleSummary[], enabled: boolean) => {
    setBattleEnabled(enabled);
    setLiveBattles(live);
    lastLiveBattlesFetchAtRef.current = Date.now();
  }, []);

  const loadLiveBattles = useCallback(async (force = false) => {
    if (!force && typeof document !== 'undefined' && document.visibilityState === 'hidden') {
      return;
    }
    if (liveBattlesInFlightRef.current) {
      return liveBattlesInFlightRef.current;
    }
    const minIntervalMs = 3000;
    const elapsed = Date.now() - lastLiveBattlesFetchAtRef.current;
    if (!force && elapsed < minIntervalMs) {
      if (liveBattlesTrailingTimerRef.current === null) {
        liveBattlesTrailingTimerRef.current = window.setTimeout(() => {
          liveBattlesTrailingTimerRef.current = null;
          if (activeTabRef.current !== 'battle') {
            void loadLiveBattles(false);
          }
        }, minIntervalMs - elapsed);
      }
      return;
    }
    if (liveBattlesTrailingTimerRef.current !== null) {
      window.clearTimeout(liveBattlesTrailingTimerRef.current);
      liveBattlesTrailingTimerRef.current = null;
    }
    lastLiveBattlesFetchAtRef.current = Date.now();
    const p = (async () => {
      try {
        const res = await api.getBattleLobby();
        setBattleEnabled(res.settings.enabled);
        setLiveBattles(res.live);
      } catch {
        // Ignore if unauthenticated, disabled, or transiently rate limited
      } finally {
        liveBattlesInFlightRef.current = null;
      }
    })();
    liveBattlesInFlightRef.current = p;
    return p;
  }, []);

  useEffect(() => {
    return () => {
      if (liveBattlesTrailingTimerRef.current !== null) {
        window.clearTimeout(liveBattlesTrailingTimerRef.current);
        liveBattlesTrailingTimerRef.current = null;
      }
    };
  }, []);

  const syncUserMe = useCallback(
    async (restoreRoom = false) => {
      try {
        const me = await api.me();
        if (me.authenticated && me.user) {
          if (me.wsToken) setWsToken(me.wsToken);
          setUser(me.user);
          if (typeof me.battleEnabled === 'boolean') {
            setBattleEnabled(me.battleEnabled);
          }
          loadNotifications();
          if (restoreRoom && me.activeRoomId) {
            const roomRes = await api.getRoom(me.activeRoomId);
            setActiveRoom(roomRes.room);
          } else if (restoreRoom && me.activeBattleId) {
            const battleRes = await api.getBattleSnapshot(me.activeBattleId);
            lastBattleSeqRef.current = battleRes.battle.seq;
            setActiveBattle(battleRes.battle);
          }
        }
      } catch {
        // Not authenticated yet
      }
    },
    [loadNotifications]
  );

  const tryConsumePendingRoomInvite = useCallback(async () => {
    const token = pendingRoomInviteRef.current;
    if (!token) return false;
    pendingRoomInviteRef.current = null;
    if (window.location.pathname.startsWith('/room-invite/')) {
      window.history.replaceState(null, '', '/');
    }
    try {
      const res = await api.joinByInviteToken(token);
      setActiveRoom(res.room);
      if (res.joinedAs === 'spectator') {
        pushToast('O‘yin boshlangan — siz tomoshabin sifatida qo‘shildingiz.', 'info');
      } else {
        pushToast(`«${res.room.name}» xonasiga qo‘shildingiz!`, 'success');
      }
      return true;
    } catch (err) {
      pushToast(
        err instanceof Error ? err.message : 'Taklif havolasi bo‘yicha kirib bo‘lmadi.',
        'error'
      );
      return false;
    }
  }, [pushToast]);

  const tryConsumePendingBattleInvite = useCallback(async (currentUserId?: string) => {
    const token = pendingBattleInviteRef.current;
    if (!token) return false;
    pendingBattleInviteRef.current = null;
    if (window.location.pathname.startsWith('/battle-invite/')) {
      window.history.replaceState(null, '', '/');
    }
    try {
      const invRes = await api.getBattleByInviteToken(token);
      const b = invRes.battle;
      if (b.status === 'FINISHED' || b.status === 'CANCELLED') {
        pushToast('Bu battle yakunlangan', 'info');
      }
      let snapRes;
      if (
        b.status === 'WAITING' &&
        currentUserId &&
        b.player1.userId !== currentUserId &&
        (!b.player2 || b.player2.userId === currentUserId)
      ) {
        try {
          snapRes = await api.acceptBattleInvite(b.id);
          pushToast('Siz battle’ga raqib sifatida qo‘shildingiz!', 'success');
        } catch (acceptErr) {
          pushToast(
            acceptErr instanceof Error ? acceptErr.message : 'Battle taklifini qabul qilib bo‘lmadi.',
            'error'
          );
          snapRes = await api.getBattleSnapshot(b.id);
        }
      } else if (
        (b.status === 'ACTIVE' || b.status === 'COUNTDOWN' || b.status === 'READY') &&
        (!currentUserId ||
          (b.player1.userId !== currentUserId && b.player2?.userId !== currentUserId))
      ) {
        snapRes = await api.joinBattleAsViewer(b.id).catch(() => api.getBattleSnapshot(b.id));
      } else {
        snapRes = await api.getBattleSnapshot(b.id);
      }
      lastBattleSeqRef.current = snapRes.battle.seq;
      setActiveBattle(snapRes.battle);
      return true;
    } catch (err) {
      pushToast(
        err instanceof Error ? err.message : 'Battle taklifini ochib bo‘lmadi.',
        'error'
      );
      return false;
    }
  }, [pushToast]);

  const authenticateWithTelegram = useCallback(
    async (initData: string, startParam?: string | null, refCode?: string | null) => {
      setTelegramAuthError(null);
      const tgRes = await api.loginTelegram(initData, startParam, refCode);
      setAuthToken(tgRes.token);
      if (tgRes.wsToken) setWsToken(tgRes.wsToken);
      setUser(tgRes.user);
      if (typeof tgRes.battleEnabled === 'boolean') {
        setBattleEnabled(tgRes.battleEnabled);
      } else {
        void loadBattleConfig();
      }
      loadNotifications();
      const joinedInvite = await tryConsumePendingRoomInvite();
      const joinedBattle = !joinedInvite ? await tryConsumePendingBattleInvite(tgRes.user.id) : false;
      if (!joinedInvite && !joinedBattle) {
        try {
          if (tgRes.activeRoomId) {
            const roomRes = await api.getRoom(tgRes.activeRoomId);
            setActiveRoom(roomRes.room);
          } else if (tgRes.activeBattleId) {
            const battleRes = await api.getBattleSnapshot(tgRes.activeBattleId);
            lastBattleSeqRef.current = battleRes.battle.seq;
            setActiveBattle(battleRes.battle);
          }
        } catch {
          // Ignore room/battle restore errors
        }
      }
      if (tgRes.isNewAccount) {
        pushToast('Telegram hisobingiz orqali profilingiz yaratildi!', 'success');
      }
    },
    [loadBattleConfig, loadNotifications, pushToast, tryConsumePendingBattleInvite, tryConsumePendingRoomInvite]
  );

  useEffect(() => {
    configureAuthHandlers({
      onSessionRefreshed: (freshUser) => {
        setTelegramAuthError(null);
        setUser(freshUser);
      },
      onUnauthorized: (message) => {
        setAuthToken(null);
        setWsToken(null);
        setActiveRoom(null);
        setActiveBattle(null);
        setNotifications([]);
        if (window.location.pathname === '/admin' || window.location.hash === '#admin') {
          window.history.replaceState(null, '', '/');
        }
        setActiveTab('rooms');
        setTelegramAuthError(message);
        setUser(null);
      },
    });
    return () => configureAuthHandlers({});
  }, []);

  useEffect(() => {
    const tg = initTelegramMiniApp();
    if (tg.initData) {
      setTelegramInitData(tg.initData);
    }
    if (tg.startParam) {
      setTelegramStartParam(tg.startParam);
    }

    const hints = parseIncomingInviteHints(tg.startParam);
    if (hints.referralCode) {
      setReferralCode(hints.referralCode);
    }
    if (hints.roomInviteToken) {
      pendingRoomInviteRef.current = hints.roomInviteToken;
      setRoomInviteHint(hints.roomInviteToken);
    }
    if (hints.battleInviteToken) {
      pendingBattleInviteRef.current = hints.battleInviteToken;
    }
    if (hints.openBattleTab) {
      setActiveTab('battle');
    }

    (async () => {
      try {
        // Inside Telegram Mini App, authenticate in one round-trip with verified initData
        if (tg.initData) {
          try {
            await authenticateWithTelegram(tg.initData, tg.startParam, hints.referralCode);
          } catch (err) {
            setTelegramAuthError(
              err instanceof Error
                ? err.message
                : 'Telegram orqali avtomatik kirish amalga oshmadi.'
            );
          }
          return;
        }

        const me = await api.me();
        if (me.authenticated && me.user) {
          if (me.wsToken) setWsToken(me.wsToken);
          setUser(me.user);
          if (typeof me.battleEnabled === 'boolean') {
            setBattleEnabled(me.battleEnabled);
          }
          loadNotifications();
          void loadBattleConfig();
          try {
            const joinedInvite = await tryConsumePendingRoomInvite();
            const joinedBattle = !joinedInvite ? await tryConsumePendingBattleInvite(me.user.id) : false;
            if (!joinedInvite && !joinedBattle) {
              if (me.activeRoomId) {
                const roomRes = await api.getRoom(me.activeRoomId);
                setActiveRoom(roomRes.room);
              } else if (me.activeBattleId) {
                const battleRes = await api.getBattleSnapshot(me.activeBattleId);
                lastBattleSeqRef.current = battleRes.battle.seq;
                setActiveBattle(battleRes.battle);
              }
            }
          } catch {
            // Keep authenticated session intact even if active room/battle restore fails transiently
          }
        }
      } catch {
        // Fall back to Telegram-only AuthScreen
      } finally {
        setBooting(false);
      }
    })();
  }, [
    authenticateWithTelegram,
    loadBattleConfig,
    loadNotifications,
    tryConsumePendingBattleInvite,
    tryConsumePendingRoomInvite,
  ]);

  const wsCallbacksRef = useRef({
    syncUserMe,
    loadNotifications,
    loadBattleConfig,
    loadLiveBattles,
    handleLiveBattlesUpdated,
    pushToast,
  });
  useEffect(() => {
    wsCallbacksRef.current = {
      syncUserMe,
      loadNotifications,
      loadBattleConfig,
      loadLiveBattles,
      handleLiveBattlesUpdated,
      pushToast,
    };
  }, [syncUserMe, loadNotifications, loadBattleConfig, loadLiveBattles, handleLiveBattlesUpdated, pushToast]);

  useEffect(() => {
    if (!user?.id) {
      wsRef.current?.disconnect();
      wsRef.current = null;
      return;
    }

    setLoadingRooms(true);
    api
      .listRooms()
      .then((r) => setRooms(r.rooms))
      .catch(() => {})
      .finally(() => setLoadingRooms(false));
    void wsCallbacksRef.current.loadBattleConfig();
    void wsCallbacksRef.current.loadLiveBattles();

    const socket = new MafiaWebSocket(
      (ev) => {
        const cbs = wsCallbacksRef.current;
        if (ev.type === 'rooms:list' && ev.rooms) {
          setRooms(ev.rooms);
        } else if (ev.type === 'room:state' && ev.room) {
          setActiveRoom(ev.room);
        } else if (ev.type === 'profile:sync') {
          void cbs.syncUserMe(false);
        } else if (ev.type === 'level:up' && ev.levelUp) {
          setLevelUpPayload(ev.levelUp);
          void cbs.syncUserMe(false);
        } else if (ev.type === 'bonus:received' && ev.bonus) {
          shownGiftIdsRef.current.add(ev.bonus.notificationId);
          void cbs.syncUserMe(false);
          void cbs.loadNotifications();
          if (inTimedGameRef.current) {
            cbs.pushToast(
              `🎁 ${ev.bonus.bonusTitle}: hisobingizga ${ev.bonus.amount} 🚬 qo‘shildi!`,
              'success'
            );
          } else {
            setActiveBonusGift(ev.bonus);
          }
        } else if (
          (ev.type === 'battle:snapshot' ||
            ev.type === 'battle:state' ||
            ev.type === 'battle:finished' ||
            ev.type === 'battle:cancelled') &&
          ev.snapshot
        ) {
          const snap = ev.snapshot;
          if (ev.type === 'battle:snapshot') {
            if (activeBattleIdRef.current === snap.id || !activeBattleIdRef.current) {
              lastBattleSeqRef.current = ev.seq ?? snap.seq;
              setActiveBattle(snap);
            }
          } else if (activeBattleIdRef.current === snap.id || ev.type === 'battle:state') {
            if (
              typeof ev.seq !== 'number' ||
              ev.seq >= lastBattleSeqRef.current ||
              activeBattleIdRef.current !== snap.id
            ) {
              lastBattleSeqRef.current = ev.seq ?? snap.seq;
              setActiveBattle(snap);
            }
          }
          if (ev.type === 'battle:finished' || ev.type === 'battle:cancelled') {
            void cbs.syncUserMe(false);
            setBattleLobbyRefresh((c) => c + 1);
            void cbs.loadLiveBattles();
          }
        } else if (ev.type === 'battle:gifts-batch') {
          if (ev.battleId !== activeBattleIdRef.current) return;
          if (ev.snapshot && (!ev.seq || ev.seq >= lastBattleSeqRef.current)) {
            lastBattleSeqRef.current = ev.seq ?? ev.snapshot.seq;
            setActiveBattle(ev.snapshot);
          }
          if (ev.gifts && ev.gifts.length > 0) {
            setIncomingBattleGifts(ev.gifts);
          }
        } else if (ev.type === 'battle:viewers' && ev.battleId === activeBattleIdRef.current) {
          setActiveBattle((prev) =>
            prev && prev.id === ev.battleId && typeof ev.viewerCount === 'number'
              ? { ...prev, viewerCount: ev.viewerCount }
              : prev
          );
        } else if (ev.type === 'battle:list-updated') {
          if (Array.isArray(ev.live)) {
            cbs.handleLiveBattlesUpdated(ev.live, ev.enabled ?? true);
          }
          if (activeTabRef.current === 'battle') {
            setBattleLobbyRefresh((c) => c + 1);
          } else if (!Array.isArray(ev.live)) {
            void cbs.loadLiveBattles(false);
          }
        } else if (ev.type === 'theme:winter-updated' && ev.winterTheme) {
          setWinterTheme(ev.winterTheme);
        } else if (ev.type.startsWith('voice:')) {
          voiceHandlerRef.current?.(ev);
        } else if (ev.type === 'error' && ev.error) {
          cbs.pushToast(ev.error, 'error');
        }
      },
      (connected) => setWsConnected(connected),
      () => {
        const cbs = wsCallbacksRef.current;
        void cbs.syncUserMe(false);
        const curBattleId = activeBattleIdRef.current;
        if (curBattleId) {
          api
            .getBattleSnapshot(curBattleId)
            .then((res) => {
              lastBattleSeqRef.current = res.battle.seq;
              setActiveBattle(res.battle);
            })
            .catch(() => {});
        }
        const curRoomId = activeRoomIdRef.current;
        if (curRoomId) {
          api
            .getRoom(curRoomId)
            .then((res) => setActiveRoom(res.room))
            .catch(() => {});
        }
      }
    );

    if (activeRoomIdRef.current) {
      socket.subscribeRoom(activeRoomIdRef.current);
    }
    if (activeBattleIdRef.current) {
      socket.subscribeBattle(activeBattleIdRef.current);
    }
    socket.connect();
    wsRef.current = socket;

    return () => {
      setWsConnected(false);
      socket.disconnect();
      wsRef.current = null;
    };
  }, [user?.id]);

  useEffect(() => {
    wsRef.current?.subscribeRoom(activeRoom?.id ?? null);
  }, [activeRoom?.id]);

  useEffect(() => {
    wsRef.current?.subscribeBattle(activeBattle?.id ?? null);
  }, [activeBattle?.id]);

  // Strictly guard direct /admin, #admin, ?tab=admin, or Telegram ?startapp=admin URL access
  useEffect(() => {
    const syncRoute = () => {
      const searchParams = new URLSearchParams(window.location.search);
      const wantsAdmin =
        window.location.pathname === '/admin' ||
        window.location.pathname.startsWith('/admin/') ||
        window.location.hash === '#admin' ||
        searchParams.get('startapp') === 'admin' ||
        searchParams.get('tab') === 'admin' ||
        telegramStartParam === 'admin';
      if (wantsAdmin) {
        if (user && user.role === 'admin') {
          setActiveTab('admin');
        } else if (!booting) {
          if (window.location.pathname.startsWith('/admin') || window.location.hash === '#admin') {
            window.history.replaceState(null, '', '/');
          }
          setActiveTab('rooms');
        }
      }
    };
    syncRoute();
    window.addEventListener('popstate', syncRoute);
    window.addEventListener('hashchange', syncRoute);
    return () => {
      window.removeEventListener('popstate', syncRoute);
      window.removeEventListener('hashchange', syncRoute);
    };
  }, [user, booting, telegramStartParam]);

  const handleSelectTab = (tab: AppTab) => {
    if (tab === 'admin') {
      if (!user || user.role !== 'admin') {
        window.history.replaceState(null, '', '/');
        setActiveTab('rooms');
        return;
      }
      window.history.replaceState(null, '', '/admin');
    } else if (window.location.pathname === '/admin' || window.location.hash === '#admin') {
      window.history.replaceState(null, '', '/');
    }
    setActiveTab(tab);
  };

  const handleWatchLiveBattle = async (battleId: string) => {
    try {
      const res = await api.joinBattleAsViewer(battleId);
      lastBattleSeqRef.current = res.battle.seq;
      setIncomingBattleGifts([]);
      setActiveBattle(res.battle);
    } catch (err) {
      pushToast(err instanceof Error ? err.message : 'Live Battle’ga kirib bo‘lmadi.', 'error');
    }
  };

  const handleSpectateFromAdmin = async (roomId: string) => {
    try {
      const res = await api.spectateRoom(roomId);
      setActiveRoom(res.room);
    } catch (err) {
      pushToast(err instanceof Error ? err.message : 'Xonani kuzatish imkoni bo‘lmadi.', 'error');
    }
  };

  const handleAuthenticated = async (authedUser: UserProfile) => {
    setUser(authedUser);
    loadNotifications();
    void loadBattleConfig();
    if (window.location.pathname.startsWith('/invite/')) {
      window.history.replaceState(null, '', '/');
    }
    const joinedInvite = await tryConsumePendingRoomInvite();
    const joinedBattle = !joinedInvite ? await tryConsumePendingBattleInvite(authedUser.id) : false;
    if (!joinedInvite && !joinedBattle) {
      try {
        const me = await api.me();
        if (typeof me.battleEnabled === 'boolean') {
          setBattleEnabled(me.battleEnabled);
        }
        if (me.activeRoomId) {
          const roomRes = await api.getRoom(me.activeRoomId);
          setActiveRoom(roomRes.room);
        } else if (me.activeBattleId) {
          const battleRes = await api.getBattleSnapshot(me.activeBattleId);
          lastBattleSeqRef.current = battleRes.battle.seq;
          setActiveBattle(battleRes.battle);
        }
      } catch {
        // Ignore
      }
    }
  };

  const handleLogout = async () => {
    try {
      await api.logout();
    } catch {
      // Ignore
    }
    setAuthToken(null);
    setActiveRoom(null);
    setActiveBattle(null);
    setNotifications([]);
    if (window.location.pathname === '/admin' || window.location.hash === '#admin') {
      window.history.replaceState(null, '', '/');
    }
    setActiveTab('rooms');
    setUser(null);
  };

  const handleSendChat = async (text: string) => {
    if (!activeRoom) return;
    const sentViaWs = wsRef.current?.sendChat(activeRoom.id, text);
    if (!sentViaWs) {
      try {
        await api.sendChat(activeRoom.id, text);
      } catch (err) {
        pushToast(err instanceof Error ? err.message : 'Xabar yuborilmadi.', 'error');
      }
    }
  };

  const handleMarkNotificationRead = async (id: string) => {
    setNotifications((prev) =>
      prev.map((n) => (n.id === id ? { ...n, isRead: true } : n))
    );
    await api.markNotificationRead(id).catch(() => {});
  };

  const handleMarkAllRead = async () => {
    setNotifications((prev) => prev.map((n) => ({ ...n, isRead: true })));
    await api.markAllNotificationsRead().catch(() => {});
  };

  if (booting) {
    return (
      <div className="app-winter-root relative min-h-screen bg-[#090B10] text-[#E6C785] flex flex-col items-center justify-center gap-3 px-6 text-center">
        <WinterThemeLayer settings={winterTheme} gamePhase={null} />
        <h1 className="relative z-10 font-display text-3xl font-bold tracking-wide">Qora Shahar</h1>
        <p className="relative z-10 text-xs text-[#9299A6]">
          {telegramInitData
            ? 'Telegram profilingiz tekshirilmoqda...'
            : 'Platforma yuklanmoqda...'}
        </p>
      </div>
    );
  }

  if (!user) {
    return (
      <>
        <WinterThemeLayer settings={winterTheme} gamePhase={null} />
        <div className="relative z-10">
          <AuthScreen
            telegramInitData={telegramInitData}
            initialReferralCode={referralCode}
            telegramStartParam={telegramStartParam}
            initialRoomInviteToken={roomInviteHint}
            authError={telegramAuthError}
            onAuthenticated={handleAuthenticated}
          />
        </div>
      </>
    );
  }

  const inLobby =
    activeRoom && (activeRoom.phase === 'lobby' || activeRoom.phase === 'countdown');
  const inActiveGame =
    activeRoom && activeRoom.phase !== 'lobby' && activeRoom.phase !== 'countdown';
  const unreadNotifications = notifications.filter((n) => !n.isRead).length;

  return (
    <div className="app-winter-root relative min-h-screen bg-[#090B10] text-[#F3F4F6]">
      <WinterThemeLayer
        settings={winterTheme}
        gamePhase={inActiveGame && activeRoom ? activeRoom.phase : null}
      />
      <div className="relative z-10">
      <HeaderBar
        user={user}
        activeTab={activeTab}
        unreadNotifications={unreadNotifications}
        onOpenNotifications={() => {
          loadNotifications();
          setShowNotifications(true);
        }}
        onOpenWallOfFame={() => setShowWallOfFame(true)}
        onSelectTab={handleSelectTab}
        onLogout={handleLogout}
        inRoom={Boolean(activeRoom || activeBattle)}
        battleEnabled={battleEnabled}
        liveBattleCount={battleEnabled ? liveBattles.length : 0}
      />

      {showWallOfFame && (
        <Suspense fallback={null}>
          <WallOfFameModal
            open={showWallOfFame}
            onClose={() => setShowWallOfFame(false)}
            onInspectPlayer={(entry) => {
              setShowWallOfFame(false);
              setDossierTarget({
                userId: entry.userId,
                displayName: entry.displayName,
                username: entry.username,
                avatarId: entry.avatarId,
                avatarUrl: entry.avatarUrl,
              });
            }}
          />
        </Suspense>
      )}

      <PlayerDossierModal
        open={Boolean(dossierTarget)}
        target={dossierTarget}
        onClose={() => setDossierTarget(null)}
      />

      <NotificationsDrawer
        open={showNotifications}
        notifications={notifications}
        onClose={() => setShowNotifications(false)}
        onMarkRead={handleMarkNotificationRead}
        onMarkAllRead={handleMarkAllRead}
      />

      <BonusGiftModal
        gift={activeBonusGift}
        onClose={() => {
          if (activeBonusGift?.notificationId) {
            void handleMarkNotificationRead(activeBonusGift.notificationId);
          }
          setActiveBonusGift(null);
        }}
      />

      <LevelUpModal
        payload={levelUpPayload}
        onClose={() => setLevelUpPayload(null)}
      />

      <Suspense fallback={<ViewLoadingFallback />}>
      {inLobby && activeRoom ? (
        <LobbyView
          user={user}
          room={activeRoom}
          entryFee={rooms.find((r) => r.id === activeRoom.id)?.entryFee ?? rooms[0]?.entryFee ?? 55}
          onRoomUpdated={setActiveRoom}
          onUserUpdated={setUser}
          onLeaveRoom={() => {
            setActiveRoom(null);
            syncUserMe(false);
          }}
          onSendChat={handleSendChat}
          onSendVoiceSignal={sendVoiceSignal}
          onRegisterVoiceHandler={registerVoiceHandler}
        />
      ) : inActiveGame && activeRoom ? (
        <GameTableView
          user={user}
          room={activeRoom}
          onRoomUpdated={setActiveRoom}
          onUserUpdated={setUser}
          onLeaveRoom={() => {
            setActiveRoom(null);
            syncUserMe(false);
          }}
          onSendChat={handleSendChat}
          onSendVoiceSignal={sendVoiceSignal}
          onRegisterVoiceHandler={registerVoiceHandler}
        />
      ) : activeBattle ? (
        <BattleArenaView
          user={user}
          battle={activeBattle}
          gifts={battleGifts}
          wsConnected={wsConnected}
          incomingGifts={incomingBattleGifts}
          onBattleUpdated={(snap) => {
            lastBattleSeqRef.current = snap.seq;
            setActiveBattle(snap);
          }}
          onUserUpdated={setUser}
          onExitArena={() => {
            const exitingId = activeBattle.id;
            const exitingRole = activeBattle.myRole;
            setActiveBattle(null);
            setIncomingBattleGifts([]);
            setActiveTab('battle');
            if (exitingRole === 'spectator') {
              void api.leaveBattleViewer(exitingId).catch(() => {});
            }
            syncUserMe(false);
          }}
          onGoToShop={() => {
            const exitingId = activeBattle.id;
            const exitingRole = activeBattle.myRole;
            setActiveBattle(null);
            setIncomingBattleGifts([]);
            setActiveTab('shop');
            if (exitingRole === 'spectator') {
              void api.leaveBattleViewer(exitingId).catch(() => {});
            }
          }}
        />
      ) : activeTab === 'rooms' ? (
        <RoomsView
          user={user}
          rooms={rooms}
          loadingRooms={loadingRooms}
          liveBattles={battleEnabled ? liveBattles : []}
          onWatchBattle={handleWatchLiveBattle}
          onOpenBattleTab={() => handleSelectTab('battle')}
          onJoinedRoom={setActiveRoom}
          onOpenRules={() => handleSelectTab('rules')}
          onOpenProfile={() => handleSelectTab('profile')}
          onOpenShop={() => handleSelectTab('shop')}
          onOpenWallOfFame={() => setShowWallOfFame(true)}
        />
      ) : activeTab === 'battle' ? (
        <BattleLobbyView
          user={user}
          refreshSignal={battleLobbyRefresh}
          onLiveBattlesUpdated={handleLiveBattlesUpdated}
          onOpenArena={(snap) => {
            lastBattleSeqRef.current = snap.seq;
            setIncomingBattleGifts([]);
            setActiveBattle(snap);
          }}
        />
      ) : activeTab === 'vip' ? (
        <VipView
          user={user}
          onUserUpdated={setUser}
          onGoToShop={() => handleSelectTab('shop')}
        />
      ) : activeTab === 'shop' ? (
        <ShopView
          user={user}
          onUserUpdated={setUser}
        />
      ) : activeTab === 'rules' ? (
        <RulesView />
      ) : activeTab === 'profile' ? (
        <ProfileView
          user={user}
          onUserUpdated={setUser}
          onOpenVip={() => handleSelectTab('vip')}
        />
      ) : activeTab === 'settings' ? (
        <SettingsView
          user={user}
          telegramInitData={telegramInitData}
          onUserUpdated={setUser}
        />
      ) : activeTab === 'admin' && user.role === 'admin' ? (
        <AdminView
          onSpectateRoom={handleSpectateFromAdmin}
          onBattleSettingsChanged={(s) => setBattleEnabled(s.enabled)}
          onWinterThemeChanged={(w) => setWinterTheme(w)}
        />
      ) : (
        <RoomsView
          user={user}
          rooms={rooms}
          loadingRooms={loadingRooms}
          liveBattles={battleEnabled ? liveBattles : []}
          onWatchBattle={handleWatchLiveBattle}
          onOpenBattleTab={() => handleSelectTab('battle')}
          onJoinedRoom={setActiveRoom}
          onOpenRules={() => handleSelectTab('rules')}
          onOpenProfile={() => handleSelectTab('profile')}
          onOpenShop={() => handleSelectTab('shop')}
          onOpenWallOfFame={() => setShowWallOfFame(true)}
        />
      )}
      </Suspense>
      </div>
    </div>
  );
}

export default function App() {
  return (
    <ToastProvider>
      <AppShell />
    </ToastProvider>
  );
}
