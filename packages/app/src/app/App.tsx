import type { NewsOptions, SearchMode } from '@kiwi-search/core';
import { useCallback, useEffect, useLayoutEffect, useMemo, useRef, useState } from 'react';
import { useKiwiHost } from '../lib/hostContext';
import { type AcademicLanguage } from '../lib/academicLanguage';
import { readPageParams, writePageLocation, type LocationStyle } from '../lib/pageLocation';
import { t } from '../i18n';
import { ClockIcon, CloseIcon, RotateIcon } from '../lib/icons';
import type { DomainPreferenceUndo } from '@kiwi-search/protocol';
import { captureReadingPosition, createSnapshotCache, rememberQuery, restoreReadingPosition, type ReadingPosition } from '../lib/searchHistory';
import { getUiPreferences, initializeUiPreferences, useUiPreferences } from '../lib/uiPreferences';
import { summaryWorking, type SearchState } from '../lib/searchState';
import { KiwiLogo } from '../lib/KiwiLogo';
import { formatNewsDate, parseNewsOptions } from '../lib/news';
import { extractQuickAnswer } from '../lib/quickAnswer';
import { filterSince, hasCjk, modeHasOverview, modeLabel, parseMode, pickLandmarks, sinceYears, sortPapers, splitPlatforms, splitResults, type PaperSort } from '../lib/results';
import { decideSuggestion, type SuggestionAction } from '../lib/suggestion';
import { useMediaQuery, WIDE_RAIL_QUERY } from '../lib/useMediaQuery';
import { useSearchSession } from '../lib/useSearchSession';
import { Landmarks, PlanLine } from './AcademicPlan';
import { ImageResults } from './ImageResults';
import { KnowledgeCard } from './KnowledgeCard';
import { ModeTabs } from './ModeTabs';
import { NewsToolbar } from './NewsToolbar';
import { PlatformStrip } from './PlatformStrip';
import { NoteResults } from './NoteResults';
import { Overview } from './Overview';
import { QuickAnswer } from './QuickAnswer';
import { QuickSettings } from './QuickSettings';
import './frontendUx.css';
import { HiddenResults, ResultList } from './Results';
import { SearchBox } from './SearchBox';
import { EmptyState, FatalError, ListSkeleton, StatusLine, SuggestionLine } from './Status';

type History = 'push' | 'replace' | 'none';
type SiteFilter = { kind: 'only' | 'exclude'; domain: string } | null;
interface ViewSnapshot {
  historyExpired: boolean; state: SearchState | null; input: string; mode: SearchMode; newsOptions: NewsOptions;
  since?: number; sort: PaperSort; academicLanguage: AcademicLanguage;
  overviewExpanded: boolean; expandedSnippetKeys: string[]; hiddenExpanded: boolean; selectedImage: string | null; siteFilter: SiteFilter; position: ReadingPosition;
}
function initialFromUrl() {
  const params = readPageParams(location);
  const year = Number(params.get('since'));
  return { query: params.get('q') ?? '', mode: parseMode(params.get('m')), news: parseNewsOptions(params),
    since: Number.isInteger(year) && year >= 1900 && year <= new Date().getFullYear() ? year : undefined,
    paperSort: params.get('paperSort') === 'citations' ? 'citations' as const : 'relevance' as const };
}
function entryUrl(style: LocationStyle, query: string, mode: SearchMode, news: NewsOptions, since?: number, sort: PaperSort = 'relevance') {
  const extra: Record<string, string> = {};
  if (mode === 'news' && news.range && news.range !== 'any') extra.range = news.range;
  if (mode === 'news' && news.sort === 'date') extra.sort = news.sort;
  if (mode === 'academic') {
    if (since) extra.since = String(since);
    if (sort === 'citations') extra.paperSort = sort;
  }
  return writePageLocation(location.href, style, { query, mode, extra });
}
const domainMatches = (host: string, domain: string) => host === domain || host.endsWith(`.${domain}`);
const resultHost = (url: string) => { try { return new URL(url).hostname.toLowerCase().replace(/^www\./, ''); } catch { return ''; } };

