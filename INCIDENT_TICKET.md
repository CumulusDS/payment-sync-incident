# INC-4192: Flash-Sale Double Charges, Dropped Retries & Reconciliation Drift

**Severity:** SEV-2  
**Service:** `payment-sync`  
**Status:** Investigating  
**Reported:** Following Thursday's flash sale (~200 webhooks/sec peak)

---

## Summary

All unit tests in CI were green prior to Thursday's flash sale, yet Finance and Support flagged multiple ledger discrepancies immediately after the traffic spike. Running `npm run replay` reproduces a representative slice of the outage locally (`fixtures/prod_incident_replay.jsonl`).

---

## Stakeholder Reports

### Support (`@maya-support`)
> 1. **Double charges:** At least a dozen customers were billed twice when the payment processor retried webhooks during brief network jitter. The same `event_id` arrived concurrently and created duplicate ledger rows.
> 2. **Ignored refund adjustments:** Three `REFUND_ADJUSTMENT` webhooks were silently ignored because the processor reuses the original refund's `event_id` and bumps `updated_at` when an adjustment is issued.
>    - **Rule from Risk/Legal:** Duplicate `event_id`s must still be ignored **except** when `event_type === "REFUND_ADJUSTMENT"` with a strictly newer `updated_at` timestamp **and** the parent payment is **not** in `CLOSED_DISPUTE` status. If the payment is already `CLOSED_DISPUTE`, the adjustment must **not** change the ledger.

### Operations (`@devon-ops`)
> 1. **Silent dropped retries on timeouts:** During the flash sale, our downstream settlement notifier timed out on a handful of requests. The payment processor retried those webhooks 30 seconds later—our service returned `200 OK`, yet **no ledger entry was ever recorded** for those charges.
> 2. **Out-of-order delivery:** Our payment processor confirmed they occasionally deliver `SETTLED` (or `PARTIAL_REFUND`) a few seconds before `AUTHORIZED`. Right now our service returns **`400 Bad Request`**, which causes the processor to **permanently drop** the webhook (they only retry `5xx` or expect us to accept and process out-of-order events).
>    - Do **not** reject out-of-order events with `400`, and do **not** apply a `SETTLED` or `PARTIAL_REFUND` ledger mutation before `AUTHORIZED` has arrived.

### Finance (`@priya-finance`)
> **Strict accounting requirement:** Do **not** `UPDATE` or `DELETE` existing rows in `ledger_entries`. Our nightly reconciliation job (`src/reconciler.ts`) tracks a high-water mark (`WHERE id > last_reconciled_id`) and assumes `ledger_entries` is strictly **append-only**.
> - If a `REFUND_ADJUSTMENT` changes a previously recorded refund amount, emit a **new compensating ledger entry** for the difference rather than editing the old row.

### Platform / Architecture Note (`@alex-platform`)
> Today `payment-sync` runs as a single Node.js process backed by SQLite, handling bursts up to **~200 webhooks/sec** during flash sales.
> **Next quarter** we are moving to **3 stateless app replicas behind a load balancer** (with a shared database). Please keep multi-instance safety in mind and document your concurrency/scaling trade-offs in `NOTES.md`.

---

## Reproducing Locally

Run:
```bash
npm run replay
```

The replay script sends the captured incident events concurrently (including retries, injected downstream timeouts, out-of-order arrivals, and a mid-stream reconciliation checkpoint) and prints a telemetry summary comparing the ledger against the payment processor's expected settlement totals.
