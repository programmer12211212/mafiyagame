import fs from 'node:fs';
import path from 'node:path';
import type Database from 'better-sqlite3';
import pg from 'pg';
import {
  AVATARS_DIR,
  COSMETIC_ASSETS_DIR,
  GIFT_ASSETS_DIR,
  checkpointDb,
  saveStoredAsset,
} from './db';

export interface PgQueryResult<T = Record<string, unknown>> {
  rows: T[];
  rowCount?: number | null;
}

export interface PgClientLike {
  query<T = Record<string, unknown>>(text: string, values?: unknown[]): Promise<PgQueryResult<T>>;
  release?: () => void;
}

export interface PgPoolLike {
  query<T = Record<string, unknown>>(text: string, values?: unknown[]): Promise<PgQueryResult<T>>;
  connect(): Promise<PgClientLike>;
  end(): Promise<void>;
}

interface SqliteColumnInfo {
  cid: number;
  name: string;
  type: string;
  notnull: number;
  dflt_value: string | null;
  pk: number;
}

interface TableSchemaMeta {
  name: string;
  columns: SqliteColumnInfo[];
  pkColumns: string[];
}

interface ChangelogRow {
  seq: number;
  tbl: string;
  pk_json: string;
  op: 'UPSERT' | 'DELETE';
  changed_cols?: string | null;
}

const CATALOG_SEED_TABLES = new Set([
  'app_config',
  'gift_catalog',
  'shop_products',
  'vip_plans',
  'level_configs',
  'profile_cosmetics',
  'shop_heart_packages',
]);

const IDENTIFIER_RE = /^[a-zA-Z_][a-zA-Z0-9_]*$/;

function assertIdentifier(ident: string): string {
  if (!IDENTIFIER_RE.test(ident)) {
    throw new Error(`Invalid SQL identifier: ${ident}`);
  }
  return ident;
}

function quoteIdent(ident: string): string {
  return `"${assertIdentifier(ident)}"`;
}

const REQUIRED_PRODUCTION_TABLES = [
  'users',
  'sessions',
  'heart_transactions',
  'exp_transactions',
  'vip_subscriptions',
  'vip_plans',
  'level_configs',
  'matches',
  'match_players',
  'battles',
  'battle_gifts',
  'friendships',
  'friend_requests',
  'notifications',
  'stored_assets',
  'app_config',
] as const;

export function resolvePostgresConnectionString(
  env: Record<string, string | undefined> = process.env
): string | null {
  const candidates = [
    env.DATABASE_URL,
    env.POSTGRES_PRISMA_URL,
    env.PRISMA_DATABASE_URL,
    env.NEON_DATABASE_URL,
    env.POSTGRES_URL,
  ];
  for (const raw of candidates) {
    if (typeof raw === 'string' && raw.trim().length > 0) {
      return raw.trim();
    }
  }
  return null;
}

export function isPostgresRequiredInRuntime(
  env: Record<string, string | undefined> = process.env
): boolean {
  if (resolvePostgresConnectionString(env)) {
    return true;
  }
  // In production deployments (e.g. Cloud Run Publish), never silently fall back to container-local SQLite
  // unless an explicit SQLite path or local fallback override is configured.
  return (
    env.NODE_ENV === 'production' &&
    !env.MAFIA_DB_PATH &&
    env.ALLOW_EPHEMERAL_SQLITE !== '1'
  );
}

export function sanitizePostgresTargetForLog(connectionString: string): string {
  try {
    const parsed = new URL(connectionString);
    const dbName = parsed.pathname.replace(/^\/+/, '') || 'postgres';
    const host = parsed.hostname || 'unknown-host';
    const port = parsed.port ? `:${parsed.port}` : '';
    return `${parsed.protocol}//***@${host}${port}/${dbName}`;
  } catch {
    return 'postgresql://***';
  }
}

export function buildPostgresSslConfig(
  connectionString: string
): false | { rejectUnauthorized: boolean } {
  try {
    const parsed = new URL(connectionString);
    const host = parsed.hostname.toLowerCase();
    const sslMode = parsed.searchParams.get('sslmode')?.toLowerCase() ?? '';
    if (sslMode === 'disable' || host === 'localhost' || host === '127.0.0.1' || host === '::1') {
      return false;
    }
    return { rejectUnauthorized: false };
  } catch {
    return { rejectUnauthorized: false };
  }
}

export function mapSqliteColumnToPgType(sqliteType: string): string {
  const upper = (sqliteType || '').trim().toUpperCase();
  if (upper.includes('INT')) return 'BIGINT';
  if (upper.includes('REAL') || upper.includes('FLOA') || upper.includes('DOUB')) {
    return 'DOUBLE PRECISION';
  }
  if (upper.includes('BLOB')) return 'BYTEA';
  return 'TEXT';
}

export function getSqliteAppTables(sqliteDb: Database.Database): string[] {
  const rows = sqliteDb
    .prepare(
      `SELECT name FROM sqlite_master
       WHERE type = 'table'
         AND name NOT LIKE 'sqlite_%'
         AND name NOT LIKE '_pg_%'
       ORDER BY name ASC`
    )
    .all() as Array<{ name: string }>;
  return rows.map((r) => assertIdentifier(r.name));
}

export function getTopologicalTableOrder(sqliteDb: Database.Database): string[] {
  const tables = getSqliteAppTables(sqliteDb);
  const tableSet = new Set(tables);
  const deps = new Map<string, Set<string>>();
  const children = new Map<string, Set<string>>();

  for (const t of tables) {
    deps.set(t, new Set());
    children.set(t, new Set());
  }

  for (const t of tables) {
    const fks = sqliteDb.prepare(`PRAGMA foreign_key_list(${quoteIdent(t)})`).all() as Array<{
      table: string;
    }>;
    for (const fk of fks) {
      if (fk.table && fk.table !== t && tableSet.has(fk.table)) {
        deps.get(t)!.add(fk.table);
        children.get(fk.table)!.add(t);
      }
    }
  }

  const ordered: string[] = [];
  const ready = tables.filter((t) => deps.get(t)!.size === 0).sort();

  while (ready.length > 0) {
    const current = ready.shift()!;
    ordered.push(current);
    for (const child of children.get(current) ?? []) {
      const childDeps = deps.get(child)!;
      childDeps.delete(current);
      if (childDeps.size === 0) {
        ready.push(child);
        ready.sort();
      }
    }
  }

  // Fallback for any cyclic edge
  if (ordered.length < tables.length) {
    const seen = new Set(ordered);
    for (const t of tables) {
      if (!seen.has(t)) ordered.push(t);
    }
  }

  return ordered;
}

function readTableSchemas(
  sqliteDb: Database.Database,
  orderedTables: string[]
): Map<string, TableSchemaMeta> {
  const map = new Map<string, TableSchemaMeta>();
  for (const tbl of orderedTables) {
    const cols = sqliteDb.prepare(`PRAGMA table_info(${quoteIdent(tbl)})`).all() as SqliteColumnInfo[];
    const pkCols = cols
      .filter((c) => c.pk > 0)
      .sort((a, b) => a.pk - b.pk)
      .map((c) => assertIdentifier(c.name));
    if (pkCols.length === 0 && cols.length > 0) {
      pkCols.push(assertIdentifier(cols[0].name));
    }
    map.set(tbl, {
      name: tbl,
      columns: cols.map((c) => ({ ...c, name: assertIdentifier(c.name) })),
      pkColumns: pkCols,
    });
  }
  return map;
}

