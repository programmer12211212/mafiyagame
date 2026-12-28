import type {
  AdminAuditLog,
  AdminBonusesOverview,
  AdminCosmeticsOverview,
  AdminDashboardData,
  AdminEconomyOverview,
  AdminExpOverview,
  AdminGameItem,
  AdminOverview,
  AdminReferralOverview,
  AdminSettings,
  AdminShopOverview,
  AdminTransactionItem,
  AdminUserItem,
  AdminVipOverview,
  AppNotification,
  AvatarId,
  BattleAdminOverview,
  BattleCandidateUser,
  BattleGiftEvent,
  BattleGiftTier,
  BattleLeaderboardPeriod,
  BattleLeaderboardResponse,
  BattlePromoItem,
  BattleSettings,
  BattleSnapshot,
  BattleSummary,
  BattleUserStats,
  BonusDeliveryItem,
  BonusReceivedPayload,
  BonusRecurrenceType,
  BonusRunHistoryItem,
  BonusTargetType,
  BotConfigSettings,
  CosmeticAccessType,
  CosmeticCategory,
  FriendListItem,
  FriendRequestItem,
  FriendshipStatus,
  GiftCatalogItem,
  HeartEconomySettings,
  HeartPackage,
  HeartTopupOrder,
  HeartTransaction,
  LeaderboardFaction,
  LeaderboardPeriod,
  LeaderboardResponse,
  LevelConfigItem,
  LevelUpPayload,
  MatchHistoryItem,
  NewsItem,
  PlayerDossier,
  PlayerReport,
  ProfileCosmeticItem,
  PublicPlatformStats,
  ReferralSummary,
  RoomInviteInfo,
  RoomStateSnapshot,
  RoomSummary,
  ScheduledBonusItem,
  ShopItemType,
  ShopProduct,
  ShopPurchaseItem,
  TableThemeDefinition,
  TableThemeId,
  TableThemesResponse,
  UserCosmeticsOverview,
  UserInventoryItem,
  UserProfile,
  VipFeatureFlags,
  VipPlanItem,
  VipSubscriptionRecord,
  VipTierId,
  VoicePeerState,
  WinnerTeam,
  WinterThemeSettings,
} from '../game/types';

export interface VoiceClientConfig {
  mode: 'webrtc-mesh' | 'livekit';
  sfuConfigured: boolean;
  turnConfigured: boolean;
  iceServers: RTCIceServer[];
  maxPeersPerRoom: number;
}

let memoryToken: string | null = null;
let wsToken: string | null = null;

export interface ClientAuthHandlers {
  onSessionRefreshed?: (user: UserProfile) => void;
  onUnauthorized?: (message: string) => void;
}

let authHandlers: ClientAuthHandlers = {};
let refreshInFlight: Promise<boolean> | null = null;

export function configureAuthHandlers(handlers: ClientAuthHandlers): void {
  authHandlers = handlers;
}

export function setAuthToken(token: string | null): void {
  memoryToken = token;
}

export function getAuthToken(): string | null {
  return memoryToken;
}

export function setWsToken(token: string | null): void {
  wsToken = token;
}

export function getWsToken(): string | null {
  return wsToken;
}

function isAuthLifecyclePath(path: string): boolean {
  return (
    path.startsWith('/api/auth/telegram') && path !== '/api/auth/telegram/link' ||
    path === '/api/auth/logout' ||
    path === '/api/auth/me' ||
    path === '/api/auth/login' ||
    path === '/api/auth/register' ||
    path.startsWith('/api/auth/password-reset/')
  );
}

async function tryRecoverTelegramSession(): Promise<boolean> {
  if (typeof window === 'undefined') return false;
  const initData = window.Telegram?.WebApp?.initData?.trim() || '';
  if (!initData) return false;

  if (refreshInFlight) {
    return refreshInFlight;
  }

  refreshInFlight = (async () => {
    try {
      const res = await fetch('/api/auth/telegram', {
        method: 'POST',
        headers: {
          'Content-Type': 'application/json',
          'X-Requested-With': 'XMLHttpRequest',
        },
        credentials: 'include',
        body: JSON.stringify({ initData }),
      });
      const data = await res.json().catch(() => ({}));
      if (res.ok && typeof data?.token === 'string' && data?.user) {
        setAuthToken(data.token);
        if (typeof data?.wsToken === 'string') {
          setWsToken(data.wsToken);
        }
        authHandlers.onSessionRefreshed?.(data.user as UserProfile);
        return true;
      }
      return false;
    } catch {
      return false;
    }
  })().finally(() => {
    refreshInFlight = null;
  });

  return refreshInFlight;
}

async function refreshWsTokenFromSession(): Promise<boolean> {
  const tgRecovered = await tryRecoverTelegramSession();
  if (tgRecovered) return true;
  try {
    const res = await fetch('/api/auth/me', {
      headers: {
        'Content-Type': 'application/json',
        'X-Requested-With': 'XMLHttpRequest',
        ...(memoryToken ? { Authorization: `Bearer ${memoryToken}` } : {}),
      },
      credentials: 'include',
    });
    const data = await res.json().catch(() => ({}));
    if (res.ok && data?.authenticated && typeof data?.wsToken === 'string') {
      setWsToken(data.wsToken);
      return true;
    }
    return false;
  } catch {
    return false;
  }
}

export class ApiHttpError extends Error {
  status: number;
  retryAfterSec?: number;

  constructor(message: string, status: number, retryAfterSec?: number) {
    super(message);
    this.name = 'ApiHttpError';
    this.status = status;
    this.retryAfterSec = retryAfterSec;
  }
}

async function request<T>(
  path: string,
  options: RequestInit = {},
  retried = false,
  retry503Count = 0
): Promise<T> {
  const headers = new Headers(options.headers);
  headers.set('Content-Type', 'application/json');
  headers.set('X-Requested-With', 'XMLHttpRequest');
  if (memoryToken) {
    headers.set('Authorization', `Bearer ${memoryToken}`);
  }

  const res = await fetch(path, {
    ...options,
    headers,
    credentials: 'include',
  });

  const data = await res.json().catch(() => ({}));
  if (!res.ok) {
    if (
      res.status === 503 &&
      retry503Count < 2 &&
      (!options.method || options.method.toUpperCase() === 'GET' || path.startsWith('/api/auth/'))
    ) {
      await new Promise((r) => setTimeout(r, 750 * (retry503Count + 1)));
      return request<T>(path, options, retried, retry503Count + 1);
    }
    if (res.status === 401 && !isAuthLifecyclePath(path)) {
      memoryToken = null;
      wsToken = null;
      if (!retried) {
        const recovered = await tryRecoverTelegramSession();
        if (recovered) {
          return request<T>(path, options, true, retry503Count);
        }
      }
      authHandlers.onUnauthorized?.(
        data.error || 'Sessiya muddati tugagan yoki hisob bloklangan.'
      );
    }
    if (res.status === 429) {
      const retryHeader = Number(res.headers.get('Retry-After'));
      const retryAfterSec =
        Number.isFinite(retryHeader) && retryHeader > 0 ? Math.ceil(retryHeader) : undefined;
      const msg =
        typeof data?.error === 'string' && data.error.trim()
          ? data.error
          : retryAfterSec
            ? `Juda ko‘p so‘rov yuborildi. ${retryAfterSec} soniyadan keyin urinib ko‘ring.`
            : 'Juda ko‘p so‘rov yuborildi. Biroz kutib qayta urinib ko‘ring.';
      throw new ApiHttpError(msg, 429, retryAfterSec);
    }
    throw new ApiHttpError(data.error || `So‘rov xatosi (${res.status})`, res.status);
  }
  return data as T;
}

