import type { SearchMode, SourceId, SuggestMode } from '@kiwi-search/core';
import { memo } from 'react';
import { OptionsLink } from './OptionsLink';
import { ResultPopover } from './ResultPopover';
import { diagnosticRows, emptyReason } from '../lib/searchFeedback';
import { sourceName } from '../lib/sourceMarks';
import { t } from '../i18n';
import { ArrowLeftIcon, CircleAlertIcon, RotateIcon, TriangleAlertIcon } from '../lib/icons';
import { ModeIcon } from '../lib/modeIcons';
import { formatDuration, modeLabel } from '../lib/results';
import { firstBlocked, type SearchState } from '../lib/searchState';
import { offerText, suggestionName } from '../lib/suggestion';

interface StatusProps {
  state: SearchState;
  visibleCount: number;
  /** Bring the blocked source's own page forward, to solve its captcha or sign in. */
  onOpenWorker: (source: SourceId) => void;
  onStop?: () => void;
  onRetry?: () => void;
  /** The English-only limit left an academic search without a plan to turn a Chinese query into English. */
  englishOnlyNoPlan?: boolean;
}

/**
 * One quiet line under the tabs: the count, a spinner while more is coming, and the few things the reader can act on (stop, search again,
 * verify, sign in). What the page would otherwise say about itself (searching, stopped, loading more, a feature that did not run) is a
 * spinner, an icon with its sentence as the tooltip, or the diagnostics popover: no caption (DESIGN.md, "禁忌：用小字代替设计").
 */
export const StatusLine = memo(function StatusLine({ state, visibleCount, onOpenWorker, onStop, onRetry, englishOnlyNoPlan = false }: StatusProps) {
  const login = firstBlocked(state, 'login');
  const captcha = firstBlocked(state, 'captcha');
  const done = state.stage === 'done' && !state.fatal;
  const active = (state.stage !== 'done' || state.running.length > 0) && !state.fatal;
  const issues = diagnosticRows(state, done, englishOnlyNoPlan);
  return (
    <div className="status status-with-actions">
      {done && (
        <span>{t('newtab.status.resultCount', { count: visibleCount, duration: formatDuration((state.finishedAt ?? state.startedAt) - state.startedAt) })}</span>
      )}
      {active && <span className="spinner" aria-hidden="true" />}
      {state.outcome === 'interrupted' && <span className="status-warn" role="img" aria-label={t('ux.status.interrupted')} title={t('ux.status.interrupted')}><TriangleAlertIcon /></span>}
      {active && onStop && <button type="button" className="status-action" onClick={onStop}>{t('ux.status.stop')}</button>}
      {(state.outcome === 'interrupted' || state.outcome === 'stopped') && onRetry && <button type="button" className="status-action" onClick={onRetry}><RotateIcon />{t('ux.status.retry')}</button>}
      {issues.length > 0 && (
        <ResultPopover label={t('ux.status.details', { count: issues.length })} triggerClass="result-ux-button status-issues" trigger={<><CircleAlertIcon />{issues.length}</>}>
          {() => <>
            <p className="result-ux-popover-title">{t('ux.status.detailsTitle')}</p>
            <ul className="diagnostics-list">{issues.map((issue) => <li key={issue.key} title={issue.title}><strong>{issue.label}</strong><span>{issue.reason}</span></li>)}</ul>
          </>}
        </ResultPopover>
      )}
      {login && (
        <button type="button" className="status-action warn" title={t('newtab.status.loginWhy')} aria-label={`${t('newtab.status.loginWhy')}${t('newtab.status.loginNeeded')}`} onClick={() => onOpenWorker(login)}>
          <TriangleAlertIcon />
          {t('newtab.status.loginNeeded')}
        </button>
      )}
      {captcha && (
        <button type="button" className="status-action warn" title={t('newtab.status.captchaWhy')} aria-label={`${t('newtab.status.captchaWhy')}${t('newtab.status.captchaNeeded')}`} onClick={() => onOpenWorker(captcha)}>
          <TriangleAlertIcon />
          {t('newtab.status.captchaNeeded')}
        </button>
      )}
    </div>
  );
});

/**
 * The tab the decision model thinks the user wants: where it moved the search to (one button back, with an arrow), or an offer to go (one
 * button with the tab's icon). The sentence that explains it ("已切换到…", "这个搜索词可能更适合…") is the button's tooltip and part of its
 * accessible name, not a line of text. Nothing when there is nothing to offer.
 */
