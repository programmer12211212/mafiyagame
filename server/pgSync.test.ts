import assert from 'node:assert/strict';
import fs from 'node:fs';
import os from 'node:os';
import path from 'node:path';
import test from 'node:test';
import Database from 'better-sqlite3';
import {
  buildPostgresSslConfig,
  checkPostgresHealth,
  hydrateUserByIdFromPg,
  hydrateUserByTelegramIdFromPg,
  initPostgresSync,
  isPostgresRequiredInRuntime,
  flushPgChangesNow,
  resolvePostgresConnectionString,
  sanitizePostgresTargetForLog,
  stopAndFlushPostgresSync,
  type PgClientLike,
  type PgPoolLike,
  type PgQueryResult,
} from './pgSync';

/**
 * Isolated relational PostgreSQL test harness backed by an independent in-memory SQLite DB.
 * Executes real DDL, information_schema metadata queries, parameterized INSERT/ON CONFLICT/UPDATE/DELETE,
 * and transactions (BEGIN/COMMIT/ROLLBACK) without ever sharing state with production data.
 */
function createInMemoryPostgresHarness(): { pool: PgPoolLike; closeBackingDb: () => void } {
  const remoteDb = new Database(':memory:');
  remoteDb.exec('PRAGMA foreign_keys = OFF');

  const execSql = <T = Record<string, unknown>>(
    rawSql: string,
    values: unknown[] = []
  ): PgQueryResult<T> => {
    const trimmed = rawSql.trim();
    const upper = trimmed.toUpperCase();

    if (upper === 'BEGIN' || upper === 'COMMIT' || upper === 'ROLLBACK') {
      remoteDb.exec(upper);
      return { rows: [], rowCount: 0 };
    }

    // Handle live health check queries
    if (upper.startsWith('SELECT 1::INT AS ALIVE, CURRENT_DATABASE()')) {
      return {
        rows: [{ alive: 1, db_name: 'postgres' }] as unknown as T[],
        rowCount: 1,
      };
    }
    if (upper.startsWith('SELECT TABLE_NAME FROM INFORMATION_SCHEMA.TABLES')) {
      const rows = remoteDb
        .prepare(`SELECT name AS table_name FROM sqlite_master WHERE type='table' AND name NOT LIKE 'sqlite_%'`)
        .all() as unknown as T[];
      return { rows, rowCount: rows.length };
    }

    // Handle information_schema.columns lookup emitted by ensurePostgresSchema
    if (upper.startsWith('SELECT COLUMN_NAME FROM INFORMATION_SCHEMA.COLUMNS')) {
      const tbl = String(values[0] || '');
      const cols = remoteDb.prepare(`PRAGMA table_info("${tbl}")`).all() as Array<{ name: string }>;
      return {
        rows: cols.map((c) => ({ column_name: c.name })) as unknown as T[],
        rowCount: cols.length,
      };
    }

    // Handle ALTER TABLE ... ADD COLUMN IF NOT EXISTS
    const alterMatch = /^ALTER TABLE\s+"([^"]+)"\s+ADD COLUMN IF NOT EXISTS\s+"([^"]+)"\s+(.+)$/i.exec(trimmed);
    if (alterMatch) {
      const [, tbl, col, typeDef] = alterMatch;
      const cols = remoteDb.prepare(`PRAGMA table_info("${tbl}")`).all() as Array<{ name: string }>;
      if (!cols.some((c) => c.name === col)) {
        remoteDb.exec(`ALTER TABLE "${tbl}" ADD COLUMN "${col}" ${typeDef}`);
      }
      return { rows: [], rowCount: 0 };
    }

    // Translate PostgreSQL dialect pieces used by pgSync to SQLite SQL
    let sql = trimmed
      .replace(/::int\b/gi, '')
      .replace(/\bBIGINT\b/g, 'INTEGER')
      .replace(/\bDOUBLE PRECISION\b/g, 'REAL')
      .replace(/\bBYTEA\b/g, 'BLOB')
      .replace(/\bEXCLUDED\."([^"]+)"/g, 'excluded."$1"')
      .replace(/\$(\d+)/g, '?');

    if (upper.startsWith('CREATE TABLE')) {
      remoteDb.exec(sql);
      return { rows: [], rowCount: 0 };
    }

    if (upper.startsWith('SELECT ')) {
      const rows = remoteDb.prepare(sql).all(...values) as T[];
      return { rows, rowCount: rows.length };
    }

    const info = remoteDb.prepare(sql).run(...values);
    return { rows: [], rowCount: info.changes };
  };

  const client: PgClientLike = {
    async query<T = Record<string, unknown>>(text: string, values?: unknown[]) {
      return execSql<T>(text, values);
    },
    release() {},
  };

  return {
    pool: {
      async query<T = Record<string, unknown>>(text: string, values?: unknown[]) {
        return execSql<T>(text, values);
      },
      async connect() {
        return client;
      },
      async end() {
        // Simulated external Neon DB stays alive when app container disconnects
      },
    } as PgPoolLike,
    closeBackingDb() {
      if (remoteDb.open) remoteDb.close();
    },
  };
}

