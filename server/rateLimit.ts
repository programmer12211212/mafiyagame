import type { NextFunction, Request, Response } from 'express';

interface WindowBucket {
  timestamps: number[];
}

interface LockoutEntry {
  failures: number;
  firstFailureAt: number;
  lockedUntil: number;
}

export class RateLimiter {
  private buckets = new Map<string, WindowBucket>();
  private lockouts = new Map<string, LockoutEntry>();

  constructor(private readonly maxEntries = 5000) {}

  consume(key: string, limit: number, windowMs: number, now = Date.now()): {
    allowed: boolean;
    remaining: number;
    retryAfterSec: number;
  } {
    if (this.buckets.size > this.maxEntries) {
      this.prune(now, windowMs);
    }

    const bucket = this.buckets.get(key) ?? { timestamps: [] };
    const cutoff = now - windowMs;
    bucket.timestamps = bucket.timestamps.filter((ts) => ts > cutoff);

    if (bucket.timestamps.length >= limit) {
      const oldest = bucket.timestamps[0] ?? now;
      const retryAfterSec = Math.max(1, Math.ceil((oldest + windowMs - now) / 1000));
      this.buckets.set(key, bucket);
      return { allowed: false, remaining: 0, retryAfterSec };
    }

    bucket.timestamps.push(now);
    this.buckets.set(key, bucket);
    return {
      allowed: true,
      remaining: Math.max(0, limit - bucket.timestamps.length),
      retryAfterSec: 0,
    };
  }

  checkLoginLockout(accountKey: string, now = Date.now()): {
    locked: boolean;
    retryAfterSec: number;
  } {
    const entry = this.lockouts.get(accountKey.toLowerCase());
    if (!entry) return { locked: false, retryAfterSec: 0 };
    if (entry.lockedUntil > now) {
      return {
        locked: true,
        retryAfterSec: Math.max(1, Math.ceil((entry.lockedUntil - now) / 1000)),
      };
    }
    if (now - entry.firstFailureAt > 15 * 60_000) {
      this.lockouts.delete(accountKey.toLowerCase());
    }
    return { locked: false, retryAfterSec: 0 };
  }

  recordLoginFailure(
    accountKey: string,
    maxFailures = 5,
    lockoutMs = 10 * 60_000,
    now = Date.now()
  ): { locked: boolean; retryAfterSec: number; attemptsLeft: number } {
    const normalized = accountKey.toLowerCase();
    const existing = this.lockouts.get(normalized);
    if (!existing || now - existing.firstFailureAt > 15 * 60_000) {
      this.lockouts.set(normalized, {
        failures: 1,
        firstFailureAt: now,
        lockedUntil: 0,
      });
      return { locked: false, retryAfterSec: 0, attemptsLeft: maxFailures - 1 };
    }

    existing.failures += 1;
    if (existing.failures >= maxFailures) {
      existing.lockedUntil = now + lockoutMs;
      this.lockouts.set(normalized, existing);
      return {
        locked: true,
        retryAfterSec: Math.ceil(lockoutMs / 1000),
        attemptsLeft: 0,
      };
    }

    this.lockouts.set(normalized, existing);
    return {
      locked: false,
      retryAfterSec: 0,
      attemptsLeft: Math.max(0, maxFailures - existing.failures),
    };
  }

  clearLoginFailures(accountKey: string): void {
    this.lockouts.delete(accountKey.toLowerCase());
  }

  private prune(now: number, maxWindowMs: number): void {
    const cutoff = now - Math.max(maxWindowMs, 60 * 60_000);
    for (const [key, bucket] of this.buckets.entries()) {
      const recent = bucket.timestamps.filter((t) => t > cutoff);
      if (recent.length === 0) {
        this.buckets.delete(key);
      } else {
        bucket.timestamps = recent;
      }
    }
  }
}

export const sharedRateLimiter = new RateLimiter();

export function getClientIp(req: Request): string {
  return req.ip || req.socket.remoteAddress || 'unknown';
}

export function createRateLimitMiddleware(options: {
  bucket: string;
  limit: number;
  windowMs: number;
  keyFn?: (req: Request) => string;
  message?: string;
}) {
  return (req: Request, res: Response, next: NextFunction): void => {
    const keyPart = options.keyFn ? options.keyFn(req) : getClientIp(req);
    const result = sharedRateLimiter.consume(
      `${options.bucket}:${keyPart}`,
      options.limit,
      options.windowMs
    );
    if (!result.allowed) {
      res.setHeader('Retry-After', String(result.retryAfterSec));
      res.status(429).json({
        error:
          options.message ||
          `Juda ko‘p so‘rov yuborildi. ${result.retryAfterSec} soniyadan keyin urinib ko‘ring.`,
      });
      return;
    }
    next();
  };
}
