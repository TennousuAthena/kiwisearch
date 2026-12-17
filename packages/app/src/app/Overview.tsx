import { memo, useEffect, useId, useMemo, useRef, useState } from 'react';
import { OptionsLink } from './OptionsLink';
import { t } from '../i18n';
import { tr } from '../i18n/rich';
import { CheckIcon, ChevronDownIcon, CircleAlertIcon, CopyIcon, SparkleIcon, TriangleAlertIcon } from '../lib/icons';
import { renderSummaryBlocks } from '../lib/markdown';
import { summaryCopyText } from '../lib/resultUx';
import type { SearchState } from '../lib/searchState';
import { ResultPopover } from './ResultPopover';
import './resultUx.css';

interface Props {
  state: SearchState;
  /** The portion left after a quick answer, when one was extracted. */
  text?: string;
  summaryMarkdown?: string;
  hide?: boolean;
  /** Action row for a promoted quick answer, without rendering its text a second time. */
  controlsOnly?: boolean;
  onHoverCite: (n: number | null) => void;
  expanded?: boolean;
  onExpandedChange?: (expanded: boolean) => void;
  summaryMode?: 'auto' | 'on-demand' | 'off';
  onGenerate?: () => void;
  onStop?: () => void;
  onRetry?: () => void;
  /** Write a new overview from all the current results, offered while the early overview is on screen. */
  onRefresh?: () => void;
}

/** Each completed Markdown block keeps its DOM node stable across streaming ticks so text selection never resets. */
const MarkdownBlock = memo(function MarkdownBlock({ html }: { html: string }) {
  return <div className="md-block" dangerouslySetInnerHTML={{ __html: html }} />;
});

