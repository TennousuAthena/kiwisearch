import { afterEach, beforeEach, describe, expect, it, vi } from 'vitest';

const mock = vi.hoisted(() => ({ send: vi.fn(), extract: vi.fn(), knowledge: vi.fn() }));
vi.mock('wxt/browser', () => ({ browser: { runtime: { sendMessage: mock.send } } }));
vi.mock('@kiwi-search/core', () => ({ BROWSER_ENGINES: { amazon: {
  readySelector: '#ready', blockedSelector: '#blocked', loginSelector: '#login', minTimeoutMs: 60_000, extract: mock.extract, extractKnowledge: mock.knowledge,
} } }));
import { runEngineContent } from '../lib/engineContent';

let change: () => void;
let ready = false;
let login = false;
let observed: unknown;
const disconnect = vi.fn();
const extracted = () => mock.send.mock.calls.filter(([message]) => message.type === 'kiwi:extracted');

beforeEach(() => {
  vi.useFakeTimers();
  vi.clearAllMocks();
  ready = false;
  login = false;
  observed = undefined;
  mock.send.mockImplementation(async ({ type }) => type === 'kiwi:worker?' ? { type: 'kiwi:worker!', engine: 'amazon', requestId: 'request', count: 1, mode: 'shopping' } : { ok: true });
  mock.extract.mockImplementation(() => ready ? [{ url: 'https://www.amazon.com/dp/B005EPRFKO', title: 'Product', snippet: '', rank: 1 }] : []);
  vi.stubGlobal('document', { documentElement: null, body: null, querySelector: (selector: string) => (selector === '#ready' && ready) || (selector === '#login' && login) ? {} : null });
  vi.stubGlobal('location', { href: 'https://www.amazon.com/s?k=coffee' });
  vi.stubGlobal('MutationObserver', class {
    constructor(callback: () => void) { change = callback; }
    observe(target: unknown) { observed = target; }
    disconnect = disconnect;
  });
});
afterEach(() => { vi.clearAllTimers(); vi.useRealTimers(); vi.unstubAllGlobals(); });

describe('shopping content startup', () => {
  it('does not observe or extract an ordinary user tab', async () => {
    mock.send.mockResolvedValue({ type: 'kiwi:not-worker' });
    await runEngineContent({ early: true });
    expect(observed).toBeUndefined();
    expect(mock.extract).not.toHaveBeenCalled();
  });

  it('keeps the existing immediate completion for ordinary engine pages', async () => {
    ready = true;
    const root = {};
    Object.assign(document, { documentElement: root });
    await runEngineContent();
    expect(observed).toBe(root);
    expect(extracted()).toHaveLength(1);
    expect(disconnect).toHaveBeenCalledOnce();
  });

  it('reads streamed products before documentElement or document_idle exists, after fields settle', async () => {
    await runEngineContent({ early: true });
    expect(observed).toBe(document);
    ready = true;
    change();
    await vi.advanceTimersByTimeAsync(120);
    expect(extracted()).toHaveLength(0);
    mock.extract.mockReturnValue([{ url: 'https://www.amazon.com/dp/B005EPRFKO', title: 'Product', snippet: '', rank: 1, product: { price: 'GBP 15.13' } }]);
    change();
    await vi.advanceTimersByTimeAsync(720);
    expect(extracted()).toHaveLength(1);
    expect(extracted()[0][0].hits[0].product.price).toBe('GBP 15.13');
    expect(disconnect).toHaveBeenCalledOnce();
  });

  it('reports a login wall instead of prematurely finishing with no products', async () => {
    await runEngineContent({ early: true });
    login = true;
    change();
    await vi.advanceTimersByTimeAsync(120);
    expect(mock.send).toHaveBeenCalledWith({ type: 'kiwi:blocked', requestId: 'request', reason: 'login' });
    await vi.advanceTimersByTimeAsync(60_000);
    expect(extracted()).toHaveLength(0);
  });

  it('allows a slow Amazon document to stream products past the usual page deadline', async () => {
    await runEngineContent({ early: true });
    await vi.advanceTimersByTimeAsync(30_000);
    expect(extracted()).toHaveLength(0);
    ready = true;
    change();
    await vi.advanceTimersByTimeAsync(720);
    expect(extracted()).toHaveLength(1);
  });
});

describe('the engine page\'s entity card', () => {
  const card = { title: 'Ada Lovelace', facts: [{ label: 'Born', value: '1815' }], pageUrl: 'https://www.amazon.com/s?k=coffee' };
  const asked = (knowledge: boolean) => mock.send.mockImplementation(async ({ type }) => type === 'kiwi:worker?'
    ? { type: 'kiwi:worker!', engine: 'amazon', requestId: 'request', count: 1, mode: 'web', ...(knowledge ? { knowledge: true } : {}) } : { ok: true });

  it('is read from the page with the results and sent in the same message, when the search asked for it', async () => {
    asked(true);
    ready = true;
    mock.knowledge.mockReturnValue(card);
    Object.assign(document, { documentElement: {} });
    await runEngineContent();
    expect(extracted()).toHaveLength(1);
    expect(extracted()[0][0].knowledge).toEqual(card);
    expect(mock.knowledge).toHaveBeenCalledWith(document, 'https://www.amazon.com/s?k=coffee');
  });

  it('is not read at all when the search did not ask for it', async () => {
    asked(false);
    ready = true;
    mock.knowledge.mockReturnValue(card);
    Object.assign(document, { documentElement: {} });
    await runEngineContent();
    expect(extracted()).toHaveLength(1);
    expect('knowledge' in extracted()[0][0]).toBe(false);
    expect(mock.knowledge).not.toHaveBeenCalled();
  });

  it('sends the results alone when the page has no card or the reader throws', async () => {
    asked(true);
    ready = true;
    Object.assign(document, { documentElement: {} });
    mock.knowledge.mockReturnValue(null);
    await runEngineContent();
    expect('knowledge' in extracted()[0][0]).toBe(false);
    vi.clearAllMocks();
    asked(true);
    mock.extract.mockImplementation(() => [{ url: 'https://www.amazon.com/dp/B005EPRFKO', title: 'Product', snippet: '', rank: 1 }]);
    mock.knowledge.mockImplementation(() => { throw new Error('markup changed'); });
    await runEngineContent();
    expect(extracted()).toHaveLength(1);
    expect(extracted()[0][0].hits).toHaveLength(1);
    expect('knowledge' in extracted()[0][0]).toBe(false);
  });
});
