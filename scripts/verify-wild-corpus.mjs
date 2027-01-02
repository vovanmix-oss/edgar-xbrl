import assert from 'node:assert/strict';
import { mkdtempSync, readFileSync, rmSync, writeFileSync } from 'node:fs';
import { tmpdir } from 'node:os';
import { join } from 'node:path';
import { performance } from 'node:perf_hooks';
import {
  EdgarClient,
  TokenBucketLimiter,
  decodeEntities,
  extractInlineXbrlFacts,
  fmtMoney,
  formatCik,
  isValidIsoDate,
  normalizeCompanyFacts,
  parse13FInfoTableXml,
  parseForm4Xml,
  renderPeriodsTable,
  validateSecUserAgent,
} from '../dist/index.js';
import { runCli } from '../dist/cli.js';

const fixDir = join(process.cwd(), 'tests', 'fixtures');
const corpus = JSON.parse(readFileSync(join(fixDir, 'real-sec-companyfacts.json'), 'utf8'));
const aaplForm4Xml = readFileSync(join(fixDir, 'real-aapl-form4.xml'), 'utf8');
const brk13fXml = readFileSync(join(fixDir, 'real-brk-13f.xml'), 'utf8');

let passed = 0;
async function check(name, fn) {
  try {
    await fn();
    passed += 1;
  } catch (err) {
    console.error(`FAIL [${name}]:`, err);
    process.exit(1);
  }
}

const t0 = performance.now();

// 1-10: Real SEC corpus & non-Dec fiscal calendar scenarios
await check('01-aapl-52-53w-sep-fye-derived-q4', () => {
  const res = normalizeCompanyFacts(corpus.AAPL);
  const q4 = res.quarterly.find((q) => q.periodEnd === '2026-09-26');
  assert.equal(q4.metrics.revenue, 114_477_000_000);
  assert.equal(q4.metrics.freeCashFlow, 25_859_000_000);
});

await check('02-aapl-ytd-derived-q2-q3-cashflow', () => {
  const res = normalizeCompanyFacts(corpus.AAPL);
  assert.equal(res.ttm.revenue, 478_834_000_000);
  assert.equal(res.ttm.freeCashFlow, 136_056_000_000);
});

await check('03-msft-jun30-fye-subsequent-q1-isolation', () => {
  const res = normalizeCompanyFacts(corpus.MSFT);
  const q4 = res.quarterly.find((q) => q.periodEnd === '2026-06-30');
  const q1 = res.quarterly.find((q) => q.periodEnd === '2026-09-30');
  assert.equal(q4.metrics.revenue, 90_007_000_000);
  assert.equal(q1.metrics.revenue, 92_279_000_000);
});

await check('04-nvda-late-jan-fye-3-subsequent-quarters-and-dei-snap', () => {
  const res = normalizeCompanyFacts(corpus.NVDA);
  const q3 = res.quarterly.find((q) => q.periodEnd === '2026-10-25');
  assert.equal(q3.fiscalYear, 2027);
  assert.equal(q3.metrics.sharesOutstanding, 24_000_000_000);
  assert.equal(res.ttm.revenue, 361_807_000_000);
});

await check('05-early-jan-52-53w-spillover-fiscal-year-attribution', () => {
  const retail = {
    cik: 10,
    entityName: 'Retail53W',
    facts: {
      'us-gaap': {
        Revenues: {
          units: {
            USD: [
              { start: '2025-01-04', end: '2026-01-03', val: 8000, accn: '1', form: '10-K', filed: '2026-02-20' },
            ],
          },
        },
      },
    },
  };
  const res = normalizeCompanyFacts(retail);
  assert.equal(res.annual[0].fiscalYear, 2025);
});

await check('06-same-day-10k-vs-10ka-amendment-precedence-order-invariant', () => {
  const items = [
    { start: '2025-01-01', end: '2025-12-31', val: 950, accn: '2', form: '10-K/A', filed: '2026-02-15' },
    { start: '2025-01-01', end: '2025-12-31', val: 1000, accn: '1', form: '10-K', filed: '2026-02-15' },
  ];
  const r1 = normalizeCompanyFacts({ cik: 1, entityName: 'A', facts: { 'us-gaap': { Revenues: { units: { USD: items } } } } });
  const r2 = normalizeCompanyFacts({
    cik: 1,
    entityName: 'A',
    facts: { 'us-gaap': { Revenues: { units: { USD: [...items].reverse() } } } },
  });
  assert.equal(r1.annual[0].metrics.revenue, 950);
  assert.deepEqual(r1, r2);
});