export const api = {
  getPublicStats: () => request<PublicPlatformStats>('/api/public/stats'),

  getTheme: () => request<{ winterTheme: WinterThemeSettings }>('/api/theme'),

  getTelegramConfig: () =>
    request<{
      botConfigured: boolean;
      botUsername: string | null;
      mode: 'disabled' | 'webhook' | 'polling';
      webAppUrlValid: boolean;
      adminTelegramUsername?: string | null;
    }>('/api/telegram/config'),

  getVoiceConfig: () => request<VoiceClientConfig>('/api/voice/config'),

  register: (payload: {
    displayName: string;
    username: string;
    password: string;
    email?: string;
    avatarId: AvatarId;
    referralCode?: string;
  }) =>
    request<{ user: UserProfile; token: string }>('/api/auth/register', {
      method: 'POST',
      body: JSON.stringify(payload),
    }),

  login: (payload: { username: string; password: string }) =>
    request<{ user: UserProfile; token: string }>('/api/auth/login', {
      method: 'POST',
      body: JSON.stringify(payload),
    }),

  requestPasswordReset: (identifier: string) =>
    request<{ ok: boolean; deliveryMethod: 'email' | 'unconfigured'; message: string }>(
      '/api/auth/password-reset/request',
      {
        method: 'POST',
        body: JSON.stringify({ identifier }),
      }
    ),

  confirmPasswordReset: (payload: { username: string; code: string; newPassword: string }) =>
    request<{ ok: boolean }>('/api/auth/password-reset/confirm', {
      method: 'POST',
      body: JSON.stringify(payload),
    }),

  loginTelegram: (initData: string, startParam?: string | null, referralCode?: string | null) =>
    request<{
      user: UserProfile;
      token: string;
      wsToken?: string;
      isNewAccount?: boolean;
      activeRoomId?: string | null;
      activeBattleId?: string | null;
      battleEnabled?: boolean;
    }>('/api/auth/telegram', {
      method: 'POST',
      body: JSON.stringify({
        initData,
        startParam: startParam || undefined,
        referralCode: referralCode || undefined,
      }),
    }),

  linkTelegram: (initData: string) =>
    request<{ user: UserProfile }>('/api/auth/telegram/link', {
      method: 'POST',
      body: JSON.stringify({ initData }),
    }),

  logout: () => request<{ ok: boolean }>('/api/auth/logout', { method: 'POST' }),

  revokeAllSessions: () =>
    request<{ ok: boolean }>('/api/auth/sessions/revoke-all', { method: 'POST' }),

  me: () =>
    request<{
      authenticated: boolean;
      user: UserProfile | null;
      wsToken?: string;
      activeRoomId: string | null;
      activeBattleId?: string | null;
      battleEnabled?: boolean;
    }>('/api/auth/me'),

  getProfile: () =>
    request<{
      user: UserProfile;
      transactions: HeartTransaction[];
      matches: MatchHistoryItem[];
    }>('/api/profile'),

  updateProfile: (payload: { username?: string; displayName?: string; email?: string | null }) =>
    request<{ user: UserProfile }>('/api/profile', {
      method: 'PATCH',
      body: JSON.stringify(payload),
    }),

  updateAvatar: (avatarId: AvatarId) =>
    request<{ user: UserProfile }>('/api/profile/avatar', {
      method: 'PATCH',
      body: JSON.stringify({ avatarId }),
    }),

  uploadAvatar: (dataUrl: string) =>
    request<{ user: UserProfile }>('/api/profile/avatar-upload', {
      method: 'POST',
      body: JSON.stringify({ dataUrl }),
    }),

  changePassword: (payload: { currentPassword: string; newPassword: string }) =>
    request<{ ok: boolean }>('/api/profile/password', {
      method: 'POST',
      body: JSON.stringify(payload),
    }),

  getNotifications: () => request<{ notifications: AppNotification[] }>('/api/notifications'),

  markNotificationRead: (id: string) =>
    request<{ ok: boolean }>(`/api/notifications/${id}/read`, { method: 'POST' }),

  markAllNotificationsRead: () =>
    request<{ ok: boolean }>('/api/notifications/read-all', { method: 'POST' }),

  // --- SHOP & INVENTORY ---
  getShopProducts: () => request<{ products: ShopProduct[] }>('/api/shop/products'),

  getShopInventory: () => request<{ inventory: UserInventoryItem[] }>('/api/shop/inventory'),

  getShopPurchases: () => request<{ purchases: ShopPurchaseItem[] }>('/api/shop/purchases'),

  purchaseShopProduct: (payload: {
    productId: string;
    quantity?: number;
    idempotencyKey: string;
  }) =>
    request<{
      duplicate: boolean;
      purchase: ShopPurchaseItem;
      user: UserProfile;
      inventory: UserInventoryItem[];
    }>('/api/shop/purchase', {
      method: 'POST',
      body: JSON.stringify(payload),
    }),

  getHeartPackages: () =>
    request<{ packages: HeartPackage[]; adminTelegramUsername?: string | null }>(
      '/api/shop/heart-packages'
    ),

  getHeartOrders: () => request<{ orders: HeartTopupOrder[] }>('/api/shop/heart-orders'),

  createManualHeartOrder: (payload: { packageId: string; note?: string }) =>
    request<{ order: HeartTopupOrder; pkg: HeartPackage }>('/api/shop/hearts/order', {
      method: 'POST',
      body: JSON.stringify(payload),
    }),

  createStarsHeartInvoice: (packageId: string) =>
    request<{ order: HeartTopupOrder; invoiceUrl: string }>('/api/shop/hearts/stars-invoice', {
      method: 'POST',
      body: JSON.stringify({ packageId }),
    }),

  getPlayerDossier: (
    userId: string,
    fallback?: { displayName?: string; username?: string; avatarId?: AvatarId }
  ) => {
    const qs = new URLSearchParams();
    if (fallback?.displayName) qs.set('displayName', fallback.displayName);
    if (fallback?.username) qs.set('username', fallback.username);
    if (fallback?.avatarId) qs.set('avatarId', fallback.avatarId);
    const suffix = qs.toString() ? `?${qs.toString()}` : '';
    return request<{ dossier: PlayerDossier }>(`/api/players/${encodeURIComponent(userId)}/dossier${suffix}`);
  },

  // --- FRIENDSHIP SYSTEM ---
  getFriends: () =>
    request<{
      friends: FriendListItem[];
      incomingRequests: FriendRequestItem[];
      outgoingRequests: FriendRequestItem[];
    }>('/api/friends'),

  sendFriendRequest: (targetUserId: string) =>
    request<{ ok: true; friendshipStatus: FriendshipStatus; requestId: string }>(
      '/api/friends/request',
      {
        method: 'POST',
        body: JSON.stringify({ targetUserId }),
      }
    ),

  respondFriendRequest: (requestId: string, action: 'accept' | 'reject') =>
    request<{ ok: true; action: 'accept' | 'reject'; friendshipStatus: FriendshipStatus }>(
      `/api/friends/requests/${encodeURIComponent(requestId)}/respond`,
      {
        method: 'POST',
        body: JSON.stringify({ action }),
      }
    ),

  // --- TABLE THEMES (STOL FONLARI) ---
  getTableThemes: () => request<TableThemesResponse>('/api/table-themes'),

  purchaseTableTheme: (themeId: TableThemeId, equipNow = true) =>
    request<{
      ok: true;
      duplicate: boolean;
      user: UserProfile;
      ownedThemeIds: TableThemeId[];
      equippedThemeId: TableThemeId;
    }>('/api/table-themes/purchase', {
      method: 'POST',
      body: JSON.stringify({ themeId, equipNow }),
    }),

  equipTableTheme: (themeId: TableThemeId) =>
    request<{
      ok: true;
      user: UserProfile;
      equippedThemeId: TableThemeId;
    }>('/api/table-themes/equip', {
      method: 'POST',
      body: JSON.stringify({ themeId }),
    }),

  // --- WALL OF FAME (FAXR DEVORI) ---
  getLeaderboard: (period: LeaderboardPeriod, faction: LeaderboardFaction) =>
    request<LeaderboardResponse>(
      `/api/leaderboard?period=${encodeURIComponent(period)}&faction=${encodeURIComponent(faction)}`
    ),

  // --- REFERRALS ---
  getMyReferrals: () => request<{ referral: ReferralSummary }>('/api/referrals/me'),

  submitReport: (payload: {
    targetUserId: string;
    roomId?: string | null;
    reason: string;
    details: string;
  }) =>
    request<{ report: PlayerReport }>('/api/reports', {
      method: 'POST',
      body: JSON.stringify(payload),
    }),

  listRooms: () => request<{ rooms: RoomSummary[] }>('/api/rooms'),

  quickJoin: () =>
    request<{ room: RoomStateSnapshot }>('/api/rooms/quick-join', { method: 'POST' }),

  joinByCode: (code: string) =>
    request<{ room: RoomStateSnapshot }>('/api/rooms/join-code', {
      method: 'POST',
      body: JSON.stringify({ code }),
    }),

  joinByInviteToken: (token: string) =>
    request<{ room: RoomStateSnapshot; joinedAs: 'player' | 'spectator' }>(
      '/api/rooms/join-invite',
      {
        method: 'POST',
        body: JSON.stringify({ token }),
      }
    ),

  createRoom: (payload: { name: string; maxPlayers: number; isPrivate?: boolean }) =>
    request<{ room: RoomStateSnapshot }>('/api/rooms', {
      method: 'POST',
      body: JSON.stringify(payload),
    }),

  getRoom: (roomId: string) => request<{ room: RoomStateSnapshot }>(`/api/rooms/${roomId}`),

  joinRoom: (roomId: string) =>
    request<{ room: RoomStateSnapshot }>(`/api/rooms/${roomId}/join`, { method: 'POST' }),

  spectateRoom: (roomId: string) =>
    request<{ room: RoomStateSnapshot }>(`/api/rooms/${roomId}/spectate`, { method: 'POST' }),

  leaveRoom: (roomId: string, forfeit = false) =>
    request<{ ok: boolean }>(`/api/rooms/${roomId}/leave`, {
      method: 'POST',
      body: JSON.stringify({ forfeit }),
    }),

  toggleReady: (roomId: string) =>
    request<{ room: RoomStateSnapshot }>(`/api/rooms/${roomId}/ready`, { method: 'POST' }),

  toggleStartVote: (roomId: string) =>
    request<{ room: RoomStateSnapshot }>(`/api/rooms/${roomId}/start-vote`, { method: 'POST' }),

  fillBots: (roomId: string, targetCount = 6) =>
    request<{ room: RoomStateSnapshot }>(`/api/rooms/${roomId}/fill-bots`, {
      method: 'POST',
      body: JSON.stringify({ targetCount }),
    }),

  resetLobby: (roomId: string) =>
    request<{ room: RoomStateSnapshot }>(`/api/rooms/${roomId}/reset-lobby`, { method: 'POST' }),

  submitNightAction: (roomId: string, targetId: string, secondaryTargetId?: string | null) =>
    request<{ room: RoomStateSnapshot }>(`/api/rooms/${roomId}/night-action`, {
      method: 'POST',
      body: JSON.stringify(
        secondaryTargetId ? { targetId, secondaryTargetId } : { targetId }
      ),
    }),

  toggleDiscussionReady: (roomId: string) =>
    request<{ room: RoomStateSnapshot }>(`/api/rooms/${roomId}/discussion-ready`, {
      method: 'POST',
    }),

  submitDayVote: (roomId: string, targetId: string) =>
    request<{ room: RoomStateSnapshot }>(`/api/rooms/${roomId}/day-vote`, {
      method: 'POST',
      body: JSON.stringify({ targetId }),
    }),

  submitConfirmVote: (roomId: string, choice: 'yes' | 'no') =>
    request<{ room: RoomStateSnapshot }>(`/api/rooms/${roomId}/confirm-vote`, {
      method: 'POST',
      body: JSON.stringify({ choice }),
    }),

  submitLastWords: (roomId: string, text: string) =>
    request<{ room: RoomStateSnapshot }>(`/api/rooms/${roomId}/last-words`, {
      method: 'POST',
      body: JSON.stringify({ text }),
    }),

  sendChat: (roomId: string, text: string) =>
    request<{ message: unknown }>(`/api/rooms/${roomId}/chat`, {
      method: 'POST',
      body: JSON.stringify({ text }),
    }),

  activateProtection: (roomId: string) =>
    request<{ room: RoomStateSnapshot; remaining: number }>(`/api/rooms/${roomId}/protection`, {
      method: 'POST',
    }),

  getRoomInvite: (roomId: string) =>
    request<{ invite: RoomInviteInfo }>(`/api/rooms/${roomId}/invite`),

  regenerateRoomInvite: (roomId: string) =>
    request<{ invite: RoomInviteInfo }>(`/api/rooms/${roomId}/invite/regenerate`, {
      method: 'POST',
    }),

  revokeRoomInvite: (roomId: string) =>
    request<{ ok: boolean }>(`/api/rooms/${roomId}/invite/revoke`, {
      method: 'POST',
    }),

  updateRoomInviteSettings: (roomId: string, allowSpectators: boolean) =>
    request<{ invite: RoomInviteInfo }>(`/api/rooms/${roomId}/invite/settings`, {
      method: 'PATCH',
      body: JSON.stringify({ allowSpectators }),
    }),

  getAdminDashboard: () => request<AdminDashboardData>('/api/admin/dashboard'),

  getAdminUsers: (params: {
    search?: string;
    status?: 'all' | 'active' | 'banned' | 'muted' | 'admin';
    page?: number;
    limit?: number;
  }) => {
    const qs = new URLSearchParams();
    if (params.search) qs.set('search', params.search);
    if (params.status) qs.set('status', params.status);
    if (params.page) qs.set('page', String(params.page));
    if (params.limit) qs.set('limit', String(params.limit));
    return request<{
      items: AdminUserItem[];
      total: number;
      page: number;
      limit: number;
      totalPages: number;
      canViewTelegramPii?: boolean;
    }>(`/api/admin/users?${qs.toString()}`);
  },

  getAdminGames: () => request<{ games: AdminGameItem[] }>('/api/admin/games'),

  getAdminRooms: () => request<{ rooms: RoomSummary[] }>('/api/admin/rooms'),

  getAdminTransactions: (params: {
    search?: string;
    type?: 'all' | 'in' | 'out';
    page?: number;
    limit?: number;
  }) => {
    const qs = new URLSearchParams();
    if (params.search) qs.set('search', params.search);
    if (params.type) qs.set('type', params.type);
    if (params.page) qs.set('page', String(params.page));
    if (params.limit) qs.set('limit', String(params.limit));
    return request<{
      items: AdminTransactionItem[];
      total: number;
      page: number;
      limit: number;
      totalPages: number;
    }>(`/api/admin/transactions?${qs.toString()}`);
  },

  getAdminReports: () => request<{ reports: PlayerReport[] }>('/api/admin/reports'),

  getAdminModeration: () =>
    request<{ banned: AdminUserItem[]; muted: AdminUserItem[] }>('/api/admin/moderation'),

  getAdminLogs: (page = 1, limit = 25) =>
    request<{
      matches: {
        items: Array<{
          id: string;
          roomName: string;
          winnerTeam: WinnerTeam;
          playerCount: number;
          startedAt: string;
          endedAt: string;
        }>;
        total: number;
        page: number;
        limit: number;
        totalPages: number;
      };
      auditLogs: AdminAuditLog[];
    }>(`/api/admin/logs?page=${page}&limit=${limit}`),

  getAdminSettings: () => request<{ settings: AdminSettings }>('/api/admin/settings'),

  updateAdminSettings: (payload: {
    entryFeeHearts?: number;
    nightDurationSec?: number;
    adminTelegramUsername?: string | null;
    winterTheme?: Partial<WinterThemeSettings>;
  }) =>
    request<{ settings: AdminSettings }>('/api/admin/settings', {
      method: 'PATCH',
      body: JSON.stringify(payload),
    }),

  updateAdminTheme: (payload: Partial<WinterThemeSettings>) =>
    request<{ winterTheme: WinterThemeSettings }>('/api/admin/theme', {
      method: 'PATCH',
      body: JSON.stringify(payload),
    }),

  getAdminOverview: () => request<AdminOverview>('/api/admin/overview'),

  adminAdjustHearts: (userId: string, amount: number, reason: string) =>
    request<{ user: UserProfile }>(`/api/admin/users/${userId}/hearts`, {
      method: 'POST',
      body: JSON.stringify({ amount, reason }),
    }),

  adminSetBan: (
    userId: string,
    payload: { isBanned: boolean; reason?: string; durationMinutes?: number | null }
  ) =>
    request<{ ok: boolean; user?: AdminUserItem }>(`/api/admin/users/${userId}/ban`, {
      method: 'POST',
      body: JSON.stringify(payload),
    }),

  adminMuteUser: (userId: string, minutes: number, reason?: string) =>
    request<{ user: UserProfile }>(`/api/admin/users/${userId}/mute`, {
      method: 'POST',
      body: JSON.stringify({ minutes, reason }),
    }),

  adminIssueResetCode: (userId: string) =>
    request<{ code: string; username: string; expiresMinutes: number }>(
      `/api/admin/users/${userId}/reset-token`,
      { method: 'POST' }
    ),

  adminResolveReport: (reportId: string, status: 'resolved' | 'dismissed', adminNote: string) =>
    request<{ ok: boolean }>(`/api/admin/reports/${reportId}`, {
      method: 'POST',
      body: JSON.stringify({ status, adminNote }),
    }),

  adminDeleteReport: (reportId: string) =>
    request<{ ok: boolean }>(`/api/admin/reports/${reportId}`, { method: 'DELETE' }),

  adminDeleteMatchLog: (matchId: string) =>
    request<{ ok: boolean }>(`/api/admin/matches/${matchId}`, { method: 'DELETE' }),

  adminCreateUser: (payload: {
    telegramId: string;
    displayName?: string;
    username?: string;
    role?: 'user' | 'admin';
    hearts?: number;
    freeGamesLeft?: number;
    rating?: number;
  }) =>
    request<{ user: AdminUserItem; created: boolean }>('/api/admin/users', {
      method: 'POST',
      body: JSON.stringify(payload),
    }),

  adminUpdateUser: (
    userId: string,
    payload: {
      displayName?: string;
      username?: string;
      role?: 'user' | 'admin';
      hearts?: number;
      freeGamesLeft?: number;
      rating?: number;
      telegramId?: string | null;
    }
  ) =>
    request<{ user: AdminUserItem }>(`/api/admin/users/${userId}`, {
      method: 'PATCH',
      body: JSON.stringify(payload),
    }),

  adminDeleteUser: (userId: string) =>
    request<{ ok: boolean }>(`/api/admin/users/${userId}`, { method: 'DELETE' }),

  adminCreateRoom: (payload: {
    name: string;
    maxPlayers?: number;
    roomType?: 'random' | 'private';
    isPermanent?: boolean;
  }) =>
    request<{ room: RoomSummary }>('/api/admin/rooms', {
      method: 'POST',
      body: JSON.stringify(payload),
    }),

  adminUpdateRoom: (
    roomId: string,
    payload: { name?: string; maxPlayers?: number; isPrivate?: boolean }
  ) =>
    request<{ room: RoomSummary }>(`/api/admin/rooms/${roomId}`, {
      method: 'PATCH',
      body: JSON.stringify(payload),
    }),

  adminCloseRoom: (roomId: string) =>
    request<{ ok: boolean }>(`/api/admin/rooms/${roomId}/close`, { method: 'POST' }),

  getAdminShop: () => request<AdminShopOverview>('/api/admin/shop'),

  adminCreateShopProduct: (payload: {
    slug: string;
    name: string;
    description: string;
    itemType: ShopItemType;
    priceHearts: number;
    isActive?: boolean;
  }) =>
    request<{ product: ShopProduct }>('/api/admin/shop/products', {
      method: 'POST',
      body: JSON.stringify(payload),
    }),

  adminUpdateShopProduct: (
    productId: string,
    payload: {
      name?: string;
      description?: string;
      priceHearts?: number;
      isActive?: boolean;
    }
  ) =>
    request<{ product: ShopProduct }>(`/api/admin/shop/products/${productId}`, {
      method: 'PATCH',
      body: JSON.stringify(payload),
    }),

  adminDeleteShopProduct: (productId: string) =>
    request<{ ok: boolean }>(`/api/admin/shop/products/${productId}`, { method: 'DELETE' }),

  adminCreateHeartPackage: (payload: {
    slug?: string;
    title: string;
    heartsAmount: number;
    bonusLabel?: string | null;
    starsPrice: number;
    uzsPrice: number;
    sortOrder?: number;
    isActive?: boolean;
  }) =>
    request<{ package: HeartPackage }>('/api/admin/shop/heart-packages', {
      method: 'POST',
      body: JSON.stringify(payload),
    }),

  adminUpdateHeartPackage: (
    packageId: string,
    payload: {
      title?: string;
      heartsAmount?: number;
      bonusLabel?: string | null;
      starsPrice?: number;
      uzsPrice?: number;
      sortOrder?: number;
      isActive?: boolean;
    }
  ) =>
    request<{ package: HeartPackage }>(`/api/admin/shop/heart-packages/${packageId}`, {
      method: 'PATCH',
      body: JSON.stringify(payload),
    }),

  adminDeleteHeartPackage: (packageId: string) =>
    request<{ ok: boolean }>(`/api/admin/shop/heart-packages/${packageId}`, {
      method: 'DELETE',
    }),

  adminUpdateTableTheme: (
    themeId: string,
    payload: { name?: string; description?: string; priceHearts?: number }
  ) =>
    request<{ theme: TableThemeDefinition }>(`/api/admin/shop/table-themes/${themeId}`, {
      method: 'PATCH',
      body: JSON.stringify(payload),
    }),

  adminReviewHeartOrder: (
    orderId: string,
    payload: { action: 'approve' | 'reject'; adminNote?: string }
  ) =>
    request<{ order: HeartTopupOrder; user: UserProfile | null }>(
      `/api/admin/shop/heart-orders/${orderId}/review`,
      {
        method: 'POST',
        body: JSON.stringify(payload),
      }
    ),

  getAdminReferrals: () => request<AdminReferralOverview>('/api/admin/referrals'),

  adminUpdateReferralReward: (rewardHeartsPerInvite: number) =>
    request<{ rewardHeartsPerInvite: number }>('/api/admin/referrals/settings', {
      method: 'PATCH',
      body: JSON.stringify({ rewardHeartsPerInvite }),
    }),

  getAdminBotConfig: () => request<{ config: BotConfigSettings }>('/api/admin/bot-config'),

  updateAdminBotConfig: (payload: {
    adminTelegramIds?: string[];
    adminTelegramUsername?: string | null;
    newsChannelUrl?: string | null;
    newsChannelLabel?: string;
    botWelcomeText?: string;
    botRulesText?: string;
  }) =>
    request<{ config: BotConfigSettings }>('/api/admin/bot-config', {
      method: 'PATCH',
      body: JSON.stringify(payload),
    }),

  getAdminNews: () =>
    request<{ items: NewsItem[]; newsChannelUrl: string | null; newsChannelLabel: string }>(
      '/api/admin/news'
    ),

  adminCreateNews: (payload: {
    title: string;
    body: string;
    channelUrl?: string | null;
    isPublished?: boolean;
  }) =>
    request<{ item: NewsItem }>('/api/admin/news', {
      method: 'POST',
      body: JSON.stringify(payload),
    }),

  adminUpdateNews: (
    newsId: string,
    payload: {
      title?: string;
      body?: string;
      channelUrl?: string | null;
      isPublished?: boolean;
    }
  ) =>
    request<{ item: NewsItem }>(`/api/admin/news/${newsId}`, {
      method: 'PATCH',
      body: JSON.stringify(payload),
    }),

  adminDeleteNews: (newsId: string) =>
    request<{ ok: boolean }>(`/api/admin/news/${newsId}`, { method: 'DELETE' }),

  adminBroadcastBot: (payload: {
    title?: string;
    body: string;
    includeNewsChannel?: boolean;
  }) =>
    request<{ sent: number; failed: number; total: number }>('/api/admin/bot/broadcast', {
      method: 'POST',
      body: JSON.stringify(payload),
    }),

  getPublicNews: () =>
    request<{ newsChannelUrl: string | null; newsChannelLabel: string; items: NewsItem[] }>(
      '/api/news'
    ),

  // --- ADMIN SCHEDULED BONUSES ---
  getAdminBonuses: () => request<AdminBonusesOverview>('/api/admin/bonuses'),

  getAdminBonusRunDetails: (runId: string) =>
    request<{ run: BonusRunHistoryItem; deliveries: BonusDeliveryItem[] }>(
      `/api/admin/bonuses/runs/${encodeURIComponent(runId)}`
    ),

  adminCreateBonus: (payload: {
    title: string;
    amount: number;
    targetType: BonusTargetType;
    targetUserIds?: string[];
    recurrenceType: BonusRecurrenceType;
    scheduledDate: string;
    scheduledTime: string;
    recurrenceWeekday?: number | null;
    recurrenceMonthDay?: number | null;
    message?: string | null;
    isEnabled?: boolean;
  }) =>
    request<{ bonus: ScheduledBonusItem }>('/api/admin/bonuses', {
      method: 'POST',
      body: JSON.stringify(payload),
    }),

  adminUpdateBonus: (
    bonusId: string,
    payload: {
      title?: string;
      amount?: number;
      targetType?: BonusTargetType;
      targetUserIds?: string[];
      recurrenceType?: BonusRecurrenceType;
      scheduledDate?: string;
      scheduledTime?: string;
      recurrenceWeekday?: number | null;
      recurrenceMonthDay?: number | null;
      message?: string | null;
      isEnabled?: boolean;
    }
  ) =>
    request<{ bonus: ScheduledBonusItem }>(`/api/admin/bonuses/${encodeURIComponent(bonusId)}`, {
      method: 'PATCH',
      body: JSON.stringify(payload),
    }),

  adminToggleBonus: (bonusId: string, isEnabled?: boolean) =>
    request<{ bonus: ScheduledBonusItem }>(
      `/api/admin/bonuses/${encodeURIComponent(bonusId)}/toggle`,
      {
        method: 'POST',
        body: JSON.stringify(isEnabled !== undefined ? { isEnabled } : {}),
      }
    ),

  adminCancelBonus: (bonusId: string) =>
    request<{ bonus: ScheduledBonusItem }>(
      `/api/admin/bonuses/${encodeURIComponent(bonusId)}/cancel`,
      { method: 'POST' }
    ),

  adminRunBonusNow: (bonusId: string) =>
    request<{ executed: boolean; run: BonusRunHistoryItem; successCount: number; failedCount: number }>(
      `/api/admin/bonuses/${encodeURIComponent(bonusId)}/run-now`,
      { method: 'POST' }
    ),

  adminDeleteBonus: (bonusId: string) =>
    request<{ ok: boolean }>(`/api/admin/bonuses/${encodeURIComponent(bonusId)}`, {
      method: 'DELETE',
    }),

  // --- LIVE BATTLE ---
  getBattleConfig: () =>
    request<{ settings: BattleSettings; gifts: GiftCatalogItem[] }>('/api/battle/config'),

  getBattleLobby: () =>
    request<{
      live: BattleSummary[];
      myPendingInvites: BattleSummary[];
      recentFinished: BattleSummary[];
      queueCount: number;
      inQueue: boolean;
      activeBattle: BattleSummary | null;
      settings: BattleSettings;
    }>('/api/battle/lobby'),

  getBattleCandidates: (search = '') =>
    request<{ candidates: BattleCandidateUser[] }>(
      `/api/battle/candidates?search=${encodeURIComponent(search)}`
    ),

  getBattleLeaderboard: (period: BattleLeaderboardPeriod = 'weekly') =>
    request<BattleLeaderboardResponse>(`/api/battle/leaderboard?period=${period}`),

  getMyBattleStats: () => request<BattleUserStats>('/api/battle/my-stats'),

  getBattleByInviteToken: (token: string) =>
    request<{ battle: BattleSummary }>(`/api/battle/invite-token/${encodeURIComponent(token)}`),

  joinBattleQueue: () =>
    request<{ matched: boolean; queueCount?: number; battle?: BattleSummary }>(
      '/api/battle/queue/join',
      { method: 'POST' }
    ),

  leaveBattleQueue: () => request<{ ok: boolean }>('/api/battle/queue/leave', { method: 'POST' }),

  createBattleInvite: (payload: { targetUserId?: string | null; durationSec?: number }) =>
    request<{ battle: BattleSummary; inviteLink: string }>('/api/battle/create', {
      method: 'POST',
      body: JSON.stringify(payload),
    }),

  acceptBattleInvite: (battleIdOrToken: string) =>
    request<{ battle: BattleSnapshot }>(`/api/battle/${encodeURIComponent(battleIdOrToken)}/accept`, {
      method: 'POST',
    }),

  rejectBattleInvite: (battleIdOrToken: string) =>
    request<{ ok: boolean }>(`/api/battle/${encodeURIComponent(battleIdOrToken)}/reject`, {
      method: 'POST',
    }),

  confirmBattleReady: (battleId: string) =>
    request<{ battle: BattleSnapshot }>(`/api/battle/${encodeURIComponent(battleId)}/confirm`, {
      method: 'POST',
    }),

  cancelBattle: (battleId: string) =>
    request<{ ok: boolean }>(`/api/battle/${encodeURIComponent(battleId)}/cancel`, {
      method: 'POST',
    }),

  getBattleSnapshot: (battleId: string) =>
    request<{ battle: BattleSnapshot }>(`/api/battle/${encodeURIComponent(battleId)}`),

  joinBattleAsViewer: (battleId: string) =>
    request<{ battle: BattleSnapshot }>(`/api/battle/${encodeURIComponent(battleId)}/view/join`, {
      method: 'POST',
    }),

  leaveBattleViewer: (battleId: string) =>
    request<{ ok: boolean }>(`/api/battle/${encodeURIComponent(battleId)}/view/leave`, {
      method: 'POST',
    }),

  sendBattleGift: (
    battleId: string,
    payload: { receiverId: string; giftId: string; idempotencyKey: string }
  ) =>
    request<{
      duplicate: boolean;
      giftEvent: BattleGiftEvent;
      newBalance: number;
      battle: BattleSnapshot;
    }>(`/api/battle/${encodeURIComponent(battleId)}/gift`, {
      method: 'POST',
      body: JSON.stringify(payload),
    }),

  // --- ADMIN LIVE BATTLE ---
  getAdminBattleOverview: () => request<BattleAdminOverview>('/api/admin/battle/overview'),

  updateAdminBattleSettings: (payload: Partial<BattleSettings>) =>
    request<{ settings: BattleSettings }>('/api/admin/battle/settings', {
      method: 'PATCH',
      body: JSON.stringify(payload),
    }),

  uploadAdminBattleAsset: (dataUrl: string, kind: 'image' | 'animation') =>
    request<{ url: string }>('/api/admin/battle/assets/upload', {
      method: 'POST',
      body: JSON.stringify({ dataUrl, kind }),
    }),

  createAdminBattleGift: (payload: {
    slug: string;
    name: string;
    description?: string;
    icon?: string;
    category?: 'oddiy' | 'premium';
    image?: string;
    animation?: string;
    heartPrice: number;
    basePoints?: number;
    effectType?:
      | 'points'
      | 'double_points_30s'
      | 'shield_block'
      | 'freeze_half_10s'
      | 'bomb_minus_5pct'
      | 'mystery_box';
    effectDurationSec?: number;
    tier: BattleGiftTier;
    sortOrder?: number;
    isActive?: boolean;
  }) =>
    request<{ gift: GiftCatalogItem }>('/api/admin/battle/gifts', {
      method: 'POST',
      body: JSON.stringify(payload),
    }),

  updateAdminBattleGift: (
    giftId: string,
    payload: {
      name?: string;
      description?: string;
      icon?: string;
      category?: 'oddiy' | 'premium';
      image?: string;
      animation?: string;
      heartPrice?: number;
      basePoints?: number;
      effectType?:
        | 'points'
        | 'double_points_30s'
        | 'shield_block'
        | 'freeze_half_10s'
        | 'bomb_minus_5pct'
        | 'mystery_box';
      effectDurationSec?: number;
      tier?: BattleGiftTier;
      sortOrder?: number;
      isActive?: boolean;
    }
  ) =>
    request<{ gift: GiftCatalogItem }>(`/api/admin/battle/gifts/${encodeURIComponent(giftId)}`, {
      method: 'PATCH',
      body: JSON.stringify(payload),
    }),

  deleteAdminBattleGift: (giftId: string) =>
    request<{ ok: boolean }>(`/api/admin/battle/gifts/${encodeURIComponent(giftId)}`, {
      method: 'DELETE',
    }),

  createAdminBattlePromo: (payload: {
    title: string;
    description?: string;
    promoType: 'multiplier' | 'winner_bonus' | 'spectator_cashback';
    multiplier?: number;
    bonusHearts?: number;
    minGiftHearts?: number;
    maxUsesTotal?: number | null;
    maxUsesPerUser?: number;
    isActive?: boolean;
  }) =>
    request<{ promo: BattlePromoItem }>('/api/admin/battle/promos', {
      method: 'POST',
      body: JSON.stringify(payload),
    }),

  toggleAdminBattlePromo: (promoId: string, isActive?: boolean) =>
    request<{ promo: BattlePromoItem }>(
      `/api/admin/battle/promos/${encodeURIComponent(promoId)}/toggle`,
      {
        method: 'POST',
        body: JSON.stringify(isActive !== undefined ? { isActive } : {}),
      }
    ),

  deleteAdminBattlePromo: (promoId: string) =>
    request<{ ok: boolean }>(`/api/admin/battle/promos/${encodeURIComponent(promoId)}`, {
      method: 'DELETE',
    }),

  adminCancelBattle: (battleId: string, reason?: string) =>
    request<{ ok: boolean }>(`/api/admin/battle/${encodeURIComponent(battleId)}/cancel`, {
      method: 'POST',
      body: JSON.stringify({ reason }),
    }),

  // --- VIP MEMBERSHIP & PROFILE COSMETICS ---
  getVipPlans: () =>
    request<{ plans: VipPlanItem[]; economy: HeartEconomySettings }>('/api/vip/plans'),

  purchaseVipPlan: (planId: string, idempotencyKey?: string) =>
    request<{ user: UserProfile; subscription: VipSubscriptionRecord }>('/api/vip/purchase', {
      method: 'POST',
      body: JSON.stringify({ planId, idempotencyKey }),
    }),

  sendVipGift: (payload: {
    targetUsername: string;
    cosmeticId: string;
    message?: string;
    idempotencyKey?: string;
  }) =>
    request<{ user: UserProfile }>('/api/vip/gifts/send', {
      method: 'POST',
      body: JSON.stringify(payload),
    }),

  getProfileCosmetics: () => request<UserCosmeticsOverview>('/api/profile/cosmetics'),

  unlockProfileCosmetic: (cosmeticId: string) =>
    request<{ user: UserProfile; cosmetic: ProfileCosmeticItem }>('/api/profile/cosmetics/unlock', {
      method: 'POST',
      body: JSON.stringify({ cosmeticId }),
    }),

  equipProfileCosmetic: (category: CosmeticCategory, cosmeticId: string | null) =>
    request<{ user: UserProfile }>('/api/profile/cosmetics/equip', {
      method: 'POST',
      body: JSON.stringify({ category, cosmeticId }),
    }),

  // --- ADMIN HEART ECONOMY, EXP, VIP, COSMETICS ---
  getAdminEconomy: () => request<AdminEconomyOverview>('/api/admin/economy'),

  updateAdminEconomySettings: (payload: Partial<HeartEconomySettings>) =>
    request<{ settings: HeartEconomySettings }>('/api/admin/economy/settings', {
      method: 'PATCH',
      body: JSON.stringify(payload),
    }),

  getAdminExp: () => request<AdminExpOverview>('/api/admin/exp'),

  upsertAdminLevel: (payload: {
    id?: string;
    level: number;
    minExp: number;
    title: string;
    badgeIcon?: string;
    rewardCosmeticId?: string | null;
  }) =>
    request<{ level: LevelConfigItem }>('/api/admin/exp/levels', {
      method: 'POST',
      body: JSON.stringify(payload),
    }),

  deleteAdminLevel: (id: string) =>
    request<{ ok: boolean }>(`/api/admin/exp/levels/${encodeURIComponent(id)}`, {
      method: 'DELETE',
    }),

  adminAdjustUserExp: (userId: string, delta: number, reason: string) =>
    request<{ user: UserProfile; levelUp: LevelUpPayload | null }>(
      `/api/admin/exp/users/${encodeURIComponent(userId)}/adjust`,
      {
        method: 'POST',
        body: JSON.stringify({ delta, reason }),
      }
    ),

  getAdminVip: () => request<AdminVipOverview>('/api/admin/vip'),

  createAdminVipPlan: (payload: {
    slug?: string;
    name: string;
    description?: string;
    durationDays: number;
    priceHearts: number;
    tier?: VipTierId;
    badgeLabel?: string;
    perks?: string[];
    isActive?: boolean;
    sortOrder?: number;
  }) =>
    request<{ plan: VipPlanItem }>('/api/admin/vip/plans', {
      method: 'POST',
      body: JSON.stringify(payload),
    }),

  updateAdminVipPlan: (
    id: string,
    payload: Partial<{
      name: string;
      description: string;
      durationDays: number;
      priceHearts: number;
      tier: VipTierId;
      badgeLabel: string;
      perks: string[];
      isActive: boolean;
      sortOrder: number;
    }>
  ) =>
    request<{ plan: VipPlanItem }>(`/api/admin/vip/plans/${encodeURIComponent(id)}`, {
      method: 'PATCH',
      body: JSON.stringify(payload),
    }),

  deleteAdminVipPlan: (id: string) =>
    request<{ ok: boolean }>(`/api/admin/vip/plans/${encodeURIComponent(id)}`, {
      method: 'DELETE',
    }),

  updateAdminVipFlags: (payload: Partial<VipFeatureFlags>) =>
    request<{ featureFlags: VipFeatureFlags }>('/api/admin/vip/flags', {
      method: 'PATCH',
      body: JSON.stringify(payload),
    }),

  adminGrantVip: (
    userId: string,
    payload: { planId?: string | null; durationDays: number; tier?: VipTierId }
  ) =>
    request<{ user: UserProfile }>(`/api/admin/vip/users/${encodeURIComponent(userId)}/grant`, {
      method: 'POST',
      body: JSON.stringify(payload),
    }),

  adminRevokeVip: (userId: string) =>
    request<{ user: UserProfile }>(`/api/admin/vip/users/${encodeURIComponent(userId)}/revoke`, {
      method: 'POST',
    }),

  getAdminCosmetics: () => request<AdminCosmeticsOverview>('/api/admin/cosmetics'),

  uploadAdminCosmeticAsset: (dataUrl: string) =>
    request<{ assetUrl: string }>('/api/admin/cosmetics/assets/upload', {
      method: 'POST',
      body: JSON.stringify({ dataUrl }),
    }),

  createAdminCosmetic: (payload: {
    slug?: string;
    name: string;
    description?: string;
    category: CosmeticCategory;
    accessType: CosmeticAccessType;
    requiredLevel?: number;
    priceHearts?: number;
    cssClass?: string;
    previewValue?: string;
    assetUrl?: string | null;
    isAnimated?: boolean;
    isActive?: boolean;
    sortOrder?: number;
  }) =>
    request<{ cosmetic: ProfileCosmeticItem }>('/api/admin/cosmetics', {
      method: 'POST',
      body: JSON.stringify(payload),
    }),

  updateAdminCosmetic: (
    id: string,
    payload: Partial<{
      name: string;
      description: string;
      accessType: CosmeticAccessType;
      requiredLevel: number;
      priceHearts: number;
      cssClass: string;
      previewValue: string;
      assetUrl: string | null;
      isAnimated: boolean;
      isActive: boolean;
      sortOrder: number;
    }>
  ) =>
    request<{ cosmetic: ProfileCosmeticItem }>(`/api/admin/cosmetics/${encodeURIComponent(id)}`, {
      method: 'PATCH',
      body: JSON.stringify(payload),
    }),

  deleteAdminCosmetic: (id: string) =>
    request<{ ok: boolean }>(`/api/admin/cosmetics/${encodeURIComponent(id)}`, {
      method: 'DELETE',
    }),
};

