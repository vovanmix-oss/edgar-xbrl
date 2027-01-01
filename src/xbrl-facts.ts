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

const CONCEPT_WATERFALL: Record<Exclude<CanonicalMetric, 'freeCashFlow'>, ConceptRule> = {
  revenue: {
    kind: 'duration',
    units: ['USD', 'EUR', 'GBP', 'JPY', 'CAD', 'CHF'],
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
    units: ['USD', 'EUR', 'GBP', 'JPY', 'CAD', 'CHF'],
    tags: ['CostOfGoodsAndServicesSold', 'CostOfRevenue', 'CostOfSales'],
  },
  grossProfit: {
    kind: 'duration',
    units: ['USD', 'EUR', 'GBP', 'JPY', 'CAD', 'CHF'],
    tags: ['GrossProfit'],
  },
  researchAndDevelopment: {
    kind: 'duration',
    units: ['USD', 'EUR', 'GBP', 'JPY', 'CAD', 'CHF'],
    tags: ['ResearchAndDevelopmentExpense', 'ResearchAndDevelopmentExpenseExcludingAcquiredInProcessCost'],
  },
  operatingIncome: {
    kind: 'duration',
    units: ['USD', 'EUR', 'GBP', 'JPY', 'CAD', 'CHF'],
    tags: ['OperatingIncomeLoss', 'ProfitLossFromOperatingActivities'],
  },
  netIncome: {
    kind: 'duration',
    units: ['USD', 'EUR', 'GBP', 'JPY', 'CAD', 'CHF'],
    tags: ['NetIncomeLoss', 'ProfitLossAttributableToOwnersOfParent', 'ProfitLoss'],
  },
  epsDiluted: {
    kind: 'duration',
    units: ['USD/shares'],
    tags: ['EarningsPerShareDiluted', 'DilutedEarningsLossPerShare'],
  },
  totalAssets: {
    kind: 'instant',
    units: ['USD', 'EUR', 'GBP', 'JPY', 'CAD', 'CHF'],
    tags: ['Assets'],
  },
  currentAssets: {
    kind: 'instant',
    units: ['USD', 'EUR', 'GBP', 'JPY', 'CAD', 'CHF'],
    tags: ['AssetsCurrent'],
  },
  cashAndEquivalents: {
    kind: 'instant',
    units: ['USD', 'EUR', 'GBP', 'JPY', 'CAD', 'CHF'],
    tags: [
      'CashAndCashEquivalentsAtCarryingValue',
      'CashCashEquivalentsRestrictedCashAndRestrictedCashEquivalents',
      'CashAndCashEquivalents',
    ],
  },
  totalLiabilities: {
    kind: 'instant',
    units: ['USD', 'EUR', 'GBP', 'JPY', 'CAD', 'CHF'],
    tags: ['Liabilities'],
  },
  currentLiabilities: {
    kind: 'instant',
    units: ['USD', 'EUR', 'GBP', 'JPY', 'CAD', 'CHF'],
    tags: ['LiabilitiesCurrent'],
  },
  longTermDebt: {
    kind: 'instant',
    units: ['USD', 'EUR', 'GBP', 'JPY', 'CAD', 'CHF'],
    tags: ['LongTermDebtNoncurrent', 'LongTermDebt', 'LongTermDebtAndCapitalLeaseObligations'],
  },
  stockholdersEquity: {
    kind: 'instant',
    units: ['USD', 'EUR', 'GBP', 'JPY', 'CAD', 'CHF'],
    tags: [
      'StockholdersEquity',
      'StockholdersEquityIncludingPortionAttributableToNoncontrollingInterest',
      'Equity',
    ],
  },
  operatingCashFlow: {
    kind: 'duration',
    units: ['USD', 'EUR', 'GBP', 'JPY', 'CAD', 'CHF'],
    tags: ['NetCashProvidedByUsedInOperatingActivities', 'CashFlowsFromUsedInOperatingActivities'],
  },
  capex: {
    kind: 'duration',
    units: ['USD', 'EUR', 'GBP', 'JPY', 'CAD', 'CHF'],
    tags: [
      'PaymentsToAcquirePropertyPlantAndEquipment',
      'PaymentsToAcquireProductiveAssets',
      'PurchaseOfPropertyPlantAndEquipmentClassifiedAsInvestingActivities',
    ],
  },
  sharesOutstanding: {
    kind: 'instant',
    units: ['shares'],
    tags: ['EntityCommonStockSharesOutstanding', 'CommonStockSharesOutstanding'],
  },
};

