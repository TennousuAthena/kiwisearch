import { fingerprint } from './cache';
import { fetchContents } from './content';
import { resolveDecisionProvider } from './decision';
import { flagInjectedContents, judgeEnabled } from './judge';
import { overviewLanguage } from './language';
import { chatStreamHedged, llmUsable } from './llm';
import { llmApiFormat, resolveLlmSettings } from './llmProfiles';
import { buildCitations, buildSummaryMessages } from './summarize';
import { modeHasText, type Env, type FusedResult, type FusionConfig, type NewsSearchInfo, type PipelineEvent, type SearchMode, type SummaryPhase } from './types';

/** How a generation ended: `prompted` hands the text to the page's built-in model, so its outcome is not known here. */
export type SummaryOutcomeStatus = 'skipped' | 'done' | 'prompted' | 'error' | 'stopped';

const SUMMARY_CACHE_TTL_MS = 10 * 60_000;
const NEWS_SUMMARY_CACHE_TTL_MS = 60_000;

/** The results an overview is written from, in citation order. */
export function selectEvidence(results: FusedResult[], config: FusionConfig, reuse = false): FusedResult[] {
  const limit = reuse ? 32 : Math.max(1, Math.min(32, config.summary.maxSources));
  return results.filter((r) => !r.hidden && (r.snippet || r.content)).slice(0, limit);
}

/**
 * The page text for `top`, with the pages that try to instruct the model left out.
 * When a fast per-page System One decision model is active, each page's injection check starts
 * immediately when that page finishes downloading instead of waiting for the slowest fetch.
 */
export async function checkedContents(query: string, top: FusedResult[], config: FusionConfig, env: Env, signal?: AbortSignal): Promise<Map<string, string>> {
  const canCheck = judgeEnabled(config);
  const pipelinePerPage = canCheck && resolveDecisionProvider(config) === 'systemone';
  const checkedKeys = new Set<string>();
  const flagged = new Set<string>();
  const inflight: Promise<void>[] = [];

  const contents = await fetchContents(top, config, env, signal, pipelinePerPage ? {
    onPage(key, text) {
      checkedKeys.add(key);
      const task = flagInjectedContents(query, new Map([[key, text]]), config, env, signal)
        .then((bad) => { for (const k of bad) flagged.add(k); });
      inflight.push(task);
    },
  } : undefined);

  if (!canCheck || !contents.size) return contents;
  if (inflight.length) {
    await Promise.all(inflight);
    for (const key of flagged) contents.delete(key);
  }
  const unchecked = new Map<string, string>();
  for (const [key, text] of contents) if (!checkedKeys.has(key)) unchecked.set(key, text);
  if (unchecked.size) {
    for (const key of await flagInjectedContents(query, unchecked, config, env, signal)) contents.delete(key);
  }
  return contents;
}

function summaryCacheKey(
  query: string,
  top: FusedResult[],
  config: FusionConfig,
  env: Env,
  mode: SearchMode,
  excerptsOnly: boolean,
  news?: NewsSearchInfo,
): string {
  const llm = resolveLlmSettings(config.llm);
  const lang = overviewLanguage(config.summary, env.browserLanguage) ?? 'auto';
  const ev = fingerprint(top.map((r) => `${r.key}\t${r.title}\t${r.snippet.slice(0, 200)}`).join('\n'));
  const newsKey = news ? `${news.range}:${news.sort}` : '';
  const instr = config.summary.instructions ? fingerprint(config.summary.instructions) : '';
  return `sum|${mode}|${excerptsOnly ? 'early' : 'final'}|${newsKey}|${lang}|${llmApiFormat(llm.apiFormat)}|${llm.baseUrl}|${llm.model}|${instr}|${query.trim().toLowerCase()}|${ev}`;
}

/** Store a verified overview under the final evidence snapshot so a repeat search replays it in 0ms without re-running the LLM. */
export function rememberSummary(
  query: string,
  results: FusedResult[],
  config: FusionConfig,
  env: Env,
  mode: SearchMode,
  entry: { summary: string; citations: { n: number; url: string; title: string }[]; summaryAt: string },
  news?: NewsSearchInfo,
): void {
  if (!env.summaryCache || config.summary.provider !== 'api' || !entry.summary.trim()) return;
  const top = selectEvidence(results, config);
  if (!top.length || entry.citations.some(({ url }) => !top.some((result) => result.url === url))) return;
  const key = summaryCacheKey(query, top, config, env, mode, false, news);
  env.summaryCache.set(key, entry, mode === 'news' ? NEWS_SUMMARY_CACHE_TTL_MS : SUMMARY_CACHE_TTL_MS);
}

