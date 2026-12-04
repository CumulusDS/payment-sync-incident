import Database from 'better-sqlite3';
import type {
  LedgerEntry,
  PaymentRecord,
  PaymentStatus,
  WebhookEventRecord,
  WebhookEventType,
} from './types.js';

export class PaymentDatabase {
  public readonly sqlite: Database.Database;

  constructor(filename: string = ':memory:') {
    this.sqlite = new Database(filename);
    this.initSchema();
  }

  private initSchema(): void {
    this.sqlite.exec(`
      CREATE TABLE IF NOT EXISTS payments (
        payment_id TEXT PRIMARY KEY,
        account_id TEXT NOT NULL,
        status TEXT NOT NULL,
        amount_cents INTEGER NOT NULL,
        currency TEXT NOT NULL DEFAULT 'USD',
        updated_at TEXT NOT NULL
      );

      CREATE TABLE IF NOT EXISTS webhook_events (
        id INTEGER PRIMARY KEY AUTOINCREMENT,
        event_id TEXT NOT NULL,
        payment_id TEXT NOT NULL,
        event_type TEXT NOT NULL,
        amount_cents INTEGER NOT NULL,
        updated_at TEXT NOT NULL,
        status TEXT NOT NULL,
        received_at TEXT NOT NULL
      );

      CREATE INDEX IF NOT EXISTS idx_webhook_events_event_id
        ON webhook_events(event_id);

      CREATE TABLE IF NOT EXISTS ledger_entries (
        id INTEGER PRIMARY KEY AUTOINCREMENT,
        payment_id TEXT NOT NULL,
        account_id TEXT NOT NULL,
        event_id TEXT NOT NULL,
        entry_type TEXT NOT NULL,
        amount_cents INTEGER NOT NULL,
        created_at TEXT NOT NULL
      );

      CREATE INDEX IF NOT EXISTS idx_ledger_entries_account_id
        ON ledger_entries(account_id);

      CREATE TABLE IF NOT EXISTS reconciler_state (
        id INTEGER PRIMARY KEY CHECK (id = 1),
        last_reconciled_id INTEGER NOT NULL DEFAULT 0,
        reconciled_total_cents INTEGER NOT NULL DEFAULT 0
      );

      INSERT OR IGNORE INTO reconciler_state (id, last_reconciled_id, reconciled_total_cents)
      VALUES (1, 0, 0);
    `);
  }

  getPayment(paymentId: string): PaymentRecord | undefined {
    const stmt = this.sqlite.prepare(
      'SELECT payment_id, account_id, status, amount_cents, currency, updated_at FROM payments WHERE payment_id = ?',
    );
    return stmt.get(paymentId) as PaymentRecord | undefined;
  }

  upsertPayment(record: PaymentRecord): void {
    const stmt = this.sqlite.prepare(`
      INSERT INTO payments (payment_id, account_id, status, amount_cents, currency, updated_at)
      VALUES (@payment_id, @account_id, @status, @amount_cents, @currency, @updated_at)
      ON CONFLICT(payment_id) DO UPDATE SET
        status = excluded.status,
        updated_at = excluded.updated_at
    `);
    stmt.run(record);
  }

  updatePaymentStatus(paymentId: string, status: PaymentStatus, updatedAt: string): void {
    const stmt = this.sqlite.prepare(
      'UPDATE payments SET status = ?, updated_at = ? WHERE payment_id = ?',
    );
    stmt.run(status, updatedAt, paymentId);
  }

  findProcessedEvent(eventId: string): WebhookEventRecord | undefined {
    const stmt = this.sqlite.prepare(`
      SELECT id, event_id, payment_id, event_type, amount_cents, updated_at, status, received_at
      FROM webhook_events
      WHERE event_id = ? AND status = 'PROCESSED'
      ORDER BY id DESC
      LIMIT 1
    `);
    return stmt.get(eventId) as WebhookEventRecord | undefined;
  }

  insertWebhookEvent(params: {
    event_id: string;
    payment_id: string;
    event_type: WebhookEventType;
    amount_cents: number;
    updated_at: string;
    status: 'PROCESSED' | 'FAILED';
  }): void {
    const stmt = this.sqlite.prepare(`
      INSERT INTO webhook_events (
        event_id, payment_id, event_type, amount_cents, updated_at, status, received_at
      ) VALUES (?, ?, ?, ?, ?, ?, ?)
    `);
    stmt.run(
      params.event_id,
      params.payment_id,
      params.event_type,
      params.amount_cents,
      params.updated_at,
      params.status,
      new Date().toISOString(),
    );
  }

  insertLedgerEntry(params: {
    payment_id: string;
    account_id: string;
    event_id: string;
    entry_type: 'CHARGE' | 'REFUND' | 'ADJUSTMENT';
    amount_cents: number;
  }): number {
    const stmt = this.sqlite.prepare(`
      INSERT INTO ledger_entries (
        payment_id, account_id, event_id, entry_type, amount_cents, created_at
      ) VALUES (?, ?, ?, ?, ?, ?)
    `);
    const info = stmt.run(
      params.payment_id,
      params.account_id,
      params.event_id,
      params.entry_type,
      params.amount_cents,
      new Date().toISOString(),
    );
    return Number(info.lastInsertRowid);
  }

  getAllLedgerEntries(): LedgerEntry[] {
    const stmt = this.sqlite.prepare(
      'SELECT id, payment_id, account_id, event_id, entry_type, amount_cents, created_at FROM ledger_entries ORDER BY id ASC',
    );
    return stmt.all() as LedgerEntry[];
  }

  getLedgerTotalCents(): number {
    const row = this.sqlite
      .prepare('SELECT COALESCE(SUM(amount_cents), 0) AS total FROM ledger_entries')
      .get() as { total: number };
    return row.total;
  }

  getAccountBalanceCents(accountId: string): number {
    const row = this.sqlite
      .prepare(
        'SELECT COALESCE(SUM(amount_cents), 0) AS total FROM ledger_entries WHERE account_id = ?',
      )
      .get(accountId) as { total: number };
    return row.total;
  }

  close(): void {
    this.sqlite.close();
  }
}
