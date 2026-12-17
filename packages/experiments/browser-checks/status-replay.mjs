// Replays scripted searches into the REAL built extension page in a throwaway headless Chromium (external DNS refused) and reads what the
// status line says in each situation. The line must carry the count, a spinner while more is coming, and buttons: no sentence about its own
// state (searching, stopped, loading more, a feature that did not run, why a button is there). Scenarios: searching (and, by clicking Stop, stopped),
// interrupted, issues, loadingmore, captcha, login, offer (the decision model's tab suggestion).
// usage: node status-replay.mjs <extension build dir> <screenshot dir> [scenario ...]
import fs from 'node:fs';
import os from 'node:os';
import path from 'node:path';
import { sleep, startServers, launchChromium, newTab, findExtension } from './lib.mjs';

const [build, shotsDir, ...asked] = process.argv.slice(2);
const SCENARIOS = ['searching', 'interrupted', 'issues', 'loadingmore', 'captcha', 'login', 'offer'];
const scenarios = asked.length ? asked : SCENARIOS;
fs.mkdirSync(shotsDir, { recursive: true });

const results = ['alpha', 'beta', 'gamma', 'delta'].map((host, i) => ({
  key: `https://${host}.example/p${i}`, url: `https://${host}.example/p${i}`, host: `${host}.example`, title: `Synthetic result ${i + 1}`,
  snippet: 'A synthetic snippet for the status line check.', sources: [{ source: 'google', rank: i + 1 }], rrfScore: 1 / (i + 1), score: 1 / (i + 1), meta: {},
}));
const ev = (event) => ({ type: 'event', event });
const done = ev({ type: 'done', result: { query: 'synthetic', mode: 'web', results, citations: [], sourceStats: [{ source: 'google', count: 4, ms: 160 }] } });
const start = [
  { t: 30, msg: ev({ type: 'source_start', source: 'google' }) },
  { t: 40, msg: ev({ type: 'source_start', source: 'bing' }) },
  { t: 200, msg: ev({ type: 'source_done', source: 'google', count: 4, ms: 160 }) },
  { t: 210, msg: ev({ type: 'fused', results, partial: true }) },
];
const TIMELINES = {
  searching: start,
  interrupted: [...start, { t: 900, disconnect: true }],
  loadingmore: [...start, { t: 400, msg: done }],
  captcha: [
    { t: 30, msg: ev({ type: 'source_start', source: 'google' }) },
    { t: 60, msg: ev({ type: 'source_start', source: 'bing' }) },
    { t: 200, msg: ev({ type: 'source_blocked', source: 'google', message: 'verify', reason: 'captcha' }) },
    { t: 210, msg: ev({ type: 'source_done', source: 'bing', count: 4, ms: 150 }) },
    { t: 230, msg: ev({ type: 'fused', results }) },
    { t: 300, msg: done },
  ],
  login: [
    { t: 30, msg: ev({ type: 'source_start', source: 'zhihu' }) },
    { t: 60, msg: ev({ type: 'source_start', source: 'bing' }) },
    { t: 200, msg: ev({ type: 'source_blocked', source: 'zhihu', message: 'login', reason: 'login' }) },
    { t: 210, msg: ev({ type: 'source_done', source: 'bing', count: 4, ms: 150 }) },
    { t: 230, msg: ev({ type: 'fused', results }) },
    { t: 300, msg: done },
  ],
  offer: [
    { t: 30, msg: ev({ type: 'source_start', source: 'google' }) },
    { t: 200, msg: ev({ type: 'source_done', source: 'google', count: 4, ms: 160 }) },
    { t: 230, msg: ev({ type: 'fused', results }) },
    { t: 240, msg: ev({ type: 'routed', routes: [], scores: {}, suggest: { mode: 'images', score: 0.7, strong: false } }) },
    { t: 300, msg: done },
  ],
  issues: [
    { t: 30, msg: ev({ type: 'source_start', source: 'google' }) },
    { t: 200, msg: ev({ type: 'source_done', source: 'google', count: 4, ms: 160 }) },
    { t: 220, msg: ev({ type: 'source_error', source: 'bing', error: 'timeout after 15000ms', ms: 15000 }) },
    { t: 230, msg: ev({ type: 'fused', results }) },
    { t: 240, msg: ev({ type: 'routed', routes: [], scores: {}, error: '超过 8000ms，只搜索通用来源' }) },
    { t: 250, msg: ev({ type: 'judged', results, error: 'HTTP 429: too many requests' }) },
    { t: 300, msg: done },
  ],
};