/** Generate from an existing result snapshot: no source search, ranking or intent request. */
export async function summarizeSnapshot(
  query: string, results: FusedResult[], config: FusionConfig, env: Env,
  options: {
    mode: SearchMode; news?: NewsSearchInfo; signal?: AbortSignal; summarySignal?: AbortSignal;
    /** A retry uses the already fetched/checked evidence, including its original timestamp. */
    reuse?: boolean; summaryAt?: string;
    /** Write from the search excerpts alone: no page reads, so no injection check is needed (the early overview). */
    excerptsOnly?: boolean;
    /** Bypass the summary cache (explicit refresh or regeneration). */
    skipCache?: boolean;
    /** The page text of `selectEvidence(results)`, being read already (`checkedContents`); if it failed, the pages are read here. */
    prepared?: Promise<Map<string, string>>;
    /** Ask the model not to think first, or keep its default behavior. */
    thinking?: 'off' | 'default';
    /** Set on every summary event; an overview written without one is the final one. */
    phase?: SummaryPhase;
    onEvent?: (event: PipelineEvent) => void;
    onSnapshot?: (results: FusedResult[], summaryAt: string) => void;
  },
) {
  const top = structuredClone(selectEvidence(results, config, options.reuse));
  const citations = buildCitations(top);
  const summaryAt = options.reuse && options.summaryAt ? options.summaryAt : new Date().toISOString();
  const outcome = { citations, summaryAt, results: top, summary: undefined as string | undefined, status: 'skipped' as SummaryOutcomeStatus };
  if (!modeHasText(options.mode) || !top.length || (config.summary.provider !== 'chrome-builtin' && !llmUsable(config.llm))) return { ...outcome, citations: [] };
  if (options.excerptsOnly) for (const result of top) delete result.content;
  const signals = [options.signal, options.summarySignal].filter((s): s is AbortSignal => !!s);
  const signal = signals.length ? AbortSignal.any(signals) : undefined;
  const send = options.onEvent ?? (() => {});
  const emit = options.phase ? (event: PipelineEvent) => send({ ...event, phase: options.phase } as PipelineEvent) : send;

  // Instant replay on repeat queries with identical evidence (never bypassed on explicit refresh/retry).
  const cacheKey = config.summary.provider === 'api' && env.summaryCache && !options.skipCache && !options.reuse
    ? summaryCacheKey(query, top, config, env, options.mode, !!options.excerptsOnly, options.news)
    : undefined;
  if (cacheKey) {
    const cached = env.summaryCache!.get(cacheKey);
    if (cached) {
      emit({ type: 'summary_start', citations: cached.citations });
      options.onSnapshot?.(top, cached.summaryAt);
      emit({ type: 'summary_delta', text: cached.summary });
      emit({ type: 'summary_done', text: cached.summary });
      return { citations: cached.citations, summaryAt: cached.summaryAt, results: top, summary: cached.summary, status: 'done' as SummaryOutcomeStatus };
    }
  }

  let checked = !!options.reuse || !!options.excerptsOnly;
  const excerptSnapshot = () => top.map(({ content: _content, ...result }) => result);
  // Establish the selected source order before any network activity.
  emit({ type: 'summary_start', citations });
  options.onSnapshot?.(checked ? top : excerptSnapshot(), summaryAt);
  try {
    signal?.throwIfAborted();
    const contents = options.reuse
      ? new Map(top.filter((r) => r.content).map((r) => [r.key, r.content!]))
      : options.excerptsOnly ? new Map<string, string>()
      : (await options.prepared?.catch(() => undefined)) ?? await checkedContents(query, top, config, env, signal);
    signal?.throwIfAborted();
    // Store only the checked text. A rejected original `content` must not reappear on retry.
    for (const result of top) {
      delete result.content;
      if (contents.has(result.key)) result.content = contents.get(result.key);
    }
    checked = true;
    options.onSnapshot?.(top, summaryAt);
    const messages = buildSummaryMessages(query, top, contents, config.summary.instructions, new Date(summaryAt), options.mode,
      overviewLanguage(config.summary, env.browserLanguage), options.news);
    if (config.summary.provider === 'chrome-builtin') {
      emit({ type: 'summary_prompt', citations, messages });
      outcome.status = 'prompted';
    } else {
      const thinkingPref = options.thinking ?? config.summary.thinking ?? 'off';
      let text = '';
      const stream = chatStreamHedged(env.fetch, config.llm, messages, {
        signal,
        hedgeAfterMs: config.summary.hedgeMs,
        ...(thinkingPref === 'off' ? { thinking: 'off' as const } : {}),
      });
      for await (const delta of stream) {
        signal?.throwIfAborted();
        text += delta;
        emit({ type: 'summary_delta', text: delta });
      }
      outcome.summary = text;
      outcome.status = 'done';
      if (cacheKey && text.trim()) {
        env.summaryCache!.set(cacheKey, { summary: text, citations, summaryAt }, options.mode === 'news' ? NEWS_SUMMARY_CACHE_TTL_MS : SUMMARY_CACHE_TTL_MS);
      }
      emit({ type: 'summary_done', text });
    }
  } catch (error) {
    // A cancellation or failed check must not turn unchecked source text into reusable evidence.
    if (!checked) for (const result of top) delete result.content;
    if (options.signal?.aborted) throw error;
    if (options.summarySignal?.aborted) {
      outcome.status = 'stopped';
      emit({ type: 'summary_stopped' });
    } else {
      outcome.status = 'error';
      emit({ type: 'summary_error', error: error instanceof Error ? error.message : String(error) });
    }
  }
  return outcome;
}
