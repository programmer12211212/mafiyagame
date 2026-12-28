import { getRoleTeam, hasNightAction, isMafiaRole } from './roles';
import type { RoleId, WinnerTeam } from './types';

export interface EnginePlayer {
  userId: string;
  username: string;
  role: RoleId;
  isAlive: boolean;
  forfeited?: boolean;
  entryFeePaid: number;
  lastHealTargetId?: string | null;
  lastBlockTargetId?: string | null;
  lastGuardTargetId?: string | null;
  veteranAlertsLeft?: number;
  hasProtectionActive?: boolean;
  hasFalseDocuments?: boolean;
}

export type StartEvaluation = 'waiting' | 'countdown' | 'start_now';

export function evaluateStartVotes(
  seatedCount: number,
  startVotesCount: number,
  minPlayers = 6
): StartEvaluation {
  if (seatedCount < minPlayers) {
    return 'waiting';
  }
  if (startVotesCount >= seatedCount) {
    return 'start_now';
  }
  if (startVotesCount > seatedCount / 2) {
    return 'countdown';
  }
  return 'waiting';
}

/**
 * Exact classic Mafia role pool (6-15 players):
 * - 15 players: Don (1), Mafia (3), Komissar (1), Doktor (1), Tansoqchi (1),
 *               Jurnalist (1), Mer (1), Veteran (1), Manyak (1), Oddiy fuqaro (4)
 * - Smaller rooms keep core roles first and fill remaining slots with Oddiy fuqaro.
 */
export function buildRolePool(playerCount: number): RoleId[] {
  if (playerCount < 6 || playerCount > 15) {
    throw new Error(`O'yinchilar soni 6 dan 15 gacha bo'lishi kerak (hozir: ${playerCount})`);
  }

  const mafiaCount = playerCount <= 7 ? 1 : playerCount <= 11 ? 2 : playerCount <= 14 ? 3 : 4;
  const roles: RoleId[] = ['don'];
  for (let i = 1; i < mafiaCount; i++) {
    roles.push('mafia');
  }

  roles.push('komissar', 'doktor');
  if (playerCount >= 8) roles.push('tansoqchi');
  if (playerCount >= 10) roles.push('jurnalist');
  if (playerCount >= 11) roles.push('mer');
  if (playerCount >= 12) roles.push('veteran');
  if (playerCount >= 7) roles.push('manyak');

  while (roles.length < playerCount) {
    roles.push('aholi');
  }

  return roles;
}

export function assignRoles(
  playerIds: string[],
  rng: () => number = Math.random
): Record<string, RoleId> {
  const pool = buildRolePool(playerIds.length);
  for (let i = pool.length - 1; i > 0; i--) {
    const j = Math.floor(rng() * (i + 1));
    [pool[i], pool[j]] = [pool[j], pool[i]];
  }
  const result: Record<string, RoleId> = {};
  playerIds.forEach((id, index) => {
    result[id] = pool[index];
  });
  return result;
}

function shuffleInPlace<T>(arr: T[], rng: () => number): T[] {
  for (let i = arr.length - 1; i > 0; i--) {
    const j = Math.floor(rng() * (i + 1));
    [arr[i], arr[j]] = [arr[j], arr[i]];
  }
  return arr;
}

/**
 * Assigns roles while prioritizing players who hold an active "Faol rol" item
 * for night-active roles (hasNightAction(r)). Exact role remains strictly random.
 * If more boosted players exist than available active roles, excess boosted players
 * receive passive roles and keep their item unconsumed.
 */
