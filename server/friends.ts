import crypto from 'node:crypto';
import type {
  AvatarId,
  FriendListItem,
  FriendRequestItem,
  FriendshipStatus,
} from '../src/game/types';
import { sanitizeAvatarId } from './auth';
import { createNotification, db, getUserById } from './db';

function canonicalPair(a: string, b: string): [string, string] {
  return a < b ? [a, b] : [b, a];
}

export function getFriendshipStatus(
  viewerId: string,
  targetId: string
): { status: FriendshipStatus; requestId: string | null } {
  if (!viewerId || !targetId) return { status: 'none', requestId: null };
  if (viewerId === targetId) return { status: 'self', requestId: null };
  if (targetId.startsWith('bot-')) return { status: 'none', requestId: null };

  const [low, high] = canonicalPair(viewerId, targetId);
  const friendRow = db
    .prepare('SELECT id FROM friendships WHERE user_a = ? AND user_b = ?')
    .get(low, high) as { id: string } | undefined;
  if (friendRow) {
    return { status: 'friends', requestId: null };
  }

  const pending = db
    .prepare(
      `SELECT id, sender_id, recipient_id
       FROM friend_requests
       WHERE pair_low = ? AND pair_high = ? AND status = 'pending'
       LIMIT 1`
    )
    .get(low, high) as
    | { id: string; sender_id: string; recipient_id: string }
    | undefined;

  if (pending) {
    return {
      status: pending.sender_id === viewerId ? 'pending_outgoing' : 'pending_incoming',
      requestId: pending.id,
    };
  }

  return { status: 'none', requestId: null };
}

export interface FriendRequestDispatchPayload {
  requestId: string;
  senderId: string;
  senderDisplayName: string;
  senderUsername: string;
  recipientId: string;
  recipientDisplayName: string;
  recipientUsername: string;
  recipientTelegramId: string | null;
}

export function sendFriendRequest(
  senderId: string,
  recipientId: string
):
  | { ok: true; payload: FriendRequestDispatchPayload }
  | { ok: false; code: 'SELF' | 'NOT_FOUND' | 'ALREADY_FRIENDS' | 'ALREADY_PENDING' | 'INCOMING_PENDING'; error: string } {
  const cleanSender = senderId.trim();
  const cleanRecipient = recipientId.trim();

  if (!cleanSender || !cleanRecipient || cleanSender === cleanRecipient) {
    return {
      ok: false,
      code: 'SELF',
      error: 'O‘zingizga do‘stlik taklifi yubora olmaysiz.',
    };
  }

  if (cleanRecipient.startsWith('bot-')) {
    return {
      ok: false,
      code: 'NOT_FOUND',
      error: 'Bot o‘yinchilariga do‘stlik taklifi yuborilmaydi.',
    };
  }

  const tx = db.transaction(() => {
    const sender = getUserById(cleanSender);
    const recipient = getUserById(cleanRecipient);
    if (!sender || !recipient || recipient.is_banned) {
      return {
        ok: false as const,
        code: 'NOT_FOUND' as const,
        error: 'O‘yinchi topilmadi.',
      };
    }

    const [low, high] = canonicalPair(cleanSender, cleanRecipient);

    const existingFriend = db
      .prepare('SELECT id FROM friendships WHERE user_a = ? AND user_b = ?')
      .get(low, high) as { id: string } | undefined;
    if (existingFriend) {
      return {
        ok: false as const,
        code: 'ALREADY_FRIENDS' as const,
        error: 'Siz allaqachon do‘stsiz.',
      };
    }

    const pending = db
      .prepare(
        `SELECT id, sender_id FROM friend_requests
         WHERE pair_low = ? AND pair_high = ? AND status = 'pending'
         LIMIT 1`
      )
      .get(low, high) as { id: string; sender_id: string } | undefined;

    if (pending) {
      if (pending.sender_id === cleanSender) {
        return {
          ok: false as const,
          code: 'ALREADY_PENDING' as const,
          error: 'Taklif allaqachon yuborilgan, javob kutilmoqda.',
        };
      }
      return {
        ok: false as const,
        code: 'INCOMING_PENDING' as const,
        error: 'Bu o‘yinchidan sizga do‘stlik taklifi kelgan — uni qabul qilishingiz mumkin.',
      };
    }

    const requestId = `fr_${crypto.randomUUID()}`;
    const now = new Date().toISOString();
    db.prepare(
      `INSERT INTO friend_requests (id, sender_id, recipient_id, pair_low, pair_high, status, created_at)
       VALUES (?, ?, ?, ?, ?, 'pending', ?)`
    ).run(requestId, cleanSender, cleanRecipient, low, high, now);

    const senderDisplay = sender.display_name || sender.username;
    const recipientDisplay = recipient.display_name || recipient.username;

    createNotification(
      cleanRecipient,
      'info',
      '🤝 Yangi do‘stlik taklifi',
      `${senderDisplay} (@${sender.username}) sizga do‘stlik taklifini yubordi.`
    );

    return {
      ok: true as const,
      payload: {
        requestId,
        senderId: sender.id,
        senderDisplayName: senderDisplay,
        senderUsername: sender.username,
        recipientId: recipient.id,
        recipientDisplayName: recipientDisplay,
        recipientUsername: recipient.username,
        recipientTelegramId: recipient.telegram_id ?? null,
      },
    };
  });

  try {
    return tx.immediate();
  } catch (err) {
    const msg = err instanceof Error ? err.message : '';
    if (/UNIQUE constraint/i.test(msg)) {
      return {
        ok: false,
        code: 'ALREADY_PENDING',
        error: 'Taklif allaqachon yuborilgan, javob kutilmoqda.',
      };
    }
    throw err;
  }
}

