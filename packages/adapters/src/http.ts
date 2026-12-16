import type { IsoTime } from "@lookthrough/schema";

export type FetchLike = (
  url: string,
  init?: { headers?: Record<string, string>; signal?: AbortSignal; method?: "GET" | "POST"; body?: string },
) => Promise<{
  ok: boolean;
  status: number;
  json: () => Promise<unknown>;
}>;

export type HttpResult<T = unknown> = { body: T; url: string; fetchedAt: IsoTime };

export type HttpClient = {
  getJson: <T = unknown>(url: string) => Promise<HttpResult<T>>;
  /** JSON POST (GraphQL); recorded and replayed under the key `${url} ${body}` */
  postJson: <T = unknown>(url: string, body: unknown) => Promise<HttpResult<T>>;
};

/** Key of a recorded HTTP answer: the URL for GET, `${url} ${body}` for POST. */
export const httpKey = (url: string, body?: string): string => (body === undefined ? url : `${url} ${body}`);

export type HttpOptions = {
  fetch?: FetchLike;
  retries?: number;
  backoffMs?: number;
  timeoutMs?: number;
  now?: () => Date;
  /** called with every successful response (recording of contract-test fixtures) */
  onResponse?: (url: string, body: unknown) => void;
};

export class HttpError extends Error {
  readonly status: number;
  constructor(url: string, status: number) {
    super(`HTTP ${status} from ${new URL(url).host}`);
    this.name = "HttpError";
    this.status = status;
  }
}

const sleep = (ms: number) => new Promise((r) => setTimeout(r, ms));
export const isoNow = (d: Date): IsoTime => `${d.toISOString().slice(0, 19)}Z`;

/** JSON-over-HTTP with retries on network errors, 429 and 5xx; 4xx fail fast. */
export function createHttpClient(opts: HttpOptions = {}): HttpClient {
  const doFetch = opts.fetch ?? (globalThis.fetch as unknown as FetchLike);
  const retries = opts.retries ?? 3;
  const backoff = opts.backoffMs ?? 500;
  const timeout = opts.timeoutMs ?? 20_000;
  const now = opts.now ?? (() => new Date());
  const request = async <T>(url: string, body?: string): Promise<HttpResult<T>> => {
    let last: unknown;
    for (let attempt = 0; attempt <= retries; attempt++) {
      if (attempt > 0) await sleep(backoff * 2 ** (attempt - 1));
      try {
        const headers: Record<string, string> = { accept: "application/json", "user-agent": "lookthrough" };
        if (body !== undefined) headers["content-type"] = "application/json";
        const res = await doFetch(url, {
          headers,
          signal: AbortSignal.timeout(timeout),
          ...(body !== undefined ? { method: "POST" as const, body } : {}),
        });
        if (!res.ok) {
          last = new HttpError(url, res.status);
          if (res.status === 429 || res.status >= 500) continue;
          throw last;
        }
        const json = (await res.json()) as T;
        opts.onResponse?.(httpKey(url, body), json);
        return { body: json, url, fetchedAt: isoNow(now()) };
      } catch (e) {
        if (e instanceof HttpError && e.status < 500 && e.status !== 429) throw e;
        last = e;
      }
    }
    throw last instanceof Error ? last : new Error(String(last));
  };
  return {
    getJson: <T>(url: string) => request<T>(url),
    postJson: <T>(url: string, body: unknown) => request<T>(url, JSON.stringify(body)),
  };
}

/** A fetch that answers from recorded bodies keyed by URL; unknown URLs give 404. */
export function replayFetch(recorded: Record<string, unknown>): FetchLike {
  return async (url, init) => {
    const key = httpKey(url, init?.body);
    const has = Object.hasOwn(recorded, key);
    return { ok: has, status: has ? 200 : 404, json: async () => recorded[key] };
  };
}
