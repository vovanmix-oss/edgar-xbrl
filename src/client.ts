export interface EdgarClientOptions {
  /**
   * SEC Fair Access requires "CompanyOrAppName ContactEmail@domain.com".
   */
  userAgent: string;
  maxRequestsPerSecond?: number;
  /** Maximum Retry-After backoff sleep in ms on 429/503 responses (default: 10000ms). */
  maxRetryDelayMs?: number;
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
const DEFAULT_MAX_RETRY_DELAY_MS = 10_000;

export function formatCik(cikOrInt: string | number): string {
  const raw = String(cikOrInt).trim().replace(/^CIK/i, '');
  if (!/^\d+$/.test(raw) || raw.length === 0 || raw.length > 10 || Number(raw) === 0) {
    throw new Error(`Invalid SEC CIK '${cikOrInt}'`);
  }
  return raw.padStart(10, '0');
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

function parseCappedRetryAfterMs(rawHeader: string | null, attempt: number, maxCapMs: number): number {
  const raw = (rawHeader ?? '').trim();
  let delayMs = 500 * 2 ** attempt;
  if (raw) {
    if (/^\d+(?:\.\d+)?$/.test(raw)) {
      const sec = Number(raw);
      if (Number.isFinite(sec) && sec >= 0) {
        delayMs = Math.round(sec * 1000);
      }
    } else {
      const dateMs = Date.parse(raw);
      if (!Number.isNaN(dateMs)) {
        delayMs = Math.max(0, dateMs - Date.now());
      }
    }
  }
  return Math.min(Math.max(0, delayMs), maxCapMs);
}

function abortableDelay(ms: number, signal?: AbortSignal): Promise<void> {
  if (signal?.aborted) {
    return Promise.reject(signal.reason ?? new DOMException('Aborted', 'AbortError'));
  }
  return new Promise<void>((resolve, reject) => {
    const onAbort = (): void => {
      clearTimeout(timer);
      reject(signal?.reason ?? new DOMException('Aborted', 'AbortError'));
    };
    const timer = setTimeout(() => {
      signal?.removeEventListener('abort', onAbort);
      resolve();
    }, ms);
    signal?.addEventListener('abort', onAbort, { once: true });
  });
}

export class TokenBucketLimiter {
  private tokens: number;
  private lastRefillMs: number;
  private readonly maxPerSec: number;
  private queue: Promise<void> = Promise.resolve();

  constructor(maxPerSec = 8) {
    if (!Number.isFinite(maxPerSec) || maxPerSec <= 0 || maxPerSec > 10) {
      throw new RangeError('SEC EDGAR Fair Access limits requests to 0 < maxRequestsPerSecond <= 10.');
    }
    this.maxPerSec = maxPerSec;
    this.tokens = maxPerSec;
    this.lastRefillMs = Date.now();
  }

  acquire(signal?: AbortSignal): Promise<void> {
    if (signal?.aborted) {
      return Promise.reject(signal.reason ?? new DOMException('Aborted', 'AbortError'));
    }
    const next = this.queue.then(async () => {
      if (signal?.aborted) {
        throw signal.reason ?? new DOMException('Aborted', 'AbortError');
      }
      const now = Date.now();
      const elapsedSec = Math.max(0, (now - this.lastRefillMs) / 1000);
      this.tokens = Math.min(this.maxPerSec, this.tokens + elapsedSec * this.maxPerSec);
      this.lastRefillMs = Math.max(this.lastRefillMs, now);
      if (this.tokens < 1) {
        const waitMs = Math.ceil(((1 - this.tokens) / this.maxPerSec) * 1000);
        await abortableDelay(waitMs, signal);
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
  private readonly maxRetryDelayMs: number;
  private tickerMap: Map<string, TickerEntry> | null = null;

  constructor(options: EdgarClientOptions) {
    this.userAgent = validateSecUserAgent(options.userAgent);
    this.limiter = new TokenBucketLimiter(options.maxRequestsPerSecond ?? 8);
    this.fetchFn = options.fetchImpl ?? globalThis.fetch;
    const cap = options.maxRetryDelayMs ?? DEFAULT_MAX_RETRY_DELAY_MS;
    this.maxRetryDelayMs = Number.isFinite(cap) && cap >= 0 ? cap : DEFAULT_MAX_RETRY_DELAY_MS;
  }

  async getJson<T = unknown>(url: string, signal?: AbortSignal): Promise<T> {
    const text = await this.getText(url, 'application/json', signal);
    return JSON.parse(text) as T;
  }

  async getText(
    url: string,
    accept = 'application/xml, text/html, application/json, */*',
    signal?: AbortSignal,
  ): Promise<string> {
    let lastErr: Error | null = null;
    for (let attempt = 0; attempt < 3; attempt++) {
      await this.limiter.acquire(signal);
      const res = await this.fetchFn(url, {
        headers: {
          'User-Agent': this.userAgent,
          Accept: accept,
        },
        ...(signal ? { signal } : {}),
      });
      if (res.ok) {
        return await res.text();
      }
      if ((res.status === 429 || res.status === 503) && attempt < 2) {
        await res.body?.cancel().catch(() => {});
        const delayMs = parseCappedRetryAfterMs(res.headers.get('Retry-After'), attempt, this.maxRetryDelayMs);
        await abortableDelay(delayMs, signal);
        continue;
      }
      await res.body?.cancel().catch(() => {});
      lastErr = new Error(`SEC EDGAR HTTP ${res.status} for ${url}`);
      break;
    }
    throw lastErr ?? new Error(`Failed to fetch ${url}`);
  }

  async resolveCik(tickerOrCik: string | number, signal?: AbortSignal): Promise<string> {
    const s = String(tickerOrCik).trim();
    if (/^(CIK)?\d+$/i.test(s)) {
      return formatCik(s);
    }
    if (!this.tickerMap) {
      const raw = await this.getJson<Record<string, { cik_str?: number; ticker?: string; title?: string }>>(
        'https://www.sec.gov/files/company_tickers.json',
        signal,
      );
      this.tickerMap = new Map();
      if (raw && typeof raw === 'object') {
        for (const item of Object.values(raw)) {
          if (!item || typeof item.ticker !== 'string' || item.cik_str === undefined) continue;
          const upper = item.ticker.trim().toUpperCase();
          if (!upper) continue;
          this.tickerMap.set(upper, {
            cik: formatCik(item.cik_str),
            ticker: upper,
            title: item.title ?? '',
          });
        }
      }
    }
    const found = this.tickerMap.get(s.toUpperCase());
    if (!found) {
      throw new Error(`Unknown ticker '${tickerOrCik}' in SEC company_tickers.json`);
    }
    return found.cik;
  }

  async getRecentFilings(
    tickerOrCik: string | number,
    forms?: readonly string[],
    signal?: AbortSignal,
  ): Promise<FilingSummary[]> {
    const cik = await this.resolveCik(tickerOrCik, signal);
    const cikInt = String(Number(cik));
    const sub = await this.getJson<{
      filings?: {
        recent?: {
          accessionNumber?: string[];
          form?: string[];
          filingDate?: string[];
          reportDate?: string[];
          primaryDocument?: string[];
        };
      };
    }>(`https://data.sec.gov/submissions/CIK${cik}.json`, signal);

    const recent = sub?.filings?.recent;
    if (!recent || !Array.isArray(recent.accessionNumber)) return [];
    const allowed = forms ? new Set(forms.map((f) => f.toUpperCase())) : null;
    const out: FilingSummary[] = [];

    for (let i = 0; i < recent.accessionNumber.length; i++) {
      const form = recent.form?.[i] ?? '';
      if (allowed && !allowed.has(form.toUpperCase())) continue;
      const acc = recent.accessionNumber[i] ?? '';
      const accNoDash = acc.replace(/-/g, '');
      const doc = recent.primaryDocument?.[i] ?? '';
      out.push({
        accessionNumber: acc,
        form,
        filingDate: recent.filingDate?.[i] ?? '',
        reportDate: recent.reportDate?.[i] ?? '',
        primaryDocument: doc,
        documentUrl: `https://www.sec.gov/Archives/edgar/data/${cikInt}/${accNoDash}/${doc}`,
      });
    }
    return out;
  }

  async getCompanyFacts(tickerOrCik: string | number, signal?: AbortSignal): Promise<unknown> {
    const cik = await this.resolveCik(tickerOrCik, signal);
    return await this.getJson(`https://data.sec.gov/api/xbrl/companyfacts/CIK${cik}.json`, signal);
  }
}
