import type {
  ChartCoverage,
  FeedbackInput,
  PatientChart,
  SseEvent,
} from '../shared/schemas.js';

export interface PatientSummary {
  id: string;
  name: string;
  dob: string;
  mrn: string;
  summary: string;
  coverage: ChartCoverage;
}

export async function fetchPatients(signal?: AbortSignal): Promise<PatientSummary[]> {
  const res = await fetch('/api/patients', { signal });
  if (!res.ok) throw new Error(`Failed to load patients (${res.status})`);
  const data = (await res.json()) as { patients: PatientSummary[] };
  return data.patients;
}

export async function fetchPatientChart(
  patientId: string,
  signal?: AbortSignal,
): Promise<{ chart: PatientChart; coverage: ChartCoverage }> {
  const res = await fetch(`/api/patients/${encodeURIComponent(patientId)}`, { signal });
  if (!res.ok) throw new Error(`Failed to load chart (${res.status})`);
  return (await res.json()) as { chart: PatientChart; coverage: ChartCoverage };
}

export async function streamAsk(
  patientId: string,
  question: string,
  requestId: string,
  onEvent: (event: SseEvent) => void,
  signal?: AbortSignal,
): Promise<void> {
  const res = await fetch('/api/ask', {
    method: 'POST',
    signal,
    headers: { 'Content-Type': 'application/json' },
    body: JSON.stringify({ patientId, question, requestId }),
  });

  if (!res.ok || !res.body) {
    throw new Error(`Ask request failed (${res.status})`);
  }

  const reader = res.body.getReader();
  const decoder = new TextDecoder();
  let buffer = '';

  while (true) {
    const { done, value } = await reader.read();
    if (done) break;
    buffer += decoder.decode(value, { stream: true });

    const chunks = buffer.split('\n\n');
    buffer = chunks.pop() ?? '';

    for (const chunk of chunks) {
      const dataLines = chunk
        .split('\n')
        .filter((line) => line.startsWith('data:'))
        .map((line) => line.slice(5).trim());

      if (dataLines.length === 0) continue;
      const event = JSON.parse(dataLines.join('\n')) as SseEvent;
      onEvent(event);
    }
  }
}

export async function sendFeedback(feedback: FeedbackInput): Promise<void> {
  await fetch('/api/feedback', {
    method: 'POST',
    headers: { 'Content-Type': 'application/json' },
    body: JSON.stringify(feedback),
  });
}
