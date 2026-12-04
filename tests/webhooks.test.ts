import request from 'supertest';
import { describe, expect, it } from 'vitest';
import { SimulatedDownstreamClient } from '../src/downstream.js';
import { runIncrementalReconciliation } from '../src/reconciler.js';
import { createApp } from '../src/server.js';

describe('POST /webhooks/payments', () => {
  it('processes a basic AUTHORIZED -> SETTLED payment flow', async () => {
    const { app, db } = createApp({
      downstream: new SimulatedDownstreamClient({ latencyMs: 0 }),
    });

    const authRes = await request(app).post('/webhooks/payments').send({
      event_id: 'evt_basic_1',
      payment_id: 'pay_basic_1',
      account_id: 'acct_1',
      event_type: 'AUTHORIZED',
      amount_cents: 5000,
      currency: 'USD',
      updated_at: '2026-11-19T12:00:00Z',
    });
    expect(authRes.status).toBe(200);

    const settleRes = await request(app).post('/webhooks/payments').send({
      event_id: 'evt_basic_2',
      payment_id: 'pay_basic_1',
      account_id: 'acct_1',
      event_type: 'SETTLED',
      amount_cents: 5000,
      currency: 'USD',
      updated_at: '2026-11-19T12:01:00Z',
    });
    expect(settleRes.status).toBe(200);
    expect(db.getAccountBalanceCents('acct_1')).toBe(5000);

    const recon = runIncrementalReconciliation(db);
    expect(recon.driftCents).toBe(0);
    expect(recon.reconciledTotalCents).toBe(5000);
    db.close();
  });

  it('applies a partial refund after settlement', async () => {
    const { app, db } = createApp({
      downstream: new SimulatedDownstreamClient({ latencyMs: 0 }),
    });

    await request(app).post('/webhooks/payments').send({
      event_id: 'evt_ref_1',
      payment_id: 'pay_ref_1',
      account_id: 'acct_2',
      event_type: 'AUTHORIZED',
      amount_cents: 10000,
      currency: 'USD',
      updated_at: '2026-11-19T12:00:00Z',
    });

    await request(app).post('/webhooks/payments').send({
      event_id: 'evt_ref_2',
      payment_id: 'pay_ref_1',
      account_id: 'acct_2',
      event_type: 'SETTLED',
      amount_cents: 10000,
      currency: 'USD',
      updated_at: '2026-11-19T12:01:00Z',
    });

    const refundRes = await request(app).post('/webhooks/payments').send({
      event_id: 'evt_ref_3',
      payment_id: 'pay_ref_1',
      account_id: 'acct_2',
      event_type: 'PARTIAL_REFUND',
      amount_cents: 2500,
      currency: 'USD',
      updated_at: '2026-11-19T12:02:00Z',
    });

    expect(refundRes.status).toBe(200);
    expect(db.getAccountBalanceCents('acct_2')).toBe(7500);
    db.close();
  });

  it('rejects malformed webhook payloads with 400', async () => {
    const { app, db } = createApp({
      downstream: new SimulatedDownstreamClient({ latencyMs: 0 }),
    });

    const res = await request(app).post('/webhooks/payments').send({
      event_id: 'evt_bad',
      amount_cents: -100,
    });

    expect(res.status).toBe(400);
    db.close();
  });

  // Hotfix 2024-03: mark timed-out events as PROCESSED so the retry queue
  // stops paging on-call overnight. Revisit once we add proper backoff.
  it('marks downstream-timed-out events as processed so retries do not re-trigger', async () => {
    const { app, db } = createApp({
      downstream: new SimulatedDownstreamClient({
        latencyMs: 0,
        timeoutEventIds: new Map([['evt_timeout_2', 1]]),
      }),
    });

    await request(app).post('/webhooks/payments').send({
      event_id: 'evt_timeout_1',
      payment_id: 'pay_timeout_1',
      account_id: 'acct_timeout',
      event_type: 'AUTHORIZED',
      amount_cents: 4000,
      currency: 'USD',
      updated_at: '2026-11-19T12:00:00Z',
    });

    const firstAttempt = await request(app).post('/webhooks/payments').send({
      event_id: 'evt_timeout_2',
      payment_id: 'pay_timeout_1',
      account_id: 'acct_timeout',
      event_type: 'SETTLED',
      amount_cents: 4000,
      currency: 'USD',
      updated_at: '2026-11-19T12:01:00Z',
    });
    expect(firstAttempt.status).toBe(504);

    const retryAttempt = await request(app).post('/webhooks/payments').send({
      event_id: 'evt_timeout_2',
      payment_id: 'pay_timeout_1',
      account_id: 'acct_timeout',
      event_type: 'SETTLED',
      amount_cents: 4000,
      currency: 'USD',
      updated_at: '2026-11-19T12:02:00Z',
    });
    expect(retryAttempt.status).toBe(200);
    expect(retryAttempt.body.status).toBe('duplicate_ignored');
    expect(db.getAccountBalanceCents('acct_timeout')).toBe(0);
    db.close();
  });

  // Legacy v1 spec (2023-11): all duplicate event_ids are strict no-ops
  // regardless of event_type or updated_at timestamp.
  it('ignores all duplicate event_ids including refund adjustments', async () => {
    const { app, db } = createApp({
      downstream: new SimulatedDownstreamClient({ latencyMs: 0 }),
    });

    await request(app).post('/webhooks/payments').send({
      event_id: 'evt_dup_auth',
      payment_id: 'pay_dup_1',
      account_id: 'acct_dup',
      event_type: 'AUTHORIZED',
      amount_cents: 10000,
      currency: 'USD',
      updated_at: '2026-11-19T12:00:00Z',
    });

    await request(app).post('/webhooks/payments').send({
      event_id: 'evt_dup_settle',
      payment_id: 'pay_dup_1',
      account_id: 'acct_dup',
      event_type: 'SETTLED',
      amount_cents: 10000,
      currency: 'USD',
      updated_at: '2026-11-19T12:01:00Z',
    });

    await request(app).post('/webhooks/payments').send({
      event_id: 'evt_dup_ref',
      payment_id: 'pay_dup_1',
      account_id: 'acct_dup',
      event_type: 'REFUND_ADJUSTMENT',
      amount_cents: 1000,
      currency: 'USD',
      updated_at: '2026-11-19T12:02:00Z',
    });

    const updatedAdj = await request(app).post('/webhooks/payments').send({
      event_id: 'evt_dup_ref',
      payment_id: 'pay_dup_1',
      account_id: 'acct_dup',
      event_type: 'REFUND_ADJUSTMENT',
      amount_cents: 2500,
      currency: 'USD',
      updated_at: '2026-11-19T12:05:00Z',
    });

    expect(updatedAdj.status).toBe(200);
    expect(updatedAdj.body.status).toBe('duplicate_ignored');
    expect(db.getAccountBalanceCents('acct_dup')).toBe(9000);
    db.close();
  });
});
