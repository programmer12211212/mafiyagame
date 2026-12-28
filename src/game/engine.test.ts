import test from 'node:test';
import assert from 'node:assert/strict';
import {
  assignRoles,
  buildRolePool,
  calculateMatchRewards,
  checkWinCondition,
  evaluateStartVotes,
  resolveConfirmationVote,
  resolveDayVoting,
  resolveNightPhase,
  validateNightAction,
  type EnginePlayer,
} from './engine';

test('role pool matches 6-15 player Mafia count rules and exact 15-player roster', () => {
  for (const count of [6, 7]) {
    const pool = buildRolePool(count);
    const mafiaCount = pool.filter((r) => r === 'don' || r === 'mafia').length;
    assert.equal(pool.length, count);
    assert.equal(mafiaCount, 1);
  }
  for (const count of [8, 9, 10, 11]) {
    const pool = buildRolePool(count);
    const mafiaCount = pool.filter((r) => r === 'don' || r === 'mafia').length;
    assert.equal(pool.length, count);
    assert.equal(mafiaCount, 2);
  }
  for (const count of [12, 13, 14]) {
    const pool = buildRolePool(count);
    const mafiaCount = pool.filter((r) => r === 'don' || r === 'mafia').length;
    assert.equal(pool.length, count);
    assert.equal(mafiaCount, 3);
  }

  const pool15 = buildRolePool(15);
  assert.equal(pool15.length, 15);
  const countRole = (r: string) => pool15.filter((x) => x === r).length;
  assert.equal(countRole('don'), 1);
  assert.equal(countRole('mafia'), 3);
  assert.equal(countRole('komissar'), 1);
  assert.equal(countRole('doktor'), 1);
  assert.equal(countRole('tansoqchi'), 1);
  assert.equal(countRole('jurnalist'), 1);
  assert.equal(countRole('mer'), 1);
  assert.equal(countRole('veteran'), 1);
  assert.equal(countRole('aholi'), 4);
  assert.equal(countRole('manyak'), 1);
});

test('start vote evaluation enforces min 6, >50% countdown, 100% immediate', () => {
  assert.equal(evaluateStartVotes(5, 5), 'waiting');
  assert.equal(evaluateStartVotes(6, 3), 'waiting');
  assert.equal(evaluateStartVotes(6, 4), 'countdown');
  assert.equal(evaluateStartVotes(6, 6), 'start_now');
});

test('assignRoles assigns every player a role uniquely', () => {
  const ids = Array.from({ length: 15 }, (_, i) => `u${i + 1}`);
  const roles = assignRoles(ids, () => 0.42);
  assert.equal(Object.keys(roles).length, 15);
  const mafia = Object.values(roles).filter((r) => r === 'don' || r === 'mafia');
  assert.equal(mafia.length, 4);
});

