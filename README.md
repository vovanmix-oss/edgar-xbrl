# edgar-xbrl

Zero-dependency TypeScript SEC EDGAR client, point-in-time restatement-safe US-GAAP / IFRS XBRL `companyfacts` normalizer (with standalone Q2/Q3 YTD cash-flow subtraction, derived Q4, and rolling TTM across non-December fiscal calendars), Inline XBRL (`iXBRL`) HTML fact extractor, and Form 4 / Form 13F-HR XML parser.

Runs natively on **Node.js 18+, Bun, Deno, and Cloudflare Workers** with zero runtime dependencies.

## Why `edgar-xbrl`?

Raw SEC EDGAR `companyfacts.json` payloads break naive parsers in four real-world scenarios:
1. **Cumulative YTD Cash Flows in 10-Q:** Companies such as Apple and NVIDIA report Q2 (`6M`) and Q3 (`9M`) Operating Cash Flow and CapEx only as year-to-date totals rather than 90-day quarters, and omit standalone Q4 flow frames in 10-K filings. `edgar-xbrl` automatically subtracts prior YTD/quarterly frames sharing the same fiscal-year start date to synthesize true 90-day Q2, Q3, Q4, and Trailing Twelve Months (`TTM`) Free Cash Flow.
2. **Non-Calendar Fiscal Years (`AAPL` Sep 52/53-week, `MSFT` Jun 30, `NVDA` late Jan):** Subsequent-fiscal-year 10-Q filings (for example, `NVDA` FY2027 Q1–Q3 filed during calendar 2026) never collide with or overwrite prior-fiscal-year derived Q4 metrics.
3. **Cover-Page `dei:EntityCommonStockSharesOutstanding` Date Drift:** Cover-page share counts dated 2–4 weeks after quarter-end are snapped to the preceding financial period instead of creating empty ghost periods that break TTM continuity.
4. **Point-in-Time (`asOfDate`) Backtest Hygiene:** Filters strictly by `filed <= asOfDate` so quantitative backtests never suffer restatement look-ahead bias across 18 canonical metrics (`revenue`, `costOfRevenue`, `grossProfit`, `researchAndDevelopment`, `operatingIncome`, `netIncome`, `epsDiluted`, `totalAssets`, `currentAssets`, `cashAndEquivalents`, `totalLiabilities`, `currentLiabilities`, `longTermDebt`, `stockholdersEquity`, `operatingCashFlow`, `capex`, `freeCashFlow`, `sharesOutstanding`).

## Installation & CLI Quickstart

```bash
npm install edgar-xbrl

# Fetch live SEC EDGAR statement table + TTM (requires SEC Fair-Access User-Agent)
npx edgar-xbrl AAPL --periods 6 --ua "MyQuantResearch contact@yourdomain.com"

# Normalize a local SEC companyfacts.json payload and emit deterministic JSON
npx edgar-xbrl --facts companyfacts/CIK0001045810.json --periods 6 --json
```

Exit codes: `0` success, `2` usage, file, or network error.

## Programmatic Usage

```ts
import {
  EdgarClient,
  normalizeCompanyFacts,
  extractInlineXbrlFacts,
  parseForm4Xml,
  parse13FInfoTableXml,
} from 'edgar-xbrl';

const client = new EdgarClient({
  userAgent: 'AcmeResearch research@acme.example',
  maxRequestsPerSecond: 8, // token-bucket capped at <= 10 req/s per SEC Fair Access
});

const rawFacts = await client.getCompanyFacts('MSFT');
const { annual, quarterly, ttm } = normalizeCompanyFacts(rawFacts, {
  asOfDate: '2026-11-01', // optional point-in-time cutoff
});

console.log('Latest quarter:', quarterly.at(-1));
console.log('Trailing 12M Revenue & FCF:', ttm.revenue, ttm.freeCashFlow);

// Parse SEC Form 4 insider transactions & post-2023 Form 13F-HR institutional holdings
const form4 = parseForm4Xml(form4XmlString);
const holdings13f = parse13FInfoTableXml(infoTableXmlString);
const ixFacts = extractInlineXbrlFacts(tenQHtmlString);
```

## Real-World SEC EDGAR Corpus Proof

Every commit verifies `edgar-xbrl` against authentic SEC EDGAR `companyfacts.json` slices for **Apple (`AAPL`, 52/53-week Sep FYE)**, **Microsoft (`MSFT`, Jun 30 FYE)**, and **NVIDIA (`NVDA`, late-Jan FYE)**, plus authentic **Apple Form 4** (`0001140361-26-049908`) and **Berkshire Hathaway Form 13F-HR** (`0001193125-26-463399`) XML filings (`tests/real-sec-corpus.test.ts`).

Reproduce locally in one command:

```bash
npm run build && npm run verify:real
```

Verified live outputs from the bundled SEC corpus:
- **Apple (`AAPL`):** `FY2026 Q4*` derived Revenue `$114.48B`, standalone YTD-derived Q2/Q3/Q4 Free Cash Flow (`$26.73B`, `$31.91B`, `$25.86B`), `TTM` Revenue `$478.83B`, `TTM` Free Cash Flow `$136.06B`.
- **Microsoft (`MSFT`):** `FY2026 Q4*` derived Revenue `$90.01B` cleanly isolated from `FY2027 Q1` (`$92.28B`), `TTM` Revenue `$346.44B`.
- **NVIDIA (`NVDA`):** `FY2026 Q4*` derived Revenue `$68.13B` cleanly isolated from `FY2027 Q1–Q3`, `TTM` Revenue `$361.81B`, `TTM` Free Cash Flow `$148.72B`.

## License

MIT
