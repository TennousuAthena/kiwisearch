import { describe, expect, it } from 'vitest';
import { CONFIG_VERSION, DEFAULT_CONFIG, mergeConfig, migrateConfig, usableSources } from '../src/config';
import { BROWSER_ENGINES } from '../src/engines';
import { llmUsable } from '../src/llm';
import { llmEndpoint } from '../src/llmEndpoints';
import { resolveLlmSettings } from '../src/llmProfiles';

describe('config versioning', () => {
  it('binds legacy SearXNG keys to the saved origin but never reinterprets a current unbound key', () => {
    const sources = { searxng: { enabled: true, apiKey: 'test-local', baseUrl: 'https://searx.example:8443/instance' } };
    expect(migrateConfig({ version: 5, sources })?.sources?.searxng?.apiKeyOrigin).toBe('https://searx.example:8443');
    expect(migrateConfig({ version: CONFIG_VERSION, sources })?.sources?.searxng?.apiKeyOrigin).toBeUndefined();
  });

  it('treats an unversioned stored config as current and stamps the version on merge', () => {
    const stored = { llm: { apiKey: '{{SECRET_llmkey01}}' }, sources: { google: { enabled: false } } };
    const migrated = migrateConfig(stored);
    expect(migrated?.version).toBe(CONFIG_VERSION);
    const merged = mergeConfig(DEFAULT_CONFIG, migrated);
    expect(merged.version).toBe(CONFIG_VERSION);
    expect(resolveLlmSettings(merged.llm).apiKey).toBe('{{SECRET_llmkey01}}');
    expect(resolveLlmSettings(merged.llm).baseUrl).toBe(DEFAULT_CONFIG.llm.baseUrl);
    expect(merged.sources.google?.enabled).toBe(false);
    expect(merged.sources.bing?.enabled).toBe(true);
  });

  it('migrates each legacy model independently and never reuses a key across profiles or origins', () => {
    const migrated = migrateConfig({
      version: 6,
      llm: { baseUrl: 'https://api.openai.com/v1/', apiKey: 'mock-openai', model: 'gpt' },
      judge: { llm: { baseUrl: 'https://judge.example/v1', apiKey: 'mock-custom', model: 'judge' } },
    });
    const config = mergeConfig(DEFAULT_CONFIG, migrated);
    expect(config.llm.selection).toEqual({ provider: 'openai', model: 'gpt' });
    expect(resolveLlmSettings(config.llm)).toEqual({ baseUrl: 'https://api.openai.com/v1', apiKey: 'mock-openai', model: 'gpt' });
    expect(config.judge.llm.profiles?.custom?.apiKeyOrigin).toBe('https://judge.example');
    expect(resolveLlmSettings(config.judge.llm).apiKey).toBe('mock-custom');
    config.llm.selection = { provider: 'openrouter', model: 'openai/gpt' };
    expect(resolveLlmSettings(config.llm)).toEqual({ baseUrl: 'https://openrouter.ai/api/v1', apiKey: '', model: 'openai/gpt' });
    config.judge.llm.profiles!.custom!.baseUrl = 'https://other.example/v1';
    expect(resolveLlmSettings(config.judge.llm).apiKey).toBe('');
  });

  it('preserves legacy credentials without rebinding already received profile settings during upgrade', () => {
    const migrated = migrateConfig({
      version: 6,
      llm: {
        baseUrl: 'https://api.openai.com/v1', apiKey: 'mock-legacy-openai', model: 'old',
        selection: { provider: 'custom', model: 'new' },
        profiles: { custom: { baseUrl: 'https://new.example/v1', apiKey: 'mock-unbound' } },
      },
      judge: { llm: {
        baseUrl: 'https://old.example/v1', apiKey: 'mock-legacy-custom', model: 'old',
        selection: { provider: 'custom', model: 'new' },
        profiles: { custom: { baseUrl: 'https://new.example/v1' } },
      } },
    });
    const { llm, judge } = mergeConfig(DEFAULT_CONFIG, migrated);
    expect(llm.profiles?.openai?.apiKey).toBe('mock-legacy-openai');
    expect(llm.apiKey).toBe('');
    expect(resolveLlmSettings(llm)).toEqual({ baseUrl: 'https://new.example/v1', model: 'new', apiKey: '' });
    expect(judge.llm.profiles?.custom?.apiKeyOrigin).toBe('https://old.example');
    expect(resolveLlmSettings(judge.llm)).toEqual({ baseUrl: 'https://new.example/v1', model: 'new', apiKey: '' });
  });

  it('migrates an authenticated loopback gateway as custom instead of dropping its key', () => {
    const baseUrl = 'http://localhost:11434/v1';
    const config = mergeConfig(DEFAULT_CONFIG, migrateConfig({
      version: 6,
      llm: { baseUrl, apiKey: 'mock-gateway-key', model: 'gateway-model' },
      judge: { llm: { baseUrl, apiKey: '', model: 'local-model' } },
    }));
    expect(config.llm.selection?.provider).toBe('custom');
    expect(config.llm.profiles?.custom?.apiKeyOrigin).toBe('http://localhost:11434');
    expect(resolveLlmSettings(config.llm)).toEqual({ baseUrl, apiKey: 'mock-gateway-key', model: 'gateway-model' });
    expect(config.judge.llm.selection?.provider).toBe('ollama');
    expect(resolveLlmSettings(config.judge.llm)).toEqual({ baseUrl, apiKey: '', model: 'local-model' });
  });

  it('preserves the request path for a saved unversioned custom gateway', () => {
    const config = mergeConfig(DEFAULT_CONFIG, migrateConfig({
      version: 6, llm: { baseUrl: 'https://gateway.example/', apiKey: 'mock-key', model: 'gateway-model' },
    }));
    const { baseUrl, model, apiKey } = resolveLlmSettings(config.llm);
    expect(apiKey).toBe('mock-key');
    expect(llmEndpoint(baseUrl, 'chat-completions', model, false)).toBe('https://gateway.example/chat/completions');
  });

  it('unpacks the synced custom endpoint saved by a version 6 receiver', () => {
    const custom = { endpoint: { baseUrl: 'https://new.example/v1', apiFormat: 'responses' } };
    const selection = { provider: 'custom', model: 'synced-model' };
    const { llm, judge } = mergeConfig(DEFAULT_CONFIG, migrateConfig({
      version: 6,
      llm: { baseUrl: 'https://api.openai.com/v1', model: 'old', selection, profiles: { custom } },
      judge: { llm: {
        baseUrl: 'https://old.example/v1', apiKey: 'mock-legacy', model: 'old', selection, profiles: { custom },
      } },
    }));
    const expected = { baseUrl: 'https://new.example/v1', apiFormat: 'responses', model: 'synced-model', apiKey: '' };
    expect(resolveLlmSettings(llm)).toEqual(expected);
    expect(resolveLlmSettings(judge.llm)).toEqual(expected);
    expect(llm.profiles?.custom).not.toHaveProperty('endpoint');
    expect(judge.llm.profiles?.custom?.apiKeyOrigin).toBe('https://old.example');
  });

  it('gives a config stored before block lists existed the defaults, and fills what a partial one leaves out', () => {
    const before = mergeConfig(DEFAULT_CONFIG, migrateConfig({ judge: { blockedDomains: ['a.com'] } }));
    expect(before.judge.blockedDomains).toEqual(['a.com']);
    expect(before.judge.blocklists).toEqual({ recommended: [], subscriptions: [], custom: '' });
    const partial = mergeConfig(DEFAULT_CONFIG, migrateConfig({ judge: { blocklists: { recommended: ['x'] } } }));
    expect(partial.judge.blocklists).toEqual({ recommended: ['x'], subscriptions: [], custom: '' });
  });

  it('does not share the default block lists between configs', () => {
    const merged = mergeConfig(DEFAULT_CONFIG, undefined);
    merged.judge.blocklists.recommended.push('x');
    expect(DEFAULT_CONFIG.judge.blocklists.recommended).toEqual([]);
  });

  it('ignores junk and keeps unknown newer versions readable', () => {
    expect(migrateConfig(undefined)).toBeUndefined();
    expect(migrateConfig('nope')).toBeUndefined();
    expect(mergeConfig(DEFAULT_CONFIG, migrateConfig({ version: 99 })).version).toBe(CONFIG_VERSION);
  });
});