function daysBetween(startIso: string, endIso: string): number {
  const s = Date.parse(`${startIso}T00:00:00Z`);
  const e = Date.parse(`${endIso}T00:00:00Z`);
  return Math.round((e - s) / 86_400_000);
}

const ALLOWED_FORMS = new Set(['10-K', '10-K/A', '10-Q', '10-Q/A', '20-F', '20-F/A', '40-F', '40-F/A']);

export interface NormalizeFactsOptions {
  /**
   * Strict point-in-time cutoff ("YYYY-MM-DD"). Facts filed AFTER asOfDate are ignored
   * so backtests never suffer restatement look-ahead bias.
   */
  asOfDate?: string;
}

export function normalizeCompanyFacts(
  companyFacts: RawSecCompanyFacts,
  options: NormalizeFactsOptions = {},
): { annual: NormalizedFinancialPeriod[]; quarterly: NormalizedFinancialPeriod[]; ttm: Partial<Record<CanonicalMetric, number>> } {
  const asOf = options.asOfDate;
  const namespaces = [
    companyFacts.facts['us-gaap'],
    companyFacts.facts['ifrs-full'],
    companyFacts.facts.ifrs,
    companyFacts.facts.dei,
  ].filter(Boolean) as Record<string, { units: Record<string, RawSecFactItem[]> }>[];

  // Key: `${fp}|${end}` -> NormalizedFinancialPeriod
  const annualByEnd = new Map<string, NormalizedFinancialPeriod>();
  const quarterlyByEnd = new Map<string, NormalizedFinancialPeriod>();
  // Track fiscal year quarterly durations for Q4 derivation: fy -> { Q1, Q2, Q3, FY }
  const fyFlowTracker = new Map<
    number,
    {
      fyEnd?: string;
      fyFiled?: string;
      FY: Partial<Record<CanonicalMetric, number>>;
      Q1: Partial<Record<CanonicalMetric, number>>;
      Q2: Partial<Record<CanonicalMetric, number>>;
      Q3: Partial<Record<CanonicalMetric, number>>;
      hasExplicitQ4: boolean;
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
    } else if (filed > p.filedDate) {
      p.filedDate = filed;
    }
    if (fy !== null && p.fiscalYear === null) p.fiscalYear = fy;
    return p;
  };

  for (const [metricName, rule] of Object.entries(CONCEPT_WATERFALL) as [
    Exclude<CanonicalMetric, 'freeCashFlow'>,
    ConceptRule,
  ][]) {
    // Collect all candidate items across tags in priority order, picking highest-priority tag available per periodEnd
    const bestAnnual = new Map<string, { priority: number; filed: string; item: RawSecFactItem }>();
    const bestQuarterly = new Map<string, { priority: number; filed: string; fp: 'Q1' | 'Q2' | 'Q3' | 'Q4'; item: RawSecFactItem }>();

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
              if (days >= 345 && days <= 385) {
                const prev = bestAnnual.get(item.end);
                // Prefer higher-priority tag, or latest point-in-time filing on same tag
                if (!prev || tagIdx < prev.priority || (tagIdx === prev.priority && item.filed >= prev.filed)) {
                  bestAnnual.set(item.end, { priority: tagIdx, filed: item.filed, item });
                }
              } else if (days >= 75 && days <= 105) {
                const fp =
                  item.fp === 'Q1' || item.fp === 'Q2' || item.fp === 'Q3' || item.fp === 'Q4'
                    ? item.fp
                    : item.form.startsWith('10-K')
                      ? 'Q4'
                      : 'Q1';
                const prev = bestQuarterly.get(item.end);
                if (!prev || tagIdx < prev.priority || (tagIdx === prev.priority && item.filed >= prev.filed)) {
                  bestQuarterly.set(item.end, { priority: tagIdx, filed: item.filed, fp, item });
                }
              }
            } else {
              // Instant balance-sheet / share-count metric
              if (item.form.startsWith('10-K') || item.form.startsWith('20-F') || item.fp === 'FY') {
                const prevA = bestAnnual.get(item.end);
                if (!prevA || tagIdx < prevA.priority || (tagIdx === prevA.priority && item.filed >= prevA.filed)) {
                  bestAnnual.set(item.end, { priority: tagIdx, filed: item.filed, item });
                }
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

    for (const [end, entry] of bestAnnual) {
      const fy = Number(end.slice(0, 4));
      const p = getOrCreatePeriod(annualByEnd, end, 'FY', fy, entry.filed);
      p.metrics[metricName] = entry.item.val;
      if (rule.kind === 'duration' && fy) {
        let tr = fyFlowTracker.get(fy);
        if (!tr) {
          tr = { FY: {}, Q1: {}, Q2: {}, Q3: {}, hasExplicitQ4: false };
          fyFlowTracker.set(fy, tr);
        }
        tr.fyEnd = end;
        tr.fyFiled = entry.filed;
        tr.FY[metricName] = entry.item.val;
      }
    }

    const annualEndByFy = new Map<number, string>();
    for (const [aEnd] of bestAnnual) {
      annualEndByFy.set(Number(aEnd.slice(0, 4)), aEnd);
    }
    const resolveQuarterFy = (qEnd: string): number => {
      for (const [candFy, aEnd] of annualEndByFy) {
        const diff = daysBetween(qEnd, aEnd);
        if (diff >= 0 && diff <= 370) return candFy;
      }
      return Number(qEnd.slice(0, 4));
    };

    for (const [end, entry] of bestQuarterly) {
      const fy = resolveQuarterFy(end);
      const p = getOrCreatePeriod(quarterlyByEnd, end, entry.fp, fy, entry.filed);
      p.metrics[metricName] = entry.item.val;
      if (rule.kind === 'duration' && fy) {
        let tr = fyFlowTracker.get(fy);
        if (!tr) {
          tr = { FY: {}, Q1: {}, Q2: {}, Q3: {}, hasExplicitQ4: false };
          fyFlowTracker.set(fy, tr);
        }
        if (entry.fp === 'Q4') {
          tr.hasExplicitQ4 = true;
        } else {
          tr[entry.fp][metricName] = entry.item.val;
        }
      }
    }
  }

  // Synthesize standalone Q4 duration metrics when 10-K only reported full-year FY flows
  const flowMetrics = (Object.entries(CONCEPT_WATERFALL) as [Exclude<CanonicalMetric, 'freeCashFlow'>, ConceptRule][])
    .filter(([, r]) => r.kind === 'duration' && r.units.includes('USD'))
    .map(([m]) => m);

  for (const [fy, tr] of fyFlowTracker) {
    if (!tr.fyEnd || !tr.fyFiled) continue;
    const q4Period = getOrCreatePeriod(quarterlyByEnd, tr.fyEnd, 'Q4', fy, tr.fyFiled);
    for (const m of flowMetrics) {
      if (q4Period.metrics[m] === undefined) {
        const fyVal = tr.FY[m];
        const q1Val = tr.Q1[m];
        const q2Val = tr.Q2[m];
        const q3Val = tr.Q3[m];
        if (fyVal !== undefined && q1Val !== undefined && q2Val !== undefined && q3Val !== undefined) {
          q4Period.metrics[m] = Number((fyVal - (q1Val + q2Val + q3Val)).toFixed(4));
          q4Period.isDerivedQ4 = true;
        }
      }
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
