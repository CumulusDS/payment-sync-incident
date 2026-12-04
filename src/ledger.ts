import type { PaymentDatabase } from './db.js';
import type { WebhookPayload } from './types.js';

/**
 * Records a ledger entry for a processed webhook event.
 * Positive amounts represent customer charges; negative amounts represent refunds/credits.
 */
export function applyLedgerMutation(db: PaymentDatabase, payload: WebhookPayload): number | null {
  switch (payload.event_type) {
    case 'SETTLED':
      return db.insertLedgerEntry({
        payment_id: payload.payment_id,
        account_id: payload.account_id,
        event_id: payload.event_id,
        entry_type: 'CHARGE',
        amount_cents: payload.amount_cents,
      });

    case 'PARTIAL_REFUND':
      return db.insertLedgerEntry({
        payment_id: payload.payment_id,
        account_id: payload.account_id,
        event_id: payload.event_id,
        entry_type: 'REFUND',
        amount_cents: -payload.amount_cents,
      });

    case 'REFUND_ADJUSTMENT':
      return db.insertLedgerEntry({
        payment_id: payload.payment_id,
        account_id: payload.account_id,
        event_id: payload.event_id,
        entry_type: 'ADJUSTMENT',
        amount_cents: -payload.amount_cents,
      });

    case 'AUTHORIZED':
    case 'CLOSED_DISPUTE':
      return null;
  }
}
