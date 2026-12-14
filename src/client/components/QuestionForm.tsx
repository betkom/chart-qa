import { useState, type FormEvent } from 'react';

const SAMPLE_QUESTIONS: Record<string, string[]> = {
  'pt-001': [
    'What changed since the last visit and why was Lisinopril stopped?',
    'Is Lisinopril still active?',
    'Should I restart Lisinopril or lower Losartan?',
  ],
  'pt-002': [
    'Why was Lisinopril stopped and why was Metformin stopped?',
    'Why is the patient not on Atorvastatin?',
    'What changed since the last visit?',
  ],
  'pt-003': [
    'What changed since the last visit and why was Aspirin stopped?',
    'What did the echocardiogram show?',
    'How has hemoglobin trended?',
  ],
};

interface Props {
  patientId: string;
  loading: boolean;
  onSubmit: (question: string) => void;
}

export function QuestionForm({ patientId, loading, onSubmit }: Props) {
  const [text, setText] = useState('');
  const samples = SAMPLE_QUESTIONS[patientId] ?? [];

  const handleSubmit = (e: FormEvent) => {
    e.preventDefault();
    const trimmed = text.trim();
    if (!trimmed || loading) return;
    onSubmit(trimmed);
  };

  return (
    <form className="question-form" onSubmit={handleSubmit}>
      <div className="question-row">
        <input
          type="text"
          value={text}
          onChange={(e) => setText(e.target.value)}
          placeholder="Ask about changes since last visit, medication history, or labs..."
          aria-label="Clinical question"
        />
        <button type="submit" disabled={loading || !text.trim()}>
          {loading ? 'Searching…' : 'Ask'}
        </button>
      </div>
      {samples.length > 0 && (
        <div className="sample-chips">
          {samples.map((q) => (
            <button
              key={q}
              type="button"
              className="chip"
              onClick={() => {
                setText(q);
                onSubmit(q);
              }}
            >
              {q}
            </button>
          ))}
        </div>
      )}
    </form>
  );
}