export interface SocketVoiceEvent {
  type:
    | 'rooms:list'
    | 'room:state'
    | 'profile:sync'
    | 'level:up'
    | 'bonus:received'
    | 'battle:snapshot'
    | 'battle:state'
    | 'battle:gifts-batch'
    | 'battle:viewers'
    | 'battle:finished'
    | 'battle:cancelled'
    | 'battle:list-updated'
    | 'theme:winter-updated'
  | 'pong'
  | 'error'
    | 'voice:peers'
    | 'voice:peer-joined'
    | 'voice:peer-left'
    | 'voice:peers-state'
    | 'voice:offer'
    | 'voice:answer'
    | 'voice:ice'
    | 'voice:force-disconnect'
    | 'voice:error';
  rooms?: RoomSummary[];
  room?: RoomStateSnapshot;
  levelUp?: LevelUpPayload;
  bonus?: BonusReceivedPayload;
  battleId?: string;
  seq?: number;
  snapshot?: BattleSnapshot;
  gifts?: BattleGiftEvent[];
  viewerCount?: number;
  live?: BattleSummary[];
  enabled?: boolean;
  winterTheme?: WinterThemeSettings;
  ts?: number;
  serverNow?: number;
  error?: string;
  roomId?: string;
  userId?: string;
  fromUserId?: string;
  peers?: string[] | VoicePeerState[];
  canSpeak?: boolean;
  reason?: string;
  payload?: unknown;
}

