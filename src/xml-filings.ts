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

export interface Form4ReportingOwner {
  ownerCik: string;
  ownerName: string;
  isDirector: boolean;
  isOfficer: boolean;
  isTenPercentOwner: boolean;
  officerTitle: string;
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
  reportingOwners: Form4ReportingOwner[];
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
const SINGLE_PASS_ENTITY_RE = /&(?:#x([0-9a-fA-F]+)|#(\d+)|(nbsp|quot|apos|lt|gt|amp));/gi;
const UNSAFE_ATTR_NAMES = new Set(['__proto__', 'constructor', 'prototype']);

function safeCodePoint(cp: number): string {
  if (!Number.isInteger(cp) || cp < 0 || cp > 0x10ffff || (cp >= 0xd800 && cp <= 0xdfff)) {
    return '\uFFFD';
  }
  return String.fromCodePoint(cp);
}

/**
 * Single-pass XML/HTML entity decoder that never double-decodes (`&#38;lt;` -> `&lt;`)
 * and never throws `RangeError` on out-of-range numeric entities (`&#xFFFFFF;`).
 */
export function decodeEntities(s: string): string {
  return s.replace(SINGLE_PASS_ENTITY_RE, (full, hex: string | undefined, dec: string | undefined, named: string | undefined) => {
    if (hex !== undefined) {
      return safeCodePoint(Number.parseInt(hex, 16));
    }
    if (dec !== undefined) {
      const cp = Number.parseInt(dec, 10);
      return cp === 160 ? ' ' : safeCodePoint(cp);
    }
    switch ((named ?? '').toLowerCase()) {
      case 'nbsp':
        return ' ';
      case 'quot':
        return '"';
      case 'apos':
        return "'";
      case 'lt':
        return '<';
      case 'gt':
        return '>';
      case 'amp':
        return '&';
      /* v8 ignore next 2 */
      default:
        return full;
    }
  });
}

function parseAttributes(attrText: string): Record<string, string> {
  const out = Object.create(null) as Record<string, string>;
  ATTR_RE.lastIndex = 0;
  let m: RegExpExecArray | null;
  while ((m = ATTR_RE.exec(attrText)) !== null) {
    const key = m[1]!;
    if (UNSAFE_ATTR_NAMES.has(key)) continue;
    out[key] = decodeEntities(m[2] ?? m[3] ?? '');
  }
  return out;
}

function assertNoEntityBomb(xml: string): void {
  if (/<!ENTITY\b/i.test(xml)) {
    throw new Error('XML custom/external ENTITY declarations are rejected for XXE/billion-laughs safety.');
  }
}

/**
 * Quote-aware tag end finder so `>` inside attribute values never truncates `<ix:nonFraction ...>` tags.
 */
function findTagClose(input: string, fromIdx: number): number {
  let quote: number = 0;
  for (let i = fromIdx; i < input.length; i++) {
    const ch = input.charCodeAt(i);
    if (quote !== 0) {
      if (ch === quote) quote = 0;
    } else if (ch === 34 /* '"' */ || ch === 39 /* "'" */) {
      quote = ch;
    } else if (ch === 62 /* '>' */) {
      return i;
    }
  }
  return -1;
}

/**
 * Linear O(N) block scanner for `<[prefix:]localTag ...>...</[prefix:]localTag>` and self-closing `<.../>`.
 */
function scanTagElements(
  input: string,
  localTag: string,
): Array<{ attrText: string; innerText: string; selfClosing: boolean }> {
  const openRe = new RegExp(`<(?:[A-Za-z0-9_]+:)?${localTag}(?=[\\s/>])`, 'gi');
  const closeRe = new RegExp(`<\\/(?:[A-Za-z0-9_]+:)?${localTag}\\s*>`, 'gi');
  const results: Array<{ attrText: string; innerText: string; selfClosing: boolean }> = [];

  let cursor = 0;
  while (cursor < input.length) {
    openRe.lastIndex = cursor;
    const openMatch = openRe.exec(input);
    if (!openMatch) break;

    const attrStart = openMatch.index + openMatch[0].length;
    const tagEnd = findTagClose(input, attrStart);
    if (tagEnd === -1) break;

    const rawAttr = input.slice(attrStart, tagEnd);
    const trimmedAttr = rawAttr.trimEnd();
    if (trimmedAttr.endsWith('/')) {
      results.push({
        attrText: trimmedAttr.slice(0, -1),
        innerText: '',
        selfClosing: true,
      });
      cursor = tagEnd + 1;
      continue;
    }

    closeRe.lastIndex = tagEnd + 1;
    const closeMatch = closeRe.exec(input);
    if (!closeMatch) {
      // Unclosed tag: advance cleanly in O(1) without O(N^2) regex backtracking!
      cursor = tagEnd + 1;
      continue;
    }

    results.push({
      attrText: rawAttr,
      innerText: input.slice(tagEnd + 1, closeMatch.index),
      selfClosing: false,
    });
    cursor = closeMatch.index + closeMatch[0].length;
  }

  return results;
}

/**
 * Extracts `<ix:nonFraction>` numeric facts from Inline XBRL 10-K / 10-Q HTML documents,
 * applying `scale="6"`, `sign="-"`, accounting parentheses, and `ixt:numdotdecimal` / `numdashzero`.
 */
export function extractInlineXbrlFacts(html: string): InlineXbrlFact[] {
  assertNoEntityBomb(html);
  const elements = scanTagElements(html, 'nonFraction');
  const out: InlineXbrlFact[] = [];

  for (const el of elements) {
    const attrs = parseAttributes(el.attrText);
    if (!attrs.name || !attrs.contextRef) continue;

    const rawInner = decodeEntities(el.innerText.replace(STRIP_TAGS_RE, '')).trim();
    const isNil = attrs['xsi:nil'] === 'true' || attrs['nil'] === 'true';
    const rawScale = attrs.scale !== undefined ? Number(attrs.scale) : 0;
    const scale = Number.isFinite(rawScale) ? rawScale : 0;
    const signNeg = attrs.sign === '-';
    const fmt = (attrs.format ?? '').toLowerCase();

    let value: number | null = null;
    if (!isNil) {
      if (fmt.includes('zero') || rawInner === '-' || rawInner === '—' || rawInner === '–') {
        value = 0;
      } else if (rawInner.length > 0) {
        let cleaned = fmt.includes('commadecimal')
          ? rawInner.replace(/[.€£¥$\s]/g, '').replace(',', '.')
          : rawInner.replace(/[,€£¥$\s]/g, '');
        let parenNeg = false;
        if (cleaned.startsWith('(') && cleaned.endsWith(')')) {
          parenNeg = true;
          cleaned = cleaned.slice(1, -1).trim();
        }
        if (cleaned.length > 0) {
          const parsed = Number(cleaned);
          if (Number.isFinite(parsed)) {
            const magnitude = signNeg || parenNeg ? -Math.abs(parsed) : parsed;
            const scaled = magnitude * 10 ** scale;
            if (Number.isFinite(scaled)) {
              value = Object.is(scaled, -0) ? 0 : scaled;
            }
          }
        }
      }
    }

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
  return out;
}

function getTagText(block: string, localTag: string): string {
  const found = scanTagElements(block, localTag)[0];
  if (!found) return '';
  const valElem = scanTagElements(found.innerText, 'value')[0];
  const target = valElem ? valElem.innerText : found.innerText;
  return decodeEntities(target.replace(STRIP_TAGS_RE, '')).trim();
}

function getAllTagBlocks(xml: string, localTag: string): string[] {
  return scanTagElements(xml, localTag).map((e) => e.innerText);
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
  const ownerBlocks = getAllTagBlocks(xml, 'reportingOwner');

  const reportingOwners: Form4ReportingOwner[] = ownerBlocks.map((ob) => {
    const rel = getAllTagBlocks(ob, 'reportingOwnerRelationship')[0] ?? '';
    return {
      ownerCik: getTagText(ob, 'rptOwnerCik'),
      ownerName: getTagText(ob, 'rptOwnerName'),
      isDirector: parseBoolFlag(getTagText(rel, 'isDirector')),
      isOfficer: parseBoolFlag(getTagText(rel, 'isOfficer')),
      isTenPercentOwner: parseBoolFlag(getTagText(rel, 'isTenPercentOwner')),
      officerTitle: getTagText(rel, 'officerTitle'),
    };
  });

  const primaryOwner: Form4ReportingOwner = reportingOwners[0] ?? {
    ownerCik: '',
    ownerName: '',
    isDirector: false,
    isOfficer: false,
    isTenPercentOwner: false,
    officerTitle: '',
  };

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
    ownerCik: primaryOwner.ownerCik,
    ownerName: primaryOwner.ownerName,
    isDirector: primaryOwner.isDirector,
    isOfficer: primaryOwner.isOfficer,
    isTenPercentOwner: primaryOwner.isTenPercentOwner,
    officerTitle: primaryOwner.officerTitle,
    reportingOwners,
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
