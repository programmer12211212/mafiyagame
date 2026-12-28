export type RoleId =
  | 'don'
  | 'mafia'
  | 'komissar'
  | 'doktor'
  | 'tansoqchi'
  | 'jurnalist'
  | 'mer'
  | 'veteran'
  | 'manyak'
  | 'aholi'
  | 'mashuqa'
  | 'kamikadze'
  | 'serjant'
  | 'daydi'
  | 'advokat'
  | 'josus'
  | 'sudya'
  | 'soxtakor'
  | 'shantajchi'
  | 'gipnozchi'
  | 'tozalovchi'
  | 'masxaraboz'
  | 'omon_qoluvchi'
  | 'ot_qoyuvchi'
  | 'jodugar'
  | 'xotirasiz'
  | 'qorovul'
  | 'bloklovchi'
  | 'ogri'
  | 'bomba'
  | 'qoriqchi'
  | 'kuzatuvchi';

export type ExtendedRoleId = RoleId;
export type GameMode = 'classic' | 'extended';

export type TeamId = 'mafia' | 'town' | 'solo';
export type WinnerTeam = 'mafia' | 'town' | 'manyak' | 'draw';

export type GamePhase =
  | 'lobby'
  | 'countdown'
  | 'night'
  | 'morning'
  | 'discussion'
  | 'voting'
  | 'confirm'
  | 'ended';

export type NeutralAvatarId =
  | 'gentleman'
  | 'lady'
  | 'detective'
  | 'elder'
  | 'investigator'
  | 'healer'
  | 'patroness'
  | 'stranger';

// Legacy IDs kept purely for backward-compatible rendering of older DB records
export type AvatarId =
  | NeutralAvatarId
  | 'don'
  | 'komissar'
  | 'doktor'
  | 'mashuqa'
  | 'manyak';

export interface RoleDefinition {
  id: RoleId;
  name: string;
  team: TeamId;
  summary: string;
  nightRule: string;
  isImplemented: boolean;
}

export interface UserProfile {
  id: string;
  displayName: string;
  username: string;
  email: string | null;
  avatarId: AvatarId;
  avatarUrl: string | null;
  role: 'user' | 'admin';
  hearts: number;
  freeGamesLeft: number;
  rating: number;
  gamesPlayed: number;
  wins: number;
  losses: number;
  telegramId: string | null;
  telegramLinked?: boolean;
  firstName?: string | null;
  lastName?: string | null;
  telegramUsername?: string | null;
  telegramPhotoUrl?: string | null;
  languageCode?: string | null;
  mutedUntil: number | null;
  createdAt: string;
  updatedAt?: string | null;
  lastLoginAt?: string | null;
  referralCode?: string;
  protectionCount?: number;
  documentsCount?: number;
  activeRoleCount?: number;
  equippedTableTheme?: TableThemeId;
  exp: number;
  level: number;
  levelTitle: string;
  levelBadgeIcon?: string;
  nextLevel: number | null;
  nextLevelExp: number | null;
  expIntoLevel: number;
  expNeededForNext: number;
  expProgressPercent: number;
  winStreak: number;
  bestWinStreak: number;
  isVip: boolean;
  vipTier: VipTierId | null;
  vipPlanId: string | null;
  vipPlanName: string | null;
  vipExpiresAt: string | null;
  vipFeatureFlags?: VipFeatureFlags;
  equippedFrameId: string | null;
  equippedBgId: string | null;
  equippedNickEffectId: string | null;
  equippedTitleId: string | null;
  equippedAnimId: string | null;
  cosmetics?: PlayerCosmeticSummary;
}

export interface HeartTransaction {
  id: string;
  amount: number;
  reason: string;
  matchId: string | null;
  createdAt: string;
}

export interface MatchHistoryItem {
  matchId: string;
  roomName: string;
  role: RoleId;
  winnerTeam: WinnerTeam;
  isWinner: boolean;
  survived: boolean;
  entryFeePaid: number;
  heartsDelta: number;
  ratingDelta: number;
  endedAt: string;
}