await check('07-delayed-10ka-restatement-changes-concept-tag', () => {
  const res = normalizeCompanyFacts({
    cik: 2,
    entityName: 'TagShift',
    facts: {
      'us-gaap': {
        RevenueFromContractWithCustomerExcludingAssessedTax: {
          units: { USD: [{ start: '2025-01-01', end: '2025-12-31', val: 500, accn: '1', form: '10-K', filed: '2026-02-01' }] },
        },
        Revenues: {
          units: { USD: [{ start: '2025-01-01', end: '2025-12-31', val: 440, accn: '2', form: '10-K/A', filed: '2026-05-01' }] },
        },
      },
    },
  });
  assert.equal(res.annual[0].metrics.revenue, 440);
});

await check('08-point-in-time-cutoff-excludes-post-cutoff-restatement', () => {
  const payload = {
    cik: 2,
    entityName: 'TagShift',
    facts: {
      'us-gaap': {
        Revenues: {
          units: {
            USD: [
              { start: '2025-01-01', end: '2025-12-31', val: 500, accn: '1', form: '10-K', filed: '2026-02-01' },
              { start: '2025-01-01', end: '2025-12-31', val: 440, accn: '2', form: '10-K/A', filed: '2026-05-01' },
            ],
          },
        },
      },
    },
  };
  assert.equal(normalizeCompanyFacts(payload, { asOfDate: '2026-03-01' }).annual[0].metrics.revenue, 500);
  assert.equal(normalizeCompanyFacts(payload, { asOfDate: '2026-05-01' }).annual[0].metrics.revenue, 440);
});

await check('09-undated-facts-never-leak-past-asofdate', () => {
  const payload = {
    cik: 3,
    entityName: 'Undated',
    facts: {
      'us-gaap': {
        Revenues: {
          units: { USD: [{ start: '2025-01-01', end: '2025-12-31', val: 999, accn: '1', form: '10-K', filed: '' }] },
        },
      },
    },
  };
  assert.equal(normalizeCompanyFacts(payload, { asOfDate: '2026-03-01' }).annual.length, 0);
});

await check('10-invalid-asofdate-rejected', () => {
  assert.throws(() => normalizeCompanyFacts(corpus.AAPL, { asOfDate: '2026-02-30' }));
});

// 11-20: Multi-currency, IFRS, YTD fallback, DEI-only, stub-quarter TTM guard
await check('11-dual-currency-20f-eur-dominant-pins-eur', () => {
  const fpi = {
    cik: 11,
    entityName: 'EuroSemi NV',
    facts: {
      'ifrs-full': {
        Revenue: {
          units: {
            EUR: [{ start: '2025-01-01', end: '2025-12-31', val: 28_000, accn: '1', form: '20-F', filed: '2026-02-15' }],
            USD: [{ start: '2025-01-01', end: '2025-12-31', val: 30_500, accn: '1', form: '20-F', filed: '2026-02-15' }],
          },
        },
        CostOfSales: {
          units: {
            EUR: [{ start: '2025-01-01', end: '2025-12-31', val: 14_000, accn: '1', form: '20-F', filed: '2026-02-15' }],
          },
        },
      },
    },
  };
  const res = normalizeCompanyFacts(fpi);
  assert.equal(res.currency, 'EUR');
  assert.equal(res.annual[0].metrics.grossProfit, 14_000);
});

await check('12-jpy-20f-with-jpy-per-share-diluted-eps', () => {
  const jp = {
    cik: 12,
    entityName: 'Nintendo-like',
    facts: {
      'ifrs-full': {
        Revenue: {
          units: { JPY: [{ start: '2025-04-01', end: '2026-03-31', val: 1_600_000, accn: '1', form: '20-F', filed: '2026-06-25' }] },
        },
        DilutedEarningsLossPerShare: {
          units: { 'JPY/shares': [{ start: '2025-04-01', end: '2026-03-31', val: 380.2, accn: '1', form: '20-F', filed: '2026-06-25' }] },
        },
      },
    },
  };
  const res = normalizeCompanyFacts(jp);
  assert.equal(res.currency, 'JPY');
  assert.equal(res.annual[0].metrics.epsDiluted, 380.2);
});

