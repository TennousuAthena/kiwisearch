import { DEFAULT_SYSTEMONE_ENDPOINT } from './decision';
import { llmBaseUrl } from './llmEndpoints';
import { LLM_API_FORMATS, LLM_PRESETS, profileLlmSettings } from './llmProfiles';
import { SOURCES } from './sources';
import type { FusionConfig, LlmProfile, LlmSettings, Route, SearchMode, SourceId } from './types';
import { httpOrigin } from './url';

/**
 * Bump when a stored config has to be rewritten. New fields don't need it: `mergeConfig`
 * fills them from DEFAULT_CONFIG. Add the rewrite to MIGRATIONS under the version it upgrades from.
 */
export const CONFIG_VERSION = 8;

export const DEFAULT_CONFIG: FusionConfig = {
  version: CONFIG_VERSION,
  sources: {
    google: { enabled: true },
    bing: { enabled: true },
    yandex: { enabled: false },
    duckduckgo: { enabled: true },
    // Brave's own results page, read in the browser: no key. `brave` below is the API version of the same index and needs one; with
    // a key, turn one of the two off or Brave is counted twice in the fusion.
    bravesearch: { enabled: true },
    // Kagi is paid and only answers in a browser signed in to the user's own account; every search spends one of that account's
    // searches, so it is opt-in (the options page says so before it is turned on).
    kagi: { enabled: false },
    scholar: { enabled: true },
    brave: { enabled: true },
    exa: { enabled: true },
    deepseek: { enabled: true },
    openalex: { enabled: true },
    arxiv: { enabled: true },
    crossref: { enabled: true },
    openverse: { enabled: true },
    // PubMed is open and needs no key. The rest of the academic sources are opt-in: Europe PMC and DBLP overlap what is already on,
    // and the three browser ones (Baidu Scholar, CNKI, Web of Science) only return what the user's own browser session can see.
    pubmed: { enabled: true },
    europepmc: { enabled: false },
    dblp: { enabled: false },
    baiduxueshu: { enabled: false },
    cnki: { enabled: false },
    wos: { enabled: false },
    youtube: { enabled: true },
    bilibili: { enabled: true },
    douyin: { enabled: false },
    // Shopping sources run only in their own tab, using the user's browser session.
    taobao: { enabled: true },
    jd: { enabled: true },
    amazon: { enabled: true },
    // Xianyu (second-hand) only answers a browser signed in to the user's Alibaba account and is strict about automated visits (it refuses a
    // headless browser outright), so it is opt-in: a source that spends the account's standing with the site does not switch on by itself,
    // and not for users whose saved settings predate it.
    xianyu: { enabled: false },
    zhihu: { enabled: true },
    // Mainland site and international site (RedNote): the same notes behind separate domains and logins; enable the one you are signed in to.
    xiaohongshu: { enabled: false },
    rednote: { enabled: true },
    // Sogou's web index overlaps Baidu's and its anti-spider is strict, so only the WeChat search (its real advantage) is on by default.
    sogou: { enabled: false },
    yuanbao: { enabled: false },
    weixin: { enabled: true },
    x: { enabled: true },
    // Off, and last among the browser engines: its result page mixes in widgets (translate cards, recommendation lists) that read as results. The options page asks before it is turned on.
    baidu: { enabled: false },
    searxng: { enabled: false },
  },
  perSourceCount: 10,
  imageCount: 40,
  // A YouTube results page carries about 17 videos; asking for fewer lets the page finish as soon as it is read.
  videoCount: 16,
  noteCount: 12,
  sourceTimeoutMs: 15000,
  renderer: { minIntervalMs: 3000, workerIdleMinutes: 10, focusOnCaptcha: false },
  judge: {
    // A dedicated decision model is the recommended one (fast, cheap, built to answer exactly these questions): TypeSafe's Jev is the
    // preset and the user can point this at any System One-compatible service. Until a key is there, or when it fails, the user's chat
    // model decides instead (slower).
    provider: 'systemone',
    endpoint: DEFAULT_SYSTEMONE_ENDPOINT,
    apiKey: '',
    model: 'jev-latest',
    fallbackToLlm: true,
    llmShared: true,
    llm: { baseUrl: 'https://api.deepseek.com/v1', apiKey: '', model: 'deepseek-flash' },
    candidates: 30,
    hideAbove: 0.7,
    hideIrrelevantBelow: 0.2,
    relevanceWeight: 0.75,
    timeoutMs: 12000,
    blockedDomains: [],
    boostedDomains: [],
    // Off until the user subscribes: a subscription is a request to a third-party host, so it is their call.
    blocklists: { recommended: [], subscriptions: [], custom: '' },
    rules: [],
  },
  intent: { enabled: true, threshold: 0.6, timeoutMs: 8000, autoSwitch: true, switchThreshold: 0.85 },
  // Needs the summary model (`llm`) to be set up; without one an academic search is the plain one.
  academic: { smart: true, timeoutMs: 12000, landmarks: 5 },
  // Off by default: a blocking LLM call per search, and its min-max scores can't be used to filter.
  rerank: { provider: 'none', candidates: 30 },
  llm: { baseUrl: 'https://api.deepseek.com/v1', apiKey: '', model: 'deepseek-flash' },
  // The overview is written in the browser's language; `auto` follows the language of each query instead.
  // The early overview starts as soon as 2 text sources (or 1s with 1 source) arrive, with no artificial delay before checking.
  // Read from the pages the engines render for the search anyway; no request of its own. New field: `mergeConfig` fills it in for stored configs.
  knowledge: { enabled: true },
  summary: {
    enabled: true, provider: 'api', maxSources: 6, contentFetcher: 'direct', maxCharsPerSource: 1600, language: 'browser', languageCustom: '',
    hedgeMs: 1800,
    thinking: 'off',
    early: { enabled: true, minSources: 2, waitMs: 1000, decideMs: 0, keepThreshold: 0.7, thinking: 'off' },
  },
};

