export interface RawSecFactItem {
  start?: string;
  end: string;
  val: number;
  accn: string;
  fy?: number;
  fp?: string; // 'FY' | 'Q1' | 'Q2' | 'Q3' | 'Q4'
  form: string;
  filed: string;
  frame?: string;
}

export interface RawSecCompanyFacts {
  cik: number | string;
  entityName: string;
  facts: {
    'us-gaap'?: Record<string, { units: Record<string, RawSecFactItem[]> }>;
    ifrs?: Record<string, { units: Record<string, RawSecFactItem[]> }>;
    'ifrs-full'?: Record<string, { units: Record<string, RawSecFactItem[]> }>;
    dei?: Record<string, { units: Record<string, RawSecFactItem[]> }>;
  };
}

export type CanonicalMetric =
  | 'revenue'
  | 'costOfRevenue'
  | 'grossProfit'
  | 'researchAndDevelopment'
  | 'operatingIncome'
  | 'netIncome'
  | 'epsDiluted'
  | 'totalAssets'
  | 'currentAssets'
  | 'cashAndEquivalents'
  | 'totalLiabilities'
  | 'currentLiabilities'
  | 'longTermDebt'
  | 'stockholdersEquity'
  | 'operatingCashFlow'
  | 'capex'
  | 'freeCashFlow'
  | 'sharesOutstanding';

export interface NormalizedFinancialPeriod {
  periodEnd: string;
  fiscalYear: number | null;
  fiscalPeriod: 'Q1' | 'Q2' | 'Q3' | 'Q4' | 'FY';
  filedDate: string;
  isDerivedQ4: boolean;
  metrics: Partial<Record<CanonicalMetric, number>>;
}

interface ConceptRule {
  kind: 'duration' | 'instant';
  units: readonly string[];
  tags: readonly string[];
}

const CURRENCY_UNITS = ['USD', 'EUR', 'GBP', 'JPY', 'CAD', 'CHF'] as const;

const CONCEPT_WATERFALL: Record<Exclude<CanonicalMetric, 'freeCashFlow'>, ConceptRule> = {
  revenue: {
    kind: 'duration',
    units: CURRENCY_UNITS,
    tags: [
      'RevenueFromContractWithCustomerExcludingAssessedTax',
      'RevenueFromContractWithCustomerIncludingAssessedTax',
      'Revenues',
      'SalesRevenueNet',
      'SalesRevenueGoodsNet',
      'RevenuesNetOfInterestExpense',
      'Revenue',
    ],
  },
  costOfRevenue: {
    kind: 'duration',
    units: CURRENCY_UNITS,
    tags: ['CostOfGoodsAndServicesSold', 'CostOfRevenue', 'CostOfSales'],
  },
  grossProfit: {
    kind: 'duration',
    units: CURRENCY_UNITS,
    tags: ['GrossProfit'],
  },
  researchAndDevelopment: {
    kind: 'duration',
    units: CURRENCY_UNITS,
    tags: ['ResearchAndDevelopmentExpense', 'ResearchAndDevelopmentExpenseExcludingAcquiredInProcessCost'],
  },
  operatingIncome: {
    kind: 'duration',
    units: CURRENCY_UNITS,
    tags: ['OperatingIncomeLoss', 'ProfitLossFromOperatingActivities'],
  },
  netIncome: {
    kind: 'duration',
    units: CURRENCY_UNITS,
    tags: ['NetIncomeLoss', 'ProfitLossAttributableToOwnersOfParent', 'ProfitLoss'],
  },
  epsDiluted: {
    kind: 'duration',
    units: ['USD/shares', 'EUR/shares', 'GBP/shares', 'CAD/shares'],
    tags: ['EarningsPerShareDiluted', 'DilutedEarningsLossPerShare'],
  },
  totalAssets: {
    kind: 'instant',
    units: CURRENCY_UNITS,
    tags: ['Assets'],
  },
  currentAssets: {
    kind: 'instant',
    units: CURRENCY_UNITS,
    tags: ['AssetsCurrent'],
  },
  cashAndEquivalents: {
    kind: 'instant',
    units: CURRENCY_UNITS,
    tags: [
      'CashAndCashEquivalentsAtCarryingValue',
      'CashCashEquivalentsRestrictedCashAndRestrictedCashEquivalents',
      'CashAndCashEquivalents',
    ],
  },
  totalLiabilities: {
    kind: 'instant',
    units: CURRENCY_UNITS,
    tags: ['Liabilities'],
  },
  currentLiabilities: {
    kind: 'instant',
    units: CURRENCY_UNITS,
    tags: ['LiabilitiesCurrent'],
  },
  longTermDebt: {
    kind: 'instant',
    units: CURRENCY_UNITS,
    tags: ['LongTermDebtNoncurrent', 'LongTermDebt', 'LongTermDebtAndCapitalLeaseObligations'],
  },
  stockholdersEquity: {
    kind: 'instant',
    units: CURRENCY_UNITS,
    tags: [
      'StockholdersEquity',
      'StockholdersEquityIncludingPortionAttributableToNoncontrollingInterest',
      'Equity',
    ],
  },
  operatingCashFlow: {
    kind: 'duration',
    units: CURRENCY_UNITS,
    tags: ['NetCashProvidedByUsedInOperatingActivities', 'CashFlowsFromUsedInOperatingActivities'],
  },
  capex: {
    kind: 'duration',
    units: CURRENCY_UNITS,
    tags: [
      'PaymentsToAcquirePropertyPlantAndEquipment',
      'PaymentsToAcquireProductiveAssets',
      'PurchaseOfPropertyPlantAndEquipmentClassifiedAsInvestingActivities',
    ],
  },
  sharesOutstanding: {
    kind: 'instant',
    units: ['shares'],
    tags: ['CommonStockSharesOutstanding', 'EntityCommonStockSharesOutstanding'],
  },
};

