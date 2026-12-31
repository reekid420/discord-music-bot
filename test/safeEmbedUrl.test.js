import { describe, expect, it } from 'vitest';
import { safeEmbedUrl } from '../src/bot/utils/formatters.js';

describe('safeEmbedUrl', () => {
  it('completes protocol-relative addresses', () => {
    expect(safeEmbedUrl('//yt3.ggpht.com/a.jpg')).toBe('https://yt3.ggpht.com/a.jpg');
  });

  it('leaves http and https addresses alone', () => {
    expect(safeEmbedUrl('http://example.com/a.jpg')).toBe('http://example.com/a.jpg');
    expect(safeEmbedUrl('https://example.com/a.jpg')).toBe('https://example.com/a.jpg');
  });

  it('returns null when there is no usable text', () => {
    for (const junk of [undefined, null, '', 42, {}]) expect(safeEmbedUrl(junk)).toBeNull();
  });
});