describe('config migration 1 -> 2', () => {
  it('turns off the old captcha-takes-focus default that was saved into stored configs', () => {
    const migrated = migrateConfig({ version: 1, renderer: { minIntervalMs: 5000, workerIdleMinutes: 10, focusOnCaptcha: true } });
    expect(migrated?.renderer).toEqual({ minIntervalMs: 5000, workerIdleMinutes: 10, focusOnCaptcha: false });
    expect(mergeConfig(DEFAULT_CONFIG, migrated).renderer.minIntervalMs).toBe(5000);
  });

  it('also covers a config saved before versions existed, and leaves a version-2 choice alone', () => {
    expect(migrateConfig({ renderer: { focusOnCaptcha: true } })?.renderer?.focusOnCaptcha).toBe(false);
    expect(migrateConfig({ version: 2, renderer: { focusOnCaptcha: true } })?.renderer?.focusOnCaptcha).toBe(true);
    expect(migrateConfig({ version: 1 })?.renderer?.focusOnCaptcha).toBe(false);
    expect(DEFAULT_CONFIG.renderer.focusOnCaptcha).toBe(false);
  });
});

describe('config migration 2 -> 3', () => {
  it('switches Baidu off in stored configs, keeping its other settings and every other source as saved', () => {
    const migrated = migrateConfig({ version: 2, sources: { baidu: { enabled: true, weight: 2 }, google: { enabled: false }, bing: { enabled: true } } });
    expect(migrated?.sources).toEqual({ baidu: { enabled: false, weight: 2 }, google: { enabled: false }, bing: { enabled: true } });
  });

  it('covers older and source-less configs, and leaves a version-3 choice alone', () => {
    expect(migrateConfig({ version: 1, sources: { baidu: { enabled: true } } })?.sources?.baidu?.enabled).toBe(false);
    expect(migrateConfig({ sources: { baidu: { enabled: true } } })?.sources?.baidu?.enabled).toBe(false);
    expect(migrateConfig({ version: 2 })?.sources).toEqual({ baidu: { enabled: false } });
    expect(migrateConfig({ version: 3, sources: { baidu: { enabled: true } } })?.sources?.baidu?.enabled).toBe(true);
  });

  it('is off in a fresh config, so a general search does not use Baidu unless it is turned on', () => {
    expect(DEFAULT_CONFIG.sources.baidu?.enabled).toBe(false);
    const asked = usableSources(DEFAULT_CONFIG, true, 'web').filter((source) => !source.reason).map((source) => source.id);
    expect(asked).not.toContain('baidu');
    const on = structuredClone(DEFAULT_CONFIG);
    on.sources.baidu = { enabled: true };
    expect(usableSources(on, true, 'web').filter((source) => !source.reason).map((source) => source.id)).toContain('baidu');
  });

  it('lists Baidu after every other browser engine', () => {
    expect(Object.keys(BROWSER_ENGINES).at(-1)).toBe('baidu');
  });

  it('searches Brave through its web page with no key, while the API version of it still needs one', () => {
    const reason = (id: string) => usableSources(DEFAULT_CONFIG, true, 'web').find((source) => source.id === id)?.reason;
    expect(DEFAULT_CONFIG.sources.bravesearch?.enabled).toBe(true);
    expect(reason('bravesearch')).toBeUndefined();
    expect(reason('brave')).toBe('missing API key');
    // Without the browser extension there is no page to read.
    expect(usableSources(DEFAULT_CONFIG, false, 'web').find((source) => source.id === 'bravesearch')?.reason).toBe('needs browser extension');
  });

  it('gives a config saved before the Brave web source existed its default, and keeps what the user chose for the rest', () => {
    const saved = mergeConfig(DEFAULT_CONFIG, migrateConfig({ version: 5, sources: { brave: { enabled: true, apiKey: 'k' }, google: { enabled: false } } }));
    expect(saved.sources.bravesearch).toEqual({ enabled: true });
    expect(saved.sources.brave).toEqual({ enabled: true, apiKey: 'k' });
    expect(saved.sources.google?.enabled).toBe(false);
  });
});