function createMinimalAppSchema(db: Database.Database): void {
  db.exec(`
    PRAGMA foreign_keys = ON;
    CREATE TABLE IF NOT EXISTS users (
      id TEXT PRIMARY KEY,
      display_name TEXT NOT NULL DEFAULT '',
      username TEXT UNIQUE NOT NULL COLLATE NOCASE,
      telegram_id TEXT UNIQUE,
      hearts INTEGER NOT NULL DEFAULT 50,
      exp INTEGER NOT NULL DEFAULT 0,
      level INTEGER NOT NULL DEFAULT 1,
      vip_tier TEXT,
      created_at TEXT NOT NULL
    );
    CREATE TABLE IF NOT EXISTS heart_transactions (
      id TEXT PRIMARY KEY,
      user_id TEXT NOT NULL REFERENCES users(id) ON DELETE CASCADE,
      match_id TEXT,
      amount INTEGER NOT NULL,
      reason TEXT NOT NULL,
      created_at TEXT NOT NULL
    );
    CREATE TABLE IF NOT EXISTS app_config (
      key TEXT PRIMARY KEY,
      value TEXT NOT NULL
    );
    CREATE TABLE IF NOT EXISTS stored_assets (
      asset_key TEXT PRIMARY KEY,
      mime_type TEXT NOT NULL,
      data_base64 TEXT NOT NULL,
      updated_at TEXT NOT NULL
    );
  `);
}

test('connection helpers sanitize secrets, detect Prisma Postgres aliases, SSL, and production requirement cleanly', () => {
  assert.equal(resolvePostgresConnectionString({}), null);
  assert.equal(
    resolvePostgresConnectionString({
      DATABASE_URL: '  ',
      POSTGRES_PRISMA_URL: 'postgres://usr:sk_secret@pooled.db.prisma.io:5432/postgres?sslmode=require',
    }),
    'postgres://usr:sk_secret@pooled.db.prisma.io:5432/postgres?sslmode=require'
  );
  assert.equal(
    resolvePostgresConnectionString({
      DATABASE_URL: '  ',
      NEON_DATABASE_URL: 'postgresql://owner:secret_pw@ep-wild-pine.us-east-2.aws.neon.tech/neondb?sslmode=require',
    }),
    'postgresql://owner:secret_pw@ep-wild-pine.us-east-2.aws.neon.tech/neondb?sslmode=require'
  );

  const sanitizedPrisma = sanitizePostgresTargetForLog(
    'postgres://fd80a7:sk_SuperSecretKey@pooled.db.prisma.io:5432/postgres?sslmode=require'
  );
  assert.equal(sanitizedPrisma, 'postgres://***@pooled.db.prisma.io:5432/postgres');
  assert.equal(sanitizedPrisma.includes('sk_SuperSecretKey'), false);
  assert.equal(sanitizedPrisma.includes('fd80a7'), false);

  assert.equal(buildPostgresSslConfig('postgresql://user:pw@localhost:5432/db'), false);
  assert.equal(buildPostgresSslConfig('postgresql://user:pw@127.0.0.1:5432/db'), false);
  assert.deepEqual(
    buildPostgresSslConfig('postgres://user:pw@pooled.db.prisma.io:5432/postgres?sslmode=require'),
    { rejectUnauthorized: false }
  );

  assert.equal(isPostgresRequiredInRuntime({ NODE_ENV: 'production' }), true);
  assert.equal(isPostgresRequiredInRuntime({ NODE_ENV: 'production', MAFIA_DB_PATH: '/tmp/test.db' }), false);
  assert.equal(isPostgresRequiredInRuntime({ NODE_ENV: 'development' }), false);
  assert.equal(
    isPostgresRequiredInRuntime({
      NODE_ENV: 'development',
      DATABASE_URL: 'postgres://user:pw@pooled.db.prisma.io:5432/postgres?sslmode=require',
    }),
    true
  );
});

