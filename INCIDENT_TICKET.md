# INC-4192: Flash-Sale Webhook Outage & Ledger Discrepancies

**Severity:** SEV-2  
**Service:** `payment-sync` (3 stateless replicas behind load balancer)  
**Status:** Investigating  
**Reported:** Following Thursday's flash sale (~200 webhooks/sec peak)

---

## Context

CI was green before Thursday's flash sale, and nothing changed in the deploy pipeline. During the traffic spike, Support, Ops, and Finance all escalated issues simultaneously. Running `npm run replay` spins up 3 local worker processes sharing a SQLite database and replays a captured traffic slice from the outage (`fixtures/prod_incident_replay.jsonl`).

---

## Escalation Thread

### `#support-escalations` — `@maya-support`
> - Customer on `acct_F` says they were charged **$300** for a single **$100** order (and we're seeing similar reports on `acct_G` and `acct_H`).
> - Merchant on `acct_M` opened a ticket: after an initial $15 refund adjustment on `evt_5001_ref`, the processor sent an amended adjustment for $25 under the same `event_id` with a newer `updated_at`, and our balance is still stuck at $85 instead of $75.
> - Heads up from Risk: once a payment enters `CLOSED_DISPUTE` (like `pay_5002`), its balance must stay frozen—no late adjustments should touch it.
> - Also, Support agents check `GET /accounts/:accountId/balance` right after customers call in, so let us know if balances won't be immediately up to date.

### `#ops-oncall` — `@devon-ops`
> - Our payment processor enforces a **150ms webhook response timeout**—anything slower causes them to time out and fire retries, which snowballed during the flash sale because our downstream settlement notifier averages **~250–300ms** under load.
> - We also saw sporadic `504`s when downstream timed out; the processor retried 30s later and got `200 OK`, yet `acct_I` and `acct_J` still show **$0.00**.
> - Processor support confirmed they occasionally deliver `SETTLED` a few seconds before `AUTHORIZED` (`acct_K`, `acct_L`). They treat any `4xx` response as a permanent failure and **never retry** it.
> - Under multi-worker bursts we also saw occasional `500`s in the logs from SQLite write contention across the 3 replicas.

### `#finance-ops` — `@priya-finance`
> - Reminder: our nightly accounting job (`src/reconciler.ts`) runs incrementally against `ledger_entries`. Earlier this year someone hotfixed a balance by editing an existing ledger row and it broke reconciliation for three days—please make sure reconciliation stays clean with zero drift.

---

## Reproducing Locally

```bash
npm run replay
```

The script spawns 3 worker processes against a shared SQLite database, sends the captured outage traffic concurrently across all 3 workers, runs a mid-stream and final reconciliation pass, and prints raw telemetry.