export async function ensurePostgresSchema(
  client: PgClientLike | PgPoolLike,
  sqliteDb: Database.Database,
  orderedTables: string[]
): Promise<Map<string, TableSchemaMeta>> {
  const schemas = readTableSchemas(sqliteDb, orderedTables);

  for (const tbl of orderedTables) {
    const meta = schemas.get(tbl)!;
    const colDefs = meta.columns.map((c) => `${quoteIdent(c.name)} ${mapSqliteColumnToPgType(c.type)}`);
    const pkDef = `PRIMARY KEY (${meta.pkColumns.map(quoteIdent).join(', ')})`;
    await client.query(
      `CREATE TABLE IF NOT EXISTS ${quoteIdent(tbl)} (\n  ${[...colDefs, pkDef].join(',\n  ')}\n)`
    );

    const existingPgColsRes = await client.query<{ column_name: string }>(
      `SELECT column_name FROM information_schema.columns WHERE table_schema = current_schema() AND table_name = $1`,
      [tbl]
    );
    const existingPgCols = new Set(existingPgColsRes.rows.map((r) => r.column_name));
    for (const c of meta.columns) {
      if (!existingPgCols.has(c.name)) {
        await client.query(
          `ALTER TABLE ${quoteIdent(tbl)} ADD COLUMN IF NOT EXISTS ${quoteIdent(c.name)} ${mapSqliteColumnToPgType(c.type)}`
        );
      }
    }
  }

  return schemas;
}

function resolveSqliteDefaultValue(col: SqliteColumnInfo): unknown {
  const rawDefault = col.dflt_value;
  if (rawDefault !== null && rawDefault !== undefined) {
    const trimmed = String(rawDefault).trim();
    if (trimmed === "''") return '';
    const strMatch = /^'(.*)'$/.exec(trimmed);
    if (strMatch) return strMatch[1].replace(/''/g, "'");
    if (/^-?\d+$/.test(trimmed)) return Number(trimmed);
    if (/^-?\d+\.\d+$/.test(trimmed)) return Number(trimmed);
  }
  const upper = (col.type || '').toUpperCase();
  if (upper.includes('INT') || upper.includes('REAL') || upper.includes('FLOA') || upper.includes('DOUB')) {
    return 0;
  }
  return '';
}

function normalizeValueForSqlite(val: unknown, col: SqliteColumnInfo): unknown {
  if (val === undefined || val === null) {
    return col.notnull === 1 ? resolveSqliteDefaultValue(col) : null;
  }
  if (val instanceof Date) return val.toISOString();
  if (Buffer.isBuffer(val)) return val;
  const upper = (col.type || '').toUpperCase();
  if (upper.includes('INT')) {
    if (typeof val === 'number') return Number.isFinite(val) ? Math.trunc(val) : null;
    if (typeof val === 'bigint') return Number(val);
    if (typeof val === 'string' && /^-?\d+$/.test(val.trim())) {
      const n = Number(val.trim());
      return Number.isSafeInteger(n) ? n : val.trim();
    }
  }
  if (upper.includes('REAL') || upper.includes('FLOA') || upper.includes('DOUB')) {
    if (typeof val === 'string' && val.trim() !== '' && !Number.isNaN(Number(val))) {
      return Number(val);
    }
  }
  if (typeof val === 'boolean') return val ? 1 : 0;
  return val;
}

function normalizeValueForPg(val: unknown, sqliteType: string): unknown {
  if (val === undefined || val === null) return null;
  if (typeof val === 'bigint') return val.toString();
  const upper = (sqliteType || '').toUpperCase();
  if (upper.includes('INT')) {
    if (typeof val === 'boolean') return val ? 1 : 0;
    if (typeof val === 'number' && Number.isFinite(val)) return Math.trunc(val);
  }
  return val;
}

async function upsertSqliteRowsIntoPg(
  client: PgClientLike | PgPoolLike,
  meta: TableSchemaMeta,
  rows: Record<string, unknown>[],
  mode: 'do_nothing' | 'do_update'
): Promise<void> {
  if (rows.length === 0) return;

  const colNames = meta.columns.map((c) => c.name);
  const quotedCols = colNames.map(quoteIdent).join(', ');
  const quotedPks = meta.pkColumns.map(quoteIdent).join(', ');
  const nonPkCols = colNames.filter((c) => !meta.pkColumns.includes(c));
  const conflictClause =
    mode === 'do_nothing' || nonPkCols.length === 0
      ? `ON CONFLICT (${quotedPks}) DO NOTHING`
      : `ON CONFLICT (${quotedPks}) DO UPDATE SET ${nonPkCols
          .map((c) => `${quoteIdent(c)} = EXCLUDED.${quoteIdent(c)}`)
          .join(', ')}`;

  const chunkSize = Math.max(1, Math.floor(400 / Math.max(1, colNames.length)));
  for (let offset = 0; offset < rows.length; offset += chunkSize) {
    const chunk = rows.slice(offset, offset + chunkSize);
    const values: unknown[] = [];
    const tuples: string[] = [];

    for (const row of chunk) {
      const placeholders: string[] = [];
      for (const col of meta.columns) {
        values.push(normalizeValueForPg(row[col.name], col.type));
        placeholders.push(`$${values.length}`);
      }
      tuples.push(`(${placeholders.join(', ')})`);
    }

    const sql = `INSERT INTO ${quoteIdent(meta.name)} (${quotedCols}) VALUES ${tuples.join(', ')} ${conflictClause}`;
    await client.query(sql, values);
  }
}

export function syncExistingLocalAssetsToStoredAssets(): number {
  let added = 0;
  const dirs: Array<{ dir: string; prefix: string }> = [
    { dir: AVATARS_DIR, prefix: 'avatars' },
    { dir: GIFT_ASSETS_DIR, prefix: 'gift-assets' },
    { dir: COSMETIC_ASSETS_DIR, prefix: 'cosmetic-assets' },
  ];
  const mimeMap: Record<string, string> = {
    '.png': 'image/png',
    '.jpg': 'image/jpeg',
    '.jpeg': 'image/jpeg',
    '.webp': 'image/webp',
    '.svg': 'image/svg+xml',
    '.json': 'application/json; charset=utf-8',
  };

  for (const { dir, prefix } of dirs) {
    if (!fs.existsSync(dir)) continue;
    for (const fileName of fs.readdirSync(dir)) {
      const fullPath = path.join(dir, fileName);
      let stat: fs.Stats;
      try {
        stat = fs.statSync(fullPath);
      } catch {
        continue;
      }
      if (!stat.isFile() || stat.size === 0 || stat.size > 2_000_000) continue;
      const ext = path.extname(fileName).toLowerCase();
      const mime = mimeMap[ext];
      if (!mime) continue;
      try {
        const buf = fs.readFileSync(fullPath);
        saveStoredAsset(`${prefix}/${fileName}`, mime, buf);
        added += 1;
      } catch {
        // Non-fatal
      }
    }
  }
  return added;
}

