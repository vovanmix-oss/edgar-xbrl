
import { test } from 'vitest';
import assert from 'node:assert/strict';
import { extractInlineXbrlFacts, normalizeCompanyFacts } from '../src/index.js';

test('comparative prior-year facts inside a 2025 10-K (item.fy=2025) never corrupt 2025 derived Q4 + EUR 20-F & commadecimal support', () => {
  const facts = {
    cik: 1,
    entityName: 'EuroCorp',
    facts: {
      'ifrs-full': {
        Revenue: {
          units: {
            EUR: [
              { start: '2024-01-01', end: '2024-12-31', val: 800, form: '20-F', fy: 2025, fp: 'FY', filed: '2026-02-15' },
              { start: '2025-01-01', end: '2025-03-31', val: 250, form: '10-Q', fy: 2025, fp: 'Q1', filed: '2025-05-01' },
              { start: '2025-04-01', end: '2025-06-30', val: 250, form: '10-Q', fy: 2025, fp: 'Q2', filed: '2025-08-01' },
              { start: '2025-07-01', end: '2025-09-30', val: 250, form: '10-Q', fy: 2025, fp: 'Q3', filed: '2025-11-01' },
              { start: '2025-01-01', end: '2025-12-31', val: 1100, form: '20-F', fy: 2025, fp: 'FY', filed: '2026-02-15' },
            ],
          },
        },
      },
    },
  };
  const norm = normalizeCompanyFacts(facts as any);
  const q4_2025 = norm.quarterly.find((q) => q.periodEnd === '2025-12-31');
  assert.equal(q4_2025?.metrics.revenue, 350);

  const ix = extractInlineXbrlFacts(
    '<ix:nonFraction name="ifrs-full:Revenue" contextRef="c1" format="ixt:numcommadecimal" scale="3">1.234,50</ix:nonFraction><ix:nonFraction name="us-gaap:Debt" contextRef="c1" xsi:nil="true"/>'
  );
  assert.equal(ix.length, 2);
  assert.equal(ix[0]?.value, 1234500);
  assert.equal(ix[1]?.value, null);
});
