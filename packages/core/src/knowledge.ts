import type { KnowledgeCandidate, KnowledgeCard, KnowledgeFact } from './types';

/**
 * The entity card of a general search (docs/KNOWLEDGE-CARDS.md, phase 1). The engines already render one next to their results; the
 * extension reads it from the same page and this module decides whether it is the card the query is about and merges the engines' cards.
 *
 * What a candidate is: text a page printed. It is checked against the query and against itself, never against the world, so the
 * rules here are conservative: no card is better than the wrong one (DuckDuckGo showed "Hamilton Township, Ohio" for a made-up name).
 */

export const MAX_CARD_FACTS = 6;
const MAX_TITLE = 100;
const MAX_SUBTITLE = 120;
const MAX_DESCRIPTION = 600;
const MAX_LABEL = 40;
const MAX_VALUE = 200;
/** More facts than are shown are kept, so that a second engine's value for a label that the first printed last is not mistaken for new. */
const MAX_FACTS_KEPT = 24;

const BRACKETED = /[（(［\[][^）)］\]]*[）)］\]]/gu;

/** A name reduced to what identifies it: lower case, no brackets (`Rust (programming language)` is `rust`), no punctuation, no spaces. */
export function entityKey(name: string): string {
  return name
    .normalize('NFKC')
    .toLowerCase()
    .replace(BRACKETED, '')
    .replace(/^the\s+/, '')
    .replace(/[^\p{L}\p{N}]/gu, '');
}

/** The bracketed qualifiers of a name, reduced the same way (`Mercury (planet)` has `planet`). */
function qualifiers(name: string): string[] {
  return [...name.normalize('NFKC').toLowerCase().matchAll(BRACKETED)].map((m) => m[0].replace(/[^\p{L}\p{N}]/gu, '')).filter(Boolean);
}

/**
 * Whether a card titled `title` is about what `query` asks for. The names must be the same name, apart from brackets and punctuation:
 * `清华大学怎么申请` is a question about a university and gets no card, `苹果` against `苹果公司` is an ambiguity the engines resolved
 * on their own and gets none either, and a title in another language than the query does not match (an alias table is phase 2).
 */
export function titleMatchesQuery(title: string, query: string): boolean {
  const key = entityKey(title);
  return key.length >= 2 && key === entityKey(query);
}

const collapse = (text: string | undefined, max: number): string | undefined => {
  const clean = text?.replace(/\s+/g, ' ').trim();
  if (!clean) return undefined;
  return clean.length > max ? `${clean.slice(0, max - 1).trimEnd()}…` : clean;
};

const httpUrl = (raw: string | undefined): string | undefined => {
  if (!raw) return undefined;
  try {
    const url = new URL(raw);
    return url.protocol === 'https:' || url.protocol === 'http:' ? url.href : undefined;
  } catch {
    return undefined;
  }
};

export type UrlTest = (url: string) => boolean;

const ELLIPSIS_END = /(?:…|\.{3})\s*$/u;
/** A full stop that does not end a sentence: a title, a common abbreviation, or a single capital (`J. R. R.`). */
const ABBREVIATION = /(?:\b(?:Mr|Mrs|Ms|Dr|St|Jr|Sr|Prof|vs|etc|Inc|Ltd|Mt)|\b\p{Lu})\.$/u;
const MIN_SENTENCE = 20;

/**
 * An engine shortens a long description itself and ends it with an ellipsis, often in the middle of a sentence. A card that stops in the
 * middle of one reads as broken, so it is cut back to the last complete sentence when there is one of some length; with none, it stays as
 * the engine wrote it.
 */
