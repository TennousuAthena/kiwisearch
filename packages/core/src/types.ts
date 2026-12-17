import type { CoreMessages } from './messages';

export type SourceId =
  | 'google'
  | 'bing'
  | 'baidu'
  | 'yandex'
  | 'duckduckgo'
  | 'scholar'
  | 'brave'
  | 'bravesearch'
  | 'kagi'
  | 'exa'
  | 'deepseek'
  | 'openalex'
  | 'arxiv'
  | 'crossref'
  | 'openverse'
  | 'pubmed'
  | 'europepmc'
  | 'dblp'
  | 'baiduxueshu'
  | 'cnki'
  | 'wos'
  | 'youtube'
  | 'bilibili'
  | 'douyin'
  | 'taobao'
  | 'jd'
  | 'amazon'
  | 'xianyu'
  | 'zhihu'
  | 'xiaohongshu'
  | 'rednote'
  | 'sogou'
  | 'yuanbao'
  | 'weixin'
  | 'x'
  | 'searxng';

export const SEARCH_MODES = ['web', 'images', 'video', 'news', 'shopping', 'academic', 'zhihu', 'xiaohongshu', 'wechat', 'x'] as const;
export type SearchMode = (typeof SEARCH_MODES)[number];

export const NEWS_RANGES = ['any', 'day', 'week', 'month'] as const;
export type NewsRange = (typeof NEWS_RANGES)[number];
export const NEWS_SORTS = ['relevance', 'date'] as const;
export type NewsSort = (typeof NEWS_SORTS)[number];
export interface NewsOptions {
  range: NewsRange;
  sort: NewsSort;
}

/** The time a source displayed is distinct from when Kiwi retrieved the result. */
export interface NewsInfo {
  publisher?: string;
  byline?: string;
  thumbnail?: string;
  timeText?: string;
  timeKind: 'published' | 'updated' | 'unknown';
  timePrecision?: 'minute' | 'hour' | 'day';
  updatedAt?: string;
  retrievedAt: string;
}

export interface NewsSearchInfo extends NewsOptions {
  requestedAt: string;
  /** The evidence snapshot used by the overview, not a claim of complete news coverage. */
  summaryAt?: string;
}

/** What language the papers of an academic search may be in: `any` is no limit, `en` keeps English-language papers only. */
export const ACADEMIC_LANGUAGES = ['any', 'en'] as const;
export type AcademicLanguage = (typeof ACADEMIC_LANGUAGES)[number];

export function isAcademicLanguage(value: unknown): value is AcademicLanguage {
  return typeof value === 'string' && (ACADEMIC_LANGUAGES as readonly string[]).includes(value);
}

/** The kinds of extra source the decision model can switch on during a general search. They are modes of their own too. */
export type Route = Extract<SearchMode, 'academic' | 'zhihu' | 'xiaohongshu' | 'wechat'>;

/** The tabs a general search may point the user to, when the query looks like it wants them. */
/** What the user's language model made of an academic query: what they probably want, and how to search for it. */
export interface AcademicPlan {
  /** One short sentence, in the language of the query. */
  intent: string;
  keywords: string[];
  /** The text each API source was searched with in a second round (only those that ran with it). */
  queries: Partial<Record<SourceId, string>>;
}

/** A paper the model named that was found to exist in a scholarly index; the rest of what it named is dropped. */
export interface VerifiedLandmark {
  title: string;
  year?: number;
  doi?: string;
}

/** Everything the intent request asks about. */
export type IntentKey = Route | 'images' | 'video';

export type SuggestMode = Extract<SearchMode, 'images' | 'video' | 'academic'>;

/** What the decision model's verdict said about the tab the user probably wants. */
export interface IntentSuggestion {
  mode: SuggestMode;
  score: number;
  /** Sure enough (and switching enabled) for the page to move there by itself while no results are on screen yet; otherwise it only offers. */
  strong: boolean;
}

export function isSearchMode(value: unknown): value is SearchMode {
  return typeof value === 'string' && (SEARCH_MODES as readonly string[]).includes(value);
}

/**
 * Modes whose results are text pages: they can be judged by the decision model and summarized.
 * Image and video results are media tiles with a title at best, so those steps are skipped for them.
 */
