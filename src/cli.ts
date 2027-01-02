#!/usr/bin/env node
import { readFile } from 'node:fs/promises';
import { realpathSync } from 'node:fs';
import { resolve } from 'node:path';
import { fileURLToPath, pathToFileURL } from 'node:url';
import { EdgarClient } from './client.js';
import type { StockSplitEvent } from './linkbase-provenance.js';
import {
  fmtMoney,
  normalizeCompanyFacts,
  renderPeriodsTable,
  type RawSecCompanyFacts,
} from './xbrl-facts.js';
export { renderPeriodsTable };

const HELP = `edgar-xbrl — Zero-dependency SEC EDGAR XBRL, Calculation Linkbase & Q4/TTM CLI

Usage:
  edgar-xbrl <TICKER|CIK> --ua "AppName contact@domain.com" [--periods 6] [--as-of YYYY-MM-DD] [--currency USD] [--cal <file_cal.xml>] [--splits auto|<splits.json>] [--json]
  edgar-xbrl --facts <companyfacts.json> [--periods 6] [--as-of YYYY-MM-DD] [--currency USD] [--cal <file_cal.xml>] [--splits auto|<splits.json>] [--json]

Environment:
  SEC_USER_AGENT   Default SEC Fair-Access User-Agent when --ua is omitted on live network queries

Exit codes:
  0  Success
  2  CLI usage, malformed companyfacts/linkbase/splits payload, file, or network error
`;

export interface CliIo {
  stdout: (chunk: string) => void;
  stderr: (chunk: string) => void;
  fetchImpl?: typeof globalThis.fetch;
  env?: Record<string, string | undefined>;
}

const defaultIo: CliIo = {
  stdout: (s) => {
    process.stdout.write(s);
  },
  stderr: (s) => {
    process.stderr.write(s);
  },
};

function writeCliError(io: CliIo, message: string, asJson: boolean): number {
  if (asJson) {
    io.stdout(JSON.stringify({ ok: false, error: message, exitCode: 2 }) + '\n');
  } else {
    io.stderr(`edgar-xbrl error: ${message}\n`);
  }
  return 2;
}

