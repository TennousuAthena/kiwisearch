import { fetchText } from './http';
import { htmlToText } from './text';
import { isGoogleGotoUrl } from './engines/google';
import type { Env, FusedResult, FusionConfig } from './types';

const CONTENT_FETCH_DEADLINE_MS = 4500;
const PER_PAGE_TIMEOUT_MS = 3000;
/** Once a quorum of pages has returned text, wait only this long for slow stragglers before proceeding. */
const QUORUM_GRACE_MS = 600;
/** Cap streamed HTML bytes so a multi-megabyte page never stalls downloading or parsing. */
const MAX_RESPONSE_BYTES = 192 * 1024;
const CONTENT_CACHE_TTL_MS = 10 * 60_000;
/** Pages a plain fetch cannot use (a login wall, or Sogou's redirect interstitial), so the result's own excerpt is used. */
const LOGIN_ONLY_HOST = /(^|\.)(zhihu|xiaohongshu|rednote|sogou)\.com$/;

function isLoginOnly(url: string): boolean {
  try {
    return LOGIN_ONLY_HOST.test(new URL(url).hostname);
  } catch {
    return false;
  }
}

async function readBoundedText(res: Response, maxBytes: number): Promise<string> {
  if (!res.body) return res.text();
  const reader = res.body.getReader();
  const decoder = new TextDecoder();
  let total = 0;
  let out = '';
  try {
    for (;;) {
      const { done, value } = await reader.read();
      if (done) {
        out += decoder.decode();
        break;
      }
      const remaining = maxBytes - total;
      if (value.byteLength >= remaining) {
        out += decoder.decode(value.subarray(0, remaining), { stream: false });
        void reader.cancel().catch(() => {});
        break;
      }
      total += value.byteLength;
      out += decoder.decode(value, { stream: true });
    }
  } finally {
    reader.releaseLock();
  }
  return out;
}

export interface FetchContentsOptions {
  /** Called immediately when an individual page's text is ready, so downstream checks can overlap with slower fetches. */
  onPage?: (key: string, text: string) => void;
}

/** Fill in page text for results that don't already carry content. */
export async function fetchContents(
  results: FusedResult[],
  config: FusionConfig,
  env: Env,
  signal?: AbortSignal,
  opts: FetchContentsOptions = {},
): Promise<Map<string, string>> {
  const { contentFetcher, maxCharsPerSource, jinaApiKey } = config.summary;
  const out = new Map<string, string>();
  const overall = new AbortController();
  const abortOverall = () => overall.abort(signal?.reason);
  signal?.addEventListener('abort', abortOverall, { once: true });
  if (signal?.aborted) abortOverall();
  let resolveAborted!: () => void;
  const aborted = new Promise<void>((resolve) => {
    resolveAborted = resolve;
  });
  const onAbort = () => resolveAborted();
  overall.signal.addEventListener('abort', onAbort, { once: true });
  if (overall.signal.aborted) onAbort();
  const deadline = setTimeout(
    () => overall.abort(new Error('content fetch deadline exceeded')),
    CONTENT_FETCH_DEADLINE_MS,
  );
  // Count how many pages actually need a network fetch so we can exit early once a quorum succeeds.
  let networkTargets = 0;
  for (const r of results) {
    if (isGoogleGotoUrl(r.url) || isLoginOnly(r.url)) continue;
    if (r.content && r.content.length > 400) continue;
    if (contentFetcher === 'none') continue;
    const ck = env.contentCache ? `${contentFetcher}|${maxCharsPerSource}|${r.url}` : undefined;
    if (ck && env.contentCache!.get(ck)) continue;
    networkTargets++;
  }
  const quorum = networkTargets >= 3 ? Math.min(4, Math.ceil(networkTargets * 0.6)) : networkTargets;
  let fetchedCount = 0;
  let quorumTimer: ReturnType<typeof setTimeout> | undefined;
  const recordText = (key: string, text: string, fromNetwork: boolean) => {
    out.set(key, text);
    opts.onPage?.(key, text);
    if (fromNetwork && networkTargets >= 3) {
      fetchedCount++;
      if (fetchedCount >= quorum && !quorumTimer && !overall.signal.aborted) {
        quorumTimer = setTimeout(() => overall.abort(new Error('content fetch quorum reached')), QUORUM_GRACE_MS);
      }
    }
  };

  const tasks = results.map(async (r) => {
    if (overall.signal.aborted || isGoogleGotoUrl(r.url) || isLoginOnly(r.url)) return;
    if (r.content && r.content.length > 400) {
      recordText(r.key, r.content.slice(0, maxCharsPerSource), false);
      return;
    }
    if (contentFetcher === 'none') return;
    const cacheKey = env.contentCache ? `${contentFetcher}|${maxCharsPerSource}|${r.url}` : undefined;
    const cached = cacheKey ? env.contentCache!.get(cacheKey) : undefined;
    if (cached) {
      recordText(r.key, cached, false);
      return;
    }
    const ctrl = new AbortController();
    const abort = () => ctrl.abort(overall.signal.reason);
    overall.signal.addEventListener('abort', abort, { once: true });
    if (overall.signal.aborted) abort();
    const timer = setTimeout(() => ctrl.abort(), PER_PAGE_TIMEOUT_MS);
    try {
      let text: string;
      if (contentFetcher === 'jina') {
        text = await fetchText(env.fetch, `https://r.jina.ai/${r.url}`, {
          signal: ctrl.signal,
          headers: { Accept: 'text/plain', 'X-Retain-Images': 'none', ...(jinaApiKey ? { Authorization: `Bearer ${jinaApiKey}` } : {}) },
        });
      } else {
        const res = await env.fetch(r.url, { signal: ctrl.signal, headers: { Accept: 'text/html,application/xhtml+xml' } });
        const type = res.headers.get('content-type') ?? '';
        if (!res.ok || !/html|text\/plain/.test(type)) return;
        const body = await readBoundedText(res, MAX_RESPONSE_BYTES);
        text = type.includes('html') ? htmlToText(body, maxCharsPerSource).text : body;
      }
      const trimmed = text.trim();
      if (!overall.signal.aborted && trimmed.length > 100) {
        const clipped = trimmed.slice(0, maxCharsPerSource);
        if (cacheKey) env.contentCache!.set(cacheKey, clipped, CONTENT_CACHE_TTL_MS);
        recordText(r.key, clipped, true);
      }
    } catch {
      /* fall back to snippet */
    } finally {
      clearTimeout(timer);
      overall.signal.removeEventListener('abort', abort);
    }
  });
  try {
    await Promise.race([Promise.all(tasks), aborted]);
  } finally {
    clearTimeout(deadline);
    clearTimeout(quorumTimer);
    signal?.removeEventListener('abort', abortOverall);
    overall.signal.removeEventListener('abort', onAbort);
  }
  return out;
}