export function modeHasText(mode: SearchMode): boolean {
  return mode === 'web' || mode === 'news' || mode === 'academic' || mode === 'zhihu' || mode === 'wechat';
}

/** An image result; the hit's `url` is then the page that shows it. */
export interface ImageInfo {
  /** Direct URL of the full-size image. */
  src: string;
  /** Small preview, loaded in the grid. */
  thumbnail: string;
  width?: number;
  height?: number;
  license?: string;
  creator?: string;
}

/** A video result; the hit's `url` is the watch page. Text fields are shown as the platform wrote them. */
export interface VideoInfo {
  thumbnail?: string;
  /** e.g. `8:16`. Missing for live streams. */
  duration?: string;
  channel?: string;
  channelUrl?: string;
  /** Already localized by the platform, e.g. `11,007 views` or `1.2万`; not meant to be parsed. */
  views?: string;
  /** Already localized, e.g. `2 years ago` or `昨天`. */
  published?: string;
}

/** A Xiaohongshu / RedNote note card: cover, author line and like count, as the platform printed them. */
export interface NoteInfo {
  cover?: string;
  /** Pixel size of the cover, for laying out the grid before images load. */
  width?: number;
  height?: number;
  author?: string;
  avatar?: string;
  /** Already localized, e.g. `昨天 19:00`. */
  time?: string;
  /** Already localized, e.g. `1211` or `10万+`. */
  likes?: string;
}

/** A product listing. Values stay as displayed by the shop; prices are not normalized across currencies or variants. */
export interface ProductInfo {
  thumbnail?: string;
  price?: string;
  shop?: string;
  sales?: string;
  rating?: string;
}

export interface SearchHit {
  url: string;
  host?: string;
  title: string;
  snippet: string;
  source: SourceId;
  /** 1-based rank inside the source's own result list. */
  rank: number;
  content?: string;
  publishedAt?: string;
  meta?: HitMeta;
  image?: ImageInfo;
  video?: VideoInfo;
  note?: NoteInfo;
  news?: NewsInfo;
  product?: ProductInfo;
}

export interface HitMeta {
  authors?: string[];
  venue?: string;
  year?: number;
  citations?: number;
  doi?: string;
  /** Direct link to a full-text PDF, when the source knows one. */
  pdfUrl?: string;
  /** Community posts (Zhihu): a plain byline, deliberately not `authors`, which marks a result as a paper for de-duplication. */
  author?: string;
  votes?: number;
  comments?: number;
  reposts?: number;
  views?: number;
  /** Date as the platform printed it, e.g. `11-04`; not parsed. */
  age?: string;
  thumbnail?: string;
  siteName?: string;
  sourceScore?: number;
}

/** What the decision model said about one result. */
export interface Judgment {
  /** Expected relevance level, 0 (unrelated) to 3 (directly answers the query). */
  relevance: number;
  /** Probability that the page is content-farm, scraped or otherwise low-quality filler. */
  junk: number;
  /** Probability that the page matches each natural-language rule, in `judge.rules` order. */
  rules: number[];
}

export type HiddenReason =
  /** `list` names the block list that matched; without it the user's own "sites I don't want" list did. */
  | { reason: 'blocked'; list?: string }
  | { reason: 'junk' }
  | { reason: 'irrelevant' }
  | { reason: 'rule'; rule: string }
  /** An academic search limited to one language, and the title is not in it (see `academicLanguage.ts`). */
  | { reason: 'language' }
  | { reason: 'time'; detail: 'outside' | 'unknown' }
  /** A Google `/goto` link that could not be turned into the page's address and that no other engine returned (see `links.ts`). */
  | { reason: 'unresolved' };

export interface FusedResult {
  /** Normalized URL, used as the dedup key. */
  key: string;
  url: string;
  host?: string;
  title: string;
  snippet: string;
  sources: { source: SourceId; rank: number }[];
  rrfScore: number;
  rerankScore?: number;
  /** Final score used for ordering; roughly 0-1 but only meaningful relative to the other results. */
  score: number;
  late?: boolean;
  judgment?: Judgment;
  /** Filtered out of the main list; kept so the UI can offer to show it. */
  hidden?: HiddenReason;
  /** The same article found on other sites, folded into this result (best-effort: which copy is the original is a guess). */
  reprints?: { url: string; host: string }[];
  content?: string;
  publishedAt?: string;
  meta: HitMeta;
  image?: ImageInfo;
  video?: VideoInfo;
  note?: NoteInfo;
  news?: NewsInfo;
  product?: ProductInfo;
}

