import 'dotenv/config';
import path from 'node:path';
import { serve } from '@hono/node-server';
import { createApp } from './app.js';
import { ChartStore } from './chartStore.js';
import { SearchIndex } from './searchIndex.js';
import { TelemetryLogger } from './telemetry.js';

const rootDir = process.cwd();
const chartsDir = path.join(rootDir, 'data', 'charts');
const logDir = path.join(rootDir, 'logs');

const store = ChartStore.fromDirectory(chartsDir);
const index = new SearchIndex(store.getAll());
const telemetry = new TelemetryLogger(logDir);

const app = createApp({ store, index, telemetry });
const port = Number(process.env.PORT ?? 3001);

serve({ fetch: app.fetch, port }, (info) => {
  console.log(`Chart Q&A proxy listening on http://localhost:${info.port}`);
});