export function assignRolesWithActiveBoost(
  playerIds: string[],
  boostedUserIds: string[],
  rng: () => number = Math.random
): { roles: Record<string, RoleId>; consumedBoostUserIds: string[] } {
  const pool = buildRolePool(playerIds.length);
  const activeRoles = shuffleInPlace(
    pool.filter((r) => hasNightAction(r)),
    rng
  );
  const passiveRoles = shuffleInPlace(
    pool.filter((r) => !hasNightAction(r)),
    rng
  );

  const boostedSet = new Set(boostedUserIds);
  const boostedPlayers = shuffleInPlace(
    playerIds.filter((id) => boostedSet.has(id)),
    rng
  );
  const normalPlayers = shuffleInPlace(
    playerIds.filter((id) => !boostedSet.has(id)),
    rng
  );

  const roles: Record<string, RoleId> = {};
  const consumedBoostUserIds: string[] = [];

  for (const id of boostedPlayers) {
    const role = activeRoles.pop();
    if (role) {
      roles[id] = role;
      consumedBoostUserIds.push(id);
    } else {
      roles[id] = passiveRoles.pop() ?? 'aholi';
    }
  }

  const remainingRoles = shuffleInPlace([...activeRoles, ...passiveRoles], rng);
  for (const id of normalPlayers) {
    roles[id] = remainingRoles.pop() ?? 'aholi';
  }

  return { roles, consumedBoostUserIds };
}

export function validateNightAction(
  actor: EnginePlayer,
  targetId: string,
  players: EnginePlayer[],
  secondaryTargetId?: string | null
): { valid: boolean; reason?: string } {
  if (!actor.isAlive) {
    return { valid: false, reason: 'Halok bo‘lgan o‘yinchi harakat qila olmaydi.' };
  }
  if (!hasNightAction(actor.role)) {
    return { valid: false, reason: 'Bu rol tunda harakat qilmaydi.' };
  }
  if (targetId === 'none') {
    return { valid: true };
  }

  if (actor.role === 'veteran') {
    const alertsLeft = actor.veteranAlertsLeft ?? 3;
    if (targetId !== actor.userId && targetId !== 'alert') {
      return { valid: false, reason: 'Veteran faqat hushyor turishi (o‘zi) yoki o‘tkazib yuborishi mumkin.' };
    }
    if (alertsLeft <= 0) {
      return { valid: false, reason: 'Veteran hushyorlik imkoniyati tugagan.' };
    }
    return { valid: true };
  }

  const target = players.find((p) => p.userId === targetId);
  if (!target || !target.isAlive) {
    return { valid: false, reason: 'Tanlangan o‘yinchi tirik emas.' };
  }

  if (actor.role === 'jurnalist') {
    if (target.userId === actor.userId) {
      return { valid: false, reason: 'Jurnalist o‘zini solishtira olmaydi.' };
    }
    if (secondaryTargetId) {
      const targetB = players.find((p) => p.userId === secondaryTargetId);
      if (!targetB || !targetB.isAlive) {
        return { valid: false, reason: 'Ikkinchi tanlangan o‘yinchi tirik emas.' };
      }
      if (targetB.userId === actor.userId) {
        return { valid: false, reason: 'Jurnalist o‘zini solishtira olmaydi.' };
      }
      if (targetB.userId === target.userId) {
        return { valid: false, reason: 'Ikki xil o‘yinchini tanlang.' };
      }
    }
    return { valid: true };
  }

  if (actor.role === 'tansoqchi') {
    if (target.userId === actor.userId) {
      return { valid: false, reason: 'Tansoqchi o‘zini qo‘riqlay olmaydi.' };
    }
    if (actor.lastGuardTargetId && actor.lastGuardTargetId === target.userId) {
      return { valid: false, reason: 'Ketma-ket ikki tun bir xil odamni qo‘riqlab bo‘lmaydi.' };
    }
    return { valid: true };
  }

  if (actor.role === 'komissar' && target.userId === actor.userId) {
    return { valid: false, reason: 'Komissar o‘zini tekshira olmaydi.' };
  }
  if (actor.role === 'mashuqa') {
    if (target.userId === actor.userId) {
      return { valid: false, reason: 'Ma’shuqa o‘zini bloklay olmaydi.' };
    }
    if (actor.lastBlockTargetId && actor.lastBlockTargetId === target.userId) {
      return { valid: false, reason: 'Ketma-ket ikki tun bir xil odamni bloklab bo‘lmaydi.' };
    }
  }
  if (actor.role === 'doktor') {
    if (actor.lastHealTargetId && actor.lastHealTargetId === target.userId) {
      return { valid: false, reason: 'Doktor ketma-ket ikki tun bir xil odamni davolay olmaydi.' };
    }
  }
  if (isMafiaRole(actor.role) && isMafiaRole(target.role)) {
    return { valid: false, reason: 'Mafia o‘z sherigiga hujum qila olmaydi.' };
  }
  if (actor.role === 'manyak' && target.userId === actor.userId) {
    return { valid: false, reason: 'Manyak o‘ziga hujum qila olmaydi.' };
  }

  return { valid: true };
}