export interface SourceSettings {
  enabled: boolean;
  apiKey?: string;
  /** Device-local origin of the configured SearXNG bearer key. */
  apiKeyOrigin?: string;
  /** Base URL for self-hosted sources (SearXNG). */
  baseUrl?: string;
  /** RRF weight, default 1. */
  weight?: number;
}

/** One kind of rule per field, as parsed from a block list (see `blocklist.ts` for the syntaxes that produce them). */
export interface BlockRuleSet {
  /** `example.com`: the site and every subdomain of it. */
  sites: string[];
  /** Exactly this host (`news.example.com`; `www.` counts as the same host). */
  hosts: string[];
  /** Regular expression sources, tested case-insensitively against the whole address. */
  patterns: string[];
}

/** What a block list says: sites to hide, and exceptions (`@@||example.com^`) that are never hidden by a list. */
export interface BlockRules {
  block: BlockRuleSet;
  allow: BlockRuleSet;
}

/** Parsed rules with the name the page shows when one of them hides a result. */
export interface NamedBlockRules {
  id: string;
  name: string;
  rules: BlockRules;
}

/** A block list the user subscribed to by address. The recommended ones (`RECOMMENDED_BLOCKLISTS`) are only switched on or off, by id. */
export interface BlocklistSubscription {
  id: string;
  name: string;
  url: string;
  enabled: boolean;
}

export interface BlocklistSettings {
  /** Ids of the recommended lists that are switched on. */
  recommended: string[];
  /** Lists the user added by address. */
  subscriptions: BlocklistSubscription[];
  /** The user's own rules, one per line, in any syntax `parseBlocklist` reads. */
  custom: string;
}

export type RerankProvider = 'none' | 'llm' | 'jina' | 'cohere';
/**
 * `systemone`: a dedicated decision model behind a System One-compatible endpoint (TypeSafe's Jev is the preset; anyone's service that
 * speaks the protocol works). `llm`: only the user's chat model. When a `systemone` provider isn't set up, or fails outright, the chat
 * model stands in if `judge.fallbackToLlm` (see `decision.ts`).
 */
export type JudgeProvider = 'none' | 'systemone' | 'llm';
export type ContentFetcher = 'none' | 'direct' | 'jina';
export type SummaryProvider = 'api' | 'chrome-builtin';

export type LlmProviderId = 'deepseek' | 'openai' | 'openrouter' | 'ollama' | 'custom';
export type LlmApiFormat = 'chat-completions' | 'responses' | 'anthropic' | 'gemini';

export interface LlmSelection {
  provider: LlmProviderId;
  model: string;
}

export interface LlmProfile {
  apiKeyCleared?: true;
  baseUrl: string;
  apiKey: string;
  model: string;
  apiKeyOrigin?: string;
  apiFormat?: LlmApiFormat;
}

export interface LlmSettings {
  /** API base URL or operation endpoint, e.g. https://api.deepseek.com/v1 */
  baseUrl: string;
  apiKey: string;
  model: string;
  apiFormat?: LlmApiFormat;
  selection?: LlmSelection;
  profiles?: Partial<Record<LlmProviderId, Partial<LlmProfile>>>;
}

