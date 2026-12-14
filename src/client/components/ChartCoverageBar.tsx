import type { ChartCoverage } from '../../shared/schemas.js';

interface Props {
  coverage: ChartCoverage | null;
}

export function ChartCoverageBar({ coverage }: Props) {
  if (!coverage) return null;

  return (
    <div className="coverage-bar" role="status">
      <span>
        <strong>Chart coverage:</strong> {coverage.noteCount} notes ·{' '}
        {coverage.medicationCount} medications · {coverage.labCount} labs (
        {coverage.earliestDate ?? '—'} to {coverage.latestDate ?? '—'}) ·{' '}
        <strong>Last visit:</strong> {coverage.lastVisitDate ?? '—'} (
        {coverage.lastVisitTitle ?? 'N/A'})
      </span>
      <span>{coverage.excludedNote}</span>
    </div>
  );
}
