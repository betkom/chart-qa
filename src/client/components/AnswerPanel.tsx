import { useState } from 'react';
import type {
  Claim,
  EvidenceItem,
  FeedbackInput,
  VerifiedAnswer,
} from '../../shared/schemas.js';

interface Props {
  acknowledged: boolean;
  ackMs: number | null;
  preliminary: { excerpt: EvidenceItem; elapsedMs: number } | null;
  answer: VerifiedAnswer | null;
  error: { message: string; retryable: boolean } | null;
  activeRefId: string | null;
  onSelectCitation: (refId: string, relatedRefs?: string[]) => void;
  onRetry: () => void;
  onFeedback: (rating: FeedbackInput['rating']) => void;
}

function buildCitationIndex(answer: VerifiedAnswer): Map<string, number> {
  const map = new Map<string, number>();
  let idx = 1;
  const register = (refs: string[]) => {
    for (const ref of refs) {
      if (!map.has(ref)) map.set(ref, idx++);
    }
  };
  for (const c of answer.claims) register(c.citationIds);
  for (const c of answer.conflicts) register(c.citationIds);
  for (const c of answer.contextItems) register(c.citationIds);
  return map;
}

export function AnswerPanel({
  acknowledged,
  ackMs,
  preliminary,
  answer,
  error,
  activeRefId,
  onSelectCitation,
  onRetry,
  onFeedback,
}: Props) {
  const [feedbackSent, setFeedbackSent] = useState<FeedbackInput['rating'] | null>(null);

  if (!acknowledged && !answer && !error) {
    return (
      <div className="empty-state">
        Ask a question about this patient’s chart to see a cited answer and open the supporting source beside it.
      </div>
    );
  }

  const citeIndex = answer ? buildCitationIndex(answer) : new Map<string, number>();

  const renderBadges = (refs: string[]) =>
    refs.map((refId) => (
      <button
        key={refId}
        type="button"
        className={`cite-btn ${activeRefId === refId ? 'active' : ''}`}
        onClick={() => onSelectCitation(refId, refs)}
        title={answer?.citations[refId]?.title ?? refId}
      >
        [{citeIndex.get(refId) ?? '?'}]
      </button>
    ));

  const renderClaimList = (items: Claim[]) => (
    <ul className="claim-list">
      {items.map((claim, i) => (
        <li
          key={i}
          className={`claim-item ${claim.status === 'uncertain' ? 'uncertain' : ''}`}
        >
          {claim.status === 'uncertain' && (
            <span className="pill pill-warn" style={{ marginRight: 6 }}>
              Uncertain
            </span>
          )}
          {claim.text}
          {renderBadges(claim.citationIds)}
        </li>
      ))}
    </ul>
  );

  return (
    <>
      {error && (
        <div className="callout callout-danger" role="alert">
          <strong>Unable to complete answer:</strong> {error.message}
          {error.retryable && (
            <div style={{ marginTop: 8 }}>
              <button type="button" className="chip" onClick={onRetry}>
                Retry question
              </button>
            </div>
          )}
        </div>
      )}

      {!answer && acknowledged && (
        <div className="callout callout-prelim">
          <span className="pill">Searching chart</span>
          {ackMs !== null && (
            <span style={{ marginLeft: 8, fontSize: 12, color: 'var(--muted)' }}>
              Acknowledged in {ackMs} ms
            </span>
          )}
          {preliminary && (
            <div style={{ marginTop: 8 }}>
              <div className="section-title">
                Preliminary match ({preliminary.elapsedMs} ms) — verifying full answer…
              </div>
              <div>
                <strong>{preliminary.excerpt.title}:</strong> {preliminary.excerpt.snippet}
                <button
                  type="button"
                  className="cite-btn"
                  onClick={() => onSelectCitation(preliminary.excerpt.refId)}
                >
                  Open
                </button>
              </div>
            </div>
          )}
        </div>
      )}

      {answer && (
        <>
          {answer.kind === 'refusal' && (
            <div className="callout callout-warn">
              <strong>Out of scope (Chart summary only):</strong> {answer.refusalReason}
            </div>
          )}

          {answer.incompleteWarning && (
            <div className="callout callout-warn">{answer.incompleteWarning}</div>
          )}

          {answer.conflicts.length > 0 && (
            <div className="callout callout-warn">
              <div className="section-title">Conflicting chart sources</div>
              {answer.conflicts.map((conflict, i) => (
                <div key={i}>
                  {conflict.summary}
                  {renderBadges(conflict.citationIds)}
                </div>
              ))}
            </div>
          )}

          {answer.claims.length > 0 && (
            <div>
              <div className="section-title">Verified chart findings</div>
              {renderClaimList(answer.claims)}
            </div>
          )}

          {answer.gaps.length > 0 && (
            <div className="callout">
              <div className="section-title">Not documented in available chart</div>
              <ul style={{ margin: 0, paddingLeft: 18 }}>
                {answer.gaps.map((gap, i) => (
                  <li key={i}>{gap}</li>
                ))}
              </ul>
            </div>
          )}

          {answer.contextItems.length > 0 && (
            <div>
              <div className="section-title">Related chart context</div>
              {renderClaimList(answer.contextItems)}
            </div>
          )}

          <div className="meta-row">
            <span>
              Total {answer.timings.totalMs} ms (retrieval {answer.timings.retrievalMs} ms ·
              synthesis {answer.timings.synthesisMs} ms · verify {answer.timings.verificationMs} ms)
              · {answer.provider}
            </span>
            <div className="feedback-row">
              <span>Feedback:</span>
              {(['accurate', 'bad_citation', 'incomplete'] as const).map((rating) => (
                <button
                  key={rating}
                  type="button"
                  className={feedbackSent === rating ? 'selected' : ''}
                  onClick={() => {
                    setFeedbackSent(rating);
                    onFeedback(rating);
                  }}
                >
                  {rating === 'accurate'
                    ? 'Accurate'
                    : rating === 'bad_citation'
                      ? 'Bad citation'
                      : 'Incomplete'}
                </button>
              ))}
            </div>
          </div>
        </>
      )}
    </>
  );
}