export interface FusionConfig {
  /** Schema version of the stored config; see `migrateConfig`. */
  version: number;
  sources: Partial<Record<SourceId, SourceSettings>>;
  perSourceCount: number;
  /** Results requested per source in image mode. */
  imageCount: number;
  /** Results requested per source in video mode. */
  videoCount: number;
  /** Notes requested per source in the Xiaohongshu mode (the page shows about 12 before it loads more). */
  noteCount: number;
  sourceTimeoutMs: number;
  renderer: {
    minIntervalMs: number;
    workerIdleMinutes: number;
    focusOnCaptcha: boolean;
  };
  /** Decision-model filtering and ranking; when active it replaces `rerank`. */
  judge: {
    provider: JudgeProvider;
    /** Provider `systemone`: where to send the questions (POST, System One's request and response shape). */
    endpoint: string;
    /** Provider `systemone`: sent as `Authorization: Bearer`. */
    apiKey: string;
    /** Provider `systemone`: the `model` field of the request. */
    model: string;
    /** Provider `systemone`: when it isn't set up or fails outright (not a timeout), let the chat model decide instead. */
    fallbackToLlm: boolean;
    /** The chat model's settings: use the same model as the AI overview (`llm` at the top level) instead of `judge.llm`. */
    llmShared: boolean;
    /** The chat model's settings when not shared: a separate model, ideally a small fast one. */
    llm: LlmSettings;
    /** How many fused candidates are judged. */
    candidates: number;
    /** Probability at or above which a junk or rule question hides the result. */
    hideAbove: number;
    /** Normalized relevance (0-1) below which the result is hidden as irrelevant. */
    hideIrrelevantBelow: number;
    /** Weight of the judged relevance against the RRF prior when ordering. */
    relevanceWeight: number;
    /** Stop waiting for judgments after this long and use the ones that arrived. */
    timeoutMs: number;
    /** Always hidden; works without a decision model. */
    blockedDomains: string[];
    /** Ranked higher; works without a decision model. */
    boostedDomains: string[];
    /** Block lists: subscribed ones (fetched and kept by the extension) and the user's own rules. Work without a decision model. */
    blocklists: BlocklistSettings;
    /** Natural-language descriptions of results to hide, e.g. "scraped copies of Stack Overflow answers". */
    rules: string[];
    /**
     * One Wikipedia result per article, in the browser's language: the copies on other language editions and in other variants
     * (Simplified, Traditional, Cantonese, Wu, Classical Chinese, …) fold into it (`wikipedia.ts`). Works without a decision model.
     * Left unset until the user chooses, which means on for a Chinese browser and off for any other.
     */
    foldWikipediaEditions?: boolean;
  };
  /** Let the decision model choose, during a general search, which of academic / Zhihu / Xiaohongshu to search as well, and whether the user wants the images, video or academic tab instead. Needs the judge. */
  intent: {
    enabled: boolean;
    /** Probability at or above which a route is switched on, or a tab is offered. */
    threshold: number;
    /** Move to the suggested tab by itself when at least this sure (and no results are showing yet). */
    switchThreshold: number;
    autoSwitch: boolean;
    /** Stop waiting for the verdict after this long and search the general sources only. */
    timeoutMs: number;
  };
  /** The entity card of a general search: read from the pages the engines already render. Off means nothing is read or shown. */
  knowledge: {
    enabled: boolean;
  };
  /** Smart academic search: the user's own language model reads the query and names the papers it is probably after. Needs a usable `llm`. */
  academic: {
    smart: boolean;
    /** Give up on the plan, and on checking the papers it names, after this long. */
    timeoutMs: number;
    /** How many papers to ask for. */
    landmarks: number;
  };
  rerank: {
    provider: RerankProvider;
    apiKey?: string;
    model?: string;
    /** How many fused candidates to send to the reranker. */
    candidates: number;
  };
  llm: LlmSettings;
  summary: {
    enabled: boolean;
    provider: SummaryProvider;
    /** How many top results are given to the LLM as context. */
    maxSources: number;
    contentFetcher: ContentFetcher;
    jinaApiKey?: string;
    maxCharsPerSource: number;
    /** Extra instructions appended to the system prompt. */
    instructions?: string;
    /** The language of the overview: `browser` (the browser's first language), `auto` (the language of the query), `custom` (`languageCustom`) or a tag such as `ja` (see `language.ts`). */
    language: string;
    /** The language written by the user, when `language` is `custom`. */
    languageCustom: string;
    /**
     * When the overview model has sent nothing this long after the request, send a second identical one and use whichever answers
     * first (`chatStreamHedged`). 0 turns it off. Never for a model on this machine.
     */
    hedgeMs: number;
    /** Ask the overview model not to spend hidden reasoning tokens before answering (`off` by default for low latency). */
    thinking?: 'off' | 'default';
    /** An early overview from the first results, while the rest arrive (only where the caller sets a soft deadline: the search page). */
    early: {
      enabled: boolean;
      /** Start once this many sources have returned results with text… */
      minSources: number;
      /** …or once this long has passed and at least one has. */
      waitMs: number;
      /** Ask the decision model whether it stands once it is written and at least this long after the search started. */
      decideMs: number;
      /** Probability at or above which the decision model's verdict keeps it, so no final overview is written. */
      keepThreshold: number;
      /** The early overview asks the model not to think first (`off`: a draft should be quick). The final overview is always asked the plain way. */
      thinking: 'off' | 'default';
    };
  };
}

