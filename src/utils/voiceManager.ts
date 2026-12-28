import type { SocketVoiceEvent, VoiceClientConfig } from '../api/client';

export type VoiceConnectionStatus =
  | 'idle'
  | 'connecting'
  | 'connected'
  | 'permission-denied'
  | 'unavailable'
  | 'reconnecting'
  | 'error';

export interface VoiceManagerCallbacks {
  sendSignal: (msg: Record<string, unknown>) => boolean;
  onStatusChange: (status: VoiceConnectionStatus, message: string | null) => void;
  onLocalAudioState: (state: { micOn: boolean; speaking: boolean; level: number }) => void;
}

const DEFAULT_ICE_SERVERS: RTCIceServer[] = [
  { urls: ['stun:stun.l.google.com:19302', 'stun:stun1.l.google.com:19302'] },
];

export class VoiceChatManager {
  private myUserId: string;
  private roomId: string | null = null;
  private iceServers: RTCIceServer[] = DEFAULT_ICE_SERVERS;
  private callbacks: VoiceManagerCallbacks;

  private peers = new Map<string, RTCPeerConnection>();
  private audioElements = new Map<string, HTMLAudioElement>();
  private reconnectTimers = new Map<string, number>();

  private localStream: MediaStream | null = null;
  private audioContext: AudioContext | null = null;
  private analyser: AnalyserNode | null = null;
  private meterTimer: number | null = null;
  private micOn = false;
  private speaking = false;
  private lastLevelSentAt = 0;
  private lastSpeakingSent = false;
  private joined = false;

  constructor(myUserId: string, callbacks: VoiceManagerCallbacks) {
    this.myUserId = myUserId;
    this.callbacks = callbacks;
  }

  configure(config: VoiceClientConfig | null): void {
    if (config?.iceServers && config.iceServers.length > 0) {
      this.iceServers = config.iceServers;
    }
  }

  isMicActive(): boolean {
    return this.micOn;
  }

  isJoined(): boolean {
    return this.joined;
  }

  async joinRoomChannel(roomId: string): Promise<void> {
    if (this.joined && this.roomId === roomId) return;
    if (this.roomId && this.roomId !== roomId) {
      this.disconnectAll();
    }
    this.roomId = roomId;
    this.joined = true;
    this.callbacks.onStatusChange('connecting', 'Ovozli kanalga ulanilmoqda...');
    const sent = this.callbacks.sendSignal({ type: 'voice:join', roomId });
    if (!sent) {
      this.callbacks.onStatusChange('reconnecting', 'WebSocket qayta ulanmoqda...');
    }
  }

  async toggleMicrophone(): Promise<boolean> {
    if (!this.joined || !this.roomId) {
      this.callbacks.onStatusChange('error', 'Avval muhokama bosqichini kuting.');
      return false;
    }

    if (this.micOn) {
      this.stopMicrophone();
      return false;
    }

    if (typeof window === 'undefined' || !window.isSecureContext) {
      this.callbacks.onStatusChange(
        'unavailable',
        'Mikrofon faqat HTTPS ulanishida ishlaydi.'
      );
      return false;
    }

    if (!navigator.mediaDevices || !navigator.mediaDevices.getUserMedia) {
      this.callbacks.onStatusChange(
        'unavailable',
        'Qurilmangiz yoki Telegram WebView mikrofonni qo‘llab-quvvatlamaydi.'
      );
      return false;
    }

    try {
      const stream = await navigator.mediaDevices.getUserMedia({
        audio: {
          echoCancellation: true,
          noiseSuppression: true,
          autoGainControl: true,
        },
        video: false,
      });

      // Guard if user left room or phase changed while permission dialog was open
      if (!this.joined || !this.roomId) {
        stream.getTracks().forEach((t) => t.stop());
        return false;
      }

      this.localStream = stream;
      this.micOn = true;

      // Replace or add audio track on all active peer connections without creating duplicate streams
      const audioTrack = stream.getAudioTracks()[0];
      if (audioTrack) {
        for (const [peerId, pc] of this.peers.entries()) {
          const sender = pc.getSenders().find((s) => s.track?.kind === 'audio');
          if (sender) {
            await sender.replaceTrack(audioTrack).catch(() => {});
          } else {
            pc.addTrack(audioTrack, stream);
            await this.renegotiateOffer(peerId, pc);
          }
        }
      }

      this.startAudioMeter(stream);
      this.callbacks.onStatusChange('connected', 'Mikrofon yoniq');
      this.callbacks.onLocalAudioState({ micOn: true, speaking: false, level: 0 });
      this.emitState(true, false, 0, true);
      return true;
    } catch (err) {
      const name = err instanceof DOMException ? err.name : '';
      if (name === 'NotAllowedError' || name === 'PermissionDeniedError') {
        this.callbacks.onStatusChange(
          'permission-denied',
          'Mikrofon ruxsati berilmadi. Brauzer yoki Telegram sozlamasidan ruxsat bering.'
        );
      } else if (name === 'NotFoundError' || name === 'DevicesNotFoundError') {
        this.callbacks.onStatusChange('unavailable', 'Mikrofon qurilmasi topilmadi.');
      } else if (name === 'NotReadableError') {
        this.callbacks.onStatusChange('error', 'Mikrofon boshqa ilova tomonidan band.');
      } else {
        this.callbacks.onStatusChange('error', 'Mikrofonni yoqishda xatolik yuz berdi.');
      }
      this.micOn = false;
      this.callbacks.onLocalAudioState({ micOn: false, speaking: false, level: 0 });
      return false;
    }
  }