test('first-time migration creates verified backup, syncs updates, and survives simulated container wipe/Publish', async () => {
  const tmpDir = fs.mkdtempSync(path.join(os.tmpdir(), 'qs-pgsync-'));
  const dbPath1 = path.join(tmpDir, 'mafia1.db');
  const dbPath2 = path.join(tmpDir, 'mafia2.db');
  const pgHarness = createInMemoryPostgresHarness();
  const pgPool = pgHarness.pool;

  try {
    // 1. Seed existing local SQLite with an active player (500 🚬, 250 EXP, Level 6, Gold VIP, asset)
    const db1 = new Database(dbPath1);
    createMinimalAppSchema(db1);
    const now = new Date().toISOString();
    db1.prepare(
      `INSERT INTO users (id, display_name, username, telegram_id, hearts, exp, level, vip_tier, created_at)
       VALUES (?, ?, ?, ?, ?, ?, ?, ?, ?)`
    ).run('qa-user-500', 'user_774411', 'user_774411', '900123456', 500, 250, 6, 'gold', now);

    db1.prepare(
      `INSERT INTO heart_transactions (id, user_id, match_id, amount, reason, created_at)
       VALUES (?, ?, NULL, ?, ?, ?)`
    ).run('tx-initial-500', 'qa-user-500', 500, 'Turnir mukofoti', now);

    db1.prepare(
      `INSERT INTO app_config (key, value) VALUES (?, ?)`
    ).run('referral_reward_hearts', '20');

    db1.prepare(
      `INSERT INTO stored_assets (asset_key, mime_type, data_base64, updated_at)
       VALUES (?, ?, ?, ?)`
    ).run('avatars/test.png', 'image/png', Buffer.from('fake-png-bytes').toString('base64'), now);

    const migRes = await initPostgresSync(db1, dbPath1, {
      pgPoolOverride: pgPool,
      connectionStringOverride: 'postgresql://user:pw@ep-test.neon.tech/neondb?sslmode=require',
      pollIntervalMs: 60_000,
    });

    assert.equal(migRes.enabled, true);
    assert.equal(migRes.migratedFromLocal, true);
    assert.equal(migRes.pgUserCount, 1);
    assert.ok(migRes.backupPath && fs.existsSync(migRes.backupPath), 'Backup DB file must be created before migration');

    // Verify original SQLite DB data wasn't wiped
    const uAfterMig = db1.prepare('SELECT hearts, exp FROM users WHERE id = ?').get('qa-user-500') as {
      hearts: number;
      exp: number;
    };
    assert.equal(uAfterMig.hearts, 500);
    assert.equal(uAfterMig.exp, 250);

    // 2. Live writes via Web App / Bot triggers -> flush to PostgreSQL
    db1.prepare('UPDATE users SET hearts = hearts + 120, exp = exp + 35 WHERE id = ?').run('qa-user-500');
    db1.prepare(
      `INSERT INTO heart_transactions (id, user_id, match_id, amount, reason, created_at)
       VALUES (?, ?, NULL, ?, ?, ?)`
    ).run('tx-bonus-120', 'qa-user-500', 120, 'G‘alaba mukofoti', now);

    // Verify rolled-back SQLite transaction is NOT synced to PostgreSQL
    assert.throws(() => {
      db1.transaction(() => {
        db1.prepare('UPDATE users SET hearts = 999999 WHERE id = ?').run('qa-user-500');
        throw new Error('Abort tx');
      })();
    });

    await flushPgChangesNow();
    await stopAndFlushPostgresSync();
    db1.close();

    // 3. Simulate Cloud Run Publish: destroy dbPath1 completely and start fresh container with dbPath2
    fs.rmSync(dbPath1, { force: true });

    const db2 = new Database(dbPath2);
    createMinimalAppSchema(db2);
    // Simulate default catalog config seed that tries INSERT OR IGNORE
    db2.prepare('INSERT OR IGNORE INTO app_config (key, value) VALUES (?, ?)').run('referral_reward_hearts', '25');
    db2.prepare('INSERT OR IGNORE INTO app_config (key, value) VALUES (?, ?)').run('new_feature_flag', '1');

    const rehydrateRes = await initPostgresSync(db2, dbPath2, {
      pgPoolOverride: pgPool,
      connectionStringOverride: 'postgresql://user:pw@ep-test.neon.tech/neondb?sslmode=require',
      pollIntervalMs: 60_000,
    });

    assert.equal(rehydrateRes.enabled, true);
    assert.equal(rehydrateRes.migratedFromLocal, false);
    assert.equal(rehydrateRes.pgUserCount, 1);
    assert.equal(rehydrateRes.sqliteUserCount, 1);

    // Existing user data MUST be preserved across simulated Publish (never reset to 50 hearts / 0 EXP)
    const restoredUser = db2.prepare('SELECT * FROM users WHERE telegram_id = ?').get('900123456') as {
      id: string;
      username: string;
      hearts: number;
      exp: number;
      level: number;
      vip_tier: string;
    };
    assert.equal(restoredUser.id, 'qa-user-500');
    assert.equal(restoredUser.username, 'user_774411');
    assert.equal(restoredUser.hearts, 620);
    assert.equal(restoredUser.exp, 285);
    assert.equal(restoredUser.level, 6);
    assert.equal(restoredUser.vip_tier, 'gold');

    const txRows = db2.prepare('SELECT id FROM heart_transactions WHERE user_id = ? ORDER BY id ASC').all('qa-user-500') as Array<{ id: string }>;
    assert.deepEqual(
      txRows.map((r) => r.id),
      ['tx-bonus-120', 'tx-initial-500']
    );

    // Admin config '20' in PG must NOT be overwritten by seed '25', while brand-new key 'new_feature_flag' IS added safely
    const cfgRef = db2.prepare('SELECT value FROM app_config WHERE key = ?').get('referral_reward_hearts') as { value: string };
    assert.equal(cfgRef.value, '20');
    const pgNewFlag = await pgPool.query<{ value: string }>('SELECT value FROM "app_config" WHERE key = $1', ['new_feature_flag']);
    assert.equal(pgNewFlag.rows[0]?.value, '1');

    // Uploaded asset survived Publish as well
    const assetRow = db2.prepare('SELECT mime_type, data_base64 FROM stored_assets WHERE asset_key = ?').get('avatars/test.png') as {
      mime_type: string;
      data_base64: string;
    };
    assert.equal(assetRow.mime_type, 'image/png');
    assert.equal(Buffer.from(assetRow.data_base64, 'base64').toString('utf8'), 'fake-png-bytes');

    // checkPostgresHealth verifies connection and reports missing production tables honestly
    const healthPartial = await checkPostgresHealth();
    assert.equal(healthPartial.ok, false);
    assert.equal(healthPartial.dbMode, 'postgres');
    assert.ok(healthPartial.missingTables.length > 0);
    assert.equal(healthPartial.usersCount, 1);

    await stopAndFlushPostgresSync();
    const healthStopped = await checkPostgresHealth();
    assert.equal(healthStopped.ok, false);
    db2.close();
  } finally {
    pgHarness.closeBackingDb();
    fs.rmSync(tmpDir, { recursive: true, force: true });
  }
});

