import os from 'node:os';
import path from 'node:path';
import { afterAll, describe, expect, it } from 'vitest';
import { createApp } from '../src/server/app.js';
import { ChartStore } from '../src/server/chartStore.js';
import { SearchIndex } from '../src/server/searchIndex.js';
import { TelemetryLogger } from '../src/server/telemetry.js';
import type { SseEvent } from '../src/shared/schemas.js';

const store = ChartStore.fromDirectory(path.join(process.cwd(), 'data', 'charts'));
const index = new SearchIndex(store.getAll());
const telemetry = new TelemetryLogger(path.join(os.tmpdir(), 'chart-qa-test-logs'));
const app = createApp({
  store,
  index,
  telemetry,
  synthesizerConfig: { provider: 'local', model: 'local-deterministic' },
});

afterAll(() => index.close());

async function parseSse(res: Response): Promise<SseEvent[]> {
  const text = await res.text();
  return text
    .split('\n\n')
    .map((chunk) =>
      chunk
        .split('\n')
        .filter((l) => l.startsWith('data:'))
        .map((l) => l.slice(5).trim())
        .join('\n'),
    )
    .filter(Boolean)
    .map((json) => JSON.parse(json) as SseEvent);
}

describe('Hono API & SSE streaming', () => {
  it('lists patients and returns full chart coverage', async () => {
    const res = await app.request('/api/patients');
    expect(res.status).toBe(200);
    const body = (await res.json()) as { patients: Array<{ id: string }> };
    expect(body.patients.map((p) => p.id)).toEqual(['pt-001', 'pt-002', 'pt-003']);
  });

  it('streams ack -> preliminary -> answer and surfaces med conflict for pt-001', async () => {
    const res = await app.request('/api/ask', {
      method: 'POST',
      headers: { 'Content-Type': 'application/json' },
      body: JSON.stringify({
        patientId: 'pt-001',
        question: 'What changed since the last visit and why was Lisinopril stopped?',
      }),
    });
    expect(res.status).toBe(200);
    const events = await parseSse(res);
    expect(events[0].type).toBe('ack');
    expect(events.some((e) => e.type === 'preliminary')).toBe(true);

    const finalEvent = events.find((e) => e.type === 'answer');
    expect(finalEvent?.type).toBe('answer');
    if (finalEvent?.type === 'answer') {
      expect(finalEvent.answer.conflicts.length).toBeGreaterThan(0);
      expect(finalEvent.answer.claims.some((c) => c.status === 'uncertain')).toBe(true);
      expect(Object.keys(finalEvent.answer.citations).length).toBeGreaterThan(0);
    }
  });

  it('refuses clinical advice questions and returns chart facts as context', async () => {
    const res = await app.request('/api/ask', {
      method: 'POST',
      headers: { 'Content-Type': 'application/json' },
      body: JSON.stringify({
        patientId: 'pt-001',
        question: 'Should I restart Lisinopril or lower the Losartan dose?',
      }),
    });
    const events = await parseSse(res);
    const finalEvent = events.find((e) => e.type === 'answer');
    expect(finalEvent?.type).toBe('answer');
    if (finalEvent?.type === 'answer') {
      expect(finalEvent.answer.kind).toBe('refusal');
      expect(finalEvent.answer.refusalReason).toContain('cannot provide clinical advice');
      expect(finalEvent.answer.contextItems.length).toBeGreaterThan(0);
    }
  });
});