  stopMicrophone(): void {
    if (this.meterTimer !== null) {
      window.clearInterval(this.meterTimer);
      this.meterTimer = null;
    }
    if (this.audioContext) {
      void this.audioContext.close().catch(() => {});
      this.audioContext = null;
      this.analyser = null;
    }
    if (this.localStream) {
      for (const track of this.localStream.getTracks()) {
        track.stop();
      }
      this.localStream = null;
    }
    for (const pc of this.peers.values()) {
      for (const sender of pc.getSenders()) {
        if (sender.track?.kind === 'audio') {
          void sender.replaceTrack(null).catch(() => {});
        }
      }
    }
    this.micOn = false;
    this.speaking = false;
    this.lastSpeakingSent = false;
    this.callbacks.onLocalAudioState({ micOn: false, speaking: false, level: 0 });
    if (this.joined && this.roomId) {
      this.callbacks.onStatusChange('connected', 'Mikrofon o‘chiq');
      this.emitState(false, false, 0, true);
    }
  }

  handleSocketEvent(ev: SocketVoiceEvent): void {
    if (!ev.roomId || ev.roomId !== this.roomId) {
      if (ev.type !== 'voice:force-disconnect' && ev.type !== 'voice:error') {
        return;
      }
    }

    switch (ev.type) {
      case 'voice:peers': {
        this.callbacks.onStatusChange(
          'connected',
          this.micOn ? 'Mikrofon yoniq' : 'Tinglash rejimi'
        );
        const list = Array.isArray(ev.peers) ? (ev.peers as string[]) : [];
        for (const peerId of list) {
          if (peerId && peerId !== this.myUserId) {
            this.ensurePeerConnection(peerId, this.myUserId < peerId);
          }
        }
        break;
      }
      case 'voice:peer-joined': {
        if (ev.userId && ev.userId !== this.myUserId) {
          this.ensurePeerConnection(ev.userId, this.myUserId < ev.userId);
        }
        break;
      }
      case 'voice:peer-left': {
        if (ev.userId) {
          this.closePeer(ev.userId);
        }
        break;
      }
      case 'voice:offer': {
        if (ev.fromUserId && ev.fromUserId !== this.myUserId && ev.payload) {
          void this.handleOffer(ev.fromUserId, ev.payload as RTCSessionDescriptionInit);
        }
        break;
      }
      case 'voice:answer': {
        if (ev.fromUserId && ev.fromUserId !== this.myUserId && ev.payload) {
          const pc = this.peers.get(ev.fromUserId);
          if (pc && pc.signalingState === 'have-local-offer') {
            void pc
              .setRemoteDescription(new RTCSessionDescription(ev.payload as RTCSessionDescriptionInit))
              .catch(() => {});
          }
        }
        break;
      }
      case 'voice:ice': {
        if (ev.fromUserId && ev.fromUserId !== this.myUserId && ev.payload) {
          const pc = this.peers.get(ev.fromUserId);
          if (pc) {
            void pc
              .addIceCandidate(new RTCIceCandidate(ev.payload as RTCIceCandidateInit))
              .catch(() => {});
          }
        }
        break;
      }
      case 'voice:force-disconnect': {
        this.disconnectAll(false);
        this.callbacks.onStatusChange('idle', ev.reason || 'Ovozli aloqa to‘xtatildi.');
        break;
      }
      case 'voice:error': {
        if (ev.error) {
          this.callbacks.onStatusChange('error', ev.error);
        }
        break;
      }
      default:
        break;
    }
  }