export function endAtSentence(text: string): string {
  if (!ELLIPSIS_END.test(text)) return text;
  const body = text.replace(ELLIPSIS_END, '');
  let end = -1;
  for (const match of body.matchAll(/[。！？]|[.!?](?=["”’')）」]*(?:\s|$))/gu)) {
    let at = match.index! + 1;
    while (at < body.length && /["”’')）」]/u.test(body[at])) at += 1;
    if (match[0] === '.' && ABBREVIATION.test(body.slice(0, match.index! + 1))) continue;
    if (at >= MIN_SENTENCE) end = at;
  }
  return end > 0 ? body.slice(0, end).trimEnd() : text;
}

const HAN = /\p{Script=Han}/gu;
const KANA_OR_HANGUL = /[\p{Script=Hiragana}\p{Script=Katakana}\p{Script=Hangul}]/u;

/** Whether a query is written in Chinese: it has Han characters and no kana or hangul (a Japanese or Korean query is not asking for Chinese). */
export function wantsChinese(query: string): boolean {
  return /\p{Script=Han}/u.test(query) && !KANA_OR_HANGUL.test(query);
}

/** Chinese text: Han characters are at least a third of its letters, so a Chinese sentence with a few English names is Chinese and an English one with a Chinese motto is not. */
export function isChineseText(text: string): boolean {
  const letters = text.match(/\p{L}/gu)?.length ?? 0;
  return letters > 0 && (text.match(HAN)?.length ?? 0) / letters >= 1 / 3;
}

/** The language a card is written in, read from what it says about the entity (not its title, which the query check already tied to the query). */
function isChineseCandidate(candidate: KnowledgeCandidate): boolean {
  return isChineseText([candidate.description, candidate.subtitle, ...candidate.facts.map((f) => `${f.label} ${f.value}`)].filter(Boolean).join(' '));
}

/** Lengths clamped, whitespace collapsed, links that are not http(s) dropped, a description whose source is blocked dropped with it. Null when nothing worth a card is left. */
export function cleanCandidate(raw: KnowledgeCandidate, blocked?: UrlTest): KnowledgeCandidate | null {
  const title = collapse(raw.title, MAX_TITLE);
  const pageUrl = httpUrl(raw.pageUrl);
  if (!title || !pageUrl) return null;
  const facts: KnowledgeFact[] = [];
  const seen = new Set<string>();
  for (const fact of raw.facts ?? []) {
    const label = collapse(fact.label, MAX_LABEL);
    const value = collapse(fact.value, MAX_VALUE);
    const key = label ? entityKey(label) : '';
    if (!label || !value || !key || seen.has(key)) continue;
    seen.add(key);
    facts.push({ label, value });
    if (facts.length >= MAX_FACTS_KEPT) break;
  }
  let description = collapse(raw.description, MAX_DESCRIPTION);
  if (description) description = endAtSentence(description);
  let descriptionSource = raw.descriptionSource?.name ? { name: collapse(raw.descriptionSource.name, 40)!, url: httpUrl(raw.descriptionSource.url) } : undefined;
  // A card never shows what the user's block rules hide, not even when a search engine has wrapped it.
  if (descriptionSource?.url && blocked?.(descriptionSource.url)) {
    description = undefined;
    descriptionSource = undefined;
  }
  if (!description && !facts.length) return null;
  const subtitle = collapse(raw.subtitle, MAX_SUBTITLE);
  return {
    source: raw.source, title, pageUrl, facts,
    ...(subtitle ? { subtitle } : {}),
    ...(description ? { description } : {}),
    ...(description && descriptionSource ? { descriptionSource: descriptionSource.url ? descriptionSource : { name: descriptionSource.name } } : {}),
  };
}

const sameQualifiers = (a: string, b: string): boolean => {
  const qa = qualifiers(a), qb = qualifiers(b);
  return !qa.length || !qb.length || qa.join('|') === qb.join('|');
};

/** The same entity on two engines: the same name and nothing that tells them apart. Two different source articles are two entities. */
function sameEntity(card: KnowledgeCard, candidate: KnowledgeCandidate): boolean {
  if (entityKey(card.title) !== entityKey(candidate.title) || !sameQualifiers(card.title, candidate.title)) return false;
  const a = card.descriptionSource?.url, b = candidate.descriptionSource?.url;
  return !a || !b || a === b;
}

/**
 * Adds one engine's candidate to the card (or starts the card). The first candidate that matches the query fixes who the card is about;
 * later ones may only add to it: the description and subtitle when it has none, facts under labels it does not have yet, up to six. A
 * value that differs from the one already shown is not shown and does not replace it: engines word dates and places differently, so a
 * difference is not yet a conflict, and no engine count decides between them. Returns the same card when nothing changed.
 */
export function addCandidate(card: KnowledgeCard | undefined, raw: KnowledgeCandidate, query: string, blocked?: UrlTest): KnowledgeCard | undefined {
  const candidate = cleanCandidate(raw, blocked);
  return candidate && titleMatchesQuery(candidate.title, query) ? mergeCandidate(card, candidate) : card;
}

/** `addCandidate` for a candidate that has been cleaned and found to be about the query. */
function mergeCandidate(card: KnowledgeCard | undefined, candidate: KnowledgeCandidate): KnowledgeCard | undefined {
  const source = { source: candidate.source, pageUrl: candidate.pageUrl };
  if (!card) {
    return {
      title: candidate.title, facts: candidate.facts.slice(0, MAX_CARD_FACTS), sources: [source],
      ...(candidate.subtitle ? { subtitle: candidate.subtitle } : {}),
      ...(candidate.description ? { description: candidate.description } : {}),
      ...(candidate.descriptionSource ? { descriptionSource: candidate.descriptionSource } : {}),
    };
  }
  if (!sameEntity(card, candidate)) return card;
  let changed = false;
  const next: KnowledgeCard = { ...card, facts: [...card.facts], sources: [...card.sources] };
  if (!next.sources.some((s) => s.source === source.source)) { next.sources.push(source); changed = true; }
  if (!next.subtitle && candidate.subtitle) { next.subtitle = candidate.subtitle; changed = true; }
  if (!next.description && candidate.description) {
    next.description = candidate.description;
    if (candidate.descriptionSource) next.descriptionSource = candidate.descriptionSource;
    changed = true;
  }
  const have = new Set(next.facts.map((f) => entityKey(f.label)));
  for (const fact of candidate.facts) {
    if (next.facts.length >= MAX_CARD_FACTS) break;
    const key = entityKey(fact.label);
    if (have.has(key)) continue;
    have.add(key);
    next.facts.push(fact);
    changed = true;
  }
  return changed ? next : card;
}

/**
 * The card for the query from every candidate that has arrived, in the order they arrived: what the pipeline emits, each time one more comes.
 * Candidates that never match the query leave it undefined.
 *
 * One card is in one language. A Chinese query gets the Chinese cards when any engine showed one, even if an English one came first (Google
 * shows an English panel under a Chinese title on an English-language page); the engines that wrote the same language are merged, the
 * others are left out, so the card never mixes a Chinese title with an English description and its facts. With no Chinese card, or for any
 * other query, it is the language of the first card that arrived, as that engine wrote it. Rebuilding from all candidates each time is
 * what lets a Chinese card that arrives late replace an English one that arrived first.
 */
export function buildCard(query: string, candidates: KnowledgeCandidate[], blocked?: UrlTest): KnowledgeCard | undefined {
  const about = candidates.map((raw) => cleanCandidate(raw, blocked)).filter((c): c is KnowledgeCandidate => !!c && titleMatchesQuery(c.title, query));
  if (!about.length) return undefined;
  const chinese = about.map(isChineseCandidate);
  const wanted = wantsChinese(query) && chinese.some(Boolean) ? true : chinese[0];
  let card: KnowledgeCard | undefined;
  about.forEach((candidate, i) => { if (chinese[i] === wanted) card = mergeCandidate(card, candidate); });
  return card;
}