export interface FriendResponseDispatchPayload {
  requestId: string;
  action: 'accept' | 'reject';
  senderId: string;
  senderDisplayName: string;
  senderUsername: string;
  senderTelegramId: string | null;
  recipientId: string;
  recipientDisplayName: string;
  recipientUsername: string;
  recipientTelegramId: string | null;
}

export function respondToFriendRequest(
  requestId: string,
  actingUserId: string,
  action: 'accept' | 'reject'
):
  | { ok: true; payload: FriendResponseDispatchPayload }
  | { ok: false; code: 'NOT_FOUND' | 'FORBIDDEN' | 'ALREADY_HANDLED'; error: string } {
  const cleanReqId = requestId.trim();
  const cleanActor = actingUserId.trim();

  const tx = db.transaction(() => {
    const req = db
      .prepare('SELECT * FROM friend_requests WHERE id = ?')
      .get(cleanReqId) as
      | {
          id: string;
          sender_id: string;
          recipient_id: string;
          pair_low: string;
          pair_high: string;
          status: 'pending' | 'accepted' | 'rejected' | 'cancelled';
        }
      | undefined;

    if (!req) {
      return {
        ok: false as const,
        code: 'NOT_FOUND' as const,
        error: 'Do‘stlik taklifi topilmadi.',
      };
    }

    if (req.recipient_id !== cleanActor) {
      return {
        ok: false as const,
        code: 'FORBIDDEN' as const,
        error: 'Bu taklifga faqat qabul qiluvchi javob bera oladi.',
      };
    }

    if (req.status !== 'pending') {
      return {
        ok: false as const,
        code: 'ALREADY_HANDLED' as const,
        error:
          req.status === 'accepted'
            ? 'Bu do‘stlik taklifi allaqachon qabul qilingan.'
            : 'Bu do‘stlik taklifi allaqachon yopilgan.',
      };
    }

    const now = new Date().toISOString();
    const nextStatus = action === 'accept' ? 'accepted' : 'rejected';

    const upd = db
      .prepare("UPDATE friend_requests SET status = ?, responded_at = ? WHERE id = ? AND status = 'pending'")
      .run(nextStatus, now, req.id);

    if (upd.changes === 0) {
      return {
        ok: false as const,
        code: 'ALREADY_HANDLED' as const,
        error: 'Bu taklif allaqachon ko‘rib chiqilgan.',
      };
    }

    const sender = getUserById(req.sender_id);
    const recipient = getUserById(req.recipient_id);

    if (action === 'accept') {
      const [low, high] = canonicalPair(req.sender_id, req.recipient_id);
      db.prepare(
        `INSERT OR IGNORE INTO friendships (id, user_a, user_b, created_at)
         VALUES (?, ?, ?, ?)`
      ).run(`frsh_${crypto.randomUUID()}`, low, high, now);

      if (sender && recipient) {
        const senderName = sender.display_name || sender.username;
        const recipientName = recipient.display_name || recipient.username;
        createNotification(
          sender.id,
          'info',
          '🤝 Do‘stlik qabul qilindi',
          `${recipientName} (@${recipient.username}) sizning do‘stlik taklifingizni qabul qildi.`
        );
        createNotification(
          recipient.id,
          'info',
          '🤝 Yangi do‘st',
          `Siz ${senderName} (@${sender.username}) bilan do‘st bo‘ldingiz.`
        );
      }
    }

    return {
      ok: true as const,
      payload: {
        requestId: req.id,
        action,
        senderId: req.sender_id,
        senderDisplayName: sender ? sender.display_name || sender.username : 'O‘yinchi',
        senderUsername: sender?.username || 'player',
        senderTelegramId: sender?.telegram_id ?? null,
        recipientId: req.recipient_id,
        recipientDisplayName: recipient ? recipient.display_name || recipient.username : 'O‘yinchi',
        recipientUsername: recipient?.username || 'player',
        recipientTelegramId: recipient?.telegram_id ?? null,
      },
    };
  });

  return tx.immediate();
}