export interface PublicPlayer {
  userId: string;
  displayName: string;
  username: string;
  avatarId: AvatarId;
  avatarUrl: string | null;
  seatIndex: number;
  isHost: boolean;
  isReady: boolean;
  hasVotedStart: boolean;
  isAlive: boolean;
  hasForfeited?: boolean;
  eliminationReason: 'killed' | 'exiled' | 'forfeit' | null;
  isConnected: boolean;
  isBot: boolean;
  isSpeaking?: boolean;
  isMicOn?: boolean;
  voiceLevel?: number;
  revealedRole: RoleId | null;
  verifiedClean?: boolean;
  voteCount: number;
  hasVotedDay: boolean;
  confirmChoice: 'yes' | 'no' | null;
  lastWords: string | null;
  level?: number;
  levelTitle?: string;
  isVip?: boolean;
  vipTier?: VipTierId | null;
  cosmetics?: PlayerCosmeticSummary;
}

export interface VoicePeerState {
  userId: string;
  micOn: boolean;
  speaking: boolean;
  level: number;
}

export interface ChatMessage {
  id: string;
  roomId: string;
  channel: 'lobby' | 'day' | 'dead' | 'system';
  userId: string | null;
  username: string;
  avatarId: AvatarId | null;
  avatarUrl?: string | null;
  text: string;
  timestamp: string;
}

export interface GameEventLogItem {
  id: string;
  round: number;
  phase: GamePhase;
  text: string;
  timestamp: string;
}

export interface RoomSummary {
  id: string;
  code: string | null;
  roomType: 'random' | 'private';
  name: string;
  hostUsername: string;
  playerCount: number;
  maxPlayers: number;
  spectatorCount: number;
  isPrivate: boolean;
  mode: GameMode;
  phase: GamePhase;
  round: number;
  entryFee: number;
  createdAt: string;
}

export interface NightPrivateFeedback {
  inspectionResult?: {
    targetId: string;
    targetUsername: string;
    isMafia: boolean;
  } | null;
  spyResult?: {
    targetId: string;
    targetUsername: string;
    role: RoleId;
  } | null;
  daydiResult?: {
    targetUsername: string;
    visitors: string[];
  } | null;
  journalistResult?: {
    targetAUsername: string;
    targetBUsername: string;
    sameTeam: boolean;
  } | null;
  veteranKills?: string[];
  bodyguardSaved?: boolean;
  bodyguardSacrificed?: boolean;
  serjantPromoted?: boolean;
  wasBlocked?: boolean;
  wasSaved?: boolean;
  protectionSaved?: boolean;
  documentsUsed?: boolean;
}

export interface RoomStateSnapshot {
  id: string;
  code: string | null;
  roomType: 'random' | 'private';
  name: string;
  hostId: string;
  maxPlayers: number;
  minPlayers: number;
  isPrivate: boolean;
  isSpectator: boolean;
  spectatorCount: number;
  mode: GameMode;
  phase: GamePhase;
  round: number;
  phaseEndsAt: number | null;
  countdownEndsAt: number | null;
  nightFastFinishing?: boolean;
  nightDurationSec?: number;
  discussionDurationSec?: number;
  discussionReadyIds?: string[];
  discussionFastFinishing?: boolean;
  votingRevote?: boolean;
  votingCandidates?: string[];
  myVeteranAlertsLeft?: number;
  myLastGuardTarget?: string | null;
  serverNow: number;
  players: PublicPlayer[];
  myRole: RoleId | null;
  myEffectiveRole: RoleId | null;
  myActionTarget: string | null;
  mySecondaryTarget: string | null;
  myLastHealTarget: string | null;
  myLastBlockTarget: string | null;
  myVoteTarget: string | null;
  myConfirmVote: 'yes' | 'no' | null;
  confirmCandidateId: string | null;
  morningReport: {
    round: number;
    deaths: Array<{ userId: string; username: string; role: RoleId }>;
    savedByDoctor: boolean;
    message: string;
  } | null;
  privateFeedback: NightPrivateFeedback | null;
  winnerTeam: WinnerTeam | null;
  matchSummary: Array<{
    userId: string;
    username: string;
    role: RoleId;
    isWinner: boolean;
    survived: boolean;
    forfeited?: boolean;
    heartsDelta: number;
    ratingDelta: number;
    expDelta?: number;
  }> | null;
  myProtectionActive?: boolean;
  myProtectionUsedThisMatch?: boolean;
  myProtectionCount?: number;
  allowSpectators?: boolean;
  hasInviteLink?: boolean;
  messages: ChatMessage[];
  eventLog: GameEventLogItem[];
}

