import { decodeEntities } from './xml-filings.js';
import {
  isValidIsoDate,
  type CanonicalMetric,
  type NormalizedCompanyFactsResult,
  type NormalizedFinancialPeriod,
  type RawSecCompanyFacts,
  type RawSecFactItem,
} from './xbrl-facts.js';

export interface CalculationChild {
  namespace: string | null;
  concept: string;
  qualifiedName: string;
  weight: number;
  order: number;
  role: string;
}

export interface CalculationArc {
  role: string;
  parentNamespace: string | null;
  parentConcept: string;
  parentQualifiedName: string;
  childNamespace: string | null;
  childConcept: string;
  childQualifiedName: string;
  weight: number;
  order: number;
}

export interface CalculationLinkbase {
  roles: string[];
  arcs: CalculationArc[];
  childrenByParent: Record<string, CalculationChild[]>;
}

export type FactDerivationKind =
  | 'reported'
  | 'ytd_q2_subtraction'
  | 'ytd_q3_subtraction'
  | 'fy_q4_subtraction'
  | 'cal_linkbase_rollup'
  | 'formula_gross_profit'
  | 'formula_free_cash_flow'
  | 'ttm_sum4'
  | 'split_adjusted';

export interface ProvenanceOperand {
  label: string;
  concept: string;
  value: number;
  weight: number;
  accessionNumber: string;
  periodStart?: string;
  periodEnd: string;
  filedDate: string;
}

export interface FactProvenance {
  metric: CanonicalMetric;
  concept: string;
  unit: string;
  periodStart?: string;
  periodEnd: string;
  durationDays: number | null;
  accessionNumber: string;
  form: string;
  filedDate: string;
  derivation: FactDerivationKind;
  formula?: string;
  operands?: readonly ProvenanceOperand[];
  rawUnadjustedValue?: number;
  cumulativeSplitFactor?: number;
}

export interface StockSplitEvent {
  /** Ex-date / effective date ("YYYY-MM-DD") when shares begin trading on split-adjusted basis. */
  effectiveDate: string;
  /** Forward split multiplier > 0 (e.g. `10` for 10-for-1 split; `0.1` for 1-for-10 reverse split). */
  ratio: number;
}

export type IncompatiblePeriodCode =
  | 'CURRENCY_MISMATCH'
  | 'DURATION_MISMATCH'
  | 'SPLIT_BASIS_MISMATCH'
  | 'MISSING_METRIC';

export class IncompatiblePeriodError extends Error {
  readonly code: IncompatiblePeriodCode;

  constructor(code: IncompatiblePeriodCode, message: string) {
    super(message);
    this.name = 'IncompatiblePeriodError';
    this.code = code;
  }
}

export interface PeriodDeltaResult {
  metric: CanonicalMetric;
  unit: string;
  priorPeriodEnd: string;
  currentPeriodEnd: string;
  priorValue: number;
  currentValue: number;
  absoluteChange: number;
  /** Percentage growth `((current - prior) / prior) * 100`, or `null` when `prior <= 0` to prevent sign-flip hallucinations. */
  percentChange: number | null;
  turnaround: 'loss_to_profit' | 'profit_to_loss' | 'loss_widened' | 'loss_narrowed' | 'flat_zero' | null;
  priorProvenance?: FactProvenance;
  currentProvenance?: FactProvenance;
}

const ATTR_RE = /([A-Za-z_][A-Za-z0-9_.:-]*)\s*=\s*(?:"([^"]*)"|'([^']*)')/g;
const UNSAFE_KEYS = new Set(['__proto__', 'constructor', 'prototype']);

const FLOW_METRICS = new Set<CanonicalMetric>([
  'revenue',
  'costOfRevenue',
  'grossProfit',
  'researchAndDevelopment',
  'operatingIncome',
  'netIncome',
  'epsDiluted',
  'operatingCashFlow',
  'capex',
  'freeCashFlow',
]);

function round4(n: number): number {
  const r = Number(n.toFixed(4));
  return Object.is(r, -0) ? 0 : r;
}

function round6(n: number): number {
  const r = Number(n.toFixed(6));
  return Object.is(r, -0) ? 0 : r;
}

