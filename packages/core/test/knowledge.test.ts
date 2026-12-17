import { readFileSync } from 'node:fs';
import { Window } from 'happy-dom';
import { describe, expect, it } from 'vitest';
import { DEFAULT_CONFIG } from '../src/config';
import { createSourceCache, createValueCache } from '../src/cache';
import { baiduKnowledge, braveKnowledge, duckduckgoKnowledge, googleKnowledge } from '../src/engines/knowledge';
import { addCandidate, buildCard, cleanCandidate, endAtSentence, entityKey, isChineseText, titleMatchesQuery, wantsChinese } from '../src/knowledge';
import { runSearch } from '../src/pipeline';
import type { Env, FusionConfig, KnowledgeCandidate, PipelineEvent, SearchHit, SourceId } from '../src/types';

const fixture = (name: string) => {
  // Fixtures have no scripts; nothing may run or load all the same.
  const window = new Window({ settings: { disableJavaScriptEvaluation: true, disableJavaScriptFileLoading: true, disableCSSFileLoading: true } });
  window.document.write(readFileSync(new URL(`./fixtures/knowledge/${name}`, import.meta.url), 'utf8'));
  return window.document as unknown as ParentNode;
};
const PAGE = 'https://www.example-engine.test/search?q=x';

const candidate = (source: SourceId, title: string, extra: Partial<KnowledgeCandidate> = {}): KnowledgeCandidate => ({
  source, title, facts: [{ label: 'Born', value: '1815' }], pageUrl: `https://${source}.example/search`, ...extra,
});

describe('which card a query gets', () => {
  it('reads one name the same across brackets, case and punctuation', () => {
    expect(entityKey('Rust (programming language)')).toBe('rust');
    expect(entityKey('阿达·洛夫莱斯')).toBe(entityKey('阿达 洛夫莱斯'));
    expect(titleMatchesQuery('Rust', 'Rust (programming language)')).toBe(true);
    expect(titleMatchesQuery('Pride and Prejudice', 'pride and prejudice')).toBe(true);
    expect(titleMatchesQuery('清华大学', '清华大学')).toBe(true);
  });

  it('gives no card to a question about the entity, to a longer or different name, or to another language', () => {
    expect(titleMatchesQuery('清华大学', '清华大学怎么申请')).toBe(false);
    expect(titleMatchesQuery('Rust', 'Rust 生命周期')).toBe(false);
    // The ambiguity an engine resolved on its own: it is not Kiwi's to resolve.
    expect(titleMatchesQuery('Apple', '苹果')).toBe(false);
    expect(titleMatchesQuery('苹果公司', '苹果')).toBe(false);
    expect(titleMatchesQuery('Orgueil et Préjugés', 'Pride and Prejudice')).toBe(false);
    expect(titleMatchesQuery('Hamilton Township, Warren County, Ohio', 'Zorvelquint Haldmere')).toBe(false);
  });

  it('needs at least two letters or characters', () => {
    expect(titleMatchesQuery('A', 'a')).toBe(false);
  });
});

