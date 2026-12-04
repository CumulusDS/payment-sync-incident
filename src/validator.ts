import type { WebhookEventType, WebhookPayload } from './types.js';

const ALLOWED_EVENT_TYPES: ReadonlyArray<WebhookEventType> = [
  'AUTHORIZED',
  'SETTLED',
  'PARTIAL_REFUND',
  'REFUND_ADJUSTMENT',
  'CLOSED_DISPUTE',
];

const SUPPORTED_CURRENCIES = ['USD', 'EUR', 'GBP', 'CAD'];

export interface ValidationResult {
  ok: boolean;
  errors: string[];
  payload?: WebhookPayload;
}

/**
 * Legacy hand-rolled payload validator.
 * TODO(tech-debt): replace with zod or ajv eventually; deep-clone is a bit verbose
 * but functionally verified against v2 processor webhook specs.
 */
export function validateWebhookPayload(raw: unknown): ValidationResult {
  const errors: string[] = [];

  if (raw === null || typeof raw !== 'object' || Array.isArray(raw)) {
    return { ok: false, errors: ['Payload must be a JSON object'] };
  }

  // Defensive clone to avoid mutating Express req.body downstream
  let copy: Record<string, unknown>;
  try {
    copy = JSON.parse(JSON.stringify(raw)) as Record<string, unknown>;
  } catch {
    return { ok: false, errors: ['Payload could not be serialized'] };
  }

  const requiredStrings = ['event_id', 'payment_id', 'account_id', 'currency', 'updated_at'];
  for (const field of requiredStrings) {
    const val = copy[field];
    if (typeof val !== 'string' || val.trim().length === 0) {
      errors.push(`Field "${field}" must be a non-empty string`);
    }
  }

  if (
    typeof copy.event_type !== 'string' ||
    !ALLOWED_EVENT_TYPES.includes(copy.event_type as WebhookEventType)
  ) {
    errors.push(`Unsupported event_type: ${String(copy.event_type)}`);
  }

  if (
    typeof copy.amount_cents !== 'number' ||
    !Number.isInteger(copy.amount_cents) ||
    copy.amount_cents < 0
  ) {
    errors.push('Field "amount_cents" must be a non-negative integer');
  }

  if (
    typeof copy.currency === 'string' &&
    !SUPPORTED_CURRENCIES.includes(copy.currency.toUpperCase())
  ) {
    errors.push(`Unsupported currency: ${copy.currency}`);
  }

  if (typeof copy.updated_at === 'string') {
    const parsed = Date.parse(copy.updated_at);
    if (Number.isNaN(parsed)) {
      errors.push('Field "updated_at" must be a valid ISO-8601 timestamp');
    }
  }

  if (errors.length > 0) {
    return { ok: false, errors };
  }

  return {
    ok: true,
    errors: [],
    payload: {
      event_id: (copy.event_id as string).trim(),
      payment_id: (copy.payment_id as string).trim(),
      account_id: (copy.account_id as string).trim(),
      event_type: copy.event_type as WebhookEventType,
      amount_cents: copy.amount_cents as number,
      currency: (copy.currency as string).toUpperCase(),
      updated_at: copy.updated_at as string,
    },
  };
}