export type FetchLike = (input: string, init?: RequestInit) => Promise<Response>;

/**
 * Where the server sends a request for `url`, found without waiting for the page it sends it to: the address of the first redirect that
 * leaves `url`'s host, or undefined when there is none. A plain `fetch` follows the redirect and only answers once the destination
 * does, and the destination may be slow, or answer a request with no cookies with a 401 or 403. Only a caller that can watch requests (the
 * extension) can offer this; without it a source falls back to `fetch` and the address it ended at.
 */
export type RedirectTarget = (url: string, signal: AbortSignal) => Promise<string | undefined>;

/** Short-lived per-source result cache so reloads and mode switches don't re-hit rate-limited engines. */
export interface SourceCache {
  get(key: string): SearchHit[] | undefined;
  set(key: string, hits: SearchHit[], ttlMs?: number): void;
}

/** Generic bounded TTL cache used for page contents, decision verdicts and AI overviews. */
export interface ValueCache<V = unknown> {
  get(key: string): V | undefined;
  set(key: string, value: V, ttlMs?: number): void;
}

export interface CachedSummary {
  summary: string;
  citations: Citation[];
  summaryAt: string;
}

/** Why a page can't be read: a verification the user has to solve, or a login wall (the browser isn't signed in to the site). */
export type BlockReason = 'captcha' | 'login';

export interface BrowserRunOptions {
  mode: SearchMode;
  news?: NewsOptions;
  /** Set only for an academic search limited to a language. */
  language?: AcademicLanguage;
  count: number;
  signal: AbortSignal;
  onBlocked: (message: string, reason?: BlockReason) => void;
  /** Call when the page actually starts loading, after queueing and rate limiting. */
  onStart: () => void;
  /** Renderer settings from the same config snapshot as the rest of the search. */
  renderer: FusionConfig['renderer'];
  /**
   * Set only when the caller wants the knowledge card the engine's page shows (web search, cards switched on). The renderer reads it from the
   * same page as the results, with the engine's `extractKnowledge`, and calls this at most once, before it returns the results.
   */
  onKnowledge?: (card: Omit<KnowledgeCandidate, 'source'>) => void;
}

export interface Env {
  fetch: FetchLike;
  /** See `RedirectTarget`. Used to unwrap Google's `/goto` result links. */
  redirectTarget?: RedirectTarget;
  runBrowserEngine?: (engine: BrowserEngine, query: string, opts: BrowserRunOptions) => Promise<SearchHit[]>;
  cache?: SourceCache;
  /** Short-lived cache for extracted page text, keyed by URL and fetcher settings. */
  contentCache?: ValueCache<string>;
  /** Short-lived cache for decision-model judgments, injection checks and intent verdicts. */
  decisionCache?: ValueCache<unknown>;
  /** Short-lived cache for completed AI overviews (bypassed on explicit refresh). */
  summaryCache?: ValueCache<CachedSummary>;
  /** Short-lived cache for the knowledge card an engine's page showed, beside the source cache that holds its results. */
  knowledgeCache?: ValueCache<Omit<KnowledgeCandidate, 'source'> | null>;
  /** The browser's first language as a BCP 47 tag (`zh-CN`, `en-GB`), for the overview's `browser` setting. Core has no browser to ask. */
  browserLanguage?: string;
  /** Wording for the few sentences core writes for the user, in the caller's interface language; see `CoreMessages`. What is left out falls back to Chinese. */
  messages?: Partial<CoreMessages>;
  /** The parsed rules of the subscribed block lists that are switched on, as the caller fetched and kept them. Without it only the user's own rules apply. */
  loadBlocklists?: (settings: BlocklistSettings) => Promise<NamedBlockRules[]>;
}