function hydrateSqliteFromPostgresSnapshot(
  sqliteDb: Database.Database,
  orderedTables: string[],
  schemas: Map<string, TableSchemaMeta>,
  pgRowsByTable: Map<string, Record<string, unknown>[]>
): void {
  sqliteDb.exec('PRAGMA foreign_keys = OFF');
  try {
    const tx = sqliteDb.transaction(() => {
      for (const tbl of orderedTables) {
        const meta = schemas.get(tbl)!;
        const rows = pgRowsByTable.get(tbl) ?? [];
        if (!CATALOG_SEED_TABLES.has(tbl)) {
          sqliteDb.prepare(`DELETE FROM ${quoteIdent(tbl)}`).run();
        }
        if (rows.length === 0) continue;

        const colNames = meta.columns.map((c) => c.name);
        const quotedCols = colNames.map(quoteIdent).join(', ');
        const placeholders = colNames.map(() => '?').join(', ');
        const quotedPks = meta.pkColumns.map(quoteIdent).join(', ');
        const nonPkCols = colNames.filter((c) => !meta.pkColumns.includes(c));
        const updateClause =
          nonPkCols.length === 0
            ? `ON CONFLICT (${quotedPks}) DO NOTHING`
            : `ON CONFLICT (${quotedPks}) DO UPDATE SET ${nonPkCols
                .map((c) => `${quoteIdent(c)} = excluded.${quoteIdent(c)}`)
                .join(', ')}`;
        const stmt = sqliteDb.prepare(
          `INSERT INTO ${quoteIdent(tbl)} (${quotedCols}) VALUES (${placeholders}) ${updateClause}`
        );
        for (const row of rows) {
          const vals = meta.columns.map((c) => normalizeValueForSqlite(row[c.name], c));
          stmt.run(...vals);
        }
      }
    });
    tx();
  } finally {
    sqliteDb.exec('PRAGMA foreign_keys = ON');
  }
}

function installSqliteChangelogTriggers(
  sqliteDb: Database.Database,
  orderedTables: string[],
  schemas: Map<string, TableSchemaMeta>
): void {
  sqliteDb.exec(`
    CREATE TABLE IF NOT EXISTS _pg_sync_meta (
      key TEXT PRIMARY KEY,
      value TEXT NOT NULL
    );
    INSERT OR IGNORE INTO _pg_sync_meta (key, value) VALUES ('paused', '0');

    CREATE TABLE IF NOT EXISTS _pg_changelog (
      seq INTEGER PRIMARY KEY AUTOINCREMENT,
      tbl TEXT NOT NULL,
      pk_json TEXT NOT NULL,
      op TEXT NOT NULL CHECK(op IN ('UPSERT','DELETE')),
      changed_cols TEXT,
      created_at INTEGER NOT NULL
    );
  `);

  const changelogCols = sqliteDb.prepare('PRAGMA table_info(_pg_changelog)').all() as SqliteColumnInfo[];
  if (!changelogCols.some((c) => c.name === 'changed_cols')) {
    sqliteDb.exec('ALTER TABLE _pg_changelog ADD COLUMN changed_cols TEXT');
  }

  for (const tbl of orderedTables) {
    const meta = schemas.get(tbl)!;
    const newPkArgs = meta.pkColumns.map((pk) => `'${pk}', NEW.${quoteIdent(pk)}`).join(', ');
    const oldPkArgs = meta.pkColumns.map((pk) => `'${pk}', OLD.${quoteIdent(pk)}`).join(', ');
    const newPkJson = `json_object(${newPkArgs})`;
    const oldPkJson = `json_object(${oldPkArgs})`;
    const pkChangedExpr = meta.pkColumns
      .map((pk) => `OLD.${quoteIdent(pk)} IS NOT NEW.${quoteIdent(pk)}`)
      .join(' OR ');

    const nonPkCols = meta.columns.map((c) => c.name).filter((c) => !meta.pkColumns.includes(c));
    const updateBodySql =
      nonPkCols.length === 0
        ? `
        INSERT INTO _pg_changelog (tbl, pk_json, op, changed_cols, created_at)
        SELECT '${tbl}', ${newPkJson}, 'UPSERT', '*', CAST((julianday('now') - 2440587.5) * 86400000 AS INTEGER)
        WHERE ${pkChangedExpr};`
        : (() => {
            const changedSelects = nonPkCols
              .map((c) => `SELECT '${c}' AS col WHERE OLD.${quoteIdent(c)} IS NOT NEW.${quoteIdent(c)}`)
              .join('\n          UNION ALL ');
            const anyColChangedExpr = nonPkCols
              .map((c) => `(OLD.${quoteIdent(c)} IS NOT NEW.${quoteIdent(c)})`)
              .join(' OR ');
            return `
        INSERT INTO _pg_changelog (tbl, pk_json, op, changed_cols, created_at)
        SELECT '${tbl}', ${newPkJson}, 'UPSERT', '*', CAST((julianday('now') - 2440587.5) * 86400000 AS INTEGER)
        WHERE ${pkChangedExpr};

        INSERT INTO _pg_changelog (tbl, pk_json, op, changed_cols, created_at)
        SELECT
          '${tbl}',
          ${newPkJson},
          'UPSERT',
          (SELECT json_group_array(col) FROM (
            ${changedSelects}
          )),
          CAST((julianday('now') - 2440587.5) * 86400000 AS INTEGER)
        WHERE NOT (${pkChangedExpr}) AND (${anyColChangedExpr});`;
          })();

    sqliteDb.exec(`
      DROP TRIGGER IF EXISTS ${quoteIdent(`_pg_trg_ins_${tbl}`)};
      DROP TRIGGER IF EXISTS ${quoteIdent(`_pg_trg_upd_${tbl}`)};
      DROP TRIGGER IF EXISTS ${quoteIdent(`_pg_trg_del_${tbl}`)};

      CREATE TRIGGER ${quoteIdent(`_pg_trg_ins_${tbl}`)}
      AFTER INSERT ON ${quoteIdent(tbl)}
      WHEN COALESCE((SELECT value FROM _pg_sync_meta WHERE key = 'paused'), '0') = '0'
      BEGIN
        INSERT INTO _pg_changelog (tbl, pk_json, op, changed_cols, created_at)
        VALUES ('${tbl}', ${newPkJson}, 'UPSERT', '*', CAST((julianday('now') - 2440587.5) * 86400000 AS INTEGER));
      END;

      CREATE TRIGGER ${quoteIdent(`_pg_trg_upd_${tbl}`)}
      AFTER UPDATE ON ${quoteIdent(tbl)}
      WHEN COALESCE((SELECT value FROM _pg_sync_meta WHERE key = 'paused'), '0') = '0'
      BEGIN
        INSERT INTO _pg_changelog (tbl, pk_json, op, changed_cols, created_at)
        SELECT '${tbl}', ${oldPkJson}, 'DELETE', NULL, CAST((julianday('now') - 2440587.5) * 86400000 AS INTEGER)
        WHERE ${pkChangedExpr};
        ${updateBodySql}
      END;

      CREATE TRIGGER ${quoteIdent(`_pg_trg_del_${tbl}`)}
      AFTER DELETE ON ${quoteIdent(tbl)}
      WHEN COALESCE((SELECT value FROM _pg_sync_meta WHERE key = 'paused'), '0') = '0'
      BEGIN
        INSERT INTO _pg_changelog (tbl, pk_json, op, changed_cols, created_at)
        VALUES ('${tbl}', ${oldPkJson}, 'DELETE', NULL, CAST((julianday('now') - 2440587.5) * 86400000 AS INTEGER));
      END;
    `);
  }
}

export interface PostgresSyncInitResult {
  enabled: boolean;
  dbMode: 'postgres' | 'sqlite';
  target: string | null;
  pgUserCount: number;
  sqliteUserCount: number;
  migratedFromLocal: boolean;
  backupPath: string | null;
}

export interface PostgresHealthStatus {
  ok: boolean;
  dbMode: 'postgres' | 'sqlite';
  target: string | null;
  database: string | null;
  tablesCount: number;
  missingTables: string[];
  usersCount: number | null;
  latencyMs: number;
  error?: string;
}

