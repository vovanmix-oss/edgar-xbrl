# edgar-xbrl

Zero-dependency TypeScript SEC EDGAR client, point-in-time restatement-safe US-GAAP / IFRS XBRL `companyfacts` normalizer (with single-currency pinning, standalone Q2/Q3 YTD cash-flow subtraction, derived Q4, and rolling TTM across non-December fiscal calendars), Inline XBRL (`iXBRL`) HTML fact extractor, and Form 4 / Form 13F-HR XML parser.

Runs natively on **Node.js >= 18.18.0, Bun, Deno, and Cloudflare Workers** with zero runtime dependencies.

## Why `edgar-xbrl`?

Raw SEC EDGAR `companyfacts.json` payloads break naive parsers in five real-world scenarios:
1. **Cumulative YTD Cash Flows in 10-Q:** Companies such as Apple and NVIDIA report Q2 (`6M`) and Q3 (`9M`) Operating Cash Flow and CapEx only as year-to-date totals rather than 90-day quarters, and omit standalone Q4 flow frames in 10-K filings. `edgar-xbrl` subtracts prior YTD/quarterly frames sharing the same concept tag, currency, and fiscal-year start date to synthesize 90-day Q2, Q3, Q4, and Trailing Twelve Months (`TTM`) metrics (propagating `max(filed)` across all derived operands).
2. **Non-Calendar Fiscal Years (`AAPL` Sep 52/53-week, `MSFT` Jun 30, `NVDA` late Jan):** Subsequent-fiscal-year 10-Q filings (for example, `NVDA` FY2027 Q1–Q3 filed during calendar 2026) never collide with or overwrite prior-fiscal-year derived Q4 metrics.
3. **Dual-Currency Foreign Private Issuers (`20-F` / `40-F`):** Automatically pins one dominant reporting currency (or accepts `{ currency: 'EUR' }`) so multi-currency filings never subtract incompatible units across `grossProfit`, `freeCashFlow`, Q4, or TTM.
4. **Cover-Page `dei:EntityCommonStockSharesOutstanding` Date Drift:** Cover-page share counts dated 1–50 days after period-end are snapped to the preceding financial period instead of creating empty ghost periods that break TTM continuity.
5. **Point-in-Time (`asOfDate`) Backtest Hygiene:** Validates ISO `YYYY-MM-DD` dates, rejects undated facts, prioritizes newer `10-K/A` & `10-Q/A` restatements deterministically regardless of JSON array order, and filters strictly by `filed <= asOfDate` across 18 canonical metrics (`revenue`, `costOfRevenue`, `grossProfit`, `researchAndDevelopment`, `operatingIncome`, `netIncome`, `epsDiluted`, `totalAssets`, `currentAssets`, `cashAndEquivalents`, `totalLiabilities`, `currentLiabilities`, `longTermDebt`, `stockholdersEquity`, `operatingCashFlow`, `capex`, `freeCashFlow`, `sharesOutstanding`). Note: `freeCashFlow` treats `capex` magnitude via `operatingCashFlow - Math.abs(capex)`, and `ttm.epsDiluted` sums the 4 trailing quarterly diluted EPS values.

## Installation & CLI Quickstart

```bash
npm install edgar-xbrl

# Fetch live SEC EDGAR statement table + TTM (requires --ua or SEC_USER_AGENT per SEC Fair Access)
npx edgar-xbrl AAPL --periods 6 --ua "MyQuantResearch contact@yourdomain.com"

# Normalize a local SEC companyfacts.json payload at a historical point-in-time cutoff
npx edgar-xbrl --facts companyfacts/CIK0001045810.json --periods 6 --as-of 2026-11-01 --json
```

Exit codes: `0` success, `2` usage, malformed payload, file, or network error (structured JSON on stdout when `--json` is passed).

## Programmatic Usage

```ts
import {
  EdgarClient,
  normalizeCompanyFacts,
  renderPeriodsTable,
  extractInlineXbrlFacts,
  parseForm4Xml,
  parse13FInfoTableXml,
} from 'edgar-xbrl';

const client = new EdgarClient({
  userAgent: 'AcmeResearch research@acme.example',
  maxRequestsPerSecond: 8, // token-bucket capped at 0 < rate <= 10 req/s per SEC Fair Access
});

const rawFacts = await client.getCompanyFacts('MSFT');
const { currency, annual, quarterly, ttm } = normalizeCompanyFacts(rawFacts, {
  asOfDate: '2026-11-01', // optional strict YYYY-MM-DD point-in-time cutoff
});

console.log(currency, renderPeriodsTable('Microsoft Corp', quarterly.slice(-4)));
console.log('Trailing 12M Revenue & FCF:', ttm.revenue, ttm.freeCashFlow);

// Parse SEC Form 4 insider transactions (single & multi-owner), Form 13F-HR holdings, & iXBRL HTML
const form4 = parseForm4Xml(form4XmlString);
const holdings13f = parse13FInfoTableXml(infoTableXmlString);
const ixFacts = extractInlineXbrlFacts(tenQHtmlString);
```

## Real-World & Wild SEC EDGAR Corpus Verification

```bash
npm run verify:real
npm run verify:wild
```

- `npm run verify:real`: Verifies authentic SEC EDGAR `companyfacts.json` slices for **Apple (`AAPL`, 52/53-week Sep FYE)**, **Microsoft (`MSFT`, Jun 30 FYE)**, and **NVIDIA (`NVDA`, late-Jan FYE)**, plus authentic **Apple Form 4** (`0001140361-26-049908`) and **Berkshire Hathaway Form 13F-HR** (`0001193125-26-463399`) XML filings.
- `npm run verify:wild`: Runs 38 wild SEC EDGAR accounting, point-in-time restatement, dual-currency `20-F`/`40-F`, 52/53-week early-Jan spillover, multi-owner Form 4, pre/post-2023 13F, iXBRL linear-time/XXE/entity, and CLI scenarios.

## License

MIT
