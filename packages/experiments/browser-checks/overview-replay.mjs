// Replays one scripted search (results first, overview later) into the REAL built extension page in a throwaway headless Chromium,
// and measures what the page draws before the overview's first words. Nothing leaves the machine: external DNS is refused.
// usage: node overview-replay.mjs <extension build dir> <label> <screenshot dir>
// Prints, for light and dark at 1440 px and light at 390 px: what the page draws while the overview has no words yet, where the card sits,
// and how far the first result moves when the words arrive. Run it on two builds with different labels to compare them.
import fs from 'node:fs';
import os from 'node:os';
import path from 'node:path';
import { sleep, startServers, launchChromium, newTab, findExtension } from './lib.mjs';

const [build, label, shotsDir] = process.argv.slice(2);
fs.mkdirSync(shotsDir, { recursive: true });

const hosts = ['alpha.example', 'beta.example', 'gamma.example', 'delta.example', 'epsilon.example', 'zeta.example', 'eta.example', 'theta.example'];
const results = hosts.map((host, i) => ({
  key: `https://${host}/p${i}`, url: `https://${host}/p${i}`, host, title: `Synthetic result ${i + 1} about the test topic`,
  snippet: 'A synthetic snippet that is long enough to wrap onto a second line so that the result block has a realistic height in the list.',
  sources: [{ source: 'google', rank: i + 1 }, { source: 'bing', rank: i + 2 }], rrfScore: 1 / (i + 1), score: 1 / (i + 1), meta: {},
}));
const citations = results.slice(0, 4).map((r, i) => ({ n: i + 1, url: r.url, title: r.title }));
const summaryParts = [
  '# A short synthetic overview\n\n', 'The first paragraph explains the topic in two sentences and cites its sources [1][2]. ',
  'It continues with a little more detail so the card grows while it streams.\n\n', '- First point with a citation [3]\n', '- Second point [4]\n\n',
  'A second section follows, with its own paragraph that is also cited [2][3]. It keeps going for a few more sentences so that the whole card is taller than a small fixed height, the way a real overview is.\n\n',
  '- Third point with enough words to wrap onto a second line inside the right-hand column [1]\n', '- Fourth point, shorter [2]\n', '- Fifth point that also wraps because it is written to be long enough for that [3]\n\n',
  'A closing paragraph that rounds the overview off and is long enough to wrap across several lines in the narrow column.',
];
const ev = (event) => ({ type: 'event', event });
// KIWI_CARD=1 adds the entity card of a general search (what an engine's page showed), 150 ms after the results, as the page receives it;
// KIWI_CARD=short adds one with a one-line description and two facts, which the fold hides nothing of (the toggle must not show).
const withCard = process.env.KIWI_CARD === '1' || process.env.KIWI_CARD === 'short';
const shortCard = process.env.KIWI_CARD === 'short';
const fullCard = {
  title: 'Ada Lovelace', subtitle: 'English mathematician (1815–1852)',
  description: 'Augusta Ada King, Countess of Lovelace, also known as Ada Lovelace, was an English mathematician and writer chiefly known for work on Charles Babbage\'s proposed mechanical general-purpose computer, the analytical engine. She was the first to recognise the machine had applications beyond pure calculation.',
  descriptionSource: { name: 'Wikipedia', url: 'https://en.wikipedia.org/wiki/Ada_Lovelace' },
  facts: [{ label: 'Born', value: 'December 10, 1815, London, England' }, { label: 'Died', value: 'November 27, 1852, Marylebone, London' }, { label: 'Spouse', value: 'William King-Noel, 1st Earl of Lovelace' }, { label: 'Children', value: 'Byron King-Noel, Anne Blunt, Ralph King-Milbanke' }, { label: 'Known for', value: 'Mathematics, computing' }, { label: 'Parents', value: 'Lord Byron, Lady Byron' }],
  sources: [{ source: 'google', pageUrl: 'https://www.google.com/search?q=Ada+Lovelace' }, { source: 'bravesearch', pageUrl: 'https://search.brave.com/search?q=Ada+Lovelace' }],
};
const card = shortCard ? { title: 'Ada Lovelace', subtitle: 'English mathematician', description: 'An English mathematician and writer.', facts: fullCard.facts.slice(0, 2), sources: fullCard.sources } : fullCard;
const T_RESULTS = 350; const T_FIRST_TOKEN = 2400;
// KIWI_UPDATE=failed: the early overview is not kept, a final one is started behind it and fails (the overview must show a warning icon, not a sentence).
const updateFailed = process.env.KIWI_UPDATE === 'failed';
const T_CHECKED = T_FIRST_TOKEN + 6 * 220 + 160;
const timeline = [
  { t: 30, msg: ev({ type: 'source_start', source: 'google' }) },
  { t: 40, msg: ev({ type: 'source_start', source: 'bing' }) },
  { t: 200, msg: ev({ type: 'source_done', source: 'google', count: 8, ms: 160 }) },
  { t: 210, msg: ev({ type: 'fused', results, partial: true }) },
  { t: 260, msg: ev({ type: 'summary_start', citations, phase: 'preliminary' }) },
  { t: T_RESULTS - 20, msg: ev({ type: 'source_done', source: 'bing', count: 8, ms: 300 }) },
  { t: T_RESULTS - 10, msg: ev({ type: 'fused', results }) },
  { t: T_RESULTS, msg: ev({ type: 'done', result: { query: 'synthetic', mode: 'web', results, citations: [], sourceStats: [{ source: 'google', count: 8, ms: 160 }, { source: 'bing', count: 8, ms: 300 }] } }) },
  ...(withCard ? [{ t: T_RESULTS + 150, msg: ev({ type: 'knowledge', card }) }] : []),
  ...summaryParts.map((text, i) => ({ t: T_FIRST_TOKEN + i * 220, msg: ev({ type: 'summary_delta', text, phase: 'preliminary' }) })),
  { t: T_FIRST_TOKEN + summaryParts.length * 220 + 100, msg: ev({ type: 'summary_done', text: summaryParts.join(''), phase: 'preliminary' }) },
  { t: T_FIRST_TOKEN + summaryParts.length * 220 + 160, msg: ev({ type: 'summary_checked', keep: !updateFailed, reason: updateFailed ? 'insufficient' : 'sufficient' }) },
  ...(updateFailed ? [
    { t: T_FIRST_TOKEN + summaryParts.length * 220 + 260, msg: ev({ type: 'summary_start', citations, phase: 'final' }) },
    { t: T_FIRST_TOKEN + summaryParts.length * 220 + 1500, msg: ev({ type: 'summary_error', error: 'HTTP 429: rate limited', phase: 'final' }) },
  ] : []),
];
const END = T_FIRST_TOKEN + summaryParts.length * 220 + 400 + (updateFailed ? 1500 : 0);