class PostgresSyncRuntime {
  private pool: PgPoolLike | null = null;
  private sqliteDb: Database.Database | null = null;
  private orderedTables: string[] = [];
  private schemas = new Map<string, TableSchemaMeta>();
  private tableRank = new Map<string, number>();
  private flushTimer: ReturnType<typeof setInterval> | null = null;
  private inFlightFlush: Promise<number> | null = null;
  private initialized = false;
  private targetLabel: string | null = null;
  private recentUserHydratedAt = new Map<string, number>();
  private recentTgHydratedAt = new Map<string, number>();
  private static readonly HYDRATE_TTL_MS = 2_500;

  public isEnabled(): boolean {
    return this.initialized && this.pool !== null;
  }

  public getTargetLabel(): string | null {
    return this.targetLabel;
  }

  public async init(
    sqliteDb: Database.Database,
    dbFilePath: string,
    options?: { pgPoolOverride?: PgPoolLike; connectionStringOverride?: string | null; pollIntervalMs?: number }
  ): Promise<PostgresSyncInitResult> {
    const connStr =
      options?.connectionStringOverride !== undefined
        ? options.connectionStringOverride
        : resolvePostgresConnectionString();

    const localUsers = (sqliteDb.prepare('SELECT COUNT(*) as c FROM users').get() as { c: number }).c;

    if (!connStr && !options?.pgPoolOverride) {
      this.initialized = false;
      this.pool = null;
      this.sqliteDb = sqliteDb;
      return {
        enabled: false,
        dbMode: 'sqlite',
        target: null,
        pgUserCount: 0,
        sqliteUserCount: localUsers,
        migratedFromLocal: false,
        backupPath: null,
      };
    }

    let pool: PgPoolLike;
    if (options?.pgPoolOverride) {
      pool = options.pgPoolOverride;
    } else {
      const realPool = new pg.Pool({
        connectionString: connStr!,
        ssl: buildPostgresSslConfig(connStr!),
        max: 10,
        idleTimeoutMillis: 30_000,
        connectionTimeoutMillis: 15_000,
      });
      realPool.on('error', (err) => {
        console.warn('[PG POOL WARNING]', err instanceof Error ? err.message : err);
      });
      pool = realPool;
    }

    this.targetLabel = connStr ? sanitizePostgresTargetForLog(connStr) : 'custom-pg-pool';

    const orderedTables = getTopologicalTableOrder(sqliteDb);
    const schemas = await ensurePostgresSchema(pool, sqliteDb, orderedTables);

    syncExistingLocalAssetsToStoredAssets();

    const pgCountRes = await pool.query<{ c: string | number }>('SELECT COUNT(*)::int AS c FROM "users"');
    const pgUserCountBefore = Number(pgCountRes.rows[0]?.c ?? 0);

    let migratedFromLocal = false;
    let backupPath: string | null = null;

    if (pgUserCountBefore > 0) {
      // Production DB in Neon PostgreSQL already holds user accounts -> hydrate local SQLite from Neon PG
      const pgRowsByTable = new Map<string, Record<string, unknown>[]>();
      for (const tbl of orderedTables) {
        const res = await pool.query<Record<string, unknown>>(`SELECT * FROM ${quoteIdent(tbl)}`);
        pgRowsByTable.set(tbl, res.rows);
      }

      hydrateSqliteFromPostgresSnapshot(sqliteDb, orderedTables, schemas, pgRowsByTable);

      // Push any newly introduced catalog seed rows only via ON CONFLICT DO NOTHING (never overwrites existing data)
      const client = await pool.connect();
      try {
        await client.query('BEGIN');
        for (const tbl of orderedTables) {
          if (!CATALOG_SEED_TABLES.has(tbl)) continue;
          const meta = schemas.get(tbl)!;
          const pgRows = pgRowsByTable.get(tbl) ?? [];
          const pgKeySet = new Set(
            pgRows.map((r) => JSON.stringify(meta.pkColumns.map((pk) => String(r[pk] ?? ''))))
          );
          const localRows = sqliteDb
            .prepare(`SELECT * FROM ${quoteIdent(tbl)}`)
            .all() as Record<string, unknown>[];
          const missingRows = localRows.filter(
            (r) => !pgKeySet.has(JSON.stringify(meta.pkColumns.map((pk) => String(r[pk] ?? ''))))
          );
          await upsertSqliteRowsIntoPg(client, meta, missingRows, 'do_nothing');
        }
        await client.query('COMMIT');
      } catch (err) {
        await client.query('ROLLBACK').catch(() => {});
        throw err;
      } finally {
        client.release?.();
      }
    } else if (localUsers > 0) {
      // First-time migration from existing local SQLite DB -> create verified backup BEFORE writing to PG
      checkpointDb('TRUNCATE');
      if (fs.existsSync(dbFilePath)) {
        const stamp = new Date().toISOString().replace(/[:.]/g, '-');
        backupPath = `${dbFilePath}.backup-${stamp}`;
        fs.copyFileSync(dbFilePath, backupPath);
      }

      const client = await pool.connect();
      try {
        await client.query('BEGIN');
        for (const tbl of orderedTables) {
          const meta = schemas.get(tbl)!;
          const rows = sqliteDb
            .prepare(`SELECT * FROM ${quoteIdent(tbl)}`)
            .all() as Record<string, unknown>[];
          await upsertSqliteRowsIntoPg(client, meta, rows, 'do_nothing');
        }
        await client.query('COMMIT');
      } catch (err) {
        await client.query('ROLLBACK').catch(() => {});
        throw err;
      } finally {
        client.release?.();
      }

      const verifyRes = await pool.query<{ c: string | number }>('SELECT COUNT(*)::int AS c FROM "users"');
      const verifiedCount = Number(verifyRes.rows[0]?.c ?? 0);
      if (verifiedCount < localUsers) {
        throw new Error(
          `PostgreSQL migration verification failed: expected >= ${localUsers} users, got ${verifiedCount}`
        );
      }
      migratedFromLocal = true;
    } else {
      // Both PG and SQLite have 0 users: push catalog seeds idempotently
      const client = await pool.connect();
      try {
        await client.query('BEGIN');
        for (const tbl of orderedTables) {
          const meta = schemas.get(tbl)!;
          const rows = sqliteDb
            .prepare(`SELECT * FROM ${quoteIdent(tbl)}`)
            .all() as Record<string, unknown>[];
          await upsertSqliteRowsIntoPg(client, meta, rows, 'do_nothing');
        }
        await client.query('COMMIT');
      } catch (err) {
        await client.query('ROLLBACK').catch(() => {});
        throw err;
      } finally {
        client.release?.();
      }
    }

    installSqliteChangelogTriggers(sqliteDb, orderedTables, schemas);

    this.pool = pool;
    this.sqliteDb = sqliteDb;
    this.orderedTables = orderedTables;
    this.schemas = schemas;
    this.tableRank = new Map(orderedTables.map((t, idx) => [t, idx]));
    this.initialized = true;

    const finalPgUsers = Number(
      (await pool.query<{ c: string | number }>('SELECT COUNT(*)::int AS c FROM "users"')).rows[0]?.c ?? 0
    );
    const finalSqliteUsers = (sqliteDb.prepare('SELECT COUNT(*) as c FROM users').get() as { c: number }).c;

    if (this.flushTimer) clearInterval(this.flushTimer);
    const pollMs = options?.pollIntervalMs ?? 250;
    this.flushTimer = setInterval(() => {
      void this.flushNow().catch((err) => {
        console.warn('[PG SYNC WARNING] Background flush failed (will retry):', err instanceof Error ? err.message : err);
      });
    }, pollMs);
    this.flushTimer.unref?.();

    return {
      enabled: true,
      dbMode: 'postgres',
      target: this.targetLabel,
      pgUserCount: finalPgUsers,
      sqliteUserCount: finalSqliteUsers,
      migratedFromLocal,
      backupPath,
    };
  }

