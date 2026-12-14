import { HttpError } from './http';
import { assertLlmRequestOrigin, llmAuthHeaders, llmEndpoint } from './llmEndpoints';
import { llmRequestBody, llmResponseText, llmStreamHasActivity, THINKING_OFF_BY_FORMAT } from './llmFormats';
import { llmApiFormat, resolveLlmSettings } from './llmProfiles';
import { isLocalUrl } from './url';
import type { FetchLike, LlmSettings } from './types';

export interface ChatMessage {
  role: 'system' | 'user' | 'assistant';
  content: string;
}

export class InvalidLlmResponseError extends Error {}

export function llmConfigured(settings: LlmSettings | undefined): boolean {
  if (settings) settings = resolveLlmSettings(settings);
  return !!settings?.baseUrl && !!settings.model;
}

/** Callable as configured: needs a key unless it points at a local server such as Ollama. */
export function llmUsable(settings: LlmSettings | undefined): boolean {
  if (settings) settings = resolveLlmSettings(settings);
  if (!settings || !llmConfigured(settings)) return false;
  return !!settings.apiKey || isLocalUrl(settings.baseUrl);
}

/**
 * Ways to ask a chat-completions model not to think before it answers, strongest first. Providers differ: some gateways take
 * `reasoning_effort: 'none'` (and ignore `thinking`), DeepSeek's own API takes `thinking: {type: 'disabled'}`, and one that knows
 * neither either ignores the fields or answers 400/422, which moves the request one step down.
 */
export const THINKING_OFF: Record<string, unknown>[] = THINKING_OFF_BY_FORMAT['chat-completions'];

/** Which step of `THINKING_OFF_BY_FORMAT[format]` an endpoint, format and model accepted, for as long as the worker lives. */
const streamQuirks = new Map<string, number>();

/** Forget what the endpoints taught us. Only tests need it. */
export function forgetStreamQuirks(): void {
  streamQuirks.clear();
}

const JSON_MODE_REFUSAL = /response_format|json_object|responseMimeType/i;

export async function chat(
  fetch: FetchLike,
  settings: LlmSettings,
  messages: ChatMessage[],
  opts: { signal?: AbortSignal; temperature?: number; json?: boolean; thinking?: 'off' } = {},
): Promise<string> {
  settings = resolveLlmSettings(settings);
  const format = llmApiFormat(settings.apiFormat);
  const url = llmEndpoint(settings.baseUrl, format, settings.model, false);
  const disableThinking = opts.thinking === 'off';
  const ladder = disableThinking ? THINKING_OFF_BY_FORMAT[format] : [{}];
  const last = ladder.length - 1;
  const quirkKey = `${format}\n${settings.baseUrl}\n${settings.model}`;
  let rung = disableThinking ? Math.min(streamQuirks.get(quirkKey) ?? 0, last) : 0;
  let res: Response;
  for (;;) {
    assertLlmRequestOrigin(settings.baseUrl, url);
    res = await fetch(url, {
      method: 'POST',
      headers: { 'Content-Type': 'application/json', ...llmAuthHeaders(settings.apiKey, format) },
      body: JSON.stringify(llmRequestBody(format, settings.model, messages, { stream: false, temperature: opts.temperature ?? 0, json: opts.json, extra: ladder[rung] })),
      redirect: 'error',
      signal: opts.signal,
    });
    if (res.ok) break;
    const text = (await res.text()).slice(0, 300);
    if (![400, 422].includes(res.status) || rung >= last || opts.signal?.aborted || (opts.json && JSON_MODE_REFUSAL.test(text))) {
      throw new HttpError(res.status, `LLM HTTP ${res.status}: ${text}`);
    }
    rung++;
  }
  if (disableThinking) streamQuirks.set(quirkKey, rung);
  const data: unknown = await res.json().catch((error: unknown) => {
    if (error instanceof SyntaxError) throw new InvalidLlmResponseError('LLM response is not valid JSON', { cause: error });
    throw error;
  });
  return llmResponseText(format, data, false);
}

export interface StreamOptions {
  signal?: AbortSignal;
  temperature?: number;
  /** Ask the model not to think first (see `THINKING_OFF_BY_FORMAT`). */
  thinking?: 'off';
  /** Called when the server sends a real generation event (text or reasoning delta): the request is under way (see `chatStreamHedged`). */
  onActivity?: () => void;
}