export interface NightResolution {
  blockedPlayerId: string | null;
  healedPlayerId: string | null;
  guardedPlayerId: string | null;
  bodyguardSaved: boolean;
  bodyguardSacrificedId: string | null;
  veteranAlertUserId: string | null;
  veteranKilledIds: string[];
  mafiaTargetId: string | null;
  manyakTargetId: string | null;
  deaths: Array<{ userId: string; username: string; role: RoleId }>;
  savedByDoctor: boolean;
  protectionSavedIds: string[];
  komissarCheck: {
    komissarId: string;
    targetId: string;
    targetUsername: string;
    isMafia: boolean;
  } | null;
  komissarBlockedByDocuments?: boolean;
  journalistCheck: {
    journalistId: string;
    targetAId: string;
    targetBId: string;
    targetAUsername: string;
    targetBUsername: string;
    sameTeam: boolean;
  } | null;
  nextLastHealTargetId: string | null;
  nextLastBlockTargetId: string | null;
  nextLastGuardTargetId: string | null;
}

export function areAllNightActionsCompleted(
  players: Array<{ userId: string; role: RoleId | null; isAlive: boolean; veteranAlertsLeft?: number }>,
  nightActions: Record<string, string | undefined>
): boolean {
  const requiredActors = players.filter((p) => {
    if (!p.isAlive || p.role === null || !hasNightAction(p.role)) return false;
    if (p.role === 'veteran' && (p.veteranAlertsLeft ?? 3) <= 0) return false;
    return true;
  });
  if (requiredActors.length === 0) return true;
  return requiredActors.every((p) => {
    const val = nightActions[p.userId];
    return typeof val === 'string' && val.length > 0;
  });
}

