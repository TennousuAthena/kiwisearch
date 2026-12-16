import type { KnowledgeCandidate } from '../types';
import { absoluteHttpUrl, cleanText } from './shared';

/**
 * The entity card each engine renders on its results page, read from the DOM the content script already has (`BrowserEngine.extractKnowledge`).
 * Markup captured on 2026-12-16 in the user's own Chromium, signed out of Google and signed in to Bing; see `docs/internals/knowledge-cards.md`
 * for what each page was and what was not looked at. Each reader asks for what the page means (`data-attrid`, `data-testid`, ids) before what
 * it looks like, because the class names of Google, DuckDuckGo and Brave are generated.
 */

export type RawCandidate = Omit<KnowledgeCandidate, 'source'>;

const NOT_VISIBLE = new Set(['SCRIPT', 'STYLE', 'NOSCRIPT', 'TEMPLATE', 'SVG']);

/** Text of `node` on one line, left out: elements that match `skip` (headings, the source link). `br` reads as `breakText`. */
function textOf(node: Node, skip: string, breakText = ' '): string {
  const parts: string[] = [];
  const walk = (current: Node) => {
    for (const child of current.childNodes) {
      if (child.nodeType === 3) parts.push(child.nodeValue ?? '');
      else if (child.nodeType === 1) {
        const element = child as Element;
        const tag = element.tagName.toUpperCase();
        if (NOT_VISIBLE.has(tag) || (skip && element.matches(skip))) continue;
        if (tag === 'BR') parts.push(breakText);
        else walk(element);
      }
    }
  };
  walk(node);
  return parts.join('').replace(/\s+/g, ' ').replace(/\s+([,，;；])/g, '$1').replace(/(?:,\s*)+$/, '').trim();
}

const isSearchEngineHost = (host: string) => /(^|\.)(google|bing|duckduckgo|brave|baidu|sogou)\./i.test(host);

