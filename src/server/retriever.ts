import type { EvidenceItem, PatientChart } from '../shared/schemas.js';
import type { ChartStore } from './chartStore.js';
import type { SearchIndex } from './searchIndex.js';

const PRE_VISIT_RE = /\b(since\s+(the\s+)?last\s+visit|what\s+changed|changes|interim|recent|new|update|summary|pre-?visit)\b/i;
const MED_RE = /\b(med|medication|drug|stopped|discontinued|started|switched|active|dose|prescription|declined)\b/i;
const LAB_RE = /\b(lab|labs|creatinine|egfr|potassium|a1c|ldl|hemoglobin|cbc|bmp|cmp|trend|kidney|renal|anemia)\b/i;

export interface RetrievalResult {
  items: EvidenceItem[];
  preliminaryExcerpt: EvidenceItem | null;
  isPreVisitQuery: boolean;
  isMedicationQuery: boolean;
  isLabQuery: boolean;
  lastVisitDate: string | null;
}

/**
 * Composable hybrid retriever: combines FTS5 text matches with structured
 * temporal ("since last visit"), medication, and lab queries scoped to one patient.
 */
export function retrieveEvidence(
  chart: PatientChart,
  question: string,
  store: ChartStore,
  index: SearchIndex,
): RetrievalResult {
  const isPreVisitQuery = PRE_VISIT_RE.test(question);
  const isMedicationQuery = MED_RE.test(question);
  const isLabQuery = LAB_RE.test(question);
  const lastVisit = store.getLastVisitNote(chart);
  const lastVisitDate = lastVisit?.date ?? null;

  const byRef = new Map<string, EvidenceItem>();
  const addItems = (items: EvidenceItem[]) => {
    for (const item of items) {
      if (!byRef.has(item.refId)) {
        byRef.set(item.refId, item);
      }
    }
  };

  // 1. Text matches first so the highest-relevance passage leads the preliminary excerpt.
  const textHits = index.searchText(chart.id, question, 14);
  addItems(textHits);

  // 2. Temporal expansion for pre-visit / "what changed since last visit" queries.
  if (isPreVisitQuery && lastVisitDate) {
    addItems(index.listSince(chart.id, lastVisitDate));
  }

  // 3. Structured medication records ensure med-list vs. note conflicts are always visible.
  if (isMedicationQuery || isPreVisitQuery) {
    addItems(index.listByType(chart.id, 'medication'));
  }

  // 4. Longitudinal labs ensure trends (e.g., rising Cr or falling Hgb) aren't missed.
  if (isLabQuery || isPreVisitQuery) {
    addItems(index.listByType(chart.id, 'lab'));
  }

  const items = Array.from(byRef.values()).slice(0, 24);
  const preliminaryExcerpt = textHits[0] ?? items[0] ?? null;

  return {
    items,
    preliminaryExcerpt,
    isPreVisitQuery,
    isMedicationQuery,
    isLabQuery,
    lastVisitDate,
  };
}