export function resolveNightPhase(
  players: EnginePlayer[],
  actions: Record<string, string>
): NightResolution {
  const alive = players.filter((p) => p.isAlive);
  const byId = new Map(players.map((p) => [p.userId, p]));

  const mashuqa = alive.find((p) => p.role === 'mashuqa');
  const mashuqaRaw = mashuqa ? actions[mashuqa.userId] : undefined;
  const blockedPlayerId =
    mashuqaRaw && mashuqaRaw !== 'none' && byId.get(mashuqaRaw)?.isAlive
      ? mashuqaRaw
      : null;

  const veteran = alive.find((p) => p.role === 'veteran');
  const veteranBlocked = veteran ? blockedPlayerId === veteran.userId : false;
  const veteranRaw = veteran && !veteranBlocked ? actions[veteran.userId] : undefined;
  const veteranOnAlert = Boolean(
    veteran &&
      (veteran.veteranAlertsLeft ?? 3) > 0 &&
      (veteranRaw === veteran.userId || veteranRaw === 'alert')
  );
  const veteranAlertUserId = veteranOnAlert && veteran ? veteran.userId : null;

  const doktor = alive.find((p) => p.role === 'doktor');
  const doktorBlocked = doktor ? blockedPlayerId === doktor.userId : false;
  const doktorRaw = doktor && !doktorBlocked ? actions[doktor.userId] : undefined;
  const healedPlayerId =
    doktorRaw && doktorRaw !== 'none' && byId.get(doktorRaw)?.isAlive
      ? doktorRaw
      : null;

  const tansoqchi = alive.find((p) => p.role === 'tansoqchi');
  const tansoqchiBlocked = tansoqchi ? blockedPlayerId === tansoqchi.userId : false;
  const tansoqchiRaw = tansoqchi && !tansoqchiBlocked ? actions[tansoqchi.userId] : undefined;
  const guardedPlayerId =
    tansoqchi &&
    tansoqchiRaw &&
    tansoqchiRaw !== 'none' &&
    tansoqchiRaw !== tansoqchi.userId &&
    byId.get(tansoqchiRaw)?.isAlive
      ? tansoqchiRaw
      : null;

  const komissar = alive.find((p) => p.role === 'komissar');
  const komissarBlocked = komissar ? blockedPlayerId === komissar.userId : false;
  const komissarRaw = komissar && !komissarBlocked ? actions[komissar.userId] : undefined;
  let komissarCheck: NightResolution['komissarCheck'] = null;
  let komissarBlockedByDocuments = false;
  if (komissar && komissarRaw && komissarRaw !== 'none') {
    const inspected = byId.get(komissarRaw);
    if (inspected && inspected.isAlive) {
      const rawIsMafia = isMafiaRole(inspected.role);
      const spoofed = Boolean(rawIsMafia && inspected.hasFalseDocuments);
      if (spoofed) {
        komissarBlockedByDocuments = true;
      }
      komissarCheck = {
        komissarId: komissar.userId,
        targetId: inspected.userId,
        targetUsername: inspected.username,
        isMafia: spoofed ? false : rawIsMafia,
      };
    }
  }

  const jurnalist = alive.find((p) => p.role === 'jurnalist');
  const jurnalistBlocked = jurnalist ? blockedPlayerId === jurnalist.userId : false;
  const jurnalistRaw = jurnalist && !jurnalistBlocked ? actions[jurnalist.userId] : undefined;
  let journalistCheck: NightResolution['journalistCheck'] = null;
  let jurnalistTargets: string[] = [];
  if (jurnalist && jurnalistRaw && jurnalistRaw !== 'none' && jurnalistRaw.includes('|')) {
    const [aId, bId] = jurnalistRaw.split('|');
    const a = byId.get(aId);
    const b = byId.get(bId);
    if (
      a &&
      b &&
      a.isAlive &&
      b.isAlive &&
      a.userId !== b.userId &&
      a.userId !== jurnalist.userId &&
      b.userId !== jurnalist.userId
    ) {
      jurnalistTargets = [a.userId, b.userId];
      const teamA = getRoleTeam(a.role);
      const teamB = getRoleTeam(b.role);
      journalistCheck = {
        journalistId: jurnalist.userId,
        targetAId: a.userId,
        targetBId: b.userId,
        targetAUsername: a.username,
        targetBUsername: b.username,
        sameTeam: teamA === teamB,
      };
    }
  }

  const aliveDon = alive.find((p) => p.role === 'don');
  const aliveMafias = alive.filter((p) => isMafiaRole(p.role));
  let mafiaTargetId: string | null = null;
  let mafiaActorId: string | null = null;

  if (aliveDon) {
    const donBlocked = blockedPlayerId === aliveDon.userId;
    if (!donBlocked) {
      const donChoice = actions[aliveDon.userId];
      if (donChoice && donChoice !== 'none' && byId.get(donChoice)?.isAlive) {
        mafiaTargetId = donChoice;
        mafiaActorId = aliveDon.userId;
      } else if (donChoice === undefined) {
        for (const m of aliveMafias) {
          const choice = actions[m.userId];
          if (choice && choice !== 'none' && byId.get(choice)?.isAlive) {
            mafiaTargetId = choice;
            mafiaActorId = m.userId;
            break;
          }
        }
      }
    }
  } else if (aliveMafias.length > 0) {
    const counts = new Map<string, number>();
    const lastVoterByTarget = new Map<string, string>();
    for (const m of aliveMafias) {
      if (blockedPlayerId === m.userId) continue;
      const choice = actions[m.userId];
      if (choice && choice !== 'none' && byId.get(choice)?.isAlive) {
        counts.set(choice, (counts.get(choice) ?? 0) + 1);
        lastVoterByTarget.set(choice, m.userId);
      }
    }
    let bestTarget: string | null = null;
    let bestVotes = 0;
    for (const [targetId, count] of counts.entries()) {
      if (count > bestVotes) {
        bestVotes = count;
        bestTarget = targetId;
      }
    }
    mafiaTargetId = bestTarget;
    if (bestTarget) {
      mafiaActorId = lastVoterByTarget.get(bestTarget) ?? aliveMafias[0].userId;
    }
  }

  const manyak = alive.find((p) => p.role === 'manyak');
  const manyakBlocked = manyak ? blockedPlayerId === manyak.userId : false;
  const manyakRaw = manyak && !manyakBlocked ? actions[manyak.userId] : undefined;
  const manyakTargetId =
    manyakRaw && manyakRaw !== 'none' && byId.get(manyakRaw)?.isAlive
      ? manyakRaw
      : null;

  const targetedIds = new Set<string>();
  if (mafiaTargetId) targetedIds.add(mafiaTargetId);
  if (manyakTargetId) targetedIds.add(manyakTargetId);

  // Veteran alert: survives any attack and eliminates every night visitor
  const veteranKilledIds: string[] = [];
  if (veteranAlertUserId) {
    targetedIds.delete(veteranAlertUserId);
    const visitors = new Set<string>();
    if (mashuqa && blockedPlayerId === veteranAlertUserId) visitors.add(mashuqa.userId);
    if (doktor && healedPlayerId === veteranAlertUserId) visitors.add(doktor.userId);
    if (tansoqchi && guardedPlayerId === veteranAlertUserId) visitors.add(tansoqchi.userId);
    if (komissar && komissarCheck?.targetId === veteranAlertUserId) visitors.add(komissar.userId);
    if (jurnalist && jurnalistTargets.includes(veteranAlertUserId)) visitors.add(jurnalist.userId);
    if (mafiaActorId && mafiaTargetId === veteranAlertUserId) visitors.add(mafiaActorId);
    if (manyak && manyakTargetId === veteranAlertUserId) visitors.add(manyak.userId);

    for (const vid of visitors) {
      if (vid !== veteranAlertUserId && byId.get(vid)?.isAlive) {
        targetedIds.add(vid);
        veteranKilledIds.push(vid);
      }
    }
  }

  // Bodyguard (Tansoqchi) intercepts attacks aimed at guarded player
  let bodyguardSaved = false;
  let bodyguardSacrificedId: string | null = null;
  if (tansoqchi && guardedPlayerId && targetedIds.has(guardedPlayerId)) {
    targetedIds.delete(guardedPlayerId);
    bodyguardSaved = true;
    targetedIds.add(tansoqchi.userId);
    bodyguardSacrificedId = tansoqchi.userId;
  }

  let savedByDoctor = false;
  if (healedPlayerId && targetedIds.has(healedPlayerId)) {
    targetedIds.delete(healedPlayerId);
    savedByDoctor = true;
  }

  // Protection shield is strictly separate from Doctor healing:
  // If Doctor already healed the player this night, Protection is preserved.
  // Otherwise, one active Protection absorbs ALL lethal night attacks on that player for this night.
  const protectionSavedIds: string[] = [];
  for (const id of Array.from(targetedIds)) {
    const targetPlayer = byId.get(id);
    if (targetPlayer?.hasProtectionActive) {
      targetedIds.delete(id);
      protectionSavedIds.push(id);
    }
  }

  const deaths: Array<{ userId: string; username: string; role: RoleId }> = [];
  for (const id of targetedIds) {
    const victim = byId.get(id);
    if (victim) {
      deaths.push({
        userId: victim.userId,
        username: victim.username,
        role: victim.role,
      });
    }
  }

  return {
    blockedPlayerId,
    healedPlayerId,
    guardedPlayerId,
    bodyguardSaved,
    bodyguardSacrificedId,
    veteranAlertUserId,
    veteranKilledIds,
    mafiaTargetId,
    manyakTargetId,
    deaths,
    savedByDoctor,
    protectionSavedIds,
    komissarCheck,
    komissarBlockedByDocuments,
    journalistCheck,
    nextLastHealTargetId: healedPlayerId,
    nextLastBlockTargetId: blockedPlayerId,
    nextLastGuardTargetId: guardedPlayerId,
  };
}