await check('13-chf-20f-with-chf-per-share-diluted-eps', () => {
  const ch = {
    cik: 13,
    entityName: 'SwissPharma AG',
    facts: {
      'ifrs-full': {
        Revenue: {
          units: { CHF: [{ start: '2025-01-01', end: '2025-12-31', val: 50_000, accn: '1', form: '20-F', filed: '2026-02-10' }] },
        },
        DilutedEarningsLossPerShare: {
          units: { 'CHF/shares': [{ start: '2025-01-01', end: '2025-12-31', val: 6.4, accn: '1', form: '20-F', filed: '2026-02-10' }] },
        },
      },
    },
  };
  const res = normalizeCompanyFacts(ch);
  assert.equal(res.currency, 'CHF');
  assert.equal(res.annual[0].metrics.epsDiluted, 6.4);
});

await check('14-ytd-q3-fallback-subtracts-standalone-q1-plus-q2', () => {
  const res = normalizeCompanyFacts({
    cik: 14,
    entityName: 'FallbackYTD',
    facts: {
      'us-gaap': {
        NetCashProvidedByUsedInOperatingActivities: {
          units: {
            USD: [
              { start: '2025-01-01', end: '2025-03-31', val: 100, accn: '1', fp: 'Q1', form: '10-Q', filed: '2025-05-01' },
              { start: '2025-04-01', end: '2025-06-30', val: 150, accn: '2', fp: 'Q2', form: '10-Q', filed: '2025-08-01' },
              { start: '2025-01-01', end: '2025-09-30', val: 420, accn: '3', fp: 'Q3', form: '10-Q', filed: '2025-11-01' },
              { start: '2025-01-01', end: '2025-12-31', val: 600, accn: '4', fp: 'FY', form: '10-K', filed: '2026-02-15' },
            ],
          },
        },
      },
    },
  });
  assert.equal(res.quarterly[2].metrics.operatingCashFlow, 170);
  assert.equal(res.quarterly[3].metrics.operatingCashFlow, 180);
});

await check('15-q4-derived-directly-from-fy-minus-9m-ytd3-when-q2-missing', () => {
  const res = normalizeCompanyFacts({
    cik: 15,
    entityName: 'DirectYtd3',
    facts: {
      'us-gaap': {
        NetCashProvidedByUsedInOperatingActivities: {
          units: {
            USD: [
              { start: '2025-01-01', end: '2025-09-30', val: 330, accn: '3', fp: 'Q3', form: '10-Q', filed: '2025-11-01' },
              { start: '2025-01-01', end: '2025-12-31', val: 500, accn: '4', fp: 'FY', form: '10-K', filed: '2026-02-15' },
            ],
          },
        },
      },
    },
  });
  const q4 = res.quarterly.find((q) => q.periodEnd === '2025-12-31');
  assert.equal(q4.metrics.operatingCashFlow, 170);
});

await check('16-dei-only-filer-preserves-share-count-periods', () => {
  const res = normalizeCompanyFacts({
    cik: 16,
    entityName: 'DeiOnly',
    facts: {
      dei: {
        EntityCommonStockSharesOutstanding: {
          units: { shares: [{ end: '2025-12-31', val: 50_000_000, accn: '1', form: '10-K', filed: '2026-02-01' }] },
        },
      },
    },
  });
  assert.equal(res.annual[0].metrics.sharesOutstanding, 50_000_000);
});

await check('17-duplicate-fp-stub-quarters-do-not-trigger-false-ttm', () => {
  const res = normalizeCompanyFacts({
    cik: 17,
    entityName: 'StubTransition',
    facts: {
      'us-gaap': {
        Revenues: {
          units: {
            USD: [
              { start: '2025-01-01', end: '2025-03-31', val: 100, accn: '1', fp: 'Q1', form: '10-Q', filed: '2025-05-01' },
              { start: '2025-04-01', end: '2025-06-30', val: 100, accn: '2', fp: 'Q2', form: '10-Q', filed: '2025-08-01' },
              { start: '2025-07-01', end: '2025-09-30', val: 100, accn: '3', fp: 'Q2', form: '10-Q', filed: '2025-10-15' },
              { start: '2025-10-01', end: '2025-12-31', val: 100, accn: '4', fp: 'Q3', form: '10-Q', filed: '2026-01-15' },
            ],
          },
        },
      },
    },
  });
  assert.equal(res.ttm.revenue, undefined);
});

