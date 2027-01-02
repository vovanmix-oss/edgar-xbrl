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
  unitKind: 'currency' | 'perShare' | 'shares';
  tags: readonly string[];
}

export const SUPPORTED_CURRENCIES = [
  'USD',
  'EUR',
  'GBP',
  'JPY',
  'CAD',
  'CHF',
  'CNY',
  'AUD',
  'HKD',
  'KRW',
  'INR',
  'SEK',
  'DKK',
  'NOK',
  'SGD',
  'BRL',
  'MXN',
  'TWD',
  'ILS',
] as const;

const CONCEPT_WATERFALL: Record<Exclude<CanonicalMetric, 'freeCashFlow'>, ConceptRule> = {
  revenue: {
    kind: 'duration',
    unitKind: 'currency',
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
    unitKind: 'currency',
    tags: ['CostOfGoodsAndServicesSold', 'CostOfRevenue', 'CostOfSales'],
  },
  grossProfit: {
    kind: 'duration',
    unitKind: 'currency',
    tags: ['GrossProfit'],
  },
  researchAndDevelopment: {
    kind: 'duration',
    unitKind: 'currency',
    tags: ['ResearchAndDevelopmentExpense', 'ResearchAndDevelopmentExpenseExcludingAcquiredInProcessCost'],
  },
  operatingIncome: {
    kind: 'duration',
    unitKind: 'currency',
    tags: ['OperatingIncomeLoss', 'ProfitLossFromOperatingActivities'],
  },
  netIncome: {
    kind: 'duration',
    unitKind: 'currency',
    tags: ['NetIncomeLoss', 'ProfitLossAttributableToOwnersOfParent', 'ProfitLoss'],
  },
  epsDiluted: {
    kind: 'duration',
    unitKind: 'perShare',
    tags: ['EarningsPerShareDiluted', 'DilutedEarningsLossPerShare'],
  },
  totalAssets: {
    kind: 'instant',
    unitKind: 'currency',
    tags: ['Assets'],
  },
  currentAssets: {
    kind: 'instant',
    unitKind: 'currency',
    tags: ['AssetsCurrent'],
  },
  cashAndEquivalents: {
    kind: 'instant',
    unitKind: 'currency',
    tags: [
      'CashAndCashEquivalentsAtCarryingValue',
      'CashCashEquivalentsRestrictedCashAndRestrictedCashEquivalents',
      'CashAndCashEquivalents',
    ],
  },
  totalLiabilities: {
    kind: 'instant',
    unitKind: 'currency',
    tags: ['Liabilities'],
  },
  currentLiabilities: {
    kind: 'instant',
    unitKind: 'currency',
    tags: ['LiabilitiesCurrent'],
  },
  longTermDebt: {
    kind: 'instant',
    unitKind: 'currency',
    tags: ['LongTermDebtNoncurrent', 'LongTermDebt', 'LongTermDebtAndCapitalLeaseObligations'],
  },
  stockholdersEquity: {
    kind: 'instant',
    unitKind: 'currency',
    tags: [
      'StockholdersEquity',
      'StockholdersEquityIncludingPortionAttributableToNoncontrollingInterest',
      'Equity',
    ],
  },
  operatingCashFlow: {
    kind: 'duration',
    unitKind: 'currency',
    tags: ['NetCashProvidedByUsedInOperatingActivities', 'CashFlowsFromUsedInOperatingActivities'],
  },
  capex: {
    kind: 'duration',
    unitKind: 'currency',
    tags: [
      'PaymentsToAcquirePropertyPlantAndEquipment',
      'PaymentsToAcquireProductiveAssets',
      'PurchaseOfPropertyPlantAndEquipmentClassifiedAsInvestingActivities',
    ],
  },
  sharesOutstanding: {
    kind: 'instant',
    unitKind: 'shares',
    tags: ['CommonStockSharesOutstanding', 'EntityCommonStockSharesOutstanding'],
  },
};

