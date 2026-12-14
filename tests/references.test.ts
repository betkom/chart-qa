import path from 'node:path';
import { describe, expect, it } from 'vitest';
import { ChartStore } from '../src/server/chartStore.js';
import {
  formatLabRef,
  formatMedicationRef,
  formatNoteRef,
  resolveReference,
} from '../src/shared/references.js';

const store = ChartStore.fromDirectory(path.join(process.cwd(), 'data', 'charts'));

describe('citation reference resolution', () => {
  it('resolves note passages, medications, and labs for the matching patient', () => {
    const pt1 = store.get('pt-001')!;

    const noteRef = resolveReference(pt1, formatNoteRef('pt-001', 'note-2026-04-04', 'p2'));
    expect(noteRef?.kind).toBe('note');
    if (noteRef?.kind === 'note') {
      expect(noteRef.text).toContain('Stopped Lisinopril 10 mg daily');
    }

    const medRef = resolveReference(pt1, formatMedicationRef('pt-001', 'med-001'));
    expect(medRef?.kind).toBe('medication');

    const labRef = resolveReference(pt1, formatLabRef('pt-001', 'lab-004'));
    expect(labRef?.kind).toBe('lab');
  });

  it('rejects cross-patient and nonexistent references', () => {
    const pt1 = store.get('pt-001')!;
    expect(resolveReference(pt1, formatMedicationRef('pt-002', 'med-101'))).toBeNull();
    expect(resolveReference(pt1, formatNoteRef('pt-001', 'note-2026-04-04', 'p99'))).toBeNull();
    expect(resolveReference(pt1, 'invalid-ref')).toBeNull();
  });
});
