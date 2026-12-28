import { useEffect, useMemo, useRef, useState } from 'react';
import { Bot, Check, Copy, LogOut, Mail, Play, Send, ShoppingBag, Trophy } from 'lucide-react';
import { api, type SocketVoiceEvent } from '../api/client';
import type { PublicPlayer, RoomStateSnapshot, UserProfile, VoicePeerState } from '../game/types';
import { VoiceChatManager, type VoiceConnectionStatus } from '../utils/voiceManager';
import { useVisualViewportLock } from '../utils/useVisualViewportLock';
import {
  EmptySeatOutline,
  FeltPerimeterBoard,
  PocketWatchTimer,
  PolaroidSeatCard,
  splitPerimeterSeats,
} from './FeltTableComponents';
import { PlayerDossierModal } from './PlayerDossierModal';
import { RoomInviteModal } from './RoomInviteModal';
import { ShopModal } from './ShopModal';
import { useToast } from './UiPrimitives';
import { VoiceChatBar } from './VoiceChatBar';
import { WallOfFameModal } from './WallOfFameModal';

export function LobbyView({
  user,
  room,
  onRoomUpdated,
  onUserUpdated,
  onLeaveRoom,
  onSendChat,
  onSendVoiceSignal,
  onRegisterVoiceHandler,
  entryFee = 55,
}: {
  user: UserProfile;
  room: RoomStateSnapshot;
  onRoomUpdated: (room: RoomStateSnapshot) => void;
  onUserUpdated: (user: UserProfile) => void;
  onLeaveRoom: () => void;
  onSendChat: (text: string) => void;
  onSendVoiceSignal: (msg: Record<string, unknown>) => boolean;
  onRegisterVoiceHandler: (fn: ((ev: SocketVoiceEvent) => void) | null) => void;
  entryFee?: number;
}) {
  const { pushToast } = useToast();
  const [chatInput, setChatInput] = useState('');
  const [now, setNow] = useState(() => Date.now());
  const [busy, setBusy] = useState(false);
  const [copiedCode, setCopiedCode] = useState(false);
  const [inviteOpen, setInviteOpen] = useState(false);
  const [shopOpen, setShopOpen] = useState(false);
  const [wallOfFameOpen, setWallOfFameOpen] = useState(false);
  const [inspectPlayer, setInspectPlayer] = useState<{
    userId: string;
    displayName: string;
    username: string;
    avatarId: PublicPlayer['avatarId'];
    avatarUrl?: string | null;
  } | null>(null);
  const [voiceStatus, setVoiceStatus] = useState<VoiceConnectionStatus>('idle');
  const [voiceMessage, setVoiceMessage] = useState<string | null>(null);
  const [localVoice, setLocalVoice] = useState({ micOn: false, speaking: false, level: 0 });
  const [voicePeersMap, setVoicePeersMap] = useState<Record<string, VoicePeerState>>({});
  const voiceManagerRef = useRef<VoiceChatManager | null>(null);
  useVisualViewportLock(true);
  const chatListRef = useRef<HTMLDivElement | null>(null);
  const serverOffsetRef = useRef<number>(room.serverNow ? room.serverNow - Date.now() : 0);

  useEffect(() => {
    if (room.serverNow) {
      serverOffsetRef.current = room.serverNow - Date.now();
    }
  }, [room.serverNow]);

  useEffect(() => {
    const el = chatListRef.current;
    if (!el) return;
    el.scrollTop = el.scrollHeight;
  }, [room.messages.length]);

  useEffect(() => {
    if (!room.countdownEndsAt) return;
    setNow(Date.now());
    const t = window.setInterval(() => setNow(Date.now()), 500);
    return () => window.clearInterval(t);
  }, [room.countdownEndsAt]);

  const me = room.players.find((p) => p.userId === user.id);
  const isSpectator = room.isSpectator || !me;
  const isAdminMuted = Boolean(user.mutedUntil && user.mutedUntil > Date.now());
  const voiceAllowed =
    !isSpectator &&
    Boolean(me?.isAlive) &&
    (room.phase === 'lobby' || room.phase === 'countdown');
  const voiceLockReason = isSpectator
    ? 'Tomoshabin ovozga ulanmaydi'
    : 'Ovozli chat tayyor emas';

  useEffect(() => {
    const manager = new VoiceChatManager(user.id, {
      sendSignal: onSendVoiceSignal,
      onStatusChange: (status, message) => {
        setVoiceStatus(status);
        setVoiceMessage(message);
      },
      onLocalAudioState: (st) => {
        setLocalVoice(st);
      },
    });
    voiceManagerRef.current = manager;

    api
      .getVoiceConfig()
      .then((cfg) => manager.configure(cfg))
      .catch(() => {});

    onRegisterVoiceHandler((ev) => {
      if (ev.type === 'voice:peers-state' && ev.roomId === room.id && Array.isArray(ev.peers)) {
        const next: Record<string, VoicePeerState> = {};
        for (const p of ev.peers as VoicePeerState[]) {
          if (p && typeof p.userId === 'string') {
            next[p.userId] = p;
          }
        }
        setVoicePeersMap(next);
        return;
      }
      manager.handleSocketEvent(ev);
    });

    const handlePageExit = () => {
      manager.disconnectAll(true);
    };
    window.addEventListener('pagehide', handlePageExit);
    window.addEventListener('beforeunload', handlePageExit);

    return () => {
      window.removeEventListener('pagehide', handlePageExit);
      window.removeEventListener('beforeunload', handlePageExit);
      onRegisterVoiceHandler(null);
      manager.disconnectAll(true);
      voiceManagerRef.current = null;
    };
  }, [user.id, room.id, onSendVoiceSignal, onRegisterVoiceHandler]);

  useEffect(() => {
    const manager = voiceManagerRef.current;
    if (!manager) return;
    if (voiceAllowed) {
      void manager.joinRoomChannel(room.id);
    } else {
      manager.disconnectAll(true);
      setVoicePeersMap({});
      setLocalVoice({ micOn: false, speaking: false, level: 0 });
    }
  }, [voiceAllowed, room.id]);

  useEffect(() => {
    const handleVisibility = () => {
      if (document.hidden && voiceManagerRef.current?.isMicActive()) {
        voiceManagerRef.current.stopMicrophone();
      }
    };
    document.addEventListener('visibilitychange', handleVisibility);
    return () => document.removeEventListener('visibilitychange', handleVisibility);
  }, []);

  const handleToggleMic = async () => {
    if (!voiceAllowed) {
      pushToast(voiceLockReason, 'info');
      return;
    }
    if (isAdminMuted) {
      pushToast('Administrator tomonidan ovoz cheklovi qo‘yilgan.', 'error');
      return;
    }
    await voiceManagerRef.current?.toggleMicrophone();
  };

  const isHost = room.hostId === user.id;
  const isPrivateRoom = room.roomType === 'private' && Boolean(room.code) && !room.isSpectator;
  const startVotes = room.players.filter((p) => p.hasVotedStart).length;
  const neededForCountdown = Math.floor(room.players.length / 2) + 1;
  const canStartAtAll = room.players.length >= room.minPlayers;
  const denseSeats = room.maxPlayers >= 10;

  const syncedNow = now + serverOffsetRef.current;
  const countdownSec = room.countdownEndsAt
    ? Math.max(0, Math.ceil((room.countdownEndsAt - syncedNow) / 1000))
    : null;

  const handleAction = async (fn: () => Promise<{ room: RoomStateSnapshot }>) => {
    setBusy(true);
    try {
      const res = await fn();
      onRoomUpdated(res.room);
    } catch (err) {
      pushToast(err instanceof Error ? err.message : 'Amal bajarilmadi.', 'error');
    } finally {
      setBusy(false);
    }
  };

  const handleLeave = async () => {
    setBusy(true);
    try {
      await api.leaveRoom(room.id, false);
      onLeaveRoom();
    } catch (err) {
      pushToast(err instanceof Error ? err.message : 'Chiqishda xatolik.', 'error');
    } finally {
      setBusy(false);
    }
  };

  const handleCopyCode = () => {
    if (!room.code) return;
    navigator.clipboard?.writeText(room.code).catch(() => {});
    setCopiedCode(true);
    pushToast(`Stol kodi (${room.code}) nusxalandi.`, 'success');
    window.setTimeout(() => setCopiedCode(false), 1800);
  };

  const handleSendChat = (e: React.FormEvent) => {
    e.preventDefault();
    const clean = chatInput.trim();
    if (!clean) return;
    onSendChat(clean);
    setChatInput('');
  };

  const enrichedPlayers = useMemo(
    () =>
      room.players.map((p) => {
        const peer = voicePeersMap[p.userId];
        const isSelf = p.userId === user.id;
        const micOn = voiceAllowed ? (isSelf ? localVoice.micOn : Boolean(peer?.micOn)) : false;
        const speaking = voiceAllowed
          ? isSelf
            ? localVoice.speaking
            : Boolean(peer?.speaking || p.isSpeaking)
          : Boolean(p.isSpeaking);
        const voiceLevel = voiceAllowed ? (isSelf ? localVoice.level : peer?.level ?? 0) : 0;
        return {
          ...p,
          isMicOn: micOn,
          isSpeaking: speaking,
          voiceLevel,
        };
      }),
    [room.players, voicePeersMap, user.id, voiceAllowed, localVoice]
  );

  const activeSpeakersCount = enrichedPlayers.filter((p) => p.isSpeaking).length;

  const slots = Array.from({ length: room.maxPlayers }, (_, idx) => ({
    seatIndex: idx,
    player: enrichedPlayers.find((p) => p.seatIndex === idx) ?? null,
  }));

  const perimeter = splitPerimeterSeats(slots);

  const renderSlot = (slot: { seatIndex: number; player: RoomStateSnapshot['players'][number] | null }) =>
    slot.player ? (
      <PolaroidSeatCard
        key={slot.player.userId}
        player={slot.player}
        isSelf={slot.player.userId === user.id}
        showLobbyStatus
        dense={denseSeats}
        onInspectProfile={() => setInspectPlayer(slot.player!)}
      />
    ) : (
      <EmptySeatOutline
        key={`empty-${slot.seatIndex}`}
        seatNumber={slot.seatIndex + 1}
        dense={denseSeats}
      />
    );

  const neededPlayers = Math.max(0, room.minPlayers - room.players.length);

  return (
    <main className="game-shell text-[#F3F4F6]">
      <div className="max-w-7xl w-full mx-auto flex-1 min-h-0 flex flex-col gap-1.5 sm:gap-2.5">
        {/* Compact Lobby Header */}
        <header className="walnut-rail rounded-xl px-2.5 sm:px-4 py-1.5 sm:py-2 flex items-center justify-between gap-2 shrink-0">
          <div className="flex items-center gap-2 min-w-0">
            <span className="inline-flex items-center gap-1 font-mono-num text-xs sm:text-sm font-bold text-[#F3F4F6] shrink-0">
              <span aria-hidden="true">🚬</span>
              {user.hearts}
            </span>
            <span className="text-[#D5AF65]/35 hidden sm:inline">|</span>
            <div className="min-w-0 flex items-center gap-2">
              <h1 className="font-display text-sm sm:text-xl font-bold text-[#E6C785] truncate leading-none">
                {room.name}
              </h1>
              {isPrivateRoom && (
                <button
                  type="button"
                  onClick={handleCopyCode}
                  title="Stol kodini nusxalash"
                  className="inline-flex items-center gap-1 px-2 py-0.5 rounded border border-[#D5AF65]/40 bg-[#090B10] text-[10px] sm:text-xs font-mono-num text-[#E6C785] hover:border-[#E6C785] shrink-0"
                >
                  <Copy className="w-3 h-3" />
                  {copiedCode ? 'Nusxalandi' : `Kod: ${room.code}`}
                </button>
              )}
            </div>
          </div>

          <div className="flex items-center gap-1.5 shrink-0">
            <button
              type="button"
              onClick={() => setWallOfFameOpen(true)}
              aria-label="Faxr devori"
              title="Faxr devori"
              className="inline-flex items-center gap-1 px-2 py-1.5 rounded-lg border border-[#D5AF65]/45 text-[#E6C785] hover:bg-[#D5AF65]/15 text-[11px] font-medium transition-colors"
            >
              <Trophy className="w-3.5 h-3.5" />
              <span className="hidden sm:inline">Reyting</span>
            </button>

            <button
              type="button"
              onClick={() => setShopOpen(true)}
              aria-label="Klub do‘koni"
              title="Klub do‘koni"
              className="inline-flex items-center gap-1 px-2 sm:px-2.5 py-1.5 rounded-lg border border-[#D5AF65]/45 text-[#E6C785] hover:bg-[#D5AF65]/15 text-[11px] font-medium transition-colors"
            >
              <ShoppingBag className="w-3.5 h-3.5" />
              <span className="hidden sm:inline">Do‘kon</span>
            </button>

            {isHost && room.players.length < room.minPlayers && (
              <button
                type="button"
                disabled={busy}
                onClick={() => handleAction(() => api.fillBots(room.id, 6))}
                aria-label="Mashq o‘yinchilari"
                className="inline-flex items-center gap-1 px-2 sm:px-3 py-1.5 rounded-lg border border-[#D5AF65]/45 text-[#E6C785] hover:bg-[#D5AF65]/15 text-[11px] font-medium transition-colors"
              >
                <Bot className="w-3.5 h-3.5" />
                <span className="hidden min-[400px]:inline">Mashq o‘yinchilari</span>
              </button>
            )}

            <button
              type="button"
              disabled={busy}
              onClick={handleLeave}
              aria-label="Chiqish"
              className="inline-flex items-center gap-1 px-2 sm:px-3 py-1.5 rounded-lg border border-[#B93838]/55 bg-[#2A1010]/70 text-[#FCA5A5] hover:bg-[#B52B35]/45 text-[11px] font-semibold transition-colors"
            >
              <LogOut className="w-3.5 h-3.5" />
              <span className="hidden sm:inline">Chiqish</span>
            </button>
          </div>
        </header>

        {/* Main Adaptive Stage */}
        <div className="flex-1 min-h-0 flex flex-col lg:grid lg:grid-cols-12 gap-1.5 sm:gap-2.5 lg:gap-3">
          {/* Left / Top: Felt Lobby Board + Action Rail */}
          <div className="flex-[1.35] min-h-0 lg:col-span-8 flex flex-col gap-1.5 sm:gap-2">
            <FeltPerimeterBoard
              badgeText="Yig‘ilish"
              subBadgeText={`${room.players.length}/${room.maxPlayers} o‘yinchi`}
              themeId={user.equippedTableTheme}
              dense={denseSeats}
              topSeats={perimeter.top.map(renderSlot)}
              rightSeats={perimeter.right.map(renderSlot)}
              bottomSeats={perimeter.bottom.map(renderSlot)}
              leftSeats={perimeter.left.map(renderSlot)}
              centerContent={
                <div className="w-full max-w-[196px] min-[390px]:max-w-[238px] sm:max-w-[350px] lg:max-w-[400px] xl:max-w-[465px] h-full min-h-0 flex flex-col items-center justify-center gap-1 sm:gap-2 py-0.5 sm:py-1">
                  <div
                    key={room.phase}
                    className="parchment-card animate-phase-fade w-full shrink-0 rounded-md px-2.5 py-1.5 sm:px-3.5 sm:py-2 flex items-center justify-between gap-2"
                  >
                    <div className="min-w-0">
                      <p className="text-[8px] sm:text-[9px] font-bold tracking-wider uppercase text-[#B52B35] leading-none">
                        {room.phase === 'countdown' ? 'Sanoq' : 'Yig‘ilish'}
                      </p>
                      <p className="font-display text-xs sm:text-base lg:text-lg font-bold leading-tight text-[#101318] truncate">
                        {room.phase === 'countdown' ? 'Boshlanmoqda!' : 'Yig‘ilmoqda'}
                      </p>
                      <p className="text-[8px] sm:text-[10px] lg:text-[11px] text-[#101318]/80 leading-tight truncate">
                        {room.phase === 'countdown' && countdownSec !== null
                          ? `${countdownSec} soniya qoldi`
                          : neededPlayers > 0
                            ? `Yana ${neededPlayers} kishi kerak`
                            : `${neededForCountdown} ovoz kerak`}
                      </p>
                    </div>
                    <PocketWatchTimer
                      label={
                        room.phase === 'countdown' && countdownSec !== null
                          ? `0:${String(countdownSec).padStart(2, '0')}`
                          : `${startVotes}/${room.players.length}`
                      }
                      progress={
                        room.phase === 'countdown' && countdownSec !== null
                          ? countdownSec / 10
                          : room.players.length > 0
                            ? startVotes / room.players.length
                            : 0
                      }
                    />
                  </div>

                  <div className="animate-card-deal hidden min-[340px]:flex flex-col flex-1 min-h-0 w-full max-h-[112px] min-[390px]:max-h-[136px] sm:max-h-[210px] lg:max-h-[265px] bg-[#F4ECDA] p-1 sm:p-1.5 rounded-[4px] border border-[#D5AF65]/55 shadow-[0_14px_32px_rgba(0,0,0,0.62)]">
                    <div className="w-full flex-1 min-h-0 overflow-hidden rounded-[2px] bg-[#101827]">
                      <img
                        src="/src/assets/images/noir_mafia_hero_1798052182317.jpg"
                        alt="Shahar kengashi"
                        className="w-full h-full object-cover object-center"
                      />
                    </div>
                  </div>
                </div>
              }
            />

            {/* Compact Ready, Invite & Start Rail */}
            <section className="walnut-rail rounded-xl px-2 sm:px-4 py-1.5 sm:py-2 shrink-0 flex items-center justify-between gap-1.5 sm:gap-2">
              <div className="flex items-center gap-1.5 shrink-0">
                {!room.isSpectator && (
                  <button
                    type="button"
                    onClick={() => setInviteOpen(true)}
                    aria-label="Do‘stni taklif qilish"
                    title="Do‘stni chaqirish"
                    className="inline-flex items-center gap-1 px-2 sm:px-2.5 py-1.5 rounded-lg border border-[#D5AF65]/45 bg-[#090B10]/85 text-[#E6C785] hover:bg-[#D5AF65]/15 text-[11px] font-semibold transition-all active:scale-95 shrink-0"
                  >
                    <Mail className="w-3.5 h-3.5" />
                    <span className="hidden min-[400px]:inline">Do‘stni chaqirish</span>
                  </button>
                )}

                <button
                  type="button"
                  disabled={busy}
                  onClick={() => handleAction(() => api.toggleReady(room.id))}
                  className={`inline-flex items-center gap-1 px-2.5 sm:px-3 py-1.5 rounded-lg text-[11px] sm:text-xs font-semibold transition-all active:scale-95 shrink-0 ${
                    me?.isReady
                      ? 'bg-[#2B3B5C] border border-[#2EA878]/60 text-[#F3F4F6]'
                      : 'border border-[#D5AF65]/40 bg-[#090B10]/80 text-[#F3F4F6] hover:border-[#E6C785]'
                  }`}
                >
                  <Check className="w-3.5 h-3.5" />
                  {me?.isReady ? 'Tayyor ✓' : 'Tayyor'}
                </button>
              </div>

              <button
                type="button"
                disabled={busy || !canStartAtAll}
                onClick={() => handleAction(() => api.toggleStartVote(room.id))}
                className={`flex-1 max-w-[190px] py-1.5 sm:py-2 px-3 rounded-lg text-xs sm:text-sm font-bold inline-flex items-center justify-center gap-1 transition-all active:scale-[0.98] disabled:opacity-45 ${
                  me?.hasVotedStart ? 'ring-2 ring-[#F3F4F6] brass-btn brass-sheen' : 'brass-btn brass-sheen brass-glint-idle'
                }`}
              >
                <Play className="w-3.5 h-3.5 shrink-0" />
                <span className="truncate">{me?.hasVotedStart ? 'Bosildi' : 'Boshlash'}</span>
              </button>

              <span className="text-[10px] text-[#D5AF65] font-mono-num shrink-0 hidden sm:inline">
                {entryFee} 🚬
              </span>
            </section>
          </div>

          {/* Right / Bottom: Compact Fixed-Height Internal-Scroll Chat */}
          <section className="flex-[0.72] min-h-[126px] max-h-[38dvh] sm:flex-[0.82] sm:min-h-[148px] sm:max-h-[42dvh] lg:max-h-none lg:flex-none lg:col-span-4 lg:h-full luxury-card rounded-2xl flex flex-col overflow-hidden">
            <div className="px-3 py-1.5 border-b border-[#D5AF65]/15 flex items-center justify-between gap-2 shrink-0">
              <div className="flex items-center gap-2 min-w-0">
                <h2 className="font-display text-sm sm:text-base font-bold text-[#E6C785] leading-none whitespace-nowrap">
                  Stol suhbati
                </h2>
                <span className="hidden sm:inline-flex items-center gap-1.5 text-[10px] text-[#9299A6]">
                  <span className="w-1.5 h-1.5 rounded-full bg-[#2EA878]" aria-hidden="true" />
                  Jonli
                </span>
              </div>
              <VoiceChatBar
                allowed={voiceAllowed}
                lockReason={voiceLockReason}
                micOn={localVoice.micOn}
                speaking={localVoice.speaking}
                level={localVoice.level}
                status={voiceStatus}
                statusMessage={voiceMessage}
                activeSpeakersCount={activeSpeakersCount}
                onToggleMic={() => {
                  void handleToggleMic();
                }}
              />
            </div>

            <div
              ref={chatListRef}
              className="flex-1 min-h-0 overflow-y-auto overscroll-contain px-3 py-2 space-y-1.5 noir-scrollbar"
            >
              {room.messages.map((m) => (
                <div key={m.id} className="animate-chat-in text-[11px] sm:text-xs leading-snug">
                  {m.channel === 'system' ? (
                    <p className="text-center font-display text-[13px] font-semibold text-[#E6C785] py-0.5 border-y border-[#D5AF65]/12">
                      {m.text}
                    </p>
                  ) : (
                    <>
                      <span className="font-semibold text-[#E6C785]">{m.username}:</span>{' '}
                      <span className="text-[#F3F4F6]/90">{m.text}</span>
                    </>
                  )}
                </div>
              ))}
            </div>

            <form
              onSubmit={handleSendChat}
              className="px-2.5 py-2 border-t border-[#D5AF65]/15 flex items-center gap-1.5 shrink-0 bg-[#101713]"
            >
              <input
                type="text"
                enterKeyHint="send"
                autoComplete="off"
                value={chatInput}
                onChange={(e) => setChatInput(e.target.value)}
                maxLength={240}
                placeholder="Xabar yozing..."
                className="flex-1 min-w-0 px-3 py-1.5 rounded-lg bg-[#090B10] border border-[#D5AF65]/35 text-[16px] lg:text-xs text-[#F3F4F6] placeholder:text-[var(--text-placeholder)] focus:outline-none focus:border-[#E6C785]"
              />
              <button
                type="submit"
                aria-label="Xabar yuborish"
                className="p-2 rounded-lg brass-btn transition-colors shrink-0"
              >
                <Send className="w-3.5 h-3.5" />
              </button>
            </form>
          </section>
        </div>
      </div>

      <RoomInviteModal
        open={inviteOpen}
        roomId={room.id}
        onClose={() => setInviteOpen(false)}
      />

      <ShopModal
        open={shopOpen}
        user={user}
        onUserUpdated={onUserUpdated}
        onClose={() => setShopOpen(false)}
      />

      <WallOfFameModal
        open={wallOfFameOpen}
        onClose={() => setWallOfFameOpen(false)}
        onInspectPlayer={(entry) => {
          setWallOfFameOpen(false);
          setInspectPlayer({
            userId: entry.userId,
            displayName: entry.displayName,
            username: entry.username,
            avatarId: entry.avatarId,
            avatarUrl: entry.avatarUrl,
          });
        }}
      />

      <PlayerDossierModal
        open={Boolean(inspectPlayer)}
        target={inspectPlayer}
        onClose={() => setInspectPlayer(null)}
      />
    </main>
  );
}