const ISO_DATE_RE = /^(\d{4})-(\d{2})-(\d{2})$/;

export function isValidIsoDate(value: unknown): value is string {
  if (typeof value !== 'string') return false;
  const m = ISO_DATE_RE.exec(value);
  if (!m) return false;
  const year = Number(m[1]);
  const month = Number(m[2]);
  const day = Number(m[3]);
  const dt = new Date(0);
  dt.setUTCFullYear(year, month - 1, day);
  dt.setUTCHours(0, 0, 0, 0);
  return dt.getUTCFullYear() === year && dt.getUTCMonth() === month - 1 && dt.getUTCDate() === day;
}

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

function round4(n: number): number {
  const r = Number(n.toFixed(4));
  return Object.is(r, -0) ? 0 : r;
}

function maxDate(...dates: string[]): string {
  let best = dates[0] ?? '';
  for (let i = 1; i < dates.length; i++) {
    if (dates[i]! > best) best = dates[i]!;
  }
  return best;
}

const ALLOWED_FORMS = new Set(['10-K', '10-K/A', '10-Q', '10-Q/A', '20-F', '20-F/A', '40-F', '40-F/A']);
const ANNUAL_FORMS = new Set(['10-K', '10-K/A', '20-F', '20-F/A', '40-F', '40-F/A']);

export interface NormalizeFactsOptions {
  /**
   * Strict point-in-time cutoff ("YYYY-MM-DD"). Facts filed AFTER asOfDate are ignored
   * so backtests never suffer restatement look-ahead bias.
   */
  asOfDate?: string;
  /**
   * Optional explicit ISO 4217 reporting currency (e.g. "USD", "EUR", "JPY").
   * When omitted, the dominant reporting currency across valid monetary facts is pinned automatically
   * so dual-currency 20-F / 40-F filings never mix currencies across metrics or periods.
   */
  currency?: string;
}

interface CandidateFact {
  priority: number;
  tag: string;
  unit: string;
  filed: string;
  isAmendment: boolean;
  item: RawSecFactItem;
}

interface QuarterlyCandidateFact extends CandidateFact {
  fp: 'Q1' | 'Q2' | 'Q3' | 'Q4';
}

/**
 * Total strict tuple order guaranteeing 100% array-permutation invariance and restatement precedence:
 * 1. Newer `filed` date wins (ensures later 10-K/A & 10-Q/A restatements always supersede older filings)
 * 2. Amended form (`/A`) wins on same-day filings
 * 3. Higher concept priority (`priority` ascending) wins within the same filing
 * 4. Canonical `frame` presence, higher `accn`, and numeric value break any residual duplicate ties deterministically
 */
function isBetterCandidate(next: CandidateFact, prev: CandidateFact | undefined): boolean {
  if (!prev) return true;
  if (next.filed !== prev.filed) return next.filed > prev.filed;
  if (next.isAmendment !== prev.isAmendment) return next.isAmendment;
  if (next.priority !== prev.priority) return next.priority < prev.priority;
  const nextAccn = next.item.accn ?? '';
  const prevAccn = prev.item.accn ?? '';
  if (nextAccn !== prevAccn) return nextAccn > prevAccn;
  const nextFrame = Boolean(next.item.frame);
  const prevFrame = Boolean(prev.item.frame);
  if (nextFrame !== prevFrame) return nextFrame;
  return next.item.val > prev.item.val;
}