function daysBetween(startIso: string, endIso: string): number {
  const s = Date.parse(`${startIso}T00:00:00Z`);
  const e = Date.parse(`${endIso}T00:00:00Z`);
  return Math.round((e - s) / 86_400_000);
}

function inferAnnualFiscalYear(endIso: string): number {
  const year = Number(endIso.slice(0, 4));
  const month = Number(endIso.slice(5, 7));
  const day = Number(endIso.slice(8, 10));
  // 52/53-week December fiscal calendars occasionally spill 1-10 days into early January
  if (month === 1 && day <= 10) return year - 1;
  return year;
}

const ALLOWED_FORMS = new Set(['10-K', '10-K/A', '10-Q', '10-Q/A', '20-F', '20-F/A', '40-F', '40-F/A']);
const ANNUAL_FORMS = new Set(['10-K', '10-K/A', '20-F', '20-F/A', '40-F', '40-F/A']);

export interface NormalizeFactsOptions {
  /**
   * Strict point-in-time cutoff ("YYYY-MM-DD"). Facts filed AFTER asOfDate are ignored
   * so backtests never suffer restatement look-ahead bias.
   */
  asOfDate?: string;
}

interface CandidateFact {
  priority: number;
  filed: string;
  item: RawSecFactItem;
}

interface QuarterlyCandidateFact extends CandidateFact {
  fp: 'Q1' | 'Q2' | 'Q3' | 'Q4';
}

