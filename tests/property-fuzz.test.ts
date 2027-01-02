import assert from 'node:assert/strict';
import fc from 'fast-check';
import { describe, it } from 'vitest';
import {
  TokenBucketLimiter,
  decodeEntities,
  extractInlineXbrlFacts,
  normalizeCompanyFacts,
  type RawSecCompanyFacts,
  type RawSecFactItem,
} from '../src/index.js';

describe('fast-check property-based accounting, point-in-time, permutation & XML invariants', () => {
  const isoDateArb = fc
    .tuple(fc.integer({ min: 2020, max: 2028 }), fc.integer({ min: 1, max: 12 }), fc.integer({ min: 1, max: 28 }))
    .map(([y, m, d]) => `${y}-${String(m).padStart(2, '0')}-${String(d).padStart(2, '0')}`);

  it('guarantees array-permutation invariance and strict asOfDate point-in-time non-leakage across 140 fuzzed filings', () => {
    const factArb: fc.Arbitrary<RawSecFactItem> = fc.record({
      start: fc.constantFrom('2025-01-01', '2025-04-01', '2025-07-01', '2025-10-01'),
      end: fc.constantFrom('2025-03-31', '2025-06-30', '2025-09-30', '2025-12-31'),
      val: fc.integer({ min: -500_000, max: 5_000_000 }),
      accn: fc.constantFrom('0001-26-0001', '0001-26-0002', '0001-26-0003'),
      fy: fc.constant(2025),
      fp: fc.constantFrom('Q1', 'Q2', 'Q3', 'FY'),
      form: fc.constantFrom('10-Q', '10-Q/A', '10-K', '10-K/A'),
      filed: isoDateArb,
    });

    fc.assert(
      fc.property(
        fc.array(factArb, { minLength: 1, maxLength: 24 }),
        fc.array(factArb, { minLength: 0, maxLength: 12 }),
        isoDateArb,
        (revItems, futureCandidates, cutoff) => {
          const payload1: RawSecCompanyFacts = {
            cik: 1001,
            entityName: 'FuzzCorp',
            facts: {
              'us-gaap': {
                Revenues: { units: { USD: [...revItems] } },
              },
            },
          };
          const reversed: RawSecCompanyFacts = {
            cik: 1001,
            entityName: 'FuzzCorp',
            facts: {
              'us-gaap': {
                Revenues: { units: { USD: [...revItems].reverse() } },
              },
            },
          };

          // Property 1: Exact permutation invariance
          assert.deepEqual(normalizeCompanyFacts(payload1), normalizeCompanyFacts(reversed));

          // Property 2: Point-in-time non-leakage (every period.filedDate <= cutoff, and future facts > cutoff have zero effect)
          const pitBase = normalizeCompanyFacts(payload1, { asOfDate: cutoff });
          for (const p of [...pitBase.annual, ...pitBase.quarterly]) {
            assert.ok(p.filedDate <= cutoff, `Leaked filing ${p.filedDate} past ${cutoff}`);
          }

          const strictlyFuture = futureCandidates
            .filter((f) => f.filed > cutoff)
            .map((f) => ({ ...f, val: f.val + 999_999_999 }));
          const payloadWithFuture: RawSecCompanyFacts = {
            cik: 1001,
            entityName: 'FuzzCorp',
            facts: {
              'us-gaap': {
                Revenues: { units: { USD: [...revItems, ...strictlyFuture] } },
              },
            },
          };
          const pitWithFuture = normalizeCompanyFacts(payloadWithFuture, { asOfDate: cutoff });
          assert.deepEqual(pitWithFuture, pitBase);
        },
      ),
      { numRuns: 140 },
    );
  });

  it('conserves Q1 + Q2 + Q3 + derived Q4 === FY and YTD cash-flow subtraction across 140 fuzzed fiscal years', () => {
    fc.assert(
      fc.property(
        fc.integer({ min: -50_000, max: 500_000 }),
        fc.integer({ min: -50_000, max: 500_000 }),
        fc.integer({ min: -50_000, max: 500_000 }),
        fc.integer({ min: -50_000, max: 500_000 }),
        fc.integer({ min: 0, max: 200_000 }),
        (q1, q2, q3, q4, capexFy) => {
          const ytd2 = q1 + q2;
          const ytd3 = q1 + q2 + q3;
          const fy = q1 + q2 + q3 + q4;

          const facts: RawSecCompanyFacts = {
            cik: 2002,
            entityName: 'AdditiveCo',
            facts: {
              'us-gaap': {
                NetCashProvidedByUsedInOperatingActivities: {
                  units: {
                    USD: [
                      { start: '2025-01-01', end: '2025-03-31', val: q1, accn: '1', fy: 2025, fp: 'Q1', form: '10-Q', filed: '2025-05-01' },
                      { start: '2025-01-01', end: '2025-06-30', val: ytd2, accn: '2', fy: 2025, fp: 'Q2', form: '10-Q', filed: '2025-08-01' },
                      { start: '2025-01-01', end: '2025-09-30', val: ytd3, accn: '3', fy: 2025, fp: 'Q3', form: '10-Q', filed: '2025-11-01' },
                      { start: '2025-01-01', end: '2025-12-31', val: fy, accn: '4', fy: 2025, fp: 'FY', form: '10-K', filed: '2026-02-15' },
                    ],
                  },
                },
                PaymentsToAcquirePropertyPlantAndEquipment: {
                  units: {
                    USD: [
                      { start: '2025-01-01', end: '2025-12-31', val: capexFy, accn: '4', fy: 2025, fp: 'FY', form: '10-K', filed: '2026-02-15' },
                    ],
                  },
                },
              },
            },
          };

          const res = normalizeCompanyFacts(facts);
          assert.equal(res.quarterly.length, 4);
          assert.equal(res.quarterly[0]?.metrics.operatingCashFlow, q1);
          assert.equal(res.quarterly[1]?.metrics.operatingCashFlow, q2);
          assert.equal(res.quarterly[2]?.metrics.operatingCashFlow, q3);
          assert.equal(res.quarterly[3]?.metrics.operatingCashFlow, q4);
          assert.equal(res.ttm.operatingCashFlow, fy);
          assert.equal(res.annual[0]?.metrics.freeCashFlow, fy - Math.abs(capexFy));
        },
      ),
      { numRuns: 140 },
    );
  });

  it('fuzzes iXBRL & entity decoder for crash-freedom, prototype safety, and single-pass decoding', () => {
    fc.assert(
      fc.property(
        fc.string({ maxLength: 60 }),
        fc.constantFrom('__proto__', 'constructor', 'prototype', 'unitRef'),
        fc.integer({ min: -400, max: 400 }),
        (inner, attrName, scale) => {
          const safeInner = inner.replace(/<!ENTITY/gi, '');
          const html = `<ix:nonFraction name="us-gaap:Revenues" contextRef="c1" ${attrName}="polluted" scale="${scale}">${safeInner}</ix:nonFraction>`;
          const beforeProto = Object.keys(Object.prototype);
          const out = extractInlineXbrlFacts(html);
          assert.deepEqual(Object.keys(Object.prototype), beforeProto);
          assert.equal(({} as Record<string, unknown>)['polluted'], undefined);
          assert.equal(out.length, 1);
          if (out[0]?.value !== null) {
            assert.ok(Number.isFinite(out[0]?.value));
          }
        },
      ),
      { numRuns: 130 },
    );

    assert.equal(decodeEntities('&#38;lt;&#xFFFFFF;&#99999999;'), '&lt;\uFFFD\uFFFD');
  });

  it('rejects all non-finite, <= 0, and > 10 rates in TokenBucketLimiter', () => {
    fc.assert(
      fc.property(fc.double({ noDefaultInfinity: false, noNaN: false }), (rate) => {
        if (!Number.isFinite(rate) || rate <= 0 || rate > 10) {
          assert.throws(() => new TokenBucketLimiter(rate), RangeError);
        } else {
          const lim = new TokenBucketLimiter(rate);
          assert.ok(lim);
        }
      }),
      { numRuns: 120 },
    );
  });
});