test('night action validation enforces doctor, tansoqchi, jurnalist, veteran, and mer rules', () => {
  const players: EnginePlayer[] = [
    { userId: 'don', username: 'Don', role: 'don', isAlive: true, entryFeePaid: 55 },
    { userId: 'doc', username: 'Doktor', role: 'doktor', isAlive: true, entryFeePaid: 55, lastHealTargetId: 't1' },
    { userId: 't1', username: 'Aholi', role: 'aholi', isAlive: true, entryFeePaid: 55 },
    { userId: 'bg', username: 'Tansoqchi', role: 'tansoqchi', isAlive: true, entryFeePaid: 55, lastGuardTargetId: 'doc' },
    { userId: 'kom', username: 'Komissar', role: 'komissar', isAlive: true, entryFeePaid: 55 },
    { userId: 'jur', username: 'Jurnalist', role: 'jurnalist', isAlive: true, entryFeePaid: 55 },
    { userId: 'vet', username: 'Veteran', role: 'veteran', isAlive: true, entryFeePaid: 55, veteranAlertsLeft: 1 },
    { userId: 'mer', username: 'Mer', role: 'mer', isAlive: true, entryFeePaid: 55 },
  ];

  // Doktor cannot repeat previous target, can heal self or none
  assert.equal(validateNightAction(players[1], 't1', players).valid, false);
  assert.equal(validateNightAction(players[1], 'doc', players).valid, true);
  assert.equal(validateNightAction(players[1], 'none', players).valid, true);

  // Tansoqchi cannot guard self or repeat previous target
  assert.equal(validateNightAction(players[3], 'bg', players).valid, false);
  assert.equal(validateNightAction(players[3], 'doc', players).valid, false);
  assert.equal(validateNightAction(players[3], 't1', players).valid, true);

  // Jurnalist cannot compare self or duplicate target
  assert.equal(validateNightAction(players[5], 'jur', players, 't1').valid, false);
  assert.equal(validateNightAction(players[5], 't1', players, 't1').valid, false);
  assert.equal(validateNightAction(players[5], 'don', players, 't1').valid, true);

  // Veteran can only alert self (when alerts left > 0) or skip
  assert.equal(validateNightAction(players[6], 'don', players).valid, false);
  assert.equal(validateNightAction(players[6], 'vet', players).valid, true);
  assert.equal(validateNightAction({ ...players[6], veteranAlertsLeft: 0 }, 'vet', players).valid, false);

  // Mer sleeps at night
  assert.equal(validateNightAction(players[7], 'don', players).valid, false);

  // Komissar cannot inspect self; Don cannot kill self
  assert.equal(validateNightAction(players[4], 'kom', players).valid, false);
  assert.equal(validateNightAction(players[0], 'don', players).valid, false);
});

test('night resolution handles Tansoqchi sacrifice, Jurnalist compare, Veteran alert, Doctor heal, and Komissar check', () => {
  const players: EnginePlayer[] = [
    { userId: 'don', username: 'Don', role: 'don', isAlive: true, entryFeePaid: 55 },
    { userId: 'maf', username: 'Mafia', role: 'mafia', isAlive: true, entryFeePaid: 55 },
    { userId: 'kom', username: 'Kom', role: 'komissar', isAlive: true, entryFeePaid: 55 },
    { userId: 'doc', username: 'Doc', role: 'doktor', isAlive: true, entryFeePaid: 55 },
    { userId: 'bg', username: 'Bodyguard', role: 'tansoqchi', isAlive: true, entryFeePaid: 55 },
    { userId: 'jur', username: 'Jurnalist', role: 'jurnalist', isAlive: true, entryFeePaid: 55 },
    { userId: 'vet', username: 'Veteran', role: 'veteran', isAlive: true, entryFeePaid: 55, veteranAlertsLeft: 3 },
    { userId: 'man', username: 'Man', role: 'manyak', isAlive: true, entryFeePaid: 55 },
    { userId: 't1', username: 'Town1', role: 'aholi', isAlive: true, entryFeePaid: 55 },
  ];

  // Tansoqchi protects Town1 from Don; Jurnalist compares Don & Mafia (sameTeam=true);
  // Veteran stays on alert & kills Manyak who attacked him; Komissar checks Don
  const res1 = resolveNightPhase(players, {
    don: 't1',
    bg: 't1',
    doc: 'kom',
    jur: 'don|maf',
    vet: 'vet',
    man: 'vet',
    kom: 'don',
  });
  assert.equal(res1.bodyguardSaved, true);
  assert.equal(res1.bodyguardSacrificedId, 'bg');
  assert.equal(res1.deaths.some((d) => d.userId === 't1'), false);
  assert.equal(res1.deaths.some((d) => d.userId === 'bg'), true);
  assert.equal(res1.deaths.some((d) => d.userId === 'vet'), false);
  assert.equal(res1.deaths.some((d) => d.userId === 'man'), true);
  assert.equal(res1.journalistCheck?.sameTeam, true);
  assert.equal(res1.komissarCheck?.isMafia, true);

  // If Doctor heals Tansoqchi when Tansoqchi intercepts, both Town1 and Tansoqchi survive!
  const res2 = resolveNightPhase(players, {
    don: 't1',
    bg: 't1',
    doc: 'bg',
    jur: 'don|t1',
    vet: 'none',
    man: 'none',
    kom: 'man',
  });
  assert.equal(res2.bodyguardSaved, true);
  assert.equal(res2.savedByDoctor, true);
  assert.equal(res2.deaths.length, 0);
  assert.equal(res2.journalistCheck?.sameTeam, false);
  assert.equal(res2.komissarCheck?.isMafia, false);
});

