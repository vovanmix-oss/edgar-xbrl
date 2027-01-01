import { describe, it } from 'node:test';
import assert from 'node:assert/strict';
import { writeFileSync, mkdtempSync, rmSync } from 'node:fs';
import { tmpdir } from 'node:os';
import { join } from 'node:path';
import { normalizeCompanyFacts } from '../src/xbrl-facts.js';
import { extractInlineXbrlFacts, parseForm4Xml, parse13FInfoTableXml } from '../src/xml-filings.js';
import { runCli } from '../src/cli.js';

describe('edgar-xbrl adversarial regressions', () => {
  it('accepts 40-F/A filings and ignores non-finite val entries', () => {
    const res = normalizeCompanyFacts({
      cik: '0000000001',
      entityName: 'Northern Corp',
      facts: {
        'us-gaap': {
          Revenues: {
            units: {
              USD: [
                { accn: '0001-26-000001', form: '40-F/A', fy: 2025, fp: 'FY', start: '2025-01-01', end: '2025-12-31', val: 1_500_000_000, filed: '2026-03-10' },
                { accn: '0001-26-000002', form: '10-K', fy: 2025, fp: 'FY', start: '2025-01-01', end: '2025-12-31', val: Number.NaN, filed: '2026-03-15' },
              ],
            },
          },
        },
      },
    });
    assert.equal(res.annual.length, 1);
    assert.equal(res.annual[0]?.metrics.revenue, 1_500_000_000);
  });

  it('handles malformed iXBRL scale and comma-formatted Form 4 and 13F XML', () => {
    const facts = extractInlineXbrlFacts('<ix:nonFraction name="us-gaap:Revenues" contextRef="c1" scale="bad">1,250</ix:nonFraction>');
    assert.equal(facts[0]?.scale, 0);
    assert.equal(facts[0]?.value, 1250);

    const f4 = parseForm4Xml(`
      <ownershipDocument>
        <issuer><issuerCik>0000320193</issuerCik><issuerName>Apple</issuerName><issuerTradingSymbol>AAPL</issuerTradingSymbol></issuer>
        <reportingOwner><reportingOwnerId><rptOwnerCik>1</rptOwnerCik><rptOwnerName>Jane Doe</rptOwnerName></reportingOwnerId></reportingOwner>
        <nonDerivativeTable><nonDerivativeTransaction>
          <securityTitle><value>Common Stock</value></securityTitle>
          <transactionDate><value>2026-01-15</value></transactionDate>
          <transactionCoding><transactionCode>S</transactionCode></transactionCoding>
          <transactionAmounts>
            <transactionShares><value>12,500</value></transactionShares>
            <transactionPricePerShare><value>$195.50</value></transactionPricePerShare>
            <transactionAcquiredDisposedCode><value>D</value></transactionAcquiredDisposedCode>
          </transactionAmounts>
          <postTransactionAmounts><sharesOwnedFollowingTransaction><value>100,000</value></sharesOwnedFollowingTransaction></postTransactionAmounts>
        </nonDerivativeTransaction></nonDerivativeTable>
      </ownershipDocument>
    `);
    assert.equal(f4.transactions[0]?.shares, 12500);
    assert.equal(f4.transactions[0]?.pricePerShare, 195.5);
    assert.equal(f4.transactions[0]?.sharesOwnedFollowing, 100000);

    const h13f = parse13FInfoTableXml(`
      <informationTable><infoTable>
        <nameOfIssuer>NVIDIA CORP</nameOfIssuer><titleOfClass>COM</titleOfClass><cusip>67066G104</cusip>
        <value>45,000,000</value>
        <shrsOrPrnAmt><sshPrnamt>350,000</sshPrnamt><sshPrnamtType>SH</sshPrnamtType></shrsOrPrnAmt>
        <investmentDiscretion>SOLE</investmentDiscretion>
        <votingAuthority><Sole>350,000</Sole><Shared>0</Shared><None>0</None></votingAuthority>
      </infoTable></informationTable>
    `);
    assert.equal(h13f[0]?.valueUsd, 45_000_000);
    assert.equal(h13f[0]?.sharesOrPrincipal, 350_000);
    assert.equal(h13f[0]?.votingSole, 350_000);
  });

  it('returns exit code 2 on invalid CLI flags or unreadable facts file', async () => {
    assert.equal(await runCli(['--unknown']), 2);
    assert.equal(await runCli(['--periods', '0', '--facts', 'x.json']), 2);
    assert.equal(await runCli(['--facts', '/nonexistent-edgar-xbrl-file.json', '--json']), 2);

    const dir = mkdtempSync(join(tmpdir(), 'edgar-cli-'));
    try {
      const f = join(dir, 'facts.json');
      writeFileSync(f, JSON.stringify({ entityName: 'TestCo', facts: {} }));
      assert.equal(await runCli(['--facts', f, '--json']), 0);
    } finally {
      rmSync(dir, { recursive: true, force: true });
    }
  });
});
