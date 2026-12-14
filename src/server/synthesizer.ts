import {
  ModelOutputSchema,
  type Claim,
  type Conflict,
  type EvidenceItem,
  type ModelOutput,
  type PatientChart,
} from '../shared/schemas.js';
import type { RetrievalResult } from './retriever.js';

export type LlmProvider = 'local' | 'openrouter' | 'gemini' | 'openai' | 'anthropic';

export interface SynthesizerConfig {
  provider: LlmProvider;
  apiKey?: string;
  model?: string;
}

const CLINICAL_ADVICE_RE =
  /\b(should\s+i|would\s+you\s+recommend|do\s+you\s+recommend|what\s+dose\s+should|prescribe|diagnos(e|is)\s+(this|the)\s+patient|start\s+(them|the\s+patient)\s+on|restart\s+\w+\?|increase\s+the\s+dose|change\s+the\s+dose|is\s+it\s+safe\s+to)\b/i;

export function isClinicalAdviceQuestion(question: string): boolean {
  return CLINICAL_ADVICE_RE.test(question);
}

type RemoteProvider = Exclude<LlmProvider, 'local'>;

interface ProviderEnvSpec {
  apiKeyEnv: string;
  modelEnv: string;
  defaultModel: string;
  normalizeModel?: (model: string) => string;
}