export function normalizeCompanyFacts(
  companyFacts: RawSecCompanyFacts,
  options: NormalizeFactsOptions = {},
): {
  annual: NormalizedFinancialPeriod[];
  quarterly: NormalizedFinancialPeriod[];
  ttm: Partial<Record<CanonicalMetric, number>>;
} {
  const asOf = options.asOfDate;
  const namespaces = [
    companyFacts.facts['us-gaap'],
    companyFacts.facts['ifrs-full'],
    companyFacts.facts.ifrs,
    companyFacts.facts.dei,
  ].filter(Boolean) as Record<string, { units: Record<string, RawSecFactItem[]> }>[];

  const annualByEnd = new Map<string, NormalizedFinancialPeriod>();
  const quarterlyByEnd = new Map<string, NormalizedFinancialPeriod>();

  // First pass: collect best facts per metric (deferring sharesOutstanding attachment so DEI cover-page dates never create empty ghost periods)
  const collectedByMetric = new Map<
    Exclude<CanonicalMetric, 'freeCashFlow'>,
    {
      rule: ConceptRule;
      bestAnnual: Map<string, CandidateFact>;
      bestQuarterly: Map<string, QuarterlyCandidateFact>;
      bestYtdQ2: Map<string, CandidateFact>;
      bestYtdQ3: Map<string, CandidateFact>;
    }
  >();

  const allAnnualEndDates = new Set<string>();

  for (const [metricName, rule] of Object.entries(CONCEPT_WATERFALL) as [
    Exclude<CanonicalMetric, 'freeCashFlow'>,
    ConceptRule,
  ][]) {
    const bestAnnual = new Map<string, CandidateFact>();
    const bestQuarterly = new Map<string, QuarterlyCandidateFact>();
    const bestYtdQ2 = new Map<string, CandidateFact>();
    const bestYtdQ3 = new Map<string, CandidateFact>();

    for (let tagIdx = 0; tagIdx < rule.tags.length; tagIdx++) {
      const tag = rule.tags[tagIdx]!;
      for (const ns of namespaces) {
        const concept = ns[tag];
        if (!concept?.units) continue;
        for (const u of rule.units) {
          const items = concept.units[u];
          if (!items) continue;
          for (const item of items) {
            if (!ALLOWED_FORMS.has(item.form)) continue;
            if (typeof item.val !== 'number' || !Number.isFinite(item.val)) continue;
            if (asOf && item.filed > asOf) continue;

            if (rule.kind === 'duration') {
              if (!item.start) continue;
              const days = daysBetween(item.start, item.end);
              if (!Number.isFinite(days)) continue;
              if (days >= 345 && days <= 385) {
                const prev = bestAnnual.get(item.end);
                if (!prev || tagIdx < prev.priority || (tagIdx === prev.priority && item.filed >= prev.filed)) {
                  bestAnnual.set(item.end, { priority: tagIdx, filed: item.filed, item });
                }
                if (metricName !== 'sharesOutstanding') allAnnualEndDates.add(item.end);
              } else if (days >= 75 && days <= 105) {
                const fp =
                  item.fp === 'Q1' || item.fp === 'Q2' || item.fp === 'Q3' || item.fp === 'Q4'
                    ? item.fp
                    : ANNUAL_FORMS.has(item.form)
                      ? 'Q4'
                      : 'Q1';
                const prev = bestQuarterly.get(item.end);
                if (!prev || tagIdx < prev.priority || (tagIdx === prev.priority && item.filed >= prev.filed)) {
                  bestQuarterly.set(item.end, { priority: tagIdx, filed: item.filed, fp, item });
                }
              } else if (days >= 165 && days <= 205 && item.fp === 'Q2') {
                const prev = bestYtdQ2.get(item.end);
                if (!prev || tagIdx < prev.priority || (tagIdx === prev.priority && item.filed >= prev.filed)) {
                  bestYtdQ2.set(item.end, { priority: tagIdx, filed: item.filed, item });
                }
              } else if (days >= 255 && days <= 295 && item.fp === 'Q3') {
                const prev = bestYtdQ3.get(item.end);
                if (!prev || tagIdx < prev.priority || (tagIdx === prev.priority && item.filed >= prev.filed)) {
                  bestYtdQ3.set(item.end, { priority: tagIdx, filed: item.filed, item });
                }
              }
            } else {
              // Instant balance-sheet / share-count metric
              if (ANNUAL_FORMS.has(item.form) || item.fp === 'FY') {
                const prevA = bestAnnual.get(item.end);
                if (!prevA || tagIdx < prevA.priority || (tagIdx === prevA.priority && item.filed >= prevA.filed)) {
                  bestAnnual.set(item.end, { priority: tagIdx, filed: item.filed, item });
                }
                if (metricName !== 'sharesOutstanding') allAnnualEndDates.add(item.end);
                const prevQ = bestQuarterly.get(item.end);
                if (!prevQ || tagIdx < prevQ.priority || (tagIdx === prevQ.priority && item.filed >= prevQ.filed)) {
                  bestQuarterly.set(item.end, { priority: tagIdx, filed: item.filed, fp: 'Q4', item });
                }
              } else {
                const fp =
                  item.fp === 'Q1' || item.fp === 'Q2' || item.fp === 'Q3' || item.fp === 'Q4' ? item.fp : 'Q1';
                const prevQ = bestQuarterly.get(item.end);
                if (!prevQ || tagIdx < prevQ.priority || (tagIdx === prevQ.priority && item.filed >= prevQ.filed)) {
                  bestQuarterly.set(item.end, { priority: tagIdx, filed: item.filed, fp, item });
                }
              }
            }
          }
        }
      }
    }

    // Derive standalone Q2 and Q3 from 6M/9M YTD frames when 10-Q only reports cumulative YTD cash flows
    if (rule.kind === 'duration' && rule.units.some((u) => (CURRENCY_UNITS as readonly string[]).includes(u))) {
      for (const [q2End, ytd2] of bestYtdQ2) {
        if (bestQuarterly.has(q2End) || !ytd2.item.start) continue;
        for (const [q1End, q1] of bestQuarterly) {
          if (q1.fp !== 'Q1' || !q1.item.start) continue;
          const startDiff = Math.abs(daysBetween(q1.item.start, ytd2.item.start));
          const endGap = daysBetween(q1End, q2End);
          if (startDiff <= 7 && endGap >= 70 && endGap <= 110) {
            const derivedVal = Number((ytd2.item.val - q1.item.val).toFixed(4));
            bestQuarterly.set(q2End, {
              priority: ytd2.priority,
              filed: ytd2.filed,
              fp: 'Q2',
              item: { ...ytd2.item, val: derivedVal },
            });
            break;
          }
        }
      }

      for (const [q3End, ytd3] of bestYtdQ3) {
        if (bestQuarterly.has(q3End) || !ytd3.item.start) continue;
        let matched = false;
        for (const [q2End, ytd2] of bestYtdQ2) {
          if (!ytd2.item.start) continue;
          const startDiff = Math.abs(daysBetween(ytd2.item.start, ytd3.item.start));
          const endGap = daysBetween(q2End, q3End);
          if (startDiff <= 7 && endGap >= 70 && endGap <= 110) {
            const derivedVal = Number((ytd3.item.val - ytd2.item.val).toFixed(4));
            bestQuarterly.set(q3End, {
              priority: ytd3.priority,
              filed: ytd3.filed,
              fp: 'Q3',
              item: { ...ytd3.item, val: derivedVal },
            });
            matched = true;
            break;
          }
        }
        if (!matched) {
          // Fallback: subtract standalone Q1 + Q2 sharing the same fiscal year start
          let q1Candidate: QuarterlyCandidateFact | undefined;
          let q2Candidate: QuarterlyCandidateFact | undefined;
          for (const [, q] of bestQuarterly) {
            if (q.fp === 'Q1' && q.item.start && Math.abs(daysBetween(q.item.start, ytd3.item.start)) <= 7) {
              q1Candidate = q;
            }
          }
          if (q1Candidate) {
            for (const [candEnd, q] of bestQuarterly) {
              const g1 = daysBetween(q1Candidate.item.end, candEnd);
              const g2 = daysBetween(candEnd, q3End);
              if (q.fp === 'Q2' && g1 >= 70 && g1 <= 110 && g2 >= 70 && g2 <= 110) {
                q2Candidate = q;
                break;
              }
            }
          }
          if (q1Candidate && q2Candidate) {
            const derivedVal = Number((ytd3.item.val - (q1Candidate.item.val + q2Candidate.item.val)).toFixed(4));
            bestQuarterly.set(q3End, {
              priority: ytd3.priority,
              filed: ytd3.filed,
              fp: 'Q3',
              item: { ...ytd3.item, val: derivedVal },
            });
          }
        }
      }
    }

    collectedByMetric.set(metricName, { rule, bestAnnual, bestQuarterly, bestYtdQ2, bestYtdQ3 });
  }

  // Build sorted annual fiscal-year anchors across all metrics so non-Dec-31 and subsequent-FY quarters never collide
  const annualAnchors = Array.from(allAnnualEndDates)
    .sort((a, b) => a.localeCompare(b))
    .map((fyEnd) => ({ fyEnd, fy: inferAnnualFiscalYear(fyEnd) }));
  const annualEndSet = new Set(annualAnchors.map((a) => a.fyEnd));

  const resolveQuarterContext = (qEnd: string, item: RawSecFactItem): { fy: number; matchedFyEnd: string | null } => {
    for (const anchor of annualAnchors) {
      const diff = daysBetween(qEnd, anchor.fyEnd);
      // Q1..Q4 end dates fall 0..315 days prior to their fiscal year-end (prior FY end is 363..371 days prior)
      if (diff >= 0 && diff <= 315) {
        return { fy: anchor.fy, matchedFyEnd: anchor.fyEnd };
      }
    }
    if (annualAnchors.length > 0) {
      const latest = annualAnchors[annualAnchors.length - 1]!;
      if (qEnd > latest.fyEnd) {
        const daysAfter = daysBetween(latest.fyEnd, qEnd);
        const yearsAfter = Math.max(1, Math.ceil(daysAfter / 370));
        return { fy: latest.fy + yearsAfter, matchedFyEnd: null };
      }
      const earliest = annualAnchors[0]!;
      if (qEnd < earliest.fyEnd) {
        const daysBefore = daysBetween(qEnd, earliest.fyEnd);
        const yearsBefore = Math.max(1, Math.ceil((daysBefore - 315) / 365));
        return { fy: earliest.fy - yearsBefore, matchedFyEnd: null };
      }
    }
    if (item.fy && daysBetween(qEnd, item.filed) <= 100) {
      return { fy: item.fy, matchedFyEnd: null };
    }
    return { fy: inferAnnualFiscalYear(qEnd), matchedFyEnd: null };
  };

  // Track fiscal year quarterly durations keyed strictly by fyEnd so subsequent-FY quarters never overwrite prior FY Q1..Q3
  const fyFlowTracker = new Map<
    string,
    {
      fy: number;
      fyEnd: string;
      fyStart?: string;
      fyFiled: string;
      FY: Partial<Record<CanonicalMetric, number>>;
      YTD_Q3: Partial<Record<CanonicalMetric, number>>;
      Q1: Partial<Record<CanonicalMetric, number>>;
      Q2: Partial<Record<CanonicalMetric, number>>;
      Q3: Partial<Record<CanonicalMetric, number>>;
    }
  >();

  const getOrCreatePeriod = (
    map: Map<string, NormalizedFinancialPeriod>,
    end: string,
    fp: 'Q1' | 'Q2' | 'Q3' | 'Q4' | 'FY',
    fy: number | null,
    filed: string,
  ): NormalizedFinancialPeriod => {
    let p = map.get(end);
    if (!p) {
      p = { periodEnd: end, fiscalYear: fy, fiscalPeriod: fp, filedDate: filed, isDerivedQ4: false, metrics: {} };
      map.set(end, p);
    } else {
      if (filed > p.filedDate) p.filedDate = filed;
      // Upgrade comparative balance-sheet quarter labels when end date is an authoritative FY/Q4 boundary
      if (fp === 'Q4' && p.fiscalPeriod !== 'Q4') p.fiscalPeriod = 'Q4';
      if (fy !== null && (p.fiscalYear === null || fp === 'Q4')) p.fiscalYear = fy;
    }
    return p;
  };

  for (const [metricName, bundle] of collectedByMetric) {
    if (metricName === 'sharesOutstanding') continue;
    const { rule, bestAnnual, bestQuarterly, bestYtdQ3 } = bundle;

    for (const [end, entry] of bestAnnual) {
      const fy = inferAnnualFiscalYear(end);
      const p = getOrCreatePeriod(annualByEnd, end, 'FY', fy, entry.filed);
      p.metrics[metricName] = entry.item.val;
      if (rule.kind === 'duration') {
        let tr = fyFlowTracker.get(end);
        if (!tr) {
          tr = { fy, fyEnd: end, fyFiled: entry.filed, FY: {}, YTD_Q3: {}, Q1: {}, Q2: {}, Q3: {} };
          fyFlowTracker.set(end, tr);
        }
        if (entry.filed > tr.fyFiled) tr.fyFiled = entry.filed;
        if (entry.item.start) tr.fyStart = entry.item.start;
        tr.FY[metricName] = entry.item.val;
      }
    }

    if (rule.kind === 'duration') {
      for (const [q3End, ytd3] of bestYtdQ3) {
        const ctx = resolveQuarterContext(q3End, ytd3.item);
        if (ctx.matchedFyEnd) {
          const tr = fyFlowTracker.get(ctx.matchedFyEnd);
          if (tr && (!tr.fyStart || !ytd3.item.start || Math.abs(daysBetween(tr.fyStart, ytd3.item.start)) <= 7)) {
            tr.YTD_Q3[metricName] = ytd3.item.val;
          }
        }
      }
    }

    for (const [end, entry] of bestQuarterly) {
      const ctx = resolveQuarterContext(end, entry.item);
      const effectiveFp: 'Q1' | 'Q2' | 'Q3' | 'Q4' = annualEndSet.has(end) ? 'Q4' : entry.fp;
      const p = getOrCreatePeriod(quarterlyByEnd, end, effectiveFp, ctx.fy, entry.filed);
      p.metrics[metricName] = entry.item.val;
      if (rule.kind === 'duration' && ctx.matchedFyEnd && effectiveFp !== 'Q4') {
        const tr = fyFlowTracker.get(ctx.matchedFyEnd);
        if (tr) {
          tr[effectiveFp][metricName] = entry.item.val;
        }
      }
    }
  }

  // Synthesize standalone Q4 duration metrics when 10-K only reported full-year FY flows
  const flowMetrics = (Object.entries(CONCEPT_WATERFALL) as [Exclude<CanonicalMetric, 'freeCashFlow'>, ConceptRule][])
    .filter(([, r]) => r.kind === 'duration' && r.units.some((u) => (CURRENCY_UNITS as readonly string[]).includes(u)))
    .map(([m]) => m);

  for (const [, tr] of fyFlowTracker) {
    const q4Period = getOrCreatePeriod(quarterlyByEnd, tr.fyEnd, 'Q4', tr.fy, tr.fyFiled);
    for (const m of flowMetrics) {
      if (q4Period.metrics[m] === undefined) {
        const fyVal = tr.FY[m];
        const q1Val = tr.Q1[m];
        const q2Val = tr.Q2[m];
        const q3Val = tr.Q3[m];
        const ytd3Val = tr.YTD_Q3[m];
        if (fyVal !== undefined && q1Val !== undefined && q2Val !== undefined && q3Val !== undefined) {
          q4Period.metrics[m] = Number((fyVal - (q1Val + q2Val + q3Val)).toFixed(4));
          q4Period.isDerivedQ4 = true;
        } else if (fyVal !== undefined && ytd3Val !== undefined) {
          q4Period.metrics[m] = Number((fyVal - ytd3Val).toFixed(4));
          q4Period.isDerivedQ4 = true;
        }
      }
    }
  }

  // Attach sharesOutstanding cleanly without creating empty DEI cover-page ghost rows
  const sharesBundle = collectedByMetric.get('sharesOutstanding');
  if (sharesBundle) {
    const hasCorePeriods = annualByEnd.size > 0 || quarterlyByEnd.size > 0;
    if (!hasCorePeriods) {
      for (const [end, entry] of sharesBundle.bestAnnual) {
        const p = getOrCreatePeriod(annualByEnd, end, 'FY', inferAnnualFiscalYear(end), entry.filed);
        p.metrics.sharesOutstanding = entry.item.val;
      }
      for (const [end, entry] of sharesBundle.bestQuarterly) {
        const ctx = resolveQuarterContext(end, entry.item);
        const p = getOrCreatePeriod(quarterlyByEnd, end, entry.fp, ctx.fy, entry.filed);
        p.metrics.sharesOutstanding = entry.item.val;
      }
    } else {
      const attachClosest = (
        map: Map<string, NormalizedFinancialPeriod>,
        candidates: Map<string, CandidateFact>,
      ): void => {
        // Exact periodEnd matches first
        for (const [end, entry] of candidates) {
          const exact = map.get(end);
          if (exact) {
            exact.metrics.sharesOutstanding = entry.item.val;
          }
        }
        // Fallback: snap DEI cover-page share count (reported 1..50 days after periodEnd) to nearest preceding period lacking sharesOutstanding
        const periods = Array.from(map.values()).sort((a, b) => a.periodEnd.localeCompare(b.periodEnd));
        for (const [end, entry] of candidates) {
          if (map.has(end)) continue;
          let bestTarget: NormalizedFinancialPeriod | null = null;
          let bestLag = Number.POSITIVE_INFINITY;
          for (const p of periods) {
            const lag = daysBetween(p.periodEnd, end);
            if (lag >= 1 && lag <= 50 && lag < bestLag) {
              bestLag = lag;
              bestTarget = p;
            }
          }
          if (bestTarget && bestTarget.metrics.sharesOutstanding === undefined) {
            bestTarget.metrics.sharesOutstanding = entry.item.val;
          }
        }
      };
      attachClosest(annualByEnd, sharesBundle.bestAnnual);
      attachClosest(quarterlyByEnd, sharesBundle.bestQuarterly);
    }
  }

  const finalizeDerivedMetrics = (p: NormalizedFinancialPeriod): void => {
    if (p.metrics.grossProfit === undefined && p.metrics.revenue !== undefined && p.metrics.costOfRevenue !== undefined) {
      p.metrics.grossProfit = p.metrics.revenue - p.metrics.costOfRevenue;
    }
    if (p.metrics.operatingCashFlow !== undefined && p.metrics.capex !== undefined) {
      p.metrics.freeCashFlow = p.metrics.operatingCashFlow - Math.abs(p.metrics.capex);
    }
  };

  const annual = Array.from(annualByEnd.values()).sort((a, b) => a.periodEnd.localeCompare(b.periodEnd));
  const quarterly = Array.from(quarterlyByEnd.values()).sort((a, b) => a.periodEnd.localeCompare(b.periodEnd));
  annual.forEach(finalizeDerivedMetrics);
  quarterly.forEach(finalizeDerivedMetrics);

  // Compute TTM from latest 4 consecutive quarters (flow sum + latest quarter instant snapshot)
  const ttm: Partial<Record<CanonicalMetric, number>> = {};
  const last4Candidate = quarterly.slice(-4);
  const isConsecutive4 =
    last4Candidate.length === 4 &&
    [0, 1, 2].every((idx) => {
      const gap = daysBetween(last4Candidate[idx]!.periodEnd, last4Candidate[idx + 1]!.periodEnd);
      return gap >= 60 && gap <= 125;
    });
  if (isConsecutive4) {
    const last4 = last4Candidate;
    const latestQ = last4[3]!;
    for (const [m, rule] of Object.entries(CONCEPT_WATERFALL) as [
      Exclude<CanonicalMetric, 'freeCashFlow'>,
      ConceptRule,
    ][]) {
      if (rule.kind === 'instant') {
        if (latestQ.metrics[m] !== undefined) ttm[m] = latestQ.metrics[m];
      } else {
        const vals = last4.map((q) => q.metrics[m]);
        if (vals.every((v): v is number => v !== undefined)) {
          ttm[m] = Number(vals.reduce((a, b) => a + b, 0).toFixed(4));
        }
      }
    }
    if (ttm.operatingCashFlow !== undefined && ttm.capex !== undefined) {
      ttm.freeCashFlow = ttm.operatingCashFlow - Math.abs(ttm.capex);
    }
    if (ttm.grossProfit === undefined && ttm.revenue !== undefined && ttm.costOfRevenue !== undefined) {
      ttm.grossProfit = ttm.revenue - ttm.costOfRevenue;
    }
  }

  return { annual, quarterly, ttm };
}

