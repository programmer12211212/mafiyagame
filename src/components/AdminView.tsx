import { useCallback, useEffect, useState } from 'react';
import {
  Activity,
  Award,
  Ban,
  Bot,
  ChevronLeft,
  ChevronRight,
  Coins,
  Crown,
  DoorOpen,
  Eye,
  Flag,
  Gift,
  History,
  LayoutDashboard,
  Menu,
  Palette,
  Pencil,
  Plus,
  RefreshCw,
  Search,
  Send,
  Settings,
  ShieldAlert,
  ShoppingBag,
  Snowflake,
  Swords,
  Trash2,
  UserPlus,
  Users,
  X,
} from 'lucide-react';
import { api } from '../api/client';
import type {
  AdminAuditLog,
  AdminDashboardData,
  AdminGameItem,
  AdminReferralOverview,
  AdminSettings,
  AdminShopOverview,
  AdminTransactionItem,
  AdminUserItem,
  BattleSettings,
  HeartPackage,
  PlayerReport,
  RoomSummary,
  ShopItemType,
  ShopProduct,
  SnowIntensity,
  TableThemeDefinition,
  WinnerTeam,
  WinterThemeSettings,
} from '../game/types';
import { parseStrictInteger } from '../utils/numberValidation';
import { AdminBattleSection } from './AdminBattleSection';
import { AdminBonusesSection } from './AdminBonusesSection';
import { AdminBotNewsSection } from './AdminBotNewsSection';
import { AdminEconomyVipSection } from './AdminEconomyVipSection';
import { Avatar } from './Avatar';
import { ModalDialog, SkeletonBlock, useToast } from './UiPrimitives';

type AdminSection =
  | 'dashboard'
  | 'economy'
  | 'exp'
  | 'vip'
  | 'cosmetics'
  | 'battle'
  | 'bonuses'
  | 'bot'
  | 'users'
  | 'games'
  | 'rooms'
  | 'transactions'
  | 'shop'
  | 'referrals'
  | 'reports'
  | 'moderation'
  | 'logs'
  | 'settings';

const NAV_ITEMS: Array<{
  id: AdminSection;
  label: string;
  icon: typeof LayoutDashboard;
}> = [
  { id: 'dashboard', label: 'Dashboard', icon: LayoutDashboard },
  { id: 'economy', label: '🚬 Balans iqtisodiyoti', icon: Coins },
  { id: 'exp', label: '🏆 EXP va Darajalar', icon: Award },
  { id: 'vip', label: '👑 VIP boshqaruvi', icon: Crown },
  { id: 'cosmetics', label: '🎨 Profil bezaklari', icon: Palette },
  { id: 'battle', label: '⚔️ Live Battle', icon: Swords },
  { id: 'bonuses', label: '🎁 Bonuslar boshqaruvi', icon: Gift },
  { id: 'bot', label: 'Bot va Yangiliklar', icon: Bot },
  { id: 'users', label: 'Foydalanuvchilar', icon: Users },
  { id: 'games', label: 'Faol o‘yinlar', icon: Activity },
  { id: 'rooms', label: 'Xonalar', icon: DoorOpen },
  { id: 'transactions', label: 'Balans va tranzaksiyalar', icon: Coins },
  { id: 'shop', label: 'Do‘kon boshqaruvi', icon: ShoppingBag },
  { id: 'referrals', label: 'Takliflar (Referral)', icon: UserPlus },
  { id: 'reports', label: 'Shikoyatlar', icon: Flag },
  { id: 'moderation', label: 'Ban / Mute', icon: ShieldAlert },
  { id: 'logs', label: 'O‘yin tarixi va loglar', icon: History },
  { id: 'settings', label: 'Sozlamalar', icon: Settings },
];

function MiniBarChart({
  title,
  subtitle,
  points,
}: {
  title: string;
  subtitle: string;
  points: Array<{ label: string; matches: number; users: number }>;
}) {
  const maxVal = Math.max(
    1,
    ...points.map((p) => Math.max(p.matches, p.users))
  );

  return (
    <div className="luxury-card rounded-2xl p-5 space-y-4">
      <div className="flex flex-col sm:flex-row sm:items-start justify-between gap-2">
        <div>
          <h3 className="font-display text-xl font-bold text-[#E6C785]">{title}</h3>
          <p className="text-[11px] text-[#9299A6]">{subtitle}</p>
        </div>
        <div className="flex items-center gap-3 text-[10px] text-[#9299A6] shrink-0">
          <span className="inline-flex items-center gap-1">
            <span className="w-2.5 h-2.5 rounded-sm bg-[#D5AF65]" aria-hidden="true" />
            Partiyalar
          </span>
          <span className="inline-flex items-center gap-1">
            <span className="w-2.5 h-2.5 rounded-sm bg-[#2B3B5C]" aria-hidden="true" />
            Yangi o‘yinchilar
          </span>
        </div>
      </div>

      <div className="h-44 flex items-end gap-2 sm:gap-3 pt-4 border-b border-[#D5AF65]/15">
        {points.map((pt) => {
          const mHeight = Math.max(pt.matches > 0 ? 10 : 2, Math.round((pt.matches / maxVal) * 100));
          const uHeight = Math.max(pt.users > 0 ? 10 : 2, Math.round((pt.users / maxVal) * 100));
          return (
            <div key={pt.label} className="flex-1 min-w-0 h-full flex flex-col justify-end items-center gap-1.5">
              <div className="w-full flex-1 flex items-end justify-center gap-1">
                <div
                  title={`${pt.label}: ${pt.matches} partiya`}
                  style={{ height: `${mHeight}%` }}
                  className="w-3 sm:w-4 rounded-t bg-gradient-to-t from-[#9F7C3F] to-[#E6C785] transition-all"
                />
                <div
                  title={`${pt.label}: ${pt.users} yangi foydalanuvchi`}
                  style={{ height: `${uHeight}%` }}
                  className="w-3 sm:w-4 rounded-t bg-gradient-to-t from-[#124531] to-[#2EA878] transition-all"
                />
              </div>
              <span className="text-[10px] font-mono-num text-[#9299A6] truncate max-w-full pb-1">
                {pt.label}
              </span>
            </div>
          );
        })}
      </div>
    </div>
  );
}

function phaseLabel(phase: string): string {
  switch (phase) {
    case 'lobby':
      return 'Kutilmoqda';
    case 'countdown':
      return 'Sanoq';
    case 'night':
      return 'Tun';
    case 'morning':
      return 'Tong';
    case 'discussion':
      return 'Muhokama';
    case 'voting':
      return 'Ovoz berish';
    case 'confirm':
      return 'Tasdiqlash';
    case 'ended':
      return 'Yakunlangan';
    default:
      return phase;
  }
}