export interface SourceContext {
  env: Env;
  settings: SourceSettings;
  mode: SearchMode;
  news?: NewsOptions;
  /** Set only for an academic search limited to a language: a source that can limit by language does, the rest return what they have. */
  language?: AcademicLanguage;
  count: number;
  signal: AbortSignal;
  onBlocked: (message: string, reason?: BlockReason) => void;
  onStart: () => void;
  renderer: FusionConfig['renderer'];
  onKnowledge?: (card: Omit<KnowledgeCandidate, 'source'>) => void;
}

export interface SearchSource {
  id: SourceId;
  label: string;
  /** Search modes this source can serve. */
  modes: SearchMode[];
  requiresKey: boolean;
  requiresBaseUrl?: boolean;
  requiresBrowser?: boolean;
  /** Minimum working timeout for this source; the pipeline uses the greater of this and the user setting. Queueing is excluded. */
  minTimeoutMs?: number;
  search(query: string, ctx: SourceContext): Promise<SearchHit[]>;
}

export interface BrowserEngine {
  id: SourceId;
  label: string;
  modes: SearchMode[];
  buildUrl(query: string, count: number, mode: SearchMode, language?: AcademicLanguage, news?: NewsOptions): string;
  matches: string[];
  /** CSS selector list; a match means results have started to render (may cover several modes). */
  readySelector: string;
  /** A captcha or other verification the user has to solve. Use `:not(*)` when none is known. */
  blockedSelector: string;
  isBlockedUrl?(url: string): boolean;
  /** A login wall: the engine only works in a browser signed in to the site. Checked before the captcha selector. */
  loginSelector?: string;
  isLoginUrl?(url: string): boolean;
  /** Text on a page where the site refuses the request outright (a risk-control notice). There is nothing for the user to solve: the source fails with it. */
  refusedPattern?: RegExp;
  /** A gap between requests to this engine that is longer than the global `renderer.minIntervalMs`. */
  minIntervalMs?: number;
  /** Baseline for a slow-rendering engine, propagated to its source. The user can raise it; explicit cancellation still aborts immediately. */
  minTimeoutMs?: number;
  extract(doc: ParentNode, pageUrl: string, mode: SearchMode, now?: Date): Omit<SearchHit, 'source'>[];
  /** The knowledge card (entity panel) the page shows next to its results, or null when there is none. Web mode only; see `knowledge.ts`. */
  extractKnowledge?(doc: ParentNode, pageUrl: string): Omit<KnowledgeCandidate, 'source'> | null;
  resolve?(hits: SearchHit[], ctx: { fetch: FetchLike; signal: AbortSignal; redirectTarget?: RedirectTarget }): Promise<SearchHit[]>;
}

export type PipelineEvent =
  | { type: 'source_start'; source: SourceId }
  | { type: 'source_blocked'; source: SourceId; message: string; reason: BlockReason }
  | { type: 'source_done'; source: SourceId; count: number; ms: number }
  | { type: 'source_error'; source: SourceId; error: string; ms: number }
  | { type: 'late_results'; source: SourceId; results: FusedResult[] }
  | { type: 'fused'; results: FusedResult[]; /** More sources are still running. */ partial?: boolean }
  | { type: 'reranked'; results: FusedResult[]; provider: RerankProvider; error?: string }
  | { type: 'academic_plan'; plan?: AcademicPlan; /** In the order the model gave them, most canonical first. */ landmarks: VerifiedLandmark[]; /** Set when no plan could be had. */ error?: string }
  | { type: 'routed'; routes: Route[]; scores: Partial<Record<IntentKey, number>>; suggest?: IntentSuggestion; /** Set when no verdict could be had. */ error?: string }
  | { type: 'judged'; results: FusedResult[]; /** Set when some or all judgments failed. */ error?: string }
  /** The entity card for the query, whole, each time it changes (a source that read one arrived, or added to it). Web mode only. */
  | { type: 'knowledge'; card: KnowledgeCard }
  | { type: 'summary_start'; citations: Citation[]; phase?: SummaryPhase }
  | { type: 'summary_prompt'; citations: Citation[]; messages: import('./llm').ChatMessage[]; phase?: SummaryPhase }
  | { type: 'summary_delta'; text: string; phase?: SummaryPhase }
  | { type: 'summary_done'; text: string; phase?: SummaryPhase }
  | { type: 'summary_error'; error: string; phase?: SummaryPhase }
  | { type: 'summary_stopped'; phase?: SummaryPhase }
  /** Whether the early overview stands: `keep` means no final one follows. `score` is the decision model's, when it was asked. */
  | { type: 'summary_checked'; keep: boolean; reason: SummaryCheckReason; score?: number; error?: string }
  | { type: 'done'; result: PipelineResult };

