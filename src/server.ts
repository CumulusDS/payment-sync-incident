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
  const db = deps.db ?? new PaymentDatabase(':memory:');
  const downstream = deps.downstream ?? new SimulatedDownstreamClient();

  const app = express();
  app.use(express.json());
  app.use(createWebhookRouter(db, downstream));

  return { app, db, downstream };
}

const isMain =
  import.meta.url === `file://${process.argv[1]}` ||
  process.argv[1]?.endsWith('src/server.ts');

if (isMain) {
  const port = Number(process.env.PORT ?? 3000);
  const { app } = createApp();
  app.listen(port, () => {
    console.log(`payment-sync service listening on http://localhost:${port}`);
  });
}
