import assert from 'node:assert/strict';
import { test } from 'vitest';
import {
  EdgarClient,
  extractInlineXbrlFacts,
  formatCik,
  normalizeCompanyFacts,
  parse13FInfoTableXml,
  parseForm4Xml,
  type RawSecCompanyFacts,
} from '../src/index.js';

test('point-in-time restatement protection, Q4 standalone synthesis, FCF, and TTM calculation', () => {
  const fixture: RawSecCompanyFacts = {
    cik: 320193,
    entityName: 'Example Tech Corp',
    facts: {
      'us-gaap': {
        RevenueFromContractWithCustomerExcludingAssessedTax: {
          units: {
            USD: [
              { start: '2025-01-01', end: '2025-03-31', val: 100, accn: '1', fy: 2025, fp: 'Q1', form: '10-Q', filed: '2025-05-01' },
              { start: '2025-04-01', end: '2025-06-30', val: 120, accn: '2', fy: 2025, fp: 'Q2', form: '10-Q', filed: '2025-08-01' },
              { start: '2025-07-01', end: '2025-09-30', val: 130, accn: '3', fy: 2025, fp: 'Q3', form: '10-Q', filed: '2025-11-01' },
              // Initial 10-K filed 2026-02-15 reported FY=500 (so derived Q4 = 150)
              { start: '2025-01-01', end: '2025-12-31', val: 500, accn: '4', fy: 2025, fp: 'FY', form: '10-K', filed: '2026-02-15' },
              // Later 10-K/A restatement filed 2026-06-10 revised FY=480 (so derived Q4 = 130)
              { start: '2025-01-01', end: '2025-12-31', val: 480, accn: '5', fy: 2025, fp: 'FY', form: '10-K/A', filed: '2026-06-10' },
              // 2026 Q1 = 140
              { start: '2026-01-01', end: '2026-03-31', val: 140, accn: '6', fy: 2026, fp: 'Q1', form: '10-Q', filed: '2026-05-02' },
            ],
          },
        },
        NetCashProvidedByUsedInOperatingActivities: {
          units: {
            USD: [
              { start: '2025-01-01', end: '2025-12-31', val: 200, accn: '4', fy: 2025, fp: 'FY', form: '10-K', filed: '2026-02-15' },
            ],
          },
        },
        PaymentsToAcquirePropertyPlantAndEquipment: {
          units: {
            USD: [
              { start: '2025-01-01', end: '2025-12-31', val: 45, accn: '4', fy: 2025, fp: 'FY', form: '10-K', filed: '2026-02-15' },
            ],
          },
        },
        Assets: {
          units: {
            USD: [
              { end: '2025-12-31', val: 1000, accn: '4', fy: 2025, fp: 'FY', form: '10-K', filed: '2026-02-15' },
              { end: '2026-03-31', val: 1080, accn: '6', fy: 2026, fp: 'Q1', form: '10-Q', filed: '2026-05-02' },
            ],
          },
        },
      },
    },
  };

  // Point-in-time backtest on 2026-05-15 MUST NOT see the 2026-06-10 restatement!
  const pit = normalizeCompanyFacts(fixture, { asOfDate: '2026-05-15' });
  assert.equal(pit.annual[0]?.metrics.revenue, 500);
  assert.equal(pit.annual[0]?.metrics.freeCashFlow, 155); // 200 - 45
  const q4Pit = pit.quarterly.find((q) => q.periodEnd === '2025-12-31');
  assert.ok(q4Pit);
  assert.equal(q4Pit.isDerivedQ4, true);
  assert.equal(q4Pit.metrics.revenue, 150); // 500 - (100+120+130)
  // TTM across 2025-Q2 (120) + 2025-Q3 (130) + 2025-Q4 (150) + 2026-Q1 (140) = 540, Assets = latest 1080
  assert.equal(pit.ttm.revenue, 540);
  assert.equal(pit.ttm.totalAssets, 1080);

  // Latest view (after 2026-06-10) reflects 10-K/A restatement: FY=480, Q4=130, TTM=520
  const latest = normalizeCompanyFacts(fixture);
  assert.equal(latest.annual[0]?.metrics.revenue, 480);
  assert.equal(latest.ttm.revenue, 520);
});

