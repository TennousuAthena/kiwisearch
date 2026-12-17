import { useEffect, useRef, useState } from 'react';
import { promptWithBuiltinModel } from './builtinModel';
import { useKiwiHost } from './hostContext';
import { createSearchSessionController } from './searchSessionController';
import type { SearchState } from './searchState';

/** Coalesce streaming deltas into animation frames (~16–32ms), with a timer fallback when the tab is hidden. */
function scheduleStreamingFrame(flush: () => void): () => void {
  let done = false;
  let rafId: number | undefined;
  const run = () => {
    if (done) return;
    done = true;
    if (rafId !== undefined && typeof cancelAnimationFrame === 'function') cancelAnimationFrame(rafId);
    clearTimeout(timerId);
    flush();
  };
  const timerId = setTimeout(run, 32);
  if (typeof requestAnimationFrame === 'function') rafId = requestAnimationFrame(run);
  return () => {
    done = true;
    if (rafId !== undefined && typeof cancelAnimationFrame === 'function') cancelAnimationFrame(rafId);
    clearTimeout(timerId);
  };
}

/** React subscribes to a port controller whose cancellation and ordering are tested independently. */
export function useSearchSession() {
  const host = useKiwiHost();
  const [state, setState] = useState<SearchState | null>(null);
  const controllerRef = useRef<ReturnType<typeof createSearchSessionController> | null>(null);
  if (!controllerRef.current) controllerRef.current = createSearchSessionController({
    connect: (name) => host.connect(name), prompt: promptWithBuiltinModel, onChange: setState, scheduleFrame: scheduleStreamingFrame,
  });
  const controller = controllerRef.current;
  useEffect(() => () => controller.dispose(), [controller]);
  return { state, search: controller.search, reset: controller.reset, stop: controller.stop,
    restore: controller.restore, summarize: controller.summarize, stopSummary: controller.stopSummary };
}