function detectDominantCurrency(
  namespaces: Record<string, { units?: Record<string, RawSecFactItem[]> }>[],
  asOf?: string,
): string {
  const counts = new Map<string, number>();
  for (const rule of Object.values(CONCEPT_WATERFALL)) {
    if (rule.unitKind !== 'currency') continue;
    for (const tag of rule.tags) {
      for (const ns of namespaces) {
        const concept = ns[tag];
        if (!concept || typeof concept !== 'object' || !concept.units || typeof concept.units !== 'object') continue;
        for (const [unitName, items] of Object.entries(concept.units)) {
          const upperUnit = unitName.toUpperCase();
          if (!(SUPPORTED_CURRENCIES as readonly string[]).includes(upperUnit) && !/^[A-Z]{3}$/.test(upperUnit)) {
            continue;
          }
          if (!Array.isArray(items)) continue;
          for (const item of items) {
            if (!item || typeof item !== 'object') continue;
            if (!ALLOWED_FORMS.has(item.form)) continue;
            if (typeof item.val !== 'number' || !Number.isFinite(item.val)) continue;
            if (!isValidIsoDate(item.end) || !isValidIsoDate(item.filed)) continue;
            if (asOf && item.filed > asOf) continue;
            if (rule.kind === 'duration' && !isValidIsoDate(item.start)) continue;
            counts.set(upperUnit, (counts.get(upperUnit) ?? 0) + 1);
          }
        }
      }
    }
  }
  if (counts.size === 0) return 'USD';
  let bestCur = 'USD';
  let bestCount = -1;
  let bestRank = Number.POSITIVE_INFINITY;
  for (const [cur, cnt] of counts) {
    const idx = (SUPPORTED_CURRENCIES as readonly string[]).indexOf(cur);
    const rank = idx === -1 ? 999 : idx;
    if (cnt > bestCount || (cnt === bestCount && (rank < bestRank || (rank === bestRank && cur < bestCur)))) {
      bestCur = cur;
      bestCount = cnt;
      bestRank = rank;
    }
  }
  return bestCur;
}

