import path from 'node:path';
import { afterAll, describe, expect, it } from 'vitest';
import { ChartStore } from '../src/server/chartStore.js';
import { SearchIndex } from '../src/server/searchIndex.js';

const store = ChartStore.fromDirectory(path.join(process.cwd(), 'data', 'charts'));
const index = new SearchIndex(store.getAll());

afterAll(() => index.close());

describe('SearchIndex patient isolation and hybrid queries', () => {
  it('isolates lookalike Lisinopril entries between pt-001 and pt-002', () => {
    const pt1Hits = index.searchText('pt-001', 'Why was Lisinopril stopped?');
    const pt2Hits = index.searchText('pt-002', 'Why was Lisinopril stopped?');

    expect(pt1Hits.length).toBeGreaterThan(0);
    expect(pt2Hits.length).toBeGreaterThan(0);
    expect(pt1Hits.every((h) => h.patientId === 'pt-001')).toBe(true);
    expect(pt2Hits.every((h) => h.patientId === 'pt-002')).toBe(true);

    expect(pt1Hits.some((h) => h.snippet.includes('dry cough'))).toBe(true);
    expect(pt1Hits.some((h) => h.snippet.includes('angioedema'))).toBe(false);

    expect(pt2Hits.some((h) => h.snippet.includes('angioedema'))).toBe(true);
    expect(pt2Hits.some((h) => h.snippet.includes('dry cough'))).toBe(false);
  });

  it('lists records on or after the last visit date', () => {
    const since = index.listSince('pt-001', '2026-04-04');
    expect(since.every((item) => item.patientId === 'pt-001' && item.date >= '2026-04-04')).toBe(true);
    expect(since.some((item) => item.recordId === 'note-2026-04-06-add')).toBe(true);
    expect(since.some((item) => item.recordId === 'note-2026-04-11-phone')).toBe(true);
    expect(since.some((item) => item.recordId === 'lab-004')).toBe(true);
  });
});
