import DOMPurify from 'dompurify';
import { marked } from 'marked';

export interface SummaryCitation {
  n: number;
  url: string;
  title?: string;
}

export interface RenderedBlock {
  key: string;
  html: string;
}

const escapeAttr = (value: string) => value.replace(/&/g, '&amp;').replace(/"/g, '&quot;').replace(/</g, '&lt;').replace(/>/g, '&gt;');

const MAX_CACHE = 400;
const htmlCache = new Map<string, string>();

function cacheGet(key: string): string | undefined {
  const hit = htmlCache.get(key);
  if (hit === undefined) return undefined;
  htmlCache.delete(key);
  htmlCache.set(key, hit);
  return hit;
}

function cacheSet(key: string, html: string): void {
  htmlCache.delete(key);
  htmlCache.set(key, html);
  if (htmlCache.size > MAX_CACHE) htmlCache.delete(htmlCache.keys().next().value as string);
}

/** Clear cached sanitized HTML blocks. Only tests need this. */
export function clearMarkdownCache(): void {
  htmlCache.clear();
}

function citationSignature(citations: SummaryCitation[]): string {
  return citations.map((c) => `${c.n}:${c.url}`).join('\n');
}

function renderRaw(md: string, byN: Map<number, SummaryCitation>): string {
  const withCites = md.replace(/\[(\d{1,2})\](?!\()/g, (m, n: string) => {
    const cited = byN.get(Number(n));
    if (!cited) return m;
    const title = cited.title ? ` title="${escapeAttr(cited.title)}"` : '';
    return `<a class="cite" data-n="${n}" href="${escapeAttr(cited.url)}"${title} target="_blank" rel="noreferrer">${n}</a>`;
  });
  const html = marked.parse(withCites, { async: false, gfm: true, breaks: false }) as string;
  return DOMPurify.sanitize(html, { ADD_ATTR: ['target', 'data-n'] });
}

/**
 * Split streaming Markdown into stable top-level blocks separated by blank lines while keeping fenced code blocks
 * intact. Reference-style link definitions fall back to a single block so cross-block references still resolve.
 */
export function splitMarkdownBlocks(md: string): string[] {
  const normalized = md.replace(/\r\n?/g, '\n');
  if (!normalized.trim()) return [];
  if (/^\[[^\]]+\]:\s+\S/m.test(normalized)) return [normalized];
  const lines = normalized.split('\n');
  const blocks: string[] = [];
  let current: string[] = [];
  let fence: string | null = null;
  for (const line of lines) {
    const trimmed = line.trim();
    const fenceMatch = /^(`{3,}|~{3,})/.exec(trimmed);
    if (fenceMatch) {
      if (!fence) fence = fenceMatch[1][0];
      else if (trimmed.startsWith(fence.repeat(3)) && trimmed.replace(new RegExp(`^${fence}+`), '').trim() === '') fence = null;
      current.push(line);
      continue;
    }
    if (!fence && trimmed === '') {
      if (current.length) {
        blocks.push(current.join('\n'));
        current = [];
      }
      continue;
    }
    current.push(line);
  }
  if (current.length) blocks.push(current.join('\n'));
  return blocks;
}

/**
 * Render Markdown incrementally per block with LRU caching: completed paragraphs hit cache in O(1) while only the
 * trailing streaming block is parsed and sanitized.
 */
export function renderSummaryBlocks(md: string, citations: SummaryCitation[]): RenderedBlock[] {
  const blocks = splitMarkdownBlocks(md);
  if (!blocks.length) return [];
  const sig = citationSignature(citations);
  let byN: Map<number, SummaryCitation> | undefined;
  return blocks.map((block, index) => {
    const cacheKey = `${sig}\0${block}`;
    let html = cacheGet(cacheKey);
    if (html === undefined) {
      byN ??= new Map(citations.map((c) => [c.n, c]));
      html = renderRaw(block, byN);
      cacheSet(cacheKey, html);
    }
    return { key: `${index}`, html };
  });
}

/** Render LLM markdown and turn [n] markers into citation links titled with the cited page. */
export function renderSummary(md: string, citations: SummaryCitation[]): string {
  if (!md) return '';
  const sig = citationSignature(citations);
  const cacheKey = `${sig}\0full\0${md}`;
  const cached = cacheGet(cacheKey);
  if (cached !== undefined) return cached;
  const byN = new Map(citations.map((c) => [c.n, c]));
  const html = renderRaw(md, byN);
  cacheSet(cacheKey, html);
  return html;
}
