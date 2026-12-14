import crypto from 'node:crypto';
import { Hono } from 'hono';
import { streamSSE } from 'hono/streaming';
import { z } from 'zod';
import {
  FeedbackSchema,
  type SseEvent,
  type VerifiedAnswer,
} from '../shared/schemas.js';
import type { ChartStore } from './chartStore.js';
import { retrieveEvidence } from './retriever.js';
import type { SearchIndex } from './searchIndex.js';
import {
  resolveProviderConfig,
  synthesizeAnswer,
  type SynthesizerConfig,
} from './synthesizer.js';
import type { TelemetryLogger } from './telemetry.js';
import { verifyModelOutput } from './verifier.js';

const AskBodySchema = z.object({
  patientId: z.string().min(1),
  question: z.string().trim().min(1).max(1000),
  requestId: z.string().optional(),
});

export interface AppDependencies {
  store: ChartStore;
  index: SearchIndex;
  telemetry: TelemetryLogger;
  synthesizerConfig?: SynthesizerConfig;
}

export async function runQuestionPipeline(
  deps: AppDependencies,
  patientId: string,
  question: string,
  requestId: string,
  signal?: AbortSignal,
  onPreliminary?: (excerpt: NonNullable<ReturnType<typeof retrieveEvidence>['preliminaryExcerpt']>, elapsedMs: number) => Promise<void> | void,
): Promise<VerifiedAnswer | { error: Extract<SseEvent, { type: 'error' }> }> {
  const startedAt = performance.now();
  const chart = deps.store.get(patientId);
  const coverage = deps.store.getCoverage(patientId);
  if (!chart || !coverage) {
    return {
      error: {
        type: 'error',
        requestId,
        code: 'ZERO_HITS',
        message: `Unknown patient: ${patientId}`,
        retryable: false,
      },
    };
  }

  const retrievalStart = performance.now();
  const retrieval = retrieveEvidence(chart, question, deps.store, deps.index);
  const retrievalMs = Math.round((performance.now() - retrievalStart) * 10) / 10;

  if (retrieval.preliminaryExcerpt && onPreliminary) {
    await onPreliminary(retrieval.preliminaryExcerpt, Math.round(performance.now() - startedAt));
  }

  const config = deps.synthesizerConfig ?? resolveProviderConfig();
  const synthesisStart = performance.now();
  let rawOutput;
  try {
    rawOutput = await synthesizeAnswer(chart, question, retrieval, config, signal);
  } catch (err) {
    if (signal?.aborted) {
      return {
        error: {
          type: 'error',
          requestId,
          code: 'TIMEOUT',
          message: 'Request was cancelled.',
          retryable: true,
        },
      };
    }
    return {
      error: {
        type: 'error',
        requestId,
        code: 'SYNTHESIS_ERROR',
        message: err instanceof Error ? err.message : 'Answer generation failed.',
        retryable: true,
      },
    };
  }

  const verifyStart = performance.now();
  let verified = verifyModelOutput(patientId, rawOutput, retrieval.items);

  // Retry once if deterministic verification dropped unverified claims (LLM mode).
  if (verified.droppedClaims > 0 && config.provider !== 'local' && !signal?.aborted) {
    try {
      const retryHint = `Previous response cited invalid refIds (${verified.invalidRefs.join(', ')}). Only cite exact refIds from the provided list.`;
      const retryRaw = await synthesizeAnswer(chart, question, retrieval, config, signal, retryHint);
      verified = verifyModelOutput(patientId, retryRaw, retrieval.items);
    } catch {
      // Keep first verified output with incompleteWarning if retry fails.
    }
  }

  const verificationMs = Math.round((performance.now() - verifyStart) * 10) / 10;
  const synthesisMs = Math.round((verifyStart - synthesisStart) * 10) / 10;
  const totalMs = Math.round((performance.now() - startedAt) * 10) / 10;

  const answer: VerifiedAnswer = {
    requestId,
    patientId,
    question,
    kind: verified.output.kind,
    refusalReason: verified.output.refusalReason,
    claims: verified.output.claims,
    conflicts: verified.output.conflicts,
    gaps: verified.output.gaps,
    contextItems: verified.output.contextItems,
    incompleteWarning: verified.incompleteWarning,
    citations: verified.citations,
    coverage,
    timings: { retrievalMs, synthesisMs, verificationMs, totalMs },
    provider: `${config.provider}:${config.model ?? 'default'}`,
  };

  deps.telemetry.logQuery({
    timestamp: new Date().toISOString(),
    requestId,
    patientId,
    question,
    provider: answer.provider,
    kind: answer.kind,
    claimCount: answer.claims.length,
    droppedClaims: verified.droppedClaims,
    timings: answer.timings,
  });

  return answer;
}

export function createApp(deps: AppDependencies) {
  const app = new Hono();

  app.get('/api/health', (c) => c.json({ ok: true }));

  app.get('/api/patients', (c) => {
    return c.json({ patients: deps.store.listSummaries() });
  });

  app.get('/api/patients/:id', (c) => {
    const id = c.req.param('id');
    const chart = deps.store.get(id);
    const coverage = deps.store.getCoverage(id);
    if (!chart || !coverage) {
      return c.json({ error: 'Patient not found' }, 404);
    }
    return c.json({ chart, coverage });
  });

  app.post('/api/ask', async (c) => {
    const parsed = AskBodySchema.safeParse(await c.req.json().catch(() => null));
    if (!parsed.success) {
      return c.json({ error: 'Invalid request body', details: parsed.error.flatten() }, 400);
    }

    const { patientId, question } = parsed.data;
    const requestId = parsed.data.requestId ?? crypto.randomUUID();
    const coverage = deps.store.getCoverage(patientId);
    if (!coverage) {
      return c.json({ error: 'Patient not found' }, 404);
    }

    return streamSSE(c, async (stream) => {
      const send = async (event: SseEvent) => {
        await stream.writeSSE({
          event: event.type,
          data: JSON.stringify(event),
        });
      };

      await send({
        type: 'ack',
        requestId,
        receivedAt: new Date().toISOString(),
        coverage,
      });

      const result = await runQuestionPipeline(
        deps,
        patientId,
        question,
        requestId,
        c.req.raw.signal,
        async (excerpt, elapsedMs) => {
          await send({ type: 'preliminary', requestId, excerpt, elapsedMs });
        },
      );

      if ('error' in result) {
        await send(result.error);
      } else {
        await send({ type: 'answer', requestId, answer: result });
      }
    });
  });

  app.post('/api/feedback', async (c) => {
    const parsed = FeedbackSchema.safeParse(await c.req.json().catch(() => null));
    if (!parsed.success) {
      return c.json({ error: 'Invalid feedback payload' }, 400);
    }
    deps.telemetry.logFeedback(parsed.data);
    return c.json({ ok: true });
  });

  return app;
}