export type ShopItemType = 'protection' | 'documents' | 'active_role' | 'other';

export interface ShopProduct {
  id: string;
  slug: string;
  name: string;
  description: string;
  itemType: ShopItemType;
  priceHearts: number;
  isActive: boolean;
  createdAt: string;
  updatedAt: string;
}

export interface UserInventoryItem {
  productId: string;
  slug: string;
  name: string;
  itemType: ShopItemType;
  quantity: number;
}

export interface HeartPackage {
  id: string;
  slug: string;
  title: string;
  heartsAmount: number;
  bonusLabel: string | null;
  starsPrice: number;
  uzsPrice: number;
  isActive: boolean;
}

export interface HeartTopupOrder {
  id: string;
  userId: string;
  username?: string;
  displayName?: string;
  packageId: string;
  packageTitle: string;
  heartsAmount: number;
  paymentMethod: 'telegram_stars' | 'manual_admin';
  starsPrice: number;
  uzsPrice: number;
  status: 'pending' | 'paid' | 'rejected' | 'cancelled';
  note: string | null;
  adminNote: string | null;
  createdAt: string;
  resolvedAt: string | null;
}

export type FriendshipStatus =
  | 'self'
  | 'none'
  | 'pending_outgoing'
  | 'pending_incoming'
  | 'friends';

export interface FriendListItem {
  userId: string;
  displayName: string;
  username: string;
  avatarId: AvatarId;
  avatarUrl: string | null;
  rating: number;
  isVip: boolean;
  friendsSince: string;
}

export interface FriendRequestItem {
  requestId: string;
  userId: string;
  displayName: string;
  username: string;
  avatarId: AvatarId;
  avatarUrl: string | null;
  rating: number;
  isVip: boolean;
  createdAt: string;
}

export interface PlayerDossier {
  userId: string;
  displayName: string;
  username: string;
  avatarId: AvatarId;
  avatarUrl: string | null;
  isBot: boolean;
  isAdmin: boolean;
  rating: number;
  currentRankTitle: string;
  nextRankTitle: string | null;
  nextThreshold: number;
  pointsRemaining: number;
  progressPercent: number;
  weeklyPoints: number;
  weeklyRank: number;
  gamesPlayed: number;
  wins: number;
  survivedCount: number;
  factionStats: {
    town: { games: number; wins: number };
    mafia: { games: number; wins: number };
    manyak: { games: number; wins: number };
  };
  bestRole: {
    role: RoleId | null;
    games: number;
    wins: number;
  } | null;
  exp?: number;
  level?: number;
  levelTitle?: string;
  nextLevelExp?: number | null;
  expProgressPercent?: number;
  winStreak?: number;
  bestWinStreak?: number;
  isVip?: boolean;
  vipTier?: VipTierId | null;
  vipExpiresAt?: string | null;
  cosmetics?: PlayerCosmeticSummary;
  friendshipStatus?: FriendshipStatus;
  pendingRequestId?: string | null;
}

export interface ShopPurchaseItem {
  id: string;
  productId: string;
  productName: string;
  quantity: number;
  unitPrice: number;
  totalPrice: number;
  createdAt: string;
}

export interface ReferralInvitedItem {
  id: string;
  referredUserId: string;
  username: string;
  displayName: string;
  rewardHearts: number;
  rewardGranted: boolean;
  isSuspicious: boolean;
  createdAt: string;
}

export interface ReferralSummary {
  referralCode: string;
  invitePath: string;
  inviteUrl: string;
  rewardHeartsPerInvite: number;
  invitedCount: number;
  totalHeartsEarned: number;
  invitedUsers: ReferralInvitedItem[];
  rewardHistory: Array<{
    id: string;
    referredUsername: string;
    amount: number;
    granted: boolean;
    isSuspicious: boolean;
    createdAt: string;
  }>;
}

export interface RoomInviteInfo {
  roomId: string;
  roomName: string;
  roomType: 'random' | 'private';
  code: string | null;
  inviteToken: string | null;
  invitePath: string | null;
  inviteUrl: string | null;
  allowSpectators: boolean;
  isActiveGame: boolean;
  canManage: boolean;
}