describe('config migration 7 -> 8', () => {
  const oldDefaults = {
    maxSources: 8, maxCharsPerSource: 3000, hedgeMs: 3000,
    early: { enabled: true, minSources: 3, waitMs: 3000, decideMs: 5000, keepThreshold: 0.7, thinking: 'off' },
  };

  it('gives a config that saved the old overview defaults the faster ones', () => {
    const config = mergeConfig(DEFAULT_CONFIG, migrateConfig({ version: 7, summary: oldDefaults }));
    expect(config.summary.hedgeMs).toBe(DEFAULT_CONFIG.summary.hedgeMs);
    expect(config.summary.maxCharsPerSource).toBe(DEFAULT_CONFIG.summary.maxCharsPerSource);
    expect(config.summary.early).toEqual(DEFAULT_CONFIG.summary.early);
  });

  it('leaves the source count alone, because the options page lets people set it', () => {
    const config = mergeConfig(DEFAULT_CONFIG, migrateConfig({ version: 7, summary: oldDefaults }));
    expect(config.summary.maxSources).toBe(8);
  });

  it('keeps any value that is not the old default', () => {
    const config = mergeConfig(DEFAULT_CONFIG, migrateConfig({
      version: 7,
      summary: { hedgeMs: 5000, maxCharsPerSource: 2400, early: { enabled: false, minSources: 4, waitMs: 2000, decideMs: 5000, keepThreshold: 0.9 } },
    }));
    expect(config.summary.hedgeMs).toBe(5000);
    expect(config.summary.maxCharsPerSource).toBe(2400);
    expect(config.summary.early).toMatchObject({ enabled: false, minSources: 4, waitMs: 2000, decideMs: 0, keepThreshold: 0.9 });
  });

  it('does not touch a config that is already current, or one without a summary section', () => {
    const current = migrateConfig({ version: CONFIG_VERSION, summary: oldDefaults });
    expect(current?.summary).toEqual(oldDefaults);
    const none = migrateConfig({ version: 7, judge: { blockedDomains: ['a.com'] } });
    expect(none?.summary).toBeUndefined();
    expect(none?.judge?.blockedDomains).toEqual(['a.com']);
  });

  it('upgrades a config from several versions back in one pass', () => {
    const config = mergeConfig(DEFAULT_CONFIG, migrateConfig({ version: 5, summary: oldDefaults }));
    expect(config.version).toBe(CONFIG_VERSION);
    expect(config.summary.early.waitMs).toBe(1000);
  });
});