function parseXmlAttrs(attrText: string): Record<string, string> {
  const out = Object.create(null) as Record<string, string>;
  ATTR_RE.lastIndex = 0;
  let m: RegExpExecArray | null;
  while ((m = ATTR_RE.exec(attrText)) !== null) {
    const k = m[1]!;
    if (UNSAFE_KEYS.has(k)) continue;
    out[k] = decodeEntities(m[2] ?? m[3] ?? '');
  }
  return out;
}

function getAttrLocal(attrs: Record<string, string>, localName: string): string | undefined {
  if (attrs[localName] !== undefined) return attrs[localName];
  const suffix = `:${localName}`;
  for (const [k, v] of Object.entries(attrs)) {
    if (k.endsWith(suffix)) return v;
  }
  return undefined;
}

function findCloseBracket(xml: string, fromIdx: number): number {
  let quote = 0;
  for (let i = fromIdx; i < xml.length; i++) {
    const ch = xml.charCodeAt(i);
    if (quote !== 0) {
      if (ch === quote) quote = 0;
    } else if (ch === 34 || ch === 39) {
      quote = ch;
    } else if (ch === 62) {
      return i;
    }
  }
  return -1;
}

function scanElements(
  xml: string,
  localTag: string,
): Array<{ attrs: Record<string, string>; inner: string }> {
  const openRe = new RegExp(`<(?:[A-Za-z0-9_.-]+:)?${localTag}(?=[\\s/>])`, 'gi');
  const closeRe = new RegExp(`<\\/(?:[A-Za-z0-9_.-]+:)?${localTag}\\s*>`, 'gi');
  const out: Array<{ attrs: Record<string, string>; inner: string }> = [];

  let cursor = 0;
  while (cursor < xml.length) {
    openRe.lastIndex = cursor;
    const om = openRe.exec(xml);
    if (!om) break;
    const attrStart = om.index + om[0].length;
    const tagEnd = findCloseBracket(xml, attrStart);
    if (tagEnd === -1) break;
    const rawAttr = xml.slice(attrStart, tagEnd);
    const trimmed = rawAttr.trimEnd();
    if (trimmed.endsWith('/')) {
      out.push({ attrs: parseXmlAttrs(trimmed.slice(0, -1)), inner: '' });
      cursor = tagEnd + 1;
      continue;
    }
    closeRe.lastIndex = tagEnd + 1;
    const cm = closeRe.exec(xml);
    if (!cm) {
      out.push({ attrs: parseXmlAttrs(rawAttr), inner: '' });
      cursor = tagEnd + 1;
      continue;
    }
    out.push({ attrs: parseXmlAttrs(rawAttr), inner: xml.slice(tagEnd + 1, cm.index) });
    cursor = cm.index + cm[0].length;
  }
  return out;
}

function parseHrefConcept(href: string): { namespace: string | null; concept: string; qualifiedName: string } | null {
  const hashIdx = href.indexOf('#');
  const rawFrag = (hashIdx >= 0 ? href.slice(hashIdx + 1) : href).trim();
  if (!rawFrag) return null;

  let ns: string | null = null;
  let concept = rawFrag;
  const colonIdx = rawFrag.indexOf(':');
  const underIdx = rawFrag.indexOf('_');
  if (colonIdx > 0) {
    ns = rawFrag.slice(0, colonIdx);
    concept = rawFrag.slice(colonIdx + 1);
  } else if (underIdx > 0) {
    ns = rawFrag.slice(0, underIdx);
    concept = rawFrag.slice(underIdx + 1);
  }
  if (!concept || UNSAFE_KEYS.has(concept)) return null;
  const normNs = ns ? ns.toLowerCase() : null;
  return {
    namespace: normNs,
    concept,
    qualifiedName: normNs ? `${normNs}:${concept}` : concept,
  };
}

/**
 * Parses an SEC XBRL Calculation Linkbase (`*_cal.xml`, XBRL 2.1 §5.2.5) into directed
 * summation-item trees with `+1` / `-1` weights while suppressing `use="prohibited"` arcs.
 */
