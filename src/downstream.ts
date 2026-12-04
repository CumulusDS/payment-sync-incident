import type { WebhookPayload } from './types.js';

export class DownstreamTimeoutError extends Error {
  constructor(eventId: string) {
    super(`Downstream settlement service timed out for event ${eventId}`);
    this.name = 'DownstreamTimeoutError';
  }
}

export interface DownstreamClient {
  notifySettlement(payload: WebhookPayload): Promise<void>;
}

export interface SimulatedDownstreamOptions {
  /** Base async latency in ms to simulate network round-trip */
  latencyMs?: number;
  /** Event IDs that should fail with a timeout on their first N attempts */
  timeoutEventIds?: Map<string, number>;
}

/**
 * Simulates an external downstream risk/settlement notification endpoint.
 */
export class SimulatedDownstreamClient implements DownstreamClient {
  private readonly latencyMs: number;
  private readonly remainingTimeouts: Map<string, number>;

  constructor(options: SimulatedDownstreamOptions = {}) {
    this.latencyMs = options.latencyMs ?? 15;
    this.remainingTimeouts = new Map(options.timeoutEventIds ?? []);
  }

  async notifySettlement(payload: WebhookPayload): Promise<void> {
    if (this.latencyMs > 0) {
      await new Promise((resolve) => setTimeout(resolve, this.latencyMs));
    }

    const remaining = this.remainingTimeouts.get(payload.event_id) ?? 0;
    if (remaining > 0) {
      this.remainingTimeouts.set(payload.event_id, remaining - 1);
      throw new DownstreamTimeoutError(payload.event_id);
    }
  }
}
