import type { SearchHit, SourceCache, ValueCache } from './types';

/** Fast deterministic non-cryptographic fingerprint (FNV-1a 64-bit hex) for compact cache keys. */
export function fingerprint(input: string): string {
  let lo = 0x84222325;
  let hi = 0xcbf29ce4;
  for (let i = 0; i < input.length; i++) {
    const code = input.charCodeAt(i);
    lo ^= code & 0xff;
    // 64-bit FNV prime 0x100000001b3 split across 32-bit halves
    const tLo = Math.imul(lo, 0x000001b3);
    const tHi = Math.imul(hi, 0x000001b3) + Math.imul(lo, 0x00000100) + ((lo >>> 16) * 0x01b3 >>> 16);
    lo = tLo >>> 0;
    hi = (tHi ^ (code >>> 8)) >>> 0;
  }
  return `${hi.toString(16).padStart(8, '0')}${lo.toString(16).padStart(8, '0')}`;
}

/** In-memory LRU TTL cache; evicts the least-recently-used entry once `max` is reached. */
export function createValueCache<V>(
  ttlMs = 5 * 60_000,
  max = 200,
  now: () => number = Date.now,
  clone: (value: V) => V = structuredClone,
): ValueCache<V> {
  const entries = new Map<string, { at: number; ttlMs: number; value: V }>();
  return {
    get(key) {
      const entry = entries.get(key);
      if (!entry) return undefined;
      if (now() - entry.at >= entry.ttlMs) {
        entries.delete(key);
        return undefined;
      }
      // Refresh LRU position on hit.
      entries.delete(key);
      entries.set(key, entry);
      return clone(entry.value);
    },
    set(key, value, entryTtlMs = ttlMs) {
      entries.delete(key);
      entries.set(key, { at: now(), ttlMs: entryTtlMs, value: clone(value) });
      if (entries.size > max) entries.delete(entries.keys().next().value as string);
    },
  };
}

/** In-memory TTL cache; the oldest entry goes first once `max` is reached. */
export function createSourceCache(ttlMs = 5 * 60_000, max = 200, now: () => number = Date.now): SourceCache {
  return createValueCache<SearchHit[]>(ttlMs, max, now);
}
