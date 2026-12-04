export type WebhookEventType =
  | 'AUTHORIZED'
  | 'SETTLED'
  | 'PARTIAL_REFUND'
  | 'REFUND_ADJUSTMENT'
  | 'CLOSED_DISPUTE';

export type PaymentStatus =
  | 'AUTHORIZED'
  | 'SETTLED'
  | 'PARTIAL_REFUND'
  | 'CLOSED_DISPUTE';

export interface WebhookPayload {
  event_id: string;
  payment_id: string;
  account_id: string;
  event_type: WebhookEventType;
  /** Positive integer amount in cents (e.g. 5000 = $50.00). For REFUND_ADJUSTMENT, the new total refund amount for this refund event. */
  amount_cents: number;
  currency: string;
  /** ISO-8601 timestamp from the payment processor */
  updated_at: string;
}

export interface PaymentRecord {
  payment_id: string;
  account_id: string;
  status: PaymentStatus;
  amount_cents: number;
  currency: string;
  updated_at: string;
}

export interface WebhookEventRecord {
  id: number;
  event_id: string;
  payment_id: string;
  event_type: WebhookEventType;
  amount_cents: number;
  updated_at: string;
  status: 'PROCESSED' | 'FAILED';
  received_at: string;
}

export interface LedgerEntry {
  id: number;
  payment_id: string;
  account_id: string;
  event_id: string;
  entry_type: 'CHARGE' | 'REFUND' | 'ADJUSTMENT';
  /** Signed cents: positive for charges, negative for refunds/credits */
  amount_cents: number;
  created_at: string;
}
