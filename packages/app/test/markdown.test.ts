import { describe, expect, it } from 'vitest';
import { splitMarkdownBlocks } from '../src/lib/markdown';

describe('incremental markdown block splitting', () => {
  it('splits paragraphs, headings and lists cleanly at blank lines', () => {
    const md = '## Title\n\nFirst paragraph [1].\n\n- Item A\n- Item B\n\nClosing [2].';
    expect(splitMarkdownBlocks(md)).toEqual([
      '## Title',
      'First paragraph [1].',
      '- Item A\n- Item B',
      'Closing [2].',
    ]);
  });

  it('keeps fenced code blocks with inner blank lines intact as one block', () => {
    const md = 'Intro\n\n```ts\nconst a = 1;\n\nconst b = 2;\n```\n\nAfter';
    expect(splitMarkdownBlocks(md)).toEqual([
      'Intro',
      '```ts\nconst a = 1;\n\nconst b = 2;\n```',
      'After',
    ]);
  });

  it('falls back to a single block when reference-style link definitions are present', () => {
    const md = 'See [docs][1].\n\n[1]: https://example.com';
    expect(splitMarkdownBlocks(md)).toEqual([md]);
  });

  it('returns an empty list for empty or whitespace-only text', () => {
    expect(splitMarkdownBlocks('')).toEqual([]);
    expect(splitMarkdownBlocks('   \n\n  ')).toEqual([]);
  });
});