export function normalizeCompanyFacts(
  companyFacts: RawSecCompanyFacts,
  options: NormalizeFactsOptions = {},
): {
  currency: string;
  annual: NormalizedFinancialPeriod[];
  quarterly: NormalizedFinancialPeriod[];
  ttm: Partial<Record<CanonicalMetric, number>>;
} {
  if (
    !companyFacts ||
    typeof companyFacts !== 'object' ||
    Array.isArray(companyFacts) ||
    !companyFacts.facts ||
    typeof companyFacts.facts !== 'object' ||
    Array.isArray(companyFacts.facts)
  ) {
    throw new TypeError('Invalid SEC companyfacts payload: expected an object containing a facts record.');
  }

  const asOf = options.asOfDate;
  if (asOf !== undefined && !isValidIsoDate(asOf)) {
    throw new Error(`Invalid asOfDate '${asOf}' (expected valid YYYY-MM-DD calendar date).`);
  }

  const rawFactsObj = companyFacts.facts as Record<string, unknown>;
  const namespaces = [rawFactsObj['us-gaap'], rawFactsObj['ifrs-full'], rawFactsObj['ifrs'], rawFactsObj['dei']].filter(
    (ns): ns is Record<string, { units?: Record<string, RawSecFactItem[]> }> =>
      Boolean(ns && typeof ns === 'object' && !Array.isArray(ns)),
  );

  const pinnedCurrency = options.currency
    ? options.currency.trim().toUpperCase()
    : detectDominantCurrency(namespaces, asOf);
  if (!/^[A-Z]{3}$/.test(pinnedCurrency)) {
    throw new Error(`Invalid currency code '${options.currency}' (expected 3-letter ISO 4217 currency).`);
  }

  const annualByEnd = new Map<string, NormalizedFinancialPeriod>();
  const quarterlyByEnd = new Map<string, NormalizedFinancialPeriod>();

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

    const targetUnitLower =
      rule.unitKind === 'currency'
        ? pinnedCurrency.toLowerCase()
        : rule.unitKind === 'perShare'
          ? `${pinnedCurrency.toLowerCase()}/shares`
          : 'shares';

    for (let tagIdx = 0; tagIdx < rule.tags.length; tagIdx++) {
      const tag = rule.tags[tagIdx]!;
      for (const ns of namespaces) {
        const concept = ns[tag];
        if (!concept || typeof concept !== 'object' || !concept.units || typeof concept.units !== 'object') continue;
        for (const [unitKey, items] of Object.entries(concept.units)) {
          if (unitKey.toLowerCase() !== targetUnitLower) continue;
          if (!Array.isArray(items)) continue;
          for (const item of items) {
            if (!item || typeof item !== 'object') continue;
            if (!ALLOWED_FORMS.has(item.form)) continue;
            if (typeof item.val !== 'number' || !Number.isFinite(item.val)) continue;
            if (!isValidIsoDate(item.end) || !isValidIsoDate(item.filed)) continue;
            if (asOf && item.filed > asOf) continue;

            const isAmendment = item.form.endsWith('/A');
            const baseCand: CandidateFact = {
              priority: tagIdx,
              tag,
              unit: pinnedCurrency,
              filed: item.filed,
              isAmendment,
              item,
            };

            if (rule.kind === 'duration') {
              if (!isValidIsoDate(item.start)) continue;
              const days = daysBetween(item.start, item.end);
              if (!Number.isFinite(days) || days < 0) continue;
              if (days >= 345 && days <= 385) {
                if (isBetterCandidate(baseCand, bestAnnual.get(item.end))) {
                  bestAnnual.set(item.end, baseCand);
                }
                if (metricName !== 'sharesOutstanding') allAnnualEndDates.add(item.end);
              } else if (days >= 75 && days <= 105) {
                const fp =
                  item.fp === 'Q1' || item.fp === 'Q2' || item.fp === 'Q3' || item.fp === 'Q4'
                    ? item.fp
                    : ANNUAL_FORMS.has(item.form)
                      ? 'Q4'
                      : 'Q1';
                const qCand: QuarterlyCandidateFact = { ...baseCand, fp };
                if (isBetterCandidate(qCand, bestQuarterly.get(item.end))) {
                  bestQuarterly.set(item.end, qCand);
                }
              } else if (days >= 165 && days <= 205 && item.fp === 'Q2') {
                if (isBetterCandidate(baseCand, bestYtdQ2.get(item.end))) {
                  bestYtdQ2.set(item.end, baseCand);
                }
              } else if (days >= 255 && days <= 295 && item.fp === 'Q3') {
                if (isBetterCandidate(baseCand, bestYtdQ3.get(item.end))) {
                  bestYtdQ3.set(item.end, baseCand);
                }
              }
            } else {
              // Instant balance-sheet / share-count metric
              if (ANNUAL_FORMS.has(item.form) || item.fp === 'FY') {
                if (isBetterCandidate(baseCand, bestAnnual.get(item.end))) {
                  bestAnnual.set(item.end, baseCand);
                }
                if (metricName !== 'sharesOutstanding' && ANNUAL_FORMS.has(item.form)) {
                  allAnnualEndDates.add(item.end);
                }
                const qCand: QuarterlyCandidateFact = { ...baseCand, fp: 'Q4' };
                if (isBetterCandidate(qCand, bestQuarterly.get(item.end))) {
                  bestQuarterly.set(item.end, qCand);
                }
              } else {
                const fp =
                  item.fp === 'Q1' || item.fp === 'Q2' || item.fp === 'Q3' || item.fp === 'Q4' ? item.fp : 'Q1';
                const qCand: QuarterlyCandidateFact = { ...baseCand, fp };
                if (isBetterCandidate(qCand, bestQuarterly.get(item.end))) {
                  bestQuarterly.set(item.end, qCand);
                }
              }
            }
          }
        }
      }
    }

    // Derive standalone Q2 and Q3 from 6M/9M YTD frames when 10-Q only reports cumulative YTD flows
    if (rule.kind === 'duration' && rule.unitKind === 'currency') {
      const sortedQ2 = Array.from(bestYtdQ2.entries()).sort((a, b) => a[0].localeCompare(b[0]));
      for (const [q2End, ytd2] of sortedQ2) {
        if (bestQuarterly.has(q2End) || !ytd2.item.start) continue;
        const sortedQ = Array.from(bestQuarterly.entries()).sort((a, b) => a[0].localeCompare(b[0]));
        for (const [q1End, q1] of sortedQ) {
          if (q1.fp !== 'Q1' || !q1.item.start || q1.tag !== ytd2.tag) continue;
          const startDiff = Math.abs(daysBetween(q1.item.start, ytd2.item.start));
          const endGap = daysBetween(q1End, q2End);
          if (startDiff <= 7 && endGap >= 70 && endGap <= 110) {
            const derivedVal = round4(ytd2.item.val - q1.item.val);
            const effectiveFiled = maxDate(ytd2.filed, q1.filed);
            bestQuarterly.set(q2End, {
              ...ytd2,
              filed: effectiveFiled,
              fp: 'Q2',
              item: { ...ytd2.item, val: derivedVal, filed: effectiveFiled },
            });
            break;
          }
        }
      }

      const sortedQ3 = Array.from(bestYtdQ3.entries()).sort((a, b) => a[0].localeCompare(b[0]));
      for (const [q3End, ytd3] of sortedQ3) {
        if (bestQuarterly.has(q3End) || !ytd3.item.start) continue;
        let matched = false;
        for (const [q2End, ytd2] of sortedQ2) {
          if (!ytd2.item.start || ytd2.tag !== ytd3.tag) continue;
          const startDiff = Math.abs(daysBetween(ytd2.item.start, ytd3.item.start));
          const endGap = daysBetween(q2End, q3End);
          if (startDiff <= 7 && endGap >= 70 && endGap <= 110) {
            const derivedVal = round4(ytd3.item.val - ytd2.item.val);
            const effectiveFiled = maxDate(ytd3.filed, ytd2.filed);
            bestQuarterly.set(q3End, {
              ...ytd3,
              filed: effectiveFiled,
              fp: 'Q3',
              item: { ...ytd3.item, val: derivedVal, filed: effectiveFiled },
            });
            matched = true;
            break;
          }
        }
        if (!matched) {
          let q1Candidate: QuarterlyCandidateFact | undefined;
          let q2Candidate: QuarterlyCandidateFact | undefined;
          const sortedQ = Array.from(bestQuarterly.entries()).sort((a, b) => a[0].localeCompare(b[0]));
          for (const [, q] of sortedQ) {
            if (
              q.fp === 'Q1' &&
              q.tag === ytd3.tag &&
              q.item.start &&
              Math.abs(daysBetween(q.item.start, ytd3.item.start)) <= 7
            ) {
              q1Candidate = q;
            }
          }
          if (q1Candidate) {
            for (const [candEnd, q] of sortedQ) {
              const g1 = daysBetween(q1Candidate.item.end, candEnd);
              const g2 = daysBetween(candEnd, q3End);
              if (q.fp === 'Q2' && q.tag === ytd3.tag && g1 >= 70 && g1 <= 110 && g2 >= 70 && g2 <= 110) {
                q2Candidate = q;
                break;
              }
            }
          }
          if (q1Candidate && q2Candidate) {
            const derivedVal = round4(ytd3.item.val - (q1Candidate.item.val + q2Candidate.item.val));
            const effectiveFiled = maxDate(ytd3.filed, q1Candidate.filed, q2Candidate.filed);
            bestQuarterly.set(q3End, {
              ...ytd3,
              filed: effectiveFiled,
              fp: 'Q3',
              item: { ...ytd3.item, val: derivedVal, filed: effectiveFiled },
            });
          }
        }
      }
    }

    collectedByMetric.set(metricName, { rule, bestAnnual, bestQuarterly, bestYtdQ2, bestYtdQ3 });
  }

  // Fallback annual anchors from FY instant rows only if no annual form / annual duration existed
  if (allAnnualEndDates.size === 0) {
    for (const [metricName, bundle] of collectedByMetric) {
      if (metricName === 'sharesOutstanding') continue;
      for (const end of bundle.bestAnnual.keys()) allAnnualEndDates.add(end);
    }
  }

  const annualAnchors = Array.from(allAnnualEndDates)
    .sort((a, b) => a.localeCompare(b))
    .map((fyEnd) => ({ fyEnd, fy: inferAnnualFiscalYear(fyEnd) }));
  const annualEndSet = new Set(annualAnchors.map((a) => a.fyEnd));

  const resolveQuarterContext = (qEnd: string, item: RawSecFactItem): { fy: number; matchedFyEnd: string | null } => {
    for (const anchor of annualAnchors) {
      const diff = daysBetween(qEnd, anchor.fyEnd);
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

  interface TrackedFlowSlot {
    val: number;
    filed: string;
    tag: string;
    start?: string;
  }

  const fyFlowTracker = new Map<
    string,
    {
      fy: number;
      fyEnd: string;
      fyFiled: string;
      FY: Partial<Record<CanonicalMetric, TrackedFlowSlot>>;
      YTD_Q3: Partial<Record<CanonicalMetric, TrackedFlowSlot>>;
      Q1: Partial<Record<CanonicalMetric, TrackedFlowSlot>>;
      Q2: Partial<Record<CanonicalMetric, TrackedFlowSlot>>;
      Q3: Partial<Record<CanonicalMetric, TrackedFlowSlot>>;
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
        tr.FY[metricName] = {
          val: entry.item.val,
          filed: entry.filed,
          tag: entry.tag,
          ...(entry.item.start ? { start: entry.item.start } : {}),
        };
      }
    }

    if (rule.kind === 'duration') {
      for (const [q3End, ytd3] of bestYtdQ3) {
        const ctx = resolveQuarterContext(q3End, ytd3.item);
        if (ctx.matchedFyEnd) {
          const tr = fyFlowTracker.get(ctx.matchedFyEnd);
          const fySlot = tr?.FY[metricName];
          if (
            tr &&
            fySlot &&
            fySlot.tag === ytd3.tag &&
            (!fySlot.start || !ytd3.item.start || Math.abs(daysBetween(fySlot.start, ytd3.item.start)) <= 7)
          ) {
            tr.YTD_Q3[metricName] = {
              val: ytd3.item.val,
              filed: ytd3.filed,
              tag: ytd3.tag,
              ...(ytd3.item.start ? { start: ytd3.item.start } : {}),
            };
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
        const fySlot = tr?.FY[metricName];
        if (tr && fySlot && fySlot.tag === entry.tag) {
          // For Q1, also verify its start date aligns with the annual FY start date (rejects stub transition quarters)
          if (
            effectiveFp === 'Q1' &&
            fySlot.start &&
            entry.item.start &&
            Math.abs(daysBetween(fySlot.start, entry.item.start)) > 7
          ) {
            continue;
          }
          tr[effectiveFp][metricName] = {
            val: entry.item.val,
            filed: entry.filed,
            tag: entry.tag,
            ...(entry.item.start ? { start: entry.item.start } : {}),
          };
        }
      }
    }
  }

  // Synthesize standalone Q4 duration metrics when 10-K only reported full-year FY flows
  const flowMetrics = (Object.entries(CONCEPT_WATERFALL) as [Exclude<CanonicalMetric, 'freeCashFlow'>, ConceptRule][])
    .filter(([, r]) => r.kind === 'duration' && r.unitKind === 'currency')
    .map(([m]) => m);

  for (const [, tr] of fyFlowTracker) {
    const q4Period = getOrCreatePeriod(quarterlyByEnd, tr.fyEnd, 'Q4', tr.fy, tr.fyFiled);
    for (const m of flowMetrics) {
      if (q4Period.metrics[m] === undefined) {
        const fySlot = tr.FY[m];
        const q1Slot = tr.Q1[m];
        const q2Slot = tr.Q2[m];
        const q3Slot = tr.Q3[m];
        const ytd3Slot = tr.YTD_Q3[m];
        if (fySlot && q1Slot && q2Slot && q3Slot) {
          q4Period.metrics[m] = round4(fySlot.val - (q1Slot.val + q2Slot.val + q3Slot.val));
          q4Period.isDerivedQ4 = true;
          const maxFiled = maxDate(q4Period.filedDate, fySlot.filed, q1Slot.filed, q2Slot.filed, q3Slot.filed);
          q4Period.filedDate = maxFiled;
        } else if (fySlot && ytd3Slot) {
          q4Period.metrics[m] = round4(fySlot.val - ytd3Slot.val);
          q4Period.isDerivedQ4 = true;
          const maxFiled = maxDate(q4Period.filedDate, fySlot.filed, ytd3Slot.filed);
          q4Period.filedDate = maxFiled;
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
        const sortedCandidates = Array.from(candidates.entries()).sort((a, b) => a[0].localeCompare(b[0]));
        for (const [end, entry] of sortedCandidates) {
          const exact = map.get(end);
          if (exact) {
            exact.metrics.sharesOutstanding = entry.item.val;
            if (entry.filed > exact.filedDate) exact.filedDate = entry.filed;
          }
        }
        const periods = Array.from(map.values()).sort((a, b) => a.periodEnd.localeCompare(b.periodEnd));
        for (const [end, entry] of sortedCandidates) {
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
            if (entry.filed > bestTarget.filedDate) bestTarget.filedDate = entry.filed;
          }
        }
      };
      attachClosest(annualByEnd, sharesBundle.bestAnnual);
      attachClosest(quarterlyByEnd, sharesBundle.bestQuarterly);
    }
  }

  const finalizeDerivedMetrics = (p: NormalizedFinancialPeriod): void => {
    if (p.metrics.grossProfit === undefined && p.metrics.revenue !== undefined && p.metrics.costOfRevenue !== undefined) {
      p.metrics.grossProfit = round4(p.metrics.revenue - p.metrics.costOfRevenue);
    }
    if (p.metrics.operatingCashFlow !== undefined && p.metrics.capex !== undefined) {
      p.metrics.freeCashFlow = round4(p.metrics.operatingCashFlow - Math.abs(p.metrics.capex));
    }
  };

  const annual = Array.from(annualByEnd.values()).sort((a, b) => a.periodEnd.localeCompare(b.periodEnd));
  const quarterly = Array.from(quarterlyByEnd.values()).sort((a, b) => a.periodEnd.localeCompare(b.periodEnd));
  annual.forEach(finalizeDerivedMetrics);
  quarterly.forEach(finalizeDerivedMetrics);

  // Compute TTM from latest 4 consecutive distinct fiscal quarters (flow sum + latest quarter instant snapshot)
  const ttm: Partial<Record<CanonicalMetric, number>> = {};
  const last4Candidate = quarterly.slice(-4);
  const distinctFps = new Set(last4Candidate.map((q) => q.fiscalPeriod));
  const isConsecutive4 =
    last4Candidate.length === 4 &&
    distinctFps.size === 4 &&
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
          ttm[m] = round4(vals.reduce((a, b) => a + b, 0));
        }
      }
    }
    if (ttm.operatingCashFlow !== undefined && ttm.capex !== undefined) {
      ttm.freeCashFlow = round4(ttm.operatingCashFlow - Math.abs(ttm.capex));
    }
    if (ttm.grossProfit === undefined && ttm.revenue !== undefined && ttm.costOfRevenue !== undefined) {
      ttm.grossProfit = round4(ttm.revenue - ttm.costOfRevenue);
    }
  }

  return { currency: pinnedCurrency, annual, quarterly, ttm };
}

export function fmtMoney(v: number | undefined): string {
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
