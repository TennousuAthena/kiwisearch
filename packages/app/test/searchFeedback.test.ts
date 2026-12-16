import { describe, expect, it } from 'vitest';
import { diagnosticRows, emptyReason } from '../src/lib/searchFeedback';
import { emptyState } from '../src/lib/searchState';

describe('actionable empty results', () => {
  it('distinguishes missing sources, failures, genuine no match and login', () => {
    const state = { ...emptyState('test', 'web'), stage: 'done' as const, outcome: 'complete' as const };
    expect(emptyReason({ ...state, readiness: { enabled: 0, ready: 0 } }, false, 0)).toBe('noSources');
    expect(emptyReason({ ...state, readiness: { enabled: 1, ready: 0 } }, false, 0)).toBe('noSources');
    expect(emptyReason({ ...state, sourceStats: [{ source: 'bing', count: 0, ms: 100, error: 'offline' }] }, false, 0)).toBe('failed');
    expect(emptyReason({ ...state, sourceStats: [{ source: 'bing', count: 0, ms: 100 }] }, false, 0)).toBe('noMatch');
    expect(emptyReason({ ...state, blocked: ['bing'] }, false, 0)).toBe('waiting');
  });
  it('does not misrepresent a stopped or hidden search as no match', () => {
    const state = emptyState('test', 'web');
    expect(emptyReason({ ...state, outcome: 'interrupted' }, true, 2)).toBe('interrupted');
    expect(emptyReason({ ...state, outcome: 'stopped' }, false, 0)).toBe('interrupted');
    expect(emptyReason(state, false, 2)).toBe('hidden');
  });
  it('does not let an active filter disguise source failure', () => {
    const state = emptyState('test', 'academic');
    state.sourceStats = [{ source: 'openalex', count: 0, ms: 20, error: 'offline' }];
    expect(emptyReason(state, true, 0)).toBe('failed');
  });
});

describe('what the diagnostics popover lists', () => {
  const nope = 'HTTP 429: too many requests';
  const done = { ...emptyState('q', 'web'), stage: 'done' as const, outcome: 'complete' as const };

  it('is empty when nothing failed and nothing was skipped', () => {
    expect(diagnosticRows(done, true, false)).toEqual([]);
  });

  it('lists the sources that failed at any time, and the skipped features only once the search is done', () => {
    const state = { ...done, sourceErrors: { google: 'timeout after 15000ms' }, judgeError: nope, intentError: '超过 8000ms，只搜索通用来源' };
    expect(diagnosticRows(state, false, false).map((r) => r.label)).toEqual(['Google']);
    const rows = diagnosticRows(state, true, false);
    expect(rows.map((r) => r.label)).toEqual(['Google', '自动补搜', '智能过滤']);
    expect(rows[1]).toMatchObject({ reason: '超过 8000ms，只搜索通用来源' });
    expect(rows[2].title).toBe(nope);
  });

  it('has no sentence of its own: only a name and a reason', () => {
    for (const row of diagnosticRows({ ...done, intentError: '超过 8000ms，只搜索通用来源' }, true, false)) expect(row.label + row.reason).not.toMatch(/未生效/);
  });

  it('lists the smart academic search when it failed, or when the English-only limit left it with no plan', () => {
    const academic = { ...emptyState('q', 'academic'), stage: 'done' as const, outcome: 'complete' as const };
    expect(diagnosticRows({ ...academic, planError: 'no model' }, true, false)).toEqual([{ key: 'feature:plan', label: '智能学术搜索', reason: 'no model', title: 'no model' }]);
    expect(diagnosticRows(academic, true, true)).toMatchObject([{ key: 'feature:plan', label: '智能学术搜索', reason: expect.stringContaining('中文搜索词') }]);
    expect(diagnosticRows(academic, true, false)).toEqual([]);
    expect(diagnosticRows(done, true, true)).toEqual([]);
  });
});