  public scheduleFlush(): void {
    if (!this.isEnabled()) return;
    queueMicrotask(() => {
      void this.flushNow().catch((err) => {
        console.warn(
          '[PG SYNC WARNING] Scheduled flush failed (will retry):',
          err instanceof Error ? err.message : err
        );
      });
    });
  }

  public async flushNow(): Promise<number> {
    if (!this.initialized || !this.pool || !this.sqliteDb || !this.sqliteDb.open) {
      return 0;
    }
    if (this.inFlightFlush) {
      return this.inFlightFlush;
    }
    const run = this.performFlush().finally(() => {
      this.inFlightFlush = null;
    });
    this.inFlightFlush = run;
    return run;
  }

  private async performFlush(): Promise<number> {
    if (!this.pool || !this.sqliteDb || !this.sqliteDb.open) return 0;

    let totalSynced = 0;
    while (true) {
      const entries = this.sqliteDb
        .prepare('SELECT seq, tbl, pk_json, op, changed_cols FROM _pg_changelog ORDER BY seq ASC LIMIT 400')
        .all() as ChangelogRow[];
      if (entries.length === 0) break;

      const maxSeq = entries[entries.length - 1].seq;
      const latestOpByKey = new Map<
        string,
        {
          tbl: string;
          pk: Record<string, unknown>;
          op: 'UPSERT' | 'DELETE';
          fullRow: boolean;
          changedCols: Set<string>;
        }
      >();

      for (const entry of entries) {
        if (!this.schemas.has(entry.tbl)) continue;
        let pkObj: Record<string, unknown>;
        try {
          pkObj = JSON.parse(entry.pk_json) as Record<string, unknown>;
        } catch {
          continue;
        }
        const key = `${entry.tbl}\u0000${entry.pk_json}`;
        if (entry.op === 'DELETE') {
          latestOpByKey.set(key, {
            tbl: entry.tbl,
            pk: pkObj,
            op: 'DELETE',
            fullRow: false,
            changedCols: new Set(),
          });
          continue;
        }

        const prev = latestOpByKey.get(key);
        const rawCols = entry.changed_cols;
        let isFull = !rawCols || rawCols === '*';
        const parsedCols: string[] = [];
        if (!isFull && rawCols) {
          try {
            const arr = JSON.parse(rawCols);
            if (Array.isArray(arr)) {
              for (const item of arr) {
                if (typeof item === 'string' && IDENTIFIER_RE.test(item)) {
                  parsedCols.push(item);
                }
              }
            } else {
              isFull = true;
            }
          } catch {
            isFull = true;
          }
        }

        if (prev && prev.op === 'UPSERT') {
          if (isFull) {
            prev.fullRow = true;
          } else if (!prev.fullRow) {
            for (const c of parsedCols) prev.changedCols.add(c);
          }
        } else {
          latestOpByKey.set(key, {
            tbl: entry.tbl,
            pk: pkObj,
            op: 'UPSERT',
            fullRow: isFull,
            changedCols: new Set(parsedCols),
          });
        }
      }

      const deletes: Array<{ tbl: string; pk: Record<string, unknown> }> = [];
      const fullUpsertsByTable = new Map<string, Record<string, unknown>[]>();
      const partialUpdatesByTable = new Map<
        string,
        Array<{ row: Record<string, unknown>; cols: string[] }>
      >();

      for (const item of latestOpByKey.values()) {
        const meta = this.schemas.get(item.tbl);
        if (!meta) continue;
        if (item.op === 'DELETE') {
          deletes.push({ tbl: item.tbl, pk: item.pk });
          continue;
        }
        const whereClause = meta.pkColumns.map((pk) => `${quoteIdent(pk)} = ?`).join(' AND ');
        const pkVals = meta.pkColumns.map((pk) => item.pk[pk]);
        const liveRow = this.sqliteDb
          .prepare(`SELECT * FROM ${quoteIdent(item.tbl)} WHERE ${whereClause}`)
          .get(...pkVals) as Record<string, unknown> | undefined;
        if (!liveRow) {
          deletes.push({ tbl: item.tbl, pk: item.pk });
        } else if (item.fullRow) {
          const list = fullUpsertsByTable.get(item.tbl) ?? [];
          list.push(liveRow);
          fullUpsertsByTable.set(item.tbl, list);
        } else {
          const validColSet = new Set(meta.columns.map((c) => c.name));
          const cols = Array.from(item.changedCols).filter(
            (c) => validColSet.has(c) && !meta.pkColumns.includes(c)
          );
          if (cols.length === 0) continue;
          const list = partialUpdatesByTable.get(item.tbl) ?? [];
          list.push({ row: liveRow, cols });
          partialUpdatesByTable.set(item.tbl, list);
        }
      }

      // Apply deletes child-before-parent, then full upserts & partial column updates parent-before-child inside ONE PG transaction
      deletes.sort((a, b) => (this.tableRank.get(b.tbl) ?? 0) - (this.tableRank.get(a.tbl) ?? 0));

      const client = await this.pool.connect();
      try {
        await client.query('BEGIN');
        for (const del of deletes) {
          const meta = this.schemas.get(del.tbl)!;
          const whereClause = meta.pkColumns
            .map((pk, i) => `${quoteIdent(pk)} = $${i + 1}`)
            .join(' AND ');
          const pkVals = meta.pkColumns.map((pk) => {
            const colMeta = meta.columns.find((c) => c.name === pk);
            return normalizeValueForPg(del.pk[pk], colMeta?.type ?? 'TEXT');
          });
          await client.query(`DELETE FROM ${quoteIdent(del.tbl)} WHERE ${whereClause}`, pkVals);
        }

        for (const tbl of this.orderedTables) {
          const meta = this.schemas.get(tbl)!;
          const fullRows = fullUpsertsByTable.get(tbl);
          if (fullRows && fullRows.length > 0) {
            await upsertSqliteRowsIntoPg(client, meta, fullRows, 'do_update');
          }

          const partials = partialUpdatesByTable.get(tbl);
          if (partials && partials.length > 0) {
            const colByName = new Map(meta.columns.map((c) => [c.name, c]));
            for (const { row, cols } of partials) {
              const values: unknown[] = [];
              const setClauses = cols.map((c) => {
                values.push(normalizeValueForPg(row[c], colByName.get(c)?.type ?? 'TEXT'));
                return `${quoteIdent(c)} = $${values.length}`;
              });
              const whereClauses = meta.pkColumns.map((pk) => {
                values.push(normalizeValueForPg(row[pk], colByName.get(pk)?.type ?? 'TEXT'));
                return `${quoteIdent(pk)} = $${values.length}`;
              });
              const updRes = await client.query(
                `UPDATE ${quoteIdent(tbl)} SET ${setClauses.join(', ')} WHERE ${whereClauses.join(' AND ')}`,
                values
              );
              if (updRes.rowCount === 0) {
                // Row missing in PG (e.g. legacy row inserted while trigger paused) -> insert safely without clobbering
                await upsertSqliteRowsIntoPg(client, meta, [row], 'do_nothing');
              }
            }
          }
        }
        await client.query('COMMIT');
      } catch (err) {
        await client.query('ROLLBACK').catch(() => {});
        throw err;
      } finally {
        client.release?.();
      }

      this.sqliteDb.prepare('DELETE FROM _pg_changelog WHERE seq <= ?').run(maxSeq);
      totalSynced += entries.length;
      if (entries.length < 400) break;
    }

    return totalSynced;
  }