describe('the knowledge card setting', () => {
  it('is on for a config stored before it existed, and a stored choice is kept', () => {
    expect(mergeConfig(DEFAULT_CONFIG, migrateConfig({ version: 7, judge: { blockedDomains: ['a.com'] } })).knowledge).toEqual({ enabled: true });
    expect(mergeConfig(DEFAULT_CONFIG, migrateConfig({ version: CONFIG_VERSION, knowledge: { enabled: false } })).knowledge.enabled).toBe(false);
    expect(DEFAULT_CONFIG.knowledge.enabled).toBe(true);
  });
});

describe('usableSources', () => {
  const config = structuredClone(DEFAULT_CONFIG);
  const reason = (id: string, mode?: Parameters<typeof usableSources>[2], hasBrowser = true) =>
    usableSources(config, hasBrowser, mode).find((source) => source.id === id)?.reason;

  it('filters by mode', () => {
    expect(reason('scholar', 'academic')).toBeUndefined();
    expect(reason('scholar', 'web')).toMatch(/not available in web/);
    expect(reason('google', 'academic')).toMatch(/not available in academic/);
    expect(reason('google', 'web')).toBeUndefined();
    expect(reason('google')).toBeUndefined();
  });

  it('uses the source declarations for prerequisites', () => {
    expect(reason('google', 'web', false)).toBe('needs browser extension');
    expect(reason('brave', 'web')).toBe('missing API key');
    config.sources.searxng = { enabled: true };
    expect(reason('searxng', 'web')).toBe('missing base URL');
    config.sources.searxng = { enabled: true, baseUrl: 'https://searx.example' };
    expect(reason('searxng', 'web')).toBeUndefined();
  });
});

