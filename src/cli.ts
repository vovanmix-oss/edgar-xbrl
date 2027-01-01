#!/usr/bin/env node
import { readFile } from 'node:fs/promises';
import { realpathSync } from 'node:fs';
import { resolve } from 'node:path';
import { fileURLToPath, pathToFileURL } from 'node:url';
import { EdgarClient } from './client.js';
import { normalizeCompanyFacts, type NormalizedFinancialPeriod, type RawSecCompanyFacts } from './xbrl-facts.js';

const HELP = `edgar-xbrl — Zero-dependency SEC EDGAR XBRL & Q4/TTM financial statement CLI

Usage:
  edgar-xbrl <TICKER|CIK> [--periods 6] [--ua "AppName contact@domain.com"] [--json]
  edgar-xbrl --facts <companyfacts.json> [--periods 6] [--json]
`;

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

export async function runCli(argv: readonly string[]): Promise<number> {
  if (argv.length === 0 || argv.includes('-h') || argv.includes('--help')) {
    process.stdout.write(HELP);
    return 0;
  }

  let tickerOrCik: string | undefined;
  let factsPath: string | undefined;
  let limit = 6;
  let asJson = false;
  let ua = process.env['SEC_USER_AGENT'] ?? 'edgar-xbrl-cli oss-audit@vovanmix.dev';

  for (let i = 0; i < argv.length; i++) {
    const a = argv[i]!;
    if (a === '--facts') factsPath = argv[++i];
    else if (a === '--periods') limit = Math.max(1, Number.parseInt(argv[++i] ?? '6', 10) || 6);
    else if (a === '--ua') ua = argv[++i] ?? ua;
    else if (a === '--json') asJson = true;
    else if (!a.startsWith('-')) tickerOrCik = a;
  }

  let rawFacts: RawSecCompanyFacts;
  if (factsPath) {
    rawFacts = JSON.parse(await readFile(factsPath, 'utf8')) as RawSecCompanyFacts;
  } else if (tickerOrCik) {
    const client = new EdgarClient({ userAgent: ua });
    rawFacts = (await client.getCompanyFacts(tickerOrCik)) as RawSecCompanyFacts;
  } else {
    process.stderr.write('edgar-xbrl error: specify <TICKER|CIK> or --facts <companyfacts.json>\n');
    return 1;
  }

  const normalized = normalizeCompanyFacts(rawFacts);
  const pool = normalized.quarterly.length > 0 ? normalized.quarterly : normalized.annual;
  const recent = pool.slice(-limit);
  if (asJson) {
    process.stdout.write(JSON.stringify({ entityName: rawFacts.entityName, periods: recent, ttm: normalized.ttm }, null, 2) + '\n');
  } else {
    let out = renderPeriodsTable(rawFacts.entityName || tickerOrCik || 'Entity', recent);
    if (normalized.ttm.revenue !== undefined || normalized.ttm.netIncome !== undefined) {
      out += `TTM          | TTM     | Trailing   | ${fmtMoney(normalized.ttm.revenue).padStart(10)} | ${fmtMoney(normalized.ttm.operatingIncome).padStart(10)} | ${fmtMoney(normalized.ttm.netIncome).padStart(10)} | ${fmtMoney(normalized.ttm.freeCashFlow).padStart(10)} | ${(normalized.ttm.epsDiluted !== undefined ? normalized.ttm.epsDiluted.toFixed(2) : '—').padStart(7)}\n`;
    }
    process.stdout.write(out);
  }
  return 0;
}

function isDirect(metaUrl: string, argv1: string | undefined): boolean {
  if (!argv1) return false;
  try {
    return realpathSync(fileURLToPath(metaUrl)) === realpathSync(resolve(argv1));
  } catch {
    return metaUrl === pathToFileURL(resolve(argv1)).href;
  }
}

if (isDirect(import.meta.url, process.argv[1])) {
  runCli(process.argv.slice(2)).then((c) => {
    process.exitCode = c;
  });
}
