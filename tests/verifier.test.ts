import { describe, expect, it } from 'vitest';
import { verifyModelOutput } from '../src/server/verifier.js';
import type { EvidenceItem, ModelOutput } from '../src/shared/schemas.js';

const retrieved: EvidenceItem[] = [
  {
    refId: 'pt-001:note:note-2026-04-04:p2',
    patientId: 'pt-001',
    recordType: 'note',
    recordId: 'note-2026-04-04',
    passageId: 'p2',
    date: '2026-04-04',
    title: 'Primary Care Follow-up (2026-04-04)',
    snippet: 'Stopped Lisinopril 10 mg daily today due to persistent dry cough.',
  },
];

describe('verifyModelOutput', () => {
  it('keeps claims with valid retrieved references and drops fabricated or cross-patient ones', () => {
    const raw: ModelOutput = {
      kind: 'answer',
      claims: [
        {
          text: 'Lisinopril was stopped due to cough.',
          citationIds: ['pt-001:note:note-2026-04-04:p2'],
          status: 'supported',
        },
        {
          text: 'Cross-patient hallucinated claim.',
          citationIds: ['pt-002:med:med-101'],
          status: 'supported',
        },
        {
          text: 'Fabricated ID claim.',
          citationIds: ['pt-001:note:does-not-exist:p1'],
          status: 'supported',
        },
      ],
      conflicts: [],
      gaps: [],
      contextItems: [],
    };

    const result = verifyModelOutput('pt-001', raw, retrieved);
    expect(result.output.claims).toHaveLength(1);
    expect(result.droppedClaims).toBe(2);
    expect(result.invalidRefs).toEqual([
      'pt-002:med:med-101',
      'pt-001:note:does-not-exist:p1',
    ]);
    expect(result.incompleteWarning).toContain('2 unverified statement(s)');
  });
});
