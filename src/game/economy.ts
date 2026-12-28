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

export interface LevelConfigItem {
  id: string;
  level: number;
  minExp: number;
  title: string;
  badgeIcon: string;
  rewardCosmeticId: string | null;
  sortOrder: number;
}

export interface LevelProgressionSummary {
  exp: number;
  level: number;
  title: string;
  badgeIcon: string;
  currentLevelMinExp: number;
  nextLevel: number | null;
  nextLevelTitle: string | null;
  nextLevelMinExp: number | null;
  expIntoLevel: number;
  expNeededForNext: number;
  progressPercent: number;
}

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

export const DEFAULT_HEART_ECONOMY_SETTINGS: HeartEconomySettings = {
  entryFeeHearts: 55,
  winnerTotalPayoutHearts: 60,
  loserPayoutHearts: 0,
  winExpReward: 5,
  drawRule: 'full_refund',
  drawCustomHearts: 55,
  refundOnRoomCancel: true,
  useFreeGamesForEntry: false,
};

export const DEFAULT_VIP_FEATURE_FLAGS: VipFeatureFlags = {
  vipBadge: true,
  avatarFrames: true,
  animatedFrames: true,
  nickColors: true,
  animatedNickEffects: true,
  profileBackgrounds: true,
  profileAnimations: true,
  vipTitles: true,
  vipGifts: true,
  profileDecorations: true,
};

export const DEFAULT_LEVEL_CONFIGS: LevelConfigItem[] = [
  { id: 'lvl-1', level: 1, minExp: 0, title: 'Yangi o‘yinchi', badgeIcon: '🛡️', rewardCosmeticId: null, sortOrder: 1 },
  { id: 'lvl-2', level: 2, minExp: 15, title: 'Havaskor', badgeIcon: '⚔️', rewardCosmeticId: 'cos-frame-neon-ice', sortOrder: 2 },
  { id: 'lvl-3', level: 3, minExp: 35, title: 'Tajribali', badgeIcon: '🎯', rewardCosmeticId: 'cos-nick-cyan-glow', sortOrder: 3 },
  { id: 'lvl-5', level: 5, minExp: 75, title: 'Professional', badgeIcon: '💎', rewardCosmeticId: 'cos-bg-cyber-noir', sortOrder: 4 },
  { id: 'lvl-10', level: 10, minExp: 180, title: 'Usta', badgeIcon: '🔥', rewardCosmeticId: 'cos-title-master', sortOrder: 5 },
  { id: 'lvl-20', level: 20, minExp: 400, title: 'Afsona', badgeIcon: '👑', rewardCosmeticId: 'cos-frame-royal-plasma', sortOrder: 6 },
  { id: 'lvl-50', level: 50, minExp: 1200, title: 'Mafia Qiroli', badgeIcon: '🦁', rewardCosmeticId: 'cos-title-mafia-king', sortOrder: 7 },
];

export const ALLOWED_FRAME_CLASSES = new Set([
  'frame-default',
  'frame-neon-ice',
  'frame-royal-plasma',
  'frame-vip-gold-pulse',
  'frame-vip-cyber-aura',
  'frame-vip-crown-orbit',
]);

export const ALLOWED_BG_CLASSES = new Set([
  'bg-profile-obsidian',
  'bg-profile-cyber-noir',
  'bg-profile-emerald-velvet',
  'bg-profile-vip-nebula',
  'bg-profile-vip-royal-gold',
  'bg-profile-vip-plasma-grid',
]);

export const ALLOWED_NICK_CLASSES = new Set([
  'nick-standard',
  'nick-cyan-glow',
  'nick-violet-flare',
  'nick-vip-gold-shimmer',
  'nick-vip-neon-wave',
  'nick-vip-obsidian-flame',
]);

export const ALLOWED_ANIM_CLASSES = new Set([
  'anim-none',
  'anim-soft-aura',
  'anim-vip-aurora',
  'anim-vip-particles',
  'anim-vip-lightning',
]);

export function formatInsufficientEntryError(entryFeeHearts: number): string {
  const safeFee = Math.max(0, Math.trunc(entryFeeHearts));
  return `Mafia o‘yinida qatnashish uchun ${safeFee} ta yurakcha kerak`;
}

