import { useEffect, useMemo, useRef, useState } from 'react';
import { PhaseGuide } from './PhaseGuide';
import { Award, Check, Eye, EyeOff, Flag, Info, LogOut, Play, Send, Shield, ShoppingBag, Trophy, UserPlus, Volume2, VolumeX } from 'lucide-react';
import { api, type SocketVoiceEvent } from '../api/client';
import { getRoleName, hasNightAction, isMafiaRole, ROLE_DEFINITIONS } from '../game/roles';
import type { PublicPlayer, RoomStateSnapshot, UserProfile, VoicePeerState } from '../game/types';
import { soundFx } from '../utils/sound';
import { useVisualViewportLock } from '../utils/useVisualViewportLock';
import { VoiceChatManager, type VoiceConnectionStatus } from '../utils/voiceManager';
import {
  FeltPerimeterBoard,
  PocketWatchTimer,
  PolaroidSeatCard,
  splitPerimeterSeats,
} from './FeltTableComponents';
import { PlayerDossierModal } from './PlayerDossierModal';
import { RoomInviteModal } from './RoomInviteModal';
import { ShopModal } from './ShopModal';
import { ModalDialog, useToast } from './UiPrimitives';
import { VoiceChatBar } from './VoiceChatBar';
import { WallOfFameModal } from './WallOfFameModal';

