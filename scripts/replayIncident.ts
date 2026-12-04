import fs from 'node:fs';
import path from 'node:path';
import type { AddressInfo } from 'node:net';
import { SimulatedDownstreamClient } from '../src/downstream.js';
import { runIncrementalReconciliation } from '../src/reconciler.js';
import { createApp } from '../src/server.js';
import type { WebhookPayload } from '../src/types.js';

interface ReplayLine {
  wave: number;
  payload: WebhookPayload;
}

const EXPECTED_PROVIDER_SETTLEMENT_CENTS = 98_500;

const EXPECTED_ACCOUNT_BALANCES: Record<string, number> = {
  acct_A: 5_000,
  acct_B: 7_500,
  acct_C: 10_000,
  acct_D: 3_000,
  acct_E: 4_500,
  acct_F: 10_000, // concurrent duplicate retries
  acct_G: 6_500,  // concurrent duplicate retries
  acct_H: 8_000,  // concurrent duplicate retries
  acct_I: 9_000,  // downstream timeout + retry
  acct_J: 5_500,  // downstream timeout + retry
  acct_K: 11_000, // out-of-order SETTLED before AUTHORIZED
  acct_L: 4_000,  // out-of-order SETTLED before AUTHORIZED
  acct_M: 7_500,  // REFUND_ADJUSTMENT updated_at newer (+ stale replay ignored)
  acct_N: 7_000,  // REFUND_ADJUSTMENT after CLOSED_DISPUTE ignored
};

function formatDollars(cents: number): string {
  const sign = cents < 0 ? '-' : '';
  const abs = Math.abs(cents);
  return `${sign}$${(abs / 100).toFixed(2)}`;
}

async function main(): Promise<void> {
  const fixturePath = path.resolve(process.cwd(), 'fixtures/prod_incident_replay.jsonl');
  const rawLines = fs
    .readFileSync(fixturePath, 'utf-8')
    .split('\n')
    .map((line) => line.trim())
    .filter(Boolean);

  const entries: ReplayLine[] = rawLines.map((line) => JSON.parse(line) as ReplayLine);
  const waves = new Map<number, WebhookPayload[]>();
  for (const entry of entries) {
    const list = waves.get(entry.wave) ?? [];
    list.push(entry.payload);
    waves.set(entry.wave, list);
  }

  const downstream = new SimulatedDownstreamClient({
    latencyMs: 25,
    timeoutEventIds: new Map([
      ['evt_3001_settle', 1],
      ['evt_3002_settle', 1],
    ]),
  });

  const { app, db } = createApp({ downstream });

  const server = await new Promise<ReturnType<typeof app.listen>>((resolve) => {
    const srv = app.listen(0, () => resolve(srv));
  });

  const port = (server.address() as AddressInfo).port;
  const baseUrl = `http://127.0.0.1:${port}`;

  const statusCounts = new Map<number, number>();
  const latenciesMs: number[] = [];

  try {
    const sortedWaveNumbers = [...waves.keys()].sort((a, b) => a - b);

    for (const waveNum of sortedWaveNumbers) {
      const batch = waves.get(waveNum) ?? [];
      await Promise.all(
        batch.map(async (payload) => {
          const started = performance.now();
          const res = await fetch(`${baseUrl}/webhooks/payments`, {
            method: 'POST',
            headers: { 'Content-Type': 'application/json' },
            body: JSON.stringify(payload),
          });
          latenciesMs.push(performance.now() - started);
          statusCounts.set(res.status, (statusCounts.get(res.status) ?? 0) + 1);
          await res.text();
        }),
      );

      // Simulate nightly/periodic Finance reconciliation checkpoint mid-stream
      if (waveNum === 3) {
        runIncrementalReconciliation(db);
      }
    }

    const finalReconciliation = runIncrementalReconciliation(db);
    const ledgerTotal = db.getLedgerTotalCents();
    const diffCents = ledgerTotal - EXPECTED_PROVIDER_SETTLEMENT_CENTS;

    latenciesMs.sort((a, b) => a - b);
    const p95 = latenciesMs[Math.floor(latenciesMs.length * 0.95)] ?? 0;

    console.log('\n=== Incident Replay Telemetry ===');
    console.log(`Total webhook requests sent : ${entries.length}`);
    console.log(
      `HTTP status distribution    : ${[...statusCounts.entries()]
        .sort(([a], [b]) => a - b)
        .map(([code, count]) => `${code}=${count}`)
        .join(', ')}`,
    );
    console.log(`p95 request latency         : ${p95.toFixed(1)} ms`);
    console.log('');
    console.log('--- Ledger vs. Provider Settlement ---');
    console.log(`Expected provider total     : ${formatDollars(EXPECTED_PROVIDER_SETTLEMENT_CENTS)}`);
    console.log(`Actual ledger total         : ${formatDollars(ledgerTotal)}`);
    console.log(`Settlement discrepancy      : ${formatDollars(diffCents)}`);
    console.log('');
    console.log('--- Finance Reconciler Audit (Append-Only Check) ---');
    console.log(`Reconciled snapshot total   : ${formatDollars(finalReconciliation.reconciledTotalCents)}`);
    console.log(`Live ledger total           : ${formatDollars(finalReconciliation.liveLedgerTotalCents)}`);
    console.log(`Reconciler drift            : ${formatDollars(finalReconciliation.driftCents)}`);
    console.log('');
    console.log('--- Account Discrepancies ---');

    let mismatchCount = 0;
    for (const [accountId, expected] of Object.entries(EXPECTED_ACCOUNT_BALANCES)) {
      const actual = db.getAccountBalanceCents(accountId);
      if (actual !== expected) {
        mismatchCount += 1;
        console.log(
          `  ${accountId}: expected ${formatDollars(expected)}, actual ${formatDollars(actual)} (diff ${formatDollars(actual - expected)})`,
        );
      }
    }
    if (mismatchCount === 0) {
      console.log('  None (all account balances match provider settlement)');
    }
    console.log('');
  } finally {
    server.close();
    db.close();
  }
}

main().catch((err) => {
  console.error('Replay script failed:', err);
  process.exit(1);
});