export function resolveLevelFromExp(
  rawExp: number,
  levels: LevelConfigItem[] = DEFAULT_LEVEL_CONFIGS
): LevelProgressionSummary {
  const exp = Math.max(0, Math.trunc(Number.isFinite(rawExp) ? rawExp : 0));
  const sorted = [...(levels.length > 0 ? levels : DEFAULT_LEVEL_CONFIGS)].sort(
    (a, b) => a.minExp - b.minExp || a.level - b.level
  );

  let current = sorted[0];
  let next: LevelConfigItem | null = null;

  for (let i = 0; i < sorted.length; i++) {
    if (exp >= sorted[i].minExp) {
      current = sorted[i];
      next = sorted[i + 1] ?? null;
    } else {
      if (!next) next = sorted[i];
      break;
    }
  }

  const expIntoLevel = Math.max(0, exp - current.minExp);
  const expNeededForNext = next ? Math.max(1, next.minExp - current.minExp) : 0;
  const progressPercent = next
    ? Math.max(0, Math.min(100, Math.round((expIntoLevel / expNeededForNext) * 100)))
    : 100;

  return {
    exp,
    level: current.level,
    title: current.title,
    badgeIcon: current.badgeIcon || '🛡️',
    currentLevelMinExp: current.minExp,
    nextLevel: next ? next.level : null,
    nextLevelTitle: next ? next.title : null,
    nextLevelMinExp: next ? next.minExp : null,
    expIntoLevel,
    expNeededForNext,
    progressPercent,
  };
}

export function isVipActive(vipExpiresAt: string | number | null | undefined, nowMs = Date.now()): boolean {
  if (!vipExpiresAt) return false;
  const ms = typeof vipExpiresAt === 'number' ? vipExpiresAt : Date.parse(vipExpiresAt);
  return Number.isFinite(ms) && ms > nowMs;
}

export function computeStackedVipExpiry(
  currentExpiresAt: string | null | undefined,
  durationDays: number,
  nowMs = Date.now()
): string {
  const safeDays = Math.max(1, Math.min(3650, Math.trunc(durationDays)));
  const currentMs = currentExpiresAt ? Date.parse(currentExpiresAt) : 0;
  const baseMs = Number.isFinite(currentMs) && currentMs > nowMs ? currentMs : nowMs;
  return new Date(baseMs + safeDays * 86_400_000).toISOString();
}

export function formatVipRemaining(
  vipExpiresAt: string | null | undefined,
  nowMs = Date.now()
): string | null {
  if (!vipExpiresAt) return null;
  const expMs = Date.parse(vipExpiresAt);
  if (!Number.isFinite(expMs) || expMs <= nowMs) return null;
  const diffSec = Math.floor((expMs - nowMs) / 1000);
  const days = Math.floor(diffSec / 86400);
  const hours = Math.floor((diffSec % 86400) / 3600);
  const minutes = Math.floor((diffSec % 3600) / 60);
  if (days > 0) return `${days} kun ${hours} soat`;
  if (hours > 0) return `${hours} soat ${minutes} daqiqa`;
  return `${Math.max(1, minutes)} daqiqa`;
}

export interface MatchEconomicsPlayerInput {
  userId: string;
  isWinner: boolean;
  survived: boolean;
  forfeited: boolean;
  entryFeePaid: number;
}

export interface MatchEconomicsOutcome {
  userId: string;
  heartsDelta: number;
  expDelta: number;
  winDelta: number;
  lossDelta: number;
  resetWinStreak: boolean;
}

export function computeMatchEconomics(params: {
  players: MatchEconomicsPlayerInput[];
  isDraw: boolean;
  settings: HeartEconomySettings;
}): MatchEconomicsOutcome[] {
  const { players, isDraw, settings } = params;
  const entryFee = Math.max(0, Math.trunc(settings.entryFeeHearts));
  const winTotal = Math.max(0, Math.trunc(settings.winnerTotalPayoutHearts));
  const loserPayout = Math.max(0, Math.trunc(settings.loserPayoutHearts));
  const winExp = Math.max(0, Math.trunc(settings.winExpReward));
  const drawCustom = Math.max(0, Math.trunc(settings.drawCustomHearts));

  return players.map((p) => {
    if (p.forfeited) {
      return {
        userId: p.userId,
        heartsDelta: 0,
        expDelta: 0,
        winDelta: 0,
        lossDelta: 1,
        resetWinStreak: true,
      };
    }

    if (isDraw) {
      let heartsDelta = 0;
      if (settings.drawRule === 'full_refund') {
        heartsDelta = Math.max(0, Math.trunc(p.entryFeePaid));
      } else if (settings.drawRule === 'custom_amount') {
        heartsDelta = p.entryFeePaid > 0 ? drawCustom : 0;
      } else {
        heartsDelta = 0;
      }
      return {
        userId: p.userId,
        heartsDelta,
        expDelta: 0,
        winDelta: 0,
        lossDelta: 0,
        resetWinStreak: false,
      };
    }

    if (p.isWinner) {
      const paidFee = Math.max(0, Math.trunc(p.entryFeePaid));
      const heartsDelta =
        paidFee > 0 ? winTotal : Math.max(0, winTotal - entryFee);
      return {
        userId: p.userId,
        heartsDelta,
        expDelta: winExp,
        winDelta: 1,
        lossDelta: 0,
        resetWinStreak: false,
      };
    }

    return {
      userId: p.userId,
      heartsDelta: p.entryFeePaid > 0 ? loserPayout : 0,
      expDelta: 0,
      winDelta: 0,
      lossDelta: 1,
      resetWinStreak: true,
    };
  });
}
