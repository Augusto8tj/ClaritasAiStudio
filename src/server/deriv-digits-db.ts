import fs from 'node:fs';
import { createRequire } from 'node:module';
import path from 'node:path';
import type { DatabaseSync as NodeDatabaseSync } from 'node:sqlite';
import {
  DEFAULT_SERVER_DAILY_LOSS_LIMIT_USD,
  DEFAULT_SERVER_MAX_STAKE_USD,
  getUtcDayKey,
  type DailyRiskSummary,
  type ServerPolicyState,
  type ValidatedOrderIntent,
} from './deriv-digits-policy';

function openSqliteDatabase(location: string): NodeDatabaseSync {
  const builtin = (
    process as unknown as {
      getBuiltinModule?: (id: string) => { DatabaseSync?: new (loc: string) => NodeDatabaseSync };
    }
  ).getBuiltinModule?.('node:sqlite');
  if (builtin?.DatabaseSync) {
    return new builtin.DatabaseSync(location);
  }
  const req = createRequire(path.resolve(process.cwd(), 'package.json'));
  const mod = req('node:' + 'sqlite') as {
    DatabaseSync: new (loc: string) => NodeDatabaseSync;
  };
  return new mod.DatabaseSync(location);
}

export type LedgerIntentStatus =
  | 'pending'
  | 'won'
  | 'lost'
  | 'rejected'
  | 'unknown';

export interface StoredOrderIntentRecord {
  idempotencyKey: string;
  accountType: 'demo' | 'real';
  symbol: string;
  contractType: string;
  barrier: number | null;
  stakeUsd: number;
  durationTicks: number;
  strategy: string | null;
  initiator: string;
  status: LedgerIntentStatus;
  contractId: number | null;
  profitUsd: number | null;
  exitDigit: number | null;
  rejectionReason: string | null;
  dayKey: string;
  createdAtMs: number;
  updatedAtMs: number;
}

export interface AuditEventRecord {
  id: number;
  eventType: string;
  accountType: string | null;
  detail: string;
  createdAtMs: number;
}

const DATA_BASE_DIR = path.resolve(process.cwd(), '.data');
const DEFAULT_DB_FILE = path.resolve(DATA_BASE_DIR, 'deriv-digits-ledger.sqlite');

export class DerivDigitsLedgerDb {
  private readonly db: NodeDatabaseSync;

  constructor(dbPath: string = DEFAULT_DB_FILE) {
    if (dbPath !== ':memory:') {
      const resolved = path.resolve(dbPath);
      if (!resolved.startsWith(DATA_BASE_DIR + path.sep) && resolved !== DEFAULT_DB_FILE) {
        throw new Error('Caminho do banco de dados fora do diretório confinado (.data).');
      }
      fs.mkdirSync(path.dirname(resolved), { recursive: true });
      this.db = openSqliteDatabase(resolved);
    } else {
      this.db = openSqliteDatabase(':memory:');
    }

    this.initializeSchema();
  }

  private initializeSchema(): void {
    this.db.exec(`
      PRAGMA journal_mode = WAL;

      CREATE TABLE IF NOT EXISTS digits_auth_config (
        id INTEGER PRIMARY KEY CHECK (id = 1),
        passcode_hash TEXT NOT NULL,
        created_at_ms INTEGER NOT NULL
      );

      CREATE TABLE IF NOT EXISTS digits_server_policy (
        id INTEGER PRIMARY KEY CHECK (id = 1),
        kill_switch_active INTEGER NOT NULL DEFAULT 0,
        kill_switch_reason TEXT,
        max_stake_usd REAL NOT NULL,
        daily_loss_limit_usd REAL NOT NULL,
        updated_at_ms INTEGER NOT NULL
      );

      CREATE TABLE IF NOT EXISTS digits_order_intents (
        idempotency_key TEXT PRIMARY KEY,
        account_type TEXT NOT NULL,
        symbol TEXT NOT NULL,
        contract_type TEXT NOT NULL,
        barrier INTEGER,
        stake_usd REAL NOT NULL,
        duration_ticks INTEGER NOT NULL,
        strategy TEXT,
        initiator TEXT NOT NULL,
        status TEXT NOT NULL,
        contract_id INTEGER,
        profit_usd REAL,
        exit_digit INTEGER,
        rejection_reason TEXT,
        day_key TEXT NOT NULL,
        created_at_ms INTEGER NOT NULL,
        updated_at_ms INTEGER NOT NULL
      );

      CREATE INDEX IF NOT EXISTS idx_digits_intents_day_acc
        ON digits_order_intents (day_key, account_type, status);

      CREATE INDEX IF NOT EXISTS idx_digits_intents_created
        ON digits_order_intents (created_at_ms DESC);

      CREATE TABLE IF NOT EXISTS digits_audit_events (
        id INTEGER PRIMARY KEY AUTOINCREMENT,
        event_type TEXT NOT NULL,
        account_type TEXT,
        detail TEXT NOT NULL,
        created_at_ms INTEGER NOT NULL
      );
    `);

    const now = Date.now();
    this.db
      .prepare(
        `INSERT OR IGNORE INTO digits_server_policy
         (id, kill_switch_active, kill_switch_reason, max_stake_usd, daily_loss_limit_usd, updated_at_ms)
         VALUES (1, 0, NULL, ?, ?, ?)`
      )
      .run(DEFAULT_SERVER_MAX_STAKE_USD, DEFAULT_SERVER_DAILY_LOSS_LIMIT_USD, now);
  }

