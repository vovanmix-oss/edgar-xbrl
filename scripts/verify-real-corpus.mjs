import { readFileSync } from 'node:fs';
import { join } from 'node:path';
import { performance } from 'node:perf_hooks';
import { normalizeCompanyFacts, parseForm4Xml, parse13FInfoTableXml, renderPeriodsTable } from '../dist/index.js';

const fixDir = join(process.cwd(), 'tests', 'fixtures');
const corpus = JSON.parse(readFileSync(join(fixDir, 'real-sec-companyfacts.json'), 'utf8'));

const t0 = performance.now();
for (const ticker of ['AAPL', 'MSFT', 'NVDA']) {
  const res = normalizeCompanyFacts(corpus[ticker]);
  process.stdout.write(renderPeriodsTable(`${corpus[ticker].entityName} (${ticker})`, res.quarterly.slice(-4)));
  process.stdout.write(`  TTM Revenue: $${(res.ttm.revenue / 1e9).toFixed(2)}B | TTM Free Cash Flow: $${(res.ttm.freeCashFlow / 1e9).toFixed(2)}B\n\n`);
}
const f4 = parseForm4Xml(readFileSync(join(fixDir, 'real-aapl-form4.xml'), 'utf8'));
const h13f = parse13FInfoTableXml(readFileSync(join(fixDir, 'real-brk-13f.xml'), 'utf8'));
const elapsed = (performance.now() - t0).toFixed(2);
process.stdout.write(`Verified real SEC corpus (AAPL/MSFT/NVDA XBRL + ${f4.issuerTicker} Form 4 + ${h13f.length} Berkshire 13F positions) in ${elapsed} ms.\n`);