export type SocketEventHandler = (event: SocketVoiceEvent) => void;

export class MafiaWebSocket {
  private ws: WebSocket | null = null;
  private closedManually = false;
  private reconnectTimer: number | null = null;
  private heartbeatTimer: number | null = null;
  private pongTimeoutTimer: number | null = null;
  private reconnectAttempt = 0;
  private hasOpenedOnce = false;
  private lastMessageAt = 0;
  private subscribedRoomId: string | null = null;
  private subscribedBattleId: string | null = null;
  private onEvent: SocketEventHandler;
  private onStatusChange?: (connected: boolean) => void;
  private onReconnected?: () => void;
  private listenersAttached = false;

  constructor(
    onEvent: SocketEventHandler,
    onStatusChange?: (connected: boolean) => void,
    onReconnected?: () => void
  ) {
    this.onEvent = onEvent;
    this.onStatusChange = onStatusChange;
    this.onReconnected = onReconnected;
  }

  private handleBrowserOnline = () => {
    if (this.closedManually) return;
    this.reconnectNow(true);
  };

  private handleVisibilityChange = () => {
    if (this.closedManually || typeof document === 'undefined') return;
    if (document.visibilityState === 'visible') {
      const stale = Date.now() - this.lastMessageAt > 25_000;
      if (!this.ws || this.ws.readyState !== WebSocket.OPEN || stale) {
        this.reconnectNow(true);
      } else {
        this.sendPing();
        this.onReconnected?.();
      }
    }
  };