  private upsertPgRowsIntoLocalSqlite(
    tableName: string,
    rows: Record<string, unknown>[]
  ): void {
    if (!this.sqliteDb || !this.sqliteDb.open || rows.length === 0) return;
    const meta = this.schemas.get(tableName);
    if (!meta || meta.columns.length === 0 || meta.pkColumns.length === 0) return;

    const colNames = meta.columns.map((c) => c.name);
    const hasUpdatedAt = colNames.includes('updated_at');
    const quotedCols = colNames.map(quoteIdent).join(', ');
    const placeholders = colNames.map(() => '?').join(', ');
    const quotedPks = meta.pkColumns.map(quoteIdent).join(', ');
    const nonPkCols = colNames.filter((c) => !meta.pkColumns.includes(c));
    const updateClause =
      nonPkCols.length === 0
        ? `ON CONFLICT (${quotedPks}) DO NOTHING`
        : `ON CONFLICT (${quotedPks}) DO UPDATE SET ${nonPkCols
            .map((c) => `${quoteIdent(c)} = excluded.${quoteIdent(c)}`)
            .join(', ')}`;
    const wherePkSql = meta.pkColumns.map((pk) => `${quoteIdent(pk)} = ?`).join(' AND ');

    const isTimestampNewer = (localVal: unknown, incomingVal: unknown): boolean => {
      if (typeof localVal !== 'string' || !localVal) return false;
      if (typeof incomingVal !== 'string' || !incomingVal) return true;
      const localMs = Date.parse(localVal);
      const incomingMs = Date.parse(incomingVal);
      if (Number.isFinite(localMs) && Number.isFinite(incomingMs)) {
        return localMs > incomingMs;
      }
      return localVal > incomingVal;
    };

    const sqliteDb = this.sqliteDb;
    sqliteDb.exec('PRAGMA foreign_keys = OFF');
    try {
      const tx = sqliteDb.transaction(() => {
        sqliteDb.prepare("INSERT OR REPLACE INTO _pg_sync_meta (key, value) VALUES ('paused', '1')").run();
        try {
          const checkPendingStmt = sqliteDb.prepare(
            'SELECT 1 FROM _pg_changelog WHERE tbl = ? AND pk_json = ? LIMIT 1'
          );
          const readLocalUpdatedAtStmt = hasUpdatedAt
            ? sqliteDb.prepare(`SELECT "updated_at" FROM ${quoteIdent(tableName)} WHERE ${wherePkSql} LIMIT 1`)
            : null;
          const stmt = sqliteDb.prepare(
            `INSERT INTO ${quoteIdent(tableName)} (${quotedCols}) VALUES (${placeholders}) ${updateClause}`
          );
          for (const row of rows) {
            const pkObj: Record<string, unknown> = {};
            const pkVals: unknown[] = [];
            for (const pk of meta.pkColumns) {
              const colMeta = meta.columns.find((c) => c.name === pk)!;
              const normalizedPk = normalizeValueForSqlite(row[pk], colMeta);
              pkObj[pk] = normalizedPk;
              pkVals.push(normalizedPk);
            }
            const pkJson = JSON.stringify(pkObj);
            if (checkPendingStmt.get(tableName, pkJson)) {
              // Never overwrite a local row that still has unflushed local edits
              continue;
            }
            if (readLocalUpdatedAtStmt) {
              const existingLocal = readLocalUpdatedAtStmt.get(...pkVals) as
                | { updated_at?: string | null }
                | undefined;
              const incomingCol = meta.columns.find((c) => c.name === 'updated_at')!;
              const incomingUpdatedAt = normalizeValueForSqlite(row.updated_at, incomingCol);
              if (existingLocal && isTimestampNewer(existingLocal.updated_at, incomingUpdatedAt)) {
                // Never overwrite a newer local row with a stale PostgreSQL row
                continue;
              }
            }
            const vals = meta.columns.map((c) => normalizeValueForSqlite(row[c.name], c));
            stmt.run(...vals);
          }
        } finally {
          sqliteDb.prepare("INSERT OR REPLACE INTO _pg_sync_meta (key, value) VALUES ('paused', '0')").run();
        }
      });
      tx();
    } finally {
      sqliteDb.exec('PRAGMA foreign_keys = ON');
    }
  }

  private hasPendingChangelog(): boolean {
    if (!this.sqliteDb || !this.sqliteDb.open) return false;
    try {
      return Boolean(this.sqliteDb.prepare('SELECT 1 FROM _pg_changelog LIMIT 1').get());
    } catch {
      return false;
    }
  }

  private async flushBeforeHydrate(): Promise<void> {
    if (!this.hasPendingChangelog()) return;
    try {
      await this.flushNow();
    } catch (err) {
      console.warn(
        '[PG SYNC WARNING] Pre-hydrate flush failed (keeping local pending rows safe):',
        err instanceof Error ? err.message : err
      );
    }
  }

  private markUserHydrated(row: Record<string, unknown>): void {
    const now = Date.now();
    if (typeof row.id === 'string' && row.id) {
      this.recentUserHydratedAt.set(row.id, now);
    }
    if (typeof row.telegram_id === 'string' && row.telegram_id) {
      this.recentTgHydratedAt.set(row.telegram_id, now);
    }
  }

  private async batchHydrateUsersByIds(userIds: Iterable<string>): Promise<void> {
    if (!this.pool) return;
    const uniqueIds = Array.from(new Set(userIds)).filter((id) => typeof id === 'string' && id.length > 0);
    if (uniqueIds.length === 0) return;
    const placeholders = uniqueIds.map((_, i) => `$${i + 1}`).join(', ');
    const uRes = await this.pool.query<Record<string, unknown>>(
      `SELECT * FROM "users" WHERE "id" IN (${placeholders})`,
      uniqueIds
    );
    if (uRes.rows.length > 0) {
      this.upsertPgRowsIntoLocalSqlite('users', uRes.rows);
      for (const r of uRes.rows) this.markUserHydrated(r);
    }
  }

  public async hydrateSessionByHash(tokenHash: string): Promise<boolean> {
    if (!this.isEnabled() || !this.pool || !tokenHash) return false;
    try {
      await this.flushBeforeHydrate();
      const sessRes = await this.pool.query<Record<string, unknown>>(
        'SELECT * FROM "sessions" WHERE "token_hash" = $1 LIMIT 1',
        [tokenHash]
      );
      const sessRow = sessRes.rows[0];
      if (!sessRow) return false;
      const expiresAt = Number(sessRow.expires_at ?? 0);
      if (!Number.isFinite(expiresAt) || expiresAt <= Date.now()) return false;
      const userId = typeof sessRow.user_id === 'string' ? sessRow.user_id : '';
      if (!userId) return false;
      const userRes = await this.pool.query<Record<string, unknown>>(
        'SELECT * FROM "users" WHERE "id" = $1 LIMIT 1',
        [userId]
      );
      if (userRes.rows.length === 0) return false;
      this.upsertPgRowsIntoLocalSqlite('users', userRes.rows);
      this.markUserHydrated(userRes.rows[0]);
      this.upsertPgRowsIntoLocalSqlite('sessions', [sessRow]);
      return true;
    } catch {
      return false;
    }
  }

