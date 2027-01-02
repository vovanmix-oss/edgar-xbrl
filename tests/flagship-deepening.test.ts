import { mkdtempSync, rmSync, writeFileSync } from 'node:fs';
import { tmpdir } from 'node:os';
import { join } from 'node:path';
import { describe, expect, it } from 'vitest';
import fc from 'fast-check';
import {
  IncompatiblePeriodError,
  adjustNormalizedFactsForSplits,
  computePeriodDelta,
  extractStockSplitsFromFacts,
  mergeCalculationLinkbases,
  normalizeCompanyFacts,
  parseCalculationLinkbase,
  type RawSecCompanyFacts,
} from '../src/index.js';
import { runCli } from '../src/cli.js';

describe('edgar-xbrl flagship deepening: Calculation Linkbase, Provenance & Stock-Split Retro-Adjuster', () => {
  const bankCalXml = `<?xml version="1.0" encoding="UTF-8"?>
<link:linkbase xmlns:link="http://www.xbrl.org/2003/linkbase" xmlns:xlink="http://www.w3.org/1999/xlink">
  <link:calculationLink xlink:type="extended" xlink:role="http://jpmorganchase.com/role/ConsolidatedStatementsOfIncome">
    <link:loc xlink:type="locator" xlink:href="https://xbrl.fasb.org/us-gaap/2025/elts/us-gaap-2025.xsd#us-gaap_RevenuesNetOfInterestExpense" xlink:label="loc_TotalNetRev" />
    <link:loc xlink:type="locator" xlink:href="jpm-20251231.xsd#jpm_NetInterestIncomeAfterProvision" xlink:label="loc_NiiNet" />
    <link:loc xlink:type="locator" xlink:href="jpm-20251231.xsd#jpm_TotalInterestIncome" xlink:label="loc_IntInc" />
    <link:loc xlink:type="locator" xlink:href="jpm-20251231.xsd#jpm_TotalInterestExpense" xlink:label="loc_IntExp" />
    <link:loc xlink:type="locator" xlink:href="jpm-20251231.xsd#jpm_NoninterestRevenueCustom" xlink:label="loc_NonIntRev" />
    <link:loc xlink:type="locator" xlink:href="jpm-20251231.xsd#jpm_ObsoleteTradingAdjustment" xlink:label="loc_Obsolete" />

    <link:calculationArc xlink:type="arc" xlink:arcrole="http://www.xbrl.org/2003/arcrole/summation-item" xlink:from="loc_TotalNetRev" xlink:to="loc_NiiNet" weight="1.0" order="10" />
    <link:calculationArc xlink:type="arc" xlink:arcrole="http://www.xbrl.org/2003/arcrole/summation-item" xlink:from="loc_TotalNetRev" xlink:to="loc_NonIntRev" weight="1.0" order="20" />
    <link:calculationArc xlink:type="arc" xlink:arcrole="http://www.xbrl.org/2003/arcrole/summation-item" xlink:from="loc_TotalNetRev" xlink:to="loc_Obsolete" weight="1.0" order="30" use="prohibited" />

    <link:calculationArc xlink:type="arc" xlink:arcrole="http://www.xbrl.org/2003/arcrole/summation-item" xlink:from="loc_NiiNet" xlink:to="loc_IntInc" weight="1.0" order="10" />
    <link:calculationArc xlink:type="arc" xlink:arcrole="http://www.xbrl.org/2003/arcrole/summation-item" xlink:from="loc_NiiNet" xlink:to="loc_IntExp" weight="-1.0" order="20" />
  </link:calculationLink>
</link:linkbase>`;

  it('parses XBRL calculation linkbases, suppresses prohibited arcs, and rolls up multi-level custom extension tags', () => {
    const cal = parseCalculationLinkbase(bankCalXml);
    expect(cal.roles).toEqual(['http://jpmorganchase.com/role/ConsolidatedStatementsOfIncome']);
    expect(cal.childrenByParent['RevenuesNetOfInterestExpense']?.map((c) => c.concept)).toEqual([
      'NetInterestIncomeAfterProvision',
      'NoninterestRevenueCustom',
    ]);
    expect(cal.childrenByParent['NetInterestIncomeAfterProvision']?.map((c) => [c.concept, c.weight])).toEqual([
      ['TotalInterestIncome', 1],
      ['TotalInterestExpense', -1],
    ]);

    const bankFacts: RawSecCompanyFacts = {
      cik: '0000019617',
      entityName: 'REGIONAL BANK CORP',
      facts: {
        jpm: {
          TotalInterestIncome: {
            units: {
              USD: [
                { start: '2025-01-01', end: '2025-12-31', val: 140_000, accn: '0001-26-0001', form: '10-K', filed: '2026-02-18', fp: 'FY' },
              ],
            },
          },
          TotalInterestExpense: {
            units: {
              USD: [
                { start: '2025-01-01', end: '2025-12-31', val: 50_000, accn: '0001-26-0001', form: '10-K', filed: '2026-02-18', fp: 'FY' },
              ],
            },
          },
          NoninterestRevenueCustom: {
            units: {
              USD: [
                { start: '2025-01-01', end: '2025-12-31', val: 85_000, accn: '0001-26-0001', form: '10-K', filed: '2026-02-18', fp: 'FY' },
              ],
            },
          },
          ObsoleteTradingAdjustment: {
            units: {
              USD: [
                { start: '2025-01-01', end: '2025-12-31', val: 999_999, accn: '0001-26-0001', form: '10-K', filed: '2026-02-18', fp: 'FY' },
              ],
            },
          },
        },
      },
    };

    // Without calculation linkbase, custom extension tags are not mapped to canonical revenue
    const withoutCal = normalizeCompanyFacts(bankFacts);
    expect(withoutCal.annual).toHaveLength(0);

    // With calculation linkbase, multi-level rollup synthesizes (140,000 - 50,000) + 85,000 = 175,000
    const withCal = normalizeCompanyFacts(bankFacts, { calculationLinkbases: [bankCalXml] });
    expect(withCal.annual).toHaveLength(1);
    const fy25 = withCal.annual[0]!;
    expect(fy25.metrics.revenue).toBe(175_000);
    expect(fy25.provenance?.revenue?.derivation).toBe('cal_linkbase_rollup');
    expect(fy25.provenance?.revenue?.operands?.map((o) => [o.concept, o.weight, o.value])).toEqual([
      ['jpm:TotalInterestIncome', 1, 140_000],
      ['jpm:TotalInterestExpense', -1, 50_000],
      ['jpm:NoninterestRevenueCustom', 1, 85_000],
    ]);
  });

  it('guards against XXE entity bombs, non-string XML, and cyclic calculation arcs', () => {
    expect(() => parseCalculationLinkbase(123 as unknown as string)).toThrow(TypeError);
    expect(() =>
      parseCalculationLinkbase('<!DOCTYPE foo [<!ENTITY xxe SYSTEM "file:///etc/passwd">]><calculationLink/>'),
    ).toThrow(/ENTITY/);

    const cyclicXml = `<calculationLink role='urn:cycle'>
      <loc label='a' href='#ext:ConceptA'/>
      <loc label='b' href='#ext:ConceptB'/>
      <loc label='r' href='#us-gaap:Revenues'/>
      <calculationArc from='r' to='a' weight='1'/>
      <calculationArc from='a' to='b' weight='1'/>
      <calculationArc from='b' to='a' weight='1'/>
    </calculationLink>`;
    const merged = mergeCalculationLinkbases([cyclicXml, parseCalculationLinkbase(bankCalXml)]);
    expect(merged.roles.length).toBe(2);

    const res = normalizeCompanyFacts(
      {
        cik: 1,
        entityName: 'CycleTest',
        facts: {
          ext: {
            Unrelated: {
              units: {
                USD: [{ start: '2025-01-01', end: '2025-12-31', val: 10, accn: '1', form: '10-K', filed: '2026-02-01' }],
              },
            },
          },
        },
      },
      { calculationLinkbases: [cyclicXml] },
    );
    expect(res.annual).toHaveLength(0);
  });

  it('enforces currency, duration, and split-basis assertions in computePeriodDelta and classifies turnarounds', () => {
    const facts: RawSecCompanyFacts = {
      cik: 42,
      entityName: 'DeltaCorp',
      facts: {
        'us-gaap': {
          Revenues: {
            units: {
              USD: [
                { start: '2024-01-01', end: '2024-12-31', val: 1000, accn: 'a1', form: '10-K', filed: '2025-02-15' },
                { start: '2025-01-01', end: '2025-12-31', val: 1250, accn: 'a2', form: '10-K', filed: '2026-02-15' },
                { start: '2025-01-01', end: '2025-03-31', val: 300, accn: 'q1', form: '10-Q', filed: '2025-05-01', fp: 'Q1' },
              ],
            },
          },
          NetIncomeLoss: {
            units: {
              USD: [
                { start: '2024-01-01', end: '2024-12-31', val: -200, accn: 'a1', form: '10-K', filed: '2025-02-15' },
                { start: '2025-01-01', end: '2025-12-31', val: 150, accn: 'a2', form: '10-K', filed: '2026-02-15' },
              ],
            },
          },
          EarningsPerShareDiluted: {
            units: {
              'USD/shares': [
                { start: '2024-01-01', end: '2024-12-31', val: 10, accn: 'a1', form: '10-K', filed: '2025-02-15' },
                { start: '2025-01-01', end: '2025-12-31', val: 2, accn: 'a2', form: '10-K', filed: '2026-02-15' },
              ],
            },
          },
        },
      },
    };

    const norm = normalizeCompanyFacts(facts);
    const fy24 = norm.annual[0]!;
    const fy25 = norm.annual[1]!;
    const q1 = norm.quarterly[0]!;

    const revDelta = computePeriodDelta(fy24, fy25, 'revenue');
    expect(revDelta.absoluteChange).toBe(250);
    expect(revDelta.percentChange).toBe(25);
    expect(revDelta.turnaround).toBeNull();

    // Negative-to-positive turnaround returns null percentChange to avoid negative-denominator hallucination
    const niDelta = computePeriodDelta(fy24, fy25, 'netIncome');
    expect(niDelta.absoluteChange).toBe(350);
    expect(niDelta.percentChange).toBeNull();
    expect(niDelta.turnaround).toBe('loss_to_profit');

    // Cross-currency rejection (fixes 20-F USD vs EUR/GBP bug)
    expect(() => computePeriodDelta(fy24, fy25, 'revenue', { priorCurrency: 'EUR', currentCurrency: 'USD' })).toThrowError(
      IncompatiblePeriodError,
    );

    // Mismatched duration rejection (FY 364d vs Q1 89d)
    expect(() => computePeriodDelta(q1, fy25, 'revenue')).toThrowError(/Cannot compare flow metric/);

    // Missing metric rejection
    expect(() => computePeriodDelta(fy24, fy25, 'operatingCashFlow')).toThrowError(/missing/);

    // Split-basis mismatch rejection when comparing raw vs split-adjusted snapshots
    const splitAdjusted = adjustNormalizedFactsForSplits(norm, [{ effectiveDate: '2025-06-01', ratio: 10 }]);
    expect(() => computePeriodDelta(fy24, splitAdjusted.annual[1]!, 'epsDiluted')).toThrowError(/stock-split bases/);
  });

  it('retro-adjusts sharesOutstanding and epsDiluted point-in-time without look-ahead bias', () => {
    const nvdaLike: RawSecCompanyFacts = {
      cik: 1045810,
      entityName: 'SPLIT CORP',
      facts: {
        'us-gaap': {
          StockholdersEquityNoteStockSplitConversionRatio1: {
            units: {
              pure: [
                { end: '2024-06-10', val: 10, accn: 's1', form: '10-Q', filed: '2024-08-28' },
              ],
            },
          },
          CommonStockSharesOutstanding: {
            units: {
              shares: [
                { end: '2024-01-28', val: 2_470_000_000, accn: 'f1', form: '10-K', filed: '2024-02-21' },
                { end: '2025-01-26', val: 24_500_000_000, accn: 'f2', form: '10-K', filed: '2025-02-26' },
              ],
            },
          },
          EarningsPerShareDiluted: {
            units: {
              'USD/shares': [
                { start: '2023-01-30', end: '2024-01-28', val: 11.93, accn: 'f1', form: '10-K', filed: '2024-02-21' },
                { start: '2024-01-29', end: '2025-01-26', val: 2.94, accn: 'f2', form: '10-K', filed: '2025-02-26' },
              ],
            },
          },
        },
      },
    };

    expect(extractStockSplitsFromFacts(nvdaLike)).toEqual([{ effectiveDate: '2024-06-10', ratio: 10 }]);
    // Before split filing date, no look-ahead split is visible
    expect(extractStockSplitsFromFacts(nvdaLike, { asOfDate: '2024-05-01' })).toEqual([]);

    const postSplit = normalizeCompanyFacts(nvdaLike, { splits: 'auto' });
    expect(postSplit.annual[0]!.metrics.sharesOutstanding).toBe(24_700_000_000);
    expect(postSplit.annual[0]!.metrics.epsDiluted).toBe(1.193);
    expect(postSplit.annual[0]!.provenance?.epsDiluted?.rawUnadjustedValue).toBe(11.93);
    expect(postSplit.annual[1]!.metrics.epsDiluted).toBe(2.94);

    // Valid YoY EPS comparison after split normalization: +146.4376% instead of bogus -75.36%!
    const epsGrowth = computePeriodDelta(postSplit.annual[0]!, postSplit.annual[1]!, 'epsDiluted');
    expect(epsGrowth.percentChange).toBeCloseTo(146.4376, 3);

    // Validation errors on bad split inputs
    expect(() => adjustNormalizedFactsForSplits(postSplit, [{ effectiveDate: 'bad', ratio: 2 }])).toThrow();
    expect(() => adjustNormalizedFactsForSplits(postSplit, [{ effectiveDate: '2024-06-10', ratio: -2 }])).toThrow(
      RangeError,
    );
  });

  it('conserves implied market-cap / earnings product across arbitrary positive split chains (fast-check)', () => {
    fc.assert(
      fc.property(
        fc.double({ min: 1_000_000, max: 5_000_000_000, noNaN: true }),
        fc.double({ min: 0.5, max: 100, noNaN: true }),
        fc.array(fc.constantFrom(2, 3, 4, 5, 10, 0.5, 0.25), { minLength: 1, maxLength: 3 }),
        (rawShares, rawEps, ratios) => {
          const facts: RawSecCompanyFacts = {
            cik: 7,
            entityName: 'PropSplit',
            facts: {
              'us-gaap': {
                CommonStockSharesOutstanding: {
                  units: { shares: [{ end: '2022-12-31', val: rawShares, accn: '1', form: '10-K', filed: '2023-02-15' }] },
                },
                EarningsPerShareDiluted: {
                  units: {
                    'USD/shares': [
                      { start: '2022-01-01', end: '2022-12-31', val: rawEps, accn: '1', form: '10-K', filed: '2023-02-15' },
                    ],
                  },
                },
              },
            },
          };
          const splits = ratios.map((r, idx) => ({ effectiveDate: `2024-0${idx + 1}-15`, ratio: r }));
          const adj = normalizeCompanyFacts(facts, { splits });
          const p = adj.annual[0]!;
          const impliedRaw = rawShares * rawEps;
          const impliedAdj = p.metrics.sharesOutstanding! * p.metrics.epsDiluted!;
          expect(Math.abs(impliedAdj - impliedRaw) / impliedRaw).toBeLessThan(1e-3);
        },
      ),
      { numRuns: 80 },
    );
  });

  it('supports --cal and --splits via the CLI', async () => {
    const dir = mkdtempSync(join(tmpdir(), 'edgar-cli-deep-'));
    try {
      const calPath = join(dir, 'bank_cal.xml');
      const factsPath = join(dir, 'facts.json');
      const splitsPath = join(dir, 'splits.json');
      writeFileSync(calPath, bankCalXml, 'utf8');
      writeFileSync(
        factsPath,
        JSON.stringify({
          cik: 99,
          entityName: 'CLI_BANK',
          facts: {
            jpm: {
              TotalInterestIncome: {
                units: { USD: [{ start: '2025-01-01', end: '2025-12-31', val: 200, accn: '1', form: '10-K', filed: '2026-02-01' }] },
              },
              TotalInterestExpense: {
                units: { USD: [{ start: '2025-01-01', end: '2025-12-31', val: 50, accn: '1', form: '10-K', filed: '2026-02-01' }] },
              },
              NoninterestRevenueCustom: {
                units: { USD: [{ start: '2025-01-01', end: '2025-12-31', val: 75, accn: '1', form: '10-K', filed: '2026-02-01' }] },
              },
            },
            'us-gaap': {
              EarningsPerShareDiluted: {
                units: { 'USD/shares': [{ start: '2025-01-01', end: '2025-12-31', val: 8, accn: '1', form: '10-K', filed: '2026-02-01' }] },
              },
            },
          },
        }),
        'utf8',
      );
      writeFileSync(splitsPath, JSON.stringify([{ effectiveDate: '2026-06-01', ratio: 4 }]), 'utf8');

      let out = '';
      const code = await runCli(['--facts', factsPath, '--cal', calPath, '--splits', splitsPath, '--json'], {
        stdout: (s) => {
          out += s;
        },
        stderr: () => {},
      });
      expect(code).toBe(0);
      const parsed = JSON.parse(out);
      expect(parsed.ok).toBe(true);
      expect(parsed.periods[0].metrics.revenue).toBe(225);
      expect(parsed.periods[0].metrics.epsDiluted).toBe(2);
    } finally {
      rmSync(dir, { recursive: true, force: true });
    }
  });
});