export function parseCalculationLinkbase(xml: string): CalculationLinkbase {
  if (typeof xml !== 'string') {
    throw new TypeError('Calculation linkbase XML must be a string.');
  }
  if (/<!ENTITY\b/i.test(xml)) {
    throw new Error('XML custom/external ENTITY declarations are rejected for XXE/billion-laughs safety.');
  }

  const linkBlocks = scanElements(xml, 'calculationLink');
  const blocks = linkBlocks.length > 0 ? linkBlocks : [{ attrs: { role: 'default' }, inner: xml }];

  const roles: string[] = [];
  const arcs: CalculationArc[] = [];
  const childrenByParent: Record<string, CalculationChild[]> = Object.create(null) as Record<
    string,
    CalculationChild[]
  >;

  for (const blk of blocks) {
    const role = getAttrLocal(blk.attrs, 'role') ?? 'default';
    if (!roles.includes(role)) roles.push(role);

    const locByLabel = new Map<string, { namespace: string | null; concept: string; qualifiedName: string }>();
    for (const loc of scanElements(blk.inner, 'loc')) {
      const label = getAttrLocal(loc.attrs, 'label');
      const href = getAttrLocal(loc.attrs, 'href');
      if (!label || !href) continue;
      const parsed = parseHrefConcept(href);
      if (parsed) locByLabel.set(label, parsed);
    }

    const prohibitedPairs = new Set<string>();
    const pendingRoleArcs: CalculationArc[] = [];

    for (const arcEl of scanElements(blk.inner, 'calculationArc')) {
      const arcrole = getAttrLocal(arcEl.attrs, 'arcrole');
      if (arcrole && !arcrole.endsWith('summation-item')) continue;

      const fromLabel = getAttrLocal(arcEl.attrs, 'from');
      const toLabel = getAttrLocal(arcEl.attrs, 'to');
      if (!fromLabel || !toLabel) continue;

      const parentRef = locByLabel.get(fromLabel) ?? parseHrefConcept(fromLabel);
      const childRef = locByLabel.get(toLabel) ?? parseHrefConcept(toLabel);
      if (!parentRef || !childRef) continue;
      if (parentRef.concept === childRef.concept && parentRef.namespace === childRef.namespace) continue;

      const pairKey = `${parentRef.qualifiedName}->${childRef.qualifiedName}`;
      const useAttr = (getAttrLocal(arcEl.attrs, 'use') ?? 'optional').trim().toLowerCase();
      if (useAttr === 'prohibited') {
        prohibitedPairs.add(pairKey);
        continue;
      }

      const weightRaw = Number(getAttrLocal(arcEl.attrs, 'weight') ?? '1');
      if (!Number.isFinite(weightRaw) || weightRaw === 0) continue;
      const orderRaw = Number(getAttrLocal(arcEl.attrs, 'order') ?? '0');
      const order = Number.isFinite(orderRaw) ? orderRaw : 0;

      pendingRoleArcs.push({
        role,
        parentNamespace: parentRef.namespace,
        parentConcept: parentRef.concept,
        parentQualifiedName: parentRef.qualifiedName,
        childNamespace: childRef.namespace,
        childConcept: childRef.concept,
        childQualifiedName: childRef.qualifiedName,
        weight: weightRaw,
        order,
      });
    }

    for (const arc of pendingRoleArcs) {
      const pairKey = `${arc.parentQualifiedName}->${arc.childQualifiedName}`;
      if (prohibitedPairs.has(pairKey)) continue;
      arcs.push(arc);

      let list = childrenByParent[arc.parentConcept];
      if (!list) {
        list = [];
        childrenByParent[arc.parentConcept] = list;
      }
      const existing = list.find(
        (c) => c.concept === arc.childConcept && c.namespace === arc.childNamespace,
      );
      if (!existing) {
        list.push({
          namespace: arc.childNamespace,
          concept: arc.childConcept,
          qualifiedName: arc.childQualifiedName,
          weight: arc.weight,
          order: arc.order,
          role: arc.role,
        });
      }
    }
  }

  for (const list of Object.values(childrenByParent)) {
    list.sort((a, b) => a.order - b.order || a.qualifiedName.localeCompare(b.qualifiedName));
  }

  return { roles, arcs, childrenByParent };
}