export interface DayVoteResolution {
  tallies: Record<string, number>;
  noneVotes: number;
  topCandidateId: string | null;
  isTie: boolean;
  tiedCandidateIds: string[];
}

export function resolveDayVoting(
  alivePlayerIds: string[],
  votes: Record<string, string>,
  options?: { voteWeights?: Record<string, number>; allowedCandidateIds?: string[] }
): DayVoteResolution {
  const aliveSet = new Set(alivePlayerIds);
  const allowedSet =
    options?.allowedCandidateIds && options.allowedCandidateIds.length > 0
      ? new Set(options.allowedCandidateIds)
      : null;
  const weights = options?.voteWeights;
  const tallies: Record<string, number> = {};
  let noneVotes = 0;

  for (const [voterId, targetId] of Object.entries(votes)) {
    if (!aliveSet.has(voterId)) continue;
    const weight = Math.max(1, Math.trunc(weights?.[voterId] ?? 1));
    if (targetId === 'none') {
      noneVotes += weight;
      continue;
    }
    if (!aliveSet.has(targetId)) continue;
    if (allowedSet && !allowedSet.has(targetId)) continue;
    tallies[targetId] = (tallies[targetId] ?? 0) + weight;
  }

  let maxVotes = 0;
  let leaders: string[] = [];
  for (const [candidateId, count] of Object.entries(tallies)) {
    if (count > maxVotes) {
      maxVotes = count;
      leaders = [candidateId];
    } else if (count === maxVotes) {
      leaders.push(candidateId);
    }
  }

  if (maxVotes === 0 || leaders.length !== 1 || noneVotes >= maxVotes) {
    const isTie = leaders.length > 1 && maxVotes > 0 && noneVotes < maxVotes;
    return {
      tallies,
      noneVotes,
      topCandidateId: null,
      isTie,
      tiedCandidateIds: isTie ? leaders : [],
    };
  }

  return {
    tallies,
    noneVotes,
    topCandidateId: leaders[0],
    isTie: false,
    tiedCandidateIds: [],
  };
}

