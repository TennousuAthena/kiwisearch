import { browser } from 'wxt/browser';
import { fetchSiteIcon, fetchableHost, imageDataUrl } from './favicon';

/**
 * Where the new-tab page gets site icons (see `favicon.ts` for why Chrome's own API is not enough on its own).
 * Order: the icon the browser already has, then the site's own icon, then none (the page draws a letter).
 * Answers are cached in `storage.local`, one key per host, so a repeated search asks no site again.
 */

interface Entry {
  src: string | null;
  at: number;
}

const PREFIX = 'favicon:';
const HIT_TTL_MS = 7 * 24 * 3600_000;
/** A miss is kept for a short while only: it may have been a flaky connection. */
const MISS_TTL_MS = 6 * 3600_000;
const MAX_ENTRIES = 500;
const KEEP_ENTRIES = 400;
const MAX_PARALLEL = 4;
const PRUNE_EVERY = 40;

const pending = new Map<string, Promise<string | null>>();
/** In-memory LRU mirror of recent favicon hits/misses to skip `storage.local.get` IPC on repeated searches. */
const memory = new Map<string, Entry>();
/** Tracks known storage keys & timestamps so pruning avoids reading megabytes of blocklists with `storage.local.get(null)` when already indexed. */
const knownAt = new Map<string, number>();
let indexed = false;
let running = 0;
const waiting: (() => void)[] = [];
let writes = 0;

function isFresh(entry: Entry, now = Date.now()): boolean {
  return now - entry.at < (entry.src ? HIT_TTL_MS : MISS_TTL_MS);
}

function memoSet(host: string, entry: Entry): void {
  memory.delete(host);
  memory.set(host, entry);
  if (memory.size > MAX_ENTRIES) memory.delete(memory.keys().next().value as string);
}

/** At most `MAX_PARALLEL` site requests at once: a results page can ask for twenty hosts in the same moment. */
async function limited<T>(work: () => Promise<T>): Promise<T> {
  if (running >= MAX_PARALLEL) await new Promise<void>((resolve) => waiting.push(resolve));
  else running++;
  try {
    return await work();
  } finally {
    const next = waiting.shift();
    if (next) next();
    else running--;
  }
}

function faviconApi(pageUrl: string): string {
  // `getURL` only accepts the extension's own pages as typed paths; `_favicon` is a built-in endpoint on the same origin.
  const url = new URL(browser.runtime.getURL('/app.html'));
  url.pathname = '/_favicon/';
  url.searchParams.set('pageUrl', pageUrl);
  url.searchParams.set('size', '64');
  return url.href;
}

async function apiBytes(pageUrl: string): Promise<Uint8Array | null> {
  const response = await fetch(faviconApi(pageUrl));
  return response.ok ? new Uint8Array(await response.arrayBuffer()) : null;
}

/** What the API answers for a page the browser has never seen: the same placeholder for every such page. */
let placeholder: Promise<Uint8Array | null> | undefined;

function sameBytes(a: Uint8Array, b: Uint8Array): boolean {
  return a.length === b.length && a.every((byte, index) => byte === b[index]);
}

/** The icon the browser itself holds for this site (visited or bookmarked), if any. Free, and sends nothing anywhere. */
async function browserIcon(host: string): Promise<string | null> {
  if (import.meta.env.FIREFOX) return null;
  try {
    placeholder ??= apiBytes('https://kiwi-placeholder.invalid/').catch(() => null);
    const [icon, none] = await Promise.all([apiBytes(`https://${host}/`), placeholder]);
    if (!icon?.length || (none && sameBytes(icon, none))) return null;
    return imageDataUrl(icon);
  } catch {
    return null;
  }
}

async function remember(host: string, key: string, entry: Entry): Promise<void> {
  memoSet(host, entry);
  knownAt.set(key, entry.at);
  await browser.storage.local.set({ [key]: entry });
  if (++writes % PRUNE_EVERY !== 0) return;
  if (!indexed) {
    const all = (await browser.storage.local.get(null)) as Record<string, unknown>;
    for (const [name, value] of Object.entries(all)) {
      if (name.startsWith(PREFIX) && value && typeof value === 'object') {
        knownAt.set(name, (value as Entry).at ?? 0);
      }
    }
    indexed = true;
  }
  if (knownAt.size <= MAX_ENTRIES) return;
  const keys = [...knownAt.entries()].sort((a, b) => a[1] - b[1]).map(([name]) => name);
  const drop = keys.slice(0, keys.length - KEEP_ENTRIES);
  for (const name of drop) {
    knownAt.delete(name);
    memory.delete(name.slice(PREFIX.length));
  }
  await browser.storage.local.remove(drop);
}

async function resolveHost(host: string): Promise<string | null> {
  const cached = memory.get(host);
  if (cached && isFresh(cached)) return cached.src;
  const key = PREFIX + host;
  const saved = ((await browser.storage.local.get(key)) as Record<string, Entry | undefined>)[key];
  if (saved && isFresh(saved)) {
    memoSet(host, saved);
    knownAt.set(key, saved.at);
    return saved.src;
  }
  const src = (await browserIcon(host)) ?? (await limited(() => fetchSiteIcon(host)));
  await remember(host, key, { src, at: Date.now() }).catch(() => {});
  return src;
}

export function faviconFor(rawHost: string): Promise<string | null> {
  const host = rawHost.trim().toLowerCase();
  if (!fetchableHost(host)) return Promise.resolve(null);
  let request = pending.get(host);
  if (!request) {
    request = resolveHost(host).finally(() => pending.delete(host));
    pending.set(host, request);
  }
  return request;
}

export async function handleFaviconMessage(message: unknown): Promise<{ src: string | null }> {
  const host = (message as { host?: unknown }).host;
  return { src: typeof host === 'string' ? await faviconFor(host) : null };
}