describe('linkbase-provenance & CLI additional branch coverage', () => {
  it('covers turnaround states, href formats, TTM split adjustment, and CLI error guards', async () => {
    // Unprefixed linkbase + colon/bare hrefs + self-arc skip + zero weight skip + unclosed tag
    const altXml = `<linkbase>
      <loc label="p" href="schema.xsd#us-gaap:GrossProfit"/>
      <loc label="c1" href="#Revenue"/>
      <loc label="c2" href="#CostOfRevenue"/>
      <calculationArc from="p" to="p" weight="1"/>
      <calculationArc from="p" to="c1" weight="0"/>
      <calculationArc arcrole="http://example.com/other" from="p" to="c1" weight="1"/>
      <calculationArc from="p" to="c1" weight="1" order="1"/>
      <calculationArc from="p" to="c1" weight="1" order="2"/>
      <calculationArc from="p" to="c2" weight="-1" order="3">
    </linkbase>`;
    const parsedAlt = parseCalculationLinkbase(altXml);
    expect(parsedAlt.childrenByParent['GrossProfit']?.length).toBe(2);

    // 4 consecutive quarters for TTM split adjustment + turnaround branches
    const qFacts: RawSecCompanyFacts = {
      cik: 88,
      entityName: 'FourQ',
      facts: {
        'us-gaap': {
          NetIncomeLoss: {
            units: {
              USD: [
                { start: '2025-01-01', end: '2025-03-31', val: 100, accn: '1', form: '10-Q', filed: '2025-05-01', fp: 'Q1' },
                { start: '2025-04-01', end: '2025-06-30', val: -50, accn: '2', form: '10-Q', filed: '2025-08-01', fp: 'Q2' },
                { start: '2025-07-01', end: '2025-09-30', val: -20, accn: '3', form: '10-Q', filed: '2025-11-01', fp: 'Q3' },
                { start: '2025-10-01', end: '2025-12-31', val: -80, accn: '4', form: '10-K', filed: '2026-02-15', fp: 'Q4' },
              ],
            },
          },
          EarningsPerShareDiluted: {
            units: {
              'USD/shares': [
                { start: '2025-01-01', end: '2025-03-31', val: 4, accn: '1', form: '10-Q', filed: '2025-05-01', fp: 'Q1' },
                { start: '2025-04-01', end: '2025-06-30', val: 4, accn: '2', form: '10-Q', filed: '2025-08-01', fp: 'Q2' },
                { start: '2025-07-01', end: '2025-09-30', val: 4, accn: '3', form: '10-Q', filed: '2025-11-01', fp: 'Q3' },
                { start: '2025-10-01', end: '2025-12-31', val: 2, accn: '4', form: '10-K', filed: '2026-02-15', fp: 'Q4' },
              ],
            },
          },
          CommonStockSharesOutstanding: {
            units: {
              shares: [
                { end: '2025-12-31', val: 1000, accn: '4', form: '10-K', filed: '2026-02-15' },
              ],
            },
          },
        },
      },
    };

    const norm = normalizeCompanyFacts(qFacts, {
      splits: [{ effectiveDate: '2025-11-15', ratio: 2 }],
      asOfDate: '2026-03-01',
    });
    expect(norm.ttm.epsDiluted).toBe(8); // (4/2)*3 + 2 = 8
    expect(computePeriodDelta(norm.quarterly[0]!, norm.quarterly[1]!, 'netIncome').turnaround).toBe('profit_to_loss');
    expect(computePeriodDelta(norm.quarterly[1]!, norm.quarterly[2]!, 'netIncome').turnaround).toBe('loss_narrowed');
    expect(computePeriodDelta(norm.quarterly[2]!, norm.quarterly[3]!, 'netIncome').turnaround).toBe('loss_widened');

    const zeroP1 = { ...norm.quarterly[0]!, metrics: { netIncome: 0 } };
    const zeroP2 = { ...norm.quarterly[1]!, metrics: { netIncome: 0 } };
    expect(computePeriodDelta(zeroP1, zeroP2, 'netIncome').turnaround).toBe('flat_zero');

    // Duration > 25 days mismatch on same fiscalPeriod label
    const wideQ = {
      ...norm.quarterly[1]!,
      provenance: {
        ...norm.quarterly[1]!.provenance,
        netIncome: { ...norm.quarterly[1]!.provenance!.netIncome!, durationDays: 180 },
      },
    };
    expect(() => computePeriodDelta(norm.quarterly[0]!, wideQ, 'netIncome')).toThrow(/incompatible durations/);

    expect(() => extractStockSplitsFromFacts(qFacts, { asOfDate: 'not-a-date' })).toThrow();
    expect(() => adjustNormalizedFactsForSplits(norm, [], { asOfDate: 'not-a-date' })).toThrow();

    // CLI --splits auto & missing flag args
    const dir = mkdtempSync(join(tmpdir(), 'edgar-cli-err-'));
    try {
      const fp = join(dir, 'f.json');
      const badSplits = join(dir, 'bad.json');
      writeFileSync(fp, JSON.stringify(qFacts), 'utf8');
      writeFileSync(badSplits, JSON.stringify({ notArray: true }), 'utf8');
      expect(await runCli(['--facts', fp, '--splits', 'auto', '--json'], { stdout: () => {}, stderr: () => {} })).toBe(0);
      expect(await runCli(['--facts', fp, '--splits', badSplits, '--json'], { stdout: () => {}, stderr: () => {} })).toBe(2);
      expect(await runCli(['--cal'], { stdout: () => {}, stderr: () => {} })).toBe(2);
      expect(await runCli(['--splits'], { stdout: () => {}, stderr: () => {} })).toBe(2);
    } finally {
      rmSync(dir, { recursive: true, force: true });
    }
  });
});
