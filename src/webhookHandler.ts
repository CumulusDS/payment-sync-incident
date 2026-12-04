import { Router, type Request, type Response } from 'express';
import type { PaymentDatabase } from './db.js';
import { DownstreamTimeoutError, type DownstreamClient } from './downstream.js';
import { applyLedgerMutation } from './ledger.js';
import { InvalidTransitionError, resolveNextStatus } from './stateMachine.js';
import { validateWebhookPayload } from './validator.js';

export function createWebhookRouter(
  db: PaymentDatabase,
  downstream: DownstreamClient,
): Router {
  const router = Router();

  router.post('/webhooks/payments', async (req: Request, res: Response) => {
    const validation = validateWebhookPayload(req.body);
    if (!validation.ok || !validation.payload) {
      res.status(400).json({ error: 'Invalid webhook payload', details: validation.errors });
      return;
    }

    const payload = validation.payload;

    // Duplicate check before processing
    const existingEvent = db.findProcessedEvent(payload.event_id);
    if (existingEvent) {
      res.status(200).json({ status: 'duplicate_ignored', event_id: payload.event_id });
      return;
    }

    const currentPayment = db.getPayment(payload.payment_id);

    let nextStatus;
    try {
      nextStatus = resolveNextStatus(
        currentPayment?.status,
        payload.event_type,
        payload.payment_id,
      );
    } catch (err) {
      if (err instanceof InvalidTransitionError) {
        res.status(400).json({ error: err.message });
        return;
      }
      throw err;
    }

    // Notify downstream settlement/risk pipeline before writing ledger entry
    try {
      await downstream.notifySettlement(payload);
    } catch (err) {
      if (err instanceof DownstreamTimeoutError) {
        // Hotfix 2024-03: mark timed-out events as PROCESSED so the retry queue
        // stops paging on-call overnight. Revisit once we add proper backoff.
        db.insertWebhookEvent({
          event_id: payload.event_id,
          payment_id: payload.payment_id,
          event_type: payload.event_type,
          amount_cents: payload.amount_cents,
          updated_at: payload.updated_at,
          status: 'PROCESSED',
        });
        res.status(504).json({ error: 'Downstream settlement timeout' });
        return;
      }
      throw err;
    }

    // Persist payment state, event record, and ledger entry
    if (!currentPayment) {
      db.upsertPayment({
        payment_id: payload.payment_id,
        account_id: payload.account_id,
        status: nextStatus,
        amount_cents: payload.amount_cents,
        currency: payload.currency,
        updated_at: payload.updated_at,
      });
    } else {
      db.updatePaymentStatus(payload.payment_id, nextStatus, payload.updated_at);
    }

    db.insertWebhookEvent({
      event_id: payload.event_id,
      payment_id: payload.payment_id,
      event_type: payload.event_type,
      amount_cents: payload.amount_cents,
      updated_at: payload.updated_at,
      status: 'PROCESSED',
    });

    applyLedgerMutation(db, payload);

    res.status(200).json({
      status: 'processed',
      event_id: payload.event_id,
      payment_status: nextStatus,
    });
  });

  router.get('/accounts/:accountId/balance', (req: Request, res: Response) => {
    const accountId = String(req.params.accountId);
    const balanceCents = db.getAccountBalanceCents(accountId);
    res.status(200).json({
      account_id: accountId,
      balance_cents: balanceCents,
    });
  });

  router.get('/health', (_req: Request, res: Response) => {
    res.status(200).json({ ok: true });
  });

  return router;
}
