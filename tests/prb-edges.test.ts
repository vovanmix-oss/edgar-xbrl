import assert from 'node:assert/strict';
import { createRequire } from 'node:module';
import { mkdtempSync, rmSync, writeFileSync } from 'node:fs';
import { tmpdir } from 'node:os';
import { join } from 'node:path';
import { performance } from 'node:perf_hooks';
import { describe, it } from 'vitest';
import {
  EdgarClient,
  TokenBucketLimiter,
  extractInlineXbrlFacts,
  formatCik,
  isValidIsoDate,
  normalizeCompanyFacts,
  parse13FInfoTableXml,
  parseForm4Xml,
  type RawSecCompanyFacts,
} from '../src/index.js';
import { isDirect, runCli } from '../src/cli.js';

describe('PR Review B regression suite for edgar-xbrl', () => {
  it('pins dominant currency and prevents cross-currency subtraction on dual-currency 20-F / 40-F filings', () => {
    const dualCurrency: RawSecCompanyFacts = {
      cik: 9001,
      entityName: 'MapleDual Corp',
      facts: {
        ifrs: {
          Revenue: {
            units: {
              CAD: [
                { start: '2025-01-01', end: '2025-12-31', val: 1400, accn: '1', fy: 2025, fp: 'FY', form: '40-F', filed: '2026-03-01' },
              ],
              USD: [
                { start: '2025-01-01', end: '2025-12-31', val: 1000, accn: '1', fy: 2025, fp: 'FY', form: '40-F', filed: '2026-03-01' },
              ],
            },
          },
          CostOfSales: {
            units: {
              CAD: [
                { start: '2025-01-01', end: '2025-12-31', val: 560, accn: '1', fy: 2025, fp: 'FY', form: '40-F', filed: '2026-03-01' },
              ],
            },
          },
          CashFlowsFromUsedInOperatingActivities: {
            units: {
              CAD: [
                { start: '2025-01-01', end: '2025-12-31', val: 400, accn: '1', fy: 2025, fp: 'FY', form: '40-F', filed: '2026-03-01' },
              ],
            },
          },
          PurchaseOfPropertyPlantAndEquipmentClassifiedAsInvestingActivities: {
            units: {
              USD: [
                { start: '2025-01-01', end: '2025-12-31', val: 100, accn: '1', fy: 2025, fp: 'FY', form: '40-F', filed: '2026-03-01' },
              ],
            },
          },
          DilutedEarningsLossPerShare: {
            units: {
              'CAD/shares': [
                { start: '2025-01-01', end: '2025-12-31', val: 3.25, accn: '1', fy: 2025, fp: 'FY', form: '40-F', filed: '2026-03-01' },
              ],
            },
          },
        },
      },
    };

    const cadView = normalizeCompanyFacts(dualCurrency);
    assert.equal(cadView.currency, 'CAD');
    assert.equal(cadView.annual[0]?.metrics.revenue, 1400);
    assert.equal(cadView.annual[0]?.metrics.grossProfit, 840);
    assert.equal(cadView.annual[0]?.metrics.capex, undefined);
    assert.equal(cadView.annual[0]?.metrics.freeCashFlow, undefined);
    assert.equal(cadView.annual[0]?.metrics.epsDiluted, 3.25);

    const usdView = normalizeCompanyFacts(dualCurrency, { currency: 'USD' });
    assert.equal(usdView.currency, 'USD');
    assert.equal(usdView.annual[0]?.metrics.revenue, 1000);
    assert.equal(usdView.annual[0]?.metrics.costOfRevenue, undefined);

    assert.throws(() => normalizeCompanyFacts(dualCurrency, { currency: 'INVALID' }), /Invalid currency code/);
  });

  it('supports JPY/shares and CHF/shares diluted EPS and rejects invalid asOfDate / missing filed dates', () => {
    assert.equal(isValidIsoDate('2026-02-29'), false);
    assert.equal(isValidIsoDate('2024-02-29'), true);
    assert.equal(isValidIsoDate('2026-5-1'), false);
    assert.equal(isValidIsoDate(12345), false);

    const jpyFiler: RawSecCompanyFacts = {
      cik: 9002,
      entityName: 'TokyoTech KK',
      facts: {
        'ifrs-full': {
          Revenue: {
            units: {
              JPY: [
                { start: '2025-04-01', end: '2026-03-31', val: 500_000_000_000, accn: '1', form: '20-F', filed: '2026-06-20' },
                { start: '2025-04-01', end: '2026-03-31', val: 999_000_000_000, accn: '2', form: '20-F', filed: '' },
              ],
            },
          },
          DilutedEarningsLossPerShare: {
            units: {
              'JPY/shares': [
                { start: '2025-04-01', end: '2026-03-31', val: 412.5, accn: '1', form: '20-F', filed: '2026-06-20' },
              ],
            },
          },
        },
      },
    };

    assert.throws(() => normalizeCompanyFacts(jpyFiler, { asOfDate: '2026-6-1' }), /Invalid asOfDate/);
    const beforeFiling = normalizeCompanyFacts(jpyFiler, { asOfDate: '2026-06-01' });
    assert.equal(beforeFiling.annual.length, 0);

    const afterFiling = normalizeCompanyFacts(jpyFiler, { asOfDate: '2026-07-01' });
    assert.equal(afterFiling.currency, 'JPY');
    assert.equal(afterFiling.annual[0]?.metrics.revenue, 500_000_000_000);
    assert.equal(afterFiling.annual[0]?.metrics.epsDiluted, 412.5);
  });

  it('lets newer 10-K/A restatement override older higher-priority concept tag and propagates max(filed) on derived Q2/Q3/Q4', () => {
    const restated: RawSecCompanyFacts = {
      cik: 9003,
      entityName: 'RestateCo',
      facts: {
        'us-gaap': {
          RevenueFromContractWithCustomerExcludingAssessedTax: {
            units: {
              USD: [
                { start: '2025-01-01', end: '2025-12-31', val: 1000, accn: '1', form: '10-K', filed: '2026-02-15' },
              ],
            },
          },
          Revenues: {
            units: {
              USD: [
                { start: '2025-01-01', end: '2025-12-31', val: 850, accn: '2', form: '10-K/A', filed: '2026-06-15' },
                { start: '2025-01-01', end: '2025-03-31', val: 200, accn: '3', fp: 'Q1', form: '10-Q/A', filed: '2026-08-01' },
                { start: '2025-01-01', end: '2025-06-30', val: 410, accn: '4', fp: 'Q2', form: '10-Q', filed: '2025-08-01' },
                { start: '2025-07-01', end: '2025-09-30', val: 215, accn: '5', fp: 'Q3', form: '10-Q', filed: '2025-11-01' },
              ],
            },
          },
        },
      },
    };

    const norm = normalizeCompanyFacts(restated);
    assert.equal(norm.annual[0]?.metrics.revenue, 850);
    const q2 = norm.quarterly.find((q) => q.periodEnd === '2025-06-30');
    const q4 = norm.quarterly.find((q) => q.periodEnd === '2025-12-31');
    assert.equal(q2?.metrics.revenue, 210);
    assert.equal(q2?.filedDate, '2026-08-01');
    assert.equal(q4?.metrics.revenue, 225);
    assert.equal(q4?.filedDate, '2026-08-01');
  });

  it('handles iXBRL empty text -> null, sign="-" with literal negative, scale overflow, quoted ">", XXE bomb, linear unclosed tags, and multi-owner Form 4', () => {
    const ix = extractInlineXbrlFacts(`
      <ix:nonFraction name="us-gaap:A" contextRef="c1">   </ix:nonFraction>
      <ix:nonFraction name="us-gaap:B" contextRef="c1">(   )</ix:nonFraction>
      <ix:nonFraction name="us-gaap:C" contextRef="c1" sign="-">-1,250</ix:nonFraction>
      <ix:nonFraction name="us-gaap:D" contextRef="c1" scale="1000">5</ix:nonFraction>
      <ix:nonFraction name="us-gaap:E" contextRef="c1" data-note="a > b" scale="3">12</ix:nonFraction>
    `);
    assert.equal(ix[0]?.value, null);
    assert.equal(ix[1]?.value, null);
    assert.equal(ix[2]?.value, -1250);
    assert.equal(ix[3]?.value, null);
    assert.equal(ix[4]?.value, 12_000);

    assert.throws(() => extractInlineXbrlFacts('<!DOCTYPE x [<!ENTITY xxe "boom">]><ix:nonFraction/>'), /ENTITY/);

    const unclosed = '<ix:nonFraction name="us-gaap:X" contextRef="c1">100'.repeat(3000);
    const t0 = performance.now();
    const empty = extractInlineXbrlFacts(unclosed);
    assert.equal(empty.length, 0);
    assert.ok(performance.now() - t0 < 300);

    const f4 = parseForm4Xml(`
      <ownershipDocument>
        <issuer><issuerCik>0000320193</issuerCik><issuerName>Apple</issuerName><issuerTradingSymbol>AAPL</issuerTradingSymbol></issuer>
        <reportingOwner>
          <reportingOwnerId><rptOwnerCik>0001</rptOwnerCik><rptOwnerName>Owner One</rptOwnerName></reportingOwnerId>
          <reportingOwnerRelationship><isDirector>true</isDirector><isTenPercentOwner>Y</isTenPercentOwner></reportingOwnerRelationship>
        </reportingOwner>
        <reportingOwner>
          <reportingOwnerId><rptOwnerCik>0002</rptOwnerCik><rptOwnerName>Owner Two</rptOwnerName></reportingOwnerId>
          <reportingOwnerRelationship><isOfficer>1</isOfficer><officerTitle>CFO</officerTitle></reportingOwnerRelationship>
        </reportingOwner>
        <derivativeTable>
          <derivativeTransaction>
            <securityTitle><value>RSU</value></securityTitle>
            <transactionDate><value>2026-04-01</value></transactionDate>
            <transactionCoding><transactionCode>M</transactionCode></transactionCoding>
            <transactionAmounts>
              <transactionShares><value>2500</value></transactionShares>
              <transactionAcquiredDisposedCode><value>A</value></transactionAcquiredDisposedCode>
            </transactionAmounts>
          </derivativeTransaction>
        </derivativeTable>
      </ownershipDocument>
    `);
    assert.equal(f4.reportingOwners.length, 2);
    assert.equal(f4.reportingOwners[1]?.officerTitle, 'CFO');
    assert.equal(f4.isDirector, true);
    assert.equal(f4.isTenPercentOwner, true);
    assert.equal(f4.transactions[0]?.isDerivative, true);
    assert.equal(f4.transactions[0]?.pricePerShare, null);

    const pre2023 = parse13FInfoTableXml(
      `<informationTable><infoTable><nameOfIssuer>AAPL</nameOfIssuer><titleOfClass>COM</titleOfClass><cusip>037833100</cusip><value>150</value><putCall>CALL</putCall><shrsOrPrnAmt><sshPrnamt>1000</sshPrnamt></shrsOrPrnAmt></infoTable></informationTable>`,
      { valueInThousands: true },
    );
    assert.equal(pre2023[0]?.valueUsd, 150_000);
    assert.equal(pre2023[0]?.putCall, 'CALL');
  });

  it('exercises TokenBucketLimiter saturation/abort, EdgarClient HTTP-date & fallback retries, ticker/filings edge cases, CLI flags, and CJS require()', async () => {
    assert.throws(() => formatCik('0000000000'), /Invalid SEC CIK/);
    assert.throws(() => formatCik('abc'), /Invalid SEC CIK/);
    assert.throws(() => new TokenBucketLimiter(Number.NaN), RangeError);

    // Exercise token depletion wait AND abort during queued token wait
    const tightLimiter = new TokenBucketLimiter(10);
    for (let i = 0; i < 11; i++) {
      await tightLimiter.acquire();
    }
    const abortWaitAc = new AbortController();
    setTimeout(() => abortWaitAc.abort(new Error('abort-in-bucket')), 5);
    const slowLimiter = new TokenBucketLimiter(1);
    await slowLimiter.acquire();
    await assert.rejects(() => slowLimiter.acquire(abortWaitAc.signal), /abort-in-bucket/);

    let attempts = 0;
    const client = new EdgarClient({
      userAgent: 'TestSuite contact@example.com',
      maxRequestsPerSecond: 10,
      maxRetryDelayMs: 5,
      fetchImpl: async (url) => {
        const u = String(url);
        if (u.includes('company_tickers.json')) {
          return new Response(
            JSON.stringify({
              '0': { cik_str: 320193, ticker: 'AAPL', title: 'Apple Inc.' },
              '1': { ticker: '', cik_str: 1 },
              '2': null,
            }),
            { status: 200 },
          );
        }
        if (u.includes('submissions/CIK0000000099.json')) {
          return new Response(JSON.stringify({ filings: {} }), { status: 200 });
        }
        if (u.includes('submissions/CIK0000320193.json')) {
          return new Response(
            JSON.stringify({
              filings: {
                recent: {
                  accessionNumber: ['0000320193-26-000001'],
                  form: ['10-Q'],
                  filingDate: ['2026-05-01'],
                  reportDate: ['2026-03-28'],
                  primaryDocument: ['q2.htm'],
                },
              },
            }),
            { status: 200 },
          );
        }
        attempts += 1;
        if (attempts === 1) {
          return new Response('rate limited', { status: 429, headers: { 'Retry-After': '99999' } });
        }
        if (attempts === 2) {
          return new Response('busy-date', {
            status: 503,
            headers: { 'Retry-After': new Date(Date.now() + 2000).toUTCString() },
          });
        }
        if (u.includes('companyfacts')) {
          return new Response(JSON.stringify({ cik: 320193, entityName: 'Apple Inc.', facts: {} }), { status: 200 });
        }
        if (u.includes('always-503')) {
          return new Response('down', { status: 503 });
        }
        return new Response('not found', { status: 404 });
      },
    });

    const facts = (await client.getCompanyFacts('CIK0000320193')) as RawSecCompanyFacts;
    assert.equal(facts.entityName, 'Apple Inc.');
    assert.equal(attempts, 3);

    await assert.rejects(() => client.resolveCik('NONEXISTENT_TICKER'), /Unknown ticker/);
    assert.deepEqual(await client.getRecentFilings(99), []);
    const unfilteredFilings = await client.getRecentFilings('AAPL');
    assert.equal(unfilteredFilings.length, 1);

    await assert.rejects(() => client.getText('https://data.sec.gov/always-503'), /SEC EDGAR HTTP 503/);
    await assert.rejects(() => client.getText('https://data.sec.gov/missing'), /SEC EDGAR HTTP 404/);

    const ac = new AbortController();
    ac.abort(new Error('aborted-edgar'));
    await assert.rejects(() => client.getText('https://data.sec.gov/x', undefined, ac.signal), /aborted-edgar/);

    const tmp = mkdtempSync(join(tmpdir(), 'edgar-bad-'));
    try {
      for (const [idx, raw] of ['{}', 'null', '[]', '{"facts":null}'].entries()) {
        const p = join(tmp, `bad-${idx}.json`);
        writeFileSync(p, raw, 'utf8');
        let out = '';
        const code = await runCli(['--facts', p, '--json'], {
          stdout: (s) => {
            out += s;
          },
          stderr: () => {},
        });
        assert.equal(code, 2);
        const parsed = JSON.parse(out);
        assert.equal(parsed.ok, false);
        assert.equal(parsed.exitCode, 2);
      }

      // Exercise CLI validation flags & plain-text TTM table rendering
      const validFactsPath = join(tmp, 'ttm.json');
      writeFileSync(
        validFactsPath,
        JSON.stringify({
          cik: 1,
          entityName: 'TtmCorp',
          facts: {
            'us-gaap': {
              Revenues: {
                units: {
                  USD: [
                    { start: '2025-01-01', end: '2025-03-31', val: 1000, accn: '1', fp: 'Q1', form: '10-Q', filed: '2025-05-01' },
                    { start: '2025-04-01', end: '2025-06-30', val: 1000, accn: '2', fp: 'Q2', form: '10-Q', filed: '2025-08-01' },
                    { start: '2025-07-01', end: '2025-09-30', val: 1000, accn: '3', fp: 'Q3', form: '10-Q', filed: '2025-11-01' },
                    { start: '2025-01-01', end: '2025-12-31', val: 4500, accn: '4', fp: 'FY', form: '10-K', filed: '2026-02-15' },
                  ],
                },
              },
              EarningsPerShareDiluted: {
                units: {
                  'USD/shares': [
                    { start: '2025-01-01', end: '2025-03-31', val: 1, accn: '1', fp: 'Q1', form: '10-Q', filed: '2025-05-01' },
                    { start: '2025-04-01', end: '2025-06-30', val: 1, accn: '2', fp: 'Q2', form: '10-Q', filed: '2025-08-01' },
                    { start: '2025-07-01', end: '2025-09-30', val: 1, accn: '3', fp: 'Q3', form: '10-Q', filed: '2025-11-01' },
                    { start: '2025-10-01', end: '2025-12-31', val: 1.5, accn: '4', fp: 'Q4', form: '10-K', filed: '2026-02-15' },
                  ],
                },
              },
            },
          },
        }),
        'utf8',
      );
      let ttmOut = '';
      assert.equal(
        await runCli(['--facts', validFactsPath, '--as-of', '2026-12-31'], {
          stdout: (s) => {
            ttmOut += s;
          },
          stderr: () => {},
        }),
        0,
      );
      assert.match(ttmOut, /TTM\s+\| TTM/);

      for (const badCli of [
        ['--facts'],
        ['--as-of'],
        ['--currency'],
        ['--ua'],
        ['AAPL', 'MSFT'],
        ['--json'],
      ]) {
        assert.equal(
          await runCli(badCli, {
            stdout: () => {},
            stderr: () => {},
            env: {},
          }),
          2,
        );
      }

      let noUaOut = '';
      const noUaCode = await runCli(['AAPL', '--json'], {
        stdout: (s) => {
          noUaOut += s;
        },
        stderr: () => {},
        env: {},
      });
      assert.equal(noUaCode, 2);
      assert.match(JSON.parse(noUaOut).error, /require --ua/);

      let liveOut = '';
      const liveCode = await runCli(['320193', '--ua', 'QuantTest quant@example.com', '--currency', 'USD', '--json'], {
        stdout: (s) => {
          liveOut += s;
        },
        stderr: () => {},
        fetchImpl: async () =>
          new Response(
            JSON.stringify({
              cik: 320193,
              entityName: 'Apple Inc.',
              facts: {
                'us-gaap': {
                  Revenues: {
                    units: {
                      USD: [
                        {
                          start: '2025-01-01',
                          end: '2025-12-31',
                          val: 2_500_000,
                          accn: '1',
                          form: '10-K',
                          filed: '2026-02-15',
                        },
                      ],
                    },
                  },
                },
              },
            }),
            { status: 200 },
          ),
      });
      assert.equal(liveCode, 0);
      assert.equal(JSON.parse(liveOut).currency, 'USD');

      let helpJson = '';
      assert.equal(
        await runCli(['--help', '--json'], {
          stdout: (s) => {
            helpJson += s;
          },
          stderr: () => {},
        }),
        0,
      );
      assert.equal(JSON.parse(helpJson).ok, true);
      assert.equal(await runCli(['--help'], { stdout: () => {}, stderr: () => {} }), 0);
    } finally {
      rmSync(tmp, { recursive: true, force: true });
    }

    assert.equal(isDirect(import.meta.url, undefined), false);
    assert.equal(isDirect(import.meta.url, '/nonexistent/edgar-cli.js'), false);

    const req = createRequire(import.meta.url);
    const cjs = req('../dist/index.cjs');
    assert.equal(typeof cjs.normalizeCompanyFacts, 'function');
    assert.equal(typeof cjs.EdgarClient, 'function');
  });
});