  connect(): void {
    this.closedManually = false;
    this.attachLifecycleListeners();
    this.openSocket();
  }

  private attachLifecycleListeners(): void {
    if (this.listenersAttached || typeof window === 'undefined') return;
    this.listenersAttached = true;
    window.addEventListener('online', this.handleBrowserOnline);
    window.addEventListener('pageshow', this.handleBrowserOnline);
    if (typeof document !== 'undefined') {
      document.addEventListener('visibilitychange', this.handleVisibilityChange);
    }
  }

  private detachLifecycleListeners(): void {
    if (!this.listenersAttached || typeof window === 'undefined') return;
    this.listenersAttached = false;
    window.removeEventListener('online', this.handleBrowserOnline);
    window.removeEventListener('pageshow', this.handleBrowserOnline);
    if (typeof document !== 'undefined') {
      document.removeEventListener('visibilitychange', this.handleVisibilityChange);
    }
  }

  subscribeRoom(roomId: string | null): void {
    this.subscribedRoomId = roomId;
    if (this.ws && this.ws.readyState === WebSocket.OPEN) {
      this.ws.send(JSON.stringify({ type: 'room:subscribe', roomId }));
    }
  }

  subscribeBattle(battleId: string | null): void {
    this.subscribedBattleId = battleId;
    if (this.ws && this.ws.readyState === WebSocket.OPEN) {
      this.ws.send(JSON.stringify({ type: 'battle:subscribe', battleId }));
    }
  }

