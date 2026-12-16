import { createSourceCache, createValueCache, llmUsable, runSearch, summarizeSnapshot, usableSources, withGatewayHeaders, type CachedSummary, type Env, type FusionConfig, type KnowledgeCandidate, type SourceId } from '@kiwi-search/core';
import { browser } from 'wxt/browser';
import { ensureBridge } from '@/lib/bridge';
import { handleBlocklistMessage, loadBlocklistRules, refreshDueBlocklists } from '@/lib/blocklistService';
import { subscriptionsChanged } from '@/lib/blocklistState';
import { initLocale, t } from '@kiwi-search/app/i18n';
import { coreMessagesFor } from '@kiwi-search/app/i18n/coreMessages';
import type { PortMessage, SearchRequest } from '@kiwi-search/protocol';
import { applyRemoteConfigPatches, handleConfigUpdate, isConfigUpdateMessage, setOnLocalSyncChanges } from '@/lib/backgroundConfig';
import { isExtensionPageSender, isSyncOffscreenSender } from '@/lib/summaryRequest';
import { isSyncRuntimeMessage, observedKeys, parsePreferenceSave, parseSearchStreamMessage, parseSummaryRequest, parseSummaryStreamMessage, preferenceValues } from '@kiwi-search/protocol';
import { SyncService } from '@/lib/syncService';
import { localSearchUrl, siteSearchUrl } from '@/lib/localUrl';
import { SITE_ORIGIN } from '@/lib/webOrigins';
import { REDIRECT_RULE_IDS, searchRedirectRules } from '@/lib/searchRedirect';
import { searchFromFailedNavigation, type FailedNavigation } from '@/lib/siteFallback';
import { loadUiFallback, loadUiSource, parseUiSource, UI_SOURCE_KEY } from '@/lib/uiSource';
import { answer, createWebBridgeHandlers } from '@/lib/webBridge';
import { createEvidenceStore } from '@/lib/webEvidence';
import { sessionEvidenceStorage } from '@/lib/webEvidenceStorage';
import { WEB_SITES } from '@/lib/webOrigins';
import { browserLanguage } from '@/lib/language';
import { loadConfig } from '@/lib/settings';
import { configForPage } from '@/lib/searchConfig';
import { handleFaviconMessage } from '@/lib/faviconService';
import { handleDecisionTest, handleLlmTest } from '@/lib/llmTest';
import { handleLlmModels } from '@/lib/llmModels';
import { createRedirectTarget, type RedirectEvents } from '@/lib/redirectTarget';
import { recordSourceStatus } from '@/lib/sourceStatus';
import { collectIdleWorkers, focusWorker, forgetWorkerTab, handleWorkerMessage, handleWorkerTabUpdated, runBrowserEngine } from '@/lib/tabRenderer';

/** The search interface shows results once the fast sources are in; slower ones merge in afterwards. */
const UI_SOFT_DEADLINE_MS = 6000;