export interface AdminReferralItem {
  id: string;
  referrerId: string;
  referrerUsername: string;
  referredUserId: string;
  referredUsername: string;
  codeUsed: string;
  rewardHearts: number;
  rewardGranted: boolean;
  isSuspicious: boolean;
  suspiciousReason: string | null;
  createdAt: string;
}

export interface AdminReferralOverview {
  rewardHeartsPerInvite: number;
  stats: {
    totalReferrals: number;
    grantedReferrals: number;
    suspiciousReferrals: number;
    totalRewardsPaid: number;
  };
  items: AdminReferralItem[];
}

export interface AdminShopOverview {
  products: Array<ShopProduct & { totalSold: number; totalRevenueHearts: number }>;
  heartPackages?: HeartPackage[];
  tableThemes?: TableThemeDefinition[];
  recentPurchases: Array<{
    id: string;
    userId: string;
    username: string;
    productName: string;
    quantity: number;
    totalPrice: number;
    createdAt: string;
  }>;
  heartOrders?: HeartTopupOrder[];
}

export interface NewsItem {
  id: string;
  title: string;
  body: string;
  channelUrl: string | null;
  isPublished: boolean;
  createdAt: string;
  updatedAt: string;
}

export interface BotConfigSettings {
  adminTelegramIds: string[];
  envAdminTelegramIds: string[];
  adminTelegramUsername: string | null;
  newsChannelUrl: string | null;
  newsChannelLabel: string;
  botWelcomeText: string;
  botRulesText: string;
  botConfigured: boolean;
  botMode: 'disabled' | 'webhook' | 'polling';
  botUsername: string | null;
  webAppUrlValid: boolean;
}

export interface AppNotification {
  id: string;
  type: 'info' | 'reward' | 'warning' | 'admin' | 'match';
  title: string;
  body: string;
  isRead: boolean;
  createdAt: string;
}

export interface PlayerReport {
  id: string;
  roomId: string | null;
  reporterId: string;
  reporterUsername: string;
  targetUserId: string;
  targetUsername: string;
  reason: string;
  details: string;
  status: 'open' | 'resolved' | 'dismissed';
  adminNote: string | null;
  createdAt: string;
  resolvedAt: string | null;
}

export interface AdminAuditLog {
  id: string;
  adminId: string;
  adminUsername: string;
  action: string;
  targetId: string | null;
  details: string;
  createdAt: string;
}

export type SnowIntensity = 'low' | 'medium' | 'high';

export interface WinterThemeSettings {
  enabled: boolean;
  snowEnabled: boolean;
  snowIntensity: SnowIntensity;
}

export interface PublicPlatformStats {
  totalPlayers: number;
  totalMatches: number;
  activeRooms: number;
  onlinePlayers: number;
  winterTheme?: WinterThemeSettings;
}

export interface AdminUserItem {
  id: string;
  displayName: string;
  username: string;
  email: string | null;
  avatarId: AvatarId;
  avatarUrl: string | null;
  telegramId: string | null;
  telegramUsername: string | null;
  telegramLinked?: boolean;
  role: 'user' | 'admin';
  hearts: number;
  freeGamesLeft: number;
  rating: number;
  gamesPlayed: number;
  wins: number;
  losses: number;
  isBanned: boolean;
  banReason: string | null;
  bannedUntil: number | null;
  mutedUntil: number | null;
  muteReason: string | null;
  createdAt: string;
  lastLoginAt: string | null;
  exp?: number;
  level?: number;
  levelTitle?: string;
  winStreak?: number;
  isVip?: boolean;
  vipTier?: VipTierId | null;
  vipPlanName?: string | null;
  vipExpiresAt?: string | null;
}

export interface AdminGameItem {
  gameId: string;
  roomId: string;
  roomName: string;
  roomType: 'random' | 'private';
  code: string | null;
  playerCount: number;
  maxPlayers: number;
  spectatorCount: number;
  phase: GamePhase;
  round: number;
  startedAt: string | null;
  phaseEndsAt: number | null;
  nightFastFinishing: boolean;
  status: string;
}

export interface AdminTransactionItem {
  id: string;
  userId: string;
  username: string;
  displayName: string;
  matchId: string | null;
  amount: number;
  reason: string;
  createdAt: string;
}