type Migration = (stored: Record<string, unknown>) => Record<string, unknown>;

/** `MIGRATIONS[n]` upgrades a version-n config to version n + 1. */
const MIGRATIONS: Record<number, Migration> = {
  // Captcha pages no longer take over the screen by default. The options page had saved the old default (true) into every stored config.
  1: (stored) => ({ ...stored, renderer: { ...(stored.renderer as object | undefined), focusOnCaptcha: false } }),
  // Baidu is off by default now. The options page had saved the old default (on) into every stored config.
  2: (stored) => {
    const sources = stored.sources as { baidu?: object } | undefined;
    return { ...stored, sources: { ...sources, baidu: { ...sources?.baidu, enabled: false } } };
  },
  // The decision model may fall back to a chat model, which needs more time than System One: a settings page that had saved the
  // old defaults (6 s and 3 s) gets the new ones. The provider is called `systemone` now (TypeSafe is its preset).
  3: (stored) => {
    const judge = { ...(stored.judge as { provider?: string; timeoutMs?: number } | undefined) };
    const intent = { ...(stored.intent as { timeoutMs?: number } | undefined) };
    if (judge.timeoutMs === 6000) judge.timeoutMs = 12000;
    if (intent.timeoutMs === 3000) intent.timeoutMs = 8000;
    return renameTypesafe({ ...stored, judge, intent });
  },
  // `typesafe` became `systemone` (a version-4 config was only ever written by a development build).
  4: renameTypesafe,
  5: (stored) => {
    const sources = stored.sources as FusionConfig['sources'] | undefined;
    const searxng = sources?.searxng;
    if (!searxng) return stored;
    return {
      ...stored,
      sources: { ...sources, searxng: { ...searxng, apiKeyOrigin: searxng.apiKey ? httpOrigin(searxng.baseUrl) : undefined } },
    };
  },
  6: (stored) => {
    const judge = stored.judge as (Record<string, unknown> & { llm?: Partial<LlmSettings> }) | undefined;
    const upgrade = (llm: Partial<LlmSettings> | undefined): LlmSettings => {
      const { selection, profiles: storedProfiles, ...flat } = llm ?? {};
      let profiles = storedProfiles;
      if (storedProfiles?.custom) {
        const { endpoint, ...custom } = storedProfiles.custom as Partial<LlmProfile> & {
          endpoint?: { baseUrl?: unknown; apiFormat?: unknown };
        };
        const apiFormat = LLM_API_FORMATS.find((format) => format === endpoint?.apiFormat);
        if (apiFormat && typeof endpoint?.baseUrl === 'string' && endpoint.baseUrl.length <= 2048) {
          custom.baseUrl = endpoint.baseUrl;
          custom.apiFormat = apiFormat;
        }
        profiles = { ...storedProfiles, custom };
      }
      const migrated = profileLlmSettings({ ...LLM_PRESETS.deepseek, ...flat });
      const provider = migrated.selection!.provider;
      const legacy = migrated.profiles![provider]!;
      const received = profiles?.[provider];
      const origin = httpOrigin(legacy.baseUrl);
      const bareCustom = provider === 'custom' && typeof legacy.baseUrl === 'string' && origin && llmBaseUrl(legacy.baseUrl) === origin;
      const profile = { ...legacy, ...(bareCustom ? { baseUrl: origin + '/chat/completions' } : {}), ...received };
      if (received?.apiKey !== undefined && !received.apiKeyOrigin) delete profile.apiKeyOrigin;
      return {
        ...migrated,
        selection: selection ?? migrated.selection,
        profiles: { ...profiles, [provider]: profile },
      };
    };
    return { ...stored, llm: upgrade(stored.llm as Partial<LlmSettings> | undefined), judge: { ...judge, llm: upgrade(judge?.llm) } };
  },
  // The overview's latency settings were tightened on 2026-12-14, but the options page had saved the old defaults into every stored
  // config, so the faster start never reached anyone who had saved settings. A value that still equals the old default gets the new
  // one; any other value was chosen and stays. `summary.maxSources` is left alone: the options page lets people set it.
  7: (stored) => {
    const summary = stored.summary as (Record<string, unknown> & { early?: Record<string, unknown> }) | undefined;
    if (!summary) return stored;
    const faster = (section: Record<string, unknown>, changes: Record<string, [was: number, now: number]>) => {
      const next = { ...section };
      for (const [key, [was, now]] of Object.entries(changes)) if (next[key] === was) next[key] = now;
      return next;
    };
    return {
      ...stored,
      summary: {
        ...faster(summary, { hedgeMs: [3000, 1800], maxCharsPerSource: [3000, 1600] }),
        ...(summary.early ? { early: faster(summary.early, { minSources: [3, 2], waitMs: [3000, 1000], decideMs: [5000, 0] }) } : {}),
      },
    };
  },
};