/**
 * `preliminary`: written from the first sources' excerpts while the search goes on. `final`: written from all the results.
 * Events without a phase belong to a final overview (MCP, an explicit generation).
 */
export type SummaryPhase = 'preliminary' | 'final';

/**
 * Why the early overview was kept or replaced: the decision model found it `sufficient` or `insufficient`; it could not be asked
 * (`no-model`) or did not answer (`error`); a result it cites was hidden after judging (`hidden`); or it did not finish (`unfinished`).
 */
export type SummaryCheckReason = 'sufficient' | 'insufficient' | 'no-model' | 'error' | 'hidden' | 'unfinished';

/** One fact row of a knowledge card, as the engine's page printed it. */
export interface KnowledgeFact {
  label: string;
  value: string;
}

/**
 * What one engine's results page showed as its entity card. Data from a page, not an answer: nothing here is checked against the
 * world, only against the query (`knowledge.ts`).
 */
export interface KnowledgeCandidate {
  source: SourceId;
  title: string;
  subtitle?: string;
  description?: string;
  /** Where the engine says the description comes from (`Wikipedia`), and the link when the page gave a direct one. */
  descriptionSource?: { name: string; url?: string };
  facts: KnowledgeFact[];
  /** The engine's results page the card was read from. */
  pageUrl: string;
}

/** The card the page shows: one entity, the candidates of the engines that showed it, merged. */
export interface KnowledgeCard {
  title: string;
  subtitle?: string;
  description?: string;
  descriptionSource?: { name: string; url?: string };
  facts: KnowledgeFact[];
  /** Every engine whose page showed this entity, with the page it was read from. Two engines are not two checks: they often print the same encyclopedia. */
  sources: { source: SourceId; pageUrl: string }[];
}

export interface Citation {
  n: number;
  url: string;
  title: string;
}

export interface PipelineResult {
  query: string;
  mode: SearchMode;
  news?: NewsSearchInfo;
  results: FusedResult[];
  summary?: string;
  citations: Citation[];
  /** `blocked`: waiting on a captcha; `late`: still running past the soft deadline. Both merge in later. */
  sourceStats: { source: SourceId; count: number; ms: number; error?: string; status?: 'blocked' | 'late'; /** Set with `status: 'blocked'`. */ blockedReason?: BlockReason }[];
  /** Academic mode with smart search on: what the model understood, and the papers it named that were found to exist. */
  plan?: AcademicPlan;
  landmarks?: VerifiedLandmark[];
  /** Web mode: the entity card the sources' pages showed, when one matched the query. */
  knowledge?: KnowledgeCard;
}

export interface RunOptions {
  mode?: SearchMode;
  news?: Partial<NewsOptions>;
  /** Explicit refresh bypasses reads from the source cache, while still respecting renderer queues. */
  refresh?: boolean;
  /** Academic mode only: keep papers in this language (`any`, the default, limits nothing). */
  language?: AcademicLanguage;
  /** Restrict to these sources (still must be enabled/usable). */
  sources?: SourceId[];
  /**
   * Stop waiting for slow sources after this long and let them merge in late.
   * Unset waits for every source (what MCP callers want).
   */
  softDeadlineMs?: number;
  /**
   * Emit `done` and unblock late sources as soon as search results and judging finish, letting the overview stream
   * independently in the background before the returned promise resolves.
   */
  detachSummary?: boolean;
  /** Shorten the remaining soft-deadline wait once enough fast sources have already responded. Defaults to true when `softDeadlineMs >= 2000`. */
  adaptiveDeadline?: boolean;
  summarize?: boolean;
  /** The UI can stop only the overview while sources continue. MCP callers need not supply this. */
  summarySignal?: AbortSignal;
  /** Preserve the precise evidence used by an overview for an explicit retry. */
  onSummarySnapshot?: (results: FusedResult[], summaryAt: string) => void;
  limit?: number;
  signal?: AbortSignal;
  onEvent?: (e: PipelineEvent) => void;
}