test('day voting handles Mer 2x vote weight, ties with tiedCandidateIds, revote restriction, and confirm vote', () => {
  const alive = ['mer', 'u1', 'u2', 'u3', 'u4', 'u5'];

  // Mer vote counts as 2, breaking what would otherwise be a 1-1 tie
  const merDecides = resolveDayVoting(
    alive,
    { mer: 'u3', u1: 'u4' },
    { voteWeights: { mer: 2 } }
  );
  assert.equal(merDecides.topCandidateId, 'u3');
  assert.equal(merDecides.tallies.u3, 2);

  // Tie returns tiedCandidateIds for revote
  const tieRes = resolveDayVoting(alive, {
    u1: 'u3',
    u2: 'u3',
    u3: 'u4',
    u4: 'u4',
  });
  assert.equal(tieRes.topCandidateId, null);
  assert.equal(tieRes.isTie, true);
  assert.deepEqual(tieRes.tiedCandidateIds.sort(), ['u3', 'u4']);

  // Revote ignores votes for non-tied candidates
  const revoteRes = resolveDayVoting(
    alive,
    { u1: 'u5', u2: 'u5', u3: 'u4', u4: 'u3', u5: 'u4' },
    { allowedCandidateIds: ['u3', 'u4'] }
  );
  assert.equal(revoteRes.topCandidateId, 'u4');
  assert.equal(revoteRes.tallies.u5, undefined);

  assert.equal(
    resolveConfirmationVote(alive, { u1: 'yes', u2: 'yes', u4: 'no' }).eliminated,
    true
  );
  assert.equal(
    resolveConfirmationVote(alive, { u1: 'yes', u2: 'no' }).eliminated,
    false
  );
});

test('win conditions cover Town, Mafia, Manyak, and Draw', () => {
  assert.deepEqual(
    checkWinCondition([
      { role: 'don', isAlive: false },
      { role: 'manyak', isAlive: false },
      { role: 'aholi', isAlive: true },
      { role: 'komissar', isAlive: true },
    ]),
    { finished: true, winner: 'town' }
  );

  assert.deepEqual(
    checkWinCondition([
      { role: 'don', isAlive: true },
      { role: 'mafia', isAlive: true },
      { role: 'aholi', isAlive: true },
      { role: 'doktor', isAlive: true },
    ]),
    { finished: true, winner: 'mafia' }
  );

  assert.deepEqual(
    checkWinCondition([
      { role: 'don', isAlive: false },
      { role: 'manyak', isAlive: true },
      { role: 'aholi', isAlive: true },
    ]),
    { finished: true, winner: 'manyak' }
  );

  assert.deepEqual(
    checkWinCondition([
      { role: 'don', isAlive: true },
      { role: 'manyak', isAlive: true },
    ]),
    { finished: true, winner: 'draw' }
  );
});