  sendChat(roomId: string, text: string): boolean {
    if (this.ws && this.ws.readyState === WebSocket.OPEN) {
      this.ws.send(JSON.stringify({ type: 'chat:send', roomId, text }));
      return true;
    }
    return false;
  }

  sendVoiceRaw(message: Record<string, unknown>): boolean {
    if (this.ws && this.ws.readyState === WebSocket.OPEN) {
      this.ws.send(JSON.stringify(message));
      return true;
    }
    return false;
  }

  disconnect(): void {
    this.closedManually = true;
    this.detachLifecycleListeners();
    this.clearTimers();
    this.cleanupActiveSocket();
    this.onStatusChange?.(false);
  }

  private clearTimers(): void {
    if (this.reconnectTimer !== null) {
      window.clearTimeout(this.reconnectTimer);
      this.reconnectTimer = null;
    }
    if (this.heartbeatTimer !== null) {
      window.clearInterval(this.heartbeatTimer);
      this.heartbeatTimer = null;
    }
    if (this.pongTimeoutTimer !== null) {
      window.clearTimeout(this.pongTimeoutTimer);
      this.pongTimeoutTimer = null;
    }
  }

  private cleanupActiveSocket(): void {
    const old = this.ws;
    this.ws = null;
    if (!old) return;
    old.onopen = null;
    old.onmessage = null;
    old.onerror = null;
    old.onclose = null;
    try {
      if (old.readyState === WebSocket.OPEN || old.readyState === WebSocket.CONNECTING) {
        old.close();
      }
    } catch {
      // Ignore close error
    }
  }

