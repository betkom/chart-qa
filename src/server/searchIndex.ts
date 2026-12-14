import Database from 'better-sqlite3';
import { extractEvidenceItems } from '../shared/references.js';
import type { EvidenceItem, PatientChart, RecordType } from '../shared/schemas.js';

interface EvidenceRow {
  ref_id: string;
  patient_id: string;
  record_type: RecordType;
  record_id: string;
  passage_id: string | null;
  date: string;
  title: string;
  section: string | null;
  snippet: string;
}

const STOP_WORDS = new Set([
  'a', 'an', 'and', 'are', 'as', 'at', 'be', 'been', 'by', 'did', 'do', 'does',
  'for', 'from', 'has', 'have', 'how', 'i', 'in', 'is', 'it', 'me', 'of', 'on',
  'or', 'patient', 'please', 'should', 'since', 'tell', 'that', 'the', 'their',
  'this', 'to', 'was', 'were', 'what', 'when', 'where', 'which', 'who', 'why', 'with',
]);

function rowToEvidence(row: EvidenceRow): EvidenceItem {
  return {
    refId: row.ref_id,
    patientId: row.patient_id,
    recordType: row.record_type,
    recordId: row.record_id,
    passageId: row.passage_id ?? undefined,
    date: row.date,
    title: row.title,
    section: row.section ?? undefined,
    snippet: row.snippet,
  };
}

/** Build a safe FTS5 OR query from free-text clinical questions. */
export function buildFtsQuery(question: string): string | null {
  const tokens = question
    .toLowerCase()
    .replace(/[^a-z0-9\s-]/g, ' ')
    .split(/\s+/)
    .filter((t) => t.length >= 2 && !STOP_WORDS.has(t));

  const unique = Array.from(new Set(tokens));
  if (unique.length === 0) return null;
  return unique.map((t) => `"${t}"*`).join(' OR ');
}

export class SearchIndex {
  private readonly db: Database.Database;

  constructor(charts: PatientChart[]) {
    this.db = new Database(':memory:');
    this.initSchema();
    this.indexCharts(charts);
  }

  private initSchema() {
    this.db.exec(`
      CREATE TABLE evidence (
        rowid INTEGER PRIMARY KEY AUTOINCREMENT,
        ref_id TEXT UNIQUE NOT NULL,
        patient_id TEXT NOT NULL,
        record_type TEXT NOT NULL,
        record_id TEXT NOT NULL,
        passage_id TEXT,
        date TEXT NOT NULL,
        title TEXT NOT NULL,
        section TEXT,
        snippet TEXT NOT NULL
      );

      CREATE INDEX idx_evidence_patient_date ON evidence(patient_id, date);
      CREATE INDEX idx_evidence_patient_type ON evidence(patient_id, record_type);

      CREATE VIRTUAL TABLE evidence_fts USING fts5(
        title,
        section,
        snippet,
        content='evidence',
        content_rowid='rowid'
      );
    `);
  }

  private indexCharts(charts: PatientChart[]) {
    const insert = this.db.prepare(`
      INSERT INTO evidence (ref_id, patient_id, record_type, record_id, passage_id, date, title, section, snippet)
      VALUES (@refId, @patientId, @recordType, @recordId, @passageId, @date, @title, @section, @snippet)
    `);
    const insertFts = this.db.prepare(`
      INSERT INTO evidence_fts (rowid, title, section, snippet)
      VALUES (?, ?, ?, ?)
    `);

    const tx = this.db.transaction((allCharts: PatientChart[]) => {
      for (const chart of allCharts) {
        for (const item of extractEvidenceItems(chart)) {
          const info = insert.run({
            ...item,
            passageId: item.passageId ?? null,
            section: item.section ?? null,
          });
          insertFts.run(info.lastInsertRowid, item.title, item.section ?? '', item.snippet);
        }
      }
    });

    tx(charts);
  }

  searchText(patientId: string, question: string, limit = 12): EvidenceItem[] {
    const ftsQuery = buildFtsQuery(question);
    if (!ftsQuery) return [];

    const stmt = this.db.prepare(`
      SELECT e.*
      FROM evidence_fts f
      JOIN evidence e ON e.rowid = f.rowid
      WHERE e.patient_id = ? AND evidence_fts MATCH ?
      ORDER BY bm25(evidence_fts), e.date DESC
      LIMIT ?
    `);

    return (stmt.all(patientId, ftsQuery, limit) as EvidenceRow[]).map(rowToEvidence);
  }

  listSince(patientId: string, sinceDate: string): EvidenceItem[] {
    const stmt = this.db.prepare(`
      SELECT * FROM evidence
      WHERE patient_id = ? AND date >= ?
      ORDER BY date DESC, record_type ASC
    `);
    return (stmt.all(patientId, sinceDate) as EvidenceRow[]).map(rowToEvidence);
  }

  listByType(patientId: string, recordType: RecordType): EvidenceItem[] {
    const stmt = this.db.prepare(`
      SELECT * FROM evidence
      WHERE patient_id = ? AND record_type = ?
      ORDER BY date DESC
    `);
    return (stmt.all(patientId, recordType) as EvidenceRow[]).map(rowToEvidence);
  }

  getByRefId(patientId: string, refId: string): EvidenceItem | null {
    const stmt = this.db.prepare(`
      SELECT * FROM evidence
      WHERE patient_id = ? AND ref_id = ?
    `);
    const row = stmt.get(patientId, refId) as EvidenceRow | undefined;
    return row ? rowToEvidence(row) : null;
  }

  close() {
    this.db.close();
  }
}
