import type { PipelineEvent, SourceId } from '@kiwi-search/core';
import { browser } from 'wxt/browser';
import { healthFromEvent, type SourceHealth, type SourceHealthMap } from './sourceHealth';

const KEY = 'sourceStatus';
const FLUSH_DELAY_MS = 200;

export async function loadSourceStatus(): Promise<SourceHealthMap> {
  const stored = (await browser.storage.local.get(KEY))[KEY];
  return stored && typeof stored === 'object' ? (stored as SourceHealthMap) : {};
}

/** Read-modify-write through one chain with burst coalescing so 6–10 sources finishing together only write storage once. */
let tail: Promise<void> = Promise.resolve();
let pending: Partial<Record<SourceId, SourceHealth>> = {};
let flushTimer: ReturnType<typeof setTimeout> | undefined;

function flushPending(): void {
  flushTimer = undefined;
  const batch = pending;
  const keys = Object.keys(batch) as SourceId[];
  if (!keys.length) return;
  pending = {};
  tail = tail
    .then(async () => {
      const map = await loadSourceStatus();
      for (const source of keys) map[source] = batch[source]!;
      await browser.storage.local.set({ [KEY]: map });
    })
    .catch(() => {});
}

/** Remember what a pipeline event says about its source. Cheap and never throws: it must not get in a search's way. */
export function recordSourceStatus(event: PipelineEvent): void {
  const update = healthFromEvent(event);
  if (!update) return;
  pending[update.source] = update.health;
  if (!flushTimer) flushTimer = setTimeout(flushPending, FLUSH_DELAY_MS);
}

/** Calls `onChange` whenever a search records something; returns the unsubscribe. */
export function watchSourceStatus(onChange: (map: SourceHealthMap) => void): () => void {
  const listener = (changes: Record<string, { newValue?: unknown }>, area: string) => {
    if (area === 'local' && changes[KEY]) onChange((changes[KEY].newValue as SourceHealthMap | undefined) ?? {});
  };
  browser.storage.onChanged.addListener(listener);
  return () => browser.storage.onChanged.removeListener(listener);
}