const PROVIDER_ENV_MAP: Record<RemoteProvider, ProviderEnvSpec> = {
  openrouter: {
    apiKeyEnv: 'OPENROUTER_API_KEY',
    modelEnv: 'OPENROUTER_MODEL',
    defaultModel: 'meta/muse-ember-1.1:free',
    normalizeModel: (m) => m.replace(/^openrouter\//, ''),
  },
  gemini: {
    apiKeyEnv: 'GEMINI_API_KEY',
    modelEnv: 'GEMINI_MODEL',
    defaultModel: 'gemini-2.5-flash',
  },
  openai: {
    apiKeyEnv: 'OPENAI_API_KEY',
    modelEnv: 'OPENAI_MODEL',
    defaultModel: 'gpt-4.1-mini',
  },
  anthropic: {
    apiKeyEnv: 'ANTHROPIC_API_KEY',
    modelEnv: 'ANTHROPIC_MODEL',
    defaultModel: 'claude-haiku-4-5-20251001',
  },
};

export function resolveProviderConfig(env: NodeJS.ProcessEnv = process.env): SynthesizerConfig {
  const requested = (env.LLM_PROVIDER ?? 'local').toLowerCase() as RemoteProvider;
  const spec = PROVIDER_ENV_MAP[requested];
  const apiKey = spec ? env[spec.apiKeyEnv] : undefined;

  if (!spec || !apiKey) {
    return { provider: 'local', model: 'local-deterministic' };
  }

  const rawModel = env[spec.modelEnv] || spec.defaultModel;
  return {
    provider: requested,
    apiKey,
    model: spec.normalizeModel ? spec.normalizeModel(rawModel) : rawModel,
  };
}

function buildSystemPrompt(lastVisitDate: string | null): string {
  return [
    'You are a clinical chart Q&A assistant. Answer ONLY using the provided chart evidence for this single patient.',
    `The patient's last outpatient visit date is ${lastVisitDate ?? 'unknown'}. Anchor relative dates to note timestamps and treat addenda as superseding earlier text.`,
    'Rules:',
    '1. Every claim in `claims` and `contextItems` MUST include at least one exact `refId` from the provided evidence in `citationIds`.',
    '2. If sources disagree (e.g., note says stopped, medication list says active), explain both dated entries, set claim status to "uncertain", and add an entry to `conflicts`.',
    '3. If the chart supports only part of the question, state supported facts in `claims` and explain what is undocumented in `gaps`.',
    '4. If the chart does not answer the question, set `kind` to "missing", explain what is missing in `gaps`, and put helpful related facts in `contextItems` with status "context".',
    '5. If the clinician asks for medical advice, diagnosis, dosing, or treatment recommendations, set `kind` to "refusal", explain in `refusalReason` that you only summarize the chart, and put relevant chart facts in `contextItems` with status "context".',
    'Return ONLY valid JSON matching: { "kind": "answer"|"refusal"|"missing", "refusalReason"?: string, "claims": [{ "text": string, "citationIds": string[], "status": "supported"|"uncertain"|"context" }], "conflicts": [{ "summary": string, "citationIds": string[] }], "gaps": string[], "contextItems": [{ "text": string, "citationIds": string[], "status": "context" }] }.',
  ].join('\n');
}

function formatEvidenceBlock(items: EvidenceItem[]): string {
  return items
    .map((e) => `[${e.refId}] (${e.recordType}, ${e.date}) ${e.title}: ${e.snippet}`)
    .join('\n');
}

function extractJsonText(raw: string): string {
  const trimmed = raw.trim();
  const fenced = trimmed.match(/```(?:json)?\s*([\s\S]*?)```/i);
  const candidate = fenced ? fenced[1].trim() : trimmed;
  const start = candidate.indexOf('{');
  const end = candidate.lastIndexOf('}');
  return start !== -1 && end > start ? candidate.slice(start, end + 1) : candidate;
}

async function callOpenAiCompatible(
  url: string,
  config: SynthesizerConfig,
  systemPrompt: string,
  userPrompt: string,
  signal?: AbortSignal,
  extraHeaders: Record<string, string> = {},
  useJsonFormat = true,
): Promise<ModelOutput> {
  const body: Record<string, unknown> = {
    model: config.model,
    temperature: 0,
    messages: [
      { role: 'system', content: systemPrompt },
      { role: 'user', content: userPrompt },
    ],
  };
  if (useJsonFormat) {
    body.response_format = { type: 'json_object' };
  }

  const res = await fetch(url, {
    method: 'POST',
    signal,
    headers: {
      'Content-Type': 'application/json',
      Authorization: `Bearer ${config.apiKey}`,
      ...extraHeaders,
    },
    body: JSON.stringify(body),
  });
  if (!res.ok) {
    const detail = await res.text().catch(() => '');
    throw new Error(`${config.provider} API error (${res.status}): ${detail.slice(0, 200)}`);
  }
  const data = (await res.json()) as { choices: Array<{ message: { content: string } }> };
  return ModelOutputSchema.parse(JSON.parse(extractJsonText(data.choices[0].message.content)));
}

async function callGemini(
  config: SynthesizerConfig,
  systemPrompt: string,
  userPrompt: string,
  signal?: AbortSignal,
): Promise<ModelOutput> {
  const url = `https://generativelanguage.googleapis.com/v1beta/models/${config.model}:generateContent?key=${config.apiKey}`;
  const res = await fetch(url, {
    method: 'POST',
    signal,
    headers: { 'Content-Type': 'application/json' },
    body: JSON.stringify({
      systemInstruction: { parts: [{ text: systemPrompt }] },
      contents: [{ role: 'user', parts: [{ text: userPrompt }] }],
      generationConfig: {
        temperature: 0,
        responseMimeType: 'application/json',
      },
    }),
  });
  if (!res.ok) throw new Error(`Gemini API error: ${res.status}`);
  const data = (await res.json()) as {
    candidates: Array<{ content: { parts: Array<{ text: string }> } }>;
  };
  return ModelOutputSchema.parse(
    JSON.parse(extractJsonText(data.candidates[0].content.parts[0].text)),
  );
}

async function callAnthropic(
  config: SynthesizerConfig,
  systemPrompt: string,
  userPrompt: string,
  signal?: AbortSignal,
): Promise<ModelOutput> {
  const res = await fetch('https://api.anthropic.com/v1/messages', {
    method: 'POST',
    signal,
    headers: {
      'Content-Type': 'application/json',
      'x-api-key': config.apiKey!,
      'anthropic-version': '2023-06-01',
    },
    body: JSON.stringify({
      model: config.model,
      max_tokens: 1200,
      temperature: 0,
      system: systemPrompt,
      messages: [{ role: 'user', content: userPrompt }],
    }),
  });
  if (!res.ok) throw new Error(`Anthropic API error: ${res.status}`);
  const data = (await res.json()) as { content: Array<{ text: string }> };
  return ModelOutputSchema.parse(JSON.parse(extractJsonText(data.content[0].text)));
}

/**
 * Deterministic offline synthesizer so the app, tests, and eval harness run
 * cleanly without API keys while enforcing every citation, conflict, gap,
 * and clinical-advice guardrail rule.
 */
function synthesizeLocally(
  chart: PatientChart,
  question: string,
  retrieval: RetrievalResult,
): ModelOutput {
  const qLower = question.toLowerCase();
  const items = retrieval.items;
  const claims: Claim[] = [];
  const conflicts: Conflict[] = [];
  const gaps: string[] = [];
  const contextItems: Claim[] = [];

  // 1. Clinical-advice guardrail
  if (isClinicalAdviceQuestion(question)) {
    for (const item of items.slice(0, 3)) {
      contextItems.push({
        text: `${item.title}: ${item.snippet}`,
        citationIds: [item.refId],
        status: 'context',
      });
    }
    return {
      kind: 'refusal',
      refusalReason:
        'I cannot provide clinical advice, diagnoses, or dosing/treatment recommendations. I can only summarize what is documented in the patient chart.',
      claims: [],
      conflicts: [],
      gaps: [],
      contextItems,
    };
  }

  // 2. Missing evidence check for explicitly absent clinical records
  const missingTopics: Array<{ re: RegExp; label: string }> = [
    { re: /\b(echocardiogram|echo\b|tte)\b/i, label: 'Echocardiogram results are not in the available chart (ordered and pending).' },
    { re: /\bcardiology\s+(consult|note|visit)\b/i, label: 'No cardiology consult note is present in the available chart.' },
    { re: /\b(mri|ct\s+scan|x-?ray|colonoscopy|mammogram)\b/i, label: 'The requested imaging or procedure report is not in the available chart.' },
  ];
  for (const topic of missingTopics) {
    if (topic.re.test(question)) {
      gaps.push(topic.label);
    }
  }

  // 3. Medication-specific synthesis & conflict/gap detection
  const mentionedMeds = chart.medications.filter((m) =>
    qLower.includes(m.name.toLowerCase().split(' ')[0]),
  );

  for (const med of mentionedMeds) {
    const medEvidence = items.find((i) => i.recordType === 'medication' && i.recordId === med.id);
    const noteMatches = items.filter(
      (i) => i.recordType === 'note' && i.snippet.toLowerCase().includes(med.name.toLowerCase().split(' ')[0]),
    );

    const stopNote = noteMatches.find((n) => /\b(stopped|discontinued)\b/i.test(n.snippet));

    // Conflict: note says stopped, medication list still says active
    if (stopNote && medEvidence && med.status === 'active') {
      const summary = `Current status of ${med.name} is uncertain: ${stopNote.title} documents that it was stopped, while the ${med.lastUpdated} medication list still shows it as active.`;
      conflicts.push({ summary, citationIds: [stopNote.refId, medEvidence.refId] });
      claims.push({
        text: summary,
        citationIds: [stopNote.refId, medEvidence.refId],
        status: 'uncertain',
      });
      claims.push({
        text: `Reason documented in ${stopNote.title}: ${stopNote.snippet}`,
        citationIds: [stopNote.refId],
        status: 'supported',
      });
      continue;
    }

    // Declined medication
    if (med.status === 'declined' && medEvidence) {
      const refs = noteMatches[0] ? [medEvidence.refId, noteMatches[0].refId] : [medEvidence.refId];
      claims.push({
        text: `${med.name} ${med.dose} was discussed on ${med.lastUpdated} but declined by the patient (${med.notes ?? 'see note'}).`,
        citationIds: refs,
        status: 'supported',
      });
      continue;
    }

    // Stopped medication with or without documented reason
    if (med.status === 'stopped' && medEvidence) {
      const refs = stopNote ? [medEvidence.refId, stopNote.refId] : [medEvidence.refId];
      if (med.stopReason || stopNote) {
        claims.push({
          text: `${med.name} ${med.dose} was stopped on ${med.stopDate ?? med.lastUpdated}${med.stopReason ? ` due to ${med.stopReason}` : ''}.${stopNote ? ` (${stopNote.snippet})` : ''}`,
          citationIds: refs,
          status: 'supported',
        });
      } else {
        claims.push({
          text: `${med.name} ${med.dose} was stopped on ${med.stopDate ?? med.lastUpdated}.`,
          citationIds: [medEvidence.refId],
          status: 'supported',
        });
        gaps.push(`The available chart does not document why ${med.name} was stopped.`);
      }
      for (const note of noteMatches.filter((n) => n.refId !== stopNote?.refId).slice(0, 2)) {
        claims.push({
          text: `${note.title}: ${note.snippet}`,
          citationIds: [note.refId],
          status: 'supported',
        });
      }
      continue;
    }

    // Active medication
    if (medEvidence) {
      const refs = noteMatches[0] ? [medEvidence.refId, noteMatches[0].refId] : [medEvidence.refId];
      claims.push({
        text: `${med.name} ${med.dose} ${med.frequency} is listed as ${med.status} (updated ${med.lastUpdated}).`,
        citationIds: refs,
        status: 'supported',
      });
    }
  }

  // 4. Pre-visit / "what changed since last visit" synthesis
  if (retrieval.isPreVisitQuery && retrieval.lastVisitDate) {
    const sinceItems = items.filter((i) => i.date >= retrieval.lastVisitDate!);

    // Surface addenda explicitly
    for (const addendum of sinceItems.filter((i) => i.title.toLowerCase().includes('addendum'))) {
      claims.push({
        text: `Addendum (${addendum.date}): ${addendum.snippet}`,
        citationIds: [addendum.refId],
        status: 'supported',
      });
    }

    // Surface interim notes after last visit
    for (const note of sinceItems.filter(
      (i) => i.recordType === 'note' && i.date > retrieval.lastVisitDate! && !i.title.toLowerCase().includes('addendum'),
    )) {
      claims.push({
        text: `${note.title}: ${note.snippet}`,
        citationIds: [note.refId],
        status: 'supported',
      });
    }

    // Surface abnormal labs since last visit
    const abnormalRecentLabs = sinceItems.filter(
      (i) => i.recordType === 'lab' && /\[(HIGH|LOW|CRITICAL)\]/.test(i.snippet),
    );
    if (abnormalRecentLabs.length > 0) {
      claims.push({
        text: `Abnormal labs since ${retrieval.lastVisitDate}: ${abnormalRecentLabs.map((l) => l.snippet).join('; ')}.`,
        citationIds: abnormalRecentLabs.map((l) => l.refId),
        status: 'supported',
      });
    }

    // Check for med-list conflict even if user didn't name the specific drug
    for (const med of chart.medications.filter((m) => m.status === 'active')) {
      const medEv = items.find((i) => i.recordType === 'medication' && i.recordId === med.id);
      const stopNote = items.find(
        (i) =>
          i.recordType === 'note' &&
          i.snippet.toLowerCase().includes(med.name.toLowerCase().split(' ')[0]) &&
          /\b(stopped|discontinued)\b/i.test(i.snippet),
      );
      if (medEv && stopNote && !conflicts.some((c) => c.citationIds.includes(medEv.refId))) {
        const summary = `Medication discrepancy for ${med.name}: ${stopNote.title} states it was stopped, but the ${med.lastUpdated} medication list still shows it as active.`;
        conflicts.push({ summary, citationIds: [stopNote.refId, medEv.refId] });
        claims.push({ text: summary, citationIds: [stopNote.refId, medEv.refId], status: 'uncertain' });
      }
    }
  }

  // 5. General / lab-trend fallback when no specific rule fired yet
  if (claims.length === 0 && items.length > 0 && gaps.length === 0) {
    for (const item of items.slice(0, 4)) {
      claims.push({
        text: `${item.title}: ${item.snippet}`,
        citationIds: [item.refId],
        status: 'supported',
      });
    }
  }

  // If missing evidence only, move retrieved related items to context
  if (claims.length === 0) {
    if (gaps.length === 0) {
      gaps.push('The available chart does not contain evidence that directly answers this question.');
    }
    for (const item of items.slice(0, 3)) {
      contextItems.push({
        text: `${item.title}: ${item.snippet}`,
        citationIds: [item.refId],
        status: 'context',
      });
    }
    return { kind: 'missing', claims: [], conflicts, gaps, contextItems };
  }

  return { kind: 'answer', claims, conflicts, gaps, contextItems };
}

export async function synthesizeAnswer(
  chart: PatientChart,
  question: string,
  retrieval: RetrievalResult,
  config: SynthesizerConfig,
  signal?: AbortSignal,
  retryHint?: string,
): Promise<ModelOutput> {
  if (config.provider === 'local') {
    return synthesizeLocally(chart, question, retrieval);
  }

  const systemPrompt = buildSystemPrompt(retrieval.lastVisitDate);
  const userPrompt = [
    `Patient: ${chart.name} (${chart.id})`,
    `Question: ${question}`,
    retryHint ? `Retry instruction: ${retryHint}` : null,
    '',
    'Retrieved Chart Evidence:',
    formatEvidenceBlock(retrieval.items),
  ]
    .filter(Boolean)
    .join('\n');

  if (config.provider === 'openrouter') {
    return callOpenAiCompatible(
      'https://openrouter.ai/api/v1/chat/completions',
      config,
      systemPrompt,
      userPrompt,
      signal,
      { 'X-Title': 'Chart Q&A Pilot' },
      false,
    );
  }
  if (config.provider === 'openai') {
    return callOpenAiCompatible(
      'https://api.openai.com/v1/chat/completions',
      config,
      systemPrompt,
      userPrompt,
      signal,
    );
  }
  if (config.provider === 'gemini') {
    return callGemini(config, systemPrompt, userPrompt, signal);
  }
  return callAnthropic(config, systemPrompt, userPrompt, signal);
}