export async function runCli(argv: readonly string[], io: CliIo = defaultIo): Promise<number> {
  const asJson = argv.includes('--json');
  if (argv.length === 0 || argv.includes('-h') || argv.includes('--help')) {
    if (asJson && (argv.includes('-h') || argv.includes('--help'))) {
      io.stdout(JSON.stringify({ ok: true, usage: HELP.trim() }) + '\n');
      return 0;
    }
    io.stdout(HELP);
    return 0;
  }

  let tickerOrCik: string | undefined;
  let factsPath: string | undefined;
  let limit = 6;
  let asOfDate: string | undefined;
  let currency: string | undefined;
  const calPaths: string[] = [];
  let splitsArg: string | undefined;
  const env = io.env ?? process.env;
  let ua = env['SEC_USER_AGENT'];

  for (let i = 0; i < argv.length; i++) {
    const a = argv[i]!;
    if (a === '--facts') {
      const next = argv[++i];
      if (!next || next.startsWith('-')) return writeCliError(io, '--facts requires a file path', asJson);
      factsPath = next;
    } else if (a === '--cal') {
      const next = argv[++i];
      if (!next || next.startsWith('-')) return writeCliError(io, '--cal requires a calculation linkbase XML path', asJson);
      calPaths.push(next);
    } else if (a === '--splits') {
      const next = argv[++i];
      if (!next || next.startsWith('-')) return writeCliError(io, '--splits requires "auto" or a JSON file path', asJson);
      splitsArg = next;
    } else if (a === '--periods') {
      const next = argv[++i];
      const parsed = next !== undefined ? Number(next) : NaN;
      if (!Number.isInteger(parsed) || parsed < 1) {
        return writeCliError(io, '--periods requires a positive integer', asJson);
      }
      limit = parsed;
    } else if (a === '--as-of') {
      const next = argv[++i];
      if (!next || next.startsWith('-')) return writeCliError(io, '--as-of requires YYYY-MM-DD', asJson);
      asOfDate = next;
    } else if (a === '--currency') {
      const next = argv[++i];
      if (!next || next.startsWith('-')) return writeCliError(io, '--currency requires a 3-letter ISO code', asJson);
      currency = next;
    } else if (a === '--ua') {
      const next = argv[++i];
      if (!next || next.startsWith('-')) return writeCliError(io, '--ua requires a User-Agent string', asJson);
      ua = next;
    } else if (a === '--json') {
      continue;
    } else if (a.startsWith('-')) {
      return writeCliError(io, `unknown option '${a}'`, asJson);
    } else if (!tickerOrCik) {
      tickerOrCik = a;
    } else {
      return writeCliError(io, `unexpected positional argument '${a}'`, asJson);
    }
  }

  try {
    let rawFacts: RawSecCompanyFacts;
    if (factsPath) {
      rawFacts = JSON.parse(await readFile(factsPath, 'utf8')) as RawSecCompanyFacts;
    } else if (tickerOrCik) {
      if (!ua || !ua.trim()) {
        return writeCliError(
          io,
          'live SEC EDGAR queries require --ua "AppName contact@domain.com" or SEC_USER_AGENT',
          asJson,
        );
      }
      const client = new EdgarClient({
        userAgent: ua,
        ...(io.fetchImpl ? { fetchImpl: io.fetchImpl } : {}),
      });
      rawFacts = (await client.getCompanyFacts(tickerOrCik)) as RawSecCompanyFacts;
    } else {
      return writeCliError(io, 'specify <TICKER|CIK> or --facts <companyfacts.json>', asJson);
    }

    const calXmls = await Promise.all(calPaths.map((p) => readFile(p, 'utf8')));
    let splitsOpt: 'auto' | readonly StockSplitEvent[] | undefined;
    if (splitsArg !== undefined) {
      if (splitsArg === 'auto') {
        splitsOpt = 'auto';
      } else {
        const parsedSplits = JSON.parse(await readFile(splitsArg, 'utf8')) as unknown;
        if (!Array.isArray(parsedSplits)) {
          return writeCliError(io, '--splits JSON file must contain an array of { effectiveDate, ratio }', asJson);
        }
        splitsOpt = parsedSplits as StockSplitEvent[];
      }
    }

    const normalized = normalizeCompanyFacts(rawFacts, {
      ...(asOfDate !== undefined ? { asOfDate } : {}),
      ...(currency !== undefined ? { currency } : {}),
      ...(calXmls.length > 0 ? { calculationLinkbases: calXmls } : {}),
      ...(splitsOpt !== undefined ? { splits: splitsOpt } : {}),
    });
    const pool = normalized.quarterly.length > 0 ? normalized.quarterly : normalized.annual;
    const recent = pool.slice(-limit);
    if (asJson) {
      io.stdout(
        JSON.stringify(
          {
            ok: true,
            entityName: rawFacts.entityName ?? null,
            currency: normalized.currency,
            periods: recent,
            ttm: normalized.ttm,
            ttmProvenance: normalized.ttmProvenance ?? {},
          },
          null,
          2,
        ) + '\n',
      );
    } else {
      let out = renderPeriodsTable(rawFacts.entityName || tickerOrCik || 'Entity', recent);
      if (normalized.ttm.revenue !== undefined || normalized.ttm.netIncome !== undefined) {
        out += `TTM          | TTM     | Trailing   | ${fmtMoney(normalized.ttm.revenue).padStart(10)} | ${fmtMoney(normalized.ttm.operatingIncome).padStart(10)} | ${fmtMoney(normalized.ttm.netIncome).padStart(10)} | ${fmtMoney(normalized.ttm.freeCashFlow).padStart(10)} | ${(normalized.ttm.epsDiluted !== undefined ? normalized.ttm.epsDiluted.toFixed(2) : '—').padStart(7)}\n`;
      }
      io.stdout(out);
    }
    return 0;
  } catch (err) {
    const msg = err instanceof Error ? err.message : String(err);
    return writeCliError(io, msg, asJson);
  }
}

export function isDirect(metaUrl: string, argv1: string | undefined): boolean {
  if (!argv1) return false;
  try {
    return realpathSync(fileURLToPath(metaUrl)) === realpathSync(resolve(argv1));
  } catch {
    return metaUrl === pathToFileURL(resolve(argv1)).href;
  }
}

/* v8 ignore next 5 */
if (isDirect(import.meta.url, process.argv[1])) {
  runCli(process.argv.slice(2)).then((c) => {
    process.exitCode = c;
  });
}