describe('opt-in Douyin and Yuanbao sources', () => {
  it('keeps both disabled in fresh and existing configs, preserving saved choices', () => {
    const saved = mergeConfig(DEFAULT_CONFIG, migrateConfig({ version: 5, sources: { google: { enabled: false } } }));
    for (const id of ['douyin', 'yuanbao'] as const) {
      expect(DEFAULT_CONFIG.sources[id]).toEqual({ enabled: false });
      expect(saved.sources[id]).toEqual({ enabled: false });
      expect(usableSources(saved, true).find((source) => source.id === id)?.reason).toBe('disabled');
    }
    expect(saved.sources.google?.enabled).toBe(false);
    const optedIn = mergeConfig(DEFAULT_CONFIG, migrateConfig({ version: 5, sources: { douyin: { enabled: true }, yuanbao: { enabled: true } } }));
    expect(optedIn.sources.douyin?.enabled).toBe(true);
    expect(optedIn.sources.yuanbao?.enabled).toBe(true);
  });

  it('uses the browser without API keys and only runs each source in its own mode', () => {
    const config = mergeConfig(DEFAULT_CONFIG, { sources: { douyin: { enabled: true }, yuanbao: { enabled: true } } });
    const reason = (id: string, mode: Parameters<typeof usableSources>[2], hasBrowser = true) =>
      usableSources(config, hasBrowser, mode).find((source) => source.id === id)?.reason;
    expect(reason('douyin', 'video')).toBeUndefined();
    expect(reason('yuanbao', 'web')).toBeUndefined();
    expect(reason('douyin', 'web')).toBe('not available in web mode');
    expect(reason('yuanbao', 'video')).toBe('not available in video mode');
    expect(reason('douyin', 'video', false)).toBe('needs browser extension');
    expect(reason('yuanbao', 'web', false)).toBe('needs browser extension');
  });
});

describe('llmUsable', () => {
  const llm = (baseUrl: string, apiKey = '') => ({ baseUrl, apiKey, model: 'm' });
  it('requires a key for remote endpoints', () => {
    expect(llmUsable(llm('https://api.deepseek.com/v1'))).toBe(false);
    expect(llmUsable(llm('https://api.deepseek.com/v1', '{{SECRET_llmkey01}}'))).toBe(true);
  });
  it('allows keyless local servers', () => {
    expect(llmUsable(llm('http://localhost:11434/v1'))).toBe(true);
    expect(llmUsable(llm('http://127.0.0.1:11434/v1'))).toBe(true);
    expect(llmUsable(llm('http://[::1]:11434/v1'))).toBe(true);
    expect(llmUsable(llm('http://localhost.evil.example/v1'))).toBe(false);
  });
  it('rejects missing or malformed settings', () => {
    expect(llmUsable(undefined)).toBe(false);
    expect(llmUsable({ baseUrl: '', apiKey: 'k', model: 'm' })).toBe(false);
    expect(llmUsable(llm('not a url'))).toBe(false);
  });
});