export interface AdminDashboardData {
  stats: {
    totalUsers: number;
    onlineUsers: number;
    activeRooms: number;
    activeGames: number;
    todayMatches: number;
    totalMatches: number;
    totalHeartsVolume: number;
    totalHeartsBalance: number;
    newUsersToday: number;
    openReports: number;
  };
  dailyChart: Array<{ label: string; matches: number; users: number }>;
  weeklyChart: Array<{ label: string; matches: number; users: number }>;
  recentAuditLogs: AdminAuditLog[];
  activeRooms: RoomSummary[];
}

export interface AdminSettings {
  entryFeeHearts: number;
  minPlayers: number;
  maxPlayersCap: number;
  nightDurationSec: number;
  nightFastFinishSec: number;
  adminTelegramUsername: string | null;
  adminTelegramIds?: string[];
  newsChannelUrl?: string | null;
  newsChannelLabel?: string;
  telegramBotConfigured: boolean;
  telegramBotMode: 'disabled' | 'webhook' | 'polling';
  telegramBotUsername: string | null;
  winterTheme?: WinterThemeSettings;
}

export interface AdminOverview {
  stats: {
    totalUsers: number;
    totalMatches: number;
    activeRooms: number;
    activeGames: number;
    totalHearts: number;
    openReports: number;
  };
  users: AdminUserItem[];
  rooms: RoomSummary[];
  recentMatches: Array<{
    id: string;
    roomName: string;
    winnerTeam: WinnerTeam;
    playerCount: number;
    endedAt: string;
  }>;
  reports: PlayerReport[];
  auditLogs: AdminAuditLog[];
}

export type TableThemeId =
  | 'classic-emerald'
  | 'crimson-velvet'
  | 'royal-sapphire'
  | 'obsidian-gold'
  | 'mahogany-club';

export interface TableThemeDefinition {
  id: TableThemeId;
  name: string;
  description: string;
  priceHearts: number;
  cssClass: string;
  accentColor: string;
  previewGradient: string;
  borderColor: string;
}

export interface TableThemesResponse {
  themes: TableThemeDefinition[];
  ownedThemeIds: TableThemeId[];
  equippedThemeId: TableThemeId;
}

export type LeaderboardPeriod = 'week' | 'month' | 'all';
export type LeaderboardFaction = 'all' | 'town' | 'mafia';

export interface LeaderboardEntry {
  rank: number;
  userId: string;
  displayName: string;
  username: string;
  avatarId: AvatarId;
  avatarUrl: string | null;
  points: number;
  wins: number;
  gamesPlayed: number;
  winRate: number;
  rating: number;
  rankTitle: string;
}

export interface LeaderboardResponse {
  period: LeaderboardPeriod;
  faction: LeaderboardFaction;
  entries: LeaderboardEntry[];
  me: LeaderboardEntry | null;
  pointsToTopTen: number;
  totalPlayers: number;
}

export type BonusTargetType = 'all' | 'online' | 'group';
export type BonusRecurrenceType = 'once' | 'daily' | 'weekly' | 'monthly';
export type BonusStatus = 'pending' | 'processing' | 'completed' | 'cancelled';
export type BonusRunStatus = 'processing' | 'completed' | 'cancelled' | 'failed';

export interface ScheduledBonusItem {
  id: string;
  title: string;
  amount: number;
  targetType: BonusTargetType;
  targetUserIds: string[];
  recurrenceType: BonusRecurrenceType;
  scheduledDate: string;
  scheduledTime: string;
  recurrenceWeekday: number | null;
  recurrenceMonthDay: number | null;
  timezone: 'Asia/Tashkent';
  message: string | null;
  isEnabled: boolean;
  status: BonusStatus;
  nextRunAt: string | null;
  lastRunAt: string | null;
  createdBy: string | null;
  createdAt: string;
  updatedAt: string;
}

export interface BonusRunHistoryItem {
  id: string;
  bonusId: string | null;
  occurrenceKey: string;
  bonusTitle: string;
  amountPerUser: number;
  targetType: BonusTargetType;
  status: BonusRunStatus;
  eligibleCount: number;
  successCount: number;
  failedCount: number;
  totalHeartsDistributed: number;
  errorSummary: string | null;
  scheduledFor: string;
  startedAt: string;
  completedAt: string | null;
}

export interface BonusDeliveryItem {
  id: string;
  runId: string;
  userId: string;
  username: string;
  displayName: string;
  amount: number;
  status: 'success' | 'failed';
  errorMessage: string | null;
  deliveredAt: string;
}