  close(): void {
    this.db.close();
  }

  // --- Auth passcode claim (scrypt hash persisted atomically) ---
  getStoredPasscodeHash(): string | null {
    const row = this.db
      .prepare('SELECT passcode_hash FROM digits_auth_config WHERE id = 1')
      .get() as { passcode_hash?: string } | undefined;
    return typeof row?.passcode_hash === 'string' ? row.passcode_hash : null;
  }

  claimOperatorPasscodeHashAtomic(passcodeHash: string): boolean {
    const result = this.db
      .prepare(
        `INSERT OR IGNORE INTO digits_auth_config (id, passcode_hash, created_at_ms)
         VALUES (1, ?, ?)`
      )
      .run(passcodeHash, Date.now());
    return Number(result.changes) > 0;
  }

  // --- Server Policy & Kill Switch ---
  getServerPolicy(): ServerPolicyState {
    const row = this.db
      .prepare(
        `SELECT kill_switch_active, kill_switch_reason, max_stake_usd, daily_loss_limit_usd, updated_at_ms
         FROM digits_server_policy WHERE id = 1`
      )
      .get() as Record<string, any> | undefined;

    if (!row) {
      return {
        killSwitchActive: false,
        killSwitchReason: null,
        maxStakeUsd: DEFAULT_SERVER_MAX_STAKE_USD,
        dailyLossLimitUsd: DEFAULT_SERVER_DAILY_LOSS_LIMIT_USD,
        updatedAtMs: Date.now(),
      };
    }

    return {
      killSwitchActive: Number(row.kill_switch_active) === 1,
      killSwitchReason: typeof row.kill_switch_reason === 'string' ? row.kill_switch_reason : null,
      maxStakeUsd: Number(row.max_stake_usd),
      dailyLossLimitUsd: Number(row.daily_loss_limit_usd),
      updatedAtMs: Number(row.updated_at_ms),
    };
  }

  setKillSwitchState(active: boolean, reason?: string): ServerPolicyState {
    const now = Date.now();
    const cleanReason = active ? (reason?.trim() || 'Parada acionada pelo operador.') : null;
    this.db
      .prepare(
        `UPDATE digits_server_policy
         SET kill_switch_active = ?, kill_switch_reason = ?, updated_at_ms = ?
         WHERE id = 1`
      )
      .run(active ? 1 : 0, cleanReason, now);

    this.appendAuditEvent(
      active ? 'KILL_SWITCH_ON' : 'KILL_SWITCH_OFF',
      null,
      cleanReason || 'Botão de parada desarmado pelo operador.'
    );

    return this.getServerPolicy();
  }