test('column-level UPDATE sync never clobbers unrelated PostgreSQL columns from a stale container login', async () => {
  const tmpDir = fs.mkdtempSync(path.join(os.tmpdir(), 'mafia-pgsync-partial-'));
  const dbPath1 = path.join(tmpDir, 'container-a.db');
  const pgHarness = createInMemoryPostgresHarness();
  const pgPool = pgHarness.pool;

  try {
    const db1 = new Database(dbPath1);
    db1.exec(`
      PRAGMA foreign_keys = ON;
      CREATE TABLE IF NOT EXISTS users (
        id TEXT PRIMARY KEY,
        display_name TEXT NOT NULL DEFAULT '',
        username TEXT UNIQUE NOT NULL COLLATE NOCASE,
        telegram_id TEXT UNIQUE,
        hearts INTEGER NOT NULL DEFAULT 50,
        exp INTEGER NOT NULL DEFAULT 0,
        level INTEGER NOT NULL DEFAULT 1,
        vip_tier TEXT,
        updated_at TEXT,
        last_login_at TEXT,
        created_at TEXT NOT NULL
      );
      CREATE TABLE IF NOT EXISTS heart_transactions (
        id TEXT PRIMARY KEY,
        user_id TEXT NOT NULL REFERENCES users(id) ON DELETE CASCADE,
        amount INTEGER NOT NULL,
        reason TEXT NOT NULL,
        created_at TEXT NOT NULL
      );
      CREATE TABLE IF NOT EXISTS app_config (
        key TEXT PRIMARY KEY,
        value TEXT NOT NULL
      );
      CREATE TABLE IF NOT EXISTS stored_assets (
        asset_key TEXT PRIMARY KEY,
        mime_type TEXT NOT NULL,
        data_base64 TEXT NOT NULL,
        updated_at TEXT NOT NULL
      );
    `);

    db1.prepare(
      `INSERT INTO users (id, display_name, username, telegram_id, hearts, exp, level, vip_tier, updated_at, last_login_at, created_at)
       VALUES (?, ?, ?, ?, 50, 0, 1, NULL, ?, NULL, ?)`
    ).run(
      'u-stale-test',
      'user_588695',
      'user_588695',
      '7007761677',
      '2026-12-27T14:07:28.622Z',
      '2026-12-25T10:05:30.918Z'
    );

    await initPostgresSync(db1, dbPath1, {
      pgPoolOverride: pgPool,
      connectionStringOverride: 'postgres://u:p@pooled.db.prisma.io:5432/postgres?sslmode=require',
      pollIntervalMs: 60_000,
    });

    // Simulate another container (Container B) updating name, username, balance, EXP, level, VIP directly in PostgreSQL
    await pgPool.query(
      `UPDATE "users" SET "display_name" = $1, "username" = $2, "hearts" = $3, "exp" = $4, "level" = $5, "vip_tier" = $6, "updated_at" = $7 WHERE "id" = $8`,
      ['www', 'www', 44045, 320, 5, 'gold', '2026-12-28T10:41:43.719Z', 'u-stale-test']
    );

    // Container A (stale cache!) ONLY updates last_login_at and updated_at during a Telegram login
    db1.prepare(`UPDATE users SET last_login_at = ?, updated_at = ? WHERE id = ?`).run(
      '2026-12-28T10:45:01.345Z',
      '2026-12-28T10:45:01.345Z',
      'u-stale-test'
    );
    await flushPgChangesNow();

    // PostgreSQL MUST keep www / 44045 / 320 / 5 / gold intact while receiving the new last_login_at!
    const pgRow = (
      await pgPool.query<{
        display_name: string;
        username: string;
        hearts: number;
        exp: number;
        level: number;
        vip_tier: string;
        last_login_at: string;
      }>('SELECT display_name, username, hearts, exp, level, vip_tier, last_login_at FROM "users" WHERE id = $1', [
        'u-stale-test',
      ])
    ).rows[0];
    assert.equal(pgRow.display_name, 'www');
    assert.equal(pgRow.username, 'www');
    assert.equal(Number(pgRow.hearts), 44045);
    assert.equal(Number(pgRow.exp), 320);
    assert.equal(Number(pgRow.level), 5);
    assert.equal(pgRow.vip_tier, 'gold');
    assert.equal(pgRow.last_login_at, '2026-12-28T10:45:01.345Z');

    // Now simulate local edit with a newer updated_at + hydrate against an older PG row
    db1.prepare(`UPDATE users SET display_name = ?, hearts = ?, updated_at = ? WHERE id = ?`).run(
      'YangiIsm',
      45000,
      '2026-12-28T11:00:00.000Z',
      'u-stale-test'
    );
    // Do NOT lose YangiIsm/45000 on hydrateUserByTelegramIdFromPg or hydrateUserByIdFromPg
    assert.equal(await hydrateUserByTelegramIdFromPg('7007761677'), true);
    assert.equal(await hydrateUserByIdFromPg('u-stale-test'), true);

    const localAfterHydrate = db1
      .prepare('SELECT display_name, hearts, exp, level, vip_tier FROM users WHERE id = ?')
      .get('u-stale-test') as {
      display_name: string;
      hearts: number;
      exp: number;
      level: number;
      vip_tier: string;
    };
    assert.equal(localAfterHydrate.display_name, 'YangiIsm');
    assert.equal(localAfterHydrate.hearts, 45000);
    assert.equal(localAfterHydrate.exp, 320);
    assert.equal(localAfterHydrate.level, 5);
    assert.equal(localAfterHydrate.vip_tier, 'gold');

    await stopAndFlushPostgresSync();
    db1.close();
  } finally {
    pgHarness.closeBackingDb();
    fs.rmSync(tmpDir, { recursive: true, force: true });
  }
});