/** A link the page gave, as long as it leads to the source itself and not back into a search engine's own redirect. */
function directLink(href: string | null | undefined, pageUrl: string): string | undefined {
  // A relative link (Google's `/goto?url=…`, `/search?…`) leads back into the engine; only an address that names another site is the source.
  if (!href || !/^https?:\/\//i.test(href.trim())) return undefined;
  const url = absoluteHttpUrl(href, pageUrl);
  if (!url) return undefined;
  try {
    return isSearchEngineHost(new URL(url).hostname) ? undefined : url;
  } catch {
    return undefined;
  }
}

const SEE_MORE = /\s*(?:·\s*)?(?:See more|Show more|更多|查看更多)\s*$/i;

// ---------------------------------------------------------------------------------------------------------------------------------
// Google. The panel is addressed by the knowledge graph's own attribute names. A row is `kc:/<type>:<property>`; the label and the value
// are the two spans of its first line. The panel sits in the right column of a wide window and above the results in a narrow one; the
// reader does not care where it is. An entity with no description and no row (a bare title) gives nothing.
// ---------------------------------------------------------------------------------------------------------------------------------

/** A subtitle that is really the rating line of a place ("4,6 613 reviews …") is not what the entity is. */
const RATING_LINE = /reviews?\b|评价|条评论|\bstars?\b/i;

export function googleKnowledge(doc: ParentNode, pageUrl: string): RawCandidate | null {
  const title = cleanText(doc.querySelector('[data-attrid="title"]'));
  if (!title) return null;
  const rawSubtitle = cleanText(doc.querySelector('[data-attrid="subtitle"]'));
  const subtitle = rawSubtitle.length <= 80 && !RATING_LINE.test(rawSubtitle) ? rawSubtitle : '';

  let description = '';
  let descriptionSource: RawCandidate['descriptionSource'];
  const descriptionBlock = doc.querySelector('[data-attrid="description"]');
  if (descriptionBlock) {
    // `<h3>Description</h3><span>text</span><span><a>Wikipedia</a></span>`: the heading and the source link are not the description.
    description = textOf(descriptionBlock, 'h3, a');
    const link = descriptionBlock.querySelector('a[href]');
    const name = cleanText(link);
    if (name && name.length <= 40) descriptionSource = { name, url: directLink(link?.getAttribute('href'), pageUrl) };
  }

  const facts: RawCandidate['facts'] = [];
  for (const row of doc.querySelectorAll('[data-attrid^="kc:/"]')) {
    const label = cleanText(row.querySelector('.w8qArf')).replace(/\s*[:：]\s*$/, '');
    if (!label) continue;
    const valueNode = row.querySelector('.LrzXr');
    const value = (valueNode ? textOf(valueNode, '', ', ') : textOf(row, '.w8qArf')).replace(/^[:：]\s*/, '').replace(SEE_MORE, '').trim();
    if (value) facts.push({ label, value });
  }
  if (!description && !facts.length) return null;
  return { title, ...(subtitle ? { subtitle } : {}), ...(description ? { description } : {}), ...(descriptionSource ? { descriptionSource } : {}), facts, pageUrl };
}

// ---------------------------------------------------------------------------------------------------------------------------------
// Brave. `#infobox-snippet` holds the card; the description is the one plain block of text in it (the page prints the attribute table
// twice, once for narrow windows), and the link at its end goes straight to the article.
// ---------------------------------------------------------------------------------------------------------------------------------

export function braveKnowledge(doc: ParentNode, pageUrl: string): RawCandidate | null {
  const root = doc.querySelector('#infobox-snippet') ?? doc.querySelector('#infobox');
  if (!root) return null;
  const titleNode = root.querySelector('.infobox-header-title');
  const title = cleanText(titleNode);
  if (!title) return null;
  const subtitle = cleanText(root.querySelector('.infobox-header .t-tertiary'));

  let description = '';
  let descriptionSource: RawCandidate['descriptionSource'];
  for (const section of root.querySelectorAll('section')) {
    // The block of text itself: no layout elements inside it, only inline markup and its source link.
    if (section.querySelector('div, section, header, button, ul, ol, p, table')) continue;
    const text = textOf(section, 'a');
    if (text.length < 40) continue;
    description = text;
    const link = section.querySelector('a[href]');
    const name = cleanText(link);
    if (name && name.length <= 40) descriptionSource = { name, url: directLink(link?.getAttribute('href'), pageUrl) };
    break;
  }

  const facts: RawCandidate['facts'] = [];
  for (const row of root.querySelectorAll('.infobox-attr')) {
    const label = cleanText(row.querySelector('.infobox-attr-name'));
    const valueNode = row.querySelector('.infobox-attr-value');
    const value = valueNode ? textOf(valueNode, '', ', ') : '';
    if (label && value) facts.push({ label, value });
  }
  if (!description && !facts.length) return null;
  return { title, ...(subtitle ? { subtitle } : {}), ...(description ? { description } : {}), ...(descriptionSource ? { descriptionSource } : {}), facts, pageUrl };
}

// ---------------------------------------------------------------------------------------------------------------------------------
// DuckDuckGo. The "about" module sits at the top of the main column and names its source ("Source: Wikipedia") with a direct link. It
// also shows a card for the wrong entity when the query is only close to one (a made-up name gave "Hamilton Township, Ohio"): the
// title check against the query is what stops that, not this reader.
// ---------------------------------------------------------------------------------------------------------------------------------

export function duckduckgoKnowledge(doc: ParentNode, pageUrl: string): RawCandidate | null {
  const module = doc.querySelector('[data-react-module-id="about"]');
  if (!module) return null;
  const heading = module.querySelector('h2');
  const title = cleanText(heading);
  if (!title) return null;
  const head = heading!.closest('a') ?? heading!;
  const next = head.nextElementSibling;
  const subtitle = next && next.tagName.toUpperCase() === 'P' ? cleanText(next) : '';

  const abstract = module.querySelector('[data-testid="about-abstract"]');
  let description = '';
  let descriptionSource: RawCandidate['descriptionSource'];
  if (abstract) {
    description = textOf(abstract, 'a').replace(/\s*Read more on [^.]*$/i, '').trim();
    const link = abstract.querySelector('a[href]');
    const url = directLink(link?.getAttribute('href'), pageUrl);
    const name = /wikipedia/i.test(`${cleanText(link)} ${url ?? ''}`) ? 'Wikipedia' : '';
    if (name) descriptionSource = { name, url };
  }
  if (!descriptionSource) {
    // "Source: <a>Wikipedia</a>" under the card.
    for (const link of module.querySelectorAll('a[href]')) {
      if (/^source:/i.test(cleanText(link.parentElement)) && cleanText(link).length <= 40) {
        descriptionSource = { name: cleanText(link), url: directLink(link.getAttribute('href'), pageUrl) };
        break;
      }
    }
  }

  const facts: RawCandidate['facts'] = [];
  for (const term of module.querySelectorAll('dl dt')) {
    const label = cleanText(term);
    const value = cleanText(term.nextElementSibling);
    if (label && value) facts.push({ label, value });
  }
  if (!description && !facts.length) return null;
  return { title, ...(subtitle ? { subtitle } : {}), ...(description ? { description } : {}), ...(description && descriptionSource ? { descriptionSource } : {}), facts, pageUrl };
}

// ---------------------------------------------------------------------------------------------------------------------------------
// Baidu. Its entity result (`tpl="sg_kg_entity_san"`, the Baidu Baike entry) has a title, an abstract and the address of the entry; it has no
// fact rows, and the page offers several other templates for people, works and companies that are not read here. Its class names carry
// a hash suffix (`header-title_2mhgs`), so only the prefix is used. A school also gets a header card whose first line says what it is.
// ---------------------------------------------------------------------------------------------------------------------------------

const BAIKE_SUFFIX = /\s*[-－–—]\s*百度百科\s*$/;

export function baiduKnowledge(doc: ParentNode, pageUrl: string): RawCandidate | null {
  const block = doc.querySelector('[tpl="sg_kg_entity_san"]');
  if (!block) return null;
  const title = cleanText(block.querySelector('h3')).replace(BAIKE_SUFFIX, '').trim();
  if (!title) return null;
  // The abstract is a run of spans around the query's highlighted words (`em`); the title has none of those, and the topic buttons that
  // follow the abstract on some entries ("创作背景", "角色介绍") are not part of it.
  const highlighted = [...block.querySelectorAll('em')].find((em) => !em.closest('h3'));
  const container = highlighted?.parentElement?.parentElement;
  const description = container ? textOf(container, '[class*="button-cont"], [class*="cosc-source"]') : '';
  if (!description) return null;
  const mu = block.getAttribute('mu');
  const url = mu && /^https?:\/\/baike\.baidu\.com\//i.test(mu) ? mu : undefined;

  let subtitle = '';
  const header = doc.querySelector('[class*="header-title"]');
  if (header && cleanText(header).replace(BAIKE_SUFFIX, '') === title) {
    const abstract = header.parentElement?.querySelector('[class*="header-abstract"]');
    subtitle = abstract ? textOf(abstract, '[class*="cos-button"]') : '';
  }
  return { title, ...(subtitle ? { subtitle } : {}), description, descriptionSource: { name: '百度百科', ...(url ? { url } : {}) }, facts: [], pageUrl };
}