  private sendPing(): void {
    if (!this.ws || this.ws.readyState !== WebSocket.OPEN) return;
    try {
      this.ws.send(JSON.stringify({ type: 'ping', ts: Date.now() }));
      if (this.pongTimeoutTimer !== null) {
        window.clearTimeout(this.pongTimeoutTimer);
      }
      this.pongTimeoutTimer = window.setTimeout(() => {
        if (this.ws && !this.closedManually) {
          this.reconnectNow(true);
        }
      }, 9500);
    } catch {
      this.reconnectNow(true);
    }
  }

  private startHeartbeat(): void {
    if (this.heartbeatTimer !== null) {
      window.clearInterval(this.heartbeatTimer);
    }
    this.heartbeatTimer = window.setInterval(() => {
      this.sendPing();
    }, 18_000);
  }

  private reconnectNow(forceReset = false): void {
    if (this.closedManually) return;
    if (forceReset) {
      this.reconnectAttempt = 0;
    }
    if (this.reconnectTimer !== null) {
      window.clearTimeout(this.reconnectTimer);
      this.reconnectTimer = null;
    }
    this.cleanupActiveSocket();
    this.openSocket();
  }

  private scheduleReconnect(delayMs?: number): void {
    if (this.closedManually || this.reconnectTimer !== null) return;
    const wait =
      typeof delayMs === 'number'
        ? delayMs
        : Math.min(8000, 1000 * Math.pow(2, Math.min(3, this.reconnectAttempt)));
    this.reconnectAttempt += 1;
    this.reconnectTimer = window.setTimeout(() => {
      this.reconnectTimer = null;
      this.openSocket();
    }, wait);
  }

