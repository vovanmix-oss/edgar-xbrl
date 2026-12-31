# edgar-xbrl

Zero-dependency TypeScript SEC EDGAR client and US-GAAP / IFRS XBRL normalization engine — bringing Python `edgartools`-grade financial statement intelligence to TypeScript, Node.js, Bun, and Cloudflare Workers.

## Features

- **SEC Fair-Access Rate Limiter & CIK Normalization**: Enforces SEC's mandatory `User-Agent` contact policy and an adaptive token-bucket (`<= 10 req/s`) with automatic `429`/`503` retry-after handling.
- **Point-in-Time (`asOfDate`) Restatement-Safe XBRL `companyfacts` Normalizer**:
  - Resolves US-GAAP / IFRS taxonomy tag drift across 18 canonical income-statement, balance-sheet, and cash-flow line items (`revenue`, `costOfRevenue`, `grossProfit`, `operatingIncome`, `netIncome`, `epsDiluted`, `totalAssets`, `cashAndEquivalents`, `totalDebt`, `stockholdersEquity`, `operatingCashFlow`, `capex`, `freeCashFlow`, `sharesOutstanding`).
  - Filters strictly by `filed <= asOfDate` to prevent look-ahead restatement bias in quantitative backtests.
  - **Automatic Standalone Q4 & TTM Derivation**: Subtracts `Q1 + Q2 + Q3` duration facts from `FY` 10-K totals to synthesize true 90-day Q4 flow figures and rolling Trailing Twelve Months (`TTM`).
- **Inline XBRL (`iXBRL`) HTML Fact Parser**: Parses `<ix:nonFraction>` (`scale`, `sign="-"`, accounting parentheses, `ix:continuation`) directly from 10-K/10-Q `.htm` filings.
- **Typed Form 4 Insider XML & Form 13F-HR Holdings XML Parsers**: XXE-safe zero-dep XML parsers extracting insider purchases/sales (`P`, `S`, `M`, `A`, `F`) and institutional CUSIP positions.

## License

MIT