/** Streams a model response, yielding text deltas. */
export async function* chatStream(
  fetch: FetchLike,
  settings: LlmSettings,
  messages: ChatMessage[],
  opts: StreamOptions = {},
): AsyncGenerator<string> {
  settings = resolveLlmSettings(settings);
  const format = llmApiFormat(settings.apiFormat);
  const disableThinking = opts.thinking === 'off';
  const ladder = disableThinking ? THINKING_OFF_BY_FORMAT[format] : [{}];
  const last = ladder.length - 1;
  const quirkKey = `${format}\n${settings.baseUrl}\n${settings.model}`;
  let rung = disableThinking ? Math.min(streamQuirks.get(quirkKey) ?? 0, last) : 0;
  let res: Response;
  const url = llmEndpoint(settings.baseUrl, format, settings.model, true);
  for (;;) {
    assertLlmRequestOrigin(settings.baseUrl, url);
    res = await fetch(url, {
      method: 'POST',
      headers: {
        'Content-Type': 'application/json',
        Accept: 'text/event-stream',
        ...llmAuthHeaders(settings.apiKey, format),
      },
      body: JSON.stringify(llmRequestBody(format, settings.model, messages, { stream: true, temperature: opts.temperature ?? 0.3, extra: ladder[rung] })),
      redirect: 'error',
      signal: opts.signal,
    });
    if (res.ok && res.body) break;
    // A refusal of the thinking switch moves one step down; any other failure is the caller's.
    if (![400, 422].includes(res.status) || rung >= last || opts.signal?.aborted) throw new HttpError(res.status, `LLM HTTP ${res.status}: ${(await res.text()).slice(0, 300)}`);
    await res.body?.cancel().catch(() => {});
    rung++;
  }
  if (disableThinking) streamQuirks.set(quirkKey, rung);
  const reader = res.body.getReader();
  const decoder = new TextDecoder();
  let buf = '';
  const parseLine = (line: string): { done?: boolean; delta?: string; active?: boolean } => {
    const trimmed = line.trim();
    if (!trimmed.startsWith('data:')) return {};
    const payload = trimmed.slice(5).trim();
    if (payload === '[DONE]') return { done: true };
    let json: unknown;
    try { json = JSON.parse(payload); } catch { return {}; }
    const delta = llmResponseText(format, json, true);
    return { delta, active: llmStreamHasActivity(format, json, delta) };
  };
  for (;;) {
    const { done, value } = await reader.read();
    if (done) {
      buf += decoder.decode();
      break;
    }
    buf += decoder.decode(value, { stream: true });
    let idx: number;
    while ((idx = buf.indexOf('\n')) >= 0) {
      const line = buf.slice(0, idx);
      buf = buf.slice(idx + 1);
      const event = parseLine(line);
      if (event.active) opts.onActivity?.();
      if (event.done) return;
      if (event.delta) yield event.delta;
    }
  }
  const finalEvent = parseLine(buf);
  if (finalEvent.active) opts.onActivity?.();
  if (finalEvent.delta) yield finalEvent.delta;
}

/**
 * `chatStream`, with a second identical request when the first has sent nothing at all `hedgeAfterMs` after it started: a slow
 * answer from a shared gateway is usually that one request waiting, not the model working (measured on the overview model: the
 * same tiny prompt took 1.2 to 33 s to its first byte), so the next request often beats it. Whichever sends an event first
 * (reasoning counts, so a model that is thinking is not hedged; empty keepalive chunks do not count) is used from then on and the other is aborted; their text is
 * never mixed. A request that fails before the hedge starts fails the call, as without hedging; once both are in flight, one
 * failing leaves the other. Never for a server on this machine, where a slow start is the model reading the prompt and a second
 * copy would only queue behind it. `hedgeAfterMs` 0 is plain `chatStream`.
 */
export async function* chatStreamHedged(
  fetch: FetchLike,
  settings: LlmSettings,
  messages: ChatMessage[],
  opts: StreamOptions & { hedgeAfterMs?: number } = {},
): AsyncGenerator<string> {
  settings = resolveLlmSettings(settings);
  const { hedgeAfterMs, ...streamOpts } = opts;
  if (!hedgeAfterMs || hedgeAfterMs <= 0 || isLocalUrl(settings.baseUrl)) {
    yield* chatStream(fetch, settings, messages, streamOpts);
    return;
  }
  interface Attempt {
    abort: AbortController;
    iter: AsyncGenerator<string>;
    /** The first read: settles with the first text, the end of the stream, or its failure. */
    first: Promise<IteratorResult<string>>;
    /** Resolves when the server sends its first real event. */
    started: Promise<void>;
  }
  const attempts: Attempt[] = [];
  const launch = (): Attempt => {
    const abort = new AbortController();
    const signal = streamOpts.signal ? AbortSignal.any([streamOpts.signal, abort.signal]) : abort.signal;
    let mark!: () => void;
    const started = new Promise<void>((resolve) => {
      mark = resolve;
    });
    const iter = chatStream(fetch, settings, messages, { ...streamOpts, signal, onActivity: mark });
    const first = iter.next();
    first.catch(() => {}); // a loser's failure is nobody's to handle
    const attempt = { abort, iter, first, started };
    attempts.push(attempt);
    return attempt;
  };
  /** `ok` once the request is under way (an event, or a first read that did not fail), `failed` if it failed before. */
  const outcome = (a: Attempt) => Promise.race([a.started.then(() => 'ok' as const), a.first.then(() => 'ok' as const, () => 'failed' as const)]);
  try {
    const primary = launch();
    let timer: ReturnType<typeof setTimeout> | undefined;
    const waited = new Promise<'late'>((resolve) => {
      timer = setTimeout(() => resolve('late'), hedgeAfterMs);
    });
    const early = await Promise.race([outcome(primary), waited]);
    clearTimeout(timer);
    let winner = primary;
    if (early === 'late') {
      const hedge = launch();
      winner = await new Promise<Attempt>((resolve) => {
        let failed = 0;
        for (const a of [primary, hedge]) {
          void outcome(a).then((o) => {
            if (o === 'ok') resolve(a);
            // Both failed: the first request's error is the one to report.
            else if (++failed === 2) resolve(primary);
          });
        }
      });
      for (const a of attempts) if (a !== winner) a.abort.abort();
    }
    let step = await winner.first;
    while (!step.done) {
      yield step.value;
      step = await winner.iter.next();
    }
  } finally {
    for (const a of attempts) a.abort.abort();
  }
}

/** Extract the first JSON object/array from an LLM reply (tolerates code fences). */
export function extractJson<T>(text: string): T | null {
  const fenced = text.match(/```(?:json)?\s*([\s\S]*?)```/);
  const body = fenced ? fenced[1] : text;
  const start = body.search(/[[{]/);
  if (start < 0) return null;
  for (let end = body.length; end > start; end--) {
    const ch = body[end - 1];
    if (ch !== '}' && ch !== ']') continue;
    try {
      return JSON.parse(body.slice(start, end)) as T;
    } catch {
      /* shrink */
    }
  }
  return null;
}
