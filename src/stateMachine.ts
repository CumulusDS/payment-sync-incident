import type { PaymentStatus, WebhookEventType } from './types.js';

export class InvalidTransitionError extends Error {
  constructor(
    public readonly currentStatus: PaymentStatus | undefined,
    public readonly eventType: WebhookEventType,
    public readonly paymentId: string,
  ) {
    super(
      `Invalid state transition for payment ${paymentId}: cannot apply ${eventType} from ${currentStatus ?? 'NONE'}`,
    );
    this.name = 'InvalidTransitionError';
  }
}

/**
 * Computes the next payment status for an incoming webhook event.
 * Throws InvalidTransitionError when an event arrives out of expected order.
 */
export function resolveNextStatus(
  currentStatus: PaymentStatus | undefined,
  eventType: WebhookEventType,
  paymentId: string,
): PaymentStatus {
  if (eventType === 'AUTHORIZED') {
    if (!currentStatus) {
      return 'AUTHORIZED';
    }
    // Idempotent authorization replay if already progressed
    return currentStatus;
  }

  if (!currentStatus) {
    throw new InvalidTransitionError(currentStatus, eventType, paymentId);
  }

  if (currentStatus === 'CLOSED_DISPUTE') {
    return 'CLOSED_DISPUTE';
  }

  switch (eventType) {
    case 'SETTLED':
      if (currentStatus === 'AUTHORIZED' || currentStatus === 'SETTLED') {
        return 'SETTLED';
      }
      return currentStatus;

    case 'PARTIAL_REFUND':
      if (
        currentStatus === 'AUTHORIZED' ||
        currentStatus === 'SETTLED' ||
        currentStatus === 'PARTIAL_REFUND'
      ) {
        return 'PARTIAL_REFUND';
      }
      throw new InvalidTransitionError(currentStatus, eventType, paymentId);

    case 'REFUND_ADJUSTMENT':
      return currentStatus;

    case 'CLOSED_DISPUTE':
      return 'CLOSED_DISPUTE';
  }
}