export interface AdminBonusCandidateUser {
  id: string;
  username: string;
  displayName: string;
  telegramId: string | null;
  isOnline: boolean;
}

export interface AdminBonusesOverview {
  bonuses: ScheduledBonusItem[];
  upcoming: ScheduledBonusItem[];
  history: BonusRunHistoryItem[];
  stats: {
    totalBonuses: number;
    activeScheduledCount: number;
    totalRuns: number;
    totalSuccessDeliveries: number;
    totalFailedDeliveries: number;
    totalHeartsDistributed: number;
    onlineUsersCount: number;
  };
  selectableUsers: AdminBonusCandidateUser[];
  serverTashkentNow: string;
}

export interface BonusReceivedPayload {
  notificationId: string;
  title: string;
  bonusTitle: string;
  amount: number;
  message: string | null;
}

// --- LIVE BATTLE SYSTEM TYPES ---

export type BattleStatus =
  | 'WAITING'
  | 'READY'
  | 'COUNTDOWN'
  | 'ACTIVE'
  | 'FINISHED'
  | 'CANCELLED';

export type BattleGiftTier = 'common' | 'rare' | 'epic' | 'legendary';
export type BattleGiftCategory = 'oddiy' | 'premium';
export type BattleGiftEffectType =
  | 'points'
  | 'double_points_30s'
  | 'shield_block'
  | 'freeze_half_10s'
  | 'bomb_minus_5pct'
  | 'mystery_box';

export type BattleLeaderboardPeriod = 'daily' | 'weekly' | 'monthly' | 'all';

export interface GiftCatalogItem {
  id: string;
  slug: string;
  name: string;
  description: string;
  icon: string;
  category: BattleGiftCategory;
  image: string;
  animation: string;
  heartPrice: number;
  basePoints: number;
  effectType: BattleGiftEffectType;
  effectDurationSec: number;
  tier: BattleGiftTier;
  sortOrder: number;
  isActive: boolean;
  isDeleted: boolean;
  createdAt: string;
  updatedAt: string;
}

export interface BattlePlayerInfo {
  userId: string;
  displayName: string;
  username: string;
  avatarId: AvatarId;
  avatarUrl: string | null;
  rating: number;
  rankTitle: string;
  score: number;
  confirmed: boolean;
  isConnected: boolean;
  doubleUntil: number;
  freezeUntil: number;
  shields: number;
}

export interface BattleGiftEvent {
  id: string;
  battleId: string;
  senderId: string;
  senderDisplayName: string;
  senderUsername: string;
  receiverId: string;
  giftId: string;
  giftSlug: string;
  giftName: string;
  giftIcon: string;
  giftCategory: BattleGiftCategory;
  giftImage: string;
  giftAnimation: string;
  giftTier: BattleGiftTier;
  effectType: BattleGiftEffectType;
  effectSummary: string | null;
  heartCost: number;
  pointsAwarded: number;
  scoreDeltaP1: number;
  scoreDeltaP2: number;
  comboCount: number;
  clientSource: 'webapp' | 'bot';
  createdAt: string;
}

export interface BattleSummary {
  id: string;
  inviteToken: string;
  inviteUrl?: string | null;
  status: BattleStatus;
  player1: BattlePlayerInfo;
  player2: BattlePlayerInfo | null;
  durationSec: number;
  viewerCount: number;
  startedAt: string | null;
  endsAt: number | null;
  finishedAt: string | null;
  countdownEndsAt: number | null;
  inviteExpiresAt: number | null;
  winnerId: string | null;
  isDraw: boolean;
  cancelReason: string | null;
  createdAt: string;
}

export interface BattleSnapshot extends BattleSummary {
  seq: number;
  serverNow: number;
  myRole: 'player1' | 'player2' | 'spectator';
  recentGifts: BattleGiftEvent[];
  topGift: {
    giftName: string;
    giftIcon: string;
    giftImage: string;
    giftTier: BattleGiftTier;
    heartCost: number;
    senderUsername: string;
  } | null;
  mostGenerousViewer: {
    userId: string;
    displayName: string;
    username: string;
    totalSpent: number;
  } | null;
  totalGiftHearts: number;
  totalGiftCount: number;
  refundApplied: boolean;
}