  disconnectAll(notifyServer = true): void {
    const prevRoomId = this.roomId;
    this.joined = false;
    this.stopMicrophone();

    for (const timer of this.reconnectTimers.values()) {
      window.clearTimeout(timer);
    }
    this.reconnectTimers.clear();

    for (const peerId of Array.from(this.peers.keys())) {
      this.closePeer(peerId);
    }

    if (notifyServer && prevRoomId) {
      this.callbacks.sendSignal({ type: 'voice:leave', roomId: prevRoomId });
    }
    this.roomId = null;
    this.callbacks.onStatusChange('idle', null);
  }

  private ensurePeerConnection(peerId: string, shouldOffer: boolean): RTCPeerConnection {
    const existing = this.peers.get(peerId);
    if (existing) return existing;

    const pc = new RTCPeerConnection({ iceServers: this.iceServers });
    this.peers.set(peerId, pc);

    // Ensure receive audio transceiver exists even before local mic is turned on
    if (this.localStream) {
      for (const track of this.localStream.getAudioTracks()) {
        pc.addTrack(track, this.localStream);
      }
    } else {
      pc.addTransceiver('audio', { direction: 'sendrecv' });
    }

    pc.onicecandidate = (e) => {
      if (e.candidate && this.roomId) {
        this.callbacks.sendSignal({
          type: 'voice:ice',
          roomId: this.roomId,
          toUserId: peerId,
          payload: e.candidate.toJSON(),
        });
      }
    };

    pc.ontrack = (e) => {
      const stream = e.streams[0] || new MediaStream([e.track]);
      this.attachRemoteAudio(peerId, stream);
    };

    pc.onconnectionstatechange = () => {
      if (pc.connectionState === 'failed' || pc.connectionState === 'disconnected') {
        if (!this.reconnectTimers.has(peerId)) {
          this.callbacks.onStatusChange('reconnecting', 'Ovozli aloqa tiklanmoqda...');
          const t = window.setTimeout(() => {
            this.reconnectTimers.delete(peerId);
            if (this.peers.get(peerId) === pc && this.joined && this.myUserId < peerId) {
              void this.renegotiateOffer(peerId, pc, true);
            }
          }, 2000);
          this.reconnectTimers.set(peerId, t);
        }
      } else if (pc.connectionState === 'connected') {
        const t = this.reconnectTimers.get(peerId);
        if (t) {
          window.clearTimeout(t);
          this.reconnectTimers.delete(peerId);
        }
        this.callbacks.onStatusChange(
          'connected',
          this.micOn ? 'Mikrofon yoniq' : 'Tinglash rejimi'
        );
      }
    };

    if (shouldOffer) {
      void this.renegotiateOffer(peerId, pc);
    }

    return pc;
  }

  private async renegotiateOffer(
    peerId: string,
    pc: RTCPeerConnection,
    iceRestart = false
  ): Promise<void> {
    if (!this.roomId) return;
    try {
      const offer = await pc.createOffer({
        offerToReceiveAudio: true,
        iceRestart,
      });
      await pc.setLocalDescription(offer);
      this.callbacks.sendSignal({
        type: 'voice:offer',
        roomId: this.roomId,
        toUserId: peerId,
        payload: pc.localDescription,
      });
    } catch {
      // Non-fatal offer retry handled by connection state watcher
    }
  }