describe('cleaning a candidate', () => {
  it('collapses whitespace, clamps lengths, drops repeated labels and links that are not http(s)', () => {
    const cleaned = cleanCandidate({
      source: 'google', title: '  Ada \n Lovelace ', pageUrl: 'https://g.example/s', subtitle: ' x '.repeat(100), description: 'd'.repeat(900),
      descriptionSource: { name: 'Wikipedia', url: 'javascript:alert(1)' },
      facts: [{ label: 'Born', value: '1815' }, { label: 'born:', value: 'again' }, { label: '', value: 'no label' }, { label: 'Died', value: '' }, { label: 'Died', value: '1852' }],
    })!;
    expect(cleaned.title).toBe('Ada Lovelace');
    expect(cleaned.subtitle!.length).toBeLessThanOrEqual(120);
    expect(cleaned.description!.length).toBeLessThanOrEqual(600);
    expect(cleaned.descriptionSource).toEqual({ name: 'Wikipedia' });
    expect(cleaned.facts).toEqual([{ label: 'Born', value: '1815' }, { label: 'Died', value: '1852' }]);
  });

  it('keeps nothing that has neither a description nor a fact, nor a page to link to', () => {
    expect(cleanCandidate({ source: 'google', title: 'Ada', facts: [], pageUrl: 'https://g.example/s' })).toBeNull();
    expect(cleanCandidate({ source: 'google', title: 'Ada', facts: [{ label: 'a', value: 'b' }], pageUrl: 'ftp://g.example/s' })).toBeNull();
  });

  it('drops the description together with its source when the user blocks that site', () => {
    const raw = candidate('brave', 'Ada Lovelace', { description: 'An English mathematician.', descriptionSource: { name: 'Wikipedia', url: 'https://en.wikipedia.org/wiki/Ada_Lovelace' } });
    const cleaned = cleanCandidate(raw, (url) => new URL(url).hostname.endsWith('wikipedia.org'))!;
    expect(cleaned.description).toBeUndefined();
    expect(cleaned.descriptionSource).toBeUndefined();
    expect(cleaned.facts).toHaveLength(1);
    expect(cleanCandidate({ ...raw, facts: [] }, () => true)).toBeNull();
  });
});

describe('merging the engines', () => {
  const wiki = { name: 'Wikipedia', url: 'https://en.wikipedia.org/wiki/Ada_Lovelace' };

  it('is the first matching card, which later ones only add to', () => {
    const card = buildCard('Ada Lovelace', [
      candidate('google', 'Ada Lovelace', { subtitle: 'Mathematician and writer', facts: [{ label: 'Born', value: 'December 10, 1815' }] }),
      candidate('bravesearch', 'Ada Lovelace', { subtitle: 'English mathematician', description: 'Augusta Ada King wrote the first program.', descriptionSource: wiki,
        facts: [{ label: 'Born', value: '10 December 1815' }, { label: 'Died', value: '27 November 1852' }] }),
    ])!;
    expect(card.subtitle).toBe('Mathematician and writer');
    expect(card.description).toMatch(/first program/);
    expect(card.descriptionSource).toEqual(wiki);
    // A different wording of a value that is already shown neither replaces it nor is shown beside it.
    expect(card.facts).toEqual([{ label: 'Born', value: 'December 10, 1815' }, { label: 'Died', value: '27 November 1852' }]);
    expect(card.sources.map((s) => s.source)).toEqual(['google', 'bravesearch']);
  });

  it('shows at most six facts', () => {
    const facts = Array.from({ length: 9 }, (_, i) => ({ label: `Label ${i}`, value: `Value ${i}` }));
    expect(buildCard('Ada Lovelace', [candidate('google', 'Ada Lovelace', { facts })])!.facts).toHaveLength(6);
  });

  it('does not take a card that is not about the query, and keeps the card it has when one that is not arrives', () => {
    expect(buildCard('Ada Lovelace', [candidate('google', 'Charles Babbage')])).toBeUndefined();
    const first = addCandidate(undefined, candidate('google', 'Ada Lovelace'), 'Ada Lovelace')!;
    expect(addCandidate(first, candidate('duckduckgo', 'Charles Babbage'), 'Ada Lovelace')).toBe(first);
  });

  it('merges a bare name with the same name qualified, and refuses two different qualifiers', () => {
    const rust = addCandidate(undefined, candidate('bravesearch', 'Rust', { facts: [{ label: 'Paradigm', value: 'multi-paradigm' }] }), 'Rust')!;
    const qualified = addCandidate(rust, candidate('duckduckgo', 'Rust (programming language)', { facts: [{ label: 'Designed by', value: 'Graydon Hoare' }] }), 'Rust')!;
    expect(qualified.facts.map((f) => f.label)).toEqual(['Paradigm', 'Designed by']);
    const planet = addCandidate(undefined, candidate('google', 'Mercury (planet)'), 'Mercury')!;
    expect(addCandidate(planet, candidate('bravesearch', 'Mercury (element)', { facts: [{ label: 'Symbol', value: 'Hg' }] }), 'Mercury')).toBe(planet);
  });

  it('does not merge two cards with one name that cite different articles', () => {
    const planet = addCandidate(undefined, candidate('google', 'Mercury', { description: 'A planet.', descriptionSource: { name: 'Wikipedia', url: 'https://en.wikipedia.org/wiki/Mercury_(planet)' } }), 'Mercury')!;
    const element = candidate('bravesearch', 'Mercury', { subtitle: 'chemical element', facts: [{ label: 'Symbol', value: 'Hg' }], description: 'A metal.', descriptionSource: { name: 'Wikipedia', url: 'https://en.wikipedia.org/wiki/Mercury_(element)' } });
    expect(addCandidate(planet, element, 'Mercury')).toBe(planet);
  });

  it('returns the same card when a later engine adds nothing', () => {
    const first = addCandidate(undefined, candidate('google', 'Ada Lovelace'), 'Ada Lovelace')!;
    expect(addCandidate(first, candidate('google', 'Ada Lovelace'), 'Ada Lovelace')).toBe(first);
  });
});