await check('18-zero-revenue-pre-revenue-biotech-preserved', () => {
  const res = normalizeCompanyFacts({
    cik: 18,
    entityName: 'BiotechZero',
    facts: {
      'us-gaap': {
        Revenues: {
          units: { USD: [{ start: '2025-01-01', end: '2025-12-31', val: 0, accn: '1', form: '10-K', filed: '2026-02-15' }] },
        },
        NetIncomeLoss: {
          units: { USD: [{ start: '2025-01-01', end: '2025-12-31', val: -45_000_000, accn: '1', form: '10-K', filed: '2026-02-15' }] },
        },
      },
    },
  });
  assert.equal(res.annual[0].metrics.revenue, 0);
  assert.equal(res.annual[0].metrics.netIncome, -45_000_000);
});

await check('19-non-allowed-8k-and-s1-forms-filtered', () => {
  const res = normalizeCompanyFacts({
    cik: 19,
    entityName: 'FormFilter',
    facts: {
      'us-gaap': {
        Revenues: {
          units: {
            USD: [
              { start: '2025-01-01', end: '2025-12-31', val: 9999, accn: '1', form: '8-K', filed: '2026-03-01' },
              { start: '2025-01-01', end: '2025-12-31', val: 1200, accn: '2', form: '10-K', filed: '2026-02-15' },
            ],
          },
        },
      },
    },
  });
  assert.equal(res.annual[0].metrics.revenue, 1200);
});

await check('20-malformed-companyfacts-throws-clean-typeerror', () => {
  assert.throws(() => normalizeCompanyFacts(null), TypeError);
  assert.throws(() => normalizeCompanyFacts({}), TypeError);
});

// 21-30: iXBRL, Form 4, 13F-HR, XXE, prototype pollution, & formatting wild scenarios
await check('21-real-apple-form4-xml', () => {
  const f4 = parseForm4Xml(aaplForm4Xml);
  assert.equal(f4.issuerTicker, 'AAPL');
  assert.ok(f4.reportingOwners.length >= 1);
});

await check('22-real-berkshire-13f-xml', () => {
  const h = parse13FInfoTableXml(brk13fXml);
  assert.equal(h.length, 10);
});

await check('23-legacy-pre-2023-13f-thousands-multiplier', () => {
  const h = parse13FInfoTableXml(brk13fXml, { valueInThousands: true });
  const hExact = parse13FInfoTableXml(brk13fXml);
  assert.equal(h[0].valueUsd, hExact[0].valueUsd * 1000);
});

await check('24-13f-put-and-call-options-and-prn-principal', () => {
  const h = parse13FInfoTableXml(`
    <informationTable>
      <infoTable><nameOfIssuer>SPY</nameOfIssuer><titleOfClass>PUT</titleOfClass><cusip>78462F103</cusip><value>500000</value><putCall>put</putCall><shrsOrPrnAmt><sshPrnamt>1000</sshPrnamt><sshPrnamtType>PRN</sshPrnamtType></shrsOrPrnAmt></infoTable>
    </informationTable>`);
  assert.equal(h[0].putCall, 'PUT');
  assert.equal(h[0].sharesOrPrincipalType, 'PRN');
});

await check('25-ixbrl-commadecimal-euro-negative-parentheses', () => {
  const ix = extractInlineXbrlFacts(
    '<ix:nonFraction name="ifrs-full:ProfitLoss" contextRef="c1" format="ixt:numcommadecimal" scale="6">(1.250,75)</ix:nonFraction>',
  );
  assert.equal(ix[0].value, -1_250_750_000);
});

await check('26-ixbrl-sign-minus-with-literal-minus-no-double-negation', () => {
  const ix = extractInlineXbrlFacts('<ix:nonFraction name="us-gaap:NetIncomeLoss" contextRef="c1" sign="-">-42.5</ix:nonFraction>');
  assert.equal(ix[0].value, -42.5);
});

await check('27-ixbrl-nested-html-spans-and-nbsp-entities', () => {
  const ix = extractInlineXbrlFacts(
    '<ix:nonFraction name="us-gaap:Revenues" contextRef="c1" scale="3"><span>$&#160;14,200</span></ix:nonFraction>',
  );
  assert.equal(ix[0].value, 14_200_000);
});

await check('28-ixbrl-single-pass-entity-decode-no-double-unescape', () => {
  assert.equal(decodeEntities('&#38;amp; &amp;lt;'), '&amp; &lt;');
});

await check('29-xxe-billion-laughs-rejected-across-all-xml-parsers', () => {
  const bomb = '<!DOCTYPE lolz [<!ENTITY lol "lol">]><root/>';
  assert.throws(() => extractInlineXbrlFacts(bomb));
  assert.throws(() => parseForm4Xml(bomb));
  assert.throws(() => parse13FInfoTableXml(bomb));
});

