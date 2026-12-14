import { memo, useEffect, useId, useMemo, useRef, useState } from 'react';
import { OptionsLink } from './OptionsLink';
import { t } from '../i18n';
import { tr } from '../i18n/rich';
import { ChevronDownIcon, CircleAlertIcon, CopyIcon, SparkleIcon } from '../lib/icons';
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
  // What the early overview is: written from the first results, kept after checking, being replaced, or left after a failed update.
  const phaseNote = updating ? t('resultUx.overview.updating')
    : state.summaryUpdateError ? t('resultUx.overview.updateFailed', { error: state.summaryUpdateError })
    : state.summaryPhase === 'kept' ? t('resultUx.overview.kept')
    : state.summaryPhase === 'preliminary' && (status === 'streaming' || status === 'done') ? t(state.stage === 'done' ? 'resultUx.overview.preliminaryDone' : 'resultUx.overview.preliminary')
    : null;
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
  if (summaryMode === 'off') return <p className="overview-hint">{t('resultUx.overview.off')}</p>;
  if (status === 'idle') {
    if (!canGenerate) return null;
    if (onGenerate) return <section className="overview overview-ux overview-compact" aria-label={t('newtab.overview.title')}>
      <p className="overview-note">{t('resultUx.overview.onDemand')}</p>
      <button type="button" className="result-ux-button" onClick={onGenerate}><SparkleIcon />{t('resultUx.overview.generate')}</button>
    </section>;
    return <p className="overview-hint">{tr('newtab.overview.configureHint', { tags: { link: (label) => <OptionsLink>{label}</OptionsLink> } })}</p>;
  }

  // Quiet single-row bar while preparing evidence/waiting for the first token so results stay unobstructed.
  if (preparingOnly) {
    return (
      <section className="overview overview-ux overview-loading" aria-labelledby={`${id}-title`} role="status">
        <span id={`${id}-title`} className="overview-loading-label">
          <SparkleIcon />
          <span>{status === 'starting' ? t('newtab.overview.starting') : t('newtab.overview.loading', { count: state.citations.length })}</span>
          <span className="spinner" aria-hidden="true" />
        </span>
        {onStop && <button type="button" className="result-ux-button" onClick={onStop}>{t('resultUx.overview.stop')}</button>}
      </section>
    );
  }

  const highlight = (target: EventTarget) => {
    const n = (target as HTMLElement).closest('a.cite')?.getAttribute('data-n');
    onHoverCite(n ? Number(n) : null);
  };
  const copy = async () => {
    try { await navigator.clipboard.writeText(summaryCopyText(state.summary || markdown, citations, t('resultUx.overview.sourceList'))); setCopyStatus('done'); }
    catch { setCopyStatus('error'); }
  };

  return (
    <section className={`overview overview-ux${controlsOnly ? ' overview-tools-only' : ''}`} aria-labelledby={controlsOnly ? undefined : `${id}-title`} aria-label={controlsOnly ? t('newtab.overview.title') : undefined}>
      {!controlsOnly && <h2 id={`${id}-title`} className="overview-title"><SparkleIcon />{t('newtab.overview.title')}{busy && <span className="spinner" aria-hidden="true" />}</h2>}
      {!controlsOnly && <div ref={viewportRef} id={`${id}-body`} className={`overview-viewport${busy ? ' busy' : ''}${expanded ? ' expanded' : ''}`}>
        {hasBody && <div ref={bodyRef} className={status === 'streaming' ? 'md streaming' : 'md'}
          onMouseOver={(event) => highlight(event.target)} onMouseOut={() => onHoverCite(null)}
          onFocus={(event) => highlight(event.target)} onBlur={() => onHoverCite(null)}>
          {blocks.map((block) => <MarkdownBlock key={block.key} html={block.html} />)}
        </div>}
      </div>}
      {phaseNote && <p className="overview-status overview-phase" role="status">{phaseNote}</p>}
      {status === 'stopped' && <p className="overview-status" role="status">{t(hasBody ? 'resultUx.overview.stopped' : 'resultUx.overview.stoppedEmpty')}</p>}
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
        {hasBody && <button type="button" className="result-ux-button" onClick={() => void copy()}><CopyIcon />{t('resultUx.overview.copy')}</button>}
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
        <span className="overview-copy-status" role="status">{copyStatus === 'done' ? t('resultUx.overview.copied') : copyStatus === 'error' ? t('resultUx.overview.copyFailed') : ''}</span>
      </div>
    </section>
  );
});