const injected = (timeline) => `(() => {
  const timeline = ${JSON.stringify(timeline)};
  const realConnect = chrome.runtime.connect.bind(chrome.runtime);
  Object.defineProperty(chrome.runtime, 'connect', { configurable: true, writable: true, value: (info) => {
    if (!info || (info.name !== 'search' && info.name !== 'summary')) return realConnect(info);
    let closed = false; const msg = [], dis = [];
    const port = { name: info.name, postMessage(m) { if (m && m.type === 'search') for (const s of timeline) setTimeout(() => { if (closed) return; if (s.disconnect) dis.forEach((f) => f()); else msg.forEach((f) => f(s.msg)); }, s.t); },
      disconnect() { closed = true; }, onMessage: { addListener: (f) => msg.push(f) }, onDisconnect: { addListener: (f) => dis.push(f) } };
    return port;
  } });
})();`;

const probe = `(() => {
  const q = (s) => document.querySelector(s); const st = q('.status');
  const trigger = q('.status-issues'); const warn = q('.status .status-warn'); const pop = q('.result-ux-popover');
  const box = (el) => el ? ((r) => ({ x: Math.round(r.left), y: Math.round(r.top), w: Math.round(r.width), h: Math.round(r.height) }))(el.getBoundingClientRect()) : null;
  return JSON.stringify({
    text: st ? st.innerText.replace(/\\s+/g, ' ').trim() : null,
    spinner: st ? st.querySelectorAll('.spinner').length : 0,
    buttons: [...document.querySelectorAll('.status button')].map((b) => ({ text: b.innerText.replace(/\\s+/g, ' ').trim() || b.getAttribute('aria-label'), title: b.getAttribute('title'), label: b.getAttribute('aria-label'), icon: !!b.querySelector('svg') })),
    statusRows: [...document.querySelectorAll('.status')].map((e) => e.innerText.replace(/\\s+/g, ' ').trim()),
    warn: warn ? { label: warn.getAttribute('aria-label'), role: warn.getAttribute('role'), shown: warn.getBoundingClientRect().height > 0 } : null,
    issues: trigger ? { text: trigger.innerText.trim(), label: trigger.getAttribute('aria-label') } : null,
    popover: pop ? { rows: [...pop.querySelectorAll('.diagnostics-list li')].map((li) => li.innerText.replace(/\\s+/g, ' ').trim()), box: box(pop), viewport: [innerWidth, innerHeight] } : null,
    liveRegion: ((q('p.sr-only[role=status]') || {}).textContent || '').slice(0, 80),
  });
})()`;

const S = await startServers();
const dir = fs.mkdtempSync(path.join(os.tmpdir(), 'kiwi-qa-status-'));
fs.cpSync(build, dir, { recursive: true });
const b = await launchChromium({ ext: dir, httpsPort: S.httpsPort });
const errors = [];
try {
  const ext = await findExtension(b.browser, 'background.js');
  await sleep(1200);
  for (const name of scenarios) {
    for (const [theme, width, height] of [['light', 1440, 900], ['dark', 390, 844]]) {
      const tab = await newTab(b.browser, 'about:blank');
      await tab.send('Page.enable'); await tab.send('Runtime.enable'); await tab.send('Log.enable');
      b.browser.on((m) => { if (m.sessionId !== tab.sessionId) return;
        if (m.method === 'Runtime.exceptionThrown') errors.push(`${name}/${theme}: ${(m.params.exceptionDetails.exception?.description ?? m.params.exceptionDetails.text).slice(0, 160)}`); });
      await tab.send('Emulation.setDeviceMetricsOverride', { width, height, deviceScaleFactor: 1, mobile: width < 600 });
      await tab.send('Emulation.setEmulatedMedia', { features: [{ name: 'prefers-color-scheme', value: theme }] });
      await tab.send('Page.addScriptToEvaluateOnNewDocument', { source: injected(TIMELINES[name]) });
      await tab.send('Page.navigate', { url: `chrome-extension://${ext.id}/app.html?q=${encodeURIComponent('synthetic status check')}` });
      const read = async (label, ms) => {
        if (ms) await sleep(ms);
        const r = await tab.send('Runtime.evaluate', { expression: probe, returnByValue: true });
        const shot = await tab.send('Page.captureScreenshot', { format: 'png' });
        fs.writeFileSync(path.join(shotsDir, `${name}__${theme}-${width}__${label}.png`), Buffer.from(shot.data, 'base64'));
        console.log(`[${name}] ${theme} ${width}px ${label}: ${r.result.value}`);
      };
      const click = (selector) => tab.send('Runtime.evaluate', { expression: `document.querySelector(${JSON.stringify(selector)})?.click()` });
      await read('1-state', name === 'loadingmore' || name === 'issues' ? 1500 : 1300);
      if (name === 'searching') { await click('.status-action'); await read('2-after-stop', 400); }
      if (name === 'issues') { await click('.status-issues'); await read('2-popover-open', 400); }
      await b.browser.send('Target.closeTarget', { targetId: tab.targetId });
    }
  }
} finally { await b.stop(); S.close(); fs.rmSync(dir, { recursive: true, force: true }); }
console.log(`console errors: ${errors.length}`, errors.slice(0, 3));
process.exit(0);