export function resolveConfirmationVote(
  alivePlayerIds: string[],
  votes: Record<string, 'yes' | 'no'>
): { yesCount: number; noCount: number; eliminated: boolean } {
  const aliveSet = new Set(alivePlayerIds);
  let yesCount = 0;
  let noCount = 0;
  for (const [voterId, choice] of Object.entries(votes)) {
    if (!aliveSet.has(voterId)) continue;
    if (choice === 'yes') yesCount += 1;
    else if (choice === 'no') noCount += 1;
  }
  return {
    yesCount,
    noCount,
    eliminated: yesCount > noCount,
  };
}

export function checkWinCondition(
  players: Array<{ role: RoleId; isAlive: boolean }>
): { finished: boolean; winner: WinnerTeam | null } {
  const alive = players.filter((p) => p.isAlive);
  if (alive.length === 0) {
    return { finished: true, winner: 'draw' };
  }

  const aliveMafia = alive.filter((p) => isMafiaRole(p.role)).length;
  const aliveManyak = alive.filter((p) => p.role === 'manyak').length;
  const aliveTown = alive.length - aliveMafia - aliveManyak;

  if (aliveMafia === 0 && aliveManyak === 0) {
    return { finished: true, winner: 'town' };
  }

  if (alive.length === 2 && aliveManyak === 1 && aliveMafia === 1) {
    return { finished: true, winner: 'draw' };
  }

  if (alive.length <= 2 && aliveManyak === 1 && aliveMafia === 0) {
    return { finished: true, winner: 'manyak' };
  }

  if (aliveMafia >= aliveTown + aliveManyak) {
    return { finished: true, winner: 'mafia' };
  }

  return { finished: false, winner: null };
}