const injected = `(() => {
  const timeline = ${JSON.stringify(timeline)};
  const realConnect = chrome.runtime.connect.bind(chrome.runtime);
  const fake = (info) => {
    if (!info || (info.name !== 'search' && info.name !== 'summary')) return realConnect(info);
    let closed = false; const msg = [], dis = [];
    const port = { name: info.name, postMessage(m) { if (m && m.type === 'search') for (const s of timeline) setTimeout(() => { if (!closed) msg.forEach((f) => f(s.msg)); }, s.t); },
      disconnect() { closed = true; }, onMessage: { addListener: (f) => msg.push(f) }, onDisconnect: { addListener: (f) => dis.push(f) } };
    window.__kiwiFakePorts = (window.__kiwiFakePorts || 0) + 1;
    return port;
  };
  Object.defineProperty(chrome.runtime, 'connect', { value: fake, configurable: true, writable: true });
  window.__kiwiT0 = performance.now();
})();`;

const probe = `(() => {
  const q = (s) => document.querySelector(s);
  const rect = (el) => { if (!el) return null; const r = el.getBoundingClientRect(); return { x: Math.round(r.left), y: Math.round(r.top + scrollY), w: Math.round(r.width), h: Math.round(r.height) }; };
  const rail = q('.rail'); const overview = q('.overview'); const first = q('.results .result');
  const visible = (el) => !!el && getComputedStyle(el).display !== 'none' && el.getBoundingClientRect().height > 0;
  return JSON.stringify({
    fakePorts: window.__kiwiFakePorts || 0,
    resultCount: document.querySelectorAll('.results .result').length,
    overviewInDom: !!overview, overviewVisible: visible(overview), overviewText: overview ? overview.innerText.slice(0, 60) : '',
    railVisible: visible(rail), railRect: rect(rail), spinnersInBody: document.querySelectorAll('.body .spinner, .rail .spinner').length,
    legacyLoadingBar: !!q('.overview-loading'), firstResult: rect(first), resultsCol: rect(q('.results')),
    liveStatus: (q('p.sr-only[role=status]') || {}).textContent || '', docHeight: document.documentElement.scrollHeight,
    overflowX: document.documentElement.scrollWidth - document.documentElement.clientWidth,
    cardInnerScroll: (() => { const v = q('.overview-viewport'); return v ? v.scrollHeight - v.clientHeight : null; })(),
    kcard: rect(q('.kcard')), kcardFacts: document.querySelectorAll('.kcard .kcard-fact').length, kcardFactsShown: [...document.querySelectorAll('.kcard .kcard-fact')].filter((f) => f.getBoundingClientRect().height > 0).length,
    kcardToggle: (() => { const b = q('.kcard-toggle'); return b ? { shown: b.getBoundingClientRect().height > 0, text: b.textContent } : null; })(),
    kcardDescriptionLines: (() => { const d = q('.kcard-description'); return d ? Math.round(d.getBoundingClientRect().height / parseFloat(getComputedStyle(d).lineHeight)) : null; })(),
    kcardLinks: [...document.querySelectorAll('.kcard a')].map((a) => a.getAttribute('href')),
    railChildren: rail ? [...rail.children].map((c) => c.className.split(' ')[0]) : [], railScrolls: rail ? rail.scrollHeight - rail.clientHeight : null,
    overviewSpinner: overview ? overview.querySelectorAll('.spinner').length : 0,
    narration: [...document.querySelectorAll('.overview-status, .overview-phase')].map((e) => e.textContent.trim()),
    warn: q('.overview-warn') ? { label: q('.overview-warn').getAttribute('aria-label'), title: q('.overview-warn').getAttribute('title'), role: q('.overview-warn').getAttribute('role'), visible: q('.overview-warn').getBoundingClientRect().height > 0, rect: rect(q('.overview-warn')) } : null,
    controls: overview ? [...overview.querySelectorAll('.overview-controls button')].map((b) => b.textContent.trim()).filter(Boolean) : [],
    foldToggle: !!q('.overview-toggle'), cardRect: rect(overview), topbarRight: rect(q('.settings')), brand: rect(q('.brand')), searchbox: rect(q('.searchbox')),
    contentRight: (() => { const r = rect(rail || q('.results')); return r ? r.x + r.w : null; })(), viewportW: innerWidth,
  });
})()`;