export function mergeCalculationLinkbases(
  inputs: readonly (string | CalculationLinkbase)[],
): CalculationLinkbase {
  const roles: string[] = [];
  const arcs: CalculationArc[] = [];
  const childrenByParent: Record<string, CalculationChild[]> = Object.create(null) as Record<
    string,
    CalculationChild[]
  >;

  for (const inp of inputs) {
    const parsed = typeof inp === 'string' ? parseCalculationLinkbase(inp) : inp;
    for (const r of parsed.roles) {
      if (!roles.includes(r)) roles.push(r);
    }
    for (const a of parsed.arcs) {
      arcs.push(a);
      let list = childrenByParent[a.parentConcept];
      if (!list) {
        list = [];
        childrenByParent[a.parentConcept] = list;
      }
      if (!list.some((c) => c.concept === a.childConcept && c.namespace === a.childNamespace)) {
        list.push({
          namespace: a.childNamespace,
          concept: a.childConcept,
          qualifiedName: a.childQualifiedName,
          weight: a.weight,
          order: a.order,
          role: a.role,
        });
      }
    }
  }

  for (const list of Object.values(childrenByParent)) {
    list.sort((a, b) => a.order - b.order || a.qualifiedName.localeCompare(b.qualifiedName));
  }
  return { roles, arcs, childrenByParent };
}

/**
 * Validates currency, duration, and split-basis compatibility across two normalized periods
 * before computing absolute and percentage deltas, preventing YTD-vs-quarter and cross-currency hallucinations.
 */
export function computePeriodDelta(
  priorPeriod: NormalizedFinancialPeriod,
  currentPeriod: NormalizedFinancialPeriod,
  metric: CanonicalMetric,
  options: {
    priorCurrency?: string;
    currentCurrency?: string;
    allowCrossFiscalPeriod?: boolean;
  } = {},
): PeriodDeltaResult {
  const priorProv = priorPeriod.provenance?.[metric];
  const currProv = currentPeriod.provenance?.[metric];

  const priorUnit = (options.priorCurrency ?? priorProv?.unit ?? 'USD').trim().toUpperCase();
  const currUnit = (options.currentCurrency ?? currProv?.unit ?? priorUnit).trim().toUpperCase();
  if (priorUnit !== currUnit) {
    throw new IncompatiblePeriodError(
      'CURRENCY_MISMATCH',
      `Cannot compare ${metric} across mismatched units '${priorUnit}' (${priorPeriod.periodEnd}) and '${currUnit}' (${currentPeriod.periodEnd}).`,
    );
  }

  const priorBasis = priorPeriod.splitBasisId ?? 'raw';
  const currBasis = currentPeriod.splitBasisId ?? 'raw';
  if ((metric === 'epsDiluted' || metric === 'sharesOutstanding') && priorBasis !== currBasis) {
    throw new IncompatiblePeriodError(
      'SPLIT_BASIS_MISMATCH',
      `Cannot compare ${metric} across mismatched stock-split bases '${priorBasis}' and '${currBasis}'.`,
    );
  }

  if (!options.allowCrossFiscalPeriod && FLOW_METRICS.has(metric)) {
    const priorIsAnnual = priorPeriod.fiscalPeriod === 'FY';
    const currIsAnnual = currentPeriod.fiscalPeriod === 'FY';
    if (priorIsAnnual !== currIsAnnual) {
      throw new IncompatiblePeriodError(
        'DURATION_MISMATCH',
        `Cannot compare flow metric '${metric}' between ${priorPeriod.fiscalPeriod} (${priorPeriod.periodEnd}) and ${currentPeriod.fiscalPeriod} (${currentPeriod.periodEnd}).`,
      );
    }
    const d1 = priorProv?.durationDays ?? null;
    const d2 = currProv?.durationDays ?? null;
    if (d1 !== null && d2 !== null && Math.abs(d1 - d2) > 25) {
      throw new IncompatiblePeriodError(
        'DURATION_MISMATCH',
        `Cannot compare flow metric '${metric}' across incompatible durations (${d1} days vs ${d2} days).`,
      );
    }
  }

  const priorVal = priorPeriod.metrics[metric];
  const currVal = currentPeriod.metrics[metric];
  if (priorVal === undefined || currVal === undefined || !Number.isFinite(priorVal) || !Number.isFinite(currVal)) {
    throw new IncompatiblePeriodError(
      'MISSING_METRIC',
      `Metric '${metric}' is missing on ${priorVal === undefined ? priorPeriod.periodEnd : currentPeriod.periodEnd}.`,
    );
  }

  const absoluteChange = round4(currVal - priorVal);
  let percentChange: number | null = null;
  let turnaround: PeriodDeltaResult['turnaround'] = null;

  if (priorVal > 0) {
    percentChange = round4(((currVal - priorVal) / priorVal) * 100);
    if (currVal < 0) turnaround = 'profit_to_loss';
  } else if (priorVal === 0) {
    turnaround = currVal === 0 ? 'flat_zero' : 'loss_to_profit';
  } else {
    if (currVal >= 0) {
      turnaround = 'loss_to_profit';
    } else if (currVal > priorVal) {
      turnaround = 'loss_narrowed';
    } else if (currVal < priorVal) {
      turnaround = 'loss_widened';
    }
  }

  return {
    metric,
    unit: currUnit,
    priorPeriodEnd: priorPeriod.periodEnd,
    currentPeriodEnd: currentPeriod.periodEnd,
    priorValue: priorVal,
    currentValue: currVal,
    absoluteChange,
    percentChange,
    turnaround,
    ...(priorProv ? { priorProvenance: priorProv } : {}),
    ...(currProv ? { currentProvenance: currProv } : {}),
  };
}