describe('the engines\' own cards, as captured on 2026-12-16', () => {
  it('Google: name, what it is, the description with its source, and the rows of the panel', () => {
    const card = googleKnowledge(fixture('google-ada.html'), PAGE)!;
    expect(card.title).toBe('Ada Lovelace');
    expect(card.subtitle).toBe('Mathematician and writer');
    expect(card.description).toMatch(/^Augusta Ada King, Countess of Lovelace, also known as Ada Lovelace, was an English mathematician/);
    expect(card.description).not.toMatch(/Description|Wikipedia/);
    // Google wraps the source link (`/goto?url=…`): the name is shown, the address is not an address of the source.
    expect(card.descriptionSource).toEqual({ name: 'Wikipedia', url: undefined });
    const rows = Object.fromEntries(card.facts.map((f) => [f.label, f.value]));
    expect(rows.Born).toBe('December 10, 1815, London, United Kingdom');
    expect(rows.Spouse).toBe('William King-Noel, 1st Earl of Lovelace (m. 1835–1852)');
    expect(rows.Children).not.toMatch(/See more/);
  });

  it('Google: a rating line is not what the entity is, and a panel of facts alone is a card', () => {
    expect(googleKnowledge(fixture('google-tsinghua.html'), PAGE)!.subtitle).toBeUndefined();
    const book = googleKnowledge(fixture('google-pride.html'), PAGE)!;
    expect(book.subtitle).toBe('Novel by Jane Austen');
    expect(book.description).toBeUndefined();
    expect(book.facts.length).toBeGreaterThan(0);
  });

  it('Google: no panel, no card', () => {
    expect(googleKnowledge(new Window().document as unknown as ParentNode, PAGE)).toBeNull();
  });

  it('Brave: the infobox, with the source link that goes straight to the article', () => {
    const card = braveKnowledge(fixture('brave-ada.html'), PAGE)!;
    expect(card.title).toBe('Ada Lovelace');
    expect(card.subtitle).toBe('English mathematician (1815–1852)');
    expect(card.description).toMatch(/^Augusta Ada King, Countess of Lovelace \(née Byron/);
    expect(card.descriptionSource).toEqual({ name: 'Wikipedia', url: 'https://en.wikipedia.org/wiki/Ada_Lovelace' });
    // A value on several lines reads as one list.
    expect(card.facts.find((f) => f.label === 'Born')!.value).toBe('Augusta Ada Byron, 10 December 1815, London, England');
  });

  it('Brave: the page prints its attribute table twice, and the card keeps each label once', () => {
    const raw = braveKnowledge(fixture('brave-tsinghua.html'), PAGE)!;
    expect(raw.facts.filter((f) => f.label === 'Former name').length).toBeGreaterThan(1);
    expect(cleanCandidate({ ...raw, source: 'bravesearch' })!.facts.filter((f) => f.label === 'Former name')).toHaveLength(1);
  });

  it('DuckDuckGo: the "about" module with its Wikipedia link and its fact list', () => {
    const card = duckduckgoKnowledge(fixture('duckduckgo-ada.html'), PAGE)!;
    expect(card.title).toBe('Ada Lovelace');
    expect(card.subtitle).toBe('English mathematician (1815–1852)');
    expect(card.description).toMatch(/^Augusta Ada King, Countess of Lovelace, also known as Ada Lovelace/);
    expect(card.description).not.toMatch(/Read more/);
    expect(card.descriptionSource).toEqual({ name: 'Wikipedia', url: 'https://en.wikipedia.org/wiki/Ada_Lovelace' });
    expect(card.facts.find((f) => f.label === 'Died')!.value).toMatch(/^November 27, 1852/);
    expect(duckduckgoKnowledge(fixture('duckduckgo-tsinghua.html'), PAGE)!.facts).toEqual([]);
  });

  it('DuckDuckGo shows a card for the wrong entity when the query is only close to one; the query check refuses it', () => {
    const card = duckduckgoKnowledge(fixture('duckduckgo-wrong-entity.html'), PAGE)!;
    expect(card.title).toBe('Hamilton Township, Warren County, Ohio');
    expect(addCandidate(undefined, { ...card, source: 'duckduckgo' }, 'Zorvelquint Haldmere')).toBeUndefined();
  });

  it('Baidu: the Baike entry of a school, with the header card\'s first line as what it is', () => {
    const card = baiduKnowledge(fixture('baidu-tsinghua.html'), PAGE)!;
    expect(card.title).toBe('清华大学');
    expect(card.subtitle).toMatch(/^北京 综合类 公办 本科/);
    expect(card.subtitle).not.toMatch(/对比/);
    expect(card.description).toMatch(/^清华大学（Tsinghua University，缩写THU），简称：清华（Tsinghua），位于北京市海淀区/);
    expect(card.descriptionSource).toEqual({ name: '百度百科', url: 'https://baike.baidu.com/item/%E6%B8%85%E5%8D%8E%E5%A4%A7%E5%AD%A6/111764' });
    expect(card.facts).toEqual([]);
    expect(addCandidate(undefined, { ...card, source: 'baidu' }, '清华大学')?.title).toBe('清华大学');
    expect(addCandidate(undefined, { ...card, source: 'baidu' }, '清华大学怎么申请')).toBeUndefined();
  });

  it('Baidu: an entry without a header card, and an entry whose title is a longer name than the query', () => {
    const mountain = baiduKnowledge(fixture('baidu-everest.html'), PAGE)!;
    expect(mountain.title).toBe('珠穆朗玛峰');
    expect(mountain.subtitle).toBeUndefined();
    expect(mountain.description).toMatch(/^珠穆朗玛峰，是喜马拉雅山脉的主峰/);
    const company = baiduKnowledge(fixture('baidu-xiaomi.html'), PAGE)!;
    expect(company.title).toMatch(/^小米科技有限责任公司/);
    expect(addCandidate(undefined, { ...company, source: 'baidu' }, '小米公司')).toBeUndefined();
    expect(baiduKnowledge(new Window().document as unknown as ParentNode, PAGE)).toBeNull();
  });

  it('Brave in Chinese: a Chinese card whose description the engine cut off with an ellipsis', () => {
    const raw = braveKnowledge(fixture('brave-tsinghua-zh.html'), PAGE)!;
    expect(raw.title).toBe('清华大学');
    expect(raw.subtitle).toBe('中华人民共和国北京市综合性大学');
    expect(raw.descriptionSource).toEqual({ name: 'Wikipedia', url: 'https://zh.wikipedia.org/wiki/%E6%B8%85%E5%8D%8E%E5%A4%A7%E5%AD%A6' });
    expect(raw.facts.map((f) => f.label)).toContain('校训');
    expect(raw.description).toMatch(/(?:\.\.\.|…)$/);
    const cleaned = cleanCandidate({ ...raw, source: 'bravesearch' })!;
    expect(cleaned.description).toMatch(/亞洲頂級學府。$/);
    expect(cleaned.facts.map((f) => f.label)).toEqual(['老校名', '校训', '创办时间']);
    expect(isChineseText([cleaned.description, cleaned.subtitle, ...cleaned.facts.map((f) => `${f.label} ${f.value}`)].join(' '))).toBe(true);
  });

  it('DuckDuckGo: the description the engine cut off in the middle of a sentence ends at the last whole one', () => {
    const raw = duckduckgoKnowledge(fixture('duckduckgo-ada.html'), PAGE)!;
    expect(raw.description).toMatch(/reformer…$/);
    expect(cleanCandidate({ ...raw, source: 'duckduckgo' })!.description).toMatch(/Lovelace is often considered the first computer programmer\.$/);
  });

  it('the same person on three engines is one card, from the first that read it', () => {
    const query = 'Ada Lovelace';
    const read = [
      { ...googleKnowledge(fixture('google-ada.html'), PAGE)!, source: 'google' as const },
      { ...braveKnowledge(fixture('brave-ada.html'), PAGE)!, source: 'bravesearch' as const },
      { ...duckduckgoKnowledge(fixture('duckduckgo-ada.html'), PAGE)!, source: 'duckduckgo' as const },
    ];
    const card = buildCard(query, read)!;
    expect(card.sources.map((s) => s.source)).toEqual(['google', 'bravesearch', 'duckduckgo']);
    expect(card.facts).toHaveLength(6);
    // Google's panel has no URL for its description, Brave's has: the card takes the first description there is, with its own source.
    expect(card.descriptionSource?.name).toBe('Wikipedia');
    expect(new Set(card.facts.map((f) => entityKey(f.label))).size).toBe(card.facts.length);
  });

  it('the card of a French Brave page is not the card of an English query', () => {
    const card = braveKnowledge(fixture('brave-pride-fr.html'), PAGE)!;
    expect(card.title).toBe('Orgueil et Préjugés');
    expect(addCandidate(undefined, { ...card, source: 'bravesearch' }, 'Pride and Prejudice')).toBeUndefined();
  });
});

describe('a description the engine cut off', () => {
  it('ends at the last complete sentence', () => {
    const para = 'Augusta Ada King was an English mathematician and writer. She was the first to recognise the machine had applications beyond pure calculation. Lovelace was the only legitimate child of poet Lord Byron and reformer…';
    expect(endAtSentence(para)).toBe('Augusta Ada King was an English mathematician and writer. She was the first to recognise the machine had applications beyond pure calculation.');
    expect(endAtSentence('清华大学是一所综合性研究型大学，创办于1911年。简称清华，位于北京市海淀区，是教育部直属的…')).toBe('清华大学是一所综合性研究型大学，创办于1911年。');
    expect(endAtSentence('She said “the machine works well.” Then the machine started to calculate and…')).toBe('She said “the machine works well.”');
    expect(endAtSentence('Is the machine ready to run the program? Yes, and it starts to calculate the table of…')).toBe('Is the machine ready to run the program?');
  });

  it('is left as the engine wrote it when there is no complete sentence to stop at', () => {
    for (const text of [
      'Augusta Ada King, Countess of Lovelace, also known as Ada Lovelace, was an English mathematician and writer chiefly known for work on Charles …',
      'Hi. Then the machine started to calculate the table of numbers and…',
      'Mr. Darcy meets Elizabeth Bennet at the ball in Meryton and then with Mr. Wickham and…',
      'J. R. R. Tolkien was an English writer and philologist who wrote The Hobbit and…',
    ]) expect(endAtSentence(text)).toBe(text);
  });

  it('leaves a description that is not cut off alone', () => {
    const text = 'One sentence that is long enough to stand. Another one that is complete.';
    expect(endAtSentence(text)).toBe(text);
    expect(endAtSentence('A sentence… that has an ellipsis in the middle of it and goes on to the end.')).toBe('A sentence… that has an ellipsis in the middle of it and goes on to the end.');
  });

  it('also trims the description a card is cut to at 600 characters', () => {
    const sentence = 'The machine could calculate a table of numbers. ';
    const cleaned = cleanCandidate({ source: 'google', title: 'Ada', pageUrl: 'https://g.example/s', facts: [], description: sentence.repeat(20) })!;
    expect(cleaned.description!.length).toBeLessThanOrEqual(600);
    expect(cleaned.description).toMatch(/numbers\.$/);
  });
});

describe('the language of a card', () => {
  it('knows a Chinese query from one in another script', () => {
    expect(wantsChinese('清华大学')).toBe(true);
    expect(wantsChinese('Rust 生命周期')).toBe(true);
    expect(wantsChinese('Tsinghua University')).toBe(false);
    expect(wantsChinese('東京タワー')).toBe(false);
    expect(wantsChinese('서울대학교 서울')).toBe(false);
  });

  it('calls a text Chinese when Han characters are a third of its letters', () => {
    expect(isChineseText('清华大学（Tsinghua University，缩写THU），简称清华，位于北京市海淀区')).toBe(true);
    expect(isChineseText('Tsinghua University is a public research university. Motto: 自强不息')).toBe(false);
    expect(isChineseText('1911')).toBe(false);
  });
});

describe('one card, one language', () => {
  const zhWiki = 'https://zh.wikipedia.org/wiki/%E6%B8%85%E5%8D%8E%E5%A4%A7%E5%AD%A6';
  const english = candidate('google', '清华大学', {
    description: 'Tsinghua University is a public research university in Haidian, Beijing, China.', descriptionSource: { name: 'Wikipedia' },
    facts: [{ label: 'Founded', value: '1911' }, { label: 'Mascot', value: 'Tsingerhua' }],
  });
  const chinese = candidate('bravesearch', '清华大学', {
    subtitle: '中华人民共和国北京市综合性大学', description: '清华大学，简称清华，是一所位于北京市海淀区的公立综合研究型大学。', descriptionSource: { name: 'Wikipedia', url: zhWiki },
    facts: [{ label: '校训', value: '自强不息 厚德载物' }, { label: '老校名', value: '清华学堂' }],
  });

  it('is the Chinese card for a Chinese query, whichever engine came first', () => {
    for (const order of [[english, chinese], [chinese, english]]) {
      const card = buildCard('清华大学', order)!;
      expect(card.subtitle).toBe('中华人民共和国北京市综合性大学');
      expect(card.description).toMatch(/^清华大学，简称清华/);
      expect(card.facts.map((f) => f.label)).toEqual(['校训', '老校名']);
      expect(card.sources.map((s) => s.source)).toEqual(['bravesearch']);
    }
  });

  it('is the first engine\'s card as it wrote it when no engine showed a Chinese one', () => {
    const card = buildCard('清华大学', [english])!;
    expect(card.description).toMatch(/^Tsinghua University is a public research university/);
    expect(card.facts.map((f) => f.label)).toEqual(['Founded', 'Mascot']);
  });

  it('merges only the engines that wrote the same language', () => {
    const baidu = candidate('baidu', '清华大学', { description: '清华大学是中华人民共和国教育部直属的综合性研究型大学。', descriptionSource: { name: 'Wikipedia', url: zhWiki }, facts: [{ label: '创办时间', value: '1911年' }] });
    const duckduckgo = candidate('duckduckgo', '清华大学', { description: 'Tsinghua University is a public university.', facts: [{ label: 'Colors', value: 'White, Purple' }] });
    const card = buildCard('清华大学', [english, chinese, duckduckgo, baidu])!;
    expect(card.sources.map((s) => s.source)).toEqual(['bravesearch', 'baidu']);
    expect(card.facts.map((f) => f.label)).toEqual(['校训', '老校名', '创办时间']);
    expect(card.description).toMatch(/^清华大学，简称清华/);
  });

  it('leaves the language to the first card for a query that is not Chinese', () => {
    const en = candidate('google', 'Ada Lovelace', { description: 'An English mathematician and writer who worked with Charles Babbage.' });
    const zh = candidate('baidu', 'Ada Lovelace', { description: '英国数学家，被认为是第一位计算机程序员，与巴贝奇合作设计了分析机的程序。' });
    expect(buildCard('Ada Lovelace', [en, zh])!.sources.map((s) => s.source)).toEqual(['google']);
    expect(buildCard('Ada Lovelace', [zh, en])!.sources.map((s) => s.source)).toEqual(['baidu']);
  });

  it('does not let a Chinese card about something else decide the language', () => {
    const other = candidate('bravesearch', '北京大学', { description: '北京大学是中华人民共和国教育部直属的综合性研究型大学。' });
    expect(buildCard('清华大学', [english, other])!.description).toMatch(/^Tsinghua/);
  });
});

describe('the card in a search', () => {
  const hit = (source: SourceId, n = 1): SearchHit => ({ source, url: `https://example.com/${source}/${n}`, title: `Result ${n}`, snippet: 'text', rank: n });
  const configFor = (...enabled: SourceId[]): FusionConfig => {
    const config = structuredClone(DEFAULT_CONFIG);
    for (const [id, settings] of Object.entries(config.sources)) if (settings) settings.enabled = enabled.includes(id as SourceId);
    config.rerank.provider = 'none';
    config.judge.provider = 'none';
    config.summary.enabled = false;
    return config;
  };
  const read = (title: string, extra: Partial<KnowledgeCandidate> = {}) => ({ title, facts: [{ label: 'Born', value: '1815' }], pageUrl: 'https://engine.example/search', ...extra });

  it('is an event of its own, and the results do not wait for it', async () => {
    const events: PipelineEvent[] = [];
    const env: Env = {
      fetch,
      runBrowserEngine: async (engine, _query, opts) => {
        opts.onKnowledge?.(read('Ada Lovelace'));
        return [hit(engine.id)];
      },
    };
    const result = await runSearch('Ada Lovelace', configFor('google'), env, { onEvent: (event) => events.push(event) });
    const cards = events.filter((event) => event.type === 'knowledge');
    expect(cards).toHaveLength(1);
    expect(cards[0]).toMatchObject({ card: { title: 'Ada Lovelace', sources: [{ source: 'google' }] } });
    expect(result.knowledge?.title).toBe('Ada Lovelace');
  });

  it('is asked for only in a general search with cards on, and only from browser engines that can read one', async () => {
    const asked: Record<string, boolean> = {};
    const env: Env = {
      fetch,
      runBrowserEngine: async (engine, _query, opts) => {
        asked[engine.id] = !!opts.onKnowledge;
        return [hit(engine.id)];
      },
    };
    await runSearch('Ada Lovelace', configFor('google', 'bing'), env);
    expect(asked).toEqual({ google: true, bing: false });
    const off = configFor('google');
    off.knowledge.enabled = false;
    asked.google = true;
    const events: PipelineEvent[] = [];
    await runSearch('Ada Lovelace', off, env, { onEvent: (event) => events.push(event) });
    expect(asked.google).toBe(false);
    expect(events.some((event) => event.type === 'knowledge')).toBe(false);
    asked.google = true;
    await runSearch('Ada Lovelace', configFor('google'), env, { mode: 'news' });
    expect(asked.google).toBe(false);
  });

  it('shows nothing for a card about something else, and survives a card that cannot be used', async () => {
    const events: PipelineEvent[] = [];
    const env: Env = {
      fetch,
      runBrowserEngine: async (engine, _query, opts) => {
        opts.onKnowledge?.(read('Hamilton Township, Warren County, Ohio'));
        opts.onKnowledge?.({ title: '', facts: [], pageUrl: 'not a url' });
        return [hit(engine.id)];
      },
    };
    const result = await runSearch('Zorvelquint Haldmere', configFor('google'), env, { onEvent: (event) => events.push(event) });
    expect(events.some((event) => event.type === 'knowledge')).toBe(false);
    expect(result.knowledge).toBeUndefined();
    expect(result.results).toHaveLength(1);
  });

  it('is kept with the cached results, so a repeated search has its card too, and a page without one is remembered as that', async () => {
    let runs = 0;
    // A real source cache and knowledge cache, as the extension makes them.
    const env: Env = {
      fetch,
      cache: createSourceCache(),
      knowledgeCache: createValueCache<Omit<KnowledgeCandidate, 'source'> | null>(),
      runBrowserEngine: async (engine, _query, opts) => {
        runs++;
        if (runs === 1) opts.onKnowledge?.(read('Ada Lovelace'));
        return [hit(engine.id)];
      },
    };
    await runSearch('Ada Lovelace', configFor('google'), env);
    const events: PipelineEvent[] = [];
    await runSearch('Ada Lovelace', configFor('google'), env, { onEvent: (event) => events.push(event) });
    expect(runs).toBe(1);
    expect(events.filter((event) => event.type === 'knowledge')).toHaveLength(1);
    // Refreshing reads the page again and replaces what was kept, here with a page that has no card.
    await runSearch('Ada Lovelace', configFor('google'), env, { refresh: true });
    const after: PipelineEvent[] = [];
    await runSearch('Ada Lovelace', configFor('google'), env, { onEvent: (event) => after.push(event) });
    expect(runs).toBe(2);
    expect(after.some((event) => event.type === 'knowledge')).toBe(false);
  });

  it('is replaced by a card in the query\'s language that arrives later, and the result carries the last one', async () => {
    const wait = (ms: number) => new Promise<void>((resolve) => setTimeout(resolve, ms));
    const events: PipelineEvent[] = [];
    const env: Env = {
      fetch,
      runBrowserEngine: async (engine, _query, opts) => {
        if (engine.id === 'google') opts.onKnowledge?.(read('清华大学', { description: 'Tsinghua University is a public research university in Haidian, Beijing, China.', facts: [{ label: 'Founded', value: '1911' }] }));
        else { await wait(40); opts.onKnowledge?.(read('清华大学', { description: '清华大学，简称清华，是一所位于北京市海淀区的公立综合研究型大学。', facts: [{ label: '校训', value: '自强不息 厚德载物' }] })); }
        return [hit(engine.id)];
      },
    };
    const result = await runSearch('清华大学', configFor('google', 'bravesearch'), env, { onEvent: (event) => events.push(event) });
    const cards = events.filter((event) => event.type === 'knowledge');
    expect(cards).toHaveLength(2);
    expect(cards[0]).toMatchObject({ card: { description: expect.stringMatching(/^Tsinghua/), sources: [{ source: 'google' }] } });
    expect(cards[1]).toMatchObject({ card: { description: expect.stringMatching(/^清华大学，简称清华/), sources: [{ source: 'bravesearch' }] } });
    expect(result.knowledge?.facts).toEqual([{ label: '校训', value: '自强不息 厚德载物' }]);
  });

  it('does not send the card again when a card in another language changes nothing', async () => {
    const wait = (ms: number) => new Promise<void>((resolve) => setTimeout(resolve, ms));
    const events: PipelineEvent[] = [];
    const env: Env = {
      fetch,
      runBrowserEngine: async (engine, _query, opts) => {
        if (engine.id === 'bravesearch') opts.onKnowledge?.(read('清华大学', { description: '清华大学，简称清华，是一所位于北京市海淀区的公立综合研究型大学。' }));
        else { await wait(40); opts.onKnowledge?.(read('清华大学', { description: 'Tsinghua University is a public research university in Haidian, Beijing, China.' })); }
        return [hit(engine.id)];
      },
    };
    const result = await runSearch('清华大学', configFor('google', 'bravesearch'), env, { onEvent: (event) => events.push(event) });
    expect(events.filter((event) => event.type === 'knowledge')).toHaveLength(1);
    expect(result.knowledge?.sources.map((s) => s.source)).toEqual(['bravesearch']);
  });

  it('leaves out a description whose source the user blocks', async () => {
    const config = configFor('google');
    config.judge.blockedDomains = ['wikipedia.org'];
    const env: Env = {
      fetch,
      runBrowserEngine: async (engine, _query, opts) => {
        opts.onKnowledge?.(read('Ada Lovelace', { description: 'An English mathematician.', descriptionSource: { name: 'Wikipedia', url: 'https://en.wikipedia.org/wiki/Ada_Lovelace' } }));
        return [hit(engine.id)];
      },
    };
    const result = await runSearch('Ada Lovelace', config, env);
    expect(result.knowledge?.description).toBeUndefined();
    expect(result.knowledge?.descriptionSource).toBeUndefined();
    expect(result.knowledge?.facts).toHaveLength(1);
  });
});
