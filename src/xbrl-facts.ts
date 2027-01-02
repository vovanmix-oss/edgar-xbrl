import {
  adjustNormalizedFactsForSplits,
  extractStockSplitsFromFacts,
  mergeCalculationLinkbases,
  type CalculationLinkbase,
  type FactDerivationKind,
  type FactProvenance,
  type ProvenanceOperand,
  type StockSplitEvent,
} from './linkbase-provenance.js';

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

export type RawSecNamespaceFacts = Record<string, { units: Record<string, RawSecFactItem[]> }>;

export interface RawSecCompanyFacts {
  cik: number | string;
  entityName: string;
  facts: {
    'us-gaap'?: RawSecNamespaceFacts;
    ifrs?: RawSecNamespaceFacts;
    'ifrs-full'?: RawSecNamespaceFacts;
    dei?: RawSecNamespaceFacts;
    [customNamespace: string]: RawSecNamespaceFacts | undefined;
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
  provenance?: Partial<Record<CanonicalMetric, FactProvenance>>;
  splitFactorApplied?: number;
  splitBasisId?: string;
}

export interface NormalizedCompanyFactsResult {
  currency: string;
  annual: NormalizedFinancialPeriod[];
  quarterly: NormalizedFinancialPeriod[];
  ttm: Partial<Record<CanonicalMetric, number>>;
  ttmProvenance?: Partial<Record<CanonicalMetric, FactProvenance>>;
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
   */
  currency?: string;
  /**
   * Optional XBRL Calculation Linkbase XML string(s) or parsed `CalculationLinkbase` objects (`*_cal.xml`)
   * enabling custom filer extension concepts (e.g. bank/utility/insurer tags) to roll up deterministically
   * into canonical US-GAAP/IFRS parent concepts with `+1` / `-1` weights.
   */
  calculationLinkbases?: readonly (string | CalculationLinkbase)[];
  /**
   * Optional stock-split retro-adjustment policy: `'auto'` extracts `StockholdersEquityNoteStockSplitConversionRatio1`
   * from `companyFacts` (respecting `asOfDate`), or pass explicit `StockSplitEvent[]`.
   */
  splits?: 'auto' | readonly StockSplitEvent[];
}

interface CandidateFact {
  priority: number;
  tag: string;
  unitDisplay: string;
  filed: string;
  isAmendment: boolean;
  item: RawSecFactItem;
  derivation: FactDerivationKind;
  formula?: string;
  operands?: readonly ProvenanceOperand[];
}

interface QuarterlyCandidateFact extends CandidateFact {
  fp: 'Q1' | 'Q2' | 'Q3' | 'Q4';
}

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
  for (const ns of namespaces) {
    for (const concept of Object.values(ns)) {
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
          counts.set(upperUnit, (counts.get(upperUnit) ?? 0) + 1);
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

function buildFactProvenance(metric: CanonicalMetric, cand: CandidateFact, ruleKind: 'duration' | 'instant'): FactProvenance {
  const dur =
    ruleKind === 'duration' && cand.item.start && isValidIsoDate(cand.item.start)
      ? daysBetween(cand.item.start, cand.item.end)
      : null;
  return {
    metric,
    concept: cand.tag,
    unit: cand.unitDisplay,
    ...(cand.item.start ? { periodStart: cand.item.start } : {}),
    periodEnd: cand.item.end,
    durationDays: dur,
    accessionNumber: cand.item.accn ?? '',
    form: cand.item.form,
    filedDate: cand.filed,
    derivation: cand.derivation,
    ...(cand.formula ? { formula: cand.formula } : {}),
    ...(cand.operands ? { operands: cand.operands } : {}),
  };
}

interface IndexedRawFact {
  nsName: string;
  concept: string;
  item: RawSecFactItem;
}

function synthesizeLinkbaseRollupsForTag(
  parentTag: string,
  rule: ConceptRule,
  targetUnitLower: string,
  unitDisplay: string,
  basePriority: number,
  cal: CalculationLinkbase,
  allNamespaces: ReadonlyArray< readonly [string, Record<string, { units?: Record<string, RawSecFactItem[]> }>] >,
  asOf?: string,
): CandidateFact[] {
  const rootChildren = cal.childrenByParent[parentTag];
  if (!rootChildren || rootChildren.length === 0) return [];

  // Index all valid items across all namespaces (including custom filer extensions) by context signature:
  // `${accn}|${form}|${filed}|${start ?? ''}|${end}`
  const byContext = new Map<
    string,
    {
      accn: string;
      form: string;
      filed: string;
      start?: string;
      end: string;
      fp?: string;
      fy?: number;
      factsByKey: Map<string, IndexedRawFact>;
    }
  >();

  for (const [nsName, nsObj] of allNamespaces) {
    const nsLower = nsName.toLowerCase();
    for (const [conceptName, conceptObj] of Object.entries(nsObj)) {
      if (!conceptObj || typeof conceptObj !== 'object' || !conceptObj.units || typeof conceptObj.units !== 'object') {
        continue;
      }
      for (const [unitKey, items] of Object.entries(conceptObj.units)) {
        if (unitKey.toLowerCase() !== targetUnitLower || !Array.isArray(items)) continue;
        for (const item of items) {
          if (!item || typeof item !== 'object') continue;
          if (!ALLOWED_FORMS.has(item.form)) continue;
          if (typeof item.val !== 'number' || !Number.isFinite(item.val)) continue;
          if (!isValidIsoDate(item.end) || !isValidIsoDate(item.filed)) continue;
          if (asOf && item.filed > asOf) continue;
          if (rule.kind === 'duration' && !isValidIsoDate(item.start)) continue;

          const ctxKey = `${item.accn ?? ''}|${item.form}|${item.filed}|${item.start ?? ''}|${item.end}`;
          let ctx = byContext.get(ctxKey);
          if (!ctx) {
            ctx = {
              accn: item.accn ?? '',
              form: item.form,
              filed: item.filed,
              ...(item.start ? { start: item.start } : {}),
              end: item.end,
              ...(item.fp ? { fp: item.fp } : {}),
              ...(item.fy !== undefined ? { fy: item.fy } : {}),
              factsByKey: new Map(),
            };
            byContext.set(ctxKey, ctx);
          }
          const entry: IndexedRawFact = { nsName: nsLower, concept: conceptName, item };
          ctx.factsByKey.set(`${nsLower}:${conceptName}`, entry);
          if (!ctx.factsByKey.has(conceptName)) {
            ctx.factsByKey.set(conceptName, entry);
          }
        }
      }
    }
  }

  const out: CandidateFact[] = [];

  for (const ctx of byContext.values()) {
    const evalConcept = (
      conceptName: string,
      nsHint: string | null,
      visited: Set<string>,
    ): { val: number; operands: ProvenanceOperand[] } | null => {
      const visitKey = `${nsHint ?? '*'}:${conceptName}`;
      if (visited.has(visitKey)) return null;
      const nextVisited = new Set(visited);
      nextVisited.add(visitKey);

      const direct =
        (nsHint ? ctx.factsByKey.get(`${nsHint}:${conceptName}`) : undefined) ?? ctx.factsByKey.get(conceptName);
      if (direct && conceptName !== parentTag) {
        return {
          val: direct.item.val,
          operands: [
            {
              label: `${direct.nsName}:${direct.concept}`,
              concept: `${direct.nsName}:${direct.concept}`,
              value: direct.item.val,
              weight: 1,
              accessionNumber: ctx.accn,
              ...(ctx.start ? { periodStart: ctx.start } : {}),
              periodEnd: ctx.end,
              filedDate: ctx.filed,
            },
          ],
        };
      }

      const subChildren = cal.childrenByParent[conceptName];
      if (!subChildren || subChildren.length === 0) return null;

      let total = 0;
      let matchedCount = 0;
      const collectedOperands: ProvenanceOperand[] = [];

      for (const ch of subChildren) {
        const sub = evalConcept(ch.concept, ch.namespace, nextVisited);
        if (!sub) continue;
        matchedCount++;
        total += ch.weight * sub.val;
        for (const op of sub.operands) {
          collectedOperands.push({
            ...op,
            weight: round4(op.weight * ch.weight),
          });
        }
      }

      if (matchedCount === 0) return null;
      return { val: round4(total), operands: collectedOperands };
    };

    // Only synthesize when parentTag itself isn't already explicitly reported in this filing context
    const hasExplicitParent =
      ctx.factsByKey.has(`us-gaap:${parentTag}`) ||
      ctx.factsByKey.has(`ifrs-full:${parentTag}`) ||
      ctx.factsByKey.has(`ifrs:${parentTag}`);
    if (hasExplicitParent) continue;

    const evaluated = evalConcept(parentTag, null, new Set());
    if (!evaluated || evaluated.operands.length === 0) continue;

    const formulaTerms = evaluated.operands
      .map((op) => `${op.weight >= 0 ? '+' : '-'} ${Math.abs(op.weight) === 1 ? '' : `${Math.abs(op.weight)}*`}${op.concept}`)
      .join(' ')
      .replace(/^\+\s*/, '');

    const synthItem: RawSecFactItem = {
      ...(ctx.start ? { start: ctx.start } : {}),
      end: ctx.end,
      val: evaluated.val,
      accn: ctx.accn,
      ...(ctx.fy !== undefined ? { fy: ctx.fy } : {}),
      ...(ctx.fp ? { fp: ctx.fp } : {}),
      form: ctx.form,
      filed: ctx.filed,
    };

    out.push({
      priority: basePriority + 100, // Yield to direct standard waterfall tags in the same filing, beat older filings
      tag: parentTag,
      unitDisplay,
      filed: ctx.filed,
      isAmendment: ctx.form.endsWith('/A'),
      item: synthItem,
      derivation: 'cal_linkbase_rollup',
      formula: formulaTerms,
      operands: evaluated.operands,
    });
  }

  return out;
}

export function normalizeCompanyFacts(
  companyFacts: RawSecCompanyFacts,
  options: NormalizeFactsOptions = {},
): NormalizedCompanyFactsResult {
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
  const standardNamespaces = [
    rawFactsObj['us-gaap'],
    rawFactsObj['ifrs-full'],
    rawFactsObj['ifrs'],
    rawFactsObj['dei'],
  ].filter(
    (ns): ns is Record<string, { units?: Record<string, RawSecFactItem[]> }> =>
      Boolean(ns && typeof ns === 'object' && !Array.isArray(ns)),
  );

  const allNamespaceEntries = Object.entries(rawFactsObj).filter(
    (entry): entry is [string, Record<string, { units?: Record<string, RawSecFactItem[]> }>] =>
      Boolean(entry[1] && typeof entry[1] === 'object' && !Array.isArray(entry[1])),
  );

  const mergedCal =
    options.calculationLinkbases && options.calculationLinkbases.length > 0
      ? mergeCalculationLinkbases(options.calculationLinkbases)
      : null;

  const pinnedCurrency = options.currency
    ? options.currency.trim().toUpperCase()
    : detectDominantCurrency(
        mergedCal ? allNamespaceEntries.map(([, ns]) => ns) : standardNamespaces,
        asOf,
      );
  if (!/^[A-Z]{3}$/.test(pinnedCurrency)) {
    throw new Error(`Invalid currency code '${options.currency}' (expected 3-letter ISO 4217 currency).`);
  }

  const annualByEnd = new Map<string, NormalizedFinancialPeriod>();
  const quarterlyByEnd = new Map<string, NormalizedFinancialPeriod>();

  const collectedByMetric = new Map<
    Exclude<CanonicalMetric, 'freeCashFlow'>,
    {
      rule: ConceptRule;
      unitDisplay: string;
      bestAnnual: Map<string, CandidateFact>;
      bestQuarterly: Map<string, QuarterlyCandidateFact>;
      bestYtdQ2: Map<string, CandidateFact>;
      bestYtdQ3: Map<string, CandidateFact>;
    }
  >();

  const allAnnualEndDates = new Set<string>();

  const ingestCandidate = (
    metricName: Exclude<CanonicalMetric, 'freeCashFlow'>,
    rule: ConceptRule,
    baseCand: CandidateFact,
    bestAnnual: Map<string, CandidateFact>,
    bestQuarterly: Map<string, QuarterlyCandidateFact>,
    bestYtdQ2: Map<string, CandidateFact>,
    bestYtdQ3: Map<string, CandidateFact>,
  ): void => {
    const item = baseCand.item;
    if (rule.kind === 'duration') {
      if (!isValidIsoDate(item.start)) return;
      const days = daysBetween(item.start, item.end);
      if (!Number.isFinite(days) || days < 0) return;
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
  };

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
    const unitDisplay =
      rule.unitKind === 'currency'
        ? pinnedCurrency
        : rule.unitKind === 'perShare'
          ? `${pinnedCurrency}/shares`
          : 'shares';

    for (let tagIdx = 0; tagIdx < rule.tags.length; tagIdx++) {
      const tag = rule.tags[tagIdx]!;
      for (const ns of standardNamespaces) {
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

            const baseCand: CandidateFact = {
              priority: tagIdx,
              tag,
              unitDisplay,
              filed: item.filed,
              isAmendment: item.form.endsWith('/A'),
              item,
              derivation: 'reported',
            };
            ingestCandidate(metricName, rule, baseCand, bestAnnual, bestQuarterly, bestYtdQ2, bestYtdQ3);
          }
        }
      }

      if (mergedCal) {
        const rolled = synthesizeLinkbaseRollupsForTag(
          tag,
          rule,
          targetUnitLower,
          unitDisplay,
          tagIdx,
          mergedCal,
          allNamespaceEntries,
          asOf,
        );
        for (const cand of rolled) {
          ingestCandidate(metricName, rule, cand, bestAnnual, bestQuarterly, bestYtdQ2, bestYtdQ3);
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
            const q2Start = addOneDayIso(q1End);
            bestQuarterly.set(q2End, {
              ...ytd2,
              filed: effectiveFiled,
              fp: 'Q2',
              derivation: 'ytd_q2_subtraction',
              formula: 'YTD_6M - Q1',
              operands: [
                makeOperand('YTD_6M', ytd2, 1),
                makeOperand('Q1', q1, -1),
              ],
              item: { ...ytd2.item, start: q2Start, val: derivedVal, filed: effectiveFiled },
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
            const q3Start = addOneDayIso(q2End);
            bestQuarterly.set(q3End, {
              ...ytd3,
              filed: effectiveFiled,
              fp: 'Q3',
              derivation: 'ytd_q3_subtraction',
              formula: 'YTD_9M - YTD_6M',
              operands: [
                makeOperand('YTD_9M', ytd3, 1),
                makeOperand('YTD_6M', ytd2, -1),
              ],
              item: { ...ytd3.item, start: q3Start, val: derivedVal, filed: effectiveFiled },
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
            const q3Start = addOneDayIso(q2Candidate.item.end);
            bestQuarterly.set(q3End, {
              ...ytd3,
              filed: effectiveFiled,
              fp: 'Q3',
              derivation: 'ytd_q3_subtraction',
              formula: 'YTD_9M - (Q1 + Q2)',
              operands: [
                makeOperand('YTD_9M', ytd3, 1),
                makeOperand('Q1', q1Candidate, -1),
                makeOperand('Q2', q2Candidate, -1),
              ],
              item: { ...ytd3.item, start: q3Start, val: derivedVal, filed: effectiveFiled },
            });
          }
        }
      }
    }

    collectedByMetric.set(metricName, { rule, unitDisplay, bestAnnual, bestQuarterly, bestYtdQ2, bestYtdQ3 });
  }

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
    accn: string;
    form: string;
    end: string;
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
      p = {
        periodEnd: end,
        fiscalYear: fy,
        fiscalPeriod: fp,
        filedDate: filed,
        isDerivedQ4: false,
        metrics: {},
        provenance: {},
      };
      map.set(end, p);
    } else {
      if (filed > p.filedDate) p.filedDate = filed;
      if (fp === 'Q4' && p.fiscalPeriod !== 'Q4') p.fiscalPeriod = 'Q4';
      if (fy !== null && (p.fiscalYear === null || fp === 'Q4')) p.fiscalYear = fy;
      if (!p.provenance) p.provenance = {};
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
      p.provenance![metricName] = buildFactProvenance(metricName, entry, rule.kind);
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
          accn: entry.item.accn ?? '',
          form: entry.item.form,
          end: entry.item.end,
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
              accn: ytd3.item.accn ?? '',
              form: ytd3.item.form,
              end: ytd3.item.end,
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
      p.provenance![metricName] = buildFactProvenance(metricName, entry, rule.kind);
      if (rule.kind === 'duration' && ctx.matchedFyEnd && effectiveFp !== 'Q4') {
        const tr = fyFlowTracker.get(ctx.matchedFyEnd);
        const fySlot = tr?.FY[metricName];
        if (tr && fySlot && fySlot.tag === entry.tag) {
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
            accn: entry.item.accn ?? '',
            form: entry.item.form,
            end: entry.item.end,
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
    for (const m of flowMetrics) {
      const existingQ4 = quarterlyByEnd.get(tr.fyEnd);
      if (!existingQ4 || existingQ4.metrics[m] === undefined) {
        const fySlot = tr.FY[m];
        const q1Slot = tr.Q1[m];
        const q2Slot = tr.Q2[m];
        const q3Slot = tr.Q3[m];
        const ytd3Slot = tr.YTD_Q3[m];
        if ((fySlot && q1Slot && q2Slot && q3Slot) || (fySlot && ytd3Slot)) {
          const q4Period = getOrCreatePeriod(quarterlyByEnd, tr.fyEnd, 'Q4', tr.fy, tr.fyFiled);
          if (fySlot && q1Slot && q2Slot && q3Slot) {
          q4Period.metrics[m] = round4(fySlot.val - (q1Slot.val + q2Slot.val + q3Slot.val));
          q4Period.isDerivedQ4 = true;
          const maxFiled = maxDate(q4Period.filedDate, fySlot.filed, q1Slot.filed, q2Slot.filed, q3Slot.filed);
          q4Period.filedDate = maxFiled;
          const q4Start = addOneDayIso(q3Slot.end);
          q4Period.provenance![m] = {
            metric: m,
            concept: fySlot.tag,
            unit: pinnedCurrency,
            periodStart: q4Start,
            periodEnd: tr.fyEnd,
            durationDays: daysBetween(q4Start, tr.fyEnd),
            accessionNumber: fySlot.accn,
            form: fySlot.form,
            filedDate: maxFiled,
            derivation: 'fy_q4_subtraction',
            formula: 'FY - (Q1 + Q2 + Q3)',
            operands: [
              slotToOperand('FY', fySlot, 1),
              slotToOperand('Q1', q1Slot, -1),
              slotToOperand('Q2', q2Slot, -1),
              slotToOperand('Q3', q3Slot, -1),
            ],
          };
        } else if (fySlot && ytd3Slot) {
          q4Period.metrics[m] = round4(fySlot.val - ytd3Slot.val);
          q4Period.isDerivedQ4 = true;
          const maxFiled = maxDate(q4Period.filedDate, fySlot.filed, ytd3Slot.filed);
          q4Period.filedDate = maxFiled;
          const q4Start = addOneDayIso(ytd3Slot.end);
          q4Period.provenance![m] = {
            metric: m,
            concept: fySlot.tag,
            unit: pinnedCurrency,
            periodStart: q4Start,
            periodEnd: tr.fyEnd,
            durationDays: daysBetween(q4Start, tr.fyEnd),
            accessionNumber: fySlot.accn,
            form: fySlot.form,
            filedDate: maxFiled,
            derivation: 'fy_q4_subtraction',
            formula: 'FY - YTD_9M',
            operands: [
              slotToOperand('FY', fySlot, 1),
              slotToOperand('YTD_9M', ytd3Slot, -1),
            ],
          };
          }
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
        p.provenance!.sharesOutstanding = buildFactProvenance('sharesOutstanding', entry, 'instant');
      }
      for (const [end, entry] of sharesBundle.bestQuarterly) {
        const ctx = resolveQuarterContext(end, entry.item);
        const p = getOrCreatePeriod(quarterlyByEnd, end, entry.fp, ctx.fy, entry.filed);
        p.metrics.sharesOutstanding = entry.item.val;
        p.provenance!.sharesOutstanding = buildFactProvenance('sharesOutstanding', entry, 'instant');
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
            exact.provenance!.sharesOutstanding = buildFactProvenance('sharesOutstanding', entry, 'instant');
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
            bestTarget.provenance!.sharesOutstanding = buildFactProvenance('sharesOutstanding', entry, 'instant');
            if (entry.filed > bestTarget.filedDate) bestTarget.filedDate = entry.filed;
          }
        }
      };
      attachClosest(annualByEnd, sharesBundle.bestAnnual);
      attachClosest(quarterlyByEnd, sharesBundle.bestQuarterly);
    }
  }

  const finalizeDerivedMetrics = (p: NormalizedFinancialPeriod): void => {
    if (!p.provenance) p.provenance = {};
    if (p.metrics.grossProfit === undefined && p.metrics.revenue !== undefined && p.metrics.costOfRevenue !== undefined) {
      p.metrics.grossProfit = round4(p.metrics.revenue - p.metrics.costOfRevenue);
      const revProv = p.provenance.revenue;
      const corProv = p.provenance.costOfRevenue;
      p.provenance.grossProfit = {
        metric: 'grossProfit',
        concept: 'Derived:Revenue-CostOfRevenue',
        unit: pinnedCurrency,
        ...(revProv?.periodStart ? { periodStart: revProv.periodStart } : {}),
        periodEnd: p.periodEnd,
        durationDays: revProv?.durationDays ?? corProv?.durationDays ?? null,
        accessionNumber: revProv?.accessionNumber ?? corProv?.accessionNumber ?? '',
        form: revProv?.form ?? corProv?.form ?? '',
        filedDate: maxDate(revProv?.filedDate ?? p.filedDate, corProv?.filedDate ?? p.filedDate),
        derivation: 'formula_gross_profit',
        formula: 'revenue - costOfRevenue',
      };
    }
    if (p.metrics.operatingCashFlow !== undefined && p.metrics.capex !== undefined) {
      p.metrics.freeCashFlow = round4(p.metrics.operatingCashFlow - Math.abs(p.metrics.capex));
      const ocfProv = p.provenance.operatingCashFlow;
      const capProv = p.provenance.capex;
      p.provenance.freeCashFlow = {
        metric: 'freeCashFlow',
        concept: 'Derived:OperatingCashFlow-CapEx',
        unit: pinnedCurrency,
        ...(ocfProv?.periodStart ? { periodStart: ocfProv.periodStart } : {}),
        periodEnd: p.periodEnd,
        durationDays: ocfProv?.durationDays ?? capProv?.durationDays ?? null,
        accessionNumber: ocfProv?.accessionNumber ?? capProv?.accessionNumber ?? '',
        form: ocfProv?.form ?? capProv?.form ?? '',
        filedDate: maxDate(ocfProv?.filedDate ?? p.filedDate, capProv?.filedDate ?? p.filedDate),
        derivation: 'formula_free_cash_flow',
        formula: 'operatingCashFlow - abs(capex)',
      };
    }
  };

  const annual = Array.from(annualByEnd.values()).sort((a, b) => a.periodEnd.localeCompare(b.periodEnd));
  const quarterly = Array.from(quarterlyByEnd.values()).sort((a, b) => a.periodEnd.localeCompare(b.periodEnd));
  annual.forEach(finalizeDerivedMetrics);
  quarterly.forEach(finalizeDerivedMetrics);

  const ttm: Partial<Record<CanonicalMetric, number>> = {};
  const ttmProvenance: Partial<Record<CanonicalMetric, FactProvenance>> = {};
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
        if (latestQ.metrics[m] !== undefined) {
          ttm[m] = latestQ.metrics[m];
          if (latestQ.provenance?.[m]) ttmProvenance[m] = latestQ.provenance[m];
        }
      } else {
        const vals = last4.map((q) => q.metrics[m]);
        if (vals.every((v): v is number => v !== undefined)) {
          ttm[m] = round4(vals.reduce((a, b) => a + b, 0));
          const latestFiled = maxDate(...last4.map((q) => q.filedDate));
          const unitDisp =
            rule.unitKind === 'currency'
              ? pinnedCurrency
              : rule.unitKind === 'perShare'
                ? `${pinnedCurrency}/shares`
                : 'shares';
          ttmProvenance[m] = {
            metric: m,
            concept: `TTM:${m}`,
            unit: unitDisp,
            ...(last4[0]?.provenance?.[m]?.periodStart ? { periodStart: last4[0].provenance[m].periodStart } : {}),
            periodEnd: latestQ.periodEnd,
            durationDays: 365,
            accessionNumber: latestQ.provenance?.[m]?.accessionNumber ?? '',
            form: 'TTM',
            filedDate: latestFiled,
            derivation: 'ttm_sum4',
            formula: 'Q_t-3 + Q_t-2 + Q_t-1 + Q_t',
          };
        }
      }
    }
    if (ttm.operatingCashFlow !== undefined && ttm.capex !== undefined) {
      ttm.freeCashFlow = round4(ttm.operatingCashFlow - Math.abs(ttm.capex));
      ttmProvenance.freeCashFlow = {
        metric: 'freeCashFlow',
        concept: 'TTM:freeCashFlow',
        unit: pinnedCurrency,
        periodEnd: latestQ.periodEnd,
        durationDays: 365,
        accessionNumber: ttmProvenance.operatingCashFlow?.accessionNumber ?? '',
        form: 'TTM',
        filedDate: maxDate(
          ttmProvenance.operatingCashFlow?.filedDate ?? latestQ.filedDate,
          ttmProvenance.capex?.filedDate ?? latestQ.filedDate,
        ),
        derivation: 'formula_free_cash_flow',
        formula: 'ttm.operatingCashFlow - abs(ttm.capex)',
      };
    }
    if (ttm.grossProfit === undefined && ttm.revenue !== undefined && ttm.costOfRevenue !== undefined) {
      ttm.grossProfit = round4(ttm.revenue - ttm.costOfRevenue);
      ttmProvenance.grossProfit = {
        metric: 'grossProfit',
        concept: 'TTM:grossProfit',
        unit: pinnedCurrency,
        periodEnd: latestQ.periodEnd,
        durationDays: 365,
        accessionNumber: ttmProvenance.revenue?.accessionNumber ?? '',
        form: 'TTM',
        filedDate: maxDate(
          ttmProvenance.revenue?.filedDate ?? latestQ.filedDate,
          ttmProvenance.costOfRevenue?.filedDate ?? latestQ.filedDate,
        ),
        derivation: 'formula_gross_profit',
        formula: 'ttm.revenue - ttm.costOfRevenue',
      };
    }
  }

  const baseResult: NormalizedCompanyFactsResult = {
    currency: pinnedCurrency,
    annual,
    quarterly,
    ttm,
    ttmProvenance,
  };

  if (options.splits !== undefined) {
    const splitEvents =
      options.splits === 'auto'
        ? extractStockSplitsFromFacts(companyFacts, ...(asOf ? [{ asOfDate: asOf }] : []))
        : options.splits;
    return adjustNormalizedFactsForSplits(baseResult, splitEvents, ...(asOf ? [{ asOfDate: asOf }] : []));
  }

  return baseResult;
}

function addOneDayIso(isoDate: string): string {
  const ms = Date.parse(`${isoDate}T00:00:00Z`) + 86_400_000;
  return new Date(ms).toISOString().slice(0, 10);
}

function makeOperand(label: string, cand: CandidateFact, weight: number): ProvenanceOperand {
  return {
    label,
    concept: cand.tag,
    value: cand.item.val,
    weight,
    accessionNumber: cand.item.accn ?? '',
    ...(cand.item.start ? { periodStart: cand.item.start } : {}),
    periodEnd: cand.item.end,
    filedDate: cand.filed,
  };
}

function slotToOperand(
  label: string,
  slot: { val: number; filed: string; tag: string; accn: string; end: string; start?: string },
  weight: number,
): ProvenanceOperand {
  return {
    label,
    concept: slot.tag,
    value: slot.val,
    weight,
    accessionNumber: slot.accn,
    ...(slot.start ? { periodStart: slot.start } : {}),
    periodEnd: slot.end,
    filedDate: slot.filed,
  };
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
