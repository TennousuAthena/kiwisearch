import { BROWSER_ENGINES } from '@kiwi-search/core';
import { runEngineContent } from '../lib/engineContent';

const matches = [...new Set(Object.values(BROWSER_ENGINES).filter((engine) => !(engine.modes as readonly string[]).includes('shopping')).flatMap((engine) => engine.matches))];

export default defineContentScript({
  matches,
  allFrames: false,
  // DOMContentLoaded: SSR search results are already in the DOM, avoiding waiting on images/ads/analytics before extracting.
  runAt: 'document_end',
  main: () => runEngineContent(),
});