export interface RewardOutcome {
  userId: string;
  isWinner: boolean;
  survived: boolean;
  forfeited: boolean;
  heartsDelta: number;
  ratingDelta: number;
  expDelta: number;
}

export interface MatchEconomyOptions {
  winnerTotalPayoutHearts: number;
  loserPayoutHearts: number;
  winExpReward: number;
  drawRule: 'full_refund' | 'no_refund' | 'custom_amount';
  drawCustomHearts: number;
  configuredEntryFeeHearts: number;
}

export function calculateMatchRewards(
  players: EnginePlayer[],
  winner: WinnerTeam,
  economy?: MatchEconomyOptions
): RewardOutcome[] {
  return players.map((p) => {
    if (p.forfeited) {
      return {
        userId: p.userId,
        isWinner: false,
        survived: false,
        forfeited: true,
        heartsDelta: 0,
        ratingDelta: -15,
        expDelta: 0,
      };
    }

    let isWinner = false;
    if (winner === 'town') {
      isWinner = !isMafiaRole(p.role) && p.role !== 'manyak';
    } else if (winner === 'mafia') {
      isWinner = isMafiaRole(p.role);
    } else if (winner === 'manyak') {
      isWinner = p.role === 'manyak';
    }

    let heartsDelta = 0;
    let expDelta = 0;
    if (economy) {
      if (winner === 'draw') {
        if (economy.drawRule === 'full_refund') {
          heartsDelta = Math.max(0, Math.trunc(p.entryFeePaid));
        } else if (economy.drawRule === 'custom_amount') {
          heartsDelta = p.entryFeePaid > 0 ? Math.max(0, Math.trunc(economy.drawCustomHearts)) : 0;
        } else {
          heartsDelta = 0;
        }
      } else if (isWinner) {
        const netProfit = Math.max(
          0,
          Math.trunc(economy.winnerTotalPayoutHearts) - Math.max(0, Math.trunc(economy.configuredEntryFeeHearts))
        );
        heartsDelta =
          p.entryFeePaid > 0 ? Math.max(0, Math.trunc(economy.winnerTotalPayoutHearts)) : netProfit;
        expDelta = Math.max(0, Math.trunc(economy.winExpReward));
      } else {
        heartsDelta = p.entryFeePaid > 0 ? Math.max(0, Math.trunc(economy.loserPayoutHearts)) : 0;
      }
    } else {
      if (winner === 'draw') {
        heartsDelta += p.entryFeePaid;
        if (p.isAlive) heartsDelta += 10;
      } else if (isWinner) {
        heartsDelta += p.entryFeePaid + 20;
        if (p.isAlive) heartsDelta += 10;
      } else {
        heartsDelta = 0;
      }
    }

    const ratingDelta =
      winner === 'draw' ? 5 : isWinner ? (p.isAlive ? 30 : 20) : -10;

    return {
      userId: p.userId,
      isWinner,
      survived: p.isAlive,
      forfeited: false,
      heartsDelta,
      ratingDelta,
      expDelta,
    };
  });
}