  private openSocket(): void {
    if (this.closedManually) return;
    if (
      this.ws &&
      (this.ws.readyState === WebSocket.OPEN || this.ws.readyState === WebSocket.CONNECTING)
    ) {
      return;
    }
    this.cleanupActiveSocket();

    const protocol = window.location.protocol === 'https:' ? 'wss:' : 'ws:';
    const authParam = memoryToken || wsToken;
    const tokenParam = authParam ? `?token=${encodeURIComponent(authParam)}` : '';
    const url = `${protocol}//${window.location.host}/ws${tokenParam}`;
    const socket = new WebSocket(url);
    this.ws = socket;

    socket.onopen = () => {
      if (this.ws !== socket || this.closedManually) {
        socket.close();
        return;
      }
      const isReconnect = this.hasOpenedOnce;
      this.hasOpenedOnce = true;
      this.reconnectAttempt = 0;
      this.lastMessageAt = Date.now();
      this.onStatusChange?.(true);
      this.startHeartbeat();
      if (this.subscribedRoomId) {
        socket.send(JSON.stringify({ type: 'room:subscribe', roomId: this.subscribedRoomId }));
      }
      if (this.subscribedBattleId) {
        socket.send(JSON.stringify({ type: 'battle:subscribe', battleId: this.subscribedBattleId }));
      }
      if (isReconnect) {
        this.onReconnected?.();
      }
    };

    socket.onmessage = (ev) => {
      if (this.ws !== socket) return;
      this.lastMessageAt = Date.now();
      if (this.pongTimeoutTimer !== null) {
        window.clearTimeout(this.pongTimeoutTimer);
        this.pongTimeoutTimer = null;
      }
      try {
        const parsed = JSON.parse(ev.data) as SocketVoiceEvent;
        if (parsed.type === 'pong') return;
        this.onEvent(parsed);
      } catch {
        // Ignore malformed packets
      }
    };

    socket.onerror = () => {
      if (this.ws !== socket) return;
      // Close handler triggers deterministic reconnect
    };

    socket.onclose = (event) => {
      if (this.ws !== socket) return;
      this.ws = null;
      if (this.heartbeatTimer !== null) {
        window.clearInterval(this.heartbeatTimer);
        this.heartbeatTimer = null;
      }
      if (this.pongTimeoutTimer !== null) {
        window.clearTimeout(this.pongTimeoutTimer);
        this.pongTimeoutTimer = null;
      }
      this.onStatusChange?.(false);
      if (this.closedManually) return;

      if (event.code === 4001) {
        void refreshWsTokenFromSession().finally(() => {
          if (!this.closedManually) {
            this.scheduleReconnect(600);
          }
        });
        return;
      }

      this.scheduleReconnect();
    };
  }
}
