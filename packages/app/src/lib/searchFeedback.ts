import type { SourceId } from '@kiwi-search/core';
import { t } from '../i18n';
import { decisionModelNotes } from './results';
import { sourceName } from './sourceMarks';
import type { SearchState } from './searchState';

export type EmptyReason = 'interrupted' | 'waiting' | 'noSources' | 'failed' | 'filtered' | 'hidden' | 'noMatch';
export function emptyReason(state: SearchState, filtered: boolean, hiddenCount: number): EmptyReason {
  if (state.outcome === 'interrupted' || state.outcome === 'stopped') return 'interrupted';
  if (state.blocked.length) return 'waiting';
  if (state.readiness?.ready === 0) return 'noSources';
  if (state.sourceStats.length && state.sourceStats.every((stat) => !!stat.error && stat.count === 0)) return 'failed';
  if (filtered && state.results.some((result) => !result.hidden)) return 'filtered';
  if (hiddenCount) return 'hidden';
  return 'noMatch';
}

export interface DiagnosticRow { key: string; label: string; reason: string; /** The raw error, as a tooltip. */ title?: string }

/**
 * What did not run in this search and why, for the status line's diagnostics popover: the sources that failed (any time), and, once the
 * search is done, the optional features that were skipped (automatic extra search, smart filtering, smart academic search). The page
 * does not write these out as a line of text.
 */
export function diagnosticRows(state: SearchState, done: boolean, englishOnlyNoPlan: boolean): DiagnosticRow[] {
  const sources = (Object.entries(state.sourceErrors ?? {}) as [SourceId, string][]).map(([source, error]) => ({ key: `source:${source}`, label: sourceName(source), reason: error }));
  if (!done) return sources;
  const features = decisionModelNotes(state).map((note) => ({ key: `feature:${note.what}`, label: t(`newtab.feature.${note.what}`), reason: note.reason, title: note.title }));
  const plan = state.mode === 'academic' && (state.planError || englishOnlyNoPlan)
    ? [{ key: 'feature:plan', label: t('newtab.feature.plan'), reason: state.planError ?? t('newtab.academic.languageNoPlan'), ...(state.planError ? { title: state.planError } : {}) }]
    : [];
  return [...sources, ...features, ...plan];
}