  public async hydrateUserById(userId: string, options?: { force?: boolean }): Promise<boolean> {
    if (!this.isEnabled() || !this.pool || !userId) return false;
    if (!options?.force && !this.hasPendingChangelog()) {
      const last = this.recentUserHydratedAt.get(userId);
      if (last && Date.now() - last < PostgresSyncRuntime.HYDRATE_TTL_MS) {
        return true;
      }
    }
    try {
      await this.flushBeforeHydrate();
      const userRes = await this.pool.query<Record<string, unknown>>(
        'SELECT * FROM "users" WHERE "id" = $1 LIMIT 1',
        [userId]
      );
      if (userRes.rows.length === 0) return false;
      this.upsertPgRowsIntoLocalSqlite('users', userRes.rows);
      this.markUserHydrated(userRes.rows[0]);
      return true;
    } catch {
      return false;
    }
  }

  public async hydrateSessionByUserAndPrefix(
    userId: string,
    tokenHashPrefix: string
  ): Promise<boolean> {
    if (!this.isEnabled() || !this.pool || !userId || !tokenHashPrefix) return false;
    if (!/^[0-9a-f]{16}$/i.test(tokenHashPrefix)) return false;
    try {
      await this.flushBeforeHydrate();
      const now = Date.now();
      const sessRes = await this.pool.query<Record<string, unknown>>(
        'SELECT * FROM "sessions" WHERE "user_id" = $1 AND "expires_at" > $2 AND "token_hash" LIKE $3 LIMIT 1',
        [userId, now, `${tokenHashPrefix}%`]
      );
      const sessRow = sessRes.rows[0];
      if (!sessRow) return false;
      const userRes = await this.pool.query<Record<string, unknown>>(
        'SELECT * FROM "users" WHERE "id" = $1 LIMIT 1',
        [userId]
      );
      if (userRes.rows.length === 0) return false;
      this.upsertPgRowsIntoLocalSqlite('users', userRes.rows);
      this.markUserHydrated(userRes.rows[0]);
      this.upsertPgRowsIntoLocalSqlite('sessions', [sessRow]);
      return true;
    } catch {
      return false;
    }
  }

  public async hydrateUserByTelegramId(
    telegramId: string,
    options?: { force?: boolean }
  ): Promise<boolean> {
    if (!this.isEnabled() || !this.pool || !telegramId) return false;
    if (!options?.force && !this.hasPendingChangelog()) {
      const last = this.recentTgHydratedAt.get(telegramId);
      if (last && Date.now() - last < PostgresSyncRuntime.HYDRATE_TTL_MS) {
        return true;
      }
    }
    try {
      await this.flushBeforeHydrate();
      const userRes = await this.pool.query<Record<string, unknown>>(
        'SELECT * FROM "users" WHERE "telegram_id" = $1 LIMIT 1',
        [telegramId]
      );
      if (userRes.rows.length === 0) return false;
      this.upsertPgRowsIntoLocalSqlite('users', userRes.rows);
      this.markUserHydrated(userRes.rows[0]);
      return true;
    } catch {
      return false;
    }
  }

  private async hydrateBattleRow(bRow: Record<string, unknown>): Promise<boolean> {
    const battleId = typeof bRow.id === 'string' ? bRow.id : '';
    if (!this.pool || !battleId) return false;

    const [giftsRes, viewersRes] = await Promise.all([
      this.pool.query<Record<string, unknown>>(
        'SELECT * FROM "battle_gifts" WHERE "battle_id" = $1',
        [battleId]
      ),
      this.pool.query<Record<string, unknown>>(
        'SELECT * FROM "battle_viewers" WHERE "battle_id" = $1',
        [battleId]
      ),
    ]);

    const userIds = new Set<string>();
    if (typeof bRow.player1_id === 'string') userIds.add(bRow.player1_id);
    if (typeof bRow.player2_id === 'string') userIds.add(bRow.player2_id);
    for (const g of giftsRes.rows) {
      if (typeof g.sender_id === 'string') userIds.add(g.sender_id);
      if (typeof g.receiver_id === 'string') userIds.add(g.receiver_id);
    }

    await this.batchHydrateUsersByIds(userIds);

    this.upsertPgRowsIntoLocalSqlite('battles', [bRow]);
    if (giftsRes.rows.length > 0) {
      this.upsertPgRowsIntoLocalSqlite('battle_gifts', giftsRes.rows);
    }
    if (viewersRes.rows.length > 0) {
      this.upsertPgRowsIntoLocalSqlite('battle_viewers', viewersRes.rows);
    }
    return true;
  }

  public async hydrateBattleById(battleId: string): Promise<boolean> {
    if (!this.isEnabled() || !this.pool || !battleId) return false;
    try {
      await this.flushBeforeHydrate();
      const bRes = await this.pool.query<Record<string, unknown>>(
        'SELECT * FROM "battles" WHERE "id" = $1 LIMIT 1',
        [battleId]
      );
      const bRow = bRes.rows[0];
      if (!bRow) return false;
      return this.hydrateBattleRow(bRow);
    } catch {
      return false;
    }
  }

  public async hydrateBattleByInviteToken(inviteToken: string): Promise<boolean> {
    const cleanToken = (inviteToken || '').trim();
    if (!this.isEnabled() || !this.pool || !cleanToken) return false;
    try {
      await this.flushBeforeHydrate();
      const bRes = await this.pool.query<Record<string, unknown>>(
        'SELECT * FROM "battles" WHERE "invite_token" = $1 LIMIT 1',
        [cleanToken]
      );
      const bRow = bRes.rows[0];
      if (!bRow) return false;
      return this.hydrateBattleRow(bRow);
    } catch {
      return false;
    }
  }

  public async hydrateActiveBattleForUser(userId: string): Promise<boolean> {
    if (!this.isEnabled() || !this.pool || !userId) return false;
    try {
      await this.flushBeforeHydrate();
      const bRes = await this.pool.query<{ id: string }>(
        `SELECT "id" FROM "battles"
         WHERE ("player1_id" = $1 OR "player2_id" = $2)
           AND "status" IN ('WAITING','READY','COUNTDOWN','ACTIVE')
         ORDER BY "created_at" DESC LIMIT 1`,
        [userId, userId]
      );
      const battleId = bRes.rows[0]?.id;
      if (!battleId) return false;
      return this.hydrateBattleById(battleId);
    } catch {
      return false;
    }
  }

  public async hydrateFriendRequestById(requestId: string): Promise<boolean> {
    if (!this.isEnabled() || !this.pool || !requestId) return false;
    try {
      await this.flushBeforeHydrate();
      const frRes = await this.pool.query<Record<string, unknown>>(
        'SELECT * FROM "friend_requests" WHERE "id" = $1 LIMIT 1',
        [requestId]
      );
      const frRow = frRes.rows[0];
      if (!frRow) return false;

      const userIds = new Set<string>();
      if (typeof frRow.sender_id === 'string') userIds.add(frRow.sender_id);
      if (typeof frRow.recipient_id === 'string') userIds.add(frRow.recipient_id);

      const shipPromise =
        typeof frRow.pair_low === 'string' && typeof frRow.pair_high === 'string'
          ? this.pool.query<Record<string, unknown>>(
              'SELECT * FROM "friendships" WHERE "user_a" = $1 AND "user_b" = $2 LIMIT 1',
              [frRow.pair_low, frRow.pair_high]
            )
          : Promise.resolve(null);

      const [, shipRes] = await Promise.all([
        this.batchHydrateUsersByIds(userIds),
        shipPromise,
      ]);

      this.upsertPgRowsIntoLocalSqlite('friend_requests', [frRow]);
      if (shipRes && shipRes.rows.length > 0) {
        this.upsertPgRowsIntoLocalSqlite('friendships', shipRes.rows);
      }
      return true;
    } catch {
      return false;
    }
  }

