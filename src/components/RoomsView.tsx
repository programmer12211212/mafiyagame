import { useState } from 'react';
import { BookOpen, ChevronRight, Eye, Flame, KeyRound, Lock, Plus, Swords, Trophy, Zap } from 'lucide-react';
import { api } from '../api/client';
import type { BattleSummary, RoomStateSnapshot, RoomSummary, UserProfile } from '../game/types';
import { Avatar } from './Avatar';
import { SkeletonBlock, useToast } from './UiPrimitives';

export function RoomsView({
  user,
  rooms,
  loadingRooms = false,
  liveBattles = [],
  onWatchBattle,
  onOpenBattleTab,
  onJoinedRoom,
  onOpenRules,
  onOpenProfile,
  onOpenShop,
  onOpenWallOfFame,
}: {
  user: UserProfile;
  rooms: RoomSummary[];
  loadingRooms?: boolean;
  liveBattles?: BattleSummary[];
  onWatchBattle?: (battleId: string) => void;
  onOpenBattleTab?: () => void;
  onJoinedRoom: (room: RoomStateSnapshot) => void;
  onOpenRules: () => void;
  onOpenProfile: () => void;
  onOpenShop?: () => void;
  onOpenWallOfFame?: () => void;
}) {
  const { pushToast } = useToast();
  const entryFeeHearts = rooms[0]?.entryFee ?? 55;
  const cantAffordEntry = entryFeeHearts > 0 && user.hearts < entryFeeHearts;
  const [showCreate, setShowCreate] = useState(false);
  const [showCodeJoin, setShowCodeJoin] = useState(false);
  const [roomName, setRoomName] = useState('');
  const [maxPlayers, setMaxPlayers] = useState(10);
  const [isPrivate, setIsPrivate] = useState(true);
  const [joinCode, setJoinCode] = useState('');
  const [busyId, setBusyId] = useState<string | null>(null);

  const handleQuickJoin = async () => {
    setBusyId('quick');
    try {
      const res = await api.quickJoin();
      onJoinedRoom(res.room);
    } catch (err) {
      pushToast(err instanceof Error ? err.message : 'Tezkor o‘yinga kirishda xatolik.', 'error');
    } finally {
      setBusyId(null);
    }
  };

  const handleCreate = async (e: React.FormEvent) => {
    e.preventDefault();
    setBusyId('create');
    try {
      const res = await api.createRoom({ name: roomName, maxPlayers, isPrivate });
      setRoomName('');
      setShowCreate(false);
      pushToast(
        res.room.roomType === 'private' && res.room.code
          ? `«${res.room.name}» shaxsiy stoli ochildi (Kod: ${res.room.code}).`
          : `«${res.room.name}» stoli ochildi.`,
        'success'
      );
      onJoinedRoom(res.room);
    } catch (err) {
      pushToast(err instanceof Error ? err.message : 'Xona yaratishda xatolik.', 'error');
    } finally {
      setBusyId(null);
    }
  };

  const handleJoinByCode = async (e: React.FormEvent) => {
    e.preventDefault();
    setBusyId('code');
    try {
      const res = await api.joinByCode(joinCode);
      setJoinCode('');
      setShowCodeJoin(false);
      onJoinedRoom(res.room);
    } catch (err) {
      pushToast(err instanceof Error ? err.message : 'Kod bo‘yicha kirishda xatolik.', 'error');
    } finally {
      setBusyId(null);
    }
  };

  const handleJoinOrSpectate = async (room: RoomSummary) => {
    const isPlaying =
      room.phase !== 'lobby' && room.phase !== 'countdown' && room.phase !== 'ended';
    setBusyId(room.id);
    try {
      const res = isPlaying
        ? await api.spectateRoom(room.id)
        : await api.joinRoom(room.id);
      onJoinedRoom(res.room);
    } catch (err) {
      pushToast(err instanceof Error ? err.message : 'Xonaga kirishda xatolik.', 'error');
    } finally {
      setBusyId(null);
    }
  };

  const describeRoomState = (room: RoomSummary) => {
    const specText = room.spectatorCount > 0 ? ` · ${room.spectatorCount} tomoshabin` : '';
    if (room.phase === 'lobby') {
      return room.playerCount === 0
        ? 'bo‘sh'
        : `${room.playerCount}/${room.maxPlayers} o‘yinchi · yig‘ilish`;
    }
    if (room.phase === 'countdown') {
      return `${room.playerCount}/${room.maxPlayers} · boshlanmoqda`;
    }
    if (room.phase === 'night') return `tun · o‘yinda ${room.playerCount} kishi${specText}`;
    if (room.phase === 'morning') return `tong · o‘yinda ${room.playerCount} kishi${specText}`;
    if (room.phase === 'discussion') return `muhokama · o‘yinda ${room.playerCount} kishi${specText}`;
    if (room.phase === 'voting') return `ovoz berish · o‘yinda ${room.playerCount} kishi${specText}`;
    if (room.phase === 'confirm') return `tasdiqlash · o‘yinda ${room.playerCount} kishi${specText}`;
    return `yakunlangan · ${room.playerCount} kishi`;
  };

  return (
    <main className="max-w-6xl mx-auto px-4 sm:px-8 py-6 sm:py-8 space-y-6 animate-page-enter">
      {/* Compact Player Summary Strip */}
      <section className="luxury-card animate-card-rise rounded-2xl overflow-hidden flex flex-col sm:flex-row sm:items-center justify-between gap-4 p-4 sm:px-6 sm:py-4">
        <button
          type="button"
          onClick={onOpenProfile}
          className="flex items-center gap-3.5 text-left group min-w-0"
        >
          <Avatar
            avatarId={user.avatarId}
            avatarUrl={user.avatarUrl}
            username={user.displayName}
            size="md"
          />
          <div className="min-w-0">
            <p className="font-display text-xl sm:text-2xl font-bold text-[#E2C58D] truncate group-hover:text-[#EFE2C0] transition-colors">
              {user.displayName}
            </p>
            <p className="text-xs text-[#9A9F96] flex items-center gap-1.5 min-w-0">
              <span className="truncate">
                @{user.username}{' '}
                <span aria-hidden="true" className="mx-1">
                  ·
                </span>
                <span className="font-mono-num text-[#E9E0CE]">
                  {user.wins} g‘alaba / {user.gamesPlayed} o‘yin
                </span>
              </span>
              <ChevronRight className="w-3.5 h-3.5 text-[#C7A66A] shrink-0" />
            </p>
          </div>
        </button>

        <div className="flex items-center gap-5 sm:gap-6 border-t sm:border-t-0 border-[#C7A66A]/15 pt-3 sm:pt-0 text-xs shrink-0">
          <div>
            <span className="text-[#9A9F96] block text-[11px]">Balans</span>
            <span className="font-mono-num text-base font-bold text-[#E2C58D]">
              {user.hearts}{' '}
              <span aria-hidden="true">🚬</span>
            </span>
          </div>
          <div className="h-7 w-px bg-[#C7A66A]/20" aria-hidden="true" />
          <div>
            <span className="text-[#9A9F96] block text-[11px]">Bepul o‘yin</span>
            <span className="font-mono-num text-base font-bold text-[#E9E0CE]">
              {user.freeGamesLeft}
            </span>
          </div>
        </div>
      </section>

      {/* Live Battles Showcase — visible to EVERY user right on the home screen */}
      {liveBattles.length > 0 && (
        <section className="rounded-2xl battle-arena-bg border border-[#2E9BFF]/40 p-3.5 sm:p-5 space-y-3 text-[#F4F6FF] shadow-xl">
          <div className="flex items-center justify-between gap-2">
            <div className="flex items-center gap-2 min-w-0">
              <span className="inline-flex items-center gap-1.5 px-2 py-0.5 rounded-full bg-rose-500/20 border border-rose-400/55 text-[10px] font-bold text-rose-200 shrink-0">
                <span className="relative flex h-1.5 w-1.5">
                  <span className="animate-ping absolute inline-flex h-full w-full rounded-full bg-rose-400 opacity-75" />
                  <span className="relative inline-flex rounded-full h-1.5 w-1.5 bg-rose-500" />
                </span>
                LIVE
              </span>
              <h2 className="font-display text-lg sm:text-xl font-bold text-[#FFC857] truncate flex items-center gap-1.5">
                <Flame className="w-4 h-4 shrink-0" />
                Jonli Battle’lar ({liveBattles.length})
              </h2>
            </div>
            {onOpenBattleTab && (
              <button
                type="button"
                onClick={onOpenBattleTab}
                className="text-xs font-semibold text-[#7DD3FC] hover:text-white inline-flex items-center gap-1 shrink-0"
              >
                <Swords className="w-3.5 h-3.5" />
                <span>Barchasi</span>
              </button>
            )}
          </div>

          <div className="grid grid-cols-1 md:grid-cols-2 gap-2.5 sm:gap-3">
            {liveBattles.slice(0, 4).map((b) => {
              const s1 = Math.max(0, b.player1.score || 0);
              const s2 = Math.max(0, b.player2?.score || 0);
              const total = s1 + s2;
              const p1Pct = total === 0 ? 50 : Math.round((s1 / total) * 100);
              return (
                <button
                  key={b.id}
                  type="button"
                  onClick={() => onWatchBattle?.(b.id)}
                  className="text-left rounded-xl bg-[#0A0F24]/90 border border-white/15 hover:border-[#FFC857]/60 p-3 space-y-2 transition-all active:scale-[0.99]"
                >
                  <div className="grid grid-cols-[1fr_auto_1fr] items-center gap-2">
                    <div className="flex items-center gap-2 min-w-0">
                      <Avatar
                        avatarId={b.player1.avatarId}
                        avatarUrl={b.player1.avatarUrl}
                        username={b.player1.displayName}
                        size="sm"
                      />
                      <div className="min-w-0">
                        <p className="text-xs font-bold text-[#7DD3FC] truncate">{b.player1.displayName}</p>
                        <p className="font-mono-num text-sm font-black text-white leading-tight">
                          {b.player1.score.toLocaleString('uz-UZ')}
                        </p>
                      </div>
                    </div>

                    <div className="flex flex-col items-center shrink-0">
                      <span className="w-6 h-6 rounded-full bg-[#070B1A] border border-[#FFC857]/70 flex items-center justify-center text-[9px] font-black text-[#FFC857]">
                        VS
                      </span>
                    </div>

                    <div className="flex items-center justify-end gap-2 min-w-0 text-right">
                      <div className="min-w-0">
                        <p className="text-xs font-bold text-[#D8B4FE] truncate">
                          {b.player2?.displayName || 'Raqib'}
                        </p>
                        <p className="font-mono-num text-sm font-black text-white leading-tight">
                          {(b.player2?.score ?? 0).toLocaleString('uz-UZ')}
                        </p>
                      </div>
                      {b.player2 && (
                        <Avatar
                          avatarId={b.player2.avatarId}
                          avatarUrl={b.player2.avatarUrl}
                          username={b.player2.displayName}
                          size="sm"
                        />
                      )}
                    </div>
                  </div>

                  <div className="h-1.5 rounded-full bg-[#060916] overflow-hidden flex">
                    <div
                      className="h-full bg-gradient-to-r from-[#1D4ED8] to-[#2E9BFF] transition-all duration-300"
                      style={{ width: `${p1Pct}%` }}
                    />
                    <div
                      className="h-full bg-gradient-to-l from-[#7E22CE] to-[#A44DFF] transition-all duration-300"
                      style={{ width: `${100 - p1Pct}%` }}
                    />
                  </div>

                  <div className="flex items-center justify-between text-[11px] text-[#9AA3C7]">
                    <span className="inline-flex items-center gap-1 font-mono-num">
                      <Eye className="w-3 h-3 text-[#2E9BFF]" />
                      {b.viewerCount} tomoshabin
                    </span>
                    <span className="font-bold text-[#FFC857]">Tomosha qilish →</span>
                  </div>
                </button>
              );
            })}
          </div>
        </section>
      )}

      {/* Main Split: Active Tables + Action Stack */}
      <div className="grid grid-cols-1 lg:grid-cols-12 gap-5 items-start">
        {/* Left: Table List */}
        <section className="lg:col-span-7 luxury-card rounded-2xl overflow-hidden">
          <div className="px-4 sm:px-5 py-3.5 border-b border-[#C7A66A]/15 flex items-center justify-between">
            <h1 className="font-display text-xl sm:text-2xl font-bold text-[#E2C58D]">
              O‘yin xonalari
            </h1>
            <span className="text-xs font-mono-num text-[#9A9F96]">
              {rooms.length} ta stol
            </span>
          </div>

          {loadingRooms ? (
            <div className="p-4 space-y-3">
              <SkeletonBlock className="h-14" />
              <SkeletonBlock className="h-14" />
              <SkeletonBlock className="h-14" />
            </div>
          ) : rooms.length === 0 ? (
            <div className="p-8 text-center space-y-2">
              <p className="font-display text-xl text-[#E2C58D]">Hozircha ochiq stollar yo‘q</p>
              <p className="text-xs text-[#9A9F96]">
                «Tezkor o‘yin» yoki «Shaxsiy stol» orqali darhol yangi stol oching.
              </p>
            </div>
          ) : (
            <ul className="divide-y divide-[#C7A66A]/12">
              {rooms.map((room, index) => {
                const isPlaying =
                  room.phase !== 'lobby' && room.phase !== 'countdown' && room.phase !== 'ended';
                const isFull = room.playerCount >= room.maxPlayers;

                return (
                  <li
                    key={room.id}
                    style={{ animationDelay: `${Math.min(index * 45, 280)}ms` }}
                    className="animate-card-rise px-4 sm:px-5 py-3 flex items-center justify-between gap-3 hover:bg-[#18231D]/70 transition-colors"
                  >
                    <div className="flex items-center gap-3 min-w-0 flex-1">
                      <div className="w-10 h-10 rounded-lg border border-[#C7A66A]/30 bg-[#0B100E] flex items-center justify-center shrink-0">
                        <svg viewBox="0 0 32 32" className="w-6 h-6" aria-hidden="true">
                          <path
                            d="M9 17 L23 17 L20 10 C19 9 13 9 12 10 Z"
                            fill="#2C302F"
                            stroke="#C7A66A"
                            strokeWidth="1.1"
                          />
                          <ellipse
                            cx="16"
                            cy="18"
                            rx="11"
                            ry="2.6"
                            fill="#18231D"
                            stroke="#C7A66A"
                            strokeWidth="1"
                          />
                          <path d="M10.5 15.6 H21.5" stroke="#C7A66A" strokeWidth="1.2" />
                        </svg>
                      </div>

                      <div className="min-w-0 flex-1">
                        <p className="font-display text-base sm:text-lg font-bold text-[#E9E0CE] truncate leading-tight">
                          {room.name}
                        </p>
                        <p className="text-xs text-[#9A9F96] truncate">
                          {describeRoomState(room)} ·{' '}
                          <span className="font-mono-num text-[#E2C58D]">
                            {room.entryFee ?? entryFeeHearts} 🚬
                          </span>
                        </p>
                      </div>
                    </div>

                    <button
                      type="button"
                      disabled={busyId === room.id || (!isPlaying && isFull)}
                      onClick={() => handleJoinOrSpectate(room)}
                      className={`px-4 py-2 rounded-lg text-xs font-semibold transition-colors whitespace-nowrap shrink-0 inline-flex items-center gap-1.5 ${
                        isPlaying
                          ? 'border border-[#C7A66A]/35 bg-[#0B100E] text-[#E9E0CE] hover:border-[#E2C58D]'
                          : 'brass-btn disabled:opacity-50'
                      }`}
                    >
                      {isPlaying && <Eye className="w-3.5 h-3.5 text-[#C7A66A]" />}
                      {busyId === room.id
                        ? 'Kirilmoqda...'
                        : isPlaying
                          ? 'Tomosha'
                          : isFull
                            ? 'To‘lgan'
                            : 'O‘tirish'}
                    </button>
                  </li>
                );
              })}
            </ul>
          )}
        </section>

        {/* Right: Quick Join, Private Room, Code Join, Rules */}
        <aside className="lg:col-span-5 space-y-3">
          <div className="luxury-card rounded-2xl p-4 space-y-3">
            <div className="flex items-center justify-between text-xs text-[#9A9F96]">
              <span>Stolga tezkor qo‘shilish</span>
              <span className="font-mono-num text-[#E2C58D]">
                Kirish: {entryFeeHearts} 🚬
              </span>
            </div>
            {cantAffordEntry && (
              <div className="rounded-lg border border-[#B93838]/45 bg-[#2A1010]/70 px-3 py-2 flex items-center justify-between gap-2 text-[11px]">
                <span className="text-[#FCA5A5]">
                  Mafia o‘yinida qatnashish uchun {entryFeeHearts} 🚬 kerak
                </span>
                {onOpenShop && (
                  <button
                    type="button"
                    onClick={onOpenShop}
                    className="text-[#E2C58D] underline shrink-0 font-semibold"
                  >
                    Do‘kon
                  </button>
                )}
              </div>
            )}
            <button
              type="button"
              disabled={busyId === 'quick'}
              onClick={handleQuickJoin}
              className="w-full py-3 px-4 rounded-xl brass-btn brass-sheen brass-glint-idle font-display text-xl font-bold flex items-center justify-center gap-2 transition-all active:scale-[0.985] disabled:opacity-60"
            >
              <Zap className="w-4 h-4" />
              {busyId === 'quick' ? 'Tanlanmoqda...' : 'Tezkor o‘yin'}
            </button>
          </div>

          <button
            type="button"
            onClick={() => {
              setShowCreate((v) => !v);
              setShowCodeJoin(false);
            }}
            className="group w-full rounded-xl parchment-card px-4 py-3 flex items-center justify-between gap-3 text-left hover:brightness-95 transition-all hover:-translate-y-0.5 active:scale-[0.99]"
          >
            <div className="flex items-center gap-3">
              <div className="w-9 h-9 rounded-lg bg-[#1C1712]/10 flex items-center justify-center shrink-0 transition-transform duration-200 group-hover:scale-105 group-hover:-rotate-6">
                <Plus className="w-4 h-4 text-[#7C5B2B]" />
              </div>
              <div>
                <p className="font-display text-lg font-bold leading-tight text-[#1C1712]">
                  Shaxsiy stol
                </p>
                <p className="text-xs text-[var(--parchment-ink-muted)]">
                  Yangi ochiq yoki maxfiy xona yaratish
                </p>
              </div>
            </div>
            <ChevronRight className={`w-4 h-4 text-[var(--parchment-ink-muted)] shrink-0 transition-transform duration-200 ${showCreate ? 'rotate-90' : 'group-hover:translate-x-0.5'}`} />
          </button>

          {showCreate && (
            <form
              onSubmit={handleCreate}
              className="luxury-card animate-accordion-in rounded-xl p-4 space-y-3"
            >
              <div>
                <label htmlFor="new-room-name" className="block text-xs text-[#E2C58D] mb-1">
                  Stol nomi
                </label>
                <input
                  id="new-room-name"
                  type="text"
                  required
                  minLength={3}
                  maxLength={36}
                  value={roomName}
                  onChange={(e) => setRoomName(e.target.value)}
                  placeholder="Masalan: Tungi Kengash"
                  className="w-full px-3 py-2 rounded-lg bg-[#0B100E] border border-[#C7A66A]/30 text-sm text-[#E9E0CE] focus:outline-none focus:border-[#E2C58D]"
                />
              </div>

              <div className="grid grid-cols-2 gap-3">
                <div>
                  <label htmlFor="new-room-max" className="block text-xs text-[#E2C58D] mb-1">
                    O‘yinchilar (6–15)
                  </label>
                  <select
                    id="new-room-max"
                    value={maxPlayers}
                    onChange={(e) => setMaxPlayers(Number(e.target.value))}
                    className="w-full px-3 py-2 rounded-lg bg-[#0B100E] border border-[#C7A66A]/30 text-sm text-[#E9E0CE] focus:outline-none focus:border-[#E2C58D]"
                  >
                    {[6, 7, 8, 9, 10, 11, 12, 13, 14, 15].map((num) => (
                      <option key={num} value={num}>
                        {num} o‘yinchi
                      </option>
                    ))}
                  </select>
                </div>

                <label className="flex items-center gap-2 pt-5 text-xs text-[#E9E0CE]/85 cursor-pointer select-none">
                  <input
                    type="checkbox"
                    checked={isPrivate}
                    onChange={(e) => setIsPrivate(e.target.checked)}
                    className="rounded border-[#C7A66A]/40 bg-[#0B100E] accent-[#C7A66A]"
                  />
                  <Lock className="w-3.5 h-3.5 text-[#C7A66A]" />
                  <span>Faqat kod bilan</span>
                </label>
              </div>

              <div className="flex gap-2 pt-1">
                <button
                  type="submit"
                  disabled={busyId === 'create'}
                  className="flex-1 py-2 px-4 rounded-lg brass-btn text-xs font-semibold"
                >
                  {busyId === 'create' ? 'Ochilmoqda...' : 'Stolni ochish'}
                </button>
                <button
                  type="button"
                  onClick={() => setShowCreate(false)}
                  className="py-2 px-3 rounded-lg border border-[#C7A66A]/35 text-xs text-[#B4BAB0] hover:text-[#E9E0CE]"
                >
                  Bekor
                </button>
              </div>
            </form>
          )}

          <button
            type="button"
            onClick={() => {
              setShowCodeJoin((v) => !v);
              setShowCreate(false);
            }}
            className="group w-full rounded-xl parchment-card px-4 py-3 flex items-center justify-between gap-3 text-left hover:brightness-95 transition-all hover:-translate-y-0.5 active:scale-[0.99]"
          >
            <div className="flex items-center gap-3">
              <div className="w-9 h-9 rounded-lg bg-[#1C1712]/10 flex items-center justify-center shrink-0 transition-transform duration-200 group-hover:scale-105 group-hover:-rotate-6">
                <KeyRound className="w-4 h-4 text-[#7C5B2B]" />
              </div>
              <div>
                <p className="font-display text-lg font-bold leading-tight text-[#1C1712]">
                  Kod bilan kirish
                </p>
                <p className="text-xs text-[var(--parchment-ink-muted)]">Do‘stlar stoliga kod orqali</p>
              </div>
            </div>
            <ChevronRight className={`w-4 h-4 text-[var(--parchment-ink-muted)] shrink-0 transition-transform duration-200 ${showCodeJoin ? 'rotate-90' : 'group-hover:translate-x-0.5'}`} />
          </button>

          {showCodeJoin && (
            <form
              onSubmit={handleJoinByCode}
              className="luxury-card animate-accordion-in rounded-xl p-4 flex items-end gap-2"
            >
              <div className="flex-1">
                <label htmlFor="join-room-code" className="block text-xs text-[#E2C58D] mb-1">
                  Stol kodi
                </label>
                <input
                  id="join-room-code"
                  type="text"
                  required
                  value={joinCode}
                  onChange={(e) => setJoinCode(e.target.value)}
                  placeholder="Masalan: 4821"
                  className="w-full px-3 py-2 rounded-lg bg-[#0B100E] border border-[#C7A66A]/30 text-sm font-mono-num text-[#E9E0CE] focus:outline-none focus:border-[#E2C58D]"
                />
              </div>
              <button
                type="submit"
                disabled={busyId === 'code'}
                className="py-2 px-4 rounded-lg brass-btn brass-sheen active:scale-95 transition-transform text-xs font-semibold whitespace-nowrap"
              >
                {busyId === 'code' ? 'Kirilmoqda...' : 'Kirish'}
              </button>
            </form>
          )}

          {onOpenWallOfFame && (
            <button
              type="button"
              onClick={onOpenWallOfFame}
              className="group w-full rounded-xl brass-plaque brass-sheen px-4 py-3 flex items-center justify-between gap-3 text-left transition-all hover:-translate-y-0.5 active:scale-[0.99]"
            >
              <div className="flex items-center gap-3">
                <div className="w-9 h-9 rounded-lg bg-[#2A1C0A]/15 flex items-center justify-center shrink-0 transition-transform duration-200 group-hover:scale-110 group-hover:-rotate-6">
                  <Trophy className="w-4 h-4 text-[var(--plaque-ink)]" />
                </div>
                <div>
                  <p className="font-display text-lg font-bold leading-tight text-[var(--plaque-ink)]">
                    Faxr devori
                  </p>
                  <p className="text-xs text-[var(--plaque-ink-muted)]">
                    Eng kuchli o‘yinchilar reytingi
                  </p>
                </div>
              </div>
              <ChevronRight className="w-4 h-4 text-[var(--plaque-ink-muted)] shrink-0 transition-transform duration-200 group-hover:translate-x-0.5" />
            </button>
          )}

          <button
            type="button"
            onClick={onOpenRules}
            className="group w-full rounded-xl parchment-card px-4 py-3 flex items-center justify-between gap-3 text-left hover:brightness-95 transition-all hover:-translate-y-0.5 active:scale-[0.99]"
          >
            <div className="flex items-center gap-3">
              <div className="w-9 h-9 rounded-lg bg-[#1C1712]/10 flex items-center justify-center shrink-0 transition-transform duration-200 group-hover:scale-105 group-hover:-rotate-6">
                <BookOpen className="w-4 h-4 text-[#7C5B2B]" />
              </div>
              <div>
                <p className="font-display text-lg font-bold leading-tight text-[#1C1712]">
                  Qanday o‘ynaladi
                </p>
                <p className="text-xs text-[var(--parchment-ink-muted)]">Rollar va o‘yin qoidalari</p>
              </div>
            </div>
            <ChevronRight className="w-4 h-4 text-[var(--parchment-ink-muted)] shrink-0 transition-transform duration-200 group-hover:translate-x-0.5" />
          </button>
        </aside>
      </div>
    </main>
  );
}
