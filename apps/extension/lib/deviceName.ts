const WORDS = [
  'Amber', 'Apple', 'Birch', 'Brook', 'Cedar', 'Cloud', 'Coral', 'Daisy', 'Delta', 'Ember',
  'Field', 'Flint', 'Frost', 'Grove', 'Harbor', 'Hazel', 'Heron', 'Honey', 'Iris', 'Ivory',
  'Jade', 'Lake', 'Lemon', 'Lotus', 'Maple', 'Meadow', 'Mint', 'Moss', 'Oak', 'Ocean',
  'Olive', 'Otter', 'Pearl', 'Pine', 'Plum', 'Quartz', 'Rain', 'Reef', 'River', 'Robin',
  'Sage', 'Sand', 'Shell', 'Sky', 'Snow', 'Stone', 'Tide', 'Tulip', 'Willow', 'Wren',
];

let cached: string | undefined;

export function suggestDeviceName(ua: string, pick: (count: number) => number = randomIndex): string {
  const browserName = /Firefox/i.test(ua) ? 'Firefox' : /Edg\//i.test(ua) ? 'Edge' : 'Chrome';
  const os = /Mac/i.test(ua) ? 'macOS' : /Win/i.test(ua) ? 'Windows' : /Linux/i.test(ua) ? 'Linux' : '';
  return [os, browserName, WORDS[pick(WORDS.length)]].filter(Boolean).join(' ');
}

/** One suggestion per service-worker lifetime, so the status snapshot does not change between reads. */
export function defaultDeviceName(): string {
  cached ??= suggestDeviceName(typeof navigator !== 'undefined' ? navigator.userAgent : '');
  return cached;
}

function randomIndex(count: number): number {
  return crypto.getRandomValues(new Uint32Array(1))[0] % count;
}
