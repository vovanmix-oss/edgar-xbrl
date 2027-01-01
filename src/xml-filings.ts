export interface InlineXbrlFact {
  name: string;
  contextRef: string;
  unitRef?: string;
  scale: number;
  decimals?: string;
  value: number | null;
  rawText: string;
}

export interface Form4Transaction {
  securityTitle: string;
  transactionDate: string;
  transactionCode: string; // 'P' purchase, 'S' sale, 'M' option exercise, 'A' award, 'F' tax withholding
  acquiredDisposed: 'A' | 'D' | '';
  shares: number;
  pricePerShare: number | null;
  sharesOwnedFollowing: number | null;
  directOrIndirect: string;
  isDerivative: boolean;
}

export interface Form4Report {
  issuerCik: string;
  issuerTicker: string;
  issuerName: string;
  ownerCik: string;
  ownerName: string;
  isDirector: boolean;
  isOfficer: boolean;
  isTenPercentOwner: boolean;
  officerTitle: string;
  periodOfReport: string;
  transactions: Form4Transaction[];
}

export interface Holding13F {
  nameOfIssuer: string;
  titleOfClass: string;
  cusip: string;
  valueUsd: number;
  sharesOrPrincipal: number;
  sharesOrPrincipalType: string;
  putCall: 'PUT' | 'CALL' | null;
  investmentDiscretion: string;
  votingSole: number;
  votingShared: number;
  votingNone: number;
}

const ATTR_RE = /([A-Za-z_][A-Za-z0-9_.:-]*)\s*=\s*(?:"([^"]*)"|'([^']*)')/g;
const STRIP_TAGS_RE = /<[^>]+>/g;