export default defineBackground(() => {
  initLocale();
  const appUrl = browser.runtime.getURL('/app.html');
  // What the browser does by itself with an address of the Kiwi website depends on where the interface comes from (lib/searchRedirect.ts).
  const ensureSearchRedirectRule = async () => {
    await browser.declarativeNetRequest.updateDynamicRules({
      removeRuleIds: [...REDIRECT_RULE_IDS],
      addRules: searchRedirectRules(await loadUiSource(), appUrl),
    });
  };
  let searchRedirectRegistration: Promise<void> | null = null;
  let searchRedirectAgain = false;
  const registerSearchRedirectRule = () => {
    // A change that arrives while the rules are being replaced is applied right after, so the last setting wins.
    if (searchRedirectRegistration) { searchRedirectAgain = true; return; }
    searchRedirectRegistration = ensureSearchRedirectRule()
      .catch((error) => console.error('Could not register Kiwi Search redirect rule:', error))
      .finally(() => {
        searchRedirectRegistration = null;
        if (searchRedirectAgain) { searchRedirectAgain = false; registerSearchRedirectRule(); }
      });
  };

  // Shared by the search interface and the MCP bridge, so repeat queries skip rate-limited engines, page fetches, decision calls and redundant AI overviews.
  const cache = createSourceCache();
  const contentCache = createValueCache<string>(10 * 60_000, 120, Date.now, (value) => value);
  const decisionCache = createValueCache<unknown>(10 * 60_000, 600);
  const summaryCache = createValueCache<CachedSummary>(10 * 60_000, 80);
  // The entity card an engine's page showed, next to the source cache that holds its results (same 5 minutes); `null`: the page had none.
  const knowledgeCache = createValueCache<Omit<KnowledgeCandidate, 'source'> | null>(5 * 60_000, 200);
  // Cached merged config in SW memory; invalidated immediately on any local config write.
  let cachedConfig: FusionConfig | null = null;
  const getConfig = async (): Promise<FusionConfig> => cachedConfig ?? (cachedConfig = await loadConfig());
  // Google's result links are wrapped (`/goto?url=…`); this reads where one leads without waiting for the page. Absent where the browser has no webRequest.
  const redirectTarget = browser.webRequest?.onBeforeRedirect
    ? createRedirectTarget({ onBeforeRedirect: browser.webRequest.onBeforeRedirect as unknown as RedirectEvents, fetch: (input, init) => fetch(input, init) })
    : undefined;
  const makeEnv = (): Env => ({
    // One Env is one search (or one overview, or one MCP request): to a model gateway that asks for a session id, one conversation.
    fetch: withGatewayHeaders((input, init) => fetch(input, init)),
    redirectTarget,
    runBrowserEngine,
    cache,
    contentCache,
    decisionCache,
    summaryCache,
    knowledgeCache,
    loadBlocklists: loadBlocklistRules,
    // The AI overview is written in the browser's language unless the settings say otherwise. Read at each search, so a changed browser language counts at once.
    browserLanguage: browserLanguage(),
    // The few sentences core writes for the user (why a feature was skipped), in the interface language.
    messages: coreMessagesFor(),
  });

  // What the website may ask of the extension. Every request is checked in lib/webBridge.ts; see docs/internals/web-app.md.
  const ACADEMIC_LANGUAGE_KEY = 'academicLanguage';
  const webBridge = createWebBridgeHandlers({
    extensionId: browser.runtime.id,
    version: browser.runtime.getManifest().version,
    sites: WEB_SITES,
    uiSource: loadUiSource,
    favicon: async (host) => (await handleFaviconMessage({ type: 'kiwi:favicon', host })).src,
    focusWorker,
    updateSettings: handleConfigUpdate,
    loadPreferences: async () => preferenceValues(await browser.storage.local.get(observedKeys)),
    savePreferences: (values) => syncService.saveUiPreferences(values),
    loadAcademicLanguage: async () => ((await browser.storage.local.get(ACADEMIC_LANGUAGE_KEY))[ACADEMIC_LANGUAGE_KEY] === 'en' ? 'en' : 'any'),
    saveAcademicLanguage: (language) => syncService.saveUiPreferences({ [ACADEMIC_LANGUAGE_KEY]: language }),
    openLocal: async (tabId, query, mode) => { await browser.tabs.update(tabId, { url: localSearchUrl(appUrl, query, mode) }); },
    openOptions: async (section) => { await browser.tabs.create({ url: browser.runtime.getURL('/options.html') + (section ? `#${section}` : '') }); },
  });
  // When the website cannot be reached the tab can open the extension's own interface instead. Off unless the user turned it on, which also
  // asks for the one optional permission it needs; the listener starts as soon as the permission exists.
  let watchingSite = false;
  const onSiteNavigationError = async (details: FailedNavigation) => {
    const search = searchFromFailedNavigation(details, SITE_ORIGIN);
    if (!search || (await loadUiSource()) !== 'site' || !(await loadUiFallback())) return;
    await browser.tabs.update(details.tabId, { url: localSearchUrl(appUrl, search.query, search.mode) });
  };
  const watchSiteNavigation = () => {
    if (watchingSite || !browser.webNavigation) return;
    watchingSite = true;
    browser.webNavigation.onErrorOccurred.addListener((details) => void onSiteNavigationError(details), { url: [{ hostEquals: new URL(SITE_ORIGIN).hostname }] });
  };
  watchSiteNavigation();
  browser.permissions?.onAdded?.addListener(watchSiteNavigation);

  // What was sent to each website tab. A summary a website asks for is built from this, never from what the page sends back (lib/webEvidence.ts).
  const evidence = createEvidenceStore(sessionEvidenceStorage());
  browser.tabs.onRemoved.addListener((tabId) => evidence.forget(tabId));

  // Open streams and push ports of website pages: capped, so one page cannot hold the service worker with an unbounded number of them,
  // and tracked, so they can all be closed when the extension is set to use its own interface.
  const MAX_WEB_PORTS = 8;
  const webStreamPorts = new Set<ReturnType<typeof browser.runtime.connect>>();
  const webPushPorts = new Set<ReturnType<typeof browser.runtime.connect>>();
  const cutWebPages = () => {
    for (const port of [...webStreamPorts, ...webPushPorts]) { try { port.disconnect(); } catch { /* already gone */ } }
    webStreamPorts.clear();
    webPushPorts.clear();
  };

  // Device sync service: owns the SyncEngine, IndexedDB state, and dual-browser WebRTC/relay transport.
  const syncService = new SyncService({ applyRemoteConfigPatches });
  setOnLocalSyncChanges((changes) => {
    void syncService.recordLocalChanges(changes);
  });
  void syncService.init();

  browser.runtime.onInstalled.addListener(({ reason }) => {
    registerSearchRedirectRule();
    // A new install opens the onboarding page; an update never does (existing users rerun it from the settings page).
    if (reason === 'install') void browser.tabs.create({ url: browser.runtime.getURL('/onboarding.html') }).catch(() => {});
  });
  browser.runtime.onStartup.addListener(registerSearchRedirectRule);
  registerSearchRedirectRule();

  // Subscribed block lists: brought up to date whenever the worker starts (browser start included; a no-op unless one is due),
  // every few hours by alarm, and when a subscription is switched on or added.
  const refreshSubscribedLists = () => void refreshDueBlocklists().catch(() => {});
  refreshSubscribedLists();
  // `alarms.create` with a name in use starts that alarm over, and the worker is restarted more often than the alarm's period.
  void browser.alarms.get('blocklist-refresh').then((alarm) => {
    if (!alarm) browser.alarms.create('blocklist-refresh', { delayInMinutes: 60, periodInMinutes: 360 });
  });

  browser.omnibox.setDefaultSuggestion({ description: t('omnibox.suggestion') });
  // `k` opens the interface the user chose: the website, or the extension's own page.
  browser.omnibox.onInputEntered.addListener((text, disposition) => {
    void (async () => {
      const url = (await loadUiSource()) === 'local' ? localSearchUrl(appUrl, text, 'web') : siteSearchUrl(text, 'web');
      if (disposition === 'currentTab') {
        const [tab] = await browser.tabs.query({ active: true, currentWindow: true });
        if (tab?.id !== undefined) { await browser.tabs.update(tab.id, { url }); return; }
        await browser.tabs.create({ url, active: true });
        return;
      }
      await browser.tabs.create({ url, active: disposition === 'newForegroundTab' });
    })();
  });
  // The toolbar button always opens the extension's own interface: the way that works whatever happens to the website.
  const toolbarButton = browser.action ?? (browser as unknown as { browserAction?: typeof browser.action }).browserAction;
  toolbarButton?.onClicked.addListener(() => { void browser.tabs.create({ url: appUrl, active: true }); });

  browser.runtime.onMessage.addListener((msg, sender, sendResponse) => {
    const kind = (msg as { type?: unknown } | null)?.type;
    if (kind === 'kiwi-web:hello') { void answer(webBridge.hello(sender)).then(sendResponse); return true; }
    if (kind === 'kiwi-web:request') {
      const { method, params } = msg as { method?: unknown; params?: unknown };
      void answer(webBridge.request(method, params, sender)).then(sendResponse);
      return true;
    }
    if (typeof (msg as { type?: string })?.type !== 'string' || !(msg as { type: string }).type.startsWith('kiwi:')) return false;
    // A page of the website has the extension's identity through its content script, but none of the extension's own messages.
    if (webBridge.isSender(sender)) return false;
    const type = (msg as { type: string }).type;
    if (type === 'kiwi:save-ui-preferences') {
      if (!isExtensionPageSender(sender, browser.runtime.id, browser.runtime.getURL('/'))) return false;
      const { values, language } = msg as { values?: unknown; language?: unknown };
      const patch = language === 'any' || language === 'en' ? { [ACADEMIC_LANGUAGE_KEY]: language } : parsePreferenceSave(values);
      if (!patch) {
        sendResponse({ ok: false, error: 'Invalid preference save' });
        return false;
      }
      void syncService.saveUiPreferences(patch)
        .then(() => sendResponse({ ok: true }))
        .catch((error) => sendResponse({ ok: false, error: error instanceof Error ? error.message : String(error) }));
      return true;
    }
    if (isConfigUpdateMessage(msg)) {
      if (!isExtensionPageSender(sender, browser.runtime.id, browser.runtime.getURL('/'))) return false;
      void handleConfigUpdate(msg).then(sendResponse).catch((error) => sendResponse({ ok: false, error: String(error) }));
      return true;
    }
    if (isSyncRuntimeMessage(msg)) {
      if (!isExtensionPageSender(sender, browser.runtime.id, browser.runtime.getURL('/'))) return false;
      void syncService.handleMessage(msg).then(sendResponse).catch((error) => sendResponse({ ok: false, error: String(error) }));
      return true;
    }
    if (type === 'kiwi:list-llm-models') {
      if (!isExtensionPageSender(sender, browser.runtime.id, browser.runtime.getURL('/'))) return false;
      void handleLlmModels(msg).then(sendResponse);
      return true;
    }
    const reply =
      type === 'kiwi:favicon'
        ? handleFaviconMessage(msg)
        : type === 'kiwi:test-llm'
          ? handleLlmTest(msg)
          : type === 'kiwi:test-decision'
            ? handleDecisionTest(msg)
            : type === 'kiwi:blocklist-refresh'
              ? handleBlocklistMessage(msg)
              : handleWorkerMessage(msg, sender);
    void reply.then(sendResponse).catch((error) => sendResponse({ error: String(error) }));
    return true;
  });
  browser.tabs.onRemoved.addListener(forgetWorkerTab);
  browser.tabs.onDetached.addListener(forgetWorkerTab);
  browser.tabs.onUpdated.addListener(handleWorkerTabUpdated);

  browser.runtime.onConnect.addListener((port) => {
    if (port.name === 'kiwi-sync-transport') {
      if (!isSyncOffscreenSender(port.sender, browser.runtime.id, browser.runtime.getURL('/'))) { port.disconnect(); return; }
      syncService.attachOffscreenPort(port);
      return;
    }
    if (port.name === 'web-push') {
      if (!webBridge.isSender(port.sender) || webPushPorts.size >= MAX_WEB_PORTS) { port.disconnect(); return; }
      void webBridge.allowed(port.sender).then((ok) => {
        if (!ok) { port.disconnect(); return; }
        webPushPorts.add(port);
        port.onDisconnect.addListener(() => webPushPorts.delete(port));
      });
      return;
    }
    if (port.name !== 'search' && port.name !== 'summary') return;
    const trusted = isExtensionPageSender(port.sender, browser.runtime.id, browser.runtime.getURL('/'));
    const fromWeb = !trusted && webBridge.isSender(port.sender);
    if (!trusted && !fromWeb) { port.disconnect(); return; }
    if (fromWeb) {
      if (webStreamPorts.size >= MAX_WEB_PORTS) { port.disconnect(); return; }
      webStreamPorts.add(port);
      port.onDisconnect.addListener(() => { webStreamPorts.delete(port); });
    }
    // A page of the website is let in only while the extension is set to use the website.
    const admitted = fromWeb ? webBridge.allowed(port.sender).then((ok) => { if (!ok) port.disconnect(); return ok; }) : Promise.resolve(true);
    let ctrl: AbortController | null = null;
    let summaryCtrl: AbortController | null = null;
    const webTab = fromWeb ? port.sender?.tab?.id : undefined;
    const post = (m: PortMessage) => {
      if (webTab !== undefined) evidence.record(webTab, m);
      try {
        port.postMessage(m);
      } catch {
        ctrl?.abort();
      }
    };
    port.onDisconnect.addListener(() => { ctrl?.abort(); summaryCtrl?.abort(); });
    port.onMessage.addListener(async (received) => {
      let raw: unknown = received;
      if (!raw || typeof raw !== 'object') return;
      if (!(await admitted)) return;
      if (fromWeb) {
        // The interface of the extension is trusted with the shape of what it sends; a website is not. What comes out is a copy built from checked fields.
        raw = port.name === 'summary' ? parseSummaryStreamMessage(raw) : parseSearchStreamMessage(raw);
        if (!raw) { post({ type: 'fatal', error: t('newtab.session.invalidRequest') }); return; }
      }
      const req = raw as SearchRequest;
      if (req.type === 'keepalive') return;
      if (req.type === 'stop-summary') { summaryCtrl?.abort(); return; }
      if (port.name === 'summary') {
        const asked = parseSummaryRequest(raw);
        // A website names results by key; what is summarized is the extension's own copy of them.
        const request = asked && webTab !== undefined ? await evidence.resolve(webTab, asked) : asked;
        if (!request) { post({ type: 'fatal', error: t('newtab.session.invalidRequest') }); return; }
        ctrl?.abort();
        const current = (ctrl = new AbortController());
        try {
          const config = await getConfig();
          if (current.signal.aborted) return;
          if (config.summary.provider !== 'chrome-builtin' && !llmUsable(config.llm)) {
            post({ type: 'fatal', error: t('newtab.session.summaryUnavailable') }); return;
          }
          if (!request.results.some((r) => !r.hidden && (r.snippet || r.content))) {
            post({ type: 'fatal', error: t('newtab.session.summaryNoEvidence') }); return;
          }
          await summarizeSnapshot(request.query, request.results, config, makeEnv(), {
            mode: request.mode, news: request.news, reuse: request.reuse, skipCache: !request.reuse, summaryAt: request.summaryAt, signal: current.signal,
            onEvent: (event) => { if (!current.signal.aborted) post({ type: 'event', event }); },
            onSnapshot: (results, summaryAt) => { if (!current.signal.aborted) post({ type: 'summary-snapshot', results, summaryAt }); },
          });
        } catch (error) {
          if (!current.signal.aborted) post({ type: 'fatal', error: error instanceof Error ? error.message : String(error) });
        }
        return;
      }
      if (req.type !== 'search') return;
      if (typeof req.query !== 'string' || !req.query.trim() || req.query.length > 4096) {
        post({ type: 'fatal', error: t('newtab.session.invalidRequest') }); return;
      }
      ctrl?.abort();
      summaryCtrl?.abort();
      const current = (ctrl = new AbortController());
      const overview = (summaryCtrl = new AbortController());
      const deferredSources = new Set<SourceId>();
      let searchFinished = false;
      let resolveDeferred!: () => void;
      const deferredSettled = new Promise<void>((resolve) => {
        resolveDeferred = resolve;
      });
      const maybeResolveDeferred = () => {
        if (searchFinished && deferredSources.size === 0) resolveDeferred();
      };
      try {
        const config = await getConfig();
        if (current.signal.aborted) return;
        const sources = usableSources(config, true, req.mode ?? 'web').filter((source) => source.modes.includes(req.mode ?? 'web') && (!req.sources || req.sources.includes(source.id)));
        post({ type: 'readiness', enabled: sources.filter((source) => source.reason !== 'disabled').length, ready: sources.filter((source) => !source.reason).length });
        await runSearch(req.query, configForPage(config, req.phases), makeEnv(), {
          mode: req.mode,
          language: req.language,
          news: req.news,
          refresh: req.refresh,
          sources: req.sources,
          summarize: req.summarize,
          summarySignal: overview.signal,
          onSummarySnapshot: (results, summaryAt) => { if (!current.signal.aborted) post({ type: 'summary-snapshot', results, summaryAt }); },
          softDeadlineMs: UI_SOFT_DEADLINE_MS,
          detachSummary: !!req.phases,
          signal: current.signal,
          onEvent: (event) => {
            recordSourceStatus(event);
            if (event.type === 'source_blocked') deferredSources.add(event.source);
            // Sources still running at the soft deadline report after `done`; keep the port open for them.
            if (event.type === 'done') {
              for (const stat of event.result.sourceStats) if (stat.status === 'late') deferredSources.add(stat.source);
            }
            if (event.type === 'late_results' || event.type === 'source_error') deferredSources.delete(event.source);
            maybeResolveDeferred();
            if (!current.signal.aborted) post({ type: 'event', event });
          },
        });
        searchFinished = true;
        maybeResolveDeferred();
        if (deferredSources.size > 0 && !current.signal.aborted) {
          let onAbort!: () => void;
          const aborted = new Promise<void>((resolve) => {
            onAbort = resolve;
            current.signal.addEventListener('abort', onAbort, { once: true });
          });
          if (current.signal.aborted) onAbort();
          await Promise.race([deferredSettled, aborted]);
          current.signal.removeEventListener('abort', onAbort);
        }
      } catch (e) {
        if (!current.signal.aborted) post({ type: 'fatal', error: e instanceof Error ? e.message : String(e) });
      }
    });
  });

  // Keep trying to reach the local MCP server (cheap no-op when connected).
  void ensureBridge(makeEnv);
  browser.alarms.create('bridge', { periodInMinutes: 0.5 });
  browser.alarms.create('fusion-worker-gc', { periodInMinutes: 1 });
  browser.alarms.onAlarm.addListener((a) => {
    if (a.name === 'bridge') void ensureBridge(makeEnv);
    else if (a.name === 'fusion-worker-gc') void collectIdleWorkers();
    else if (a.name === 'blocklist-refresh') refreshSubscribedLists();
  });
  browser.storage.onChanged.addListener((changes, area) => {
    if (area === 'local' && changes[UI_SOURCE_KEY]) {
      registerSearchRedirectRule();
      if (parseUiSource(changes[UI_SOURCE_KEY].newValue) === 'local') cutWebPages();
    }
    if (area === 'local' && webPushPorts.size && observedKeys.some((key) => key in changes)) {
      const changed = preferenceValues(Object.fromEntries(observedKeys.filter((key) => key in changes).map((key) => [key, changes[key].newValue])));
      for (const port of webPushPorts) {
        try { port.postMessage({ name: 'prefs', data: changed }); } catch { webPushPorts.delete(port); }
      }
    }
    if (area === 'local' && 'config' in changes) cachedConfig = null;
    if (changes.bridge) void ensureBridge(makeEnv);
    if (area === 'local' && subscriptionsChanged(changes.config)) refreshSubscribedLists();
  });
});