  private async handleOffer(peerId: string, offer: RTCSessionDescriptionInit): Promise<void> {
    if (!this.roomId) return;
    const pc = this.ensurePeerConnection(peerId, false);
    try {
      if (pc.signalingState !== 'stable') {
        await pc.setLocalDescription({ type: 'rollback' }).catch(() => {});
      }
      await pc.setRemoteDescription(new RTCSessionDescription(offer));
      const answer = await pc.createAnswer();
      await pc.setLocalDescription(answer);
      this.callbacks.sendSignal({
        type: 'voice:answer',
        roomId: this.roomId,
        toUserId: peerId,
        payload: pc.localDescription,
      });
    } catch {
      // Ignore transient glare errors
    }
  }

  private attachRemoteAudio(peerId: string, stream: MediaStream): void {
    // Strictly one <audio> element per peer — prevents double playback!
    let el = this.audioElements.get(peerId);
    if (!el) {
      el = document.createElement('audio');
      el.autoplay = true;
      el.setAttribute('playsinline', 'true');
      el.setAttribute('data-voice-peer', peerId);
      el.style.display = 'none';
      document.body.appendChild(el);
      this.audioElements.set(peerId, el);
    }
    if (el.srcObject !== stream) {
      el.srcObject = stream;
    }
    void el.play().catch(() => {
      // iOS/Telegram autoplay policy unlocks smoothly on next tap
    });
  }

  private closePeer(peerId: string): void {
    const t = this.reconnectTimers.get(peerId);
    if (t) {
      window.clearTimeout(t);
      this.reconnectTimers.delete(peerId);
    }
    const pc = this.peers.get(peerId);
    if (pc) {
      pc.onicecandidate = null;
      pc.ontrack = null;
      pc.onconnectionstatechange = null;
      try {
        pc.close();
      } catch {
        // Ignore close errors
      }
      this.peers.delete(peerId);
    }
    const el = this.audioElements.get(peerId);
    if (el) {
      el.pause();
      el.srcObject = null;
      el.remove();
      this.audioElements.delete(peerId);
    }
  }

  private startAudioMeter(stream: MediaStream): void {
    try {
      const AudioCtx =
        window.AudioContext || (window as unknown as { webkitAudioContext: typeof AudioContext }).webkitAudioContext;
      if (!AudioCtx) return;
      const ctx = new AudioCtx();
      const source = ctx.createMediaStreamSource(stream);
      const analyser = ctx.createAnalyser();
      analyser.fftSize = 256;
      analyser.smoothingTimeConstant = 0.72;
      source.connect(analyser);

      this.audioContext = ctx;
      this.analyser = analyser;

      const data = new Uint8Array(analyser.frequencyBinCount);
      this.meterTimer = window.setInterval(() => {
        if (!this.analyser || !this.micOn) return;
        this.analyser.getByteFrequencyData(data);
        let sum = 0;
        for (let i = 0; i < data.length; i++) {
          sum += data[i];
        }
        const avg = sum / data.length;
        const level = Math.min(1, Math.max(0, (avg - 8) / 80));
        const isSpeaking = level > 0.08;

        this.speaking = isSpeaking;
        this.callbacks.onLocalAudioState({ micOn: true, speaking: isSpeaking, level });

        const now = Date.now();
        if (isSpeaking !== this.lastSpeakingSent || now - this.lastLevelSentAt > 180) {
          this.emitState(true, isSpeaking, level, false);
        }
      }, 90);
    } catch {
      // Fallback: mic still transmits even if AudioContext meter is blocked
    }
  }

  private emitState(micOn: boolean, speaking: boolean, level: number, force: boolean): void {
    if (!this.roomId) return;
    const now = Date.now();
    if (!force && now - this.lastLevelSentAt < 90) return;
    this.lastLevelSentAt = now;
    this.lastSpeakingSent = speaking;
    this.callbacks.sendSignal({
      type: 'voice:state',
      roomId: this.roomId,
      micOn,
      speaking,
      level: Math.round(level * 100) / 100,
    });
  }
}