function fmtMoney(v: number | undefined): string {
  if (v === undefined || !Number.isFinite(v)) return '—';
  const abs = Math.abs(v);
  if (abs >= 1e9) return `${(v / 1e9).toFixed(2)}B`;
  if (abs >= 1e6) return `${(v / 1e6).toFixed(2)}M`;
  if (abs >= 1e3) return `${(v / 1e3).toFixed(1)}K`;
  return v.toFixed(2);
}

export function renderPeriodsTable(entityName: string, periods: readonly NormalizedFinancialPeriod[]): string {
  const lines = [
    `SEC EDGAR XBRL Summary — ${entityName} (${periods.length} period(s))`,
    'Period       | Form/FP | End Date   | Revenue    | Op Income  | Net Income | Free CF    | EPS Dil',
    '-------------|---------|------------|------------|------------|------------|------------|--------',
  ];
  for (const p of periods) {
    const tag = `FY${p.fiscalYear ?? '????'} ${p.fiscalPeriod}${p.isDerivedQ4 ? '*' : ' '}`.padEnd(12);
    const fp = p.fiscalPeriod.padEnd(7);
    const rev = fmtMoney(p.metrics.revenue).padStart(10);
    const op = fmtMoney(p.metrics.operatingIncome).padStart(10);
    const ni = fmtMoney(p.metrics.netIncome).padStart(10);
    const fcf = fmtMoney(p.metrics.freeCashFlow).padStart(10);
    const eps = (p.metrics.epsDiluted !== undefined ? p.metrics.epsDiluted.toFixed(2) : '—').padStart(7);
    lines.push(`${tag} | ${fp} | ${p.periodEnd.padEnd(10)} | ${rev} | ${op} | ${ni} | ${fcf} | ${eps}`);
  }
  if (periods.some((p) => p.isDerivedQ4)) {
    lines.push('* Q4 derived deterministically from FY cumulative 10-K minus Q1..Q3 10-Q flow frames.');
  }
  return lines.join('\n') + '\n';
}
