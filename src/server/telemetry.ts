import fs from 'node:fs';
import path from 'node:path';
import type { FeedbackInput, StageTimings } from '../shared/schemas.js';

export interface QueryLogEntry {
  timestamp: string;
  requestId: string;
  patientId: string;
  question: string;
  provider: string;
  kind: string;
  claimCount: number;
  droppedClaims: number;
  timings: StageTimings;
}

export class TelemetryLogger {
  constructor(private readonly logDir: string) {}

  private appendJsonl(filename: string, data: unknown) {
    try {
      fs.mkdirSync(this.logDir, { recursive: true });
      fs.appendFileSync(path.join(this.logDir, filename), `${JSON.stringify(data)}\n`, 'utf8');
    } catch {
      // Logging should never break clinical Q&A requests.
    }
  }

  logQuery(entry: QueryLogEntry) {
    this.appendJsonl('queries.jsonl', entry);
  }

  logFeedback(feedback: FeedbackInput) {
    this.appendJsonl('feedback.jsonl', {
      timestamp: new Date().toISOString(),
      ...feedback,
    });
  }
}
