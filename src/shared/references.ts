import type {
  ClinicalNote,
  EvidenceItem,
  LabResult,
  MedicationEntry,
  PatientChart,
} from './schemas.js';

export type ResolvedReference =
  | {
      kind: 'note';
      refId: string;
      patientId: string;
      note: ClinicalNote;
      passageId: string;
      text: string;
    }
  | {
      kind: 'medication';
      refId: string;
      patientId: string;
      medication: MedicationEntry;
    }
  | {
      kind: 'lab';
      refId: string;
      patientId: string;
      lab: LabResult;
    };

/** Format a stable, patient-scoped citation reference ID. */
export function formatNoteRef(patientId: string, noteId: string, passageId: string): string {
  return `${patientId}:note:${noteId}:${passageId}`;
}

export function formatMedicationRef(patientId: string, medId: string): string {
  return `${patientId}:med:${medId}`;
}

export function formatLabRef(patientId: string, labId: string): string {
  return `${patientId}:lab:${labId}`;
}

/** Resolve a citation reference against a single patient's chart. Returns null if missing or cross-patient. */
export function resolveReference(chart: PatientChart, refId: string): ResolvedReference | null {
  const parts = refId.split(':');
  if (parts.length < 3 || parts[0] !== chart.id) {
    return null;
  }

  const [, kind, recordId, passageId] = parts;

  if (kind === 'note' && passageId) {
    const note = chart.notes.find((n) => n.id === recordId);
    const passage = note?.passages.find((p) => p.id === passageId);
    if (!note || !passage) return null;
    return {
      kind: 'note',
      refId,
      patientId: chart.id,
      note,
      passageId: passage.id,
      text: passage.text,
    };
  }

  if (kind === 'med') {
    const medication = chart.medications.find((m) => m.id === recordId);
    if (!medication) return null;
    return { kind: 'medication', refId, patientId: chart.id, medication };
  }

  if (kind === 'lab') {
    const lab = chart.labs.find((l) => l.id === recordId);
    if (!lab) return null;
    return { kind: 'lab', refId, patientId: chart.id, lab };
  }

  return null;
}

/** Extract every citable EvidenceItem from a PatientChart for indexing and lookup. */
export function extractEvidenceItems(chart: PatientChart): EvidenceItem[] {
  const items: EvidenceItem[] = [];

  for (const note of chart.notes) {
    for (const passage of note.passages) {
      items.push({
        refId: formatNoteRef(chart.id, note.id, passage.id),
        patientId: chart.id,
        recordType: 'note',
        recordId: note.id,
        passageId: passage.id,
        date: note.date,
        title: `${note.title} (${note.date})`,
        section: passage.section,
        snippet: passage.text,
      });
    }
  }

  for (const med of chart.medications) {
    const details = [
      `${med.name} ${med.dose} ${med.frequency}`,
      `status: ${med.status}`,
      med.stopDate ? `stopped ${med.stopDate}` : null,
      med.stopReason ? `reason: ${med.stopReason}` : null,
      med.notes ? med.notes : null,
      `(source: ${med.source === 'med_list' ? 'Medication List' : 'Order/Note'}, updated ${med.lastUpdated})`,
    ]
      .filter(Boolean)
      .join(' · ');

    items.push({
      refId: formatMedicationRef(chart.id, med.id),
      patientId: chart.id,
      recordType: 'medication',
      recordId: med.id,
      date: med.lastUpdated,
      title: `Medication: ${med.name} (${med.lastUpdated})`,
      snippet: details,
    });
  }

  for (const lab of chart.labs) {
    const flagLabel = lab.flag === 'normal' ? '' : ` [${lab.flag.toUpperCase()}]`;
    items.push({
      refId: formatLabRef(chart.id, lab.id),
      patientId: chart.id,
      recordType: 'lab',
      recordId: lab.id,
      date: lab.date,
      title: `${lab.panel}: ${lab.testName} (${lab.date})`,
      snippet: `${lab.testName}: ${lab.value} ${lab.unit}${flagLabel} (ref ${lab.referenceRange}) on ${lab.date}`,
    });
  }

  return items;
}
