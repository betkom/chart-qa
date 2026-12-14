import { z } from 'zod';

export const PassageSchema = z.object({
  id: z.string().min(1),
  section: z.string().min(1),
  text: z.string().min(1),
});

export const EncounterTypeSchema = z.enum([
  'pcp',
  'specialist',
  'ed',
  'urgent_care',
  'phone',
  'addendum',
]);

export const ClinicalNoteSchema = z.object({
  id: z.string().min(1),
  date: z.string().regex(/^\d{4}-\d{2}-\d{2}$/),
  encounterType: EncounterTypeSchema,
  title: z.string().min(1),
  author: z.string().min(1),
  amendsNoteId: z.string().optional(),
  passages: z.array(PassageSchema).min(1),
});

export const MedicationEntrySchema = z.object({
  id: z.string().min(1),
  name: z.string().min(1),
  dose: z.string().min(1),
  frequency: z.string().min(1),
  status: z.enum(['active', 'stopped', 'held', 'declined']),
  startDate: z.string().optional(),
  stopDate: z.string().optional(),
  lastUpdated: z.string().regex(/^\d{4}-\d{2}-\d{2}$/),
  source: z.enum(['med_list', 'note_order']),
  stopReason: z.string().optional(),
  notes: z.string().optional(),
});

export const LabResultSchema = z.object({
  id: z.string().min(1),
  panel: z.string().min(1),
  testName: z.string().min(1),
  value: z.string().min(1),
  unit: z.string(),
  referenceRange: z.string(),
  flag: z.enum(['normal', 'high', 'low', 'critical']),
  date: z.string().regex(/^\d{4}-\d{2}-\d{2}$/),
});

export const PatientChartSchema = z.object({
  id: z.string().min(1),
  name: z.string().min(1),
  dob: z.string().regex(/^\d{4}-\d{2}-\d{2}$/),
  mrn: z.string().min(1),
  summary: z.string().min(1),
  notes: z.array(ClinicalNoteSchema),
  medications: z.array(MedicationEntrySchema),
  labs: z.array(LabResultSchema),
});

export const RecordTypeSchema = z.enum(['note', 'medication', 'lab']);

export const EvidenceItemSchema = z.object({
  refId: z.string().min(1),
  patientId: z.string().min(1),
  recordType: RecordTypeSchema,
  recordId: z.string().min(1),
  passageId: z.string().optional(),
  date: z.string(),
  title: z.string(),
  snippet: z.string(),
  section: z.string().optional(),
});

export const ClaimSchema = z.object({
  text: z.string().min(1),
  citationIds: z.array(z.string().min(1)),
  status: z.enum(['supported', 'uncertain', 'context']),
});

export const ConflictSchema = z.object({
  summary: z.string().min(1),
  citationIds: z.array(z.string().min(1)).min(1),
});

export const ModelOutputSchema = z.object({
  kind: z.enum(['answer', 'refusal', 'missing']),
  refusalReason: z.string().optional(),
  claims: z.array(ClaimSchema),
  conflicts: z.array(ConflictSchema).default([]),
  gaps: z.array(z.string()).default([]),
  contextItems: z.array(ClaimSchema).default([]),
});

export const ChartCoverageSchema = z.object({
  patientId: z.string(),
  noteCount: z.number().int().nonnegative(),
  medicationCount: z.number().int().nonnegative(),
  labCount: z.number().int().nonnegative(),
  earliestDate: z.string().nullable(),
  latestDate: z.string().nullable(),
  lastVisitDate: z.string().nullable(),
  lastVisitTitle: z.string().nullable(),
  excludedNote: z.string(),
});

export const StageTimingsSchema = z.object({
  retrievalMs: z.number(),
  synthesisMs: z.number(),
  verificationMs: z.number(),
  totalMs: z.number(),
});

export const VerifiedAnswerSchema = z.object({
  requestId: z.string(),
  patientId: z.string(),
  question: z.string(),
  kind: z.enum(['answer', 'refusal', 'missing']),
  refusalReason: z.string().optional(),
  claims: z.array(ClaimSchema),
  conflicts: z.array(ConflictSchema),
  gaps: z.array(z.string()),
  contextItems: z.array(ClaimSchema),
  incompleteWarning: z.string().optional(),
  citations: z.record(z.string(), EvidenceItemSchema),
  coverage: ChartCoverageSchema,
  timings: StageTimingsSchema,
  provider: z.string(),
});

export const FeedbackSchema = z.object({
  requestId: z.string().min(1),
  patientId: z.string().min(1),
  rating: z.enum(['accurate', 'bad_citation', 'incomplete']),
  comment: z.string().max(500).optional(),
});

export type Passage = z.infer<typeof PassageSchema>;
export type ClinicalNote = z.infer<typeof ClinicalNoteSchema>;
export type MedicationEntry = z.infer<typeof MedicationEntrySchema>;
export type LabResult = z.infer<typeof LabResultSchema>;
export type PatientChart = z.infer<typeof PatientChartSchema>;
export type RecordType = z.infer<typeof RecordTypeSchema>;
export type EvidenceItem = z.infer<typeof EvidenceItemSchema>;
export type Claim = z.infer<typeof ClaimSchema>;
export type Conflict = z.infer<typeof ConflictSchema>;
export type ModelOutput = z.infer<typeof ModelOutputSchema>;
export type ChartCoverage = z.infer<typeof ChartCoverageSchema>;
export type StageTimings = z.infer<typeof StageTimingsSchema>;
export type VerifiedAnswer = z.infer<typeof VerifiedAnswerSchema>;
export type FeedbackInput = z.infer<typeof FeedbackSchema>;

export type SseEvent =
  | { type: 'ack'; requestId: string; receivedAt: string; coverage: ChartCoverage }
  | { type: 'preliminary'; requestId: string; excerpt: EvidenceItem; elapsedMs: number }
  | { type: 'answer'; requestId: string; answer: VerifiedAnswer }
  | {
      type: 'error';
      requestId: string;
      code: 'ZERO_HITS' | 'TIMEOUT' | 'PARTIAL_FAILURE' | 'SYNTHESIS_ERROR';
      message: string;
      retryable: boolean;
    };