test('Inline XBRL (iXBRL), Form 4 Insider XML, and 13F-HR Holdings XML parsers', () => {
  const html = `
    <html><body>
      <ix:nonFraction name="us-gaap:Revenues" contextRef="c_2026" unitRef="usd" scale="6" decimals="-6">94,930</ix:nonFraction>
      <ix:nonFraction name="us-gaap:NetIncomeLoss" contextRef="c_2026" unitRef="usd" scale="6" sign="-">(1,250)</ix:nonFraction>
      <ix:nonFraction name="us-gaap:LongTermDebt" contextRef="c_2026" unitRef="usd" format="ixt:numdashzero">—</ix:nonFraction>
    </body></html>`;
  const ix = extractInlineXbrlFacts(html);
  assert.equal(ix.length, 3);
  assert.equal(ix[0]?.value, 94_930_000_000);
  assert.equal(ix[1]?.value, -1_250_000_000);
  assert.equal(ix[2]?.value, 0);

  const form4Xml = `<?xml version="1.0"?>
    <ownershipDocument>
      <periodOfReport>2026-12-15</periodOfReport>
      <issuer><issuerCik>0000320193</issuerCik><issuerName>APPLE INC</issuerName><issuerTradingSymbol>aapl</issuerTradingSymbol></issuer>
      <reportingOwner>
        <reportingOwnerId><rptOwnerCik>0001214156</rptOwnerCik><rptOwnerName>DOE JANE</rptOwnerName></reportingOwnerId>
        <reportingOwnerRelationship><isDirector>0</isDirector><isOfficer>1</isOfficer><officerTitle>SVP Engineering</officerTitle></reportingOwnerRelationship>
      </reportingOwner>
      <nonDerivativeTable>
        <nonDerivativeTransaction>
          <securityTitle><value>Common Stock</value></securityTitle>
          <transactionDate><value>2026-12-15</value></transactionDate>
          <transactionCoding><transactionCode>P</transactionCode></transactionCoding>
          <transactionAmounts>
            <transactionShares><value>5000</value></transactionShares>
            <transactionPricePerShare><value>242.50</value></transactionPricePerShare>
            <transactionAcquiredDisposedCode><value>A</value></transactionAcquiredDisposedCode>
          </transactionAmounts>
          <postTransactionAmounts><sharesOwnedFollowingTransaction><value>45000</value></sharesOwnedFollowingTransaction></postTransactionAmounts>
        </nonDerivativeTransaction>
      </nonDerivativeTable>
    </ownershipDocument>`;
  const f4 = parseForm4Xml(form4Xml);
  assert.equal(f4.issuerTicker, 'AAPL');
  assert.equal(f4.isOfficer, true);
  assert.equal(f4.transactions[0]?.transactionCode, 'P');
  assert.equal(f4.transactions[0]?.shares, 5000);
  assert.equal(f4.transactions[0]?.pricePerShare, 242.5);

  const f13Xml = `<?xml version="1.0"?>
    <informationTable xmlns="http://www.sec.gov/edgar/document/thirteenf/informationtable">
      <infoTable>
        <nameOfIssuer>NVIDIA CORP</nameOfIssuer>
        <titleOfClass>COM</titleOfClass>
        <cusip>67066g104</cusip>
        <value>185400250</value>
        <shrsOrPrnAmt><sshPrnamt>1250000</sshPrnamt><sshPrnamtType>SH</sshPrnamtType></shrsOrPrnAmt>
        <investmentDiscretion>SOLE</investmentDiscretion>
        <votingAuthority><Sole>1250000</Sole><Shared>0</Shared><None>0</None></votingAuthority>
      </infoTable>
    </informationTable>`;
  const h = parse13FInfoTableXml(f13Xml);
  assert.equal(h.length, 1);
  assert.equal(h[0]?.cusip, '67066G104');
  assert.equal(h[0]?.valueUsd, 185_400_250);
  assert.equal(h[0]?.sharesOrPrincipal, 1_250_000);
});

test('EdgarClient enforces SEC User-Agent policy, pads CIKs, and resolves tickers over mocked fetch', async () => {
  assert.equal(formatCik(320193), '0000320193');
  assert.throws(() => new EdgarClient({ userAgent: 'curl/8.0' }));

  const client = new EdgarClient({
    userAgent: 'VovanmixResearch research@vovanmix.dev',
    fetchImpl: async (url) => {
      const u = String(url);
      if (u.includes('company_tickers.json')) {
        return new Response(JSON.stringify({ '0': { cik_str: 320193, ticker: 'AAPL', title: 'Apple Inc.' } }), { status: 200 });
      }
      if (u.includes('CIK0000320193.json')) {
        return new Response(
          JSON.stringify({
            filings: {
              recent: {
                accessionNumber: ['0000320193-26-000100'],
                form: ['10-K'],
                filingDate: ['2026-10-30'],
                reportDate: ['2026-09-26'],
                primaryDocument: ['aapl-20260926.htm'],
              },
            },
          }),
          { status: 200 },
        );
      }
      return new Response('not found', { status: 404 });
    },
  });

  const filings = await client.getRecentFilings('aapl', ['10-K']);
  assert.equal(filings.length, 1);
  assert.equal(
    filings[0]?.documentUrl,
    'https://www.sec.gov/Archives/edgar/data/320193/000032019326000100/aapl-20260926.htm',
  );
});
