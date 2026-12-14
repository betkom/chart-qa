import { useEffect, useRef, useState } from 'react';
import type {
  ChartCoverage,
  EvidenceItem,
  FeedbackInput,
  PatientChart,
  VerifiedAnswer,
} from '../shared/schemas.js';
import {
  fetchPatientChart,
  fetchPatients,
  sendFeedback,
  streamAsk,
  type PatientSummary,
} from './api.js';
import { AnswerPanel } from './components/AnswerPanel.js';
import { ChartCoverageBar } from './components/ChartCoverageBar.js';
import { PatientPicker } from './components/PatientPicker.js';
import { QuestionForm } from './components/QuestionForm.js';
import { SourceViewer } from './components/SourceViewer.js';

export function App() {
  const [patients, setPatients] = useState<PatientSummary[]>([]);
  const [selectedPatientId, setSelectedPatientId] = useState('');
  const [chart, setChart] = useState<PatientChart | null>(null);
  const [coverage, setCoverage] = useState<ChartCoverage | null>(null);

  const [lastQuestion, setLastQuestion] = useState('');
  const [loading, setLoading] = useState(false);
  const [acknowledged, setAcknowledged] = useState(false);
  const [ackMs, setAckMs] = useState<number | null>(null);
  const [preliminary, setPreliminary] = useState<{
    excerpt: EvidenceItem;
    elapsedMs: number;
  } | null>(null);
  const [answer, setAnswer] = useState<VerifiedAnswer | null>(null);
  const [error, setError] = useState<{ message: string; retryable: boolean } | null>(null);

  const [activeRefId, setActiveRefId] = useState<string | null>(null);
  const [relatedRefs, setRelatedRefs] = useState<string[]>([]);

  const abortRef = useRef<AbortController | null>(null);
  const activeRequestIdRef = useRef<string | null>(null);

  useEffect(() => {
    const controller = new AbortController();
    fetchPatients(controller.signal)
      .then((list) => {
        setPatients(list);
        if (list[0]) setSelectedPatientId(list[0].id);
      })
      .catch(() => {});
    return () => controller.abort();
  }, []);

  useEffect(() => {
    if (!selectedPatientId) return;

    // Cancel any in-flight ask request and clear previous patient's state immediately.
    abortRef.current?.abort();
    activeRequestIdRef.current = null;
    setLoading(false);
    setAcknowledged(false);
    setAckMs(null);
    setPreliminary(null);
    setAnswer(null);
    setError(null);
    setActiveRefId(null);
    setRelatedRefs([]);

    const controller = new AbortController();
    fetchPatientChart(selectedPatientId, controller.signal)
      .then((data) => {
        setChart(data.chart);
        setCoverage(data.coverage);
      })
      .catch(() => {});

    return () => controller.abort();
  }, [selectedPatientId]);

  const askQuestion = async (question: string) => {
    if (!selectedPatientId) return;

    abortRef.current?.abort();
    const controller = new AbortController();
    abortRef.current = controller;

    const requestId = crypto.randomUUID();
    activeRequestIdRef.current = requestId;
    const submittedAt = performance.now();

    setLastQuestion(question);
    setLoading(true);
    setAcknowledged(true);
    setAckMs(Math.round(performance.now() - submittedAt));
    setPreliminary(null);
    setAnswer(null);
    setError(null);
    setActiveRefId(null);
    setRelatedRefs([]);

    try {
      await streamAsk(
        selectedPatientId,
        question,
        requestId,
        (event) => {
          // Ignore stale events from a superseded or cancelled request.
          if (activeRequestIdRef.current !== event.requestId) return;

          if (event.type === 'ack') {
            setCoverage(event.coverage);
          } else if (event.type === 'preliminary') {
            setPreliminary({ excerpt: event.excerpt, elapsedMs: event.elapsedMs });
          } else if (event.type === 'answer') {
            setPreliminary(null);
            setAnswer(event.answer);
            setLoading(false);
          } else if (event.type === 'error') {
            setError({ message: event.message, retryable: event.retryable });
            setLoading(false);
          }
        },
        controller.signal,
      );
    } catch (err) {
      if (controller.signal.aborted) return;
      setError({
        message: err instanceof Error ? err.message : 'Network error',
        retryable: true,
      });
      setLoading(false);
    }
  };

  const handleFeedback = (rating: FeedbackInput['rating']) => {
    if (!answer) return;
    void sendFeedback({
      requestId: answer.requestId,
      patientId: answer.patientId,
      rating,
    });
  };

  return (
    <div className="app-shell">
      <header className="top-bar">
        <div className="brand">
          <h1>Chart Q&amp;A</h1>
          <span className="pill">Pilot · Fictional Charts</span>
        </div>
        <PatientPicker
          patients={patients}
          selectedId={selectedPatientId}
          onSelect={setSelectedPatientId}
        />
      </header>

      <ChartCoverageBar coverage={coverage} />

      <main className="workspace">
        <section className="panel" aria-label="Question and cited answer">
          <QuestionForm
            patientId={selectedPatientId}
            loading={loading}
            onSubmit={askQuestion}
          />
          <AnswerPanel
            acknowledged={acknowledged}
            ackMs={ackMs}
            preliminary={preliminary}
            answer={answer}
            error={error}
            activeRefId={activeRefId}
            onSelectCitation={(refId, related = [refId]) => {
              setActiveRefId(refId);
              setRelatedRefs(related);
            }}
            onRetry={() => askQuestion(lastQuestion)}
            onFeedback={handleFeedback}
          />
        </section>

        <section className="panel" aria-label="Chart source viewer">
          <SourceViewer
            chart={chart}
            activeRefId={activeRefId}
            relatedRefs={relatedRefs}
            onSelectRef={setActiveRefId}
          />
        </section>
      </main>
    </div>
  );
}