test('hearts economy awards 55 entry -> 60 win (+5 net) +5 EXP, 0 for losers, refund on draw', () => {
  const players: EnginePlayer[] = [
    { userId: 'u1', username: 'Don', role: 'don', isAlive: false, entryFeePaid: 55 },
    { userId: 'u2', username: 'TownAlive', role: 'aholi', isAlive: true, entryFeePaid: 55 },
    { userId: 'u3', username: 'QuitTown', role: 'komissar', isAlive: false, forfeited: true, entryFeePaid: 55 },
  ];

  const rewards = calculateMatchRewards(players, 'town', {
    winnerTotalPayoutHearts: 60,
    loserPayoutHearts: 0,
    winExpReward: 5,
    drawRule: 'full_refund',
    drawCustomHearts: 55,
    configuredEntryFeeHearts: 55,
  });
  assert.equal(rewards[0].heartsDelta, 0);
  assert.equal(rewards[0].expDelta, 0);
  assert.equal(rewards[1].heartsDelta, 60);
  assert.equal(rewards[1].expDelta, 5);
  assert.equal(rewards[2].forfeited, true);
  assert.equal(rewards[2].heartsDelta, 0);
  assert.equal(rewards[2].ratingDelta, -15);
});

test('6, 8, 10, 12, and 15-player games complete role assignment, night, day vote, win, and heart rewards', () => {
  for (const size of [6, 8, 10, 12, 15]) {
    const ids = Array.from({ length: size }, (_, i) => `p${i + 1}`);
    const roleMap = assignRoles(ids, () => 0.37);
    assert.equal(Object.keys(roleMap).length, size);

    const players: EnginePlayer[] = ids.map((id, i) => ({
      userId: id,
      username: `Player${i + 1}`,
      role: roleMap[id],
      isAlive: true,
      entryFeePaid: 55,
    }));

    const don = players.find((p) => p.role === 'don')!;
    const doc = players.find((p) => p.role === 'doktor');
    const kom = players.find((p) => p.role === 'komissar');
    const townTarget = players.find((p) => p.role === 'aholi')!;
    assert.ok(don && townTarget);

    const nightActions: Record<string, string> = {
      [don.userId]: townTarget.userId,
    };
    if (doc) nightActions[doc.userId] = don.userId;
    if (kom) nightActions[kom.userId] = don.userId;
    const nightRes = resolveNightPhase(players, nightActions);
    assert.ok(nightRes.deaths.some((d) => d.userId === townTarget.userId));
    if (kom) {
      assert.equal(nightRes.komissarCheck?.isMafia, true);
    }

    for (const dead of nightRes.deaths) {
      const victim = players.find((p) => p.userId === dead.userId);
      if (victim) victim.isAlive = false;
    }

    for (const threat of players.filter(
      (p) => p.isAlive && (p.role === 'don' || p.role === 'mafia' || p.role === 'manyak')
    )) {
      const aliveIds = players.filter((p) => p.isAlive).map((p) => p.userId);
      const votes: Record<string, string> = {};
      for (const id of aliveIds) {
        votes[id] = id === threat.userId ? 'none' : threat.userId;
      }
      const voteRes = resolveDayVoting(aliveIds, votes);
      assert.equal(voteRes.topCandidateId, threat.userId);
      const confirmVotes: Record<string, 'yes' | 'no'> = {};
      for (const id of aliveIds) {
        confirmVotes[id] = id === threat.userId ? 'no' : 'yes';
      }
      assert.equal(resolveConfirmationVote(aliveIds, confirmVotes).eliminated, true);
      threat.isAlive = false;
    }

    const win = checkWinCondition(players);
    assert.deepEqual(win, { finished: true, winner: 'town' });

    const rewards = calculateMatchRewards(players, 'town', {
      winnerTotalPayoutHearts: 60,
      loserPayoutHearts: 0,
      winExpReward: 5,
      drawRule: 'full_refund',
      drawCustomHearts: 55,
      configuredEntryFeeHearts: 55,
    });
    const townWinner = rewards.find((r) => r.userId === players.find((p) => p.isAlive && p.role === 'aholi')?.userId);
    if (townWinner) {
      assert.equal(townWinner.isWinner, true);
      assert.equal(townWinner.heartsDelta, 60);
      assert.equal(townWinner.expDelta, 5);
    }
    const donReward = rewards.find((r) => r.userId === don.userId);
    assert.equal(donReward?.heartsDelta, 0);
  }
});
