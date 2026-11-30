import { describe, expect, it } from 'vitest';
import { defaultDeviceName, suggestDeviceName } from '../lib/deviceName';

const MAC_CHROME = 'Mozilla/5.0 (Macintosh; Intel Mac OS X 10_15_7) AppleWebKit/537.36 (KHTML, like Gecko) Chrome/140.0.0.0 Safari/537.36';
const WIN_EDGE = 'Mozilla/5.0 (Windows NT 10.0; Win64; x64) AppleWebKit/537.36 (KHTML, like Gecko) Chrome/140.0.0.0 Safari/537.36 Edg/140.0.0.0';
const LINUX_FIREFOX = 'Mozilla/5.0 (X11; Linux x86_64; rv:140.0) Gecko/20100101 Firefox/140.0';

describe('suggestDeviceName', () => {
  it('joins the system, the browser and the picked word', () => {
    expect(suggestDeviceName(MAC_CHROME, () => 0)).toBe('macOS Chrome Amber');
    expect(suggestDeviceName(WIN_EDGE, () => 24)).toBe('Windows Edge Maple');
    expect(suggestDeviceName(LINUX_FIREFOX, (count) => count - 1)).toBe('Linux Firefox Wren');
  });

  it('leaves out an unknown system', () => {
    expect(suggestDeviceName('', () => 0)).toBe('Chrome Amber');
  });

  it('picks a word at random within the list', () => {
    const names = new Set(Array.from({ length: 200 }, () => suggestDeviceName(MAC_CHROME)));
    expect(names.size).toBeGreaterThan(1);
    for (const name of names) expect(name).toMatch(/^macOS Chrome [A-Z][a-z]+$/);
  });
});

describe('defaultDeviceName', () => {
  it('returns the same suggestion on every read', () => {
    expect(defaultDeviceName()).toBe(defaultDeviceName());
  });
});