/** Bounded, non-intrusive overview: slim inline bar while preparing, incremental block streaming once text arrives. */
export const Overview = memo(function Overview({ state, text, summaryMarkdown, hide, controlsOnly = false, onHoverCite, expanded: controlledExpanded,
  onExpandedChange, summaryMode = 'auto', onGenerate, onStop, onRetry, onRefresh }: Props) {
  const id = useId();
  const bodyRef = useRef<HTMLDivElement>(null);
  const viewportRef = useRef<HTMLDivElement>(null);
  const [localExpanded, setLocalExpanded] = useState(false);
  const [tall, setTall] = useState(false);
  const [copyStatus, setCopyStatus] = useState<'idle' | 'done' | 'error'>('idle');
  const copyTimer = useRef<ReturnType<typeof setTimeout>>(undefined);
  useEffect(() => () => clearTimeout(copyTimer.current), []);
  const expanded = controlledExpanded ?? localExpanded;
  const setExpanded = (value: boolean) => { if (controlledExpanded === undefined) setLocalExpanded(value); onExpandedChange?.(value); };
  const markdown = summaryMarkdown ?? text ?? state.summary;
  const blocks = useMemo(() => markdown ? renderSummaryBlocks(markdown, state.citations) : [], [markdown, state.citations]);
  const hasBody = blocks.length > 0;
  const status = state.summaryStatus;
  const writing = status === 'loading' || status === 'starting' || status === 'streaming';
  const updating = !!state.summaryUpdate;
  const busy = writing || updating;
  const preparingOnly = !controlsOnly && !hasBody && (status === 'loading' || status === 'starting');
  const early = state.summaryPhase === 'preliminary' || state.summaryPhase === 'kept';
  // The overview says nothing about its own state in words. The spinner beside the title is on while it is still being written, while a
  // new one is written behind it, and while the early one waits for the rest of the results; the control row changes with the state
  // (Stop becomes Regenerate); a failed update is an icon with its reason on hover (`overview-warn`). Checked and kept, or finished: nothing.
  const working = busy || (state.summaryPhase === 'preliminary' && state.outcome === 'active' && status !== 'error' && status !== 'stopped');
  const updateFailed = !updating && state.summaryUpdateError ? t('resultUx.overview.updateFailed', { error: state.summaryUpdateError }) : null;
  const citations = useMemo(
    () => state.citations.filter((citation) => { try { return /^https?:$/.test(new URL(citation.url).protocol); } catch { return false; } }),
    [state.citations],
  );
  const canGenerate = state.stage === 'done' && state.results.some((result) => !result.hidden);

  // Observe size changes once per mounted body instead of tearing down and recreating ResizeObserver on every streamed token.
  useEffect(() => {
    const body = bodyRef.current;
    const viewport = viewportRef.current;
    if (!body || !viewport || expanded) return;
    const measure = () => setTall((prev) => {
      const next = body.scrollHeight > viewport.clientHeight + 1;
      return prev === next ? prev : next;
    });
    measure();
    const observer = new ResizeObserver(measure);
    observer.observe(body);
    observer.observe(viewport);
    return () => observer.disconnect();
  }, [hasBody, expanded]);

  if (hide) return null;
  if (summaryMode === 'off') return null;
  if (status === 'idle') {
    if (!canGenerate) return null;
    if (onGenerate) return <section className="overview overview-ux overview-compact" aria-label={t('newtab.overview.title')}>
      <button type="button" className="result-ux-button" onClick={onGenerate}><SparkleIcon />{t('resultUx.overview.generate')}</button>
    </section>;
    return <p className="overview-hint"><SparkleIcon />{tr('newtab.overview.configureHint', { tags: { link: (label) => <OptionsLink>{label}</OptionsLink> } })}</p>;
  }

  // Nothing is drawn until the first words arrive: no bar, no spinner, no empty card. The page announces the wait to screen readers.
  if (preparingOnly) return null;

  const highlight = (target: EventTarget) => {
    const n = (target as HTMLElement).closest('a.cite')?.getAttribute('data-n');
    onHoverCite(n ? Number(n) : null);
  };
  const copy = async () => {
    try { await navigator.clipboard.writeText(summaryCopyText(state.summary || markdown, citations, t('resultUx.overview.sourceList'))); setCopyStatus('done'); }
    catch { setCopyStatus('error'); }
    // The button itself shows it: a check for two seconds, or a warning (its sentence is the tooltip). Assistive technology gets the sentence.
    clearTimeout(copyTimer.current);
    copyTimer.current = setTimeout(() => setCopyStatus('idle'), 2000);
  };

  return (
    <section className={`overview overview-ux${controlsOnly ? ' overview-tools-only' : ''}`} aria-labelledby={controlsOnly ? undefined : `${id}-title`} aria-label={controlsOnly ? t('newtab.overview.title') : undefined}>
      {!controlsOnly && <div className="overview-head">
        <h2 id={`${id}-title`} className="overview-title"><SparkleIcon />{t('newtab.overview.title')}{working && <span className="spinner" aria-hidden="true" />}</h2>
        {updateFailed && <span className="overview-warn" role="img" aria-label={updateFailed} title={updateFailed}><TriangleAlertIcon /></span>}
      </div>}
      {!controlsOnly && <div ref={viewportRef} id={`${id}-body`} className={`overview-viewport${busy ? ' busy' : ''}${expanded ? ' expanded' : ''}`}>
        {hasBody && <div ref={bodyRef} className={status === 'streaming' ? 'md streaming' : 'md'}
          onMouseOver={(event) => highlight(event.target)} onMouseOut={() => onHoverCite(null)}
          onFocus={(event) => highlight(event.target)} onBlur={() => onHoverCite(null)}>
          {blocks.map((block) => <MarkdownBlock key={block.key} html={block.html} />)}
        </div>}
      </div>}
      {status === 'error' && <div className="alert overview-error" role="alert"><CircleAlertIcon /><div className="alert-body">
        <p>{state.summaryError}</p><OptionsLink>{t('newtab.overview.openSettings')}</OptionsLink>
      </div></div>}
      <div className="overview-controls">
        {!controlsOnly && (tall || expanded) && <button type="button" className="result-ux-button overview-toggle" aria-controls={`${id}-body`} aria-expanded={expanded} onClick={() => setExpanded(!expanded)}>
          {t(expanded ? 'newtab.overview.collapse' : 'newtab.overview.expand')}<ChevronDownIcon className={expanded ? 'flip' : ''} />
        </button>}
        {busy && onStop && <button type="button" className="result-ux-button" onClick={onStop}>{t('resultUx.overview.stop')}</button>}
        {!busy && early && onRefresh && state.stage === 'done' && <button type="button" className="result-ux-button" onClick={onRefresh}>{t('resultUx.overview.refresh')}</button>}
        {!busy && !early && (onRetry || onGenerate) && <button type="button" className="result-ux-button" onClick={onRetry ?? onGenerate}>{t('resultUx.overview.retry')}</button>}
        {hasBody && <button type="button" className="result-ux-button" title={copyStatus === 'error' ? t('resultUx.overview.copyFailed') : undefined} onClick={() => void copy()}>{copyStatus === 'done' ? <CheckIcon /> : copyStatus === 'error' ? <TriangleAlertIcon /> : <CopyIcon />}{t('resultUx.overview.copy')}</button>}
        {!!citations.length && <ResultPopover label={t('resultUx.overview.sources')} trigger={t('resultUx.overview.sources')}>
          {() => <>
            <p className="result-ux-popover-title">{t('resultUx.overview.sourceList')}</p>
            <ol className="overview-citation-list">{citations.map((citation) => <li key={citation.n}>
              <a data-result-link href={citation.url} target="_blank" rel="noreferrer" aria-label={t('resultUx.overview.source', { number: citation.n, title: citation.title })}
                onMouseEnter={() => onHoverCite(citation.n)} onMouseLeave={() => onHoverCite(null)} onFocus={() => onHoverCite(citation.n)} onBlur={() => onHoverCite(null)}>
                [{citation.n}] {citation.title}<small>{new URL(citation.url).hostname}</small>
              </a>
            </li>)}</ol>
          </>}
        </ResultPopover>}
        <span className="sr-only" role="status">{copyStatus === 'done' ? t('resultUx.overview.copied') : copyStatus === 'error' ? t('resultUx.overview.copyFailed') : ''}</span>
      </div>
    </section>
  );
});
