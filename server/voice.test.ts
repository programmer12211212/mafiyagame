import test from 'node:test';
import assert from 'node:assert/strict';
import {
  buildVoiceConfigFromEnv,
  clampVoiceLevel,
  evaluateVoicePermission,
  validateVoiceSignalRelay,
} from './voiceRules';

test('voice permissions allow alive seated players during lobby, countdown, and discussion', () => {
  for (const allowedPhase of ['lobby', 'countdown', 'discussion'] as const) {
    assert.deepEqual(
      evaluateVoicePermission({
        phase: allowedPhase,
        isSeated: true,
        isAlive: true,
        isSpectator: false,
      }),
      { allowed: true, canSpeak: true, canListen: true, reason: '' },
      `Expected ${allowedPhase} to allow voice`
    );
  }

  for (const blockedPhase of ['night', 'voting', 'confirm', 'morning', 'ended'] as const) {
    const res = evaluateVoicePermission({
      phase: blockedPhase,
      isSeated: true,
      isAlive: true,
      isSpectator: false,
    });
    assert.equal(res.allowed, false, `Expected ${blockedPhase} to block voice`);
    assert.equal(res.canSpeak, false);
    assert.equal(res.canListen, false);
  }
});

test('dead players and spectators cannot join or listen to voice chat', () => {
  assert.equal(
    evaluateVoicePermission({
      phase: 'discussion',
      isSeated: true,
      isAlive: false,
      isSpectator: false,
    }).allowed,
    false
  );
  assert.equal(
    evaluateVoicePermission({
      phase: 'lobby',
      isSeated: false,
      isAlive: false,
      isSpectator: true,
    }).allowed,
    false
  );
});

test('admin-muted living player can listen during lobby and discussion but cannot speak', () => {
  for (const phase of ['lobby', 'discussion'] as const) {
    const perm = evaluateVoicePermission({
      phase,
      isSeated: true,
      isAlive: true,
      isSpectator: false,
      isMutedByAdmin: true,
    });
    assert.equal(perm.allowed, true);
    assert.equal(perm.canListen, true);
    assert.equal(perm.canSpeak, false);
  }
});

test('signal relay blocks cross-room, unauthorized, and oversized SDP/ICE payloads', () => {
  const okPerm = { allowed: true, canSpeak: true, canListen: true, reason: '' };
  const blockedPerm = { allowed: false, canSpeak: false, canListen: false, reason: 'Night' };

  assert.equal(
    validateVoiceSignalRelay({
      senderRoomId: 'r1',
      targetRoomId: 'r1',
      requestedRoomId: 'r1',
      senderPerm: okPerm,
      targetPerm: okPerm,
      kind: 'offer',
      payload: { type: 'offer', sdp: 'v=0' },
    }).ok,
    true
  );

  // Cross-room attempt
  assert.equal(
    validateVoiceSignalRelay({
      senderRoomId: 'r1',
      targetRoomId: 'r2',
      requestedRoomId: 'r1',
      senderPerm: okPerm,
      targetPerm: okPerm,
      kind: 'offer',
      payload: { type: 'offer', sdp: 'v=0' },
    }).ok,
    false
  );

  // Target dead / blocked
  assert.equal(
    validateVoiceSignalRelay({
      senderRoomId: 'r1',
      targetRoomId: 'r1',
      requestedRoomId: 'r1',
      senderPerm: okPerm,
      targetPerm: blockedPerm,
      kind: 'answer',
      payload: { type: 'answer', sdp: 'v=0' },
    }).ok,
    false
  );

  // Oversized ICE candidate
  assert.equal(
    validateVoiceSignalRelay({
      senderRoomId: 'r1',
      targetRoomId: 'r1',
      requestedRoomId: 'r1',
      senderPerm: okPerm,
      targetPerm: okPerm,
      kind: 'ice',
      payload: { candidate: 'a'.repeat(5000) },
    }).ok,
    false
  );
});

test('buildVoiceConfigFromEnv honestly reports unconfigured TURN and LiveKit SFU', () => {
  const defaultCfg = buildVoiceConfigFromEnv({});
  assert.equal(defaultCfg.mode, 'webrtc-mesh');
  assert.equal(defaultCfg.turnConfigured, false);
  assert.equal(defaultCfg.sfuConfigured, false);
  assert.equal(defaultCfg.iceServers.length, 1);

  const turnCfg = buildVoiceConfigFromEnv({
    VOICE_TURN_URLS: 'turn:turn.example.com:3478',
    VOICE_TURN_USERNAME: 'u',
    VOICE_TURN_CREDENTIAL: 'p',
  });
  assert.equal(turnCfg.turnConfigured, true);
  assert.equal(turnCfg.sfuConfigured, false);
  assert.equal(turnCfg.iceServers.length, 2);

  const sfuCfg = buildVoiceConfigFromEnv({
    LIVEKIT_URL: 'wss://lk.example.com',
    LIVEKIT_API_KEY: 'k',
    LIVEKIT_API_SECRET: 's',
  });
  assert.equal(sfuCfg.mode, 'livekit');
  assert.equal(sfuCfg.sfuConfigured, true);
});

test('clampVoiceLevel strictly bounds values between 0 and 1', () => {
  assert.equal(clampVoiceLevel(-5), 0);
  assert.equal(clampVoiceLevel(NaN), 0);
  assert.equal(clampVoiceLevel(0.4567), 0.46);
  assert.equal(clampVoiceLevel(9.9), 1);
});