const S = await startServers();
const dir = fs.mkdtempSync(path.join(os.tmpdir(), 'kiwi-qa-ext-'));
fs.cpSync(build, dir, { recursive: true });
const b = await launchChromium({ ext: dir, httpsPort: S.httpsPort });
const out = { label, build, runs: [] };
const consoleErrors = [];
try {
  const ext = await findExtension(b.browser, 'background.js');
  await sleep(1200);
  // KIWI_VIEWPORTS="light:1440x900,dark:1440x900,light:390x844" (the default) or any list of theme:WIDTHxHEIGHT.
const viewports = (process.env.KIWI_VIEWPORTS ?? 'light:1440x900,dark:1440x900,light:390x844').split(',').map((v) => { const [theme, size] = v.split(':'); const [w, h] = size.split('x').map(Number); return [theme, w, h]; });
for (const [theme, width, height] of viewports) {
    const tab = await newTab(b.browser, 'about:blank');
    await tab.send('Page.enable'); await tab.send('Runtime.enable'); await tab.send('Log.enable');
    b.browser.on((m) => { if (m.sessionId !== tab.sessionId) return;
      if (m.method === 'Runtime.exceptionThrown') consoleErrors.push(`${theme}/${width}: ${(m.params.exceptionDetails.exception?.description ?? m.params.exceptionDetails.text).slice(0, 200)}`);
      if (m.method === 'Log.entryAdded' && m.params.entry.level === 'error') consoleErrors.push(`${theme}/${width}: ${m.params.entry.text.slice(0, 160)}`); });
    await tab.send('Emulation.setDeviceMetricsOverride', { width, height, deviceScaleFactor: 1, mobile: width < 600 });
    await tab.send('Emulation.setEmulatedMedia', { features: [{ name: 'prefers-color-scheme', value: theme }] });
    await tab.send('Page.addScriptToEvaluateOnNewDocument', { source: injected });
    await tab.send('Page.navigate', { url: `chrome-extension://${ext.id}/app.html?q=${encodeURIComponent('synthetic overview check')}` });
    const t0 = Date.now();
    const at = async (name, ms) => {
      const wait = ms - (Date.now() - t0); if (wait > 0) await sleep(wait);
      const r = await tab.send('Runtime.evaluate', { expression: probe, returnByValue: true });
      const shot = await tab.send('Page.captureScreenshot', { format: 'png' });
      fs.writeFileSync(path.join(shotsDir, `${label}__${theme}-${width}__${name}.png`), Buffer.from(shot.data, 'base64'));
      return { name, ...JSON.parse(r.result.value) };
    };
    const phases = [];
    // Results are on screen; the overview is being prepared and has not produced a single word.
    phases.push(await at('1-waiting', T_RESULTS + 900));
    phases.push(await at('2-streaming', T_FIRST_TOKEN + 3 * 220 + 250));
    // The copy button shows its result itself (a check, or a warning); no sentence appears. The clipboard may be refused in a headless browser: both outcomes are read.
    await b.browser.send('Browser.grantPermissions', { permissions: ['clipboardReadWrite', 'clipboardSanitizedWrite'], origin: `chrome-extension://${ext.id}` }).catch(() => {});
    const copyProbe = await tab.send('Runtime.evaluate', { awaitPromise: true, returnByValue: true, expression: `(async () => {
      const button = [...document.querySelectorAll('.overview-controls button')].find((b) => b.textContent.includes('复制'));
      if (!button) return JSON.stringify({ button: false });
      const icon = () => button.querySelector('svg') && button.querySelector('svg').outerHTML.length;
      const before = icon(); button.focus(); button.click(); await new Promise((r) => setTimeout(r, 300));
      const during = { icon: icon(), title: button.getAttribute('title'), sr: (document.querySelector('.overview-controls .sr-only') || {}).textContent, visibleCaption: !!document.querySelector('.overview-copy-status') };
      await new Promise((r) => setTimeout(r, 2300));
      return JSON.stringify({ button: true, iconChanged: during.icon !== before, during, after: { icon: icon() === before ? 'back to the copy icon' : 'changed', sr: (document.querySelector('.overview-controls .sr-only') || {}).textContent } });
    })()` });
    console.log(`[${label}] ${theme} ${width}px copy button: ${copyProbe.result.value}`);
    // While the final overview is being written behind the early one (KIWI_UPDATE=failed only): the spinner must be on.
    const updating = updateFailed ? await at('2b-updating', T_CHECKED + 800) : null;
    phases.push(await at('3-done', END + 700));
    // The fold: what the folded card shows, what the toggle opens, and that it folds again.
    let kcardFold = null;
    if (withCard) {
      const fold = await tab.send('Runtime.evaluate', { awaitPromise: true, returnByValue: true, expression: `(async () => {
        const q = (s) => document.querySelector(s);
        const state = () => { const k = q('.kcard'); return k ? { h: Math.round(k.getBoundingClientRect().height), facts: [...document.querySelectorAll('.kcard .kcard-fact')].filter((f) => f.getBoundingClientRect().height > 0).length, descLines: Math.round(q('.kcard-description').getBoundingClientRect().height / parseFloat(getComputedStyle(q('.kcard-description')).lineHeight)) } : null; };
        const wait = (ms) => new Promise((r) => setTimeout(r, ms));
        const folded = state();
        if (!q('.kcard-toggle')) return JSON.stringify({ toggle: false, folded });
        const expanded0 = q('.kcard-toggle').getAttribute('aria-expanded');
        q('.kcard-toggle').click(); await wait(250);
        const opened = state(); const label = q('.kcard-toggle') && q('.kcard-toggle').textContent; const expanded1 = q('.kcard-toggle') && q('.kcard-toggle').getAttribute('aria-expanded');
        q('.kcard-toggle').click(); await wait(250);
        return JSON.stringify({ toggle: true, expanded: [expanded0, expanded1], folded, opened, label, refolded: state() });
      })()` });
      kcardFold = JSON.parse(fold.result.value);
    }
    out.runs.push({ theme, width, phases, kcardFold, updating });
    await b.browser.send('Target.closeTarget', { targetId: tab.targetId });
  }
  out.consoleErrors = consoleErrors;
} finally { await b.stop(); S.close(); fs.rmSync(dir, { recursive: true, force: true }); }