function renameTypesafe(stored: Record<string, unknown>): Record<string, unknown> {
  const judge = stored.judge as { provider?: string } | undefined;
  return judge?.provider === 'typesafe' ? { ...stored, judge: { ...judge, provider: 'systemone' } } : stored;
}

/** Bring a stored config (unversioned means version 1) up to CONFIG_VERSION before merging. */
export function migrateConfig(stored: unknown): DeepPartial<FusionConfig> | undefined {
  if (!stored || typeof stored !== 'object') return undefined;
  let current = stored as Record<string, unknown>;
  let version = typeof current.version === 'number' ? current.version : 1;
  for (; version < CONFIG_VERSION; version++) current = MIGRATIONS[version]?.(current) ?? current;
  return { ...current, version: CONFIG_VERSION } as DeepPartial<FusionConfig>;
}

export function mergeConfig(base: FusionConfig, patch: DeepPartial<FusionConfig> | undefined): FusionConfig {
  if (!patch) return structuredClone(base);
  const sources = { ...base.sources };
  for (const [id, s] of Object.entries(patch.sources ?? {})) {
    sources[id as SourceId] = { ...(base.sources[id as SourceId] ?? { enabled: false }), ...(s as object) };
  }
  return {
    ...base,
    ...stripUndefined(patch),
    sources,
    judge: {
      ...base.judge,
      ...stripUndefined(patch.judge),
      llm: { ...base.judge.llm, ...stripUndefined(patch.judge?.llm) },
      blocklists: { ...base.judge.blocklists, ...stripUndefined(patch.judge?.blocklists) },
    },
    intent: { ...base.intent, ...stripUndefined(patch.intent) },
    academic: { ...base.academic, ...stripUndefined(patch.academic) },
    rerank: { ...base.rerank, ...stripUndefined(patch.rerank) },
    renderer: { ...base.renderer, ...stripUndefined(patch.renderer) },
    llm: { ...base.llm, ...stripUndefined(patch.llm) },
    knowledge: { ...base.knowledge, ...stripUndefined(patch.knowledge) },
    summary: { ...base.summary, ...stripUndefined(patch.summary), early: { ...base.summary.early, ...stripUndefined(patch.summary?.early) } },
    version: CONFIG_VERSION,
  } as FusionConfig;
}

function stripUndefined<T extends object>(o: T | undefined): Partial<T> {
  if (!o) return {};
  return Object.fromEntries(Object.entries(o).filter(([, v]) => v !== undefined)) as Partial<T>;
}

export type DeepPartial<T> = { [K in keyof T]?: T[K] extends object ? DeepPartial<T[K]> : T[K] };

/** The sources a routed intent switches on: those enabled and usable for the route's own mode. */
export function sourcesForRoutes(config: FusionConfig, hasBrowser: boolean, routes: Route[]): SourceId[] {
  const out: SourceId[] = [];
  for (const route of routes) {
    for (const source of usableSources(config, hasBrowser, route)) if (!source.reason && !out.includes(source.id)) out.push(source.id);
  }
  return out;
}

/** How many results to ask each source for in this mode. */
export function resultCount(config: FusionConfig, mode: SearchMode): number {
  if (mode === 'images') return config.imageCount;
  if (mode === 'video') return config.videoCount;
  if (mode === 'xiaohongshu') return config.noteCount;
  return config.perSourceCount;
}

/** Sources that are enabled and have what they need to run in this environment (and mode, if given). */
export function usableSources(
  config: FusionConfig,
  hasBrowser: boolean,
  mode?: SearchMode,
): { id: SourceId; modes: SearchMode[]; reason?: string }[] {
  return (Object.keys(SOURCES) as SourceId[]).map((id) => {
    const src = SOURCES[id];
    const s = config.sources[id];
    const base = { id, modes: src.modes };
    if (!s?.enabled) return { ...base, reason: 'disabled' };
    if (mode && !src.modes.includes(mode)) return { ...base, reason: `not available in ${mode} mode` };
    if (src.requiresKey && !s.apiKey) return { ...base, reason: 'missing API key' };
    if (src.requiresBrowser && !hasBrowser) return { ...base, reason: 'needs browser extension' };
    if (src.requiresBaseUrl && !s.baseUrl) return { ...base, reason: 'missing base URL' };
    return base;
  });
}