export interface BattleSettings {
  enabled: boolean;
  durationSec: number;
  inviteExpirySec: number;
  viewerLimit: number;
  giftRatePerMin: number;
  refundOnCancel: boolean;
  winnerBonusPct: number;
  disconnectGraceSec: number;
}

export interface BattleCandidateUser {
  id: string;
  displayName: string;
  username: string;
  avatarId: AvatarId;
  avatarUrl: string | null;
  rating: number;
  rankTitle: string;
  isOnline: boolean;
  inActiveBattle: boolean;
}

export interface BattlePromoItem {
  id: string;
  title: string;
  description: string;
  promoType: 'multiplier' | 'winner_bonus' | 'spectator_cashback';
  multiplier: number;
  bonusHearts: number;
  minGiftHearts: number;
  maxUsesTotal: number | null;
  maxUsesPerUser: number;
  usedCount: number;
  startsAt: string | null;
  endsAt: string | null;
  isActive: boolean;
  createdAt: string;
  updatedAt: string;
}

export interface BattleLeaderboardEntry {
  rank: number;
  userId: string;
  displayName: string;
  username: string;
  avatarId: AvatarId;
  avatarUrl: string | null;
  rankTitle: string;
  battlesPlayed: number;
  wins: number;
  draws: number;
  losses: number;
  totalScore: number;
  totalGiftsReceived: number;
}

export interface BattleLeaderboardResponse {
  period: BattleLeaderboardPeriod;
  entries: BattleLeaderboardEntry[];
  me: BattleLeaderboardEntry | null;
  topSupporters: Array<{
    rank: number;
    userId: string;
    displayName: string;
    username: string;
    totalHeartsSent: number;
    giftsCount: number;
  }>;
}

export interface BattleGiftCollectionItem {
  giftId: string;
  slug: string;
  name: string;
  icon: string;
  image: string;
  category: BattleGiftCategory;
  tier: BattleGiftTier;
  heartPrice: number;
  effectType: BattleGiftEffectType;
  count: number;
  totalSpent: number;
}

export interface BattleUserStats {
  battlesPlayed: number;
  wins: number;
  draws: number;
  losses: number;
  winRate: number;
  totalScoreEarned: number;
  totalGiftsSentHearts: number;
  totalGiftsReceivedHearts: number;
  giftCollection: BattleGiftCollectionItem[];
  recentBattles: Array<{
    id: string;
    opponentName: string;
    opponentUsername: string;
    myScore: number;
    opponentScore: number;
    outcome: 'win' | 'loss' | 'draw' | 'cancelled';
    finishedAt: string;
  }>;
}

export interface BattleSuspiciousFlag {
  id: string;
  battleId: string;
  senderId: string;
  senderUsername: string;
  receiverId: string;
  receiverUsername: string;
  reason: string;
  severity: 'low' | 'medium' | 'high';
  details: string;
  createdAt: string;
}

export interface BattleAdminOverview {
  settings: BattleSettings;
  gifts: GiftCatalogItem[];
  promos: BattlePromoItem[];
  kpis: {
    activeBattles: number;
    waitingBattles: number;
    finishedToday: number;
    totalBattles: number;
    totalGiftVolumeHearts: number;
    totalGiftCount: number;
    suspiciousFlagsCount: number;
    onlineSpectatorsCount: number;
  };
  recentBattles: BattleSummary[];
  suspiciousFlags: BattleSuspiciousFlag[];
}

// --- HEART ECONOMY, EXP & LEVEL, VIP PREMIUM, PROFILE COSMETICS ---

export type DrawRefundRule = 'full_refund' | 'no_refund' | 'custom_amount';
export type VipTierId = 'silver' | 'gold' | 'emerald' | 'obsidian';
export type CosmeticCategory =
  | 'frame'
  | 'background'
  | 'nick_effect'
  | 'title'
  | 'animation'
  | 'gift';
export type CosmeticAccessType = 'free' | 'level' | 'vip' | 'hearts';

export interface HeartEconomySettings {
  entryFeeHearts: number;
  winnerTotalPayoutHearts: number;
  loserPayoutHearts: number;
  winExpReward: number;
  drawRule: DrawRefundRule;
  drawCustomHearts: number;
  refundOnRoomCancel: boolean;
  useFreeGamesForEntry: boolean;
}