export function AdminView({
  onSpectateRoom,
  onBattleSettingsChanged,
  onWinterThemeChanged,
}: {
  onSpectateRoom?: (roomId: string) => void;
  onBattleSettingsChanged?: (settings: BattleSettings) => void;
  onWinterThemeChanged?: (settings: WinterThemeSettings) => void;
}) {
  const { pushToast } = useToast();
  const [section, setSection] = useState<AdminSection>('dashboard');
  const [bonusesRefreshKey, setBonusesRefreshKey] = useState(0);
  const [battleRefreshKey, setBattleRefreshKey] = useState(0);
  const [econRefreshKey, setEconRefreshKey] = useState(0);
  const [mobileMenuOpen, setMobileMenuOpen] = useState(false);
  const [loading, setLoading] = useState(false);
  const [error, setError] = useState<string | null>(null);
  const [busyId, setBusyId] = useState<string | null>(null);

  // Data stores per section
  const [dashboard, setDashboard] = useState<AdminDashboardData | null>(null);
  const [usersData, setUsersData] = useState<{
    items: AdminUserItem[];
    total: number;
    page: number;
    totalPages: number;
    canViewTelegramPii?: boolean;
  }>({ items: [], total: 0, page: 1, totalPages: 1, canViewTelegramPii: false });
  const [userSearch, setUserSearch] = useState('');
  const [userStatus, setUserStatus] = useState<'all' | 'active' | 'banned' | 'muted' | 'admin'>('all');
  const [userPage, setUserPage] = useState(1);

  const [games, setGames] = useState<AdminGameItem[]>([]);
  const [rooms, setRooms] = useState<RoomSummary[]>([]);

  const [txData, setTxData] = useState<{
    items: AdminTransactionItem[];
    total: number;
    page: number;
    totalPages: number;
  }>({ items: [], total: 0, page: 1, totalPages: 1 });
  const [txSearch, setTxSearch] = useState('');
  const [txType, setTxType] = useState<'all' | 'in' | 'out'>('all');
  const [txPage, setTxPage] = useState(1);

  const [reports, setReports] = useState<PlayerReport[]>([]);
  const [moderation, setModeration] = useState<{
    banned: AdminUserItem[];
    muted: AdminUserItem[];
  }>({ banned: [], muted: [] });

  const [logs, setLogs] = useState<{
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
      totalPages: number;
    };
    auditLogs: AdminAuditLog[];
  }>({
    matches: { items: [], total: 0, page: 1, totalPages: 1 },
    auditLogs: [],
  });
  const [logsPage, setLogsPage] = useState(1);

  const [settings, setSettings] = useState<AdminSettings | null>(null);
  const [winterTheme, setWinterTheme] = useState<WinterThemeSettings>({
    enabled: false,
    snowEnabled: true,
    snowIntensity: 'medium',
  });
  const [entryFeeInput, setEntryFeeInput] = useState('50');
  const [nightSecInput, setNightSecInput] = useState('60');
  const [adminTgInput, setAdminTgInput] = useState('');

  const [shopData, setShopData] = useState<AdminShopOverview | null>(null);
  const [newProdSlug, setNewProdSlug] = useState('');
  const [newProdName, setNewProdName] = useState('');
  const [newProdDesc, setNewProdDesc] = useState('');
  const [newProdPrice, setNewProdPrice] = useState('500');
  const [newProdType, setNewProdType] = useState<ShopItemType>('protection');
  const [priceDrafts, setPriceDrafts] = useState<Record<string, string>>({});
  const [themePriceDrafts, setThemePriceDrafts] = useState<Record<string, string>>({});
  const [editProductTarget, setEditProductTarget] = useState<ShopProduct | null>(null);
  const [editProdName, setEditProdName] = useState('');
  const [editProdDesc, setEditProdDesc] = useState('');
  const [editProdPrice, setEditProdPrice] = useState('0');
  const [editProdActive, setEditProdActive] = useState(true);

  const [newPkgTitle, setNewPkgTitle] = useState('');
  const [newPkgHearts, setNewPkgHearts] = useState('100');
  const [newPkgUzs, setNewPkgUzs] = useState('20000');
  const [newPkgStars, setNewPkgStars] = useState('100');
  const [newPkgBonus, setNewPkgBonus] = useState('');
  const [editPackageTarget, setEditPackageTarget] = useState<HeartPackage | null>(null);
  const [editPkgTitle, setEditPkgTitle] = useState('');
  const [editPkgHearts, setEditPkgHearts] = useState('0');
  const [editPkgUzs, setEditPkgUzs] = useState('0');
  const [editPkgStars, setEditPkgStars] = useState('0');
  const [editPkgBonus, setEditPkgBonus] = useState('');
  const [editPkgActive, setEditPkgActive] = useState(true);

  const [editThemeTarget, setEditThemeTarget] = useState<TableThemeDefinition | null>(null);
  const [editThemeName, setEditThemeName] = useState('');
  const [editThemeDesc, setEditThemeDesc] = useState('');
  const [editThemePrice, setEditThemePrice] = useState('0');

  const [refData, setRefData] = useState<AdminReferralOverview | null>(null);
  const [refRewardInput, setRefRewardInput] = useState('25');

  // Quick Send Hearts on Dashboard
  const [quickHeartQuery, setQuickHeartQuery] = useState('');
  const [quickHeartAmount, setQuickHeartAmount] = useState('50');
  const [quickHeartReason, setQuickHeartReason] = useState('Admin bonusi');

  // Users Create / Edit / Delete Modals
  const [createUserOpen, setCreateUserOpen] = useState(false);
  const [newUserTgId, setNewUserTgId] = useState('');
  const [newUserName, setNewUserName] = useState('');
  const [newUserUsername, setNewUserUsername] = useState('');
  const [newUserRole, setNewUserRole] = useState<'user' | 'admin'>('user');
  const [newUserHearts, setNewUserHearts] = useState('50');
  const [newUserFreeGames, setNewUserFreeGames] = useState('3');
  const [newUserRating, setNewUserRating] = useState('1000');

  const [editUserTarget, setEditUserTarget] = useState<AdminUserItem | null>(null);
  const [editUserName, setEditUserName] = useState('');
  const [editUserUsername, setEditUserUsername] = useState('');
  const [editUserRole, setEditUserRole] = useState<'user' | 'admin'>('user');
  const [editUserHearts, setEditUserHearts] = useState('50');
  const [editUserFreeGames, setEditUserFreeGames] = useState('3');
  const [editUserRating, setEditUserRating] = useState('1000');
  const [editUserTgId, setEditUserTgId] = useState('');

  const [deleteUserTarget, setDeleteUserTarget] = useState<AdminUserItem | null>(null);

  // Rooms Create / Edit
  const [newRoomName, setNewRoomName] = useState('');
  const [newRoomMaxPlayers, setNewRoomMaxPlayers] = useState('10');
  const [newRoomType, setNewRoomType] = useState<'random' | 'private'>('random');
  const [newRoomPermanent, setNewRoomPermanent] = useState(false);
  const [editRoomTarget, setEditRoomTarget] = useState<RoomSummary | null>(null);
  const [editRoomName, setEditRoomName] = useState('');
  const [editRoomMaxPlayers, setEditRoomMaxPlayers] = useState('10');
  const [editRoomPrivate, setEditRoomPrivate] = useState(false);

  // Action Modals
  const [heartsTarget, setHeartsTarget] = useState<AdminUserItem | null>(null);
  const [heartsAmount, setHeartsAmount] = useState('50');
  const [heartsReason, setHeartsReason] = useState('');

  const [banTarget, setBanTarget] = useState<AdminUserItem | null>(null);
  const [banDuration, setBanDuration] = useState('0'); // 0 = permanent
  const [banReason, setBanReason] = useState('');

  const [muteTarget, setMuteTarget] = useState<AdminUserItem | null>(null);
  const [muteDuration, setMuteDuration] = useState('30');
  const [muteReason, setMuteReason] = useState('');

  const [reportTarget, setReportTarget] = useState<PlayerReport | null>(null);
  const [reportStatusChoice, setReportStatusChoice] = useState<'resolved' | 'dismissed'>('resolved');
  const [reportNote, setReportNote] = useState('');

  const [issuedReset, setIssuedReset] = useState<{
    username: string;
    code: string;
    expiresMinutes: number;
  } | null>(null);

  const loadSection = useCallback(
    async (target: AdminSection) => {
      setLoading(true);
      setError(null);
      try {
        if (target === 'dashboard') {
          setDashboard(await api.getAdminDashboard());
        } else if (target === 'battle') {
          setBattleRefreshKey((k) => k + 1);
        } else if (target === 'bonuses') {
          setBonusesRefreshKey((k) => k + 1);
        } else if (
          target === 'economy' ||
          target === 'exp' ||
          target === 'vip' ||
          target === 'cosmetics'
        ) {
          setEconRefreshKey((k) => k + 1);
        } else if (target === 'users') {
          const res = await api.getAdminUsers({
            search: userSearch,
            status: userStatus,
            page: userPage,
            limit: 15,
          });
          setUsersData(res);
        } else if (target === 'games') {
          const res = await api.getAdminGames();
          setGames(res.games);
        } else if (target === 'rooms') {
          const res = await api.getAdminRooms();
          setRooms(res.rooms);
        } else if (target === 'transactions') {
          const res = await api.getAdminTransactions({
            search: txSearch,
            type: txType,
            page: txPage,
            limit: 20,
          });
          setTxData(res);
        } else if (target === 'reports') {
          const res = await api.getAdminReports();
          setReports(res.reports);
        } else if (target === 'moderation') {
          setModeration(await api.getAdminModeration());
        } else if (target === 'logs') {
          setLogs(await api.getAdminLogs(logsPage, 20));
        } else if (target === 'shop') {
          const res = await api.getAdminShop();
          setShopData(res);
          const drafts: Record<string, string> = {};
          for (const p of res.products) drafts[p.id] = String(p.priceHearts);
          setPriceDrafts(drafts);
          const themeDrafts: Record<string, string> = {};
          for (const t of res.tableThemes ?? []) themeDrafts[t.id] = String(t.priceHearts);
          setThemePriceDrafts(themeDrafts);
        } else if (target === 'referrals') {
          const res = await api.getAdminReferrals();
          setRefData(res);
          setRefRewardInput(String(res.rewardHeartsPerInvite));
        } else if (target === 'settings') {
          const res = await api.getAdminSettings();
          setSettings(res.settings);
          if (res.settings.winterTheme) {
            setWinterTheme(res.settings.winterTheme);
          }
          setEntryFeeInput(String(res.settings.entryFeeHearts));
          setNightSecInput(String(res.settings.nightDurationSec));
          setAdminTgInput(res.settings.adminTelegramUsername ? `@${res.settings.adminTelegramUsername}` : '');
        }
      } catch (err) {
        setError(err instanceof Error ? err.message : 'Ma’lumotlarni yuklab bo‘lmadi.');
      } finally {
        setLoading(false);
      }
    },
    [userSearch, userStatus, userPage, txSearch, txType, txPage, logsPage]
  );

  useEffect(() => {
    let active = true;
    api
      .getTheme()
      .then((res) => {
        if (active && res.winterTheme) {
          setWinterTheme(res.winterTheme);
        }
      })
      .catch(() => {});
    return () => {
      active = false;
    };
  }, []);

  const handleQuickSendHearts = async (e: React.FormEvent) => {
    e.preventDefault();
    const q = quickHeartQuery.trim().replace(/^@/, '');
    const amt = parseStrictInteger(quickHeartAmount);
    const reason = quickHeartReason.trim() || 'Admin bonusi';
    if (!q) {
      pushToast('Foydalanuvchi username yoki Telegram ID sini kiriting.', 'error');
      return;
    }
    if (amt === null || amt === 0) {
      pushToast('Miqdor 0 dan farqli butun son bo‘lishi kerak.', 'error');
      return;
    }
    setBusyId('quick-hearts');
    try {
      const searchRes = await api.getAdminUsers({ search: q, status: 'all', page: 1, limit: 10 });
      const exact =
        searchRes.items.find(
          (u) =>
            u.username.toLowerCase() === q.toLowerCase() ||
            (u.telegramUsername && u.telegramUsername.toLowerCase() === q.toLowerCase()) ||
            u.telegramId === q ||
            u.id === q
        ) ?? searchRes.items[0];
      if (!exact) {
        pushToast('Bunday foydalanuvchi topilmadi.', 'error');
        return;
      }
      await api.adminAdjustHearts(exact.id, amt, reason);
      pushToast(
        `${exact.displayName} (@${exact.username}) hisobiga ${amt > 0 ? `+${amt}` : amt} 🚬 yuborildi.`,
        'success'
      );
      setQuickHeartQuery('');
      void loadSection('dashboard');
    } catch (err) {
      pushToast(err instanceof Error ? err.message : 'Balans o‘zgarmadi.', 'error');
    } finally {
      setBusyId(null);
    }
  };

  const handleCreateUser = async (e: React.FormEvent) => {
    e.preventDefault();
    const parsedHearts = parseStrictInteger(newUserHearts);
    const parsedFree = parseStrictInteger(newUserFreeGames);
    const parsedRating = parseStrictInteger(newUserRating);
    if (
      parsedHearts === null ||
      parsedHearts < 0 ||
      parsedFree === null ||
      parsedFree < 0 ||
      parsedRating === null ||
      parsedRating < 0
    ) {
      pushToast('Yuraklar, bepul o‘yinlar va reyting manfiy bo‘lmagan butun son bo‘lishi kerak.', 'error');
      return;
    }
    setBusyId('user-create');
    try {
      const res = await api.adminCreateUser({
        telegramId: newUserTgId.trim(),
        displayName: newUserName.trim() || undefined,
        username: newUserUsername.trim() || undefined,
        role: newUserRole,
        hearts: parsedHearts,
        freeGamesLeft: parsedFree,
        rating: parsedRating,
      });
      pushToast(
        res.created
          ? `Yangi hisob yaratildi (@${res.user.username}).`
          : `Mavjud hisob yangilandi (@${res.user.username}).`,
        'success'
      );
      setCreateUserOpen(false);
      setNewUserTgId('');
      setNewUserName('');
      setNewUserUsername('');
      setNewUserRole('user');
      void loadSection('users');
    } catch (err) {
      pushToast(err instanceof Error ? err.message : 'Hisob yaratilmadi.', 'error');
    } finally {
      setBusyId(null);
    }
  };

  const handleUpdateUser = async (e: React.FormEvent) => {
    e.preventDefault();
    if (!editUserTarget) return;
    const parsedHearts = parseStrictInteger(editUserHearts);
    const parsedFree = parseStrictInteger(editUserFreeGames);
    const parsedRating = parseStrictInteger(editUserRating);
    if (
      parsedHearts === null ||
      parsedHearts < 0 ||
      parsedFree === null ||
      parsedFree < 0 ||
      parsedRating === null ||
      parsedRating < 0
    ) {
      pushToast('Yuraklar, bepul o‘yinlar va reyting manfiy bo‘lmagan butun son bo‘lishi kerak.', 'error');
      return;
    }
    setBusyId(`user-edit-${editUserTarget.id}`);
    try {
      await api.adminUpdateUser(editUserTarget.id, {
        displayName: editUserName.trim(),
        username: editUserUsername.trim(),
        role: editUserRole,
        hearts: parsedHearts,
        freeGamesLeft: parsedFree,
        rating: parsedRating,
        ...(usersData.canViewTelegramPii ? { telegramId: editUserTgId.trim() || null } : {}),
      });
      pushToast('Foydalanuvchi ma’lumotlari saqlandi.', 'success');
      setEditUserTarget(null);
      void loadSection('users');
    } catch (err) {
      pushToast(err instanceof Error ? err.message : 'Yangilab bo‘lmadi.', 'error');
    } finally {
      setBusyId(null);
    }
  };

  const handleConfirmDeleteUser = async () => {
    if (!deleteUserTarget) return;
    setBusyId(`user-del-${deleteUserTarget.id}`);
    try {
      await api.adminDeleteUser(deleteUserTarget.id);
      pushToast(`@${deleteUserTarget.username} hisobi o‘chirildi.`, 'info');
      setDeleteUserTarget(null);
      void loadSection('users');
    } catch (err) {
      pushToast(err instanceof Error ? err.message : 'O‘chirib bo‘lmadi.', 'error');
    } finally {
      setBusyId(null);
    }
  };

  const handleCreateRoom = async (e: React.FormEvent) => {
    e.preventDefault();
    const maxP = parseStrictInteger(newRoomMaxPlayers);
    if (maxP === null || maxP < 6 || maxP > 12) {
      pushToast('Maksimal o‘yinchilar soni 6 dan 12 gacha butun son bo‘lishi kerak.', 'error');
      return;
    }
    setBusyId('room-create');
    try {
      await api.adminCreateRoom({
        name: newRoomName.trim(),
        maxPlayers: maxP,
        roomType: newRoomType,
        isPermanent: newRoomPermanent,
      });
      setNewRoomName('');
      pushToast('Yangi xona yaratildi.', 'success');
      void loadSection('rooms');
    } catch (err) {
      pushToast(err instanceof Error ? err.message : 'Xona yaratilmadi.', 'error');
    } finally {
      setBusyId(null);
    }
  };

  const handleUpdateRoom = async (e: React.FormEvent) => {
    e.preventDefault();
    if (!editRoomTarget) return;
    const maxP = parseStrictInteger(editRoomMaxPlayers);
    if (maxP === null || maxP < 6 || maxP > 12) {
      pushToast('Maksimal o‘yinchilar soni 6 dan 12 gacha butun son bo‘lishi kerak.', 'error');
      return;
    }
    setBusyId(`room-edit-${editRoomTarget.id}`);
    try {
      await api.adminUpdateRoom(editRoomTarget.id, {
        name: editRoomName.trim(),
        maxPlayers: maxP,
        isPrivate: editRoomPrivate,
      });
      pushToast('Xona parametrlari yangilandi.', 'success');
      setEditRoomTarget(null);
      void loadSection('rooms');
    } catch (err) {
      pushToast(err instanceof Error ? err.message : 'Xona yangilanmadi.', 'error');
    } finally {
      setBusyId(null);
    }
  };

  const handleCreateProduct = async (e: React.FormEvent) => {
    e.preventDefault();
    const price = parseStrictInteger(newProdPrice);
    if (price === null || price < 0 || price > 100000) {
      pushToast('Mahsulot narxi 0 dan 100 000 gacha butun son bo‘lishi kerak.', 'error');
      return;
    }
    setBusyId('shop-create');
    try {
      await api.adminCreateShopProduct({
        slug: newProdSlug.trim(),
        name: newProdName.trim(),
        description: newProdDesc.trim(),
        itemType: newProdType,
        priceHearts: price,
        isActive: true,
      });
      setNewProdSlug('');
      setNewProdName('');
      setNewProdDesc('');
      pushToast('Yangi mahsulot qo‘shildi.', 'success');
      void loadSection('shop');
    } catch (err) {
      pushToast(err instanceof Error ? err.message : 'Mahsulot qo‘shilmadi.', 'error');
    } finally {
      setBusyId(null);
    }
  };

  const handleUpdateProduct = async (
    productId: string,
    payload: { name?: string; description?: string; priceHearts?: number; isActive?: boolean }
  ) => {
    setBusyId(productId);
    try {
      await api.adminUpdateShopProduct(productId, payload);
      pushToast('Mahsulot yangilandi.', 'success');
      setEditProductTarget(null);
      void loadSection('shop');
    } catch (err) {
      pushToast(err instanceof Error ? err.message : 'Yangilab bo‘lmadi.', 'error');
    } finally {
      setBusyId(null);
    }
  };

  const handleSaveProductPrice = async (prod: ShopProduct) => {
    const raw = priceDrafts[prod.id] ?? String(prod.priceHearts);
    const parsedPrice = parseStrictInteger(raw);
    if (parsedPrice === null || parsedPrice < 0 || parsedPrice > 100000) {
      pushToast('Mahsulot narxi 0 dan 100 000 gacha butun son bo‘lishi kerak.', 'error');
      return;
    }
    await handleUpdateProduct(prod.id, { priceHearts: parsedPrice });
  };

  const handleDeleteProduct = async (productId: string) => {
    setBusyId(`prod-del-${productId}`);
    try {
      await api.adminDeleteShopProduct(productId);
      pushToast('Mahsulot o‘chirildi.', 'info');
      void loadSection('shop');
    } catch (err) {
      pushToast(err instanceof Error ? err.message : 'Mahsulotni o‘chirib bo‘lmadi.', 'error');
    } finally {
      setBusyId(null);
    }
  };

  const handleCreateHeartPackage = async (e: React.FormEvent) => {
    e.preventDefault();
    const heartsAmt = parseStrictInteger(newPkgHearts);
    const uzsAmt = parseStrictInteger(newPkgUzs);
    const starsAmt = parseStrictInteger(newPkgStars);
    if (heartsAmt === null || heartsAmt < 1 || uzsAmt === null || uzsAmt < 0 || starsAmt === null || starsAmt < 1) {
      pushToast('Yurak miqdori, so‘m va Stars narxlari to‘g‘ri butun son bo‘lishi kerak.', 'error');
      return;
    }
    setBusyId('pkg-create');
    try {
      await api.adminCreateHeartPackage({
        title: newPkgTitle.trim(),
        heartsAmount: heartsAmt,
        uzsPrice: uzsAmt,
        starsPrice: starsAmt,
        bonusLabel: newPkgBonus.trim() || null,
        isActive: true,
      });
      setNewPkgTitle('');
      setNewPkgBonus('');
      pushToast('Yangi yurak to‘plami qo‘shildi.', 'success');
      void loadSection('shop');
    } catch (err) {
      pushToast(err instanceof Error ? err.message : 'Paket qo‘shilmadi.', 'error');
    } finally {
      setBusyId(null);
    }
  };

  const handleUpdateHeartPackage = async (e: React.FormEvent) => {
    e.preventDefault();
    if (!editPackageTarget) return;
    const heartsAmt = parseStrictInteger(editPkgHearts);
    const uzsAmt = parseStrictInteger(editPkgUzs);
    const starsAmt = parseStrictInteger(editPkgStars);
    if (heartsAmt === null || heartsAmt < 1 || uzsAmt === null || uzsAmt < 0 || starsAmt === null || starsAmt < 1) {
      pushToast('Yurak miqdori, so‘m va Stars narxlari to‘g‘ri butun son bo‘lishi kerak.', 'error');
      return;
    }
    setBusyId(`pkg-edit-${editPackageTarget.id}`);
    try {
      await api.adminUpdateHeartPackage(editPackageTarget.id, {
        title: editPkgTitle.trim(),
        heartsAmount: heartsAmt,
        uzsPrice: uzsAmt,
        starsPrice: starsAmt,
        bonusLabel: editPkgBonus.trim() || null,
        isActive: editPkgActive,
      });
      pushToast('Yurak to‘plami yangilandi.', 'success');
      setEditPackageTarget(null);
      void loadSection('shop');
    } catch (err) {
      pushToast(err instanceof Error ? err.message : 'Paket yangilanmadi.', 'error');
    } finally {
      setBusyId(null);
    }
  };

  const handleToggleHeartPackage = async (pkg: HeartPackage) => {
    setBusyId(`pkg-tog-${pkg.id}`);
    try {
      await api.adminUpdateHeartPackage(pkg.id, { isActive: !pkg.isActive });
      pushToast(pkg.isActive ? 'Paket faolsizlantirildi.' : 'Paket faollashtirildi.', 'info');
      void loadSection('shop');
    } catch (err) {
      pushToast(err instanceof Error ? err.message : 'Holat o‘zgarmadi.', 'error');
    } finally {
      setBusyId(null);
    }
  };

  const handleDeleteHeartPackage = async (packageId: string) => {
    setBusyId(`pkg-del-${packageId}`);
    try {
      await api.adminDeleteHeartPackage(packageId);
      pushToast('Yurak to‘plami o‘chirildi.', 'info');
      void loadSection('shop');
    } catch (err) {
      pushToast(err instanceof Error ? err.message : 'Paketni o‘chirib bo‘lmadi.', 'error');
    } finally {
      setBusyId(null);
    }
  };

  const handleSaveThemePrice = async (theme: TableThemeDefinition) => {
    const val = parseStrictInteger(themePriceDrafts[theme.id] ?? String(theme.priceHearts));
    if (val === null || val < 0 || val > 100000) {
      pushToast('Stol foni narxi 0 dan 100 000 gacha butun son bo‘lishi kerak.', 'error');
      return;
    }
    setBusyId(`theme-${theme.id}`);
    try {
      await api.adminUpdateTableTheme(theme.id, { priceHearts: val });
      pushToast(`«${theme.name}» narxi saqlandi.`, 'success');
      void loadSection('shop');
    } catch (err) {
      pushToast(err instanceof Error ? err.message : 'Stol foni yangilanmadi.', 'error');
    } finally {
      setBusyId(null);
    }
  };

  const handleUpdateThemeModal = async (e: React.FormEvent) => {
    e.preventDefault();
    if (!editThemeTarget) return;
    const val = parseStrictInteger(editThemePrice);
    if (val === null || val < 0 || val > 100000) {
      pushToast('Stol foni narxi 0 dan 100 000 gacha butun son bo‘lishi kerak.', 'error');
      return;
    }
    setBusyId(`theme-edit-${editThemeTarget.id}`);
    try {
      await api.adminUpdateTableTheme(editThemeTarget.id, {
        name: editThemeName.trim(),
        description: editThemeDesc.trim(),
        priceHearts: val,
      });
      pushToast('Stol foni yangilandi.', 'success');
      setEditThemeTarget(null);
      void loadSection('shop');
    } catch (err) {
      pushToast(err instanceof Error ? err.message : 'Stol foni yangilanmadi.', 'error');
    } finally {
      setBusyId(null);
    }
  };

  const handleDeleteReport = async (reportId: string) => {
    setBusyId(`rep-del-${reportId}`);
    try {
      await api.adminDeleteReport(reportId);
      pushToast('Shikoyat o‘chirildi.', 'info');
      void loadSection('reports');
    } catch (err) {
      pushToast(err instanceof Error ? err.message : 'Shikoyat o‘chirilmadi.', 'error');
    } finally {
      setBusyId(null);
    }
  };

  const handleDeleteMatchLog = async (matchId: string) => {
    setBusyId(`match-del-${matchId}`);
    try {
      await api.adminDeleteMatchLog(matchId);
      pushToast('O‘yin tarixi yozuvi o‘chirildi.', 'info');
      void loadSection('logs');
    } catch (err) {
      pushToast(err instanceof Error ? err.message : 'Yozuv o‘chirilmadi.', 'error');
    } finally {
      setBusyId(null);
    }
  };

  const handleReviewHeartOrder = async (orderId: string, action: 'approve' | 'reject') => {
    setBusyId(`order-${orderId}`);
    try {
      await api.adminReviewHeartOrder(orderId, { action });
      pushToast(
        action === 'approve'
          ? 'Yurak buyurtmasi tasdiqlandi va balansga qo‘shildi.'
          : 'Yurak buyurtmasi rad etildi.',
        action === 'approve' ? 'success' : 'info'
      );
      void loadSection('shop');
    } catch (err) {
      pushToast(err instanceof Error ? err.message : 'Buyurtmani ko‘rib chiqib bo‘lmadi.', 'error');
    } finally {
      setBusyId(null);
    }
  };

  const handleSaveReferralReward = async (e: React.FormEvent) => {
    e.preventDefault();
    const val = parseStrictInteger(refRewardInput);
    if (val === null || val < 0 || val > 1000) {
      pushToast('Taklif mukofoti 0 dan 1000 🚬 gacha butun son bo‘lishi kerak.', 'error');
      return;
    }
    setBusyId('ref-reward');
    try {
      await api.adminUpdateReferralReward(val);
      pushToast(`Taklif mukofoti ${val} 🚬 ga o‘zgartirildi.`, 'success');
      void loadSection('referrals');
    } catch (err) {
      pushToast(err instanceof Error ? err.message : 'Mukofot saqlanmadi.', 'error');
    } finally {
      setBusyId(null);
    }
  };

  useEffect(() => {
    void loadSection(section);
  }, [section, loadSection]);

  const handleHeartsSubmit = async (e: React.FormEvent) => {
    e.preventDefault();
    if (!heartsTarget) return;
    const amt = parseStrictInteger(heartsAmount);
    if (amt === null || amt === 0) {
      pushToast('Miqdor 0 dan farqli butun son bo‘lishi kerak.', 'error');
      return;
    }
    if (heartsReason.trim().length < 2) {
      pushToast('Sabab kamida 2 ta belgidan iborat bo‘lsin.', 'error');
      return;
    }
    setBusyId(heartsTarget.id);
    try {
      await api.adminAdjustHearts(heartsTarget.id, amt, heartsReason.trim());
      pushToast(`Balans ${amt > 0 ? `+${amt}` : amt} 🚬 ga yangilandi.`, 'success');
      setHeartsTarget(null);
      setHeartsReason('');
      void loadSection(section);
    } catch (err) {
      pushToast(err instanceof Error ? err.message : 'Balans o‘zgarmadi.', 'error');
    } finally {
      setBusyId(null);
    }
  };

  const handleBanSubmit = async (e: React.FormEvent) => {
    e.preventDefault();
    if (!banTarget) return;
    setBusyId(banTarget.id);
    try {
      const dur = Number(banDuration);
      await api.adminSetBan(banTarget.id, {
        isBanned: true,
        durationMinutes: dur > 0 ? dur : null,
        reason: banReason.trim() || 'Qoidabuzarlik',
      });
      pushToast(`${banTarget.username} bloklandi.`, 'info');
      setBanTarget(null);
      setBanReason('');
      void loadSection(section);
    } catch (err) {
      pushToast(err instanceof Error ? err.message : 'Bloklash bajarilmadi.', 'error');
    } finally {
      setBusyId(null);
    }
  };

  const handleUnban = async (userId: string) => {
    setBusyId(userId);
    try {
      await api.adminSetBan(userId, { isBanned: false });
      pushToast('Blok bekor qilindi.', 'success');
      void loadSection(section);
    } catch (err) {
      pushToast(err instanceof Error ? err.message : 'Xatolik yuz berdi.', 'error');
    } finally {
      setBusyId(null);
    }
  };

  const handleMuteSubmit = async (e: React.FormEvent) => {
    e.preventDefault();
    if (!muteTarget) return;
    setBusyId(muteTarget.id);
    try {
      const mins = Math.max(5, Math.trunc(Number(muteDuration) || 30));
      await api.adminMuteUser(muteTarget.id, mins, muteReason.trim() || 'Suhbat qoidabuzarligi');
      pushToast(`${muteTarget.username} ${mins} daqiqaga cheklandi.`, 'info');
      setMuteTarget(null);
      setMuteReason('');
      void loadSection(section);
    } catch (err) {
      pushToast(err instanceof Error ? err.message : 'Mute qo‘yilmadi.', 'error');
    } finally {
      setBusyId(null);
    }
  };

  const handleUnmute = async (userId: string) => {
    setBusyId(userId);
    try {
      await api.adminMuteUser(userId, 0);
      pushToast('Chat cheklovi olib tashlandi.', 'success');
      void loadSection(section);
    } catch (err) {
      pushToast(err instanceof Error ? err.message : 'Xatolik yuz berdi.', 'error');
    } finally {
      setBusyId(null);
    }
  };

  const handleIssueResetCode = async (userId: string) => {
    setBusyId(userId);
    try {
      const res = await api.adminIssueResetCode(userId);
      setIssuedReset(res);
    } catch (err) {
      pushToast(err instanceof Error ? err.message : 'Kod yaratilmadi.', 'error');
    } finally {
      setBusyId(null);
    }
  };

  const handleCloseRoom = async (roomId: string) => {
    setBusyId(roomId);
    try {
      await api.adminCloseRoom(roomId);
      pushToast('Xona yopildi / tozalandi.', 'info');
      void loadSection(section);
    } catch (err) {
      pushToast(err instanceof Error ? err.message : 'Xona yopilmadi.', 'error');
    } finally {
      setBusyId(null);
    }
  };

  const handleReportSubmit = async (e: React.FormEvent) => {
    e.preventDefault();
    if (!reportTarget) return;
    setBusyId(reportTarget.id);
    try {
      await api.adminResolveReport(
        reportTarget.id,
        reportStatusChoice,
        reportNote.trim() || (reportStatusChoice === 'resolved' ? 'Ko‘rib chiqildi' : 'Rad etildi')
      );
      pushToast('Shikoyat holati yangilandi.', 'success');
      setReportTarget(null);
      setReportNote('');
      void loadSection(section);
    } catch (err) {
      pushToast(err instanceof Error ? err.message : 'Amal bajarilmadi.', 'error');
    } finally {
      setBusyId(null);
    }
  };

  const handleSaveSettings = async (e: React.FormEvent) => {
    e.preventDefault();
    const entryFee = parseStrictInteger(entryFeeInput);
    const nightSec = parseStrictInteger(nightSecInput);
    if (entryFee === null || entryFee < 0 || entryFee > 500) {
      pushToast('Kirish narxi 0 dan 500 yurakkacha butun son bo‘lishi kerak.', 'error');
      return;
    }
    if (nightSec === null || nightSec < 20 || nightSec > 180) {
      pushToast('Tun davomiyligi 20 dan 180 soniyagacha butun son bo‘lishi kerak.', 'error');
      return;
    }
    setBusyId('settings');
    try {
      const res = await api.updateAdminSettings({
        entryFeeHearts: entryFee,
        nightDurationSec: nightSec,
        adminTelegramUsername: adminTgInput.trim() || null,
      });
      setSettings(res.settings);
      if (res.settings.winterTheme) {
        setWinterTheme(res.settings.winterTheme);
        onWinterThemeChanged?.(res.settings.winterTheme);
      }
      setAdminTgInput(res.settings.adminTelegramUsername ? `@${res.settings.adminTelegramUsername}` : '');
      pushToast('Sozlamalar muvaffaqiyatli saqlandi.', 'success');
    } catch (err) {
      pushToast(err instanceof Error ? err.message : 'Sozlamalar saqlanmadi.', 'error');
    } finally {
      setBusyId(null);
    }
  };

  const handleUpdateWinterTheme = async (patch: Partial<WinterThemeSettings>) => {
    setBusyId('winter-theme');
    try {
      const res = await api.updateAdminTheme(patch);
      setWinterTheme(res.winterTheme);
      setSettings((prev) => (prev ? { ...prev, winterTheme: res.winterTheme } : prev));
      onWinterThemeChanged?.(res.winterTheme);
      pushToast(
        patch.enabled !== undefined
          ? res.winterTheme.enabled
            ? 'Qishki rejim yoqildi.'
            : 'Qishki rejim o‘chirildi.'
          : 'Qishki rejim sozlamalari yangilandi.',
        'success'
      );
    } catch (err) {
      pushToast(err instanceof Error ? err.message : 'Qishki rejim yangilanmadi.', 'error');
    } finally {
      setBusyId(null);
    }
  };

  const selectSection = (next: AdminSection) => {
    setSection(next);
    setMobileMenuOpen(false);
  };

  const activeNavMeta = NAV_ITEMS.find((n) => n.id === section) ?? NAV_ITEMS[0];

  const renderSidebarContent = () => (
    <div className="flex flex-col h-full">
      <div className="px-4 py-5 border-b border-[#D5AF65]/20 flex items-center justify-between">
        <div>
          <p className="text-[10px] uppercase tracking-[0.2em] text-[#D5AF65]">Boshqaruv</p>
          <h2 className="font-display text-2xl font-bold text-[#E6C785] leading-tight">
            Admin Panel
          </h2>
        </div>
        <button
          type="button"
          onClick={() => setMobileMenuOpen(false)}
          aria-label="Menyuni yopish"
          className="lg:hidden p-1.5 rounded-lg text-[#9299A6] hover:text-[#F3F4F6]"
        >
          <X className="w-5 h-5" />
        </button>
      </div>

      <nav className="flex-1 overflow-y-auto noir-scrollbar p-3 space-y-1">
        {NAV_ITEMS.map((item) => {
          const Icon = item.icon;
          const active = section === item.id;
          return (
            <button
              key={item.id}
              type="button"
              onClick={() => selectSection(item.id)}
              className={`w-full flex items-center gap-2.5 px-3 py-2.5 rounded-xl text-left text-xs font-medium transition-colors ${
                active
                  ? 'bg-[#D5AF65]/20 text-[#E6C785] border border-[#D5AF65]/45'
                  : 'text-[#9299A6] hover:text-[#F3F4F6] hover:bg-[#1B202B]/80 border border-transparent'
              }`}
            >
              <Icon className="w-4 h-4 shrink-0" />
              <span className="truncate">{item.label}</span>
              {item.id === 'reports' && dashboard && dashboard.stats.openReports > 0 && (
                <span className="ml-auto px-1.5 py-0.5 rounded bg-[#B52B35] text-[#F3F4F6] text-[10px] font-mono-num">
                  {dashboard.stats.openReports}
                </span>
              )}
              {item.id === 'settings' && (
                <span
                  className={`ml-auto px-1.5 py-0.5 rounded text-[10px] font-semibold inline-flex items-center gap-0.5 ${
                    winterTheme.enabled
                      ? 'bg-sky-500/25 text-sky-200 border border-sky-300/40'
                      : 'bg-[#090B10]/70 text-[#9299A6] border border-[#D5AF65]/20'
                  }`}
                  title="Qishki rejim sozlamalari"
                >
                  <Snowflake className="w-2.5 h-2.5" />
                  {winterTheme.enabled ? 'ON' : 'OFF'}
                </span>
              )}
            </button>
          );
        })}
      </nav>
    </div>
  );

  return (
    <div className="admin-winter-shell min-h-[calc(100vh-65px)] bg-[#090B10] text-[#F3F4F6] flex relative">
      {/* Desktop Sidebar */}
      <aside className="admin-winter-sidebar hidden lg:block w-64 shrink-0 bg-[#101827] border-r border-[#D5AF65]/20 sticky top-[61px] h-[calc(100vh-61px)]">
        {renderSidebarContent()}
      </aside>

      {/* Mobile Drawer */}
      {mobileMenuOpen && (
        <div className="fixed inset-0 z-50 lg:hidden flex">
          <div
            className="fixed inset-0 bg-black/70 backdrop-blur-xs"
            onClick={() => setMobileMenuOpen(false)}
          />
          <aside className="admin-winter-sidebar relative z-10 w-72 max-w-[85vw] bg-[#101827] border-r border-[#D5AF65]/30 h-full shadow-2xl">
            {renderSidebarContent()}
          </aside>
        </div>
      )}

      {/* Main Content */}
      <main className="flex-1 min-w-0 p-4 sm:p-6 lg:p-8 space-y-6 max-w-7xl mx-auto w-full">
        {/* Top bar */}
        <div className="flex flex-wrap items-center justify-between gap-3">
          <div className="flex items-center gap-3 min-w-0">
            <button
              type="button"
              onClick={() => setMobileMenuOpen(true)}
              aria-label="Bo‘limlar menyusi"
              className="lg:hidden p-2 rounded-lg border border-[#D5AF65]/35 bg-[#101827] text-[#E6C785]"
            >
              <Menu className="w-5 h-5" />
            </button>
            <div className="min-w-0">
              <h1 className="font-display text-2xl sm:text-3xl font-bold text-[#E6C785] truncate">
                {activeNavMeta.label}
              </h1>
              <p className="text-xs text-[#9299A6]">
                Qora Shahar · Haqiqiy server va SQLite ma’lumotlari
              </p>
            </div>
          </div>

          <div className="flex items-center gap-2">
            <button
              type="button"
              onClick={() => selectSection('settings')}
              className={`inline-flex items-center gap-1.5 px-3 py-2 rounded-lg border text-xs font-semibold transition-colors ${
                winterTheme.enabled
                  ? 'border-sky-300/60 bg-sky-500/20 text-sky-100 hover:bg-sky-500/30'
                  : 'border-[#D5AF65]/35 bg-[#101827] text-[#9299A6] hover:text-[#E6C785]'
              }`}
              title="Qishki rejim sozlamalariga o‘tish"
            >
              <Snowflake className="w-3.5 h-3.5" />
              <span>Qishki: {winterTheme.enabled ? 'ON' : 'OFF'}</span>
            </button>
            <button
              type="button"
              onClick={() => void loadSection(section)}
              disabled={loading}
              className="inline-flex items-center gap-1.5 px-3.5 py-2 rounded-lg border border-[#D5AF65]/40 bg-[#101827] text-xs font-semibold text-[#E6C785] hover:bg-[#D5AF65]/15 disabled:opacity-50"
            >
              <RefreshCw className={`w-3.5 h-3.5 ${loading ? 'animate-spin' : ''}`} />
              Yangilash
            </button>
          </div>
        </div>

        {/* Error banner */}
        {error && (
          <div className="rounded-xl border border-[#B93838]/60 bg-[#2A1010]/70 px-4 py-3 text-xs text-[#FCA5A5] flex items-center justify-between gap-3">
            <span>{error}</span>
            <button
              type="button"
              onClick={() => void loadSection(section)}
              className="px-3 py-1 rounded border border-[#FCA5A5]/40 hover:bg-[#B52B35]/40 shrink-0"
            >
              Qayta urinish
            </button>
          </div>
        )}

        {/* Loading skeleton */}
        {loading &&
          ((section === 'dashboard' && !dashboard) ||
            (section === 'users' && usersData.items.length === 0) ||
            (section === 'settings' && !settings)) && (
            <div className="space-y-4">
              <div className="grid grid-cols-2 md:grid-cols-4 gap-3">
                <SkeletonBlock className="h-20" />
                <SkeletonBlock className="h-20" />
                <SkeletonBlock className="h-20" />
                <SkeletonBlock className="h-20" />
              </div>
              <SkeletonBlock className="h-64" />
            </div>
          )}

        {/* 1. DASHBOARD */}
        {section === 'dashboard' && dashboard && (
          <div className="space-y-6">
            <section className="grid grid-cols-2 md:grid-cols-4 gap-3.5">
              {[
                { label: 'Jami foydalanuvchilar', value: dashboard.stats.totalUsers, accent: 'text-[#E6C785]' },
                { label: 'Hozir onlayn', value: dashboard.stats.onlineUsers, accent: 'text-emerald-300' },
                { label: 'Faol xonalar', value: dashboard.stats.activeRooms, accent: 'text-[#F3F4F6]' },
                { label: 'Davom etayotgan o‘yinlar', value: dashboard.stats.activeGames, accent: 'text-[#E6C785]' },
                { label: 'Bugungi partiyalar', value: dashboard.stats.todayMatches, accent: 'text-[#F3F4F6]' },
                { label: 'Balans aylanmasi', value: `${dashboard.stats.totalHeartsVolume} 🚬`, accent: 'text-[#D5AF65]' },
                { label: 'Bugungi yangi a’zolar', value: dashboard.stats.newUsersToday, accent: 'text-emerald-300' },
                { label: 'Ochiq shikoyatlar', value: dashboard.stats.openReports, accent: 'text-[#FCA5A5]' },
              ].map((kpi) => (
                <div key={kpi.label} className="luxury-card rounded-2xl p-4 space-y-1">
                  <p className="text-[11px] text-[#9299A6]">{kpi.label}</p>
                  <p className={`font-mono-num text-2xl font-bold ${kpi.accent}`}>{kpi.value}</p>
                </div>
              ))}
            </section>

            <section className="grid grid-cols-1 xl:grid-cols-2 gap-5">
              <MiniBarChart
                title="So‘nggi 7 kun faolligi"
                subtitle="Kunlik yakunlangan partiyalar va yangi foydalanuvchilar"
                points={dashboard.dailyChart}
              />
              <MiniBarChart
                title="So‘nggi 4 hafta dinamikasi"
                subtitle="Haftalik o‘yinlar va ro‘yxatdan o‘tishlar"
                points={dashboard.weeklyChart}
              />
            </section>

            {/* Quick Send Hearts + Bot shortcut */}
            <section className="grid grid-cols-1 xl:grid-cols-3 gap-5">
              <form
                onSubmit={handleQuickSendHearts}
                className="xl:col-span-2 luxury-card rounded-2xl p-5 space-y-3 text-xs"
              >
                <div className="flex items-center justify-between gap-2">
                  <div className="flex items-center gap-2">
                    <span aria-hidden="true">🚬</span>
                    <h3 className="font-display text-xl font-bold text-[#E6C785]">
                      Tezkor 🚬 yuborish
                    </h3>
                  </div>
                  <span className="text-[11px] text-[#9299A6]">
                    Username yoki Telegram ID bo‘yicha (+ qo‘shish / - ayirish)
                  </span>
                </div>
                <div className="grid grid-cols-1 sm:grid-cols-4 gap-2.5">
                  <input
                    type="text"
                    required
                    value={quickHeartQuery}
                    onChange={(e) => setQuickHeartQuery(e.target.value)}
                    placeholder="@username yoki Telegram ID"
                    aria-label="Foydalanuvchi username yoki Telegram ID"
                    className="sm:col-span-2 px-3 py-2 rounded-lg bg-[#090B10] border border-[#D5AF65]/30 text-[#F3F4F6]"
                  />
                  <input
                    type="number"
                    required
                    value={quickHeartAmount}
                    onChange={(e) => setQuickHeartAmount(e.target.value)}
                    placeholder="+50"
                    aria-label="Yuraklar miqdori"
                    className="px-3 py-2 rounded-lg bg-[#090B10] border border-[#D5AF65]/30 font-mono-num text-[#F3F4F6]"
                  />
                  <input
                    type="text"
                    minLength={2}
                    maxLength={120}
                    value={quickHeartReason}
                    onChange={(e) => setQuickHeartReason(e.target.value)}
                    placeholder="Sabab..."
                    aria-label="Yuborish sababi"
                    className="px-3 py-2 rounded-lg bg-[#090B10] border border-[#D5AF65]/30 text-[#F3F4F6]"
                  />
                </div>
                <div className="flex justify-end">
                  <button
                    type="submit"
                    disabled={busyId === 'quick-hearts'}
                    className="inline-flex items-center gap-1.5 px-4 py-2 rounded-lg brass-btn font-semibold disabled:opacity-50"
                  >
                    <Send className="w-3.5 h-3.5" />
                    Yuborish
                  </button>
                </div>
              </form>

              <div className="luxury-card rounded-2xl p-5 flex flex-col justify-between gap-3 text-xs">
                <div className="space-y-1.5">
                  <div className="flex items-center gap-2">
                    <Bot className="w-4 h-4 text-[#E6C785]" />
                    <h3 className="font-display text-xl font-bold text-[#E6C785]">
                      Bot va Yangiliklar
                    </h3>
                  </div>
                  <p className="text-[#9299A6] leading-relaxed">
                    Bot tugmalari, yangiliklar kanali havolasi, admin Telegram IDlari va barcha foydalanuvchilarga xabar yuborishni boshqaring.
                  </p>
                </div>
                <button
                  type="button"
                  onClick={() => selectSection('bot')}
                  className="px-4 py-2 rounded-lg border border-[#D5AF65]/45 text-[#E6C785] hover:bg-[#D5AF65]/15 font-semibold text-center"
                >
                  Bot boshqaruvini ochish →
                </button>
              </div>
            </section>

            <section className="grid grid-cols-1 xl:grid-cols-2 gap-5">
              <div className="luxury-card rounded-2xl p-5 space-y-3">
                <div className="flex items-center justify-between">
                  <h3 className="font-display text-xl font-bold text-[#E6C785]">Faol xonalar</h3>
                  <button
                    type="button"
                    onClick={() => selectSection('rooms')}
                    className="text-[11px] text-[#D5AF65] hover:underline"
                  >
                    Barchasi
                  </button>
                </div>
                {dashboard.activeRooms.length === 0 ? (
                  <p className="text-xs text-[#9299A6] py-4">Hozircha faol xona yo‘q.</p>
                ) : (
                  <div className="divide-y divide-[#D5AF65]/10">
                    {dashboard.activeRooms.slice(0, 6).map((r) => (
                      <div key={r.id} className="py-2.5 flex items-center justify-between gap-2 text-xs">
                        <div className="min-w-0">
                          <p className="font-semibold text-[#F3F4F6] truncate">
                            {r.name} {r.roomType === 'private' ? '(Shaxsiy)' : '(Random)'}
                          </p>
                          <p className="text-[11px] text-[#9299A6]">
                            {r.playerCount}/{r.maxPlayers} o‘yinchi · {phaseLabel(r.phase)}
                          </p>
                        </div>
                        {onSpectateRoom && r.phase !== 'lobby' && r.phase !== 'countdown' && (
                          <button
                            type="button"
                            onClick={() => onSpectateRoom(r.id)}
                            className="px-2.5 py-1 rounded border border-[#D5AF65]/45 text-[#E6C785] hover:bg-[#D5AF65]/15 text-[11px] shrink-0"
                          >
                            Kuzatish
                          </button>
                        )}
                      </div>
                    ))}
                  </div>
                )}
              </div>

              <div className="luxury-card rounded-2xl p-5 space-y-3">
                <div className="flex items-center justify-between">
                  <h3 className="font-display text-xl font-bold text-[#E6C785]">So‘nggi admin amallari</h3>
                  <button
                    type="button"
                    onClick={() => selectSection('logs')}
                    className="text-[11px] text-[#D5AF65] hover:underline"
                  >
                    Jurnal
                  </button>
                </div>
                {dashboard.recentAuditLogs.length === 0 ? (
                  <p className="text-xs text-[#9299A6] py-4">Hali audit yozuvlari yo‘q.</p>
                ) : (
                  <div className="divide-y divide-[#D5AF65]/10">
                    {dashboard.recentAuditLogs.slice(0, 6).map((log) => (
                      <div key={log.id} className="py-2 text-xs space-y-0.5">
                        <p className="text-[#E6C785] font-semibold">
                          {log.adminUsername} · {log.action}
                        </p>
                        <p className="text-[#F3F4F6]/85">{log.details}</p>
                        <p className="text-[10px] font-mono-num text-[#9299A6]">
                          {new Date(log.createdAt).toLocaleString('uz-UZ')}
                        </p>
                      </div>
                    ))}
                  </div>
                )}
              </div>
            </section>
          </div>
        )}

        {/* 1A. LIVE BATTLE */}
        {section === 'battle' && (
          <AdminBattleSection
            refreshKey={battleRefreshKey}
            onSettingsChanged={onBattleSettingsChanged}
          />
        )}

        {/* 1A-ECO. HEART ECONOMY / EXP / VIP / COSMETICS */}
        {(section === 'economy' ||
          section === 'exp' ||
          section === 'vip' ||
          section === 'cosmetics') && (
          <AdminEconomyVipSection mode={section} refreshKey={econRefreshKey} />
        )}

        {/* 1B. BONUSLAR BOSHQARUVI */}
        {section === 'bonuses' && <AdminBonusesSection refreshKey={bonusesRefreshKey} />}

        {/* 1B. BOT VA YANGILIKLAR */}
        {section === 'bot' && <AdminBotNewsSection />}

        {/* 2. USERS */}
        {section === 'users' && (
          <div className="space-y-4">
            <div className="luxury-card rounded-2xl p-4 flex flex-col sm:flex-row gap-3">
              <div className="relative flex-1">
                <Search className="w-4 h-4 text-[#9299A6] absolute left-3 top-1/2 -translate-y-1/2" />
                <input
                  type="text"
                  value={userSearch}
                  onChange={(e) => {
                    setUserSearch(e.target.value);
                    setUserPage(1);
                  }}
                  placeholder={
                    usersData.canViewTelegramPii
                      ? 'Username, ism, email yoki Telegram ID...'
                      : 'Username, ism yoki email...'
                  }
                  className="w-full pl-9 pr-3 py-2 rounded-lg bg-[#090B10] border border-[#D5AF65]/30 text-xs text-[#F3F4F6] focus:outline-none focus:border-[#E6C785]"
                />
              </div>
              <select
                value={userStatus}
                onChange={(e) => {
                  setUserStatus(e.target.value as typeof userStatus);
                  setUserPage(1);
                }}
                className="px-3 py-2 rounded-lg bg-[#090B10] border border-[#D5AF65]/30 text-xs text-[#F3F4F6]"
              >
                <option value="all">Barchasi ({usersData.total})</option>
                <option value="active">Faol</option>
                <option value="banned">Bloklangan</option>
                <option value="muted">Mute faol</option>
                <option value="admin">Administratorlar</option>
              </select>
              <button
                type="button"
                onClick={() => setCreateUserOpen(true)}
                className="inline-flex items-center justify-center gap-1.5 px-3.5 py-2 rounded-lg brass-btn text-xs font-semibold shrink-0"
              >
                <Plus className="w-3.5 h-3.5" />
                Yangi / Admin qo‘shish
              </button>
            </div>

            <div className="luxury-card rounded-2xl p-4 overflow-x-auto">
              {usersData.items.length === 0 ? (
                <p className="text-xs text-[#9299A6] py-8 text-center">Foydalanuvchi topilmadi.</p>
              ) : (
                <table className="w-full text-left text-xs min-w-[760px]">
                  <thead>
                    <tr className="border-b border-[#D5AF65]/20 text-[#D5AF65]">
                      <th className="py-2.5 pr-4">O‘yinchi</th>
                      {usersData.canViewTelegramPii && (
                        <th className="py-2.5 pr-4">Telegram ID</th>
                      )}
                      <th className="py-2.5 pr-4">Balans</th>
                      <th className="py-2.5 pr-4">Statistika</th>
                      <th className="py-2.5 pr-4">Holat</th>
                      <th className="py-2.5">Amallar</th>
                    </tr>
                  </thead>
                  <tbody className="divide-y divide-[#D5AF65]/10">
                    {usersData.items.map((u) => {
                      const isMuted = Boolean(u.mutedUntil && u.mutedUntil > Date.now());
                      return (
                        <tr key={u.id}>
                          <td className="py-3 pr-4">
                            <div className="flex items-center gap-2.5">
                              <Avatar
                                avatarId={u.avatarId}
                                avatarUrl={u.avatarUrl}
                                username={u.displayName}
                                size="sm"
                              />
                              <div className="min-w-0">
                                <p className="font-semibold text-[#F3F4F6] truncate">
                                  {u.displayName}{' '}
                                  <span className="text-[#9299A6] font-normal">@{u.username}</span>
                                </p>
                                <p className="text-[10px] text-[#9299A6] truncate">
                                  {u.role === 'admin' ? 'Admin · ' : ''}
                                  {u.email || 'Email yo‘q'}
                                </p>
                              </div>
                            </div>
                          </td>
                          {usersData.canViewTelegramPii && (
                            <td className="py-3 pr-4 font-mono-num text-[11px] text-[#9299A6]">
                              {u.telegramId ? (
                                <div>
                                  <p className="text-[#F3F4F6]">{u.telegramId}</p>
                                  {u.telegramUsername && (
                                    <p className="text-[10px] text-[#D5AF65]">@{u.telegramUsername}</p>
                                  )}
                                </div>
                              ) : (
                                '—'
                              )}
                            </td>
                          )}
                          <td className="py-3 pr-4 font-mono-num text-[#E6C785]">{u.hearts} 🚬</td>
                          <td className="py-3 pr-4 font-mono-num text-[11px] text-[#9299A6]">
                            {u.wins} / {u.gamesPlayed}
                          </td>
                          <td className="py-3 pr-4 text-[11px]">
                            {u.isBanned ? (
                              <span className="text-[#FCA5A5] font-semibold">Bloklangan</span>
                            ) : isMuted ? (
                              <span className="text-amber-300 font-semibold">Mute</span>
                            ) : (
                              <span className="text-emerald-300">Faol</span>
                            )}
                          </td>
                          <td className="py-3">
                            <div className="flex flex-wrap gap-1.5">
                              <button
                                type="button"
                                disabled={busyId === u.id}
                                onClick={() => {
                                  setEditUserTarget(u);
                                  setEditUserName(u.displayName);
                                  setEditUserUsername(u.username);
                                  setEditUserRole(u.role);
                                  setEditUserHearts(String(u.hearts));
                                  setEditUserFreeGames(String(u.freeGamesLeft));
                                  setEditUserRating(String(u.rating));
                                  setEditUserTgId(u.telegramId ?? '');
                                }}
                                aria-label={`Tahrirlash: ${u.username}`}
                                className="inline-flex items-center gap-1 px-2 py-1 rounded border border-[#D5AF65]/45 text-[#E6C785] hover:bg-[#D5AF65]/15"
                              >
                                <Pencil className="w-3 h-3" />
                                Tahrirlash
                              </button>
                              <button
                                type="button"
                                disabled={busyId === u.id}
                                onClick={() => {
                                  setHeartsTarget(u);
                                  setHeartsAmount('50');
                                  setHeartsReason('');
                                }}
                                className="px-2 py-1 rounded border border-[#D5AF65]/45 text-[#E6C785] hover:bg-[#D5AF65]/15"
                              >
                                Yuraklar
                              </button>
                              {isMuted ? (
                                <button
                                  type="button"
                                  disabled={busyId === u.id}
                                  onClick={() => handleUnmute(u.id)}
                                  className="px-2 py-1 rounded border border-emerald-500/40 text-emerald-300 hover:bg-emerald-950/40"
                                >
                                  Unmute
                                </button>
                              ) : (
                                <button
                                  type="button"
                                  disabled={busyId === u.id}
                                  onClick={() => {
                                    setMuteTarget(u);
                                    setMuteDuration('30');
                                    setMuteReason('');
                                  }}
                                  className="px-2 py-1 rounded border border-amber-500/40 text-amber-200 hover:bg-amber-950/40"
                                >
                                  Mute
                                </button>
                              )}
                              <button
                                type="button"
                                disabled={busyId === u.id}
                                onClick={() => handleIssueResetCode(u.id)}
                                className="px-2 py-1 rounded border border-[#2B3B5C]/70 text-[#6EE7B7] hover:bg-[#2B3B5C]/25"
                              >
                                Kod
                              </button>
                              {u.isBanned ? (
                                <button
                                  type="button"
                                  disabled={busyId === u.id}
                                  onClick={() => handleUnban(u.id)}
                                  className="px-2 py-1 rounded border border-emerald-500/40 text-emerald-300 hover:bg-emerald-950/40"
                                >
                                  Ochish
                                </button>
                              ) : (
                                <button
                                  type="button"
                                  disabled={busyId === u.id}
                                  onClick={() => {
                                    setBanTarget(u);
                                    setBanDuration('0');
                                    setBanReason('');
                                  }}
                                  className="px-2 py-1 rounded border border-[#B93838]/55 text-[#FCA5A5] hover:bg-[#B52B35]/35"
                                >
                                  Bloklash
                                </button>
                              )}
                              <button
                                type="button"
                                disabled={busyId === u.id}
                                onClick={() => setDeleteUserTarget(u)}
                                aria-label={`O‘chirish: ${u.username}`}
                                className="inline-flex items-center gap-1 px-2 py-1 rounded border border-[#B93838]/55 text-[#FCA5A5] hover:bg-[#B52B35]/35"
                              >
                                <Trash2 className="w-3 h-3" />
                              </button>
                            </div>
                          </td>
                        </tr>
                      );
                    })}
                  </tbody>
                </table>
              )}
            </div>

            {usersData.totalPages > 1 && (
              <div className="flex items-center justify-between text-xs text-[#9299A6]">
                <span>
                  Sahifa {usersData.page} / {usersData.totalPages} (jami {usersData.total})
                </span>
                <div className="flex gap-2">
                  <button
                    type="button"
                    disabled={usersData.page <= 1}
                    onClick={() => setUserPage((p) => Math.max(1, p - 1))}
                    className="p-1.5 rounded-lg border border-[#D5AF65]/30 disabled:opacity-40"
                  >
                    <ChevronLeft className="w-4 h-4" />
                  </button>
                  <button
                    type="button"
                    disabled={usersData.page >= usersData.totalPages}
                    onClick={() => setUserPage((p) => p + 1)}
                    className="p-1.5 rounded-lg border border-[#D5AF65]/30 disabled:opacity-40"
                  >
                    <ChevronRight className="w-4 h-4" />
                  </button>
                </div>
              </div>
            )}
          </div>
        )}

        {/* 3. ACTIVE GAMES */}
        {section === 'games' && (
          <section className="luxury-card rounded-2xl p-5 space-y-3">
            {games.length === 0 ? (
              <p className="text-xs text-[#9299A6] py-8 text-center">
                Hozirda davom etayotgan faol o‘yinlar yo‘q.
              </p>
            ) : (
              <div className="divide-y divide-[#D5AF65]/10">
                {games.map((g) => (
                  <div key={g.roomId} className="py-3 flex flex-wrap items-center justify-between gap-3 text-xs">
                    <div className="space-y-0.5">
                      <p className="font-semibold text-[#F3F4F6]">
                        {g.roomName} · {g.round}-raund ({phaseLabel(g.phase)})
                        {g.code ? ` · Kod: ${g.code}` : ''}
                      </p>
                      <p className="text-[11px] text-[#9299A6]">
                        {g.playerCount}/{g.maxPlayers} o‘yinchi · {g.spectatorCount} tomoshabin ·{' '}
                        <span className={g.nightFastFinishing ? 'text-[#E6C785] font-semibold' : ''}>
                          {g.status}
                        </span>
                      </p>
                    </div>
                    <div className="flex items-center gap-2">
                      {onSpectateRoom && (
                        <button
                          type="button"
                          onClick={() => onSpectateRoom(g.roomId)}
                          className="inline-flex items-center gap-1.5 px-3 py-1.5 rounded-lg border border-[#D5AF65]/45 text-[#E6C785] hover:bg-[#D5AF65]/15 font-semibold"
                        >
                          <Eye className="w-3.5 h-3.5" />
                          Kuzatish
                        </button>
                      )}
                      <button
                        type="button"
                        disabled={busyId === g.roomId}
                        onClick={() => handleCloseRoom(g.roomId)}
                        className="px-3 py-1.5 rounded-lg border border-[#B93838]/55 text-[#FCA5A5] hover:bg-[#B52B35]/35"
                      >
                        Yopish
                      </button>
                    </div>
                  </div>
                ))}
              </div>
            )}
          </section>
        )}

        {/* 4. ROOMS */}
        {section === 'rooms' && (
          <div className="space-y-4">
            <form
              onSubmit={handleCreateRoom}
              className="luxury-card rounded-2xl p-4 sm:p-5 space-y-3 text-xs"
            >
              <h3 className="font-display text-lg font-bold text-[#E6C785]">
                Yangi xona ochish
              </h3>
              <div className="grid grid-cols-1 sm:grid-cols-4 gap-2.5">
                <input
                  type="text"
                  required
                  minLength={3}
                  maxLength={36}
                  value={newRoomName}
                  onChange={(e) => setNewRoomName(e.target.value)}
                  placeholder="Xona nomi (masalan: Turnir stoli)"
                  className="sm:col-span-2 px-3 py-2 rounded-lg bg-[#090B10] border border-[#D5AF65]/30 text-[#F3F4F6]"
                />
                <input
                  type="number"
                  min={6}
                  max={12}
                  value={newRoomMaxPlayers}
                  onChange={(e) => setNewRoomMaxPlayers(e.target.value)}
                  aria-label="Maksimal o‘yinchilar soni"
                  className="px-3 py-2 rounded-lg bg-[#090B10] border border-[#D5AF65]/30 font-mono-num text-[#F3F4F6]"
                />
                <select
                  value={newRoomType}
                  onChange={(e) => setNewRoomType(e.target.value === 'private' ? 'private' : 'random')}
                  className="px-3 py-2 rounded-lg bg-[#090B10] border border-[#D5AF65]/30 text-[#F3F4F6]"
                >
                  <option value="random">Ommaviy (Random)</option>
                  <option value="private">Shaxsiy (Private)</option>
                </select>
              </div>
              <div className="flex flex-wrap items-center justify-between gap-3">
                <label className="flex items-center gap-2 text-[#F3F4F6] cursor-pointer">
                  <input
                    type="checkbox"
                    checked={newRoomPermanent}
                    onChange={(e) => setNewRoomPermanent(e.target.checked)}
                    className="accent-[#D5AF65]"
                  />
                  Doimiy zal (o‘yin tugasa ham saqlansin)
                </label>
                <button
                  type="submit"
                  disabled={busyId === 'room-create'}
                  className="inline-flex items-center gap-1.5 px-4 py-2 rounded-lg brass-btn font-semibold disabled:opacity-50"
                >
                  <Plus className="w-3.5 h-3.5" />
                  Xona ochish
                </button>
              </div>
            </form>

            <section className="luxury-card rounded-2xl p-5 space-y-3">
              {rooms.length === 0 ? (
                <p className="text-xs text-[#9299A6] py-8 text-center">Faol xonalar yo‘q.</p>
              ) : (
                <div className="divide-y divide-[#D5AF65]/10">
                  {rooms.map((r) => (
                    <div key={r.id} className="py-3 flex flex-wrap items-center justify-between gap-3 text-xs">
                      <div className="space-y-0.5">
                        <p className="font-semibold text-[#F3F4F6]">
                          {r.name} · {r.roomType === 'private' ? 'Shaxsiy' : 'Random'}
                          {r.code ? ` · Kod: ${r.code}` : ''}
                        </p>
                        <p className="text-[11px] text-[#9299A6]">
                          {r.playerCount}/{r.maxPlayers} o‘yinchi · {r.spectatorCount} tomoshabin ·{' '}
                          Bosqich: {phaseLabel(r.phase)} · Egasi: {r.hostUsername}
                        </p>
                      </div>
                      <div className="flex flex-wrap items-center gap-2">
                        <button
                          type="button"
                          onClick={() => {
                            setEditRoomTarget(r);
                            setEditRoomName(r.name);
                            setEditRoomMaxPlayers(String(r.maxPlayers));
                            setEditRoomPrivate(r.roomType === 'private');
                          }}
                          className="inline-flex items-center gap-1 px-3 py-1.5 rounded-lg border border-[#D5AF65]/45 text-[#E6C785] hover:bg-[#D5AF65]/15"
                        >
                          <Pencil className="w-3.5 h-3.5" />
                          Tahrirlash
                        </button>
                        {onSpectateRoom && r.phase !== 'lobby' && r.phase !== 'countdown' && (
                          <button
                            type="button"
                            onClick={() => onSpectateRoom(r.id)}
                            className="inline-flex items-center gap-1 px-3 py-1.5 rounded-lg border border-[#D5AF65]/45 text-[#E6C785] hover:bg-[#D5AF65]/15"
                          >
                            <Eye className="w-3.5 h-3.5" />
                            Kuzatish
                          </button>
                        )}
                        <button
                          type="button"
                          disabled={busyId === r.id}
                          onClick={() => handleCloseRoom(r.id)}
                          className="px-3 py-1.5 rounded-lg border border-[#B93838]/55 text-[#FCA5A5] hover:bg-[#B52B35]/35"
                        >
                          Yopish / Tozalash
                        </button>
                      </div>
                    </div>
                  ))}
                </div>
              )}
            </section>
          </div>
        )}

        {/* 5. TRANSACTIONS */}
        {section === 'transactions' && (
          <div className="space-y-4">
            <div className="luxury-card rounded-2xl p-4 flex flex-col sm:flex-row gap-3">
              <div className="relative flex-1">
                <Search className="w-4 h-4 text-[#9299A6] absolute left-3 top-1/2 -translate-y-1/2" />
                <input
                  type="text"
                  value={txSearch}
                  onChange={(e) => {
                    setTxSearch(e.target.value);
                    setTxPage(1);
                  }}
                  placeholder="Foydalanuvchi yoki sabab bo‘yicha qidirish..."
                  className="w-full pl-9 pr-3 py-2 rounded-lg bg-[#090B10] border border-[#D5AF65]/30 text-xs text-[#F3F4F6]"
                />
              </div>
              <select
                value={txType}
                onChange={(e) => {
                  setTxType(e.target.value as typeof txType);
                  setTxPage(1);
                }}
                className="px-3 py-2 rounded-lg bg-[#090B10] border border-[#D5AF65]/30 text-xs text-[#F3F4F6]"
              >
                <option value="all">Barchasi ({txData.total})</option>
                <option value="in">Kirim (+)</option>
                <option value="out">Chiqim (-)</option>
              </select>
            </div>

            <div className="luxury-card rounded-2xl p-4 overflow-x-auto">
              {txData.items.length === 0 ? (
                <p className="text-xs text-[#9299A6] py-8 text-center">Tranzaksiyalar topilmadi.</p>
              ) : (
                <table className="w-full text-left text-xs min-w-[600px]">
                  <thead>
                    <tr className="border-b border-[#D5AF65]/20 text-[#D5AF65]">
                      <th className="py-2.5 pr-4">O‘yinchi</th>
                      <th className="py-2.5 pr-4">Sabab</th>
                      <th className="py-2.5 pr-4">Miqdor</th>
                      <th className="py-2.5">Vaqt</th>
                    </tr>
                  </thead>
                  <tbody className="divide-y divide-[#D5AF65]/10">
                    {txData.items.map((tx) => (
                      <tr key={tx.id}>
                        <td className="py-2.5 pr-4 font-semibold text-[#F3F4F6]">
                          {tx.displayName}{' '}
                          <span className="text-[#9299A6] font-normal">@{tx.username}</span>
                        </td>
                        <td className="py-2.5 pr-4 text-[#F3F4F6]/85">{tx.reason}</td>
                        <td
                          className={`py-2.5 pr-4 font-mono-num font-bold ${
                            tx.amount > 0
                              ? 'text-emerald-300'
                              : tx.amount < 0
                                ? 'text-[#FCA5A5]'
                                : 'text-[#9299A6]'
                          }`}
                        >
                          {tx.amount > 0 ? `+${tx.amount}` : tx.amount} 🚬
                        </td>
                        <td className="py-2.5 font-mono-num text-[11px] text-[#9299A6]">
                          {new Date(tx.createdAt).toLocaleString('uz-UZ')}
                        </td>
                      </tr>
                    ))}
                  </tbody>
                </table>
              )}
            </div>

            {txData.totalPages > 1 && (
              <div className="flex items-center justify-between text-xs text-[#9299A6]">
                <span>
                  Sahifa {txData.page} / {txData.totalPages}
                </span>
                <div className="flex gap-2">
                  <button
                    type="button"
                    disabled={txData.page <= 1}
                    onClick={() => setTxPage((p) => Math.max(1, p - 1))}
                    className="p-1.5 rounded-lg border border-[#D5AF65]/30 disabled:opacity-40"
                  >
                    <ChevronLeft className="w-4 h-4" />
                  </button>
                  <button
                    type="button"
                    disabled={txData.page >= txData.totalPages}
                    onClick={() => setTxPage((p) => p + 1)}
                    className="p-1.5 rounded-lg border border-[#D5AF65]/30 disabled:opacity-40"
                  >
                    <ChevronRight className="w-4 h-4" />
                  </button>
                </div>
              </div>
            )}
          </div>
        )}

        {/* 6. REPORTS */}
        {section === 'reports' && (
          <section className="luxury-card rounded-2xl p-5 space-y-3">
            {reports.length === 0 ? (
              <p className="text-xs text-[#9299A6] py-8 text-center">Shikoyatlar kelib tushmagan.</p>
            ) : (
              reports.map((rep) => (
                <div
                  key={rep.id}
                  className="rounded-xl border border-[#D5AF65]/20 bg-[#090B10] p-4 flex flex-wrap items-start justify-between gap-3 text-xs"
                >
                  <div className="space-y-1 min-w-0">
                    <p className="font-semibold text-[#E6C785]">
                      {rep.reporterUsername} → {rep.targetUsername} · {rep.reason}
                    </p>
                    {rep.details && <p className="text-[#F3F4F6]/85">{rep.details}</p>}
                    {rep.adminNote && (
                      <p className="text-[11px] text-emerald-300">Admin javobi: {rep.adminNote}</p>
                    )}
                    <p className="text-[10px] font-mono-num text-[#9299A6]">
                      Holat: {rep.status} · {new Date(rep.createdAt).toLocaleString('uz-UZ')}
                    </p>
                  </div>
                  <div className="flex flex-wrap gap-2 shrink-0">
                    {rep.status === 'open' && (
                      <>
                        <button
                          type="button"
                          onClick={() => {
                            setReportTarget(rep);
                            setReportStatusChoice('resolved');
                            setReportNote('');
                          }}
                          className="px-3 py-1.5 rounded-lg bg-[#2B3B5C] text-[#F3F4F6] font-semibold"
                        >
                          Hal qilish
                        </button>
                        <button
                          type="button"
                          onClick={() => {
                            setReportTarget(rep);
                            setReportStatusChoice('dismissed');
                            setReportNote('');
                          }}
                          className="px-3 py-1.5 rounded-lg border border-[#D5AF65]/35 text-[#9299A6]"
                        >
                          Rad etish
                        </button>
                      </>
                    )}
                    <button
                      type="button"
                      disabled={busyId === `rep-del-${rep.id}`}
                      onClick={() => void handleDeleteReport(rep.id)}
                      aria-label={`Shikoyatni o‘chirish: ${rep.targetUsername}`}
                      className="inline-flex items-center gap-1 px-2.5 py-1.5 rounded-lg border border-[#B93838]/55 text-[#FCA5A5] hover:bg-[#B52B35]/35 disabled:opacity-50"
                    >
                      <Trash2 className="w-3.5 h-3.5" />
                      O‘chirish
                    </button>
                  </div>
                </div>
              ))
            )}
          </section>
        )}

        {/* 8. MODERATION (BAN / MUTE) */}
        {section === 'moderation' && (
          <div className="grid grid-cols-1 xl:grid-cols-2 gap-5">
            <section className="luxury-card rounded-2xl p-5 space-y-3">
              <h3 className="font-display text-xl font-bold text-[#FCA5A5] flex items-center gap-2">
                <Ban className="w-4 h-4" />
                Bloklanganlar ({moderation.banned.length})
              </h3>
              {moderation.banned.length === 0 ? (
                <p className="text-xs text-[#9299A6] py-4">Faol bloklar yo‘q.</p>
              ) : (
                <div className="divide-y divide-[#D5AF65]/10">
                  {moderation.banned.map((u) => (
                    <div key={u.id} className="py-3 flex items-center justify-between gap-3 text-xs">
                      <div className="min-w-0">
                        <p className="font-semibold text-[#F3F4F6] truncate">
                          {u.displayName} (@{u.username})
                        </p>
                        <p className="text-[11px] text-[#FCA5A5]">
                          {u.banReason || 'Sabab ko‘rsatilmagan'}
                        </p>
                        <p className="text-[10px] font-mono-num text-[#9299A6]">
                          {u.bannedUntil
                            ? `${new Date(u.bannedUntil).toLocaleString('uz-UZ')} gacha`
                            : 'Doimiy blok'}
                        </p>
                      </div>
                      <button
                        type="button"
                        disabled={busyId === u.id}
                        onClick={() => handleUnban(u.id)}
                        className="px-3 py-1.5 rounded-lg border border-emerald-500/40 text-emerald-300 hover:bg-emerald-950/40 shrink-0"
                      >
                        Ochish
                      </button>
                    </div>
                  ))}
                </div>
              )}
            </section>

            <section className="luxury-card rounded-2xl p-5 space-y-3">
              <h3 className="font-display text-xl font-bold text-amber-300 flex items-center gap-2">
                <ShieldAlert className="w-4 h-4" />
                Mute faol ({moderation.muted.length})
              </h3>
              {moderation.muted.length === 0 ? (
                <p className="text-xs text-[#9299A6] py-4">Faol mute cheklovlari yo‘q.</p>
              ) : (
                <div className="divide-y divide-[#D5AF65]/10">
                  {moderation.muted.map((u) => (
                    <div key={u.id} className="py-3 flex items-center justify-between gap-3 text-xs">
                      <div className="min-w-0">
                        <p className="font-semibold text-[#F3F4F6] truncate">
                          {u.displayName} (@{u.username})
                        </p>
                        <p className="text-[11px] text-amber-200">
                          {u.muteReason || 'Suhbat qoidabuzarligi'}
                        </p>
                        <p className="text-[10px] font-mono-num text-[#9299A6]">
                          {u.mutedUntil
                            ? `${new Date(u.mutedUntil).toLocaleString('uz-UZ')} gacha`
                            : ''}
                        </p>
                      </div>
                      <button
                        type="button"
                        disabled={busyId === u.id}
                        onClick={() => handleUnmute(u.id)}
                        className="px-3 py-1.5 rounded-lg border border-emerald-500/40 text-emerald-300 hover:bg-emerald-950/40 shrink-0"
                      >
                        Unmute
                      </button>
                    </div>
                  ))}
                </div>
              )}
            </section>
          </div>
        )}

        {/* 9. LOGS */}
        {section === 'logs' && (
          <div className="grid grid-cols-1 xl:grid-cols-2 gap-5">
            <section className="luxury-card rounded-2xl p-5 space-y-3">
              <h3 className="font-display text-xl font-bold text-[#E6C785]">
                O‘yinlar tarixi ({logs.matches.total})
              </h3>
              {logs.matches.items.length === 0 ? (
                <p className="text-xs text-[#9299A6] py-4">Hali yakunlangan partiyalar yo‘q.</p>
              ) : (
                <div className="divide-y divide-[#D5AF65]/10">
                  {logs.matches.items.map((m) => (
                    <div key={m.id} className="py-2.5 flex items-center justify-between gap-2 text-xs">
                      <div className="min-w-0">
                        <p className="font-semibold text-[#F3F4F6] truncate">
                          {m.roomName} ({m.playerCount} kishi)
                        </p>
                        <p className="text-[10px] font-mono-num text-[#9299A6]">
                          {new Date(m.endedAt).toLocaleString('uz-UZ')}
                        </p>
                      </div>
                      <div className="flex items-center gap-2 shrink-0">
                        <span className="font-mono-num text-[#E6C785]">
                          {m.winnerTeam.toUpperCase()}
                        </span>
                        <button
                          type="button"
                          disabled={busyId === `match-del-${m.id}`}
                          onClick={() => void handleDeleteMatchLog(m.id)}
                          aria-label={`Tarixdan o‘chirish: ${m.roomName}`}
                          className="p-1.5 rounded border border-[#B93838]/45 text-[#FCA5A5] hover:bg-[#B52B35]/35 disabled:opacity-50"
                        >
                          <Trash2 className="w-3.5 h-3.5" />
                        </button>
                      </div>
                    </div>
                  ))}
                </div>
              )}
              {logs.matches.totalPages > 1 && (
                <div className="flex items-center justify-end gap-2 pt-2">
                  <button
                    type="button"
                    disabled={logs.matches.page <= 1}
                    onClick={() => setLogsPage((p) => Math.max(1, p - 1))}
                    className="p-1 rounded border border-[#D5AF65]/30 disabled:opacity-40"
                  >
                    <ChevronLeft className="w-4 h-4" />
                  </button>
                  <span className="text-[11px] font-mono-num text-[#9299A6]">
                    {logs.matches.page}/{logs.matches.totalPages}
                  </span>
                  <button
                    type="button"
                    disabled={logs.matches.page >= logs.matches.totalPages}
                    onClick={() => setLogsPage((p) => p + 1)}
                    className="p-1 rounded border border-[#D5AF65]/30 disabled:opacity-40"
                  >
                    <ChevronRight className="w-4 h-4" />
                  </button>
                </div>
              )}
            </section>

            <section className="luxury-card rounded-2xl p-5 space-y-3">
              <h3 className="font-display text-xl font-bold text-[#E6C785]">Admin audit jurnali</h3>
              {logs.auditLogs.length === 0 ? (
                <p className="text-xs text-[#9299A6] py-4">Audit yozuvlari yo‘q.</p>
              ) : (
                <div className="divide-y divide-[#D5AF65]/10 max-h-[520px] overflow-y-auto noir-scrollbar pr-1">
                  {logs.auditLogs.map((log) => (
                    <div key={log.id} className="py-2.5 text-xs space-y-0.5">
                      <p className="text-[#E6C785] font-semibold">
                        {log.adminUsername} · {log.action}
                      </p>
                      <p className="text-[#F3F4F6]/85">{log.details}</p>
                      <p className="text-[10px] font-mono-num text-[#9299A6]">
                        {new Date(log.createdAt).toLocaleString('uz-UZ')}
                      </p>
                    </div>
                  ))}
                </div>
              )}
            </section>
          </div>
        )}

        {/* SHOP MANAGEMENT */}
        {section === 'shop' && shopData && (
          <div className="space-y-5">
            <section className="luxury-card rounded-2xl p-5 sm:p-6 space-y-3">
              <div className="flex items-center justify-between gap-2">
                <h3 className="font-display text-xl font-bold text-[#E6C785]">
                  Balans to‘ldirish so‘rovlari (🚬)
                </h3>
                {(shopData.heartOrders ?? []).filter((o) => o.status === 'pending').length > 0 && (
                  <span className="px-2.5 py-0.5 rounded-full text-[11px] font-bold bg-[#B52B35] text-[#F5EBD4]">
                    {(shopData.heartOrders ?? []).filter((o) => o.status === 'pending').length} kutilmoqda
                  </span>
                )}
              </div>
              {(shopData.heartOrders?.length ?? 0) === 0 ? (
                <p className="text-xs text-[#9299A6]">Hozircha balans to‘ldirish buyurtmalari yo‘q.</p>
              ) : (
                <div className="divide-y divide-[#D5AF65]/10 max-h-72 overflow-y-auto noir-scrollbar text-xs">
                  {shopData.heartOrders!.map((ord) => (
                    <div
                      key={ord.id}
                      className="py-3 flex flex-col sm:flex-row sm:items-center justify-between gap-3"
                    >
                      <div className="space-y-0.5 min-w-0">
                        <p className="text-[#F3F4F6] font-semibold">
                          @{ord.username || ord.userId} · {ord.packageTitle}{' '}
                          <span className="font-mono-num text-[#E6C785]">
                            (+{ord.heartsAmount} 🚬)
                          </span>
                        </p>
                        <p className="text-[11px] text-[#9299A6]">
                          {ord.paymentMethod === 'telegram_stars' ? 'Telegram Stars' : 'Admin orqali'} ·{' '}
                          {new Date(ord.createdAt).toLocaleString('uz-UZ')}
                          {ord.note ? ` · Izoh: ${ord.note}` : ''}
                        </p>
                      </div>

                      <div className="flex items-center gap-2 shrink-0">
                        {ord.status === 'pending' ? (
                          <>
                            <button
                              type="button"
                              disabled={busyId === `order-${ord.id}`}
                              onClick={() => handleReviewHeartOrder(ord.id, 'approve')}
                              className="px-3 py-1.5 rounded-lg bg-[#2B3B5C] hover:bg-[#237E5A] text-[#F3F4F6] font-semibold disabled:opacity-50"
                            >
                              Tasdiqlash
                            </button>
                            <button
                              type="button"
                              disabled={busyId === `order-${ord.id}`}
                              onClick={() => handleReviewHeartOrder(ord.id, 'reject')}
                              className="px-3 py-1.5 rounded-lg bg-[#B52B35] hover:bg-[#A62D2D] text-[#F3F4F6] font-semibold disabled:opacity-50"
                            >
                              Rad etish
                            </button>
                          </>
                        ) : (
                          <span
                            className={`px-2.5 py-1 rounded text-[11px] font-semibold ${
                              ord.status === 'paid'
                                ? 'bg-[#2B3B5C]/30 text-emerald-300'
                                : 'bg-[#B52B35]/30 text-[#FCA5A5]'
                            }`}
                          >
                            {ord.status === 'paid' ? 'To‘langan' : 'Rad etilgan'}
                          </span>
                        )}
                      </div>
                    </div>
                  ))}
                </div>
              )}
            </section>

            <section className="luxury-card rounded-2xl p-5 sm:p-6 space-y-4">
              <h3 className="font-display text-2xl font-bold text-[#E6C785]">Mahsulotlar</h3>
              <div className="space-y-3">
                {shopData.products.map((prod) => (
                  <div
                    key={prod.id}
                    className="rounded-xl border border-[#D5AF65]/20 bg-[#090B10]/75 p-4 flex flex-col lg:flex-row lg:items-center justify-between gap-4"
                  >
                    <div className="space-y-1 min-w-0">
                      <div className="flex items-center gap-2 flex-wrap">
                        <span className="font-display text-lg font-bold text-[#E6C785]">
                          {prod.name}
                        </span>
                        <span className="text-[10px] font-mono-num text-[#9299A6]">
                          ({prod.slug} · {prod.itemType})
                        </span>
                        <span
                          className={`text-[10px] font-semibold px-2 py-0.5 rounded ${
                            prod.isActive
                              ? 'bg-[#2B3B5C]/40 text-emerald-300'
                              : 'bg-[#B52B35]/40 text-[#FCA5A5]'
                          }`}
                        >
                          {prod.isActive ? 'Faol' : 'Nofaol'}
                        </span>
                      </div>
                      <p className="text-xs text-[#9299A6]">{prod.description}</p>
                      <p className="text-[11px] font-mono-num text-[#F3F4F6]/80">
                        Sotilgan: <strong>{prod.totalSold}</strong> dona · Jami tushum:{' '}
                        <strong className="text-[#E6C785]">{prod.totalRevenueHearts} 🚬</strong>
                      </p>
                    </div>

                    <div className="flex items-center gap-2 shrink-0 flex-wrap">
                      <input
                        type="number"
                        min={0}
                        max={100000}
                        value={priceDrafts[prod.id] ?? String(prod.priceHearts)}
                        onChange={(e) =>
                          setPriceDrafts((prev) => ({ ...prev, [prod.id]: e.target.value }))
                        }
                        aria-label={`${prod.name} narxi`}
                        className="w-24 px-2.5 py-1.5 rounded-lg bg-[#101827] border border-[#D5AF65]/35 text-xs font-mono-num text-[#F3F4F6]"
                      />
                      <button
                        type="button"
                        disabled={busyId === prod.id}
                        onClick={() => void handleSaveProductPrice(prod)}
                        className="px-3 py-1.5 rounded-lg brass-btn text-xs font-semibold disabled:opacity-50"
                      >
                        Narxni saqlash
                      </button>
                      <button
                        type="button"
                        disabled={busyId === prod.id}
                        onClick={() =>
                          handleUpdateProduct(prod.id, { isActive: !prod.isActive })
                        }
                        className="px-3 py-1.5 rounded-lg border border-[#D5AF65]/40 text-xs text-[#E6C785] hover:bg-[#D5AF65]/15 disabled:opacity-50"
                      >
                        {prod.isActive ? 'Faolsizlantirish' : 'Faollashtirish'}
                      </button>
                      <button
                        type="button"
                        onClick={() => {
                          setEditProductTarget(prod);
                          setEditProdName(prod.name);
                          setEditProdDesc(prod.description);
                          setEditProdPrice(String(prod.priceHearts));
                          setEditProdActive(prod.isActive);
                        }}
                        aria-label={`Mahsulotni tahrirlash: ${prod.name}`}
                        className="inline-flex items-center gap-1 px-2.5 py-1.5 rounded-lg border border-[#D5AF65]/40 text-xs text-[#E6C785] hover:bg-[#D5AF65]/15"
                      >
                        <Pencil className="w-3.5 h-3.5" />
                      </button>
                      <button
                        type="button"
                        disabled={busyId === `prod-del-${prod.id}`}
                        onClick={() => void handleDeleteProduct(prod.id)}
                        aria-label={`Mahsulotni o‘chirish: ${prod.name}`}
                        className="inline-flex items-center gap-1 px-2.5 py-1.5 rounded-lg border border-[#B93838]/55 text-xs text-[#FCA5A5] hover:bg-[#B52B35]/35 disabled:opacity-50"
                      >
                        <Trash2 className="w-3.5 h-3.5" />
                      </button>
                    </div>
                  </div>
                ))}
              </div>
            </section>

            {/* Yurak to'plamlari CRUD */}
            <section className="luxury-card rounded-2xl p-5 sm:p-6 space-y-4">
              <h3 className="font-display text-2xl font-bold text-[#E6C785]">
                🚬 to‘plamlari (Sotuv paketlari)
              </h3>
              <div className="space-y-2.5">
                {(shopData.heartPackages ?? []).map((pkg) => (
                  <div
                    key={pkg.id}
                    className="rounded-xl border border-[#D5AF65]/20 bg-[#090B10]/75 p-3.5 flex flex-col sm:flex-row sm:items-center justify-between gap-3 text-xs"
                  >
                    <div className="space-y-0.5 min-w-0">
                      <div className="flex items-center gap-2 flex-wrap">
                        <span className="font-semibold text-[#E6C785]">{pkg.title}</span>
                        <span className="font-mono-num text-[#F3F4F6]">+{pkg.heartsAmount} 🚬</span>
                        {pkg.bonusLabel && (
                          <span className="px-2 py-0.5 rounded bg-[#D5AF65]/20 text-[#E6C785] text-[10px]">
                            {pkg.bonusLabel}
                          </span>
                        )}
                        <span
                          className={`text-[10px] font-semibold px-2 py-0.5 rounded ${
                            pkg.isActive
                              ? 'bg-[#2B3B5C]/40 text-emerald-300'
                              : 'bg-[#B52B35]/40 text-[#FCA5A5]'
                          }`}
                        >
                          {pkg.isActive ? 'Faol' : 'Nofaol'}
                        </span>
                      </div>
                      <p className="text-[11px] font-mono-num text-[#9299A6]">
                        {pkg.uzsPrice.toLocaleString('uz-UZ')} so‘m · {pkg.starsPrice} Stars
                      </p>
                    </div>
                    <div className="flex flex-wrap items-center gap-2 shrink-0">
                      <button
                        type="button"
                        onClick={() => {
                          setEditPackageTarget(pkg);
                          setEditPkgTitle(pkg.title);
                          setEditPkgHearts(String(pkg.heartsAmount));
                          setEditPkgUzs(String(pkg.uzsPrice));
                          setEditPkgStars(String(pkg.starsPrice));
                          setEditPkgBonus(pkg.bonusLabel ?? '');
                          setEditPkgActive(pkg.isActive);
                        }}
                        className="inline-flex items-center gap-1 px-2.5 py-1.5 rounded-lg border border-[#D5AF65]/40 text-[#E6C785] hover:bg-[#D5AF65]/15"
                      >
                        <Pencil className="w-3.5 h-3.5" />
                        Tahrirlash
                      </button>
                      <button
                        type="button"
                        disabled={busyId === `pkg-tog-${pkg.id}`}
                        onClick={() => void handleToggleHeartPackage(pkg)}
                        className="px-2.5 py-1.5 rounded-lg border border-[#D5AF65]/40 text-[#E6C785] hover:bg-[#D5AF65]/15 disabled:opacity-50"
                      >
                        {pkg.isActive ? 'Yashirish' : 'Yoqish'}
                      </button>
                      <button
                        type="button"
                        disabled={busyId === `pkg-del-${pkg.id}`}
                        onClick={() => void handleDeleteHeartPackage(pkg.id)}
                        aria-label={`Paketni o‘chirish: ${pkg.title}`}
                        className="inline-flex items-center gap-1 px-2.5 py-1.5 rounded-lg border border-[#B93838]/55 text-[#FCA5A5] hover:bg-[#B52B35]/35 disabled:opacity-50"
                      >
                        <Trash2 className="w-3.5 h-3.5" />
                      </button>
                    </div>
                  </div>
                ))}
              </div>

              <form
                onSubmit={handleCreateHeartPackage}
                className="rounded-xl border border-[#D5AF65]/20 bg-[#090B10] p-4 space-y-3 text-xs"
              >
                <p className="font-semibold text-[#E6C785]">Yangi yurak to‘plami qo‘shish</p>
                <div className="grid grid-cols-2 sm:grid-cols-5 gap-2.5">
                  <input
                    type="text"
                    required
                    minLength={2}
                    placeholder="Nomi (masalan: VIP 500)"
                    value={newPkgTitle}
                    onChange={(e) => setNewPkgTitle(e.target.value)}
                    className="col-span-2 sm:col-span-1 px-3 py-2 rounded-lg bg-[#101827] border border-[#D5AF65]/30 text-[#F3F4F6]"
                  />
                  <input
                    type="number"
                    required
                    min={1}
                    max={1000000}
                    placeholder="Yurak soni"
                    value={newPkgHearts}
                    onChange={(e) => setNewPkgHearts(e.target.value)}
                    aria-label="Yurak miqdori"
                    className="px-3 py-2 rounded-lg bg-[#101827] border border-[#D5AF65]/30 font-mono-num text-[#F3F4F6]"
                  />
                  <input
                    type="number"
                    required
                    min={1000}
                    placeholder="Narxi (so‘m)"
                    value={newPkgUzs}
                    onChange={(e) => setNewPkgUzs(e.target.value)}
                    aria-label="So‘m narxi"
                    className="px-3 py-2 rounded-lg bg-[#101827] border border-[#D5AF65]/30 font-mono-num text-[#F3F4F6]"
                  />
                  <input
                    type="number"
                    required
                    min={1}
                    placeholder="Stars"
                    value={newPkgStars}
                    onChange={(e) => setNewPkgStars(e.target.value)}
                    aria-label="Telegram Stars narxi"
                    className="px-3 py-2 rounded-lg bg-[#101827] border border-[#D5AF65]/30 font-mono-num text-[#F3F4F6]"
                  />
                  <input
                    type="text"
                    placeholder="Bonus yorliq (ixtiyoriy)"
                    value={newPkgBonus}
                    onChange={(e) => setNewPkgBonus(e.target.value)}
                    className="px-3 py-2 rounded-lg bg-[#101827] border border-[#D5AF65]/30 text-[#F3F4F6]"
                  />
                </div>
                <button
                  type="submit"
                  disabled={busyId === 'pkg-create'}
                  className="inline-flex items-center gap-1.5 px-4 py-2 rounded-lg brass-btn font-semibold disabled:opacity-50"
                >
                  <Plus className="w-3.5 h-3.5" />
                  Paket qo‘shish
                </button>
              </form>
            </section>

            {/* Stol fonlari narxlari */}
            {(shopData.tableThemes?.length ?? 0) > 0 && (
              <section className="luxury-card rounded-2xl p-5 sm:p-6 space-y-3">
                <h3 className="font-display text-2xl font-bold text-[#E6C785]">
                  Stol fonlari narxlari
                </h3>
                <div className="grid grid-cols-1 md:grid-cols-2 gap-3 text-xs">
                  {shopData.tableThemes!.map((theme) => (
                    <div
                      key={theme.id}
                      className="rounded-xl border border-[#D5AF65]/20 bg-[#090B10]/75 p-3.5 flex items-center justify-between gap-3"
                    >
                      <div className="flex items-center gap-3 min-w-0">
                        <span
                          className="w-8 h-8 rounded-lg border shrink-0"
                          style={{
                            background: theme.previewGradient,
                            borderColor: theme.borderColor,
                          }}
                        />
                        <div className="min-w-0">
                          <p className="font-semibold text-[#E6C785] truncate">{theme.name}</p>
                          <p className="text-[11px] text-[#9299A6] truncate">{theme.description}</p>
                        </div>
                      </div>
                      <div className="flex items-center gap-1.5 shrink-0">
                        <input
                          type="number"
                          min={0}
                          max={100000}
                          value={themePriceDrafts[theme.id] ?? String(theme.priceHearts)}
                          onChange={(e) =>
                            setThemePriceDrafts((prev) => ({ ...prev, [theme.id]: e.target.value }))
                          }
                          aria-label={`${theme.name} narxi`}
                          className="w-20 px-2 py-1.5 rounded-lg bg-[#101827] border border-[#D5AF65]/35 font-mono-num text-[#F3F4F6]"
                        />
                        <button
                          type="button"
                          disabled={busyId === `theme-${theme.id}`}
                          onClick={() => void handleSaveThemePrice(theme)}
                          className="px-2.5 py-1.5 rounded-lg brass-btn font-semibold disabled:opacity-50"
                        >
                          Saqlash
                        </button>
                        <button
                          type="button"
                          onClick={() => {
                            setEditThemeTarget(theme);
                            setEditThemeName(theme.name);
                            setEditThemeDesc(theme.description);
                            setEditThemePrice(String(theme.priceHearts));
                          }}
                          aria-label={`Stol fonini tahrirlash: ${theme.name}`}
                          className="p-1.5 rounded-lg border border-[#D5AF65]/40 text-[#E6C785] hover:bg-[#D5AF65]/15"
                        >
                          <Pencil className="w-3.5 h-3.5" />
                        </button>
                      </div>
                    </div>
                  ))}
                </div>
              </section>
            )}

            <div className="grid grid-cols-1 lg:grid-cols-2 gap-5">
              <form onSubmit={handleCreateProduct} className="luxury-card rounded-2xl p-5 space-y-3 text-xs">
                <h3 className="font-display text-xl font-bold text-[#E6C785]">
                  Yangi mahsulot qo‘shish
                </h3>
                <div className="grid grid-cols-2 gap-2.5">
                  <input
                    type="text"
                    required
                    placeholder="slug (masalan: himoya_2)"
                    value={newProdSlug}
                    onChange={(e) => setNewProdSlug(e.target.value)}
                    className="px-3 py-2 rounded-lg bg-[#090B10] border border-[#D5AF65]/30 text-[#F3F4F6]"
                  />
                  <input
                    type="text"
                    required
                    placeholder="Nomi"
                    value={newProdName}
                    onChange={(e) => setNewProdName(e.target.value)}
                    className="px-3 py-2 rounded-lg bg-[#090B10] border border-[#D5AF65]/30 text-[#F3F4F6]"
                  />
                </div>
                <textarea
                  rows={2}
                  placeholder="Tavsif..."
                  value={newProdDesc}
                  onChange={(e) => setNewProdDesc(e.target.value)}
                  className="w-full px-3 py-2 rounded-lg bg-[#090B10] border border-[#D5AF65]/30 text-[#F3F4F6]"
                />
                <div className="grid grid-cols-2 gap-2.5">
                  <select
                    value={newProdType}
                    onChange={(e) => {
                      const val = e.target.value;
                      setNewProdType(
                        val === 'protection' || val === 'documents' || val === 'active_role'
                          ? val
                          : 'other'
                      );
                    }}
                    className="px-3 py-2 rounded-lg bg-[#090B10] border border-[#D5AF65]/30 text-[#F3F4F6]"
                  >
                    <option value="protection">Himoya (protection)</option>
                    <option value="documents">Hujjatlar (documents)</option>
                    <option value="active_role">Faol rol (active_role)</option>
                    <option value="other">Boshqa</option>
                  </select>
                  <input
                    type="number"
                    min={0}
                    max={100000}
                    required
                    placeholder="Narxi (🚬)"
                    value={newProdPrice}
                    onChange={(e) => setNewProdPrice(e.target.value)}
                    className="px-3 py-2 rounded-lg bg-[#090B10] border border-[#D5AF65]/30 font-mono-num text-[#F3F4F6]"
                  />
                </div>
                <button
                  type="submit"
                  disabled={busyId === 'shop-create'}
                  className="px-4 py-2 rounded-lg brass-btn font-semibold disabled:opacity-50"
                >
                  Qo‘shish
                </button>
              </form>

              <section className="luxury-card rounded-2xl p-5 space-y-3">
                <h3 className="font-display text-xl font-bold text-[#E6C785]">
                  So‘nggi xaridlar
                </h3>
                {shopData.recentPurchases.length === 0 ? (
                  <p className="text-xs text-[#9299A6]">Hali xaridlar yo‘q.</p>
                ) : (
                  <div className="divide-y divide-[#D5AF65]/10 max-h-64 overflow-y-auto noir-scrollbar text-xs">
                    {shopData.recentPurchases.map((p) => (
                      <div key={p.id} className="py-2 flex items-center justify-between gap-2">
                        <div>
                          <p className="text-[#F3F4F6] font-medium">
                            @{p.username} · {p.productName} × {p.quantity}
                          </p>
                          <p className="text-[10px] text-[#9299A6]">
                            {new Date(p.createdAt).toLocaleString('uz-UZ')}
                          </p>
                        </div>
                        <span className="font-mono-num font-semibold text-[#E6C785]">
                          {p.totalPrice} 🚬
                        </span>
                      </div>
                    ))}
                  </div>
                )}
              </section>
            </div>
          </div>
        )}

        {/* REFERRAL MANAGEMENT */}
        {section === 'referrals' && refData && (
          <div className="space-y-5">
            <div className="grid grid-cols-2 lg:grid-cols-4 gap-3.5">
              <div className="luxury-card rounded-2xl p-4">
                <p className="text-[11px] text-[#9299A6]">Jami takliflar</p>
                <p className="font-mono-num text-2xl font-bold text-[#F3F4F6]">
                  {refData.stats.totalReferrals}
                </p>
              </div>
              <div className="luxury-card rounded-2xl p-4">
                <p className="text-[11px] text-[#9299A6]">Mukofot berilgan</p>
                <p className="font-mono-num text-2xl font-bold text-emerald-300">
                  {refData.stats.grantedReferrals}
                </p>
              </div>
              <div className="luxury-card rounded-2xl p-4">
                <p className="text-[11px] text-[#9299A6]">Shubhali</p>
                <p className="font-mono-num text-2xl font-bold text-[#FCA5A5]">
                  {refData.stats.suspiciousReferrals}
                </p>
              </div>
              <div className="luxury-card rounded-2xl p-4">
                <p className="text-[11px] text-[#9299A6]">To‘langan 🚬</p>
                <p className="font-mono-num text-2xl font-bold text-[#E6C785]">
                  {refData.stats.totalRewardsPaid} 🚬
                </p>
              </div>
            </div>

            <form
              onSubmit={handleSaveReferralReward}
              className="luxury-card rounded-2xl p-5 flex flex-wrap items-end gap-3 text-xs"
            >
              <div>
                <label htmlFor="ref-reward-cfg" className="block text-[#E6C785] mb-1">
                  Har bir yangi do‘st uchun mukofot (🚬)
                </label>
                <input
                  id="ref-reward-cfg"
                  type="number"
                  min={0}
                  max={1000}
                  value={refRewardInput}
                  onChange={(e) => setRefRewardInput(e.target.value)}
                  className="w-40 px-3 py-2 rounded-lg bg-[#090B10] border border-[#D5AF65]/35 font-mono-num text-[#F3F4F6]"
                />
              </div>
              <button
                type="submit"
                disabled={busyId === 'ref-reward'}
                className="px-4 py-2 rounded-lg brass-btn font-semibold disabled:opacity-50"
              >
                Saqlash
              </button>
            </form>

            <section className="luxury-card rounded-2xl p-5 space-y-3">
              <h3 className="font-display text-xl font-bold text-[#E6C785]">
                Takliflar ro‘yxati
              </h3>
              {refData.items.length === 0 ? (
                <p className="text-xs text-[#9299A6]">Hali taklif yozuvlari yo‘q.</p>
              ) : (
                <div className="overflow-x-auto noir-scrollbar">
                  <table className="w-full text-left text-xs min-w-[540px]">
                    <thead>
                      <tr className="border-b border-[#D5AF65]/20 text-[#D5AF65]">
                        <th className="py-2 pr-3">Taklif qilgan</th>
                        <th className="py-2 pr-3">Yangi o‘yinchi</th>
                        <th className="py-2 pr-3">Kod</th>
                        <th className="py-2 pr-3">Mukofot</th>
                        <th className="py-2">Holat</th>
                      </tr>
                    </thead>
                    <tbody className="divide-y divide-[#D5AF65]/10">
                      {refData.items.map((item) => (
                        <tr key={item.id}>
                          <td className="py-2 pr-3 text-[#F3F4F6]">@{item.referrerUsername}</td>
                          <td className="py-2 pr-3 text-[#F3F4F6]">@{item.referredUsername}</td>
                          <td className="py-2 pr-3 font-mono-num text-[#D5AF65]">{item.codeUsed}</td>
                          <td className="py-2 pr-3 font-mono-num text-[#E6C785]">
                            {item.rewardGranted ? `+${item.rewardHearts} 🚬` : '0 🚬'}
                          </td>
                          <td className="py-2">
                            {item.isSuspicious ? (
                              <span className="text-[#FCA5A5]">
                                Shubhali{item.suspiciousReason ? ` (${item.suspiciousReason})` : ''}
                              </span>
                            ) : (
                              <span className="text-emerald-300">Tasdiqlangan</span>
                            )}
                          </td>
                        </tr>
                      ))}
                    </tbody>
                  </table>
                </div>
              )}
            </section>
          </div>
        )}

        {/* 10. SETTINGS */}
        {section === 'settings' && settings && (
          <div className="grid grid-cols-1 lg:grid-cols-2 gap-5">
            <form onSubmit={handleSaveSettings} className="luxury-card rounded-2xl p-6 space-y-4">
              <h3 className="font-display text-2xl font-bold text-[#E6C785]">
                Platforma parametrlari
              </h3>
              <div>
                <label htmlFor="cfg-entry-fee" className="block text-xs text-[#E6C785] mb-1">
                  O‘yinga kirish narxi (yuraklar)
                </label>
                <input
                  id="cfg-entry-fee"
                  type="number"
                  min={0}
                  max={500}
                  value={entryFeeInput}
                  onChange={(e) => setEntryFeeInput(e.target.value)}
                  className="w-full px-3.5 py-2 rounded-lg bg-[#090B10] border border-[#D5AF65]/30 text-sm text-[#F3F4F6]"
                />
              </div>
              <div>
                <label htmlFor="cfg-night-sec" className="block text-xs text-[#E6C785] mb-1">
                  Tun bosqichi davomiyligi (soniya)
                </label>
                <input
                  id="cfg-night-sec"
                  type="number"
                  min={20}
                  max={180}
                  value={nightSecInput}
                  onChange={(e) => setNightSecInput(e.target.value)}
                  className="w-full px-3.5 py-2 rounded-lg bg-[#090B10] border border-[#D5AF65]/30 text-sm text-[#F3F4F6]"
                />
              </div>
              <div>
                <label htmlFor="cfg-admin-tg" className="block text-xs text-[#E6C785] mb-1">
                  Admin Telegram username (yurak sotish uchun)
                </label>
                <input
                  id="cfg-admin-tg"
                  type="text"
                  maxLength={64}
                  placeholder="@admin_username"
                  value={adminTgInput}
                  onChange={(e) => setAdminTgInput(e.target.value)}
                  className="w-full px-3.5 py-2 rounded-lg bg-[#090B10] border border-[#D5AF65]/35 text-sm text-[#F3F4F6] placeholder:text-[var(--text-placeholder)]"
                />
                <p className="text-[11px] text-[#9299A6] mt-1">
                  O‘yinchilar «Admin orqali» yurak sotib olishda tayyor xabar bilan shu manzilga yozadi.
                </p>
              </div>
              <div className="text-[11px] text-[#9299A6] space-y-1 border-t border-[#D5AF65]/15 pt-3">
                <p>Minimal o‘yinchilar: <span className="text-[#F3F4F6] font-mono-num">{settings.minPlayers}</span></p>
                <p>Maksimal stol sig‘imi: <span className="text-[#F3F4F6] font-mono-num">{settings.maxPlayersCap}</span></p>
                <p>Barcha tungi yurishlardan keyingi sanash: <span className="text-[#E6C785] font-mono-num">{settings.nightFastFinishSec} soniya</span></p>
              </div>
              <button
                type="submit"
                disabled={busyId === 'settings'}
                className="px-4 py-2 rounded-lg brass-btn text-xs font-semibold disabled:opacity-50"
              >
                Saqlash
              </button>
            </form>

            <section className="luxury-card rounded-2xl p-6 space-y-5 lg:col-span-2">
              <div className="flex flex-wrap items-center justify-between gap-3">
                <div className="flex items-center gap-2.5">
                  <div className="w-10 h-10 rounded-xl bg-sky-500/15 border border-sky-300/35 flex items-center justify-center text-sky-200 shrink-0">
                    <Snowflake className="w-5 h-5" />
                  </div>
                  <div>
                    <h3 className="font-display text-2xl font-bold text-[#E6C785] leading-tight">
                      Qishki rejim
                    </h3>
                    <p className="text-xs text-[#9299A6]">
                      Barcha foydalanuvchilar uchun sahifani yangilamasdan real vaqtda qo‘llanadi.
                    </p>
                  </div>
                </div>
                <button
                  type="button"
                  role="switch"
                  aria-checked={winterTheme.enabled}
                  disabled={busyId === 'winter-theme'}
                  onClick={() => void handleUpdateWinterTheme({ enabled: !winterTheme.enabled })}
                  className={`px-4 py-2 rounded-lg text-xs font-bold border transition-all disabled:opacity-50 ${
                    winterTheme.enabled
                      ? 'bg-sky-500/25 border-sky-300/70 text-sky-100 shadow-[0_0_16px_rgba(56,189,248,0.28)]'
                      : 'bg-[#090B10] border-[#D5AF65]/35 text-[#9299A6] hover:text-[#F3F4F6]'
                  }`}
                >
                  {winterTheme.enabled ? 'YOQILGAN (ON)' : 'O‘CHIRILGAN (OFF)'}
                </button>
              </div>

              <div className="grid grid-cols-1 md:grid-cols-2 gap-4 pt-2 border-t border-[#D5AF65]/15">
                <div className="flex items-center justify-between gap-3 rounded-xl bg-[#090B10]/55 border border-[#D5AF65]/20 px-4 py-3">
                  <div>
                    <p className="text-sm font-semibold text-[#F3F4F6]">Qor yog‘ishi</p>
                    <p className="text-[11px] text-[#9299A6]">
                      Tunda kuchayadi, kunduzi sekinlashadi
                    </p>
                  </div>
                  <button
                    type="button"
                    role="switch"
                    aria-checked={winterTheme.snowEnabled}
                    disabled={busyId === 'winter-theme'}
                    onClick={() =>
                      void handleUpdateWinterTheme({ snowEnabled: !winterTheme.snowEnabled })
                    }
                    className={`px-3.5 py-1.5 rounded-lg text-xs font-bold border transition-all disabled:opacity-50 ${
                      winterTheme.snowEnabled
                        ? 'bg-sky-500/25 border-sky-300/60 text-sky-100'
                        : 'bg-[#101827] border-[#D5AF65]/30 text-[#9299A6]'
                    }`}
                  >
                    {winterTheme.snowEnabled ? 'ON' : 'OFF'}
                  </button>
                </div>

                <div className="rounded-xl bg-[#090B10]/55 border border-[#D5AF65]/20 px-4 py-3 space-y-2">
                  <p className="text-sm font-semibold text-[#F3F4F6]">Qor miqdori</p>
                  <div className="grid grid-cols-3 gap-2">
                    {(
                      [
                        { id: 'low', label: 'Kam' },
                        { id: 'medium', label: 'O‘rta' },
                        { id: 'high', label: 'Ko‘p' },
                      ] as Array<{ id: SnowIntensity; label: string }>
                    ).map((opt) => {
                      const active = winterTheme.snowIntensity === opt.id;
                      return (
                        <button
                          key={opt.id}
                          type="button"
                          disabled={busyId === 'winter-theme'}
                          onClick={() =>
                            void handleUpdateWinterTheme({ snowIntensity: opt.id })
                          }
                          className={`py-1.5 rounded-lg text-xs font-semibold border transition-all disabled:opacity-50 ${
                            active
                              ? 'bg-sky-500/30 border-sky-300/75 text-white'
                              : 'bg-[#101827] border-[#D5AF65]/25 text-[#9299A6] hover:text-[#F3F4F6]'
                          }`}
                        >
                          {opt.label}
                        </button>
                      );
                    })}
                  </div>
                </div>
              </div>
            </section>

            <section className="luxury-card rounded-2xl p-6 space-y-4">
              <h3 className="font-display text-2xl font-bold text-[#E6C785]">
                Telegram Bot holati
              </h3>
              <div className="space-y-2.5 text-xs">
                <div className="flex items-center justify-between py-2 border-b border-[#D5AF65]/10">
                  <span className="text-[#9299A6]">Token ulanganligi</span>
                  <span className={settings.telegramBotConfigured ? 'text-emerald-300 font-semibold' : 'text-[#FCA5A5]'}>
                    {settings.telegramBotConfigured ? 'Sozlangan' : 'Sozlanmagan'}
                  </span>
                </div>
                <div className="flex items-center justify-between py-2 border-b border-[#D5AF65]/10">
                  <span className="text-[#9299A6]">Ishlash rejimi</span>
                  <span className="font-mono-num text-[#E6C785]">{settings.telegramBotMode}</span>
                </div>
                <div className="flex items-center justify-between py-2 border-b border-[#D5AF65]/10">
                  <span className="text-[#9299A6]">Bot username</span>
                  <span className="font-mono-num text-[#F3F4F6]">
                    {settings.telegramBotUsername ? `@${settings.telegramBotUsername}` : '—'}
                  </span>
                </div>
              </div>
              <p className="text-[11px] text-[#9299A6] leading-relaxed">
                Xavfsizlik sababli bot tokeni va webhook sirlari faqat server muhitida (.env) saqlanadi va bu yerda ko‘rsatilmaydi.
              </p>
            </section>
          </div>
        )}
      </main>

      {/* Adjust Hearts Modal */}
      <ModalDialog
        open={Boolean(heartsTarget)}
        title="Balansni o‘zgartirish (🚬)"
        onClose={() => setHeartsTarget(null)}
      >
        {heartsTarget && (
          <form onSubmit={handleHeartsSubmit} className="space-y-3.5 text-xs">
            <p className="text-[#F3F4F6]">
              O‘yinchi: <span className="font-semibold text-[#E6C785]">{heartsTarget.displayName}</span> (hozir: {heartsTarget.hearts} 🚬)
            </p>
            <div>
              <label className="block text-[#E6C785] mb-1">Miqdor (+ qo‘shish, - ayirish)</label>
              <input
                type="number"
                value={heartsAmount}
                onChange={(e) => setHeartsAmount(e.target.value)}
                className="w-full px-3 py-2 rounded-lg bg-[#090B10] border border-[#D5AF65]/30 text-sm text-[#F3F4F6]"
              />
            </div>
            <div>
              <label className="block text-[#E6C785] mb-1">Sabab (majburiy)</label>
              <input
                type="text"
                required
                minLength={3}
                maxLength={120}
                value={heartsReason}
                onChange={(e) => setHeartsReason(e.target.value)}
                placeholder="Masalan: Turnir mukofoti yoki jarima"
                className="w-full px-3 py-2 rounded-lg bg-[#090B10] border border-[#D5AF65]/30 text-sm text-[#F3F4F6]"
              />
            </div>
            <div className="flex justify-end gap-2">
              <button
                type="button"
                onClick={() => setHeartsTarget(null)}
                className="px-4 py-2 rounded-lg border border-[#D5AF65]/30 text-[#9299A6]"
              >
                Bekor
              </button>
              <button
                type="submit"
                disabled={busyId === heartsTarget.id}
                className="px-4 py-2 rounded-lg brass-btn font-semibold disabled:opacity-50"
              >
                Saqlash
              </button>
            </div>
          </form>
        )}
      </ModalDialog>

      {/* Ban Modal */}
      <ModalDialog
        open={Boolean(banTarget)}
        title="Foydalanuvchini bloklash"
        onClose={() => setBanTarget(null)}
      >
        {banTarget && (
          <form onSubmit={handleBanSubmit} className="space-y-3.5 text-xs">
            <p className="text-[#F3F4F6]">
              <span className="font-semibold text-[#FCA5A5]">{banTarget.displayName}</span> (@{banTarget.username}) bloklanadi va barcha faol sessiyalari yopiladi.
            </p>
            <div>
              <label className="block text-[#E6C785] mb-1">Muddat</label>
              <select
                value={banDuration}
                onChange={(e) => setBanDuration(e.target.value)}
                className="w-full px-3 py-2 rounded-lg bg-[#090B10] border border-[#D5AF65]/30 text-sm text-[#F3F4F6]"
              >
                <option value="0">Doimiy blok</option>
                <option value="60">1 soat</option>
                <option value="1440">1 kun</option>
                <option value="10080">7 kun</option>
                <option value="43200">30 kun</option>
              </select>
            </div>
            <div>
              <label className="block text-[#E6C785] mb-1">Sabab</label>
              <input
                type="text"
                maxLength={200}
                value={banReason}
                onChange={(e) => setBanReason(e.target.value)}
                placeholder="Bloklash sababini yozing..."
                className="w-full px-3 py-2 rounded-lg bg-[#090B10] border border-[#D5AF65]/30 text-sm text-[#F3F4F6]"
              />
            </div>
            <div className="flex justify-end gap-2">
              <button
                type="button"
                onClick={() => setBanTarget(null)}
                className="px-4 py-2 rounded-lg border border-[#D5AF65]/30 text-[#9299A6]"
              >
                Bekor
              </button>
              <button
                type="submit"
                disabled={busyId === banTarget.id}
                className="px-4 py-2 rounded-lg bg-[#B52B35] hover:bg-[#B93838] text-[#F3F4F6] font-semibold disabled:opacity-50"
              >
                Bloklash
              </button>
            </div>
          </form>
        )}
      </ModalDialog>

      {/* Mute Modal */}
      <ModalDialog
        open={Boolean(muteTarget)}
        title="Suhbat cheklovi (Mute)"
        onClose={() => setMuteTarget(null)}
      >
        {muteTarget && (
          <form onSubmit={handleMuteSubmit} className="space-y-3.5 text-xs">
            <p className="text-[#F3F4F6]">
              O‘yinchi: <span className="font-semibold text-[#E6C785]">{muteTarget.displayName}</span>
            </p>
            <div>
              <label className="block text-[#E6C785] mb-1">Muddat (daqiqa)</label>
              <select
                value={muteDuration}
                onChange={(e) => setMuteDuration(e.target.value)}
                className="w-full px-3 py-2 rounded-lg bg-[#090B10] border border-[#D5AF65]/30 text-sm text-[#F3F4F6]"
              >
                <option value="15">15 daqiqa</option>
                <option value="30">30 daqiqa</option>
                <option value="60">1 soat</option>
                <option value="180">3 soat</option>
                <option value="1440">24 soat</option>
              </select>
            </div>
            <div>
              <label className="block text-[#E6C785] mb-1">Sabab</label>
              <input
                type="text"
                maxLength={200}
                value={muteReason}
                onChange={(e) => setMuteReason(e.target.value)}
                placeholder="Masalan: Haqorat yoki spam"
                className="w-full px-3 py-2 rounded-lg bg-[#090B10] border border-[#D5AF65]/30 text-sm text-[#F3F4F6]"
              />
            </div>
            <div className="flex justify-end gap-2">
              <button
                type="button"
                onClick={() => setMuteTarget(null)}
                className="px-4 py-2 rounded-lg border border-[#D5AF65]/30 text-[#9299A6]"
              >
                Bekor
              </button>
              <button
                type="submit"
                disabled={busyId === muteTarget.id}
                className="px-4 py-2 rounded-lg brass-btn font-semibold disabled:opacity-50"
              >
                Mute qo‘yish
              </button>
            </div>
          </form>
        )}
      </ModalDialog>

      {/* Report Review Modal */}
      <ModalDialog
        open={Boolean(reportTarget)}
        title={reportStatusChoice === 'resolved' ? 'Shikoyatni hal qilish' : 'Shikoyatni rad etish'}
        onClose={() => setReportTarget(null)}
      >
        {reportTarget && (
          <form onSubmit={handleReportSubmit} className="space-y-3.5 text-xs">
            <p className="text-[#F3F4F6]">
              {reportTarget.reporterUsername} → <span className="text-[#E6C785] font-semibold">{reportTarget.targetUsername}</span> ({reportTarget.reason})
            </p>
            <div>
              <label className="block text-[#E6C785] mb-1">Admin javobi / izoh</label>
              <textarea
                rows={3}
                maxLength={240}
                value={reportNote}
                onChange={(e) => setReportNote(e.target.value)}
                placeholder="Qabul qilingan chora haqida qisqa izoh..."
                className="w-full px-3 py-2 rounded-lg bg-[#090B10] border border-[#D5AF65]/30 text-sm text-[#F3F4F6]"
              />
            </div>
            <div className="flex justify-end gap-2">
              <button
                type="button"
                onClick={() => setReportTarget(null)}
                className="px-4 py-2 rounded-lg border border-[#D5AF65]/30 text-[#9299A6]"
              >
                Bekor
              </button>
              <button
                type="submit"
                disabled={busyId === reportTarget.id}
                className="px-4 py-2 rounded-lg brass-btn font-semibold disabled:opacity-50"
              >
                Tasdiqlash
              </button>
            </div>
          </form>
        )}
      </ModalDialog>

      {/* Password Reset Code Modal */}
      <ModalDialog
        open={Boolean(issuedReset)}
        title="Bir martalik tiklash kodi"
        onClose={() => setIssuedReset(null)}
      >
        {issuedReset && (
          <div className="space-y-3 text-xs">
            <p className="text-[#F3F4F6]">
              <span className="font-semibold text-[#E6C785]">{issuedReset.username}</span> uchun parolni tiklash kodi ({issuedReset.expiresMinutes} daqiqa amal qiladi):
            </p>
            <div className="rounded-xl border border-[#D5AF65]/45 bg-[#090B10] p-4 text-center font-mono-num text-2xl font-bold tracking-widest text-[#E6C785]">
              {issuedReset.code}
            </div>
            <p className="text-[#9299A6]">
              Foydalanuvchi kirish sahifasidagi «Parol tiklash» bo‘limida ushbu kodni kiritib parolini yangilashi mumkin.
            </p>
          </div>
        )}
      </ModalDialog>

      {/* Create User / Admin Modal */}
      <ModalDialog
        open={createUserOpen}
        title="Yangi foydalanuvchi yoki Admin qo‘shish"
        onClose={() => setCreateUserOpen(false)}
      >
        <form onSubmit={handleCreateUser} className="space-y-3 text-xs">
          <div>
            <label className="block text-[#E6C785] mb-1">Telegram ID (majburiy)</label>
            <input
              type="text"
              required
              pattern="\d{4,20}"
              value={newUserTgId}
              onChange={(e) => setNewUserTgId(e.target.value)}
              placeholder="Masalan: 123456789"
              className="w-full px-3 py-2 rounded-lg bg-[#090B10] border border-[#D5AF65]/30 font-mono-num text-[#F3F4F6]"
            />
          </div>
          <div className="grid grid-cols-2 gap-2.5">
            <div>
              <label className="block text-[#E6C785] mb-1">Ism</label>
              <input
                type="text"
                value={newUserName}
                onChange={(e) => setNewUserName(e.target.value)}
                placeholder="Sardorbek"
                className="w-full px-3 py-2 rounded-lg bg-[#090B10] border border-[#D5AF65]/30 text-[#F3F4F6]"
              />
            </div>
            <div>
              <label className="block text-[#E6C785] mb-1">Username</label>
              <input
                type="text"
                value={newUserUsername}
                onChange={(e) => setNewUserUsername(e.target.value)}
                placeholder="sardor_uz"
                className="w-full px-3 py-2 rounded-lg bg-[#090B10] border border-[#D5AF65]/30 text-[#F3F4F6]"
              />
            </div>
          </div>
          <div className="grid grid-cols-2 sm:grid-cols-4 gap-2.5">
            <div>
              <label className="block text-[#E6C785] mb-1">Rol</label>
              <select
                value={newUserRole}
                onChange={(e) => setNewUserRole(e.target.value === 'admin' ? 'admin' : 'user')}
                className="w-full px-2.5 py-2 rounded-lg bg-[#090B10] border border-[#D5AF65]/30 text-[#F3F4F6]"
              >
                <option value="user">O‘yinchi</option>
                <option value="admin">Admin</option>
              </select>
            </div>
            <div>
              <label className="block text-[#E6C785] mb-1">Balans (🚬)</label>
              <input
                type="number"
                value={newUserHearts}
                onChange={(e) => setNewUserHearts(e.target.value)}
                className="w-full px-2.5 py-2 rounded-lg bg-[#090B10] border border-[#D5AF65]/30 font-mono-num text-[#F3F4F6]"
              />
            </div>
            <div>
              <label className="block text-[#E6C785] mb-1">Bepul o‘yin</label>
              <input
                type="number"
                value={newUserFreeGames}
                onChange={(e) => setNewUserFreeGames(e.target.value)}
                className="w-full px-2.5 py-2 rounded-lg bg-[#090B10] border border-[#D5AF65]/30 font-mono-num text-[#F3F4F6]"
              />
            </div>
            <div>
              <label className="block text-[#E6C785] mb-1">Reyting</label>
              <input
                type="number"
                value={newUserRating}
                onChange={(e) => setNewUserRating(e.target.value)}
                className="w-full px-2.5 py-2 rounded-lg bg-[#090B10] border border-[#D5AF65]/30 font-mono-num text-[#F3F4F6]"
              />
            </div>
          </div>
          <div className="flex justify-end gap-2 pt-1">
            <button
              type="button"
              onClick={() => setCreateUserOpen(false)}
              className="px-4 py-2 rounded-lg border border-[#D5AF65]/30 text-[#9299A6]"
            >
              Bekor
            </button>
            <button
              type="submit"
              disabled={busyId === 'user-create'}
              className="px-4 py-2 rounded-lg brass-btn font-semibold disabled:opacity-50"
            >
              Saqlash
            </button>
          </div>
        </form>
      </ModalDialog>

      {/* Edit User Modal */}
      <ModalDialog
        open={Boolean(editUserTarget)}
        title="Foydalanuvchini tahrirlash"
        onClose={() => setEditUserTarget(null)}
      >
        {editUserTarget && (
          <form onSubmit={handleUpdateUser} className="space-y-3 text-xs">
            <div className="grid grid-cols-2 gap-2.5">
              <div>
                <label className="block text-[#E6C785] mb-1">Ism</label>
                <input
                  type="text"
                  required
                  minLength={2}
                  maxLength={32}
                  value={editUserName}
                  onChange={(e) => setEditUserName(e.target.value)}
                  className="w-full px-3 py-2 rounded-lg bg-[#090B10] border border-[#D5AF65]/30 text-[#F3F4F6]"
                />
              </div>
              <div>
                <label className="block text-[#E6C785] mb-1">Username</label>
                <input
                  type="text"
                  required
                  minLength={3}
                  maxLength={20}
                  value={editUserUsername}
                  onChange={(e) => setEditUserUsername(e.target.value)}
                  className="w-full px-3 py-2 rounded-lg bg-[#090B10] border border-[#D5AF65]/30 text-[#F3F4F6]"
                />
              </div>
            </div>
            <div className={usersData.canViewTelegramPii ? 'grid grid-cols-2 gap-2.5' : ''}>
              {usersData.canViewTelegramPii && (
                <div>
                  <label className="block text-[#E6C785] mb-1">Telegram ID</label>
                  <input
                    type="text"
                    value={editUserTgId}
                    onChange={(e) => setEditUserTgId(e.target.value)}
                    placeholder="Bo‘sh = bog‘lanmagan"
                    className="w-full px-3 py-2 rounded-lg bg-[#090B10] border border-[#D5AF65]/30 font-mono-num text-[#F3F4F6]"
                  />
                </div>
              )}
              <div>
                <label className="block text-[#E6C785] mb-1">Rol</label>
                <select
                  value={editUserRole}
                  onChange={(e) => setEditUserRole(e.target.value === 'admin' ? 'admin' : 'user')}
                  className="w-full px-3 py-2 rounded-lg bg-[#090B10] border border-[#D5AF65]/30 text-[#F3F4F6]"
                >
                  <option value="user">O‘yinchi</option>
                  <option value="admin">Admin</option>
                </select>
              </div>
            </div>
            <div className="grid grid-cols-3 gap-2.5">
              <div>
                <label className="block text-[#E6C785] mb-1">Balans (🚬)</label>
                <input
                  type="number"
                  min={0}
                  value={editUserHearts}
                  onChange={(e) => setEditUserHearts(e.target.value)}
                  className="w-full px-3 py-2 rounded-lg bg-[#090B10] border border-[#D5AF65]/30 font-mono-num text-[#F3F4F6]"
                />
              </div>
              <div>
                <label className="block text-[#E6C785] mb-1">Bepul o‘yin</label>
                <input
                  type="number"
                  min={0}
                  value={editUserFreeGames}
                  onChange={(e) => setEditUserFreeGames(e.target.value)}
                  className="w-full px-3 py-2 rounded-lg bg-[#090B10] border border-[#D5AF65]/30 font-mono-num text-[#F3F4F6]"
                />
              </div>
              <div>
                <label className="block text-[#E6C785] mb-1">Reyting</label>
                <input
                  type="number"
                  min={0}
                  value={editUserRating}
                  onChange={(e) => setEditUserRating(e.target.value)}
                  className="w-full px-3 py-2 rounded-lg bg-[#090B10] border border-[#D5AF65]/30 font-mono-num text-[#F3F4F6]"
                />
              </div>
            </div>
            <div className="flex justify-end gap-2 pt-1">
              <button
                type="button"
                onClick={() => setEditUserTarget(null)}
                className="px-4 py-2 rounded-lg border border-[#D5AF65]/30 text-[#9299A6]"
              >
                Bekor
              </button>
              <button
                type="submit"
                disabled={busyId === `user-edit-${editUserTarget.id}`}
                className="px-4 py-2 rounded-lg brass-btn font-semibold disabled:opacity-50"
              >
                Saqlash
              </button>
            </div>
          </form>
        )}
      </ModalDialog>

      {/* Delete User Confirm Modal */}
      <ModalDialog
        open={Boolean(deleteUserTarget)}
        title="Foydalanuvchini o‘chirish"
        onClose={() => setDeleteUserTarget(null)}
      >
        {deleteUserTarget && (
          <div className="space-y-4 text-xs">
            <p className="text-[#F3F4F6] leading-relaxed">
              <span className="font-semibold text-[#FCA5A5]">{deleteUserTarget.displayName}</span> (@{deleteUserTarget.username}) hisobi va unga tegishli barcha sessiyalar butunlay o‘chiriladi. Davom etasizmi?
            </p>
            <div className="flex justify-end gap-2">
              <button
                type="button"
                onClick={() => setDeleteUserTarget(null)}
                className="px-4 py-2 rounded-lg border border-[#D5AF65]/30 text-[#9299A6]"
              >
                Bekor
              </button>
              <button
                type="button"
                disabled={busyId === `user-del-${deleteUserTarget.id}`}
                onClick={() => void handleConfirmDeleteUser()}
                className="px-4 py-2 rounded-lg bg-[#B52B35] hover:bg-[#B93838] text-[#F3F4F6] font-semibold disabled:opacity-50"
              >
                Ha, o‘chirish
              </button>
            </div>
          </div>
        )}
      </ModalDialog>

      {/* Edit Room Modal */}
      <ModalDialog
        open={Boolean(editRoomTarget)}
        title="Xonani tahrirlash"
        onClose={() => setEditRoomTarget(null)}
      >
        {editRoomTarget && (
          <form onSubmit={handleUpdateRoom} className="space-y-3 text-xs">
            <div>
              <label className="block text-[#E6C785] mb-1">Xona nomi</label>
              <input
                type="text"
                required
                minLength={3}
                maxLength={36}
                value={editRoomName}
                onChange={(e) => setEditRoomName(e.target.value)}
                className="w-full px-3 py-2 rounded-lg bg-[#090B10] border border-[#D5AF65]/30 text-[#F3F4F6]"
              />
            </div>
            <div>
              <label className="block text-[#E6C785] mb-1">Maksimal o‘yinchilar (6–15)</label>
              <input
                type="number"
                min={6}
                max={15}
                value={editRoomMaxPlayers}
                onChange={(e) => setEditRoomMaxPlayers(e.target.value)}
                className="w-full px-3 py-2 rounded-lg bg-[#090B10] border border-[#D5AF65]/30 font-mono-num text-[#F3F4F6]"
              />
            </div>
            <label className="flex items-center gap-2 text-[#F3F4F6] cursor-pointer">
              <input
                type="checkbox"
                checked={editRoomPrivate}
                onChange={(e) => setEditRoomPrivate(e.target.checked)}
                className="accent-[#D5AF65]"
              />
              Shaxsiy (Private) xona
            </label>
            <div className="flex justify-end gap-2 pt-1">
              <button
                type="button"
                onClick={() => setEditRoomTarget(null)}
                className="px-4 py-2 rounded-lg border border-[#D5AF65]/30 text-[#9299A6]"
              >
                Bekor
              </button>
              <button
                type="submit"
                disabled={busyId === `room-edit-${editRoomTarget.id}`}
                className="px-4 py-2 rounded-lg brass-btn font-semibold disabled:opacity-50"
              >
                Saqlash
              </button>
            </div>
          </form>
        )}
      </ModalDialog>

      {/* Edit Product Modal */}
      <ModalDialog
        open={Boolean(editProductTarget)}
        title="Mahsulotni tahrirlash"
        onClose={() => setEditProductTarget(null)}
      >
        {editProductTarget && (
          <form
            onSubmit={(e) => {
              e.preventDefault();
              const parsedPrice = parseStrictInteger(editProdPrice);
              if (parsedPrice === null || parsedPrice < 0 || parsedPrice > 100000) {
                pushToast('Mahsulot narxi 0 dan 100 000 gacha butun son bo‘lishi kerak.', 'error');
                return;
              }
              void handleUpdateProduct(editProductTarget.id, {
                name: editProdName.trim(),
                description: editProdDesc.trim(),
                priceHearts: parsedPrice,
                isActive: editProdActive,
              });
            }}
            className="space-y-3 text-xs"
          >
            <div>
              <label className="block text-[#E6C785] mb-1">Nomi</label>
              <input
                type="text"
                required
                minLength={2}
                value={editProdName}
                onChange={(e) => setEditProdName(e.target.value)}
                className="w-full px-3 py-2 rounded-lg bg-[#090B10] border border-[#D5AF65]/30 text-[#F3F4F6]"
              />
            </div>
            <div>
              <label className="block text-[#E6C785] mb-1">Tavsif</label>
              <textarea
                rows={2}
                value={editProdDesc}
                onChange={(e) => setEditProdDesc(e.target.value)}
                className="w-full px-3 py-2 rounded-lg bg-[#090B10] border border-[#D5AF65]/30 text-[#F3F4F6]"
              />
            </div>
            <div>
              <label className="block text-[#E6C785] mb-1">Narxi (🚬)</label>
              <input
                type="number"
                min={0}
                max={100000}
                value={editProdPrice}
                onChange={(e) => setEditProdPrice(e.target.value)}
                className="w-full px-3 py-2 rounded-lg bg-[#090B10] border border-[#D5AF65]/30 font-mono-num text-[#F3F4F6]"
              />
            </div>
            <label className="flex items-center gap-2 text-[#F3F4F6] cursor-pointer">
              <input
                type="checkbox"
                checked={editProdActive}
                onChange={(e) => setEditProdActive(e.target.checked)}
                className="accent-[#D5AF65]"
              />
              Do‘konda faol
            </label>
            <div className="flex justify-end gap-2 pt-1">
              <button
                type="button"
                onClick={() => setEditProductTarget(null)}
                className="px-4 py-2 rounded-lg border border-[#D5AF65]/30 text-[#9299A6]"
              >
                Bekor
              </button>
              <button
                type="submit"
                disabled={busyId === editProductTarget.id}
                className="px-4 py-2 rounded-lg brass-btn font-semibold disabled:opacity-50"
              >
                Saqlash
              </button>
            </div>
          </form>
        )}
      </ModalDialog>

      {/* Edit Heart Package Modal */}
      <ModalDialog
        open={Boolean(editPackageTarget)}
        title="🚬 to‘plamini tahrirlash"
        onClose={() => setEditPackageTarget(null)}
      >
        {editPackageTarget && (
          <form onSubmit={handleUpdateHeartPackage} className="space-y-3 text-xs">
            <div>
              <label className="block text-[#E6C785] mb-1">To‘plam nomi</label>
              <input
                type="text"
                required
                minLength={2}
                value={editPkgTitle}
                onChange={(e) => setEditPkgTitle(e.target.value)}
                className="w-full px-3 py-2 rounded-lg bg-[#090B10] border border-[#D5AF65]/30 text-[#F3F4F6]"
              />
            </div>
            <div className="grid grid-cols-3 gap-2.5">
              <div>
                <label className="block text-[#E6C785] mb-1">Miqdor (🚬)</label>
                <input
                  type="number"
                  required
                  min={1}
                  value={editPkgHearts}
                  onChange={(e) => setEditPkgHearts(e.target.value)}
                  className="w-full px-3 py-2 rounded-lg bg-[#090B10] border border-[#D5AF65]/30 font-mono-num text-[#F3F4F6]"
                />
              </div>
              <div>
                <label className="block text-[#E6C785] mb-1">So‘m narxi</label>
                <input
                  type="number"
                  required
                  min={1000}
                  value={editPkgUzs}
                  onChange={(e) => setEditPkgUzs(e.target.value)}
                  className="w-full px-3 py-2 rounded-lg bg-[#090B10] border border-[#D5AF65]/30 font-mono-num text-[#F3F4F6]"
                />
              </div>
              <div>
                <label className="block text-[#E6C785] mb-1">Stars narxi</label>
                <input
                  type="number"
                  required
                  min={1}
                  value={editPkgStars}
                  onChange={(e) => setEditPkgStars(e.target.value)}
                  className="w-full px-3 py-2 rounded-lg bg-[#090B10] border border-[#D5AF65]/30 font-mono-num text-[#F3F4F6]"
                />
              </div>
            </div>
            <div>
              <label className="block text-[#E6C785] mb-1">Bonus yorliq</label>
              <input
                type="text"
                value={editPkgBonus}
                onChange={(e) => setEditPkgBonus(e.target.value)}
                placeholder="Masalan: +20% bonus"
                className="w-full px-3 py-2 rounded-lg bg-[#090B10] border border-[#D5AF65]/30 text-[#F3F4F6]"
              />
            </div>
            <label className="flex items-center gap-2 text-[#F3F4F6] cursor-pointer">
              <input
                type="checkbox"
                checked={editPkgActive}
                onChange={(e) => setEditPkgActive(e.target.checked)}
                className="accent-[#D5AF65]"
              />
              Sotuvda faol
            </label>
            <div className="flex justify-end gap-2 pt-1">
              <button
                type="button"
                onClick={() => setEditPackageTarget(null)}
                className="px-4 py-2 rounded-lg border border-[#D5AF65]/30 text-[#9299A6]"
              >
                Bekor
              </button>
              <button
                type="submit"
                disabled={busyId === `pkg-edit-${editPackageTarget.id}`}
                className="px-4 py-2 rounded-lg brass-btn font-semibold disabled:opacity-50"
              >
                Saqlash
              </button>
            </div>
          </form>
        )}
      </ModalDialog>

      {/* Edit Table Theme Modal */}
      <ModalDialog
        open={Boolean(editThemeTarget)}
        title="Stol fonini tahrirlash"
        onClose={() => setEditThemeTarget(null)}
      >
        {editThemeTarget && (
          <form onSubmit={handleUpdateThemeModal} className="space-y-3 text-xs">
            <div>
              <label className="block text-[#E6C785] mb-1">Nomi</label>
              <input
                type="text"
                required
                minLength={2}
                value={editThemeName}
                onChange={(e) => setEditThemeName(e.target.value)}
                className="w-full px-3 py-2 rounded-lg bg-[#090B10] border border-[#D5AF65]/30 text-[#F3F4F6]"
              />
            </div>
            <div>
              <label className="block text-[#E6C785] mb-1">Tavsifi</label>
              <textarea
                rows={2}
                value={editThemeDesc}
                onChange={(e) => setEditThemeDesc(e.target.value)}
                className="w-full px-3 py-2 rounded-lg bg-[#090B10] border border-[#D5AF65]/30 text-[#F3F4F6]"
              />
            </div>
            <div>
              <label className="block text-[#E6C785] mb-1">Narxi (🚬)</label>
              <input
                type="number"
                min={0}
                max={100000}
                value={editThemePrice}
                onChange={(e) => setEditThemePrice(e.target.value)}
                className="w-full px-3 py-2 rounded-lg bg-[#090B10] border border-[#D5AF65]/30 font-mono-num text-[#F3F4F6]"
              />
            </div>
            <div className="flex justify-end gap-2 pt-1">
              <button
                type="button"
                onClick={() => setEditThemeTarget(null)}
                className="px-4 py-2 rounded-lg border border-[#D5AF65]/30 text-[#9299A6]"
              >
                Bekor
              </button>
              <button
                type="submit"
                disabled={busyId === `theme-edit-${editThemeTarget.id}`}
                className="px-4 py-2 rounded-lg brass-btn font-semibold disabled:opacity-50"
              >
                Saqlash
              </button>
            </div>
          </form>
        )}
      </ModalDialog>
    </div>
  );
}
