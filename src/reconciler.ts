import type { PaymentDatabase } from './db.js';

export interface ReconciliationResult {
  newlyProcessedRows: number;
  lastReconciledId: number;
  reconciledTotalCents: number;
  liveLedgerTotalCents: number;
  driftCents: number;
}

/**
 * Nightly / periodic Finance reconciliation job.
 *
 * IMPORTANT CONTRACT:
 * Tracks a high-water mark (`last_reconciled_id`) and reads only newly appended
 * rows (`WHERE id > ?`). Assumes `ledger_entries` is strictly APPEND-ONLY.
 * Any in-place UPDATE or DELETE of previously reconciled rows will cause
 * `reconciledTotalCents` to silently diverge from `liveLedgerTotalCents`.
 */
export function runIncrementalReconciliation(db: PaymentDatabase): ReconciliationResult {
  const state = db.sqlite
    .prepare('SELECT last_reconciled_id, reconciled_total_cents FROM reconciler_state WHERE id = 1')
    .get() as { last_reconciled_id: number; reconciled_total_cents: number };

  const newRows = db.sqlite
    .prepare(
      'SELECT id, amount_cents FROM ledger_entries WHERE id > ? ORDER BY id ASC',
    )
    .all(state.last_reconciled_id) as Array<{ id: number; amount_cents: number }>;

  let newLastId = state.last_reconciled_id;
  let deltaCents = 0;

  for (const row of newRows) {
    deltaCents += row.amount_cents;
    if (row.id > newLastId) {
      newLastId = row.id;
    }
  }

  const updatedTotal = state.reconciled_total_cents + deltaCents;

  db.sqlite
    .prepare(
      'UPDATE reconciler_state SET last_reconciled_id = ?, reconciled_total_cents = ? WHERE id = 1',
    )
    .run(newLastId, updatedTotal);

  const liveLedgerTotalCents = db.getLedgerTotalCents();

  return {
    newlyProcessedRows: newRows.length,
    lastReconciledId: newLastId,
    reconciledTotalCents: updatedTotal,
    liveLedgerTotalCents,
    driftCents: liveLedgerTotalCents - updatedTotal,
  };
}