export interface LevelConfigItem {
  id: string;
  level: number;
  minExp: number;
  title: string;
  badgeIcon: string;
  rewardCosmeticId: string | null;
  sortOrder: number;
}

export interface VipFeatureFlags {
  vipBadge: boolean;
  avatarFrames: boolean;
  animatedFrames: boolean;
  nickColors: boolean;
  animatedNickEffects: boolean;
  profileBackgrounds: boolean;
  profileAnimations: boolean;
  vipTitles: boolean;
  vipGifts: boolean;
  profileDecorations: boolean;
}

export interface VipPlanItem {
  id: string;
  slug: string;
  name: string;
  description: string;
  durationDays: number;
  priceHearts: number;
  tier: VipTierId;
  badgeLabel: string;
  perks: string[];
  isActive: boolean;
  sortOrder: number;
  createdAt: string;
  updatedAt: string;
}

export interface VipSubscriptionRecord {
  id: string;
  userId: string;
  username: string;
  displayName: string;
  planId: string | null;
  planName: string;
  tier: VipTierId;
  durationDays: number;
  pricePaidHearts: number;
  source: 'purchase' | 'admin_grant' | 'admin_extend' | 'revoke';
  startedAt: string;
  expiresAt: string;
  createdAt: string;
}

export interface ProfileCosmeticItem {
  id: string;
  slug: string;
  name: string;
  description: string;
  category: CosmeticCategory;
  accessType: CosmeticAccessType;
  requiredLevel: number;
  priceHearts: number;
  cssClass: string;
  previewValue: string;
  assetUrl: string | null;
  isAnimated: boolean;
  isActive: boolean;
  sortOrder: number;
  createdAt: string;
  updatedAt: string;
}

export interface PlayerCosmeticSummary {
  frameClass: string | null;
  frameAssetUrl: string | null;
  frameName: string | null;
  bgClass: string | null;
  bgAssetUrl: string | null;
  bgName: string | null;
  nickClass: string | null;
  nickName: string | null;
  customTitle: string | null;
  animClass: string | null;
  animName: string | null;
}

export interface UserCosmeticsOverview {
  catalog: ProfileCosmeticItem[];
  unlockedIds: string[];
  vipPlans: VipPlanItem[];
  vipFeatureFlags: VipFeatureFlags;
  recentVipGifts: Array<{
    id: string;
    senderUsername: string;
    senderDisplayName: string;
    giftName: string;
    giftAssetUrl: string | null;
    giftPreviewValue: string;
    message: string | null;
    createdAt: string;
  }>;
}

export interface LevelUpPayload {
  userId: string;
  oldLevel: number;
  newLevel: number;
  newTitle: string;
  badgeIcon: string;
  expGained: number;
  totalExp: number;
  unlockedCosmetics: Array<{ id: string; name: string; category: CosmeticCategory }>;
}

export interface ExpTransactionItem {
  id: string;
  userId: string;
  username: string;
  displayName: string;
  matchId: string | null;
  amount: number;
  reason: string;
  createdAt: string;
}

export interface AdminEconomyOverview {
  settings: HeartEconomySettings;
  recentMatchLedger: AdminTransactionItem[];
  stats: {
    entryFeesCollectedToday: number;
    payoutsDistributedToday: number;
    activeEscrowCount: number;
    activeEscrowHearts: number;
  };
}

export interface AdminExpOverview {
  winExpReward: number;
  levels: LevelConfigItem[];
  recentTransactions: ExpTransactionItem[];
  topExpUsers: Array<{
    id: string;
    username: string;
    displayName: string;
    exp: number;
    level: number;
    levelTitle: string;
    wins: number;
    winStreak: number;
  }>;
}

export interface AdminVipOverview {
  plans: VipPlanItem[];
  featureFlags: VipFeatureFlags;
  activeVipUsers: Array<{
    id: string;
    username: string;
    displayName: string;
    vipTier: VipTierId | null;
    vipPlanName: string | null;
    vipExpiresAt: string;
  }>;
  history: VipSubscriptionRecord[];
  stats: {
    activeVipCount: number;
    totalSubscriptions: number;
    totalVipRevenueHearts: number;
  };
}

export interface AdminCosmeticsOverview {
  cosmetics: ProfileCosmeticItem[];
  stats: {
    totalCosmetics: number;
    activeCosmetics: number;
    vipCosmetics: number;
    unlockedCount: number;
  };
}