const ALLOWED_SPLIT_FORMS = new Set(['10-K', '10-K/A', '10-Q', '10-Q/A', '20-F', '20-F/A', '40-F', '40-F/A', '8-K']);

/**
 * Extracts disclosed stock-split conversion ratios (`StockholdersEquityNoteStockSplitConversionRatio1`)
 * from raw SEC `companyfacts.json`, strictly filtering out filings after `asOfDate`.
 */
export function extractStockSplitsFromFacts(
  companyFacts: RawSecCompanyFacts,
  options: { asOfDate?: string } = {},
): StockSplitEvent[] {
  const asOf = options.asOfDate;
  if (asOf !== undefined && !isValidIsoDate(asOf)) {
    throw new Error(`Invalid asOfDate '${asOf}' (expected valid YYYY-MM-DD calendar date).`);
  }
  const rawFacts = (companyFacts?.facts ?? {}) as Record<
    string,
    Record<string, { units?: Record<string, RawSecFactItem[]> }> | undefined
  >;

  const byEnd = new Map<string, { ratio: number; filed: string }>();
  for (const ns of Object.values(rawFacts)) {
    if (!ns || typeof ns !== 'object') continue;
    const concept = ns['StockholdersEquityNoteStockSplitConversionRatio1'];
    if (!concept || !concept.units || typeof concept.units !== 'object') continue;
    for (const items of Object.values(concept.units)) {
      if (!Array.isArray(items)) continue;
      for (const item of items) {
        if (!item || typeof item !== 'object') continue;
        if (!ALLOWED_SPLIT_FORMS.has(item.form)) continue;
        if (!isValidIsoDate(item.end) || !isValidIsoDate(item.filed)) continue;
        if (asOf && item.filed > asOf) continue;
        if (typeof item.val !== 'number' || !Number.isFinite(item.val) || item.val <= 0 || item.val === 1) continue;
        const prev = byEnd.get(item.end);
        if (!prev || item.filed >= prev.filed) {
          byEnd.set(item.end, { ratio: item.val, filed: item.filed });
        }
      }
    }
  }

  return Array.from(byEnd.entries())
    .sort((a, b) => a[0].localeCompare(b[0]))
    .map(([effectiveDate, info]) => ({ effectiveDate, ratio: info.ratio }));
}

/**
 * Retro-adjusts historical `sharesOutstanding` (`* factor`) and `epsDiluted` (`/ factor`)
 * strictly for stock splits effective on or before `asOfDate` (preventing look-ahead bias).
 */