export function listUserFriends(userId: string): {
  friends: FriendListItem[];
  incomingRequests: FriendRequestItem[];
  outgoingRequests: FriendRequestItem[];
} {
  const friendRows = db
    .prepare(
      `SELECT
         u.id, u.display_name, u.username, u.avatar_id, u.avatar_url, u.rating, u.vip_expires_at,
         f.created_at as friends_since
       FROM friendships f
       JOIN users u ON u.id = CASE WHEN f.user_a = ? THEN f.user_b ELSE f.user_a END
       WHERE (f.user_a = ? OR f.user_b = ?) AND u.is_banned = 0
       ORDER BY u.rating DESC, u.display_name ASC`
    )
    .all(userId, userId, userId) as Array<{
    id: string;
    display_name: string;
    username: string;
    avatar_id: string;
    avatar_url: string | null;
    rating: number;
    vip_expires_at: string | null;
    friends_since: string;
  }>;

  const incomingRows = db
    .prepare(
      `SELECT
         fr.id as request_id, fr.created_at,
         u.id, u.display_name, u.username, u.avatar_id, u.avatar_url, u.rating, u.vip_expires_at
       FROM friend_requests fr
       JOIN users u ON u.id = fr.sender_id
       WHERE fr.recipient_id = ? AND fr.status = 'pending' AND u.is_banned = 0
       ORDER BY fr.created_at DESC`
    )
    .all(userId) as Array<{
    request_id: string;
    created_at: string;
    id: string;
    display_name: string;
    username: string;
    avatar_id: string;
    avatar_url: string | null;
    rating: number;
    vip_expires_at: string | null;
  }>;

  const outgoingRows = db
    .prepare(
      `SELECT
         fr.id as request_id, fr.created_at,
         u.id, u.display_name, u.username, u.avatar_id, u.avatar_url, u.rating, u.vip_expires_at
       FROM friend_requests fr
       JOIN users u ON u.id = fr.recipient_id
       WHERE fr.sender_id = ? AND fr.status = 'pending' AND u.is_banned = 0
       ORDER BY fr.created_at DESC`
    )
    .all(userId) as Array<{
    request_id: string;
    created_at: string;
    id: string;
    display_name: string;
    username: string;
    avatar_id: string;
    avatar_url: string | null;
    rating: number;
    vip_expires_at: string | null;
  }>;

  const nowMs = Date.now();
  const isVipActive = (expiresAt: string | null): boolean =>
    Boolean(expiresAt && Date.parse(expiresAt) > nowMs);

  return {
    friends: friendRows.map((r) => ({
      userId: r.id,
      displayName: r.display_name || r.username,
      username: r.username,
      avatarId: sanitizeAvatarId(r.avatar_id) as AvatarId,
      avatarUrl: r.avatar_url ?? null,
      rating: r.rating,
      isVip: isVipActive(r.vip_expires_at),
      friendsSince: r.friends_since,
    })),
    incomingRequests: incomingRows.map((r) => ({
      requestId: r.request_id,
      userId: r.id,
      displayName: r.display_name || r.username,
      username: r.username,
      avatarId: sanitizeAvatarId(r.avatar_id) as AvatarId,
      avatarUrl: r.avatar_url ?? null,
      rating: r.rating,
      isVip: isVipActive(r.vip_expires_at),
      createdAt: r.created_at,
    })),
    outgoingRequests: outgoingRows.map((r) => ({
      requestId: r.request_id,
      userId: r.id,
      displayName: r.display_name || r.username,
      username: r.username,
      avatarId: sanitizeAvatarId(r.avatar_id) as AvatarId,
      avatarUrl: r.avatar_url ?? null,
      rating: r.rating,
      isVip: isVipActive(r.vip_expires_at),
      createdAt: r.created_at,
    })),
  };
}

export interface BattleFriendRecipient {
  recipientUserId: string;
  recipientTelegramId: string;
  friendFighterSlot: 1 | 2;
}

export function listFriendsForBattleNotification(
  fighter1Id: string,
  fighter2Id: string
): BattleFriendRecipient[] {
  const byRecipient = new Map<string, BattleFriendRecipient>();

  const loadForFighter = (fighterId: string, slot: 1 | 2) => {
    const rows = db
      .prepare(
        `SELECT u.id, u.telegram_id
         FROM friendships f
         JOIN users u ON u.id = CASE WHEN f.user_a = ? THEN f.user_b ELSE f.user_a END
         WHERE (f.user_a = ? OR f.user_b = ?)
           AND u.is_banned = 0
           AND u.telegram_id IS NOT NULL
           AND u.telegram_id != ''`
      )
      .all(fighterId, fighterId, fighterId) as Array<{ id: string; telegram_id: string }>;

    for (const r of rows) {
      if (r.id === fighter1Id || r.id === fighter2Id) continue;
      if (!/^\d+$/.test(r.telegram_id)) continue;
      if (!byRecipient.has(r.id)) {
        byRecipient.set(r.id, {
          recipientUserId: r.id,
          recipientTelegramId: r.telegram_id,
          friendFighterSlot: slot,
        });
      }
    }
  };

  loadForFighter(fighter1Id, 1);
  loadForFighter(fighter2Id, 2);

  return [...byRecipient.values()];
}