export function GameTableView({
  user,
  room,
  onRoomUpdated,
  onUserUpdated,
  onLeaveRoom,
  onSendChat,
  onSendVoiceSignal,
  onRegisterVoiceHandler,
}: {
  user: UserProfile;
  room: RoomStateSnapshot;
  onRoomUpdated: (room: RoomStateSnapshot) => void;
  onUserUpdated: (user: UserProfile) => void;
  onLeaveRoom: () => void;
  onSendChat: (text: string) => void;
  onSendVoiceSignal: (msg: Record<string, unknown>) => boolean;
  onRegisterVoiceHandler: (fn: ((ev: SocketVoiceEvent) => void) | null) => void;
}) {
  const { pushToast } = useToast();
  const [now, setNow] = useState(() => Date.now());
  const [hideRole, setHideRole] = useState(false);
  const [showRoleInfo, setShowRoleInfo] = useState(false);
  const [muted, setMuted] = useState(soundFx.muted);
  const [chatInput, setChatInput] = useState('');
  const [lastWordsInput, setLastWordsInput] = useState('');
  const [busy, setBusy] = useState(false);
  const [chatTab, setChatTab] = useState<'day' | 'dead' | 'events'>('day');
  const [journalistFirstId, setJournalistFirstId] = useState<string | null>(null);

  // Modals: forfeit confirmation, player report, match summary, shop, player dossier
  const [showForfeitModal, setShowForfeitModal] = useState(false);
  const [showReportModal, setShowReportModal] = useState(false);
  const [showSummaryModal, setShowSummaryModal] = useState(false);
  const [inviteOpen, setInviteOpen] = useState(false);
  const [shopOpen, setShopOpen] = useState(false);
  const [wallOfFameOpen, setWallOfFameOpen] = useState(false);
  const [inspectPlayer, setInspectPlayer] = useState<{
    userId: string;
    displayName: string;
    username: string;
    avatarId: PublicPlayer['avatarId'];
    avatarUrl?: string | null;
    isBot?: boolean;
    verifiedClean?: boolean;
  } | null>(null);
  const [reportTargetId, setReportTargetId] = useState('');
  const [reportReason, setReportReason] = useState('Haqorat yoki spam');
  const [reportDetails, setReportDetails] = useState('');

  // Real-time WebRTC voice chat state
  const [voiceStatus, setVoiceStatus] = useState<VoiceConnectionStatus>('idle');
  const [voiceMessage, setVoiceMessage] = useState<string | null>(null);
  const [localVoice, setLocalVoice] = useState({ micOn: false, speaking: false, level: 0 });
  const [voicePeersMap, setVoicePeersMap] = useState<Record<string, VoicePeerState>>({});
  const voiceManagerRef = useRef<VoiceChatManager | null>(null);

  useVisualViewportLock(true);
  const chatListRef = useRef<HTMLDivElement | null>(null);
  const serverOffsetRef = useRef<number>(room.serverNow ? room.serverNow - Date.now() : 0);
  const prevPhaseRef = useRef(room.phase);

  useEffect(() => {
    if (room.serverNow) {
      serverOffsetRef.current = room.serverNow - Date.now();
    }
  }, [room.serverNow]);

  useEffect(() => {
    const el = chatListRef.current;
    if (!el) return;
    el.scrollTop = el.scrollHeight;
  }, [room.messages.length, room.eventLog.length, chatTab]);

  useEffect(() => {
    if (!room.phaseEndsAt || room.phase === 'ended') return;
    setNow(Date.now());
    const t = window.setInterval(() => setNow(Date.now()), 500);
    return () => window.clearInterval(t);
  }, [room.phaseEndsAt, room.phase]);

  useEffect(() => {
    soundFx.phaseChange(room.phase);
    if (room.phase !== 'night') {
      setJournalistFirstId(null);
    }
    if (room.phase === 'ended' && prevPhaseRef.current !== 'ended') {
      setShowSummaryModal(true);
    }
    prevPhaseRef.current = room.phase;
  }, [room.phase]);

  const me = room.players.find((p) => p.userId === user.id);
  const isSpectator = room.isSpectator || !me;
  const isAlive = me?.isAlive ?? false;
  const myRole = room.myRole;
  const isPrivateRoom = room.roomType === 'private' && Boolean(room.code) && !isSpectator;
  const denseSeats = room.players.length >= 10;

  const isAdminMuted = Boolean(user.mutedUntil && user.mutedUntil > Date.now());
  const voiceAllowed = !isSpectator && isAlive && room.phase === 'discussion';
  const voiceLockReason = isSpectator
    ? 'Tomoshabin ovozga ulanmaydi'
    : !isAlive
      ? 'O‘lgan — ovoz uzildi'
      : room.phase === 'night'
        ? 'Tunda ovoz yopiq'
        : room.phase === 'voting'
          ? 'Ovoz berishda o‘chiq'
          : room.phase === 'confirm'
            ? 'Tasdiqlashda o‘chiq'
            : room.phase === 'morning'
              ? 'Tong natijalari'
              : room.phase === 'ended'
                ? 'O‘yin tugadi'
                : 'Muhokamada ochiladi';

  // Lifecycle: create VoiceChatManager once per user session & fetch ICE/TURN config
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

  // Enforce automatic join/leave strictly by phase + life status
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

  // Stop microphone immediately if page goes hidden on mobile/background tab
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

  const canActNight =
    !isSpectator &&
    room.phase === 'night' &&
    isAlive &&
    myRole !== null &&
    hasNightAction(myRole);

  const syncedNow = now + serverOffsetRef.current;
  const timeLeftSec = room.phaseEndsAt
    ? Math.max(0, Math.ceil((room.phaseEndsAt - syncedNow) / 1000))
    : 0;

  const isNightFastFinishing = Boolean(room.phase === 'night' && room.nightFastFinishing);
  const isDiscussionFastFinishing = Boolean(
    room.phase === 'discussion' && room.discussionFastFinishing
  );
  const discussionReadyIds = room.discussionReadyIds ?? [];
  const discussionReadyCount = discussionReadyIds.length;
  const isDiscussionReadyByMe = discussionReadyIds.includes(user.id);
  const phaseMaxSec = isNightFastFinishing || isDiscussionFastFinishing
    ? 5
    : room.phase === 'night'
      ? Math.max(10, room.nightDurationSec ?? 60)
      : room.phase === 'morning'
        ? 8
        : room.phase === 'discussion'
          ? Math.max(10, room.discussionDurationSec ?? 60)
          : room.phase === 'voting'
            ? room.votingRevote
              ? 30
              : 45
            : room.phase === 'confirm'
              ? 20
              : 1;

  const formattedClock = `${Math.floor(timeLeftSec / 60)}:${String(timeLeftSec % 60).padStart(2, '0')}`;

  const confirmCandidate = room.confirmCandidateId
    ? room.players.find((p) => p.userId === room.confirmCandidateId) ?? null
    : null;

  const confirmYesCount = room.players.filter((p) => p.confirmChoice === 'yes').length;
  const confirmNoCount = room.players.filter((p) => p.confirmChoice === 'no').length;
  const aliveCount = room.players.filter((p) => p.isAlive).length;

  const reportablePlayers = room.players.filter((p) => !p.isBot && p.userId !== user.id);

  const phaseMeta = useMemo(() => {
    switch (room.phase) {
      case 'night':
        if (isNightFastFinishing) {
          return {
            kicker: `${room.round}-TUN`,
            title: 'Tong yaqin',
            subtitle: `Hamma yurish qildi — ${Math.max(1, timeLeftSec)} soniyadan so‘ng`,
            image: '/assets/aistudio/image_19d10828.png',
          };
        }
        return {
          kicker: `${room.round}-TUN`,
          title: isSpectator ? 'Tomosha' : 'Shahar uyquda',
          subtitle: isSpectator
            ? 'kuzat va tingla'
            : canActNight
              ? myRole === 'jurnalist'
                ? journalistFirstId
                  ? '2-o‘yinchini tanlang'
                  : '2 o‘yinchini solishtiring'
                : myRole === 'veteran'
                  ? `hushyorlik (${room.myVeteranAlertsLeft ?? 3} ta)`
                  : 'tungi qaroringni tanla'
              : 'tongni kut',
          image: '/assets/aistudio/image_19d10828.png',
        };
      case 'morning':
        return {
          kicker: `${room.round}-TONG`,
          title: 'Tong otdi',
          subtitle: room.morningReport?.message || 'Tun natijalari',
          image: '/assets/aistudio/image_57123822.png',
        };
      case 'discussion':
        return {
          kicker: 'MUHOKAMA',
          title: isDiscussionFastFinishing
            ? 'Ovoz berishga!'
            : isSpectator
              ? 'Tomosha'
              : `${room.round}-kun muhokamasi`,
          subtitle: isDiscussionFastFinishing
            ? `Hamma tayyor — ${Math.max(1, timeLeftSec)}s`
            : isSpectator
              ? 'kuzat va tingla'
              : 'dalillarni muhokama qiling',
          image: '/assets/aistudio/image_abb6a63e.png',
        };
      case 'voting':
        return {
          kicker: room.votingRevote ? 'QAYTA OVOZ' : 'OVOZ BERISH',
          title: isSpectator ? 'Tomosha' : room.votingRevote ? 'Tenglik! Qayta ovoz' : 'Gumondorni tanla',
          subtitle: isSpectator
            ? 'kuzat va tingla'
            : room.votingRevote
              ? 'faqat teng kelganlardan tanlang'
              : 'ishonmagan o‘yinchini bos',
          image: '/assets/aistudio/image_aec4fe05.png',
        };
      case 'confirm':
        return {
          kicker: 'TASDIQLASH',
          title: confirmCandidate ? `${confirmCandidate.username}` : 'Nomzod',
          subtitle: 'rostdan haydaymizmi?',
          image: '/assets/aistudio/image_aec4fe05.png',
        };
      default:
        return {
          kicker: 'YAKUN',
          title:
            room.winnerTeam === 'town'
              ? 'Shahar g‘olib!'
              : room.winnerTeam === 'mafia'
                ? 'Mafiya g‘olib!'
                : room.winnerTeam === 'manyak'
                  ? 'Manyak g‘olib!'
                  : 'Durang',
          subtitle: 'barcha niqoblar ochildi',
          image: '/assets/aistudio/image_abb6a63e.png',
        };
    }
  }, [
    room.phase,
    room.round,
    room.morningReport,
    room.winnerTeam,
    room.votingRevote,
    room.myVeteranAlertsLeft,
    confirmCandidate,
    isSpectator,
    canActNight,
    myRole,
    journalistFirstId,
    isNightFastFinishing,
    isDiscussionFastFinishing,
    timeLeftSec,
  ]);

  const runAction = async (fn: () => Promise<{ room: RoomStateSnapshot }>) => {
    setBusy(true);
    soundFx.actionClick();
    try {
      const res = await fn();
      onRoomUpdated(res.room);
    } catch (err) {
      pushToast(err instanceof Error ? err.message : 'Amal bajarilmadi.', 'error');
    } finally {
      setBusy(false);
    }
  };

  const canSelectTarget = (target: PublicPlayer): boolean => {
    if (isSpectator || !isAlive) return false;
    if (!target.isAlive) return false;
    if (room.phase === 'night') {
      if (!canActNight) return false;
      if (myRole === 'veteran') {
        return target.userId === user.id && (room.myVeteranAlertsLeft ?? 3) > 0;
      }
      if (myRole === 'jurnalist') {
        return target.userId !== user.id;
      }
      if (myRole === 'tansoqchi') {
        if (target.userId === user.id) return false;
        if (room.myLastGuardTarget === target.userId) return false;
        return true;
      }
      if (myRole === 'komissar' && target.userId === user.id) return false;
      if (myRole === 'mashuqa') {
        if (target.userId === user.id) return false;
        if (room.myLastBlockTarget === target.userId) return false;
      }
      if (myRole === 'doktor' && room.myLastHealTarget === target.userId) return false;
      if (myRole && isMafiaRole(myRole) && target.revealedRole && isMafiaRole(target.revealedRole)) {
        return false;
      }
      if (myRole === 'manyak' && target.userId === user.id) return false;
      return true;
    }
    if (room.phase === 'voting') {
      if (room.myVoteTarget !== null) return false;
      if (
        room.votingRevote &&
        room.votingCandidates &&
        room.votingCandidates.length > 0 &&
        !room.votingCandidates.includes(target.userId)
      ) {
        return false;
      }
      return true;
    }
    return false;
  };

  const handleCardClick = (target: PublicPlayer) => {
    if (!canSelectTarget(target) || busy) return;
    if (room.phase === 'night') {
      if (myRole === 'jurnalist') {
        if (!journalistFirstId) {
          setJournalistFirstId(target.userId);
          soundFx.actionClick();
          return;
        }
        if (journalistFirstId === target.userId) {
          setJournalistFirstId(null);
          return;
        }
        const first = journalistFirstId;
        setJournalistFirstId(null);
        runAction(() => api.submitNightAction(room.id, first, target.userId));
        return;
      }
      runAction(() => api.submitNightAction(room.id, target.userId));
    } else if (room.phase === 'voting') {
      runAction(() => api.submitDayVote(room.id, target.userId));
    }
  };

  const handleToggleDiscussionReady = () => {
    if (busy || isSpectator || !isAlive || room.phase !== 'discussion') return;
    soundFx.readyClick();
    void runAction(() => api.toggleDiscussionReady(room.id));
  };

  const handleSendChat = (e: React.FormEvent) => {
    e.preventDefault();
    const clean = chatInput.trim();
    if (!clean) return;
    onSendChat(clean);
    setChatInput('');
  };

  const handleLastWords = async (e: React.FormEvent) => {
    e.preventDefault();
    const clean = lastWordsInput.trim();
    if (!clean) return;
    await runAction(() => api.submitLastWords(room.id, clean));
    setLastWordsInput('');
  };

  const needsForfeitConfirm =
    !isSpectator &&
    isAlive &&
    room.phase !== 'lobby' &&
    room.phase !== 'countdown' &&
    room.phase !== 'ended';

  const executeLeave = async (forfeit: boolean) => {
    setBusy(true);
    voiceManagerRef.current?.disconnectAll(true);
    try {
      await api.leaveRoom(room.id, forfeit);
      setShowForfeitModal(false);
      onLeaveRoom();
    } catch (err) {
      pushToast(err instanceof Error ? err.message : 'Chiqishda xatolik.', 'error');
    } finally {
      setBusy(false);
    }
  };

  const handleLeaveRequest = () => {
    if (needsForfeitConfirm) {
      setShowForfeitModal(true);
    } else {
      executeLeave(false);
    }
  };

  const handleSubmitReport = async (e: React.FormEvent) => {
    e.preventDefault();
    const targetId = reportTargetId || reportablePlayers[0]?.userId;
    if (!targetId) return;
    setBusy(true);
    try {
      await api.submitReport({
        targetUserId: targetId,
        roomId: room.id,
        reason: reportReason,
        details: reportDetails,
      });
      setShowReportModal(false);
      setReportDetails('');
      pushToast('Shikoyat administratorga yuborildi.', 'success');
    } catch (err) {
      pushToast(err instanceof Error ? err.message : 'Shikoyat yuborilmadi.', 'error');
    } finally {
      setBusy(false);
    }
  };

  const toggleMute = () => {
    soundFx.muted = !muted;
    setMuted(soundFx.muted);
  };

  const filteredMessages = room.messages.filter((m) => {
    if (chatTab === 'dead') return m.channel === 'dead';
    return m.channel !== 'dead';
  });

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

  const activeSpeakersCount = enrichedPlayers.filter((p) => p.isAlive && p.isSpeaking).length;
  const perimeter = splitPerimeterSeats(enrichedPlayers);

  const renderPlayerCard = (p: PublicPlayer) => {
    const selectable = canSelectTarget(p);
    const isSelectedNight =
      room.phase === 'night' &&
      (room.myActionTarget === p.userId ||
        room.mySecondaryTarget === p.userId ||
        journalistFirstId === p.userId);
    const isSelectedVote = room.phase === 'voting' && room.myVoteTarget === p.userId;
    const isConfirmTarget = room.phase === 'confirm' && room.confirmCandidateId === p.userId;
    return (
      <PolaroidSeatCard
        key={p.userId}
        player={p}
        isSelf={p.userId === user.id}
        selectable={selectable}
        selected={isSelectedNight || isSelectedVote || isConfirmTarget}
        showVotes={room.phase === 'voting'}
        dense={denseSeats}
        onClick={() => handleCardClick(p)}
        onInspectProfile={() => setInspectPlayer(p)}
      />
    );
  };

  const chatDisabled = isSpectator || (isAlive && room.phase === 'night') || chatTab === 'events';
  const chatPlaceholder = isSpectator
    ? 'Tomoshabinlar jim kuzatadi'
    : !isAlive
      ? 'Arvohlar chatiga yozing...'
      : room.phase === 'night'
        ? 'Tunda shahar jim...'
        : 'Xabar yozing...';

  const privateNote = room.privateFeedback?.protectionSaved
    ? 'Himoyangiz tungi hujumni qaytardi!'
    : room.privateFeedback?.bodyguardSacrificed
      ? 'Tansoqchi sifatida nishonni o‘z hayotingiz bilan qutqardingiz!'
      : room.privateFeedback?.bodyguardSaved
        ? 'Tansoqchi sizni tungi hujumdan qutqarib qoldi!'
        : room.privateFeedback?.veteranKills && room.privateFeedback.veteranKills.length > 0
          ? `Veteran hushyorligi: ${room.privateFeedback.veteranKills.join(', ')} to‘xtatildi!`
          : room.privateFeedback?.documentsUsed
            ? 'Soxta hujjatlaringiz Komissarni chalg‘itdi!'
            : room.privateFeedback?.serjantPromoted
              ? 'Komissar halok bo‘ldi — siz yangi Komissarsiz!'
              : room.privateFeedback?.inspectionResult
                ? `Komissar: ${room.privateFeedback.inspectionResult.targetUsername} — ${
                    room.privateFeedback.inspectionResult.isMafia ? 'MAFIYA!' : 'Toza'
                  }`
                : room.privateFeedback?.spyResult
                  ? `Josus: ${room.privateFeedback.spyResult.targetUsername} — ${getRoleName(
                      room.privateFeedback.spyResult.role
                    )}`
                  : room.privateFeedback?.journalistResult
                    ? `Jurnalist: ${room.privateFeedback.journalistResult.targetAUsername} va ${
                        room.privateFeedback.journalistResult.targetBUsername
                      } — ${
                        room.privateFeedback.journalistResult.sameTeam
                          ? 'bir jamoada'
                          : 'turli jamoalarda'
                      }`
                    : room.privateFeedback?.daydiResult
                      ? `Daydi (${room.privateFeedback.daydiResult.targetUsername}): ${
                          room.privateFeedback.daydiResult.visitors.length > 0
                            ? room.privateFeedback.daydiResult.visitors.join(', ')
                            : 'hech kim kelmadi'
                        }`
                      : room.privateFeedback?.wasBlocked
                        ? 'Harakat Ma’shuqa tomonidan bloklandi'
                        : room.privateFeedback?.wasSaved
                          ? 'Doktor sizni qutqardi!'
                          : null;

  const canActivateProtection =
    !isSpectator &&
    isAlive &&
    room.phase !== 'ended' &&
    room.phase !== 'lobby' &&
    room.phase !== 'countdown' &&
    !room.myProtectionActive &&
    !room.myProtectionUsedThisMatch &&
    (room.myProtectionCount ?? 0) > 0;

  const handleActivateProtection = async () => {
    setBusy(true);
    try {
      const res = await api.activateProtection(room.id);
      onRoomUpdated(res.room);
      pushToast(`Himoya faollashtirildi! (Qolgan: ${res.remaining} dona)`, 'success');
    } catch (err) {
      pushToast(err instanceof Error ? err.message : 'Himoya faollashtirilmadi.', 'error');
    } finally {
      setBusy(false);
    }
  };

  const tableActions = (
    <>
      {room.phase === 'ended' && room.matchSummary && (
        <button
          type="button"
          onClick={() => setShowSummaryModal(true)}
          aria-label="Natijalar"
          title="O‘yin natijalari"
          className="p-1.5 rounded-lg brass-btn text-[11px] font-semibold inline-flex items-center gap-1"
        >
          <Trophy className="w-3.5 h-3.5" />
          <span className="hidden sm:inline">Natijalar</span>
        </button>
      )}
      <button
        type="button"
        onClick={() => setWallOfFameOpen(true)}
        aria-label="Faxr devori"
        title="Faxr devori"
        className="p-1.5 rounded-lg border border-[#D5AF65]/35 bg-[#090B10]/80 text-[#E6C785] hover:border-[#E6C785]"
      >
        <Award className="w-3.5 h-3.5" />
      </button>
      <button
        type="button"
        onClick={() => setShopOpen(true)}
        aria-label="Klub do‘koni"
        title="Klub do‘koni"
        className="p-1.5 rounded-lg border border-[#D5AF65]/35 bg-[#090B10]/80 text-[#E6C785] hover:border-[#E6C785]"
      >
        <ShoppingBag className="w-3.5 h-3.5" />
      </button>
      {!isSpectator && (
        <button
          type="button"
          onClick={() => setInviteOpen(true)}
          aria-label="Do‘stni taklif qilish"
          title="Do‘stni taklif qilish"
          className="p-1.5 rounded-lg border border-[#D5AF65]/35 bg-[#090B10]/80 text-[#E6C785] hover:border-[#E6C785]"
        >
          <UserPlus className="w-3.5 h-3.5" />
        </button>
      )}
      {reportablePlayers.length > 0 && (
        <button
          type="button"
          onClick={() => {
            setReportTargetId(reportablePlayers[0].userId);
            setShowReportModal(true);
          }}
          aria-label="Shikoyat yuborish"
          title="Shikoyat"
          className="p-1.5 rounded-lg border border-[#D5AF65]/35 bg-[#090B10]/80 text-[#D5AF65] hover:border-[#E6C785]"
        >
          <Flag className="w-3.5 h-3.5" />
        </button>
      )}
      <button
        type="button"
        onClick={toggleMute}
        aria-label={muted ? 'Ovozni yoqish' : 'Ovozni o‘chirish'}
        title={muted ? 'Effektlarni yoqish' : 'Effektlarni o‘chirish'}
        className="p-1.5 rounded-lg border border-[#D5AF65]/35 bg-[#090B10]/80 text-[#E6C785] hover:border-[#E6C785]"
      >
        {muted ? <VolumeX className="w-3.5 h-3.5" /> : <Volume2 className="w-3.5 h-3.5" />}
      </button>
      <button
        type="button"
        onClick={handleLeaveRequest}
        disabled={busy}
        aria-label="Chiqish"
        title="Xonadan chiqish"
        className="inline-flex items-center gap-1 px-2 py-1.5 rounded-lg border border-[#B93838]/55 bg-[#2A1010]/75 text-[#FCA5A5] hover:bg-[#B52B35]/50 text-[11px] font-semibold"
      >
        <LogOut className="w-3.5 h-3.5" />
        <span className="hidden sm:inline">Chiqish</span>
      </button>
    </>
  );

  return (
    <main className="game-shell text-[#F3F4F6]">
      <div className="max-w-7xl w-full mx-auto flex-1 min-h-0 flex flex-col gap-1.5 sm:gap-2.5">
        <PhaseGuide
          phase={room.phase}
          isAlive={isAlive}
          isSpectator={Boolean(isSpectator)}
          canActNight={Boolean(canActNight)}
          hasVoted={room.myVoteTarget != null}
        />

        {/* Main Adaptive Stage: Single-Screen Stacked on Mobile, Side-by-Side on Desktop (Top header card removed!) */}
        <div className="flex-1 min-h-0 flex flex-col lg:grid lg:grid-cols-12 gap-1.5 sm:gap-2.5 lg:gap-3">
          {/* Left / Top: Felt Table + Compact Walnut Control & Voice Rail */}
          <div className="flex-[1.45] min-h-0 lg:col-span-8 flex flex-col gap-1.5 sm:gap-2">
            <FeltPerimeterBoard
              badgeText={phaseMeta.kicker}
              subBadgeText={isPrivateRoom ? `o‘yinda ${aliveCount} · ${room.code}` : `o‘yinda ${aliveCount}`}
              topRightActions={tableActions}
              nightLighting={room.phase === 'night'}
              dayLighting={room.phase === 'morning' || room.phase === 'discussion'}
              themeId={user.equippedTableTheme}
              dense={denseSeats}
              topSeats={perimeter.top.map(renderPlayerCard)}
              rightSeats={perimeter.right.map(renderPlayerCard)}
              bottomSeats={perimeter.bottom.map(renderPlayerCard)}
              leftSeats={perimeter.left.map(renderPlayerCard)}
              centerContent={
                <div className="w-full max-w-[220px] min-[390px]:max-w-[258px] sm:max-w-[340px] lg:max-w-[395px] xl:max-w-[445px] h-full min-h-0 flex flex-col items-center justify-center gap-1 sm:gap-2 py-0.5 sm:py-1">
                  {/* Compact Parchment Status + Pocket Watch + Red Discussion Ready/Skip Button */}
                  <div
                    key={`${room.phase}-${room.round}-${isNightFastFinishing || isDiscussionFastFinishing ? 'fast' : 'norm'}`}
                    className="parchment-card animate-phase-fade w-full shrink-0 rounded-md px-2 py-1 sm:px-2.5 sm:py-1.5 flex items-center justify-between gap-1.5"
                  >
                    <div className="min-w-0 flex-1">
                      <p className="text-[8px] sm:text-[9px] font-bold tracking-wider uppercase text-[#B52B35] leading-none">
                        {phaseMeta.kicker}
                      </p>
                      <p className="font-display text-xs sm:text-base font-bold leading-tight text-[#101318] truncate">
                        {phaseMeta.title}
                      </p>
                      <p className="text-[8px] sm:text-[10px] italic text-[#B52B35] leading-tight line-clamp-1">
                        {phaseMeta.subtitle}
                      </p>
                    </div>
                    {room.phase !== 'ended' && (
                      <div className="flex items-center gap-1 sm:gap-1.5 shrink-0">
                        {room.phase === 'discussion' && !isSpectator && isAlive && (
                          <button
                            type="button"
                            disabled={busy}
                            onClick={handleToggleDiscussionReady}
                            aria-label="Ovoz berishni boshlash"
                            title={
                              isDiscussionReadyByMe
                                ? 'Tayyor — bekor qilish uchun bosing'
                                : 'Barcha bossa 5 soniyadan so‘ng ovoz berish boshlanadi'
                            }
                            className={`flex flex-col items-center justify-center rounded-lg px-1.5 py-1 sm:px-2 sm:py-1.5 text-[#FFF7F7] shadow-md transition-all active:scale-95 disabled:opacity-60 border ${
                              isDiscussionReadyByMe
                                ? 'bg-[#7A1818] border-[#FFD1D1]/70 ring-1 ring-[#FF6B6B]/70'
                                : 'bg-[#B91C1C] hover:bg-[#DC2626] border-[#7F1D1D]'
                            }`}
                          >
                            {isDiscussionReadyByMe ? (
                              <Check className="w-3.5 h-3.5 sm:w-4 sm:h-4" />
                            ) : (
                              <Play className="w-3.5 h-3.5 sm:w-4 sm:h-4 fill-current" />
                            )}
                            <span className="font-mono-num text-[8px] sm:text-[9px] font-extrabold leading-none mt-0.5">
                              {discussionReadyCount}/{aliveCount}
                            </span>
                          </button>
                        )}
                        <PocketWatchTimer
                          label={formattedClock}
                          progress={timeLeftSec / phaseMaxSec}
                        />
                      </div>
                    )}
                  </div>

                  {/* Center Polaroid Scene Illustration (enlarged responsive flex fill) */}
                  <div
                    key={`scene-${room.phase}-${room.round}`}
                    className={`hidden min-[340px]:flex flex-col flex-1 min-h-0 w-full max-h-[168px] min-[390px]:max-h-[205px] sm:max-h-[280px] lg:max-h-[345px] ${
                      room.phase === 'morning' ? 'animate-dawn-in' : 'animate-card-deal'
                    }`}
                  >
                    <div className="polaroid-scene animate-polaroid-sway w-full flex-1 min-h-0 flex flex-col bg-[#F4ECDA] p-1 sm:p-1.5 pb-1.5 sm:pb-2 rounded-[4px] border border-[#D5AF65]/45">
                      <div className="w-full flex-1 min-h-0 overflow-hidden rounded-[2px] bg-[#101827]">
                        <img
                          src={phaseMeta.image}
                          alt={phaseMeta.title}
                          className="w-full h-full object-cover object-center"
                        />
                      </div>
                      <p className="font-display italic text-[10px] sm:text-xs lg:text-sm font-bold text-[#101318] text-center leading-tight pt-1 truncate shrink-0">
                        {phaseMeta.title}
                      </p>
                    </div>
                  </div>
                </div>
              }
            />

            {/* Compact Walnut Control & Role Rail */}
            <section className="walnut-rail rounded-xl px-2.5 sm:px-4 py-1.5 sm:py-2 shrink-0 space-y-1">
              <div className="flex items-center justify-between gap-2">
                {isSpectator ? (
                  <div className="min-w-0">
                    <p className="text-[11px] sm:text-xs font-semibold text-[#E6C785] truncate">
                      Sen tomoshabinsan
                    </p>
                    <p className="text-[9px] sm:text-[10px] text-[#9299A6] truncate">
                      Stolni jim kuzatasan
                    </p>
                  </div>
                ) : (
                  <div className="flex items-center gap-1.5 sm:gap-2 min-w-0">
                    <button
                      type="button"
                      onClick={() => setHideRole((v) => !v)}
                      aria-label={hideRole ? 'Rolni ko‘rsatish' : 'Rolni yashirish'}
                      className="p-1.5 rounded-lg border border-[#D5AF65]/35 bg-[#090B10]/80 text-[#E6C785] hover:border-[#E6C785] transition-all active:scale-90 shrink-0"
                    >
                      {hideRole ? <Eye className="w-3.5 h-3.5" /> : <EyeOff className="w-3.5 h-3.5" />}
                    </button>
                    <div className="min-w-0">
                      <p className="text-[8px] sm:text-[9px] uppercase tracking-wider text-[#D5AF65] leading-none">
                        Rolingiz
                      </p>
                      <p
                        key={`${hideRole ? 'hidden' : 'shown'}-${myRole ?? 'none'}`}
                        className="animate-role-reveal font-display text-sm sm:text-lg font-bold text-[#E6C785] truncate leading-tight"
                      >
                        {hideRole ? 'Yashirin' : myRole ? getRoleName(myRole) : 'Kuzatuvchi'}
                      </p>
                    </div>
                    {!hideRole && myRole && room.phase !== 'ended' && (
                      <button
                        type="button"
                        onClick={() => setShowRoleInfo(true)}
                        aria-label="Rol qoidasi"
                        className="p-1 rounded-full text-[#D5AF65]/80 hover:text-[#E6C785] transition-transform hover:scale-110 active:scale-95 shrink-0"
                      >
                        <Info className="w-3.5 h-3.5" />
                      </button>
                    )}
                  </div>
                )}

                {/* Compact Real-Time Voice Chat Control */}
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

                {/* Phase Action Buttons */}
                <div className="flex items-center gap-1.5 shrink-0">
                  {!isSpectator && isAlive && room.phase !== 'ended' && (room.myProtectionActive ? (
                    <span
                      title="Himoya ushbu tunda faol"
                      className="inline-flex items-center gap-1 px-2 py-1 rounded-lg bg-[#2B3B5C]/80 border border-[#2EA878]/60 text-[10px] font-semibold text-[#F3F4F6]"
                    >
                      <Shield className="w-3 h-3" />
                      <span className="hidden sm:inline">Faol</span>
                    </span>
                  ) : canActivateProtection ? (
                    <button
                      type="button"
                      disabled={busy}
                      onClick={handleActivateProtection}
                      title="Himoyani ishlatish (1 tungi hujumdan saqlaydi)"
                      className="inline-flex items-center gap-1 px-2 py-1.5 rounded-lg border border-[#2EA878]/60 bg-[#132920] text-[#7FE6B8] hover:bg-[#2B3B5C]/50 text-[10px] sm:text-[11px] font-semibold disabled:opacity-50"
                    >
                      <Shield className="w-3 h-3" />
                      <span className="hidden min-[400px]:inline">Himoya</span>
                      <span className="font-mono-num">({room.myProtectionCount})</span>
                    </button>
                  ) : room.myProtectionUsedThisMatch ? (
                    <span
                      title="Bu o‘yinda Himoya ishlatilgan"
                      className="inline-flex items-center gap-1 px-1.5 py-1 rounded-lg border border-[#D5AF65]/20 text-[10px] text-[#9299A6]"
                    >
                      <Shield className="w-3 h-3 opacity-50" />
                    </span>
                  ) : null)}

                  {!isSpectator && room.phase === 'night' && canActNight && (
                    <div className="flex items-center gap-1.5">
                      {myRole === 'veteran' && (room.myVeteranAlertsLeft ?? 3) > 0 && (
                        <button
                          type="button"
                          disabled={busy}
                          onClick={() => runAction(() => api.submitNightAction(room.id, user.id))}
                          className={`px-2.5 py-1.5 rounded-lg text-[11px] font-semibold border transition-colors ${
                            room.myActionTarget === user.id || room.myActionTarget === 'alert'
                              ? 'bg-[#B91C1C] border-[#FCA5A5] text-[#FFF7F7]'
                              : 'border-[#B91C1C]/70 text-[#FCA5A5] hover:bg-[#B91C1C]/25'
                          }`}
                        >
                          Hushyor ({room.myVeteranAlertsLeft ?? 3})
                        </button>
                      )}
                      <button
                        type="button"
                        disabled={busy}
                        onClick={() => {
                          setJournalistFirstId(null);
                          runAction(() => api.submitNightAction(room.id, 'none'));
                        }}
                        className={`px-2.5 py-1.5 rounded-lg text-[11px] font-semibold border transition-colors ${
                          room.myActionTarget === 'none'
                            ? 'brass-btn'
                            : 'border-[#D5AF65]/45 text-[#E6C785] hover:bg-[#D5AF65]/15'
                        }`}
                      >
                        Hech kim
                      </button>
                    </div>
                  )}

                  {!isSpectator && room.phase === 'voting' && isAlive && (
                    room.myVoteTarget ? (
                      <span className="text-[10px] sm:text-xs font-medium text-[#E6C785] truncate max-w-[110px]">
                        Ovoz:{' '}
                        {room.myVoteTarget === 'none'
                          ? 'Hech kim'
                          : room.players.find((p) => p.userId === room.myVoteTarget)?.username}
                      </span>
                    ) : (
                      <button
                        type="button"
                        disabled={busy}
                        onClick={() => runAction(() => api.submitDayVote(room.id, 'none'))}
                        className="px-2.5 py-1.5 rounded-lg border border-[#D5AF65]/45 text-[#E6C785] hover:bg-[#D5AF65]/15 text-[11px] font-semibold"
                      >
                        Hech kim
                      </button>
                    )
                  )}

                  {!isSpectator && room.phase === 'confirm' && confirmCandidate && (
                    <div className="flex items-center gap-1.5">
                      <span className="text-[10px] text-[#E6C785] font-mono-num hidden sm:inline">
                        {confirmYesCount}/{confirmNoCount}
                      </span>
                      {isAlive && room.myConfirmVote === null ? (
                        <>
                          <button
                            type="button"
                            disabled={busy}
                            onClick={() => runAction(() => api.submitConfirmVote(room.id, 'yes'))}
                            className="px-2.5 py-1.5 rounded-lg bg-[#B52B35] hover:bg-[#B93838] text-[#F3F4F6] text-[11px] font-semibold"
                          >
                            Ha
                          </button>
                          <button
                            type="button"
                            disabled={busy}
                            onClick={() => runAction(() => api.submitConfirmVote(room.id, 'no'))}
                            className="px-2.5 py-1.5 rounded-lg border border-[#D5AF65]/45 text-[#E6C785] hover:bg-[#D5AF65]/15 text-[11px] font-semibold"
                          >
                            Yo‘q
                          </button>
                        </>
                      ) : (
                        <span className="text-[10px] text-[#9299A6]">
                          {room.myConfirmVote === 'yes' ? 'Ha' : 'Yo‘q'}
                        </span>
                      )}
                    </div>
                  )}

                  {room.phase === 'ended' && !isSpectator && (
                    <button
                      type="button"
                      disabled={busy}
                      onClick={() => runAction(() => api.resetLobby(room.id))}
                      className="px-3 py-1.5 rounded-lg brass-btn brass-sheen brass-glint-idle active:scale-95 transition-transform text-[11px] font-bold"
                    >
                      Yangi o‘yin
                    </button>
                  )}

                  {isSpectator && (
                    <span className="text-[10px] text-[#D5AF65] font-medium">
                      {aliveCount} tirik
                    </span>
                  )}
                </div>
              </div>

              {privateNote && (
                <p
                  key={privateNote}
                  className="animate-feedback-in text-[10px] font-semibold text-[#E6C785] border-t border-[#D5AF65]/15 pt-1 truncate"
                >
                  {privateNote}
                </p>
              )}

              {me && !me.isAlive && !me.hasForfeited && me.lastWords === null && room.phase !== 'ended' && (
                <form
                  onSubmit={handleLastWords}
                  className="flex items-center gap-1.5 border-t border-[#D5AF65]/15 pt-1"
                >
                  <input
                    type="text"
                    maxLength={180}
                    enterKeyHint="send"
                    autoComplete="off"
                    value={lastWordsInput}
                    onChange={(e) => setLastWordsInput(e.target.value)}
                    placeholder="Oxirgi so‘zingiz..."
                    className="flex-1 min-w-0 px-2.5 py-1 rounded-md bg-[#090B10] border border-[#D5AF65]/30 text-[16px] lg:text-xs text-[#F3F4F6] focus:outline-none focus:border-[#E6C785]"
                  />
                  <button
                    type="submit"
                    disabled={busy}
                    className="px-2.5 py-1 rounded-md brass-btn text-[11px] font-semibold shrink-0"
                  >
                    Yuborish
                  </button>
                </form>
              )}
            </section>
          </div>

          {/* Right / Bottom: Compact Fixed-Height Internal-Scroll Chat & Chronicle */}
          <section className="flex-[0.72] min-h-[126px] max-h-[38dvh] sm:flex-[0.82] sm:min-h-[148px] sm:max-h-[42dvh] lg:max-h-none lg:flex-none lg:col-span-4 lg:h-full luxury-card rounded-2xl flex flex-col overflow-hidden">
            <div className="px-2.5 sm:px-3 py-1.5 border-b border-[#D5AF65]/15 flex items-center justify-between gap-2 shrink-0">
              <div className="flex items-center gap-1 bg-[#090B10] p-0.5 rounded-lg">
                <button
                  type="button"
                  onClick={() => setChatTab('day')}
                  className={`px-2 py-0.5 text-[11px] font-medium rounded-md transition-colors ${
                    chatTab === 'day'
                      ? 'brass-btn'
                      : 'text-[#9299A6] hover:text-[#F3F4F6]'
                  }`}
                >
                  Stol ovozi
                </button>
                {(!isAlive || room.phase === 'ended') && !isSpectator && (
                  <button
                    type="button"
                    onClick={() => setChatTab('dead')}
                    className={`px-2 py-0.5 text-[11px] font-medium rounded-md transition-colors ${
                      chatTab === 'dead'
                        ? 'brass-btn'
                        : 'text-[#9299A6] hover:text-[#F3F4F6]'
                    }`}
                  >
                    Arvohlar
                  </button>
                )}
                <button
                  type="button"
                  onClick={() => setChatTab('events')}
                  className={`px-2 py-0.5 text-[11px] font-medium rounded-md transition-colors ${
                    chatTab === 'events'
                      ? 'brass-btn'
                      : 'text-[#9299A6] hover:text-[#F3F4F6]'
                  }`}
                >
                  Hodisalar
                </button>
              </div>

              <span className="inline-flex items-center gap-1.5 text-[10px] text-[#9299A6] shrink-0">
                <span className="w-1.5 h-1.5 rounded-full bg-[#2EA878]" aria-hidden="true" />
                Jonli
              </span>
            </div>

            <div
              ref={chatListRef}
              className="flex-1 min-h-0 overflow-y-auto overscroll-contain px-3 py-2 space-y-1.5 noir-scrollbar"
            >
              {chatTab === 'events' ? (
                room.eventLog.length === 0 ? (
                  <p className="text-[11px] text-[#9299A6] text-center py-4">
                    Hali hodisalar qayd etilmagan.
                  </p>
                ) : (
                  room.eventLog.map((ev) => (
                    <div
                      key={ev.id}
                      className="animate-chat-in text-[11px] py-1 border-b border-[#D5AF65]/10 flex items-start gap-1.5"
                    >
                      <span className="font-mono-num text-[9px] text-[#D5AF65] shrink-0 mt-0.5">
                        R{ev.round}
                      </span>
                      <span className="text-[#F3F4F6]/90 leading-snug">{ev.text}</span>
                    </div>
                  ))
                )
              ) : (
                filteredMessages.map((m) => (
                  <div key={m.id} className="animate-chat-in text-[11px] sm:text-xs leading-snug">
                    {m.channel === 'system' ? (
                      <p className="text-center font-display text-[13px] sm:text-sm font-semibold text-[#E6C785] py-0.5 border-y border-[#D5AF65]/12">
                        {m.text}
                      </p>
                    ) : (
                      <>
                        <span
                          className={
                            m.channel === 'dead'
                              ? 'font-semibold text-indigo-300'
                              : 'font-semibold text-[#E6C785]'
                          }
                        >
                          {m.username}:
                        </span>{' '}
                        <span className="text-[#F3F4F6]/90">{m.text}</span>
                      </>
                    )}
                  </div>
                ))
              )}
            </div>

            {chatTab !== 'events' && (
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
                  disabled={chatDisabled}
                  maxLength={240}
                  placeholder={chatPlaceholder}
                  className="flex-1 min-w-0 px-3 py-1.5 rounded-lg bg-[#090B10] border border-[#D5AF65]/35 text-[16px] lg:text-xs text-[#F3F4F6] placeholder:text-[var(--text-placeholder)] focus:outline-none focus:border-[#E6C785] disabled:opacity-55"
                />
                <button
                  type="submit"
                  aria-label="Xabar yuborish"
                  disabled={chatDisabled}
                  className="p-2 rounded-lg brass-btn transition-colors disabled:opacity-45 shrink-0"
                >
                  <Send className="w-3.5 h-3.5" />
                </button>
              </form>
            )}
          </section>
        </div>
      </div>

      {/* Role Info Modal */}
      <ModalDialog
        open={showRoleInfo && Boolean(myRole && !hideRole)}
        title={myRole ? getRoleName(myRole) : 'Rol'}
        onClose={() => setShowRoleInfo(false)}
      >
        {myRole && (
          <div className="space-y-2 text-xs sm:text-sm text-[#F3F4F6]/90 leading-relaxed">
            <p>{ROLE_DEFINITIONS[myRole].summary}</p>
            <p className="text-[#E6C785] border-t border-[#D5AF65]/15 pt-2">
              {ROLE_DEFINITIONS[myRole].nightRule}
            </p>
          </div>
        )}
      </ModalDialog>

      {/* Match Results Modal */}
      <ModalDialog
        open={showSummaryModal && room.phase === 'ended' && Boolean(room.matchSummary)}
        title="O‘yin natijalari"
        onClose={() => setShowSummaryModal(false)}
      >
        {room.matchSummary && (() => {
          const myRow = room.matchSummary.find((r) => r.userId === user.id);
          const bannerLabel =
            room.winnerTeam === 'town'
              ? 'Shahar g‘olib bo‘ldi!'
              : room.winnerTeam === 'mafia'
                ? 'Mafiya g‘olib bo‘ldi!'
                : room.winnerTeam === 'manyak'
                  ? 'Manyak g‘olib bo‘ldi!'
                  : 'Durang natija';
          const bannerTone =
            myRow?.isWinner
              ? 'bg-[#2B3B5C]/35 border-[#2EA878]/55 text-[#E6C785]'
              : room.winnerTeam === 'draw'
                ? 'bg-[#D5AF65]/18 border-[#D5AF65]/45 text-[#E6C785]'
                : 'bg-[#B52B35]/28 border-[#B93838]/55 text-[#FCA5A5]';

          return (
            <div className="space-y-3">
              <div className={`animate-reward-pop rounded-xl border px-3.5 py-2.5 flex items-center justify-between gap-3 ${bannerTone}`}>
                <div className="min-w-0">
                  <p className="font-display text-lg font-bold leading-tight truncate">
                    {bannerLabel}
                  </p>
                  <p className="text-[11px] opacity-90">
                    {myRow
                      ? myRow.forfeited
                        ? 'O‘yinni tark etdingiz'
                        : myRow.isWinner
                          ? 'Tabriklaymiz, sizning jamoangiz yutdi'
                          : room.winnerTeam === 'draw'
                            ? 'Kirish to‘lovi (🚬) qaytarildi'
                            : 'Keyingi partiyada omad'
                      : 'Barcha rollar ochildi'}
                  </p>
                </div>
                {myRow && (
                  <div className="text-right shrink-0">
                    <p className="font-mono-num text-sm font-bold text-[#F3F4F6]">
                      {myRow.heartsDelta > 0 ? `+${myRow.heartsDelta} 🚬` : '0 🚬'}
                    </p>
                    {typeof myRow.expDelta === 'number' && myRow.expDelta > 0 && (
                      <p className="font-mono-num text-[11px] font-bold text-[#7DD3FC]">
                        +{myRow.expDelta} EXP
                      </p>
                    )}
                    <p className="text-[10px] opacity-80">mukofot</p>
                  </div>
                )}
              </div>

              <div className="max-h-[46vh] overflow-y-auto noir-scrollbar">
                <table className="w-full text-left text-xs">
                  <thead>
                    <tr className="border-b border-[#D5AF65]/20 text-[#D5AF65]">
                      <th className="py-1.5 pr-2">O‘yinchi</th>
                      <th className="py-1.5 pr-2">Roli</th>
                      <th className="py-1.5 text-right">Yurak</th>
                    </tr>
                  </thead>
                  <tbody className="divide-y divide-[#D5AF65]/10">
                    {room.matchSummary.map((row, idx) => (
                      <tr
                        key={row.userId}
                        style={{ animationDelay: `${Math.min(idx * 45, 320)}ms` }}
                        className="animate-card-rise"
                      >
                        <td className="py-1.5 pr-2 font-semibold text-[#F3F4F6]">
                          {row.username}
                          <span className="block text-[10px] font-normal text-[#9299A6]">
                            {row.forfeited
                              ? 'Chiqib ketgan'
                              : row.isWinner
                                ? 'G‘olib'
                                : room.winnerTeam === 'draw'
                                  ? 'Durang'
                                  : 'Mag‘lub'}
                          </span>
                        </td>
                        <td className="py-1.5 pr-2 text-[#E6C785]">{getRoleName(row.role)}</td>
                        <td className="py-1.5 text-right font-mono-num text-[#F3F4F6]">
                          <span className="block">
                            {row.heartsDelta > 0 ? `+${row.heartsDelta}` : '0'}
                          </span>
                          {typeof row.expDelta === 'number' && row.expDelta > 0 && (
                            <span className="block text-[10px] text-[#7DD3FC]">
                              +{row.expDelta} EXP
                            </span>
                          )}
                        </td>
                      </tr>
                    ))}
                  </tbody>
                </table>
              </div>
            </div>
          );
        })()}
      </ModalDialog>

      {/* Forfeit Confirmation Modal */}
      <ModalDialog
        open={showForfeitModal}
        title="O‘yindan chiqish"
        onClose={() => setShowForfeitModal(false)}
      >
        <p className="text-xs sm:text-sm text-[#F3F4F6]/85 leading-relaxed">
          O‘yin hali davom etmoqda. Hozir chiqib ketsangiz, siz mag‘lub deb hisoblanasiz va kirish uchun sarflangan yuraklar qaytarilmaydi.
        </p>
        <div className="flex items-center justify-end gap-2.5 pt-2">
          <button
            type="button"
            onClick={() => setShowForfeitModal(false)}
            className="px-4 py-2 rounded-lg border border-[#D5AF65]/35 text-xs text-[#F3F4F6] hover:bg-[#1B202B]"
          >
            O‘yinda qolish
          </button>
          <button
            type="button"
            disabled={busy}
            onClick={() => executeLeave(true)}
            className="px-4 py-2 rounded-lg bg-[#B52B35] hover:bg-[#B93838] text-xs font-semibold text-[#F3F4F6]"
          >
            Chiqish va tark etish
          </button>
        </div>
      </ModalDialog>

      {/* Player Report Modal */}
      <ModalDialog
        open={showReportModal}
        title="O‘yinchi ustidan shikoyat"
        onClose={() => setShowReportModal(false)}
      >
        <form onSubmit={handleSubmitReport} className="space-y-3.5">
          <div>
            <label htmlFor="report-player" className="block text-xs text-[#E6C785] mb-1">
              O‘yinchi
            </label>
            <select
              id="report-player"
              value={reportTargetId}
              onChange={(e) => setReportTargetId(e.target.value)}
              className="w-full px-3 py-2 rounded-lg bg-[#090B10] border border-[#D5AF65]/30 text-sm text-[#F3F4F6]"
            >
              {reportablePlayers.map((p) => (
                <option key={p.userId} value={p.userId}>
                  {p.username}
                </option>
              ))}
            </select>
          </div>
          <div>
            <label htmlFor="report-reason" className="block text-xs text-[#E6C785] mb-1">
              Sabab
            </label>
            <select
              id="report-reason"
              value={reportReason}
              onChange={(e) => setReportReason(e.target.value)}
              className="w-full px-3 py-2 rounded-lg bg-[#090B10] border border-[#D5AF65]/30 text-sm text-[#F3F4F6]"
            >
              <option value="Haqorat yoki spam">Haqorat yoki spam</option>
              <option value="Rolni oshkor qilish / Kelishuv">Rolni oshkor qilish / Kelishuv</option>
              <option value="O‘yinni ataylab buzish">O‘yinni ataylab buzish</option>
              <option value="Boshqa qoidabuzarlik">Boshqa qoidabuzarlik</option>
            </select>
          </div>
          <div>
            <label htmlFor="report-details" className="block text-xs text-[#E6C785] mb-1">
              Qo‘shimcha izoh
            </label>
            <textarea
              id="report-details"
              rows={3}
              maxLength={400}
              value={reportDetails}
              onChange={(e) => setReportDetails(e.target.value)}
              placeholder="Holatni qisqacha yozing..."
              className="w-full px-3 py-2 rounded-lg bg-[#090B10] border border-[#D5AF65]/30 text-xs text-[#F3F4F6]"
            />
          </div>
          <div className="flex justify-end gap-2">
            <button
              type="button"
              onClick={() => setShowReportModal(false)}
              className="px-4 py-2 rounded-lg border border-[#D5AF65]/30 text-xs text-[#9299A6]"
            >
              Bekor
            </button>
            <button
              type="submit"
              disabled={busy}
              className="px-4 py-2 rounded-lg brass-btn text-xs font-semibold"
            >
              Yuborish
            </button>
          </div>
        </form>
      </ModalDialog>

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
            isBot: false,
          });
        }}
      />

      <PlayerDossierModal
        open={Boolean(inspectPlayer)}
        target={inspectPlayer}
        onClose={() => setInspectPlayer(null)}
        onReportPlayer={
          inspectPlayer && !inspectPlayer.isBot && inspectPlayer.userId !== user.id
            ? (targetUid) => {
                setReportTargetId(targetUid);
                setShowReportModal(true);
              }
            : undefined
        }
      />
    </main>
  );
}
