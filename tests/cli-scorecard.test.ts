import { test } from 'vitest';
import assert from 'node:assert/strict';
import { mkdtempSync, rmSync, writeFileSync } from 'node:fs';
import { tmpdir } from 'node:os';
import { join } from 'node:path';
import { renderPeriodsTable, runCli } from '../src/cli.js';

test('npx edgar-xbrl --facts renders normalized Q4 derived table', async () => {
  const tmp = mkdtempSync(join(tmpdir(), 'edgar-cli-'));
  const factsFile = join(tmp, 'facts.json');
  writeFileSync(
    factsFile,
    JSON.stringify({
      cik: 320193,
      entityName: 'Apple Inc.',
      facts: {
        'us-gaap': {
          Revenues: {
            units: {
              USD: [
                { start: '2025-10-01', end: '2025-12-31', val: 120_000_000_000, accn: '1', fy: 2026, fp: 'Q1', form: '10-Q', filed: '2026-01-30' },
              ],
            },
          },
        },
      },
    }),
    'utf8',
  );
  try {
    const code = await runCli(['--facts', factsFile]);
    assert.equal(code, 0);
    const table = renderPeriodsTable('Apple Inc.', [
      { periodEnd: '2026-09-30', fiscalYear: 2026, fiscalPeriod: 'Q4', filedDate: '2026-11-01', isDerivedQ4: true, metrics: { revenue: 95_000_000_000 } },
    ]);
    assert.match(table, /Apple Inc\./);
    assert.match(table, /95\.00B/);
    assert.match(table, /Q4\*/);
  } finally {
    rmSync(tmp, { recursive: true, force: true });
  }
});
