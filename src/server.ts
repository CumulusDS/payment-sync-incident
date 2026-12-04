import express, { type Express } from 'express';
import { PaymentDatabase } from './db.js';
import { SimulatedDownstreamClient, type DownstreamClient } from './downstream.js';
import { createWebhookRouter } from './webhookHandler.js';

export interface AppDependencies {
  db?: PaymentDatabase;
  downstream?: DownstreamClient;
}

export function createApp(deps: AppDependencies = {}): {
  app: Express;
  db: PaymentDatabase;
  downstream: DownstreamClient;
} {
  const db = deps.db ?? new PaymentDatabase(process.env.DB_PATH ?? ':memory:');
  const downstream = deps.downstream ?? createDownstreamFromEnv();

  const app = express();
  app.use(express.json());
  app.use(createWebhookRouter(db, downstream));

  return { app, db, downstream };
}

function createDownstreamFromEnv(): SimulatedDownstreamClient {
  const latencyMs = Number(process.env.DOWNSTREAM_LATENCY_MS ?? 250);
  const timeoutEventIds = new Map<string, number>();

  if (process.env.TIMEOUT_EVENT_IDS) {
    for (const pair of process.env.TIMEOUT_EVENT_IDS.split(',')) {
      const [eventId, countStr] = pair.split(':');
      if (eventId) {
        timeoutEventIds.set(eventId.trim(), Number(countStr ?? 1));
      }
    }
  }

  return new SimulatedDownstreamClient({ latencyMs, timeoutEventIds });
}

const isMain =
  import.meta.url === `file://${process.argv[1]}` ||
  process.argv[1]?.endsWith('src/server.ts');

if (isMain) {
  const port = Number(process.env.PORT ?? 3000);
  const { app } = createApp();
  app.listen(port, () => {
    console.log(`payment-sync worker listening on http://127.0.0.1:${port}`);
  });
}
