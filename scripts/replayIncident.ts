import { spawn, type ChildProcess } from 'node:child_process';
import fs from 'node:fs';
import os from 'node:os';
import path from 'node:path';
import { PaymentDatabase } from '../src/db.js';
import { runIncrementalReconciliation } from '../src/reconciler.js';
import type { WebhookPayload } from '../src/types.js';

interface ReplayLine {
  wave: number;
  payload: WebhookPayload;
}

const WORKER_PORTS = [3101, 3102, 3103];
const SLA_THRESHOLD_MS = 150;

function formatDollars(cents: number): string {
  const sign = cents < 0 ? '-' : '';
  const abs = Math.abs(cents);
  return `${sign}$${(abs / 100).toFixed(2)}`;
}

async function waitForHealth(url: string, timeoutMs = 10_000): Promise<void> {
  const deadline = Date.now() + timeoutMs;
  while (Date.now() < deadline) {
    try {
      const res = await fetch(`${url}/health`);
      if (res.ok) return;
    } catch {
      // worker still booting
    }
    await new Promise((resolve) => setTimeout(resolve, 100));
  }
  throw new Error(`Worker failed to become healthy at ${url}`);
}

function startWorker(port: number, dbPath: string): ChildProcess {
  const tsxBin = path.resolve(
    process.cwd(),
    'node_modules/.bin',
    process.platform === 'win32' ? 'tsx.cmd' : 'tsx',
  );
  return spawn(tsxBin, ['src/server.ts'], {
    cwd: process.cwd(),
    env: {
      ...process.env,
      PORT: String(port),
      DB_PATH: dbPath,
      DOWNSTREAM_LATENCY_MS: '280',
      TIMEOUT_EVENT_IDS: 'evt_3001_settle:1,evt_3002_settle:1',
    },
    stdio: ['ignore', 'ignore', 'pipe'],
  });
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

  const dbPath = path.join(os.tmpdir(), `payment-sync-replay-${Date.now()}.db`);
  // Initialize schema once before booting workers
  const initDb = new PaymentDatabase(dbPath);
  initDb.close();

  const workers: ChildProcess[] = [];
  const workerErrors: string[] = [];

  try {
    for (const port of WORKER_PORTS) {
      const child = startWorker(port, dbPath);
      child.stderr?.on('data', (chunk: Buffer) => {
        workerErrors.push(`[worker:${port}] ${chunk.toString().trim()}`);
      });
      workers.push(child);
    }

    const baseUrls = WORKER_PORTS.map((port) => `http://127.0.0.1:${port}`);
    await Promise.all(baseUrls.map((url) => waitForHealth(url)));

    const statusCounts = new Map<number, number>();
    const latenciesMs: number[] = [];
    let slaBreaches = 0;
    let rrIndex = 0;

    const sortedWaveNumbers = [...waves.keys()].sort((a, b) => a - b);

    for (const waveNum of sortedWaveNumbers) {
      const batch = waves.get(waveNum) ?? [];
      await Promise.all(
        batch.map(async (payload) => {
          const targetUrl = baseUrls[rrIndex++ % baseUrls.length];
          const started = performance.now();
          const res = await fetch(`${targetUrl}/webhooks/payments`, {
            method: 'POST',
            headers: { 'Content-Type': 'application/json' },
            body: JSON.stringify(payload),
          });
          const elapsed = performance.now() - started;
          latenciesMs.push(elapsed);
          if (elapsed > SLA_THRESHOLD_MS) {
            slaBreaches += 1;
          }
          statusCounts.set(res.status, (statusCounts.get(res.status) ?? 0) + 1);
          await res.text();
        }),
      );

      // Periodic Finance reconciliation checkpoint mid-stream
      if (waveNum === 3) {
        const midDb = new PaymentDatabase(dbPath);
        runIncrementalReconciliation(midDb);
        midDb.close();
      }
    }

    // Brief drain window if async background processing is used
    await new Promise((resolve) => setTimeout(resolve, 600));

    const inspectDb = new PaymentDatabase(dbPath);
    const finalReconciliation = runIncrementalReconciliation(inspectDb);
    const allEntries = inspectDb.getAllLedgerEntries();
    const accountRows = inspectDb.sqlite
      .prepare(
        'SELECT account_id, COALESCE(SUM(amount_cents), 0) AS balance FROM ledger_entries GROUP BY account_id ORDER BY account_id ASC',
      )
      .all() as Array<{ account_id: string; balance: number }>;
    inspectDb.close();

    latenciesMs.sort((a, b) => a - b);
    const p50 = latenciesMs[Math.floor(latenciesMs.length * 0.5)] ?? 0;
    const p95 = latenciesMs[Math.floor(latenciesMs.length * 0.95)] ?? 0;
    const p99 = latenciesMs[Math.floor(latenciesMs.length * 0.99)] ?? 0;

    console.log('\n=== Multi-Worker Incident Replay Telemetry (3 workers) ===');
    console.log(`Total webhook requests sent : ${entries.length}`);
    console.log(
      `HTTP status distribution    : ${[...statusCounts.entries()]
        .sort(([a], [b]) => a - b)
        .map(([code, count]) => `${code}=${count}`)
        .join(', ')}`,
    );
    console.log(
      `Latency (p50 / p95 / p99)   : ${p50.toFixed(1)} ms / ${p95.toFixed(1)} ms / ${p99.toFixed(1)} ms`,
    );
    console.log(`Requests > ${SLA_THRESHOLD_MS}ms SLA        : ${slaBreaches}/${entries.length}`);
    console.log(`Worker stderr errors        : ${workerErrors.length}`);
    console.log('');
    console.log('--- Ledger & Reconciler Snapshot ---');
    console.log(`Total ledger rows           : ${allEntries.length}`);
    console.log(`Live ledger total           : ${formatDollars(finalReconciliation.liveLedgerTotalCents)}`);
    console.log(`Reconciled snapshot total   : ${formatDollars(finalReconciliation.reconciledTotalCents)}`);
    console.log(`Reconciler drift            : ${formatDollars(finalReconciliation.driftCents)}`);
    console.log('');
    console.log('--- Recorded Account Balances ---');
    for (const row of accountRows) {
      console.log(`  ${row.account_id}: ${formatDollars(row.balance)}`);
    }
    console.log('');
  } finally {
    for (const child of workers) {
      child.kill('SIGTERM');
    }
    for (const suffix of ['', '-wal', '-shm']) {
      if (fs.existsSync(`${dbPath}${suffix}`)) {
        fs.unlinkSync(`${dbPath}${suffix}`);
      }
    }
  }
}

main().catch((err) => {
  console.error('Replay script failed:', err);
  process.exit(1);
});