export function adjustNormalizedFactsForSplits(
  normalized: NormalizedCompanyFactsResult,
  splits: readonly StockSplitEvent[],
  options: { asOfDate?: string } = {},
): NormalizedCompanyFactsResult {
  const asOf = options.asOfDate;
  if (asOf !== undefined && !isValidIsoDate(asOf)) {
    throw new Error(`Invalid asOfDate '${asOf}' (expected valid YYYY-MM-DD calendar date).`);
  }

  for (const s of splits) {
    if (!s || !isValidIsoDate(s.effectiveDate)) {
      throw new Error(`Invalid stock split effectiveDate '${String(s?.effectiveDate)}' (expected YYYY-MM-DD).`);
    }
    if (typeof s.ratio !== 'number' || !Number.isFinite(s.ratio) || s.ratio <= 0) {
      throw new RangeError(`Invalid stock split ratio '${String(s.ratio)}' (expected finite positive number).`);
    }
  }

  const activeSplits = splits
    .filter((s) => !asOf || s.effectiveDate <= asOf)
    .sort((a, b) => a.effectiveDate.localeCompare(b.effectiveDate));

  const basisSig =
    activeSplits.length === 0
      ? `split-adjusted:none${asOf ? `@${asOf}` : ''}`
      : `split-adjusted:${activeSplits.map((s) => `${s.effectiveDate}x${s.ratio}`).join(',')}${asOf ? `@${asOf}` : ''}`;

  const adjustPeriod = (p: NormalizedFinancialPeriod): NormalizedFinancialPeriod => {
    let factor = 1;
    for (const s of activeSplits) {
      if (p.periodEnd < s.effectiveDate) {
        factor *= s.ratio;
      }
    }
    const nextMetrics = { ...p.metrics };
    const nextProv = p.provenance ? { ...p.provenance } : undefined;

    if (factor !== 1) {
      if (nextMetrics.sharesOutstanding !== undefined) {
        const rawShares = nextMetrics.sharesOutstanding;
        nextMetrics.sharesOutstanding = round6(rawShares * factor);
        if (nextProv?.sharesOutstanding) {
          nextProv.sharesOutstanding = {
            ...nextProv.sharesOutstanding,
            derivation: 'split_adjusted',
            formula: `rawShares * ${round4(factor)}`,
            rawUnadjustedValue: rawShares,
            cumulativeSplitFactor: round4(factor),
          };
        }
      }
      if (nextMetrics.epsDiluted !== undefined) {
        const rawEps = nextMetrics.epsDiluted;
        nextMetrics.epsDiluted = round6(rawEps / factor);
        if (nextProv?.epsDiluted) {
          nextProv.epsDiluted = {
            ...nextProv.epsDiluted,
            derivation: 'split_adjusted',
            formula: `rawEps / ${round4(factor)}`,
            rawUnadjustedValue: rawEps,
            cumulativeSplitFactor: round4(factor),
          };
        }
      }
    }

    return {
      ...p,
      metrics: nextMetrics,
      ...(nextProv ? { provenance: nextProv } : {}),
      splitFactorApplied: round4(factor),
      splitBasisId: basisSig,
    };
  };

  const annual = normalized.annual.map(adjustPeriod);
  const quarterly = normalized.quarterly.map(adjustPeriod);
  const ttm = { ...normalized.ttm };
  const ttmProvenance = normalized.ttmProvenance ? { ...normalized.ttmProvenance } : undefined;

  if (activeSplits.length > 0 && quarterly.length > 0) {
    const latestQ = quarterly[quarterly.length - 1]!;
    if (ttm.sharesOutstanding !== undefined && latestQ.metrics.sharesOutstanding !== undefined) {
      ttm.sharesOutstanding = latestQ.metrics.sharesOutstanding;
    }
    if (ttm.epsDiluted !== undefined && quarterly.length >= 4) {
      const last4 = quarterly.slice(-4);
      const epsVals = last4.map((q) => q.metrics.epsDiluted);
      if (epsVals.every((v): v is number => v !== undefined)) {
        ttm.epsDiluted = round6(epsVals.reduce((a, b) => a + b, 0));
      }
    }
  }

  return {
    currency: normalized.currency,
    annual,
    quarterly,
    ttm,
    ...(ttmProvenance ? { ttmProvenance } : {}),
  };
}