// Summary the human can read at a glance.
for (const run of out.runs) {
  const [wait, stream, done] = run.phases;
  const shift = (a, c) => (a.firstResult && c.firstResult ? Math.abs(c.firstResult.y - a.firstResult.y) + Math.abs(c.firstResult.x - a.firstResult.x) : 'n/a');
  console.log(`[${label}] ${run.theme} ${run.width}px | ports=${wait.fakePorts} results=${wait.resultCount}`);
  console.log(`   waiting : overviewInDom=${wait.overviewInDom} railVisible=${wait.railVisible} spinners=${wait.spinnersInBody} legacyBar=${wait.legacyLoadingBar} firstResultY=${wait.firstResult?.y}`);
  console.log(`   streaming: overviewVisible=${stream.overviewVisible} text="${stream.overviewText.replace(/\n/g, ' ')}" railX=${stream.railRect?.x} resultsRight=${stream.resultsCol ? stream.resultsCol.x + stream.resultsCol.w : '-'} firstResultShift(waiting→streaming)=${shift(wait, stream)}px`);
  console.log(`   done    : firstResultShift(waiting→done)=${shift(wait, done)}px`);
  const state = (p) => `spinner=${p.overviewSpinner} captions=${JSON.stringify(p.narration)} warn=${p.warn ? JSON.stringify({ label: p.warn.label, role: p.warn.role, visible: p.warn.visible }) : null} controls=${JSON.stringify(p.controls)}`;
  console.log(`   overview streaming: ${state(stream)}`);
  if (run.updating) console.log(`   overview updating : ${state(run.updating)}`);
  console.log(`   overview done     : ${state(done)}`);
  console.log(`   layout  : viewport=${done.viewportW} brand.x=${done.brand?.x} searchbox.x=${done.searchbox?.x} results.x=${done.resultsCol?.x} card=${JSON.stringify(done.cardRect)} contentRight=${done.contentRight} gear.x=${done.topbarRight?.x}`);
  if (withCard) console.log(`   fold    : ${JSON.stringify(run.kcardFold)}`);
  if (withCard) console.log(`   kcard   : rect=${JSON.stringify(done.kcard)} facts=${done.kcardFacts} shown=${done.kcardFactsShown} descLines=${done.kcardDescriptionLines} toggle=${JSON.stringify(done.kcardToggle)} rail=${JSON.stringify(done.railChildren)} railScrollPx=${done.railScrolls} links=${JSON.stringify(done.kcardLinks)}`);
  console.log(`   card    : innerScrollPx=${done.cardInnerScroll} foldToggle=${done.foldToggle} horizontalOverflow=${done.overflowX}px`);
  if (run.theme === 'light' && run.width === 1440) console.log(`   liveStatus while waiting: "${wait.liveStatus}"`);
}
console.log(`[${label}] console errors: ${out.consoleErrors.length}`, out.consoleErrors.slice(0, 3));
fs.writeFileSync(path.join(shotsDir, `${label}__result.json`), JSON.stringify(out, null, 1));
process.exit(0);