  public async hydrateUserFriends(userId: string): Promise<boolean> {
    if (!this.isEnabled() || !this.pool || !userId) return false;
    try {
      await this.flushBeforeHydrate();
      const [shipRes, reqRes] = await Promise.all([
        this.pool.query<Record<string, unknown>>(
          'SELECT * FROM "friendships" WHERE "user_a" = $1 OR "user_b" = $2',
          [userId, userId]
        ),
        this.pool.query<Record<string, unknown>>(
          'SELECT * FROM "friend_requests" WHERE "sender_id" = $1 OR "recipient_id" = $2',
          [userId, userId]
        ),
      ]);

      const userIds = new Set<string>();
      for (const s of shipRes.rows) {
        if (typeof s.user_a === 'string' && s.user_a !== userId) userIds.add(s.user_a);
        if (typeof s.user_b === 'string' && s.user_b !== userId) userIds.add(s.user_b);
      }
      for (const r of reqRes.rows) {
        if (typeof r.sender_id === 'string' && r.sender_id !== userId) userIds.add(r.sender_id);
        if (typeof r.recipient_id === 'string' && r.recipient_id !== userId) userIds.add(r.recipient_id);
      }

      await this.batchHydrateUsersByIds(userIds);

      if (shipRes.rows.length > 0) {
        this.upsertPgRowsIntoLocalSqlite('friendships', shipRes.rows);
      }
      if (reqRes.rows.length > 0) {
        this.upsertPgRowsIntoLocalSqlite('friend_requests', reqRes.rows);
      }
      return true;
    } catch {
      return false;
    }
  }

  public async stopAndFlush(): Promise<void> {
    if (this.flushTimer) {
      clearInterval(this.flushTimer);
      this.flushTimer = null;
    }
    try {
      await this.flushNow();
    } catch (err) {
      console.warn('[PG SYNC WARNING] Final shutdown flush failed:', err instanceof Error ? err.message : err);
    }
    if (this.pool) {
      try {
        await this.pool.end();
      } catch {
        // Ignore pool close error on exit
      }
      this.pool = null;
    }
    this.initialized = false;
  }

  public async checkHealth(): Promise<PostgresHealthStatus> {
    const started = Date.now();
    if (!this.initialized || !this.pool) {
      return {
        ok: false,
        dbMode: 'postgres',
        target: this.targetLabel,
        database: null,
        tablesCount: 0,
        missingTables: [...REQUIRED_PRODUCTION_TABLES],
        usersCount: null,
        latencyMs: Date.now() - started,
        error: 'PostgreSQL ulanishi faol emas.',
      };
    }

    try {
      const pingRes = await this.pool.query<{ alive: number; db_name: string }>(
        'SELECT 1::int AS alive, current_database() AS db_name'
      );
      const dbName = pingRes.rows[0]?.db_name ?? 'postgres';

      const tablesRes = await this.pool.query<{ table_name: string }>(
        `SELECT table_name FROM information_schema.tables WHERE table_schema = current_schema()`
      );
      const tableSet = new Set(tablesRes.rows.map((r) => r.table_name));
      const missingTables = REQUIRED_PRODUCTION_TABLES.filter((t) => !tableSet.has(t));

      const countRes = await this.pool.query<{ c: string | number }>('SELECT COUNT(*)::int AS c FROM "users"');
      const usersCount = Number(countRes.rows[0]?.c ?? 0);

      if (missingTables.length > 0) {
        return {
          ok: false,
          dbMode: 'postgres',
          target: this.targetLabel,
          database: dbName,
          tablesCount: tableSet.size,
          missingTables,
          usersCount,
          latencyMs: Date.now() - started,
          error: `PostgreSQL bazasida yetishmayotgan jadvallar: ${missingTables.join(', ')}`,
        };
      }

      return {
        ok: true,
        dbMode: 'postgres',
        target: this.targetLabel,
        database: dbName,
        tablesCount: tableSet.size,
        missingTables: [],
        usersCount,
        latencyMs: Date.now() - started,
      };
    } catch (err) {
      return {
        ok: false,
        dbMode: 'postgres',
        target: this.targetLabel,
        database: null,
        tablesCount: 0,
        missingTables: [],
        usersCount: null,
        latencyMs: Date.now() - started,
        error: err instanceof Error ? err.message : 'PostgreSQL health check failed',
      };
    }
  }
}

export const pgSyncRuntime = new PostgresSyncRuntime();

export async function initPostgresSync(
  sqliteDb: Database.Database,
  dbFilePath: string,
  options?: { pgPoolOverride?: PgPoolLike; connectionStringOverride?: string | null; pollIntervalMs?: number }
): Promise<PostgresSyncInitResult> {
  return pgSyncRuntime.init(sqliteDb, dbFilePath, options);
}

export function isPostgresSyncActive(): boolean {
  return pgSyncRuntime.isEnabled();
}

export async function hydrateSessionByHashFromPg(tokenHash: string): Promise<boolean> {
  return pgSyncRuntime.hydrateSessionByHash(tokenHash);
}

export async function hydrateSessionByUserAndPrefixFromPg(
  userId: string,
  tokenHashPrefix: string
): Promise<boolean> {
  return pgSyncRuntime.hydrateSessionByUserAndPrefix(userId, tokenHashPrefix);
}

export async function hydrateUserByIdFromPg(
  userId: string,
  options?: { force?: boolean }
): Promise<boolean> {
  return pgSyncRuntime.hydrateUserById(userId, options);
}

export async function hydrateUserByTelegramIdFromPg(
  telegramId: string,
  options?: { force?: boolean }
): Promise<boolean> {
  return pgSyncRuntime.hydrateUserByTelegramId(telegramId, options);
}

export async function hydrateBattleByIdFromPg(battleId: string): Promise<boolean> {
  return pgSyncRuntime.hydrateBattleById(battleId);
}

export async function hydrateBattleByInviteTokenFromPg(inviteToken: string): Promise<boolean> {
  return pgSyncRuntime.hydrateBattleByInviteToken(inviteToken);
}

export async function hydrateActiveBattleForUserFromPg(userId: string): Promise<boolean> {
  return pgSyncRuntime.hydrateActiveBattleForUser(userId);
}

export async function hydrateFriendRequestByIdFromPg(requestId: string): Promise<boolean> {
  return pgSyncRuntime.hydrateFriendRequestById(requestId);
}

export async function hydrateUserFriendsFromPg(userId: string): Promise<boolean> {
  return pgSyncRuntime.hydrateUserFriends(userId);
}

export async function checkPostgresHealth(): Promise<PostgresHealthStatus> {
  return pgSyncRuntime.checkHealth();
}

export async function flushPgChangesNow(): Promise<number> {
  return pgSyncRuntime.flushNow();
}

export function schedulePgFlush(): void {
  pgSyncRuntime.scheduleFlush();
}

export async function stopAndFlushPostgresSync(): Promise<void> {
  return pgSyncRuntime.stopAndFlush();
}