  updateServerPolicy(patch: {
    maxStakeUsd?: number;
    dailyLossLimitUsd?: number;
  }): ServerPolicyState {
    const current = this.getServerPolicy();
    const nextMaxStake =
      typeof patch.maxStakeUsd === 'number' && Number.isFinite(patch.maxStakeUsd)
        ? Math.round(patch.maxStakeUsd * 100) / 100
        : current.maxStakeUsd;
    const nextDailyLoss =
      typeof patch.dailyLossLimitUsd === 'number' && Number.isFinite(patch.dailyLossLimitUsd)
        ? Math.round(patch.dailyLossLimitUsd * 100) / 100
        : current.dailyLossLimitUsd;
    const now = Date.now();

    this.db
      .prepare(
        `UPDATE digits_server_policy
         SET max_stake_usd = ?, daily_loss_limit_usd = ?, updated_at_ms = ?
         WHERE id = 1`
      )
      .run(nextMaxStake, nextDailyLoss, now);

    this.appendAuditEvent(
      'POLICY_UPDATED',
      null,
      `Limites atualizados: maxStake=$${nextMaxStake.toFixed(2)}, dailyLossLimit=$${nextDailyLoss.toFixed(2)}`
    );

    return this.getServerPolicy();
  }

  // --- Idempotent Order Intents ---
  private mapIntentRow(row: Record<string, any>): StoredOrderIntentRecord {
    return {
      idempotencyKey: String(row.idempotency_key),
      accountType: row.account_type === 'real' ? 'real' : 'demo',
      symbol: String(row.symbol),
      contractType: String(row.contract_type),
      barrier: row.barrier === null || row.barrier === undefined ? null : Number(row.barrier),
      stakeUsd: Number(row.stake_usd),
      durationTicks: Number(row.duration_ticks),
      strategy: typeof row.strategy === 'string' ? row.strategy : null,
      initiator: String(row.initiator),
      status: String(row.status) as LedgerIntentStatus,
      contractId:
        row.contract_id === null || row.contract_id === undefined ? null : Number(row.contract_id),
      profitUsd:
        row.profit_usd === null || row.profit_usd === undefined ? null : Number(row.profit_usd),
      exitDigit:
        row.exit_digit === null || row.exit_digit === undefined ? null : Number(row.exit_digit),
      rejectionReason:
        typeof row.rejection_reason === 'string' ? row.rejection_reason : null,
      dayKey: String(row.day_key),
      createdAtMs: Number(row.created_at_ms),
      updatedAtMs: Number(row.updated_at_ms),
    };
  }

  getIntentByIdempotencyKey(idempotencyKey: string): StoredOrderIntentRecord | null {
    const row = this.db
      .prepare('SELECT * FROM digits_order_intents WHERE idempotency_key = ?')
      .get(idempotencyKey) as Record<string, any> | undefined;
    return row ? this.mapIntentRow(row) : null;
  }

  insertIntentIfAbsent(
    intent: ValidatedOrderIntent,
    initialStatus: LedgerIntentStatus = 'pending',
    rejectionReason: string | null = null,
    nowMs: number = Date.now()
  ): { inserted: boolean; record: StoredOrderIntentRecord } {
    const dayKey = getUtcDayKey(nowMs);
    const roundedStake = Math.round(intent.stakeUsd * 100) / 100;

    const res = this.db
      .prepare(
        `INSERT OR IGNORE INTO digits_order_intents (
          idempotency_key, account_type, symbol, contract_type, barrier,
          stake_usd, duration_ticks, strategy, initiator, status,
          contract_id, profit_usd, exit_digit, rejection_reason,
          day_key, created_at_ms, updated_at_ms
        ) VALUES (?, ?, ?, ?, ?, ?, ?, ?, ?, ?, NULL, NULL, NULL, ?, ?, ?, ?)`
      )
      .run(
        intent.idempotencyKey,
        intent.accountType,
        intent.symbol,
        intent.contractType,
        intent.barrier ?? null,
        roundedStake,
        intent.durationTicks,
        intent.strategy ?? null,
        intent.initiator,
        initialStatus,
        rejectionReason,
        dayKey,
        nowMs,
        nowMs
      );

    const record = this.getIntentByIdempotencyKey(intent.idempotencyKey)!;
    return { inserted: Number(res.changes) > 0, record };
  }