export default function App() {
  const host = useKiwiHost();
  const initial = useMemo(initialFromUrl, []);
  const [input, setInput] = useState(initial.query);
  const [mode, setMode] = useState<SearchMode>(initial.mode);
  const [newsOptions, setNewsOptions] = useState<NewsOptions>(initial.news);
  const newsRef = useRef(initial.news);
  const [hoverCite, setHoverCite] = useState<number | null>(null);
  const [since, setSince] = useState<number | undefined>(initial.since);
  const [sort, setSort] = useState<PaperSort>(initial.paperSort);
  // The academic tab's language limit, remembered between visits. The ref is what a search reads, so `go` does not change with it.
  const [academicLanguage, setAcademicLanguage] = useState<AcademicLanguage>('any');
  const languageRef = useRef<AcademicLanguage>('any');
  const { state, search, reset, stop, restore, summarize, stopSummary } = useSearchSession();
  const { preferences } = useUiPreferences();
  const [recentQueries, setRecentQueries] = useState<string[]>([]);
  const [overviewExpanded, setOverviewExpanded] = useState(false);
  const [expandedSnippetKeys, setExpandedSnippetKeys] = useState<string[]>([]);
  const [hiddenExpanded, setHiddenExpanded] = useState(false);
  const [selectedImage, setSelectedImage] = useState<string | null>(null);
  const [siteFilter, setSiteFilter] = useState<SiteFilter>(null);
  const [domainOverrides, setDomainOverrides] = useState<Record<string, 'block' | 'boost'>>({});
  const [notice, setNotice] = useState<{ text: string; undo?: DomainPreferenceUndo; previous?: 'block' | 'boost' } | null>(null);
  const [historyExpired, setHistoryExpired] = useState(false);
  const [restoreTick, setRestoreTick] = useState(0);
  const railRef = useRef<HTMLDivElement>(null);
  const resultsRef = useRef<HTMLDivElement>(null);
  const prevResultsDocTop = useRef<number | null>(null);
  const undoButton = useRef<HTMLButtonElement>(null);
  const navigationRevision = useRef(0);
  const snapshots = useRef(createSnapshotCache<ViewSnapshot>());
  const entryId = useRef<string>(window.history.state?.kiwiEntry ?? crypto.randomUUID());
  const reading = useRef<ReadingPosition>({ y: 0 });
  const pendingPosition = useRef<ReadingPosition | null>(null);
  const view = useRef<ViewSnapshot | null>(null);
  view.current = { historyExpired, state, input, mode, newsOptions, since, sort, academicLanguage, overviewExpanded, expandedSnippetKeys, hiddenExpanded, selectedImage, siteFilter, position: reading.current };
  const saveSnapshot = useCallback(() => {
    if (view.current) snapshots.current.put(entryId.current, { ...view.current, position: captureReadingPosition() });
  }, []);
  const writeEntry = useCallback((url: string, how: History) => {
    if (how === 'none') return;
    if (how === 'push' && url !== location.href) {
      entryId.current = crypto.randomUUID();
      window.history.pushState({ kiwiEntry: entryId.current }, '', url);
    } else window.history.replaceState({ ...window.history.state, kiwiEntry: entryId.current }, '', url);
  }, []);
  // A moved search: the page switched tabs by itself, and the line says so and offers the way back.
  const [moved, setMoved] = useState<{ query: string; mode: SearchMode } | null>(null);
  // Only a search the user typed (or the page was opened with) may move by itself, never a Back or a reload.
  const autoAllowed = useRef(false);
  const declinedQuery = useRef<string | null>(null);

  const go = useCallback(
    (query: string, nextMode: SearchMode, history: History, opts: { auto?: boolean; typed?: boolean; news?: NewsOptions; refresh?: boolean; since?: number; sort?: PaperSort; summarize?: boolean } = {}) => {
      const q = query.trim();
      if (!q) return;
      navigationRevision.current++;
      saveSnapshot();
      const nextNews = opts.news ?? newsRef.current;
      newsRef.current = nextNews;
      setNewsOptions(nextNews);
      autoAllowed.current = !!opts.typed && nextMode === 'web';
      if (!opts.auto) setMoved(null);
      setInput(q); setMode(nextMode); setHoverCite(null);
      setSince(opts.since); setSort(opts.sort ?? 'relevance');
      setOverviewExpanded(false); setExpandedSnippetKeys([]); setHiddenExpanded(false); setSelectedImage(null); setSiteFilter(null); setHistoryExpired(false);
      pendingPosition.current = { y: 0 }; reading.current = { y: 0 };
      document.title = `${q} - Kiwi Search`;
      writeEntry(entryUrl(host.urlStyle, q, nextMode, nextNews, opts.since, opts.sort), history);
      if (opts.typed && getUiPreferences().recentQueries) setRecentQueries((items) => rememberQuery(items, q));
      search(q, nextMode, nextMode === 'academic' ? languageRef.current : undefined, nextMode === 'news' ? nextNews : undefined, opts.refresh,
        { summarize: opts.summarize ?? getUiPreferences().summaryMode === 'auto' });
    }, [search, saveSnapshot, writeEntry],
  );

  useEffect(() => {
    let cancelled = false;
    const revision = navigationRevision.current;
    window.history.replaceState({ ...window.history.state, kiwiEntry: entryId.current }, '', location.href);
    const previous = window.history.scrollRestoration;
    window.history.scrollRestoration = 'manual';
    void Promise.all([host.academicLanguage.load(), initializeUiPreferences()]).then(([saved]) => {
      if (cancelled || revision !== navigationRevision.current) return;
      languageRef.current = saved; setAcademicLanguage(saved);
      if (initial.query) {
        const navigation = performance.getEntriesByType('navigation')[0] as PerformanceNavigationTiming | undefined;
        if (navigation?.type === 'back_forward') setHistoryExpired(true);
        else go(initial.query, initial.mode, 'replace', { news: initial.news, since: initial.since, sort: initial.paperSort });
      }
    }).catch(() => {
      if (cancelled || revision !== navigationRevision.current) return;
      setNotice({ text: t('ux.history.loadError') });
      if (initial.query) {
        const navigation = performance.getEntriesByType('navigation')[0] as PerformanceNavigationTiming | undefined;
        if (navigation?.type === 'back_forward') setHistoryExpired(true);
        else go(initial.query, initial.mode, 'replace', { news: initial.news, since: initial.since, sort: initial.paperSort, summarize: false });
      }
    });
    return () => { cancelled = true; window.history.scrollRestoration = previous; };
  }, [go, initial]);

  useEffect(() => {
    const onPopState = () => {
      navigationRevision.current++;
      saveSnapshot();
      // An entry this page wrote carries `kiwiEntry`. One without it was made by the browser: the user typed a new address into the page's tab (a fragment navigation).
      const fresh = window.history.state?.kiwiEntry === undefined;
      entryId.current = window.history.state?.kiwiEntry ?? crypto.randomUUID();
      autoAllowed.current = false; setMoved(null); setHoverCite(null);
      const saved = snapshots.current.get(entryId.current);
      if (saved) {
        newsRef.current = saved.newsOptions; languageRef.current = saved.academicLanguage;
        setInput(saved.input); setMode(saved.mode); setNewsOptions(saved.newsOptions);
        setSince(saved.since); setSort(saved.sort); setAcademicLanguage(saved.academicLanguage);
        setOverviewExpanded(saved.overviewExpanded); setExpandedSnippetKeys(saved.expandedSnippetKeys); setHiddenExpanded(saved.hiddenExpanded); setSelectedImage(saved.selectedImage); setSiteFilter(saved.siteFilter);
        if (saved.state) restore(saved.state); else reset();
        document.title = saved.state ? `${saved.state.query} - Kiwi Search` : 'Kiwi Search';
        pendingPosition.current = saved.position; setHistoryExpired(saved.historyExpired);
      } else {
        const next = initialFromUrl();
        reset(); setInput(next.query); setMode(next.mode); setNewsOptions(next.news); newsRef.current = next.news;
        setSince(next.since); setSort(next.paperSort); setSiteFilter(null); setSelectedImage(null); setOverviewExpanded(false); setExpandedSnippetKeys([]); setHiddenExpanded(false);
        setHistoryExpired(!!next.query && !fresh); pendingPosition.current = { y: 0 };
        document.title = next.query ? `${next.query} - Kiwi Search` : 'Kiwi Search';
        // A new address is a new search; only going back or forward to an entry whose results are gone shows the "expired" notice.
        if (fresh && next.query) go(next.query, next.mode, 'replace', { news: next.news, since: next.since, sort: next.paperSort });
      }
      setRestoreTick((value) => value + 1);
    };
    window.addEventListener('popstate', onPopState);
    const onScroll = () => { reading.current = captureReadingPosition(); };
    window.addEventListener('scroll', onScroll, { passive: true });
    return () => { window.removeEventListener('popstate', onPopState); window.removeEventListener('scroll', onScroll); };
  }, [saveSnapshot, restore, reset, go]);

  useLayoutEffect(() => {
    const position = pendingPosition.current ?? reading.current;
    restoreReadingPosition(position); pendingPosition.current = null;
    reading.current = captureReadingPosition();
    const resultsEl = resultsRef.current;
    prevResultsDocTop.current = resultsEl ? resultsEl.getBoundingClientRect().top + window.scrollY : null;
  }, [state?.results, restoreTick, since, sort, siteFilter, domainOverrides]);

  useEffect(() => { if (!preferences.recentQueries) setRecentQueries([]); }, [preferences.recentQueries]);
  useEffect(() => { if (preferences.summaryMode === 'off') stopSummary(); }, [preferences.summaryMode, stopSummary]);

  const goHome = () => {
    navigationRevision.current++;
    saveSnapshot(); reset(); setInput(''); setHistoryExpired(false); setSiteFilter(null); setSelectedImage(null);
    writeEntry(entryUrl(host.urlStyle, '', mode, newsRef.current), 'push'); document.title = 'Kiwi Search';
    pendingPosition.current = { y: 0 }; setRestoreTick((value) => value + 1);
  };
  const pushSearchView = (nextMode: SearchMode, news: NewsOptions, nextSince?: number, nextSort?: PaperSort) => {
    const query = readPageParams(location).get('q') ?? '';
    writeEntry(entryUrl(host.urlStyle, query, nextMode, news, nextSince, nextSort), 'push');
  };
  const changeAcademicFilters = (nextSince: number | undefined, nextSort: PaperSort) => {
    navigationRevision.current++;
    saveSnapshot(); setSince(nextSince); setSort(nextSort);
    pushSearchView(mode, newsRef.current, nextSince, nextSort);
  };
  const domainOverridesRef = useRef(domainOverrides);
  domainOverridesRef.current = domainOverrides;
  const onSiteAction = useCallback(async (action: 'only' | 'exclude' | 'block' | 'boost', domain: string) => {
    if (action === 'only' || action === 'exclude') { setSiteFilter({ kind: action, domain }); return; }
    const undo = await host.domainPreference(action, domain);
    setNotice({ text: t(action === 'block' ? 'ux.site.blocked' : 'ux.site.boosted', { domain }), undo, previous: domainOverridesRef.current[domain] });
    setDomainOverrides((current) => ({ ...current, [domain]: action }));
  }, [host]);
  const onSnippetExpandedChange = useCallback((key: string, expanded: boolean) => {
    setExpandedSnippetKeys((keys) => expanded ? (keys.includes(key) ? keys : [...keys, key]) : keys.filter((item) => item !== key));
  }, []);
  const onSummarizeDefault = useCallback(() => summarize(), [summarize]);
  const onSummarizeFresh = useCallback(() => summarize({ fresh: true }), [summarize]);
  const onOpenWorker = useCallback((source: Parameters<typeof host.focusWorker>[0]) => host.focusWorker(source), [host]);
  useEffect(() => { if (notice?.undo) undoButton.current?.focus({ preventScroll: true }); }, [notice?.undo]);
  const undoSiteAction = async () => {
    if (!notice?.undo) return;
    const receipt = notice.undo; const previous = notice.previous;
    try {
      const changed = await host.undoDomainPreference(receipt);
      if (changed) setDomainOverrides((current) => { const next = { ...current }; if (previous) next[receipt.domain] = previous; else delete next[receipt.domain]; return next; });
      setNotice({ text: t(changed ? 'ux.site.undone' : 'ux.site.undoChanged') });
    } catch (error) { setNotice({ ...notice, text: t('ux.site.failed', { detail: error instanceof Error ? error.message : String(error) }) }); }
  };

  const changeMode = (next: SearchMode) => {
    if (next === mode) return;
    if (state) go(state.query, next, 'push');
    else {
      navigationRevision.current++; saveSnapshot(); setMode(next);
      pushSearchView(next, newsRef.current, since, sort);
    }
  };

  const changeNews = (next: NewsOptions) => {
    if (next.range === newsRef.current.range && next.sort === newsRef.current.sort) return;
    navigationRevision.current++;
    newsRef.current = next;
    setNewsOptions(next);
    if (state) go(state.query, 'news', 'push', { news: next });
    else { saveSnapshot(); pushSearchView('news', next); }
  };
  const refreshNews = () => {
    if (state) go(state.query, 'news', 'replace', { news: newsRef.current, refresh: true });
  };

  const changeLanguage = (next: AcademicLanguage) => {
    if (next === languageRef.current) return;
    navigationRevision.current++;
    languageRef.current = next;
    setAcademicLanguage(next);
    void host.academicLanguage.save(next);
    // The same search again with the new limit, in the same history entry.
    if (state?.mode === 'academic') go(state.query, 'academic', 'replace', { since, sort });
  };

  const suggestion: SuggestionAction | null = useMemo(
    () =>
      state
        ? decideSuggestion(
            { query: state.query, mode: state.mode, stage: state.stage, resultCount: state.results.length, suggest: state.suggest },
            { autoAllowed: autoAllowed.current, declinedQuery: declinedQuery.current },
          )
        : null,
    // eslint-disable-next-line react-hooks/exhaustive-deps
    [state?.query, state?.mode, state?.stage, state?.results.length, state?.suggest],
  );

  // Sure enough, and nothing on screen to take away: move to the tab the user is after, replacing this history entry.
  useEffect(() => {
    if (suggestion?.kind !== 'switch' || !state) return;
    setMoved({ query: state.query, mode: suggestion.mode });
    go(state.query, suggestion.mode, 'replace', { auto: true });
  }, [suggestion, state, go]);

  const stayOnWeb = () => {
    if (!moved) return;
    declinedQuery.current = moved.query;
    setMoved(null);
    go(moved.query, 'web', 'replace');
  };

  const idle = !state && !historyExpired;
  const effectiveResults = useMemo(() => {
    const rows = (state?.results ?? []).map((row) => Object.entries(domainOverrides).some(([domain, action]) => action === 'block' && domainMatches(resultHost(row.url), domain)) ? { ...row, hidden: { reason: 'blocked' as const } } : row);
    return rows.sort((a, b) => Number(Object.entries(domainOverrides).some(([domain, action]) => action === 'boost' && domainMatches(resultHost(b.url), domain))) - Number(Object.entries(domainOverrides).some(([domain, action]) => action === 'boost' && domainMatches(resultHost(a.url), domain))));
  }, [state?.results, domainOverrides]);
  const { visible: allVisible, hidden } = useMemo(() => splitResults(effectiveResults), [effectiveResults]);
  const visible = useMemo(() => siteFilter ? allVisible.filter((row) => domainMatches(resultHost(row.url), siteFilter.domain) === (siteFilter.kind === 'only')) : allVisible, [allVisible, siteFilter]);
  const citedUrls = useMemo(() => new Map(state?.citations.map((c) => [c.url, c.n]) ?? []), [state?.citations]);
  // With a right-hand column, everything the model writes goes there. A quick answer inserted above the first result would push the
  // results down just as the reader starts on them, so it is only split off where the column stacks above the results anyway.
  const wide = useMediaQuery(WIDE_RAIL_QUERY);
  const quickAnswer = useMemo(() => state && !wide ? extractQuickAnswer(state) : null, [wide, state?.mode, state?.summary, state?.summaryStatus, state?.citations]);
  const showOverview = !!state && preferences.summaryMode !== 'off' && modeHasOverview(state.mode);
  // The column holds everything the model writes; while there is nothing to show it renders nothing and `.rail:empty` hides it.
  // The entity card has no model behind it, so it shows with the overview off too.
  const showCard = !!state?.knowledge && state.mode === 'web';
  const showRail = showOverview || showCard;

  // On narrow viewports where `.rail` stacks above `.results`, compensate scroll position if the user has already scrolled
  // into the results so async overview loading/streaming (and internal height changes like the Expand toggle) never pushes
  // the result they are reading out of view.
  const compensateStackedRail = useCallback(() => {
    const rail = railRef.current;
    const resultsEl = resultsRef.current;
    if (!resultsEl) { prevResultsDocTop.current = null; return; }
    const resultsRect = resultsEl.getBoundingClientRect();
    const nextTop = resultsRect.top + window.scrollY;
    const prevTop = prevResultsDocTop.current;
    prevResultsDocTop.current = nextTop;
    if (prevTop === null || !rail) return;
    const delta = nextTop - prevTop;
    if (Math.abs(delta) < 0.5 || window.scrollY <= 40) return;
    const railRect = rail.getBoundingClientRect();
    if (railRect.bottom <= resultsRect.top + 24) {
      window.scrollBy({ top: delta, behavior: 'instant' });
      prevResultsDocTop.current = resultsEl.getBoundingClientRect().top + window.scrollY;
      reading.current = captureReadingPosition();
    }
  }, []);

  useLayoutEffect(() => {
    prevResultsDocTop.current = null;
  }, [state?.query, state?.mode, restoreTick]);

  useLayoutEffect(() => {
    compensateStackedRail();
  }, [compensateStackedRail, showRail, state?.knowledge, state?.summaryStatus, state?.summary, state?.summaryError, overviewExpanded]);

  useEffect(() => {
    const rail = railRef.current;
    if (!rail || !showRail || typeof ResizeObserver === 'undefined') return;
    const observer = new ResizeObserver(() => compensateStackedRail());
    observer.observe(rail);
    return () => observer.disconnect();
  }, [compensateStackedRail, showRail, state?.query, state?.mode]);
  // The papers the model named sit in their own block; the filters below apply to the rest.
  const landmarkResults = useMemo(() => (state?.mode === 'academic' ? pickLandmarks(visible, state.landmarks) : []), [state?.mode, state?.landmarks, visible]);
  const papers = useMemo(() => {
    const named = new Set(landmarkResults.map((r) => r.key));
    return sortPapers(filterSince(visible.filter((r) => !named.has(r.key)), since), sort);
  }, [visible, landmarkResults, since, sort]);
  const years = useMemo(() => sinceYears(), []);

  const shown = state?.mode === 'academic' ? papers : visible;
  // In a general search, posts pulled in from Zhihu / Xiaohongshu / WeChat gather in one "各平台怎么说" block after the first few results.
  const { platform: platformPosts, rest: listed } = useMemo(() => (state?.mode === 'web' ? splitPlatforms(shown) : { platform: [], rest: shown }), [state?.mode, shown]);
  const searching = !!state && (state.stage !== 'done' || state.running.length > 0) && !state.fatal;
  const retryCurrent = useCallback(() => {
    if (!state) return;
    go(state.query, state.mode, 'replace', { news: newsRef.current, since, sort });
  }, [state, go, since, sort]);
  const platformBetween = useMemo(
    () => (platformPosts.length ? { after: 3, node: <PlatformStrip key="platforms" results={platformPosts} hoverCite={hoverCite} citedUrls={citedUrls} onOpenTab={changeMode} /> } : undefined),
    // eslint-disable-next-line react-hooks/exhaustive-deps
    [platformPosts, hoverCite, citedUrls],
  );
  const baseLiveStatus = !state
    ? ''
    : state.fatal
      ? t('newtab.app.liveFailed', { error: state.fatal })
      : state.outcome === 'stopped'
        ? t('ux.status.stopped')
        : state.outcome === 'interrupted'
          ? t('ux.status.interrupted')
          : !searching
        ? t('newtab.app.liveDone', { mode: modeLabel(state.mode), count: visible.length })
        : t('newtab.app.liveSearching');
  // The overview draws nothing before its first words; this is the only place the wait is announced, and only to assistive technology.
  const overviewWait = state && showOverview && !state.summary && (state.summaryStatus === 'loading' || state.summaryStatus === 'starting')
    ? state.summaryStatus === 'starting' ? t('newtab.overview.starting') : t('newtab.overview.loading', { count: state.citations.length })
    : '';
  const liveStatus = overviewWait ? `${baseLiveStatus} ${overviewWait}`.trim() : baseLiveStatus;

  return (
    <div className={`page${idle ? ' idle' : ''}${state ? ` mode-${state.mode}` : ''}`} onClickCapture={(event) => {
      const link = (event.target as HTMLElement).closest<HTMLAnchorElement>('.results a, .overview a, .quick-answer a, a[data-result-link]');
      if (!preferences.openNewTab && link && /^https?:/.test(link.href) && event.button === 0 && !event.metaKey && !event.ctrlKey && !event.shiftKey && !event.altKey) {
        event.preventDefault(); saveSnapshot(); location.assign(link.href);
      }
    }}>
      {searching && <div className="progress" aria-hidden="true" />}
      <header className="topbar">
        <h1 className="brand">
          <a href={host.homeUrl} aria-label={t('brand.home')} onClick={(event) => { if (!event.metaKey && !event.ctrlKey && !event.shiftKey && !event.altKey) { event.preventDefault(); goHome(); } }}><KiwiLogo /></a>
        </h1>
        <SearchBox resetToken={`${entryId.current}:${restoreTick}`} value={input} onChange={(value) => { navigationRevision.current++; setInput(value); }} onSubmit={(query) => go(query ?? input, mode, 'push', { typed: true, since, sort })} recentQueries={preferences.recentQueries ? recentQueries : []} onClearRecent={() => setRecentQueries([])} />
        <QuickSettings />
      </header>
      <ModeTabs mode={mode} onChange={changeMode} />
      {mode === 'news' && <div className={idle ? 'news-idle-toolbar' : 'content mode-filters'}><NewsToolbar value={newsOptions} onChange={changeNews} onRefresh={state ? refreshNews : undefined} busy={searching} /></div>}
      {mode === 'academic' && <div className={idle ? 'news-idle-toolbar' : 'content mode-filters'}>
        <div className="toolbar" role="group" aria-label={t('newtab.app.filterLabel')}>
          <div className="chips">
            <button type="button" className="chip" aria-pressed={since === undefined} onClick={() => changeAcademicFilters(undefined, sort)}>
              {t('newtab.app.anyTime')}
            </button>
            {years.map((year) => (
              <button key={year} type="button" className="chip" aria-pressed={since === year} onClick={() => changeAcademicFilters(year, sort)}>
                {t('newtab.app.sinceYear', { year })}
              </button>
            ))}
          </div>
          <button type="button" className="chip" aria-pressed={sort === 'citations'} onClick={() => changeAcademicFilters(since, sort === 'citations' ? 'relevance' : 'citations')}>
            {t('newtab.app.sortByCitations')}
          </button>
        </div>
        <div className="chips lang-chips" role="group" aria-label={t('newtab.academic.languageLabel')}>
          <button type="button" className="chip" aria-pressed={academicLanguage === 'any'} onClick={() => changeLanguage('any')}>
            {t('newtab.academic.languageAny')}
          </button>
          <button type="button" className="chip" aria-pressed={academicLanguage === 'en'} onClick={() => changeLanguage('en')}>
            {t('newtab.academic.languageEn')}
          </button>
        </div>
      </div>}
      <p className="sr-only" role="status">
        {liveStatus}
      </p>

      {notice && <div className="ux-notice" role="status"><span>{notice.text}</span>{notice.undo && <button ref={undoButton} type="button" onClick={() => void undoSiteAction()}>{t('ux.site.undo')}</button>}<button type="button" className="icon-btn" aria-label={t('ux.notice.close')} onClick={() => setNotice(null)}><CloseIcon /></button></div>}
      {historyExpired && <main className="content"><div className="empty"><h3>{t('ux.history.expired')}</h3><p>{t('ux.history.expiredHint')}</p><button type="button" className="btn" onClick={() => go(input, mode, 'replace', { news: newsOptions, since, sort })}>{t('ux.status.retry')}</button></div></main>}
      {state && (
        <main className="content" aria-busy={searching}>
          <StatusLine
            state={state}
            visibleCount={shown.length + landmarkResults.length}
            onStop={stop} onRetry={retryCurrent}
            onOpenWorker={onOpenWorker}
            englishOnlyNoPlan={state.mode === 'academic' && academicLanguage === 'en' && !state.plan && hasCjk(state.query)}
          />
          <SuggestionLine moved={state.query === moved?.query && state.mode === moved?.mode ? moved : null} offer={moved ? null : suggestion?.kind === 'offer' ? suggestion.mode : null} onStayOnWeb={stayOnWeb} onSwitch={changeMode} />
          {state.fatal && <FatalError message={state.fatal} onRetry={retryCurrent} />}

          {/* On wide screens (>=80rem), the overview sits in the sticky right `.rail` so `.results` never shift while it streams. */}
          <div className={showRail ? 'body with-rail' : 'body'}>
            {showRail && (
              <div ref={railRef} className="rail">
                {showCard && <KnowledgeCard key={state.knowledge!.title} card={state.knowledge!} />}
                {/* Where the column stacks above the results, the quick answer leads it, ahead of what is left of the overview. */}
                {showOverview && quickAnswer && <QuickAnswer answer={quickAnswer} citations={state.citations} onHoverCite={setHoverCite} />}
                {showOverview && (quickAnswer && !quickAnswer.remainder
                  ? <Overview state={state} controlsOnly onHoverCite={setHoverCite} summaryMode={preferences.summaryMode} onRetry={onSummarizeDefault} onRefresh={onSummarizeFresh} onStop={stopSummary} />
                  : <Overview key={`${state.query}|${state.mode}|${state.startedAt}`} state={state} text={quickAnswer?.remainder} onHoverCite={setHoverCite} expanded={overviewExpanded} onExpandedChange={setOverviewExpanded} summaryMode={preferences.summaryMode} onGenerate={onSummarizeDefault} onRetry={onSummarizeDefault} onRefresh={onSummarizeFresh} onStop={stopSummary} />)}
                {/* The news overview's evidence time is a clock and a time, and "there is something newer" is the update button; their sentences are tooltips. */}
                {state.mode === 'news' && ((state.summary && state.news?.summaryAt) || (state.summaryStale && state.summaryStatus !== 'error')) && (
                  <div className="overview-meta">
                    {state.summary && state.news?.summaryAt && (() => {
                      const time = formatNewsDate(state.news.summaryAt) ?? state.news.summaryAt;
                      return <span className="overview-time" title={t('newtab.news.summaryAt', { time })}><ClockIcon />{time}</span>;
                    })()}
                    {state.summaryStale && state.summaryStatus !== 'error' && (
                      <button type="button" className="result-ux-button" title={t('newtab.news.summaryStale')} onClick={onSummarizeFresh} disabled={summaryWorking(state)}><RotateIcon />{t('ux.summary.refresh')}</button>
                    )}
                  </div>
                )}
              </div>
            )}
            <div ref={resultsRef} className="results">
              {siteFilter && <div className="active-filter"><span>{t(siteFilter.kind === 'only' ? 'ux.site.only' : 'ux.site.exclude', { domain: siteFilter.domain })}</span><button type="button" onClick={() => setSiteFilter(null)}>{t('ux.site.clear')}</button></div>}
              {state.mode === 'academic' && state.plan && <PlanLine plan={state.plan} />}
          {state.mode === 'academic' && <Landmarks results={landmarkResults} citedUrls={citedUrls} />}

              {shown.length === 0 && state.stage === 'searching' && !state.fatal && <ListSkeleton mode={state.mode} />}
              {shown.length === 0 && landmarkResults.length === 0 && state.stage !== 'searching' && !state.fatal && (
                <EmptyState mode={state.mode} waitingForVerification={state.blocked.length > 0} state={state} hiddenCount={hidden.length} filtered={!!siteFilter || since !== undefined} onClearFilters={() => { setSiteFilter(null); changeAcademicFilters(undefined, 'relevance'); }} onRetry={retryCurrent} />
              )}
              {shown.length > 0 &&
                (state.mode === 'images' ? (
                  <ImageResults results={shown} selectedUrl={selectedImage} onSelectedChange={setSelectedImage} />
                ) : state.mode === 'xiaohongshu' ? (
                  <NoteResults results={shown} />
                ) : (
                  <ResultList
                results={listed} siteMenu onSiteAction={onSiteAction}
                expandedSnippetKeys={expandedSnippetKeys} onSnippetExpandedChange={onSnippetExpandedChange}
                mode={state.mode}
                hoverCite={hoverCite}
                citedUrls={citedUrls}
                between={platformBetween}
              />
                ))}
              {state.mode !== 'images' && <HiddenResults results={hidden} mode={state.mode} open={hiddenExpanded} onOpenChange={setHiddenExpanded} />}
            </div>
          </div>
        </main>
      )}
    </div>
  );
}
