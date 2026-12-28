import type { GamePhase } from '../src/game/types';

export interface VoicePermissionResult {
  allowed: boolean;
  canSpeak: boolean;
  canListen: boolean;
  reason: string;
}

export interface VoiceConfigResponse {
  mode: 'webrtc-mesh' | 'livekit';
  sfuConfigured: boolean;
  turnConfigured: boolean;
  iceServers: Array<{
    urls: string | string[];
    username?: string;
    credential?: string;
  }>;
  maxPeersPerRoom: number;
}

/**
 * Pure server-authoritative voice chat rule evaluator.
 * Strictly enforces phase, life status, spectator isolation, and admin mute.
 */
export function evaluateVoicePermission(params: {
  phase: GamePhase;
  isSeated: boolean;
  isAlive: boolean;
  isSpectator: boolean;
  isMutedByAdmin?: boolean;
}): VoicePermissionResult {
  const { phase, isSeated, isAlive, isSpectator, isMutedByAdmin = false } = params;

  if (isSpectator || !isSeated) {
    return {
      allowed: false,
      canSpeak: false,
      canListen: false,
      reason: 'Tomoshabinlar ovozli chatga ulana olmaydi.',
    };
  }

  if (!isAlive) {
    return {
      allowed: false,
      canSpeak: false,
      canListen: false,
      reason: 'O‘lgan o‘yinchilar ovozli chatdan uziladi.',
    };
  }

  if (phase === 'night') {
    return {
      allowed: false,
      canSpeak: false,
      canListen: false,
      reason: 'Tungi bosqichda ovozli chat o‘chiriladi.',
    };
  }

  if (phase === 'voting') {
    return {
      allowed: false,
      canSpeak: false,
      canListen: false,
      reason: 'Ovoz berish bosqichida ovozli chat o‘chiriladi.',
    };
  }

  if (phase === 'confirm') {
    return {
      allowed: false,
      canSpeak: false,
      canListen: false,
      reason: 'Tasdiqlash bosqichida ovozli chat o‘chiriladi.',
    };
  }

  if (phase === 'morning') {
    return {
      allowed: false,
      canSpeak: false,
      canListen: false,
      reason: 'Tong natijalari e’lon qilinmoqda — ovoz kuting.',
    };
  }

  if (phase === 'ended') {
    return {
      allowed: false,
      canSpeak: false,
      canListen: false,
      reason: 'O‘yin yakunlandi — ovozli aloqa to‘xtatildi.',
    };
  }

  // `lobby`, `countdown`, and `discussion` allow voice chat for living seated players
  if (isMutedByAdmin) {
    return {
      allowed: true,
      canSpeak: false,
      canListen: true,
      reason: 'Sizga administrator tomonidan ovoz cheklovi qo‘yilgan.',
    };
  }

  return {
    allowed: true,
    canSpeak: true,
    canListen: true,
    reason: '',
  };
}

/**
 * Validates WebRTC SDP/ICE signaling relay constraints.
 */
export function validateVoiceSignalRelay(params: {
  senderRoomId: string | null;
  targetRoomId: string | null;
  requestedRoomId: string;
  senderPerm: VoicePermissionResult;
  targetPerm: VoicePermissionResult;
  kind: 'offer' | 'answer' | 'ice';
  payload: unknown;
}): { ok: true } | { ok: false; error: string } {
  const {
    senderRoomId,
    targetRoomId,
    requestedRoomId,
    senderPerm,
    targetPerm,
    kind,
    payload,
  } = params;

  if (!requestedRoomId || senderRoomId !== requestedRoomId) {
    return { ok: false, error: 'Boshqa xona ovozli kanaliga kirish taqiqlangan.' };
  }
  if (!senderPerm.allowed) {
    return { ok: false, error: senderPerm.reason || 'Ovozli aloqa ruxsat etilmagan.' };
  }
  if (!targetRoomId || targetRoomId !== requestedRoomId || !targetPerm.allowed) {
    return { ok: false, error: 'Qabul qiluvchi o‘yinchi hozir ovozli kanalda emas.' };
  }

  if (!payload || typeof payload !== 'object') {
    return { ok: false, error: 'Noto‘g‘ri WebRTC signali.' };
  }

  const serializedLen = (() => {
    try {
      return JSON.stringify(payload).length;
    } catch {
      return Infinity;
    }
  })();

  if (kind === 'ice' && serializedLen > 4096) {
    return { ok: false, error: 'ICE nomzodi hajmi juda katta.' };
  }
  if ((kind === 'offer' || kind === 'answer') && serializedLen > 24_576) {
    return { ok: false, error: 'SDP ma’lumoti hajmi juda katta.' };
  }

  return { ok: true };
}

export function buildVoiceConfigFromEnv(env: NodeJS.ProcessEnv = process.env): VoiceConfigResponse {
  const stunRaw = (env.VOICE_STUN_URLS || '').trim();
  const stunList = stunRaw
    ? stunRaw.split(',').map((s) => s.trim()).filter((s) => /^stuns?:/i.test(s))
    : ['stun:stun.l.google.com:19302', 'stun:stun1.l.google.com:19302'];

  const iceServers: VoiceConfigResponse['iceServers'] = [];
  if (stunList.length > 0) {
    iceServers.push({ urls: stunList });
  }

  const turnRaw = (env.VOICE_TURN_URLS || '').trim();
  const turnList = turnRaw
    ? turnRaw.split(',').map((s) => s.trim()).filter((s) => /^turns?:/i.test(s))
    : [];
  const turnUser = (env.VOICE_TURN_USERNAME || '').trim();
  const turnCred = (env.VOICE_TURN_CREDENTIAL || '').trim();
  const turnConfigured = Boolean(turnList.length > 0 && turnUser && turnCred);

  if (turnConfigured) {
    iceServers.push({
      urls: turnList,
      username: turnUser,
      credential: turnCred,
    });
  }

  const livekitUrl = (env.LIVEKIT_URL || '').trim();
  const livekitKey = (env.LIVEKIT_API_KEY || '').trim();
  const livekitSecret = (env.LIVEKIT_API_SECRET || '').trim();
  const sfuConfigured = Boolean(livekitUrl && livekitKey && livekitSecret);

  return {
    mode: sfuConfigured ? 'livekit' : 'webrtc-mesh',
    sfuConfigured,
    turnConfigured,
    iceServers,
    maxPeersPerRoom: 12,
  };
}

export function clampVoiceLevel(raw: unknown): number {
  const num = Number(raw);
  if (!Number.isFinite(num) || num <= 0) return 0;
  if (num >= 1) return 1;
  return Math.round(num * 100) / 100;
}