function decodeEntities(s: string): string {
  return s
    .replace(/&#160;|&nbsp;/g, ' ')
    .replace(/&#x([0-9a-fA-F]+);/g, (_, hex: string) => String.fromCodePoint(parseInt(hex, 16)))
    .replace(/&#(\d+);/g, (_, dec: string) => String.fromCodePoint(parseInt(dec, 10)))
    .replace(/&quot;/g, '"')
    .replace(/&apos;/g, "'")
    .replace(/&lt;/g, '<')
    .replace(/&gt;/g, '>')
    .replace(/&amp;/g, '&');
}

function parseAttributes(attrText: string): Record<string, string> {
  const out: Record<string, string> = {};
  ATTR_RE.lastIndex = 0;
  let m: RegExpExecArray | null;
  while ((m = ATTR_RE.exec(attrText)) !== null) {
    out[m[1]!] = decodeEntities(m[2] ?? m[3] ?? '');
  }
  return out;
}

function assertNoEntityBomb(xml: string): void {
  if (/<!ENTITY\b/i.test(xml)) {
    throw new Error('XML custom/external ENTITY declarations are rejected for XXE/billion-laughs safety.');
  }
}

/**
 * Extracts `<ix:nonFraction>` numeric facts from Inline XBRL 10-K / 10-Q HTML documents,
 * applying `scale="6"`, `sign="-"`, accounting parentheses, and `ixt:numdotdecimal` / `numdashzero`.
 */
export function extractInlineXbrlFacts(html: string): InlineXbrlFact[] {
  assertNoEntityBomb(html);
  const re = /<(?:[A-Za-z0-9_]+:)?nonFraction\b([^>]*?)(?:\/>|>([\s\S]*?)<\/(?:[A-Za-z0-9_]+:)?nonFraction>)/gi;
  const out: InlineXbrlFact[] = [];
  let m: RegExpExecArray | null;
  while ((m = re.exec(html)) !== null) {
    const attrs = parseAttributes(m[1] ?? '');
    const rawInner = decodeEntities((m[2] ?? '').replace(STRIP_TAGS_RE, '')).trim();
    const isNil = attrs['xsi:nil'] === 'true' || attrs['nil'] === 'true';
    const rawScale = attrs.scale !== undefined ? Number(attrs.scale) : 0;
    const scale = Number.isFinite(rawScale) ? rawScale : 0;
    const signNeg = attrs.sign === '-';
    const fmt = (attrs.format ?? '').toLowerCase();

    let value: number | null = null;
    if (!isNil) {
      if (fmt.includes('zero') || rawInner === '-' || rawInner === '—' || rawInner === '–') {
        value = 0;
      } else {
        let cleaned = fmt.includes('commadecimal') ? rawInner.replace(/[.€£¥$\s]/g, '').replace(',', '.') : rawInner.replace(/[,€£¥$\s]/g, '');
        let parenNeg = false;
        if (cleaned.startsWith('(') && cleaned.endsWith(')')) {
          parenNeg = true;
          cleaned = cleaned.slice(1, -1);
        }
        const parsed = Number(cleaned);
        if (Number.isFinite(parsed)) {
          const sign = signNeg || parenNeg ? -1 : 1;
          value = sign * parsed * 10 ** scale;
        }
      }
    }

    if (attrs.name && attrs.contextRef) {
      out.push({
        name: attrs.name,
        contextRef: attrs.contextRef,
        ...(attrs.unitRef ? { unitRef: attrs.unitRef } : {}),
        scale,
        ...(attrs.decimals ? { decimals: attrs.decimals } : {}),
        value,
        rawText: rawInner,
      });
    }
  }
  return out;
}

function getTagText(block: string, localTag: string): string {
  const re = new RegExp(`<(?:[A-Za-z0-9_]+:)?${localTag}\\b[^>]*>([\\s\\S]*?)<\\/(?:[A-Za-z0-9_]+:)?${localTag}>`, 'i');
  const m = re.exec(block);
  if (!m) return '';
  // Handle SEC Form 4 `<value>123</value>` nested wrapper automatically
  const inner = m[1]!;
  const valMatch = /<(?:[A-Za-z0-9_]+:)?value\b[^>]*>([\s\S]*?)<\/(?:[A-Za-z0-9_]+:)?value>/i.exec(inner);
  const target = valMatch ? valMatch[1]! : inner;
  return decodeEntities(target.replace(STRIP_TAGS_RE, '')).trim();
}

function getAllTagBlocks(xml: string, localTag: string): string[] {
  const re = new RegExp(`<(?:[A-Za-z0-9_]+:)?${localTag}\\b[^>]*>([\\s\\S]*?)<\\/(?:[A-Za-z0-9_]+:)?${localTag}>`, 'gi');
  const out: string[] = [];
  let m: RegExpExecArray | null;
  while ((m = re.exec(xml)) !== null) {
    out.push(m[1]!);
  }
  return out;
}

function parseBoolFlag(s: string): boolean {
  const v = s.trim().toLowerCase();
  return v === '1' || v === 'true' || v === 'y';
}

function parseNumericText(raw: string): number | null {
  const cleaned = raw.replace(/[,$\s]/g, '');
  if (!cleaned) return null;
  const n = Number(cleaned);
  return Number.isFinite(n) ? n : null;
}

export function parseForm4Xml(xml: string): Form4Report {
  assertNoEntityBomb(xml);
  const issuerBlock = getAllTagBlocks(xml, 'issuer')[0] ?? '';
  const ownerBlock = getAllTagBlocks(xml, 'reportingOwner')[0] ?? '';
  const relBlock = getAllTagBlocks(ownerBlock, 'reportingOwnerRelationship')[0] ?? '';

  const transactions: Form4Transaction[] = [];
  for (const [tag, isDeriv] of [
    ['nonDerivativeTransaction', false],
    ['derivativeTransaction', true],
  ] as const) {
    for (const blk of getAllTagBlocks(xml, tag)) {
      const sharesNum = parseNumericText(getTagText(blk, 'transactionShares'));
      const priceNum = parseNumericText(getTagText(blk, 'transactionPricePerShare'));
      const postNum = parseNumericText(getTagText(blk, 'sharesOwnedFollowingTransaction'));
      const adRaw = getTagText(blk, 'transactionAcquiredDisposedCode').toUpperCase();
      transactions.push({
        securityTitle: getTagText(blk, 'securityTitle'),
        transactionDate: getTagText(blk, 'transactionDate'),
        transactionCode: getTagText(blk, 'transactionCode').toUpperCase(),
        acquiredDisposed: adRaw === 'A' || adRaw === 'D' ? adRaw : '',
        shares: sharesNum ?? 0,
        pricePerShare: priceNum,
        sharesOwnedFollowing: postNum,
        directOrIndirect: getTagText(blk, 'directOrIndirectOwnership') || 'D',
        isDerivative: isDeriv,
      });
    }
  }

  return {
    issuerCik: getTagText(issuerBlock, 'issuerCik'),
    issuerTicker: getTagText(issuerBlock, 'issuerTradingSymbol').toUpperCase(),
    issuerName: getTagText(issuerBlock, 'issuerName'),
    ownerCik: getTagText(ownerBlock, 'rptOwnerCik'),
    ownerName: getTagText(ownerBlock, 'rptOwnerName'),
    isDirector: parseBoolFlag(getTagText(relBlock, 'isDirector')),
    isOfficer: parseBoolFlag(getTagText(relBlock, 'isOfficer')),
    isTenPercentOwner: parseBoolFlag(getTagText(relBlock, 'isTenPercentOwner')),
    officerTitle: getTagText(relBlock, 'officerTitle'),
    periodOfReport: getTagText(xml, 'periodOfReport'),
    transactions,
  };
}

/**
 * Parses SEC Form 13F-HR `informationTable` XML. Note: SEC changed `<value>` from $1,000s
 * to exact dollars ($1) for filings submitted on or after January 3, 2023; pass `valueInThousands: true`
 * only for pre-2023 legacy 13F XML filings.
 */
export function parse13FInfoTableXml(
  xml: string,
  options: { valueInThousands?: boolean } = {},
): Holding13F[] {
  assertNoEntityBomb(xml);
  const mult = options.valueInThousands ? 1000 : 1;
  const holdings: Holding13F[] = [];

  for (const blk of getAllTagBlocks(xml, 'infoTable')) {
    const shrsBlk = getAllTagBlocks(blk, 'shrsOrPrnAmt')[0] ?? '';
    const voteBlk = getAllTagBlocks(blk, 'votingAuthority')[0] ?? '';
    const pcRaw = getTagText(blk, 'putCall').toUpperCase();
    holdings.push({
      nameOfIssuer: getTagText(blk, 'nameOfIssuer'),
      titleOfClass: getTagText(blk, 'titleOfClass'),
      cusip: getTagText(blk, 'cusip').toUpperCase(),
      valueUsd: (parseNumericText(getTagText(blk, 'value')) ?? 0) * mult,
      sharesOrPrincipal: parseNumericText(getTagText(shrsBlk, 'sshPrnamt')) ?? 0,
      sharesOrPrincipalType: getTagText(shrsBlk, 'sshPrnamtType') || 'SH',
      putCall: pcRaw === 'PUT' || pcRaw === 'CALL' ? pcRaw : null,
      investmentDiscretion: getTagText(blk, 'investmentDiscretion'),
      votingSole: parseNumericText(getTagText(voteBlk, 'Sole')) ?? 0,
      votingShared: parseNumericText(getTagText(voteBlk, 'Shared')) ?? 0,
      votingNone: parseNumericText(getTagText(voteBlk, 'None')) ?? 0,
    });
  }
  return holdings;
}
