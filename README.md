# edgar-xbrl

Zero-dependency TypeScript SEC EDGAR client, point-in-time restatement-safe US-GAAP / IFRS XBRL `companyfacts` normalizer, **XBRL Calculation Linkbase (`*_cal.xml`) custom-extension rollup engine**, **unit/duration-guarded `FactProvenance` growth oracle**, **point-in-time stock-split retro-adjuster**, Inline XBRL (`iXBRL`) HTML fact extractor, and Form 4 / Form 13F-HR XML parser.

Runs natively on **Node.js >= 18.18.0, Bun, Deno, and Cloudflare Workers** with zero runtime dependencies.

## Why `edgar-xbrl`?

Raw SEC EDGAR `companyfacts.json` payloads break naive parsers and financial AI agents in eight real-world scenarios:
1. **Cumulative YTD Cash Flows in 10-Q:** Companies such as Apple and NVIDIA report Q2 (`6M`) and Q3 (`9M`) Operating Cash Flow and CapEx only as year-to-date totals rather than 90-day quarters, and omit standalone Q4 flow frames in 10-K filings. `edgar-xbrl` subtracts prior YTD/quarterly frames sharing the same concept tag, currency, and fiscal-year start date to synthesize 90-day Q2, Q3, Q4, and Trailing Twelve Months (`TTM`) metrics (propagating `max(filed)` across all derived operands).
2. **Custom Filer Extension Taxonomies (`*_cal.xml` Rollup):** Banks, insurers, and utilities place 25%+ of statement line items in filer-specific extension namespaces (`jpm:*`, `bac:*`, `nee:*`) that drop out of fixed `us-gaap` tag lists. `parseCalculationLinkbase` and `{ calculationLinkbases }` traverse XBRL 2.1 `summation-item` arcs (`weight="1|-1"`, honoring `use="prohibited"`) so extension concepts roll up deterministically into canonical metrics.
3. **YTD-vs-Quarter & Cross-Currency AI Growth Hallucinations (`FactProvenance` + `computePeriodDelta`):** Every normalized and derived metric carries full `FactProvenance` (`accessionNumber`, `form`, `filedDate`, `periodStart`, `periodEnd`, `durationDays`, `unit`, `derivation`, `formula`, `operands`), and `computePeriodDelta` throws `IncompatiblePeriodError` on mismatched currencies (`20-F` USD vs EUR/GBP), incompatible flow durations (`365d` FY or `270d` YTD vs `90d` quarter), or mismatched stock-split bases, while returning `percentChange: null` with explicit turnaround classification when `priorValue <= 0`.
4. **Point-in-Time Stock-Split Retro-Adjustment (`splits: 'auto' | StockSplitEvent[]`):** `extractStockSplitsFromFacts` and `adjustNormalizedFactsForSplits` retro-adjust historical `sharesOutstanding` and `epsDiluted` strictly for splits effective on or before `asOfDate` (preserving `rawUnadjustedValue` in provenance with zero look-ahead bias).
5. **Non-Calendar Fiscal Years (`AAPL` Sep 52/53-week, `MSFT` Jun 30, `NVDA` late Jan):** Subsequent-fiscal-year 10-Q filings never collide with or overwrite prior-fiscal-year derived Q4 metrics.
6. **Dual-Currency Foreign Private Issuers (`20-F` / `40-F`):** Pins one dominant reporting currency (or accepts `{ currency: 'EUR' }`) so multi-currency filings never mix units across `grossProfit`, `freeCashFlow`, Q4, or TTM.
7. **Cover-Page `dei:EntityCommonStockSharesOutstanding` Date Drift:** Cover-page share counts dated 1–50 days after period-end are snapped to the preceding financial period instead of creating empty ghost periods.
8. **Point-in-Time (`asOfDate`) Restatement Hygiene:** Prioritizes newer `10-K/A` & `10-Q/A` restatements deterministically regardless of JSON array order and filters strictly by `filed <= asOfDate` across 18 canonical metrics.

## Installation & CLI Quickstart

```bash
npm install edgar-xbrl

# Fetch live SEC EDGAR statement table + TTM (requires --ua or SEC_USER_AGENT per SEC Fair Access)
npx edgar-xbrl AAPL --periods 6 --ua "MyQuantResearch contact@yourdomain.com"

# Normalize local companyfacts with custom calculation linkbase rollup and point-in-time split adjustment
npx edgar-xbrl --facts companyfacts/CIK0001045810.json --cal filing_cal.xml --splits auto --as-of 2026-11-01 --json
```

Exit codes: `0` success, `2` usage, malformed payload, file, or network error (structured JSON on stdout when `--json` is passed).

## Programmatic Usage

```ts
import {
  EdgarClient,
  normalizeCompanyFacts,
  computePeriodDelta,
  parseCalculationLinkbase,
  renderPeriodsTable,
  extractInlineXbrlFacts,
  parseForm4Xml,
  parse13FInfoTableXml,
} from 'edgar-xbrl';

const client = new EdgarClient({
  userAgent: 'AcmeResearch research@acme.example',
  maxRequestsPerSecond: 8,
});

const rawFacts = await client.getCompanyFacts('NVDA');
const { currency, annual, quarterly, ttm } = normalizeCompanyFacts(rawFacts, {
  asOfDate: '2026-11-01',
  calculationLinkbases: [optionalCalXmlString],
  splits: 'auto',
});

console.log(currency, renderPeriodsTable('NVIDIA Corp', quarterly.slice(-4)));
const yoyRev = computePeriodDelta(annual.at(-2)!, annual.at(-1)!, 'revenue');
console.log('Verified YoY Revenue %:', yoyRev.percentChange, yoyRev.currentProvenance?.accessionNumber);

const form4 = parseForm4Xml(form4XmlString);
const holdings13f = parse13FInfoTableXml(infoTableXmlString);
const ixFacts = extractInlineXbrlFacts(tenQHtmlString);
```

## Real-World & Wild SEC EDGAR Corpus Verification

```bash
npm run verify:real
npm run verify:wild
```

## License

MIT
