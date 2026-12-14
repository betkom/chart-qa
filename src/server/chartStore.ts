import fs from 'node:fs';
import path from 'node:path';
import {
  PatientChartSchema,
  type ChartCoverage,
  type ClinicalNote,
  type PatientChart,
} from '../shared/schemas.js';

const VISIT_TYPES = new Set<ClinicalNote['encounterType']>(['pcp', 'specialist']);

export class ChartStore {
  private readonly charts = new Map<string, PatientChart>();

  constructor(charts: PatientChart[]) {
    for (const chart of charts) {
      this.charts.set(chart.id, chart);
    }
  }

  static fromDirectory(dirPath: string): ChartStore {
    const files = fs
      .readdirSync(dirPath)
      .filter((f) => f.endsWith('.json'))
      .sort();

    const charts = files.map((file) => {
      const raw = JSON.parse(fs.readFileSync(path.join(dirPath, file), 'utf8'));
      return PatientChartSchema.parse(raw);
    });

    return new ChartStore(charts);
  }

  listSummaries() {
    return Array.from(this.charts.values()).map((c) => ({
      id: c.id,
      name: c.name,
      dob: c.dob,
      mrn: c.mrn,
      summary: c.summary,
      coverage: this.getCoverage(c.id)!,
    }));
  }

  getAll(): PatientChart[] {
    return Array.from(this.charts.values());
  }

  get(patientId: string): PatientChart | undefined {
    return this.charts.get(patientId);
  }

  /**
   * "Last visit" is the most recent completed outpatient visit note (PCP/specialist),
   * falling back to the latest non-addendum encounter if none exist.
   */
  getLastVisitNote(chart: PatientChart): ClinicalNote | null {
    const sorted = [...chart.notes].sort((a, b) => b.date.localeCompare(a.date));
    return (
      sorted.find((n) => VISIT_TYPES.has(n.encounterType)) ??
      sorted.find((n) => n.encounterType !== 'addendum') ??
      sorted[0] ??
      null
    );
  }

  getCoverage(patientId: string): ChartCoverage | null {
    const chart = this.charts.get(patientId);
    if (!chart) return null;

    const dates = [
      ...chart.notes.map((n) => n.date),
      ...chart.medications.map((m) => m.lastUpdated),
      ...chart.labs.map((l) => l.date),
    ].sort();

    const lastVisit = this.getLastVisitNote(chart);

    return {
      patientId: chart.id,
      noteCount: chart.notes.length,
      medicationCount: chart.medications.length,
      labCount: chart.labs.length,
      earliestDate: dates[0] ?? null,
      latestDate: dates[dates.length - 1] ?? null,
      lastVisitDate: lastVisit?.date ?? null,
      lastVisitTitle: lastVisit?.title ?? null,
      excludedNote: 'Outside-hospital records, imaging, and scanned PDFs are not in this chart.',
    };
  }
}
