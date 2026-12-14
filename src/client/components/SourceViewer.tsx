import { useEffect, useRef } from 'react';
import { resolveReference } from '../../shared/references.js';
import type { PatientChart } from '../../shared/schemas.js';

interface Props {
  chart: PatientChart | null;
  activeRefId: string | null;
  relatedRefs: string[];
  onSelectRef: (refId: string) => void;
}

export function SourceViewer({ chart, activeRefId, relatedRefs, onSelectRef }: Props) {
  const highlightRef = useRef<HTMLDivElement | HTMLTableRowElement | null>(null);

  useEffect(() => {
    highlightRef.current?.scrollIntoView({ behavior: 'smooth', block: 'center' });
  }, [activeRefId]);

  if (!chart) {
    return <div className="empty-state">Loading chart…</div>;
  }

  if (!activeRefId) {
    return (
      <div className="empty-state">
        Select any citation badge <strong>[1]</strong> to open the full source note, medication entry, or lab result here with the supporting evidence highlighted.
      </div>
    );
  }

  const resolved = resolveReference(chart, activeRefId);
  if (!resolved) {
    return (
      <div className="callout callout-danger">
        Citation reference could not be resolved in {chart.name}’s chart.
      </div>
    );
  }

  return (
    <div>
      {relatedRefs.length > 1 && (
        <div className="sample-chips" style={{ marginBottom: 10 }}>
          {relatedRefs.map((ref, idx) => (
            <button
              key={ref}
              type="button"
              className={`cite-btn ${ref === activeRefId ? 'active' : ''}`}
              onClick={() => onSelectRef(ref)}
            >
              Source {idx + 1}
            </button>
          ))}
        </div>
      )}

      {resolved.kind === 'note' && (
        <>
          <div className="source-header">
            <div>
              <h2>{resolved.note.title}</h2>
              <div style={{ fontSize: 12, color: 'var(--muted)' }}>
                {resolved.note.date} · {resolved.note.author} · {resolved.note.encounterType.toUpperCase()}
              </div>
            </div>
            <span className="pill">Clinical Note</span>
          </div>
          <div style={{ marginTop: 12 }}>
            {resolved.note.passages.map((p) => {
              const isTarget = p.id === resolved.passageId;
              return (
                <div
                  key={p.id}
                  ref={isTarget ? (highlightRef as React.RefObject<HTMLDivElement>) : null}
                  className={`passage-card ${isTarget ? 'highlighted' : ''}`}
                >
                  <div className="passage-section">{p.section}</div>
                  <div>{p.text}</div>
                </div>
              );
            })}
          </div>
        </>
      )}

      {resolved.kind === 'medication' && (
        <>
          <div className="source-header">
            <h2>Medication History</h2>
            <span className="pill">Medication List</span>
          </div>
          <table className="data-table" style={{ marginTop: 10 }}>
            <thead>
              <tr>
                <th>Medication</th>
                <th>Status</th>
                <th>Updated</th>
                <th>Details</th>
              </tr>
            </thead>
            <tbody>
              {chart.medications.map((m) => {
                const isTarget = m.id === resolved.medication.id;
                return (
                  <tr
                    key={m.id}
                    ref={isTarget ? (highlightRef as React.RefObject<HTMLTableRowElement>) : null}
                    className={isTarget ? 'highlighted' : ''}
                  >
                    <td>
                      <strong>{m.name}</strong>
                      <div>{m.dose} {m.frequency}</div>
                    </td>
                    <td>{m.status}</td>
                    <td>{m.lastUpdated}</td>
                    <td>
                      {m.stopReason && <div>Stop reason: {m.stopReason}</div>}
                      {m.notes && <div>{m.notes}</div>}
                      <div style={{ fontSize: 11, color: 'var(--muted)' }}>
                        Source: {m.source === 'med_list' ? 'Medication List' : 'Order/Note'}
                      </div>
                    </td>
                  </tr>
                );
              })}
            </tbody>
          </table>
        </>
      )}

      {resolved.kind === 'lab' && (
        <>
          <div className="source-header">
            <h2>Laboratory Results</h2>
            <span className="pill">Labs</span>
          </div>
          <table className="data-table" style={{ marginTop: 10 }}>
            <thead>
              <tr>
                <th>Date</th>
                <th>Test</th>
                <th>Result</th>
                <th>Reference</th>
              </tr>
            </thead>
            <tbody>
              {chart.labs.map((l) => {
                const isTarget = l.id === resolved.lab.id;
                return (
                  <tr
                    key={l.id}
                    ref={isTarget ? (highlightRef as React.RefObject<HTMLTableRowElement>) : null}
                    className={isTarget ? 'highlighted' : ''}
                  >
                    <td>{l.date}</td>
                    <td>
                      <strong>{l.testName}</strong> ({l.panel})
                    </td>
                    <td>
                      {l.value} {l.unit}{' '}
                      {l.flag !== 'normal' && (
                        <span className="pill pill-danger">{l.flag}</span>
                      )}
                    </td>
                    <td>{l.referenceRange}</td>
                  </tr>
                );
              })}
            </tbody>
          </table>
        </>
      )}
    </div>
  );
}
