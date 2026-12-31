import { describe, expect, it } from 'vitest';
import { EmbedBuilder } from 'discord.js';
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

  it('returns null for text that an embed would refuse', () => {
    const refused = [
      'not a link',
      '//',
      'https://',
      '/cover.jpg',
      'data:image/png;base64,AA',
      'javascript:alert(1)',
    ];
    for (const text of refused) {
      expect(safeEmbedUrl(text)).toBeNull();
      expect(() => new EmbedBuilder().setThumbnail(safeEmbedUrl(text))).not.toThrow();
    }
  });
});
