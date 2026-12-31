export interface EdgarClientOptions {
  /**
   * SEC Fair Access requires "CompanyOrAppName ContactEmail@domain.com".
   */
  userAgent: string;
  maxRequestsPerSecond?: number;
  fetchImpl?: typeof globalThis.fetch;
}

export interface TickerEntry {
  cik: string;
  ticker: string;
  title: string;
}

export interface FilingSummary {
  accessionNumber: string;
  form: string;
  filingDate: string;
  reportDate: string;
  primaryDocument: string;
  documentUrl: string;
}

const EMAIL_OR_URL_RE = /(@|\bhttps?:\/\/)/i;

export function formatCik(cikOrInt: string | number): string {
  const digits = String(cikOrInt).trim().replace(/^CIK/i, '').replace(/\D/g, '');
  if (!digits || digits.length > 10) {
    throw new Error(`Invalid SEC CIK '${cikOrInt}'`);
  }
  return digits.padStart(10, '0');
}

export function validateSecUserAgent(ua: string): string {
  const trimmed = ua.trim();
  if (trimmed.length < 10 || !trimmed.includes(' ') || !EMAIL_OR_URL_RE.test(trimmed)) {
    throw new Error(
      `Invalid SEC EDGAR User-Agent '${ua}'. SEC requires 'AppName AdminContact@domain.com'.`,
    );
  }
  return trimmed;
}

export class TokenBucketLimiter {
  private tokens: number;
  private lastRefillMs: number;
  private readonly maxPerSec: number;
  private queue: Promise<void> = Promise.resolve();

  constructor(maxPerSec = 8) {
    if (maxPerSec <= 0 || maxPerSec > 10) {
      throw new Error('SEC EDGAR Fair Access limits requests to <= 10 req/s.');
    }
    this.maxPerSec = maxPerSec;
    this.tokens = maxPerSec;
    this.lastRefillMs = Date.now();
  }

  acquire(): Promise<void> {
    const next = this.queue.then(async () => {
      const now = Date.now();
      const elapsedSec = (now - this.lastRefillMs) / 1000;
      this.tokens = Math.min(this.maxPerSec, this.tokens + elapsedSec * this.maxPerSec);
      this.lastRefillMs = now;
      if (this.tokens < 1) {
        const waitMs = Math.ceil(((1 - this.tokens) / this.maxPerSec) * 1000);
        await new Promise((r) => setTimeout(r, waitMs));
        this.tokens = 0;
        this.lastRefillMs = Date.now();
      } else {
        this.tokens -= 1;
      }
    });
    this.queue = next.catch(() => {});
    return next;
  }
}

export class EdgarClient {
  private readonly userAgent: string;
  private readonly limiter: TokenBucketLimiter;
  private readonly fetchFn: typeof globalThis.fetch;
  private tickerMap: Map<string, TickerEntry> | null = null;

  constructor(options: EdgarClientOptions) {
    this.userAgent = validateSecUserAgent(options.userAgent);
    this.limiter = new TokenBucketLimiter(options.maxRequestsPerSecond ?? 8);
    this.fetchFn = options.fetchImpl ?? globalThis.fetch;
  }

  async getJson<T = unknown>(url: string): Promise<T> {
    const text = await this.getText(url, 'application/json');
    return JSON.parse(text) as T;
  }

  async getText(url: string, accept = 'application/xml, text/html, application/json, */*'): Promise<string> {
    let lastErr: Error | null = null;
    for (let attempt = 0; attempt < 3; attempt++) {
      await this.limiter.acquire();
      const res = await this.fetchFn(url, {
        headers: {
          'User-Agent': this.userAgent,
          Accept: accept,
        },
      });
      if (res.ok) {
        return await res.text();
      }
      if ((res.status === 429 || res.status === 503) && attempt < 2) {
        const retryAfter = Number(res.headers.get('Retry-After') ?? '1');
        const delayMs = Number.isFinite(retryAfter) && retryAfter > 0 ? retryAfter * 1000 : 500 * 2 ** attempt;
        await new Promise((r) => setTimeout(r, delayMs));
        continue;
      }
      lastErr = new Error(`SEC EDGAR HTTP ${res.status} for ${url}`);
      break;
    }
    throw lastErr ?? new Error(`Failed to fetch ${url}`);
  }

  async resolveCik(tickerOrCik: string | number): Promise<string> {
    const s = String(tickerOrCik).trim();
    if (/^(CIK)?\d+$/i.test(s)) {
      return formatCik(s);
    }
    if (!this.tickerMap) {
      const raw = await this.getJson<Record<string, { cik_str: number; ticker: string; title: string }>>(
        'https://www.sec.gov/files/company_tickers.json',
      );
      this.tickerMap = new Map();
      for (const item of Object.values(raw)) {
        this.tickerMap.set(item.ticker.toUpperCase(), {
          cik: formatCik(item.cik_str),
          ticker: item.ticker.toUpperCase(),
          title: item.title,
        });
      }
    }
    const found = this.tickerMap.get(s.toUpperCase());
    if (!found) {
      throw new Error(`Unknown ticker '${tickerOrCik}' in SEC company_tickers.json`);
    }
    return found.cik;
  }

  async getRecentFilings(tickerOrCik: string | number, forms?: readonly string[]): Promise<FilingSummary[]> {
    const cik = await this.resolveCik(tickerOrCik);
    const cikInt = String(Number(cik));
    const sub = await this.getJson<{
      filings?: {
        recent?: {
          accessionNumber: string[];
          form: string[];
          filingDate: string[];
          reportDate: string[];
          primaryDocument: string[];
        };
      };
    }>(`https://data.sec.gov/submissions/CIK${cik}.json`);

    const recent = sub.filings?.recent;
    if (!recent) return [];
    const allowed = forms ? new Set(forms.map((f) => f.toUpperCase())) : null;
    const out: FilingSummary[] = [];

    for (let i = 0; i < recent.accessionNumber.length; i++) {
      const form = recent.form[i] ?? '';
      if (allowed && !allowed.has(form.toUpperCase())) continue;
      const acc = recent.accessionNumber[i] ?? '';
      const accNoDash = acc.replace(/-/g, '');
      const doc = recent.primaryDocument[i] ?? '';
      out.push({
        accessionNumber: acc,
        form,
        filingDate: recent.filingDate[i] ?? '',
        reportDate: recent.reportDate[i] ?? '',
        primaryDocument: doc,
        documentUrl: `https://www.sec.gov/Archives/edgar/data/${cikInt}/${accNoDash}/${doc}`,
      });
    }
    return out;
  }

  async getCompanyFacts(tickerOrCik: string | number): Promise<unknown> {
    const cik = await this.resolveCik(tickerOrCik);
    return await this.getJson(`https://data.sec.gov/api/xbrl/companyfacts/CIK${cik}.json`);
  }
}
