import { describe, it } from 'node:test';
import assert from 'node:assert/strict';
import { readFileSync } from 'node:fs';
import { join } from 'node:path';
import { normalizeCompanyFacts, parseForm4Xml, parse13FInfoTableXml, type RawSecCompanyFacts } from '../src/index.js';

const FIXTURES = join(process.cwd(), 'tests', 'fixtures');

describe('Real SEC EDGAR Corpus (AAPL Sep FYE, MSFT Jun FYE, NVDA Jan FYE, Form 4, Berkshire 13F-HR)', () => {
  const corpus = JSON.parse(readFileSync(join(FIXTURES, 'real-sec-companyfacts.json'), 'utf8')) as Record<
    string,
    RawSecCompanyFacts
  >;

  it('derives exact standalone Q2/Q3 YTD cash flows, Q4 flows, and TTM for Apple (52/53-week Sep FYE) with zero DEI ghost rows', () => {
    const aapl = normalizeCompanyFacts(corpus['AAPL']!);
    // Ensure DEI cover-page dates (Oct/Jan/Apr/Jul) never create empty ghost periods
    for (const q of aapl.quarterly) {
      assert.notEqual(q.metrics.revenue, undefined, `Ghost period detected at ${q.periodEnd}`);
    }
    const q4Fy26 = aapl.quarterly.find((q) => q.periodEnd === '2026-09-26');
    assert.ok(q4Fy26);
    assert.equal(q4Fy26.fiscalYear, 2026);
    assert.equal(q4Fy26.fiscalPeriod, 'Q4');
    assert.equal(q4Fy26.isDerivedQ4, true);
    assert.equal(q4Fy26.metrics.revenue, 114_477_000_000);
    assert.equal(q4Fy26.metrics.operatingCashFlow, 28_101_000_000);
    assert.equal(q4Fy26.metrics.freeCashFlow, 25_859_000_000);
    assert.equal(aapl.ttm.revenue, 478_834_000_000);
    assert.equal(aapl.ttm.freeCashFlow, 136_056_000_000);
  });

  it('isolates subsequent-FY Q1 (FY2027 Q1) from corrupting derived FY2026 Q4 on Microsoft (Jun 30 FYE)', () => {
    const msft = normalizeCompanyFacts(corpus['MSFT']!);
    const q4Fy26 = msft.quarterly.find((q) => q.periodEnd === '2026-06-30');
    const q1Fy27 = msft.quarterly.find((q) => q.periodEnd === '2026-09-30');
    assert.ok(q4Fy26);
    assert.ok(q1Fy27);
    assert.equal(q4Fy26.fiscalYear, 2026);
    assert.equal(q4Fy26.fiscalPeriod, 'Q4');
    assert.equal(q4Fy26.metrics.revenue, 90_007_000_000);
    assert.equal(q1Fy27.fiscalYear, 2027);
    assert.equal(q1Fy27.fiscalPeriod, 'Q1');
    assert.equal(q1Fy27.metrics.revenue, 92_279_000_000);
    assert.equal(msft.ttm.revenue, 346_445_000_000);
  });

  it('isolates three subsequent-FY 10-Qs (FY2027 Q1..Q3) and snaps DEI cover-page shares on NVIDIA (late-Jan FYE)', () => {
    const nvda = normalizeCompanyFacts(corpus['NVDA']!);
    const q4Fy26 = nvda.quarterly.find((q) => q.periodEnd === '2026-01-25');
    const q3Fy27 = nvda.quarterly.find((q) => q.periodEnd === '2026-10-25');
    assert.ok(q4Fy26);
    assert.ok(q3Fy27);
    assert.equal(q4Fy26.fiscalYear, 2026);
    assert.equal(q4Fy26.fiscalPeriod, 'Q4');
    assert.equal(q4Fy26.metrics.revenue, 68_127_000_000);
    assert.equal(q3Fy27.fiscalYear, 2027);
    assert.equal(q3Fy27.fiscalPeriod, 'Q3');
    assert.equal(q3Fy27.metrics.revenue, 115_844_000_000);
    assert.equal(q3Fy27.metrics.freeCashFlow, 43_832_000_000);
    assert.equal(q3Fy27.metrics.sharesOutstanding, 24_000_000_000);
    assert.equal(nvda.ttm.revenue, 361_807_000_000);
  });

  it('parses authentic SEC Form 4 (Apple) and Form 13F-HR (Berkshire Hathaway) XML filings', () => {
    const f4 = parseForm4Xml(readFileSync(join(FIXTURES, 'real-aapl-form4.xml'), 'utf8'));
    assert.equal(f4.issuerTicker, 'AAPL');
    assert.equal(f4.issuerCik, '0000320193');
    assert.ok(f4.ownerName.length > 0);

    const holdings = parse13FInfoTableXml(readFileSync(join(FIXTURES, 'real-brk-13f.xml'), 'utf8'));
    assert.equal(holdings.length, 10);
    assert.ok(holdings.every((h) => h.cusip.length === 9 && h.valueUsd > 0 && h.sharesOrPrincipal > 0));
  });
});