await check('30-fmtMoney-and-renderPeriodsTable-scales', () => {
  assert.equal(fmtMoney(1_500_000_000), '1.50B');
  assert.equal(fmtMoney(2_500_000), '2.50M');
  assert.equal(fmtMoney(4_200), '4.2K');
  assert.equal(fmtMoney(12.34), '12.34');
  assert.equal(fmtMoney(undefined), '—');
  const tbl = renderPeriodsTable('Test', normalizeCompanyFacts(corpus.AAPL).quarterly.slice(-2));
  assert.match(tbl, /SEC EDGAR XBRL Summary/);
});

// 31-38: EdgarClient, TokenBucketLimiter, & CLI wild scenarios
await check('31-formatCik-pads-and-rejects-zero', () => {
  assert.equal(formatCik('CIK320193'), '0000320193');
  assert.throws(() => formatCik(0));
});

await check('32-validateSecUserAgent-accepts-email-or-https-url', () => {
  assert.equal(validateSecUserAgent('MyBot https://example.com/contact'), 'MyBot https://example.com/contact');
  assert.throws(() => validateSecUserAgent('Mozilla/5.0'));
});

await check('33-token-bucket-limiter-rejects-nan-and-over-10', () => {
  assert.throws(() => new TokenBucketLimiter(Number.NaN));
  assert.throws(() => new TokenBucketLimiter(11));
  assert.throws(() => new TokenBucketLimiter(0));
});

await check('34-isValidIsoDate-leap-year-and-calendar-bounds', () => {
  assert.equal(isValidIsoDate('2024-02-29'), true);
  assert.equal(isValidIsoDate('2025-02-29'), false);
  assert.equal(isValidIsoDate('2026-04-31'), false);
});

await check('35-edgar-client-503-http-date-retry-recovery', async () => {
  let n = 0;
  const c = new EdgarClient({
    userAgent: 'WildCorpus bot@example.com',
    maxRetryDelayMs: 5,
    fetchImpl: async () => {
      n += 1;
      if (n === 1) {
        return new Response('busy', { status: 503, headers: { 'Retry-After': new Date(Date.now() + 2000).toUTCString() } });
      }
      return new Response('{"ok":true}', { status: 200 });
    },
  });
  const j = await c.getJson('https://data.sec.gov/test.json');
  assert.equal(j.ok, true);
});

await check('36-cli-local-facts-as-of-json-output', async () => {
  const dir = mkdtempSync(join(tmpdir(), 'edgar-wild-'));
  try {
    const p = join(dir, 'aapl.json');
    writeFileSync(p, JSON.stringify(corpus.AAPL));
    let out = '';
    const code = await runCli(['--facts', p, '--periods', '4', '--as-of', '2026-12-31', '--json'], {
      stdout: (s) => {
        out += s;
      },
      stderr: () => {},
    });
    assert.equal(code, 0);
    const parsed = JSON.parse(out);
    assert.equal(parsed.ok, true);
    assert.equal(parsed.currency, 'USD');
    assert.equal(parsed.periods.length, 4);
  } finally {
    rmSync(dir, { recursive: true, force: true });
  }
});

await check('37-cli-malformed-empty-object-exits-2-with-json-error', async () => {
  const dir = mkdtempSync(join(tmpdir(), 'edgar-wild-bad-'));
  try {
    const p = join(dir, 'empty.json');
    writeFileSync(p, '{}');
    let out = '';
    const code = await runCli(['--facts', p, '--json'], {
      stdout: (s) => {
        out += s;
      },
      stderr: () => {},
    });
    assert.equal(code, 2);
    assert.equal(JSON.parse(out).ok, false);
  } finally {
    rmSync(dir, { recursive: true, force: true });
  }
});

await check('38-cli-missing-ua-on-live-ticker-exits-2', async () => {
  let out = '';
  const code = await runCli(['MSFT', '--json'], {
    stdout: (s) => {
      out += s;
    },
    stderr: () => {},
    env: {},
  });
  assert.equal(code, 2);
  assert.equal(JSON.parse(out).exitCode, 2);
});

const ms = (performance.now() - t0).toFixed(1);
console.log(`edgar-xbrl verify:wild OK — ${passed}/38 wild SEC EDGAR XBRL, iXBRL, Form 4, 13F & CLI scenarios passed in ${ms} ms`);