export function SuggestionLine({
  moved,
  offer,
  onStayOnWeb,
  onSwitch,
}: {
  moved: { mode: SearchMode } | null;
  offer: SuggestMode | null;
  onStayOnWeb: () => void;
  onSwitch: (mode: SuggestMode) => void;
}) {
  if (moved) {
    const why = t('newtab.status.suggestionMoved', { mode: modeLabel(moved.mode) });
    return (
      <div className="status suggestion">
        <button type="button" className="status-action" title={why} aria-label={t('ux.label.reasonAction', { reason: why, action: t('newtab.status.suggestionStay') })} onClick={onStayOnWeb}>
          <ArrowLeftIcon />
          {t('newtab.status.suggestionStay')}
        </button>
      </div>
    );
  }
  if (!offer) return null;
  const why = offerText(offer);
  const label = t('newtab.status.suggestionSwitch', { name: suggestionName(offer) });
  return (
    <div className="status suggestion">
      <button type="button" className="status-action" title={why} aria-label={t('ux.label.reasonAction', { reason: why, action: label })} onClick={() => onSwitch(offer)}>
        <ModeIcon mode={offer} />
        {label}
      </button>
    </div>
  );
}

export function FatalError({ message, onRetry }: { message: string; onRetry: () => void }) {
  return (
    <div className="alert" role="alert">
      <CircleAlertIcon />
      <div className="alert-body">
        <strong>{t('newtab.status.fatalTitle')}</strong>
        <p>{message}</p>
      </div>
      <button type="button" className="btn" onClick={onRetry}>
        <RotateIcon />
        {t('newtab.status.fatalRetry')}
      </button>
    </div>
  );
}

export function EmptyState({ mode, waitingForVerification, state, hiddenCount = 0, filtered = false, onClearFilters, onRetry }: {
  mode: SearchMode; waitingForVerification: boolean; state?: SearchState;
  hiddenCount?: number; filtered?: boolean; onClearFilters?: () => void; onRetry?: () => void;
}) {
  const reason = state ? emptyReason(state, filtered, hiddenCount) : waitingForVerification ? 'waiting' : 'noMatch';
  const title = reason === 'waiting' || reason === 'noMatch' ? t('newtab.status.emptyTitle') : t(`ux.empty.${reason}`);
  const hint = reason === 'waiting' ? t('newtab.status.emptyWaiting') : reason === 'noMatch' ? t(`newtab.status.emptyHint.${mode}`) : t(`ux.empty.${reason}Hint`);
  return <div className="empty">
    <h3>{title}</h3><p>{hint}</p>
    <div className="empty-actions">
      {reason === 'filtered' && onClearFilters && <button type="button" className="btn" onClick={onClearFilters}>{t('ux.empty.clearFilters')}</button>}
      {(reason === 'failed' || reason === 'interrupted') && onRetry && <button type="button" className="btn" onClick={onRetry}>{t('ux.status.retry')}</button>}
      {reason === 'noMatch' && <button type="button" className="btn" onClick={() => { const input = document.querySelector<HTMLInputElement>('.searchbox input'); input?.focus(); input?.select(); }}>{t('ux.empty.focus')}</button>}
      {(reason === 'noSources' || reason === 'failed' || reason === 'noMatch') && <OptionsLink section="sources">{t('newtab.status.openSettings')}</OptionsLink>}
    </div>
  </div>;
}

export function ListSkeleton({ mode }: { mode: SearchMode }) {
  if (mode === 'shopping') {
    return (
      <div className="result-list shopping-grid" aria-hidden="true">
        {[1, 2, 3, 4, 5, 6].map((key) => (
          <div key={key} className="product-result">
            <div className="sk product-thumbnail" />
            <div className="sk sk-title" />
            <div className="sk sk-line" style={{ width: '45%' }} />
          </div>
        ))}
      </div>
    );
  }
  if (mode === 'images') {
    return (
      <div className="image-skeleton" aria-hidden="true">
        {[1.5, 1, 1.8, 1.2, 1, 1.6, 1.3, 1, 1.7, 1.1].map((ratio, i) => (
          <div key={i} className="sk" style={{ flexGrow: ratio, flexBasis: `${ratio * 140}px`, height: 170 }} />
        ))}
      </div>
    );
  }
  if (mode === 'xiaohongshu') {
    return (
      <div className="notes" aria-hidden="true">
        {[220, 170, 250, 190, 210, 160, 240, 180].map((height, i) => (
          <div key={i} className="sk note-sk" style={{ height }} />
        ))}
      </div>
    );
  }
  if (mode === 'video') {
    return (
      <div className="result-list" aria-hidden="true">
        {[78, 64, 86, 58].map((width, i) => (
          <div key={i} className="result video">
            <div className="sk video-thumb" />
            <div>
              <div className="sk sk-title" style={{ width: `${width}%` }} />
              <div className="sk sk-line" style={{ width: '45%' }} />
              <div className="sk sk-line" />
            </div>
          </div>
        ))}
      </div>
    );
  }
  return (
    <div className="result-list" aria-hidden="true">
      {[78, 64, 86, 58, 72].map((width, i) => (
        <div key={i} className="result">
          <div className="sk sk-site" />
          <div className="sk sk-title" style={{ width: `${width}%` }} />
          <div className="sk sk-line" />
          <div className="sk sk-line" style={{ width: '82%' }} />
        </div>
      ))}
    </div>
  );
}
