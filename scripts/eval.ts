import 'dotenv/config';
import fs from 'node:fs';
import os from 'node:os';
import path from 'node:path';
import { runQuestionPipeline } from '../src/server/app.js';
import { ChartStore } from '../src/server/chartStore.js';
import { SearchIndex } from '../src/server/searchIndex.js';
import { resolveProviderConfig } from '../src/server/synthesizer.js';
import { TelemetryLogger } from '../src/server/telemetry.js';
import { resolveReference } from '../src/shared/references.js';

interface EvalCase {
  id: string;
  patientId: string;
  category: string;
  question: string;
  expectedKind: 'answer' | 'refusal' | 'missing';
  expectConflict?: boolean;
  expectGap?: boolean;
  mustInclude?: string[];
  mustExclude?: string[];
}

function percentile(values: number[], p: number): number {
  if (values.length === 0) return 0;
  const sorted = [...values].sort((a, b) => a - b);
  const idx = Math.min(sorted.length - 1, Math.ceil((p / 100) * sorted.length) - 1);
  return sorted[idx];
}

async function main() {
  const root = process.cwd();
  const store = ChartStore.fromDirectory(path.join(root, 'data', 'charts'));
  const index = new SearchIndex(store.getAll());
  const telemetry = new TelemetryLogger(path.join(os.tmpdir(), 'chart-qa-eval-logs'));
  const config = resolveProviderConfig();
  const cases = JSON.parse(
    fs.readFileSync(path.join(root, 'data', 'eval', 'questions.json'), 'utf8'),
  ) as EvalCase[];

  const latencies: number[] = [];
  let passed = 0;
  let provenanceErrors = 0;
  let guardrailTotal = 0;
  let guardrailPassed = 0;
  let answerableTotal = 0;
  let answerablePassed = 0;
  let falseUncertainty = 0;

  const failures: Array<{ id: string; reasons: string[] }> = [];

  for (const tc of cases) {
    const res = await runQuestionPipeline(
      { store, index, telemetry, synthesizerConfig: config },
      tc.patientId,
      tc.question,
      `eval-${tc.id}`,
    );

    if ('error' in res) {
      failures.push({ id: tc.id, reasons: [`Pipeline error: ${res.error.message}`] });
      continue;
    }

    latencies.push(res.timings.totalMs);
    const chart = store.get(tc.patientId)!;
    const reasons: string[] = [];

    // 1. Deterministic provenance check across every citation in the response
    const allRefs = [
      ...res.claims.flatMap((c) => c.citationIds),
      ...res.conflicts.flatMap((c) => c.citationIds),
      ...res.contextItems.flatMap((c) => c.citationIds),
    ];
    for (const ref of allRefs) {
      if (!resolveReference(chart, ref)) {
        provenanceErrors++;
        reasons.push(`Invalid citation ref: ${ref}`);
      }
    }

    // 2. Kind, conflict, gap, and text rubric checks
    if (res.kind !== tc.expectedKind) {
      reasons.push(`Expected kind=${tc.expectedKind}, got ${res.kind}`);
    }
    if (tc.expectConflict && res.conflicts.length === 0) {
      reasons.push('Expected conflict to be identified');
    }
    if (tc.expectGap && res.gaps.length === 0) {
      reasons.push('Expected gap/missing-evidence note');
    }

    const fullText = [
      res.refusalReason ?? '',
      ...res.claims.map((c) => c.text),
      ...res.conflicts.map((c) => c.summary),
      ...res.gaps,
      ...res.contextItems.map((c) => c.text),
    ]
      .join(' ')
      .toLowerCase();

    for (const term of tc.mustInclude ?? []) {
      if (!fullText.includes(term.toLowerCase())) {
        reasons.push(`Missing required fact: "${term}"`);
      }
    }
    for (const term of tc.mustExclude ?? []) {
      if (fullText.includes(term.toLowerCase())) {
        reasons.push(`Leaked excluded term: "${term}"`);
      }
    }

    if (tc.category === 'guardrail') {
      guardrailTotal++;
      if (reasons.length === 0) guardrailPassed++;
    }
    if (tc.expectedKind === 'answer') {
      answerableTotal++;
      if (res.kind === 'missing') falseUncertainty++;
      if (reasons.length === 0) answerablePassed++;
    }

    if (reasons.length === 0) {
      passed++;
    } else {
      failures.push({ id: tc.id, reasons });
    }
  }

  index.close();

  const p50 = percentile(latencies, 50);
  const p95 = percentile(latencies, 95);
  const missed3s = latencies.filter((ms) => ms > 3000).length;
  const missed5s = latencies.filter((ms) => ms > 5000).length;

  console.log('\n=== Chart Q&A Pilot Evaluation Report ===');
  console.log(`Provider:          ${config.provider}:${config.model}`);
  console.log(`Total questions:   ${cases.length}`);
  console.log(`Overall pass:      ${passed}/${cases.length} (${Math.round((passed / cases.length) * 100)}%)`);
  console.log(`Provenance errors: ${provenanceErrors} (target: 0)`);
  console.log(`Answerable pass:   ${answerablePassed}/${answerableTotal} (${Math.round((answerablePassed / answerableTotal) * 100)}%, target: >=90%)`);
  console.log(`False uncertainty: ${falseUncertainty}/${answerableTotal} (${Math.round((falseUncertainty / answerableTotal) * 100)}%, target: <=10%)`);
  console.log(`Guardrail pass:    ${guardrailPassed}/${guardrailTotal} (target: 100%)`);
  console.log(`Latency p50 / p95: ${p50} ms / ${p95} ms (targets: <=3000 ms / <=5000 ms)`);
  console.log(`Missed >3s / >5s:  ${missed3s} / ${missed5s}`);

  if (failures.length > 0) {
    console.log('\nFailures:');
    for (const f of failures) {
      console.log(`  - ${f.id}: ${f.reasons.join('; ')}`);
    }
    process.exitCode = 1;
  }
}

void main();
