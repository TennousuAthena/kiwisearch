import type { KnowledgeCard as Card } from '@kiwi-search/core';
import { memo, useId, useLayoutEffect, useRef, useState } from 'react';
import { t } from '../i18n';
import { ChevronDownIcon } from '../lib/icons';
import { SourceLogo } from '../lib/SourceLogo';
import { sourceName } from '../lib/sourceMarks';
import './knowledge.css';

/**
 * The entity the query is about, as the engines' own pages showed it: name, one line of what it is, a short description with its source,
 * up to six facts, and the engines whose page it was read from. Everything on it is text from those pages, written out as text.
 * It is folded to the first lines (four of description and four facts beside the results, fewer in the stacked layout), so the overview under
 * it stays in view; the toggle shows only when the fold hides something.
 */
export const KnowledgeCard = memo(function KnowledgeCard({ card }: { card: Card }) {
  const id = useId();
  const root = useRef<HTMLElement>(null);
  const description = useRef<HTMLParagraphElement>(null);
  const [open, setOpen] = useState(false);
  const [foldable, setFoldable] = useState(false);
  const source = card.descriptionSource;
  // Whether the folded card hides anything. It is measured, because how many lines the description takes depends on the column's width.
  // Open, everything shows and nothing can be measured, so the toggle stays as it was until the card is folded again.
  useLayoutEffect(() => {
    const element = root.current;
    if (!element || open) return;
    const measure = () => {
      const text = description.current;
      const clipped = !!text && text.scrollHeight > text.clientHeight + 1;
      const hiddenFact = [...element.querySelectorAll<HTMLElement>('.kcard-fact')].some((fact) => fact.offsetHeight === 0);
      setFoldable(clipped || hiddenFact);
    };
    measure();
    if (typeof ResizeObserver === 'undefined') return;
    const observer = new ResizeObserver(measure);
    observer.observe(element);
    return () => observer.disconnect();
  }, [card, open]);
  return (
    <section ref={root} className={open ? 'kcard open' : 'kcard'} aria-labelledby={`${id}-title`}>
      <h2 id={`${id}-title`} className="kcard-title">{card.title}</h2>
      {card.subtitle && <p className="kcard-subtitle">{card.subtitle}</p>}
      {card.description && <p ref={description} className="kcard-description">{card.description}</p>}
      {source && <p className="kcard-from">
        <span>{t('knowledge.from')}</span>
        {source.url ? <a data-result-link href={source.url} target="_blank" rel="noreferrer">{source.name}</a> : <span className="kcard-from-name">{source.name}</span>}
      </p>}
      {card.facts.length > 0 && <dl className="kcard-facts">
        {card.facts.map((fact) => <div key={fact.label} className="kcard-fact"><dt>{fact.label}</dt><dd>{fact.value}</dd></div>)}
      </dl>}
      <div className="kcard-foot">
        <ul className="kcard-pages" aria-label={t('knowledge.pages')}>
          {card.sources.map((page) => <li key={page.source}>
            <a data-result-link href={page.pageUrl} target="_blank" rel="noreferrer" title={t('knowledge.openOn', { source: sourceName(page.source) })} aria-label={t('knowledge.openOn', { source: sourceName(page.source) })}>
              <SourceLogo id={page.source} size={16} />
            </a>
          </li>)}
        </ul>
        {(foldable || open) && <button type="button" className="result-ux-button kcard-toggle" aria-expanded={open} onClick={() => setOpen(!open)}>
          {t(open ? 'knowledge.collapse' : 'knowledge.expand')}<ChevronDownIcon className={open ? 'flip' : ''} />
        </button>}
      </div>
    </section>
  );
});