  finalizeIntent(params: {
    idempotencyKey: string;
    status: LedgerIntentStatus;
    contractId?: number | null;
    profitUsd?: number | null;
    exitDigit?: number | null;
    rejectionReason?: string | null;
  }): StoredOrderIntentRecord | null {
    const now = Date.now();
    this.db
      .prepare(
        `UPDATE digits_order_intents
         SET status = ?,
             contract_id = COALESCE(?, contract_id),
             profit_usd = COALESCE(?, profit_usd),
             exit_digit = COALESCE(?, exit_digit),
             rejection_reason = ?,
             updated_at_ms = ?
         WHERE idempotency_key = ?`
      )
      .run(
        params.status,
        params.contractId ?? null,
        params.profitUsd ?? null,
        params.exitDigit ?? null,
        params.rejectionReason ?? null,
        now,
        params.idempotencyKey
      );
    return this.getIntentByIdempotencyKey(params.idempotencyKey);
  }

  getTodayDailyRiskSummary(
    accountType: 'demo' | 'real',
    nowMs: number = Date.now()
  ): DailyRiskSummary {
    const dayKey = getUtcDayKey(nowMs);
    const settledRow = this.db
      .prepare(
        `SELECT COUNT(*) AS cnt, COALESCE(SUM(profit_usd), 0) AS total_pnl
         FROM digits_order_intents
         WHERE day_key = ? AND account_type = ? AND status IN ('won', 'lost')`
      )
      .get(dayKey, accountType) as { cnt?: number; total_pnl?: number } | undefined;

    const pendingRow = this.db
      .prepare(
        `SELECT COUNT(*) AS cnt, COALESCE(SUM(stake_usd), 0) AS pending_stake
         FROM digits_order_intents
         WHERE day_key = ? AND account_type = ? AND status IN ('pending', 'unknown')`
      )
      .get(dayKey, accountType) as { cnt?: number; pending_stake?: number } | undefined;

    return {
      dayKey,
      realizedPnlUsd: Number((Number(settledRow?.total_pnl ?? 0)).toFixed(2)),
      pendingExposureUsd: Number((Number(pendingRow?.pending_stake ?? 0)).toFixed(2)),
      settledCount: Number(settledRow?.cnt ?? 0),
      pendingCount: Number(pendingRow?.cnt ?? 0),
    };
  }

  listRecentIntents(
    accountType?: 'demo' | 'real',
    limit = 30
  ): StoredOrderIntentRecord[] {
    const safeLimit = Math.max(1, Math.min(200, Math.round(limit)));
    const rows = accountType
      ? (this.db
          .prepare(
            `SELECT * FROM digits_order_intents
             WHERE account_type = ?
             ORDER BY created_at_ms DESC
             LIMIT ?`
          )
          .all(accountType, safeLimit) as Record<string, any>[])
      : (this.db
          .prepare(
            `SELECT * FROM digits_order_intents
             ORDER BY created_at_ms DESC
             LIMIT ?`
          )
          .all(safeLimit) as Record<string, any>[]);
    return rows.map((r) => this.mapIntentRow(r));
  }

  appendAuditEvent(
    eventType: string,
    accountType: 'demo' | 'real' | null,
    detail: string
  ): void {
    this.db
      .prepare(
        `INSERT INTO digits_audit_events (event_type, account_type, detail, created_at_ms)
         VALUES (?, ?, ?, ?)`
      )
      .run(eventType, accountType, detail.slice(0, 500), Date.now());
  }

  listAuditEvents(limit = 30): AuditEventRecord[] {
    const safeLimit = Math.max(1, Math.min(100, Math.round(limit)));
    const rows = this.db
      .prepare(
        `SELECT id, event_type, account_type, detail, created_at_ms
         FROM digits_audit_events
         ORDER BY id DESC
         LIMIT ?`
      )
      .all(safeLimit) as Record<string, any>[];
    return rows.map((r) => ({
      id: Number(r.id),
      eventType: String(r.event_type),
      accountType: typeof r.account_type === 'string' ? r.account_type : null,
      detail: String(r.detail),
      createdAtMs: Number(r.created_at_ms),
    }));
  }
}

const globalForLedger = globalThis as unknown as {
  __derivDigitsLedgerDb?: DerivDigitsLedgerDb;
};

export function getDerivDigitsLedgerDb(): DerivDigitsLedgerDb {
  if (!globalForLedger.__derivDigitsLedgerDb) {
    globalForLedger.__derivDigitsLedgerDb = new DerivDigitsLedgerDb();
  }
  return globalForLedger.__derivDigitsLedgerDb;
}
