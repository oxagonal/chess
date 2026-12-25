/** The card a text shows for the site's link: index.html's og: tags name a picture that's in public/, at its real size. */
import { readFileSync } from 'node:fs';
import { fileURLToPath } from 'node:url';
import { describe, expect, it } from 'vitest';

const file = (path: string) => readFileSync(fileURLToPath(new URL(`../../${path}`, import.meta.url)));
const html = file('index.html').toString('utf8');
const tag = (name: string) => html.match(new RegExp(`<meta (?:property|name)="${name}" content="([^"]*)"`))?.[1] ?? '';

/** A JPEG's size, from its start-of-frame marker. */
function jpegSize(b: Uint8Array): { width: number; height: number } {
  for (let i = 2; i < b.length; ) {
    const marker = b[i + 1];
    if (marker >= 0xc0 && marker <= 0xc3) return { height: (b[i + 5] << 8) | b[i + 6], width: (b[i + 7] << 8) | b[i + 8] };
    i += 2 + ((b[i + 2] << 8) | b[i + 3]);
  }
  throw new Error('Not a JPEG');
}

describe("the link's preview card", () => {
  it('has a title, a description and a large picture', () => {
    expect(tag('og:title')).toContain('Tabiya');
    expect(tag('og:description')).toBe(tag('description'));
    expect(tag('og:description').length).toBeGreaterThan(40);
    expect(tag('twitter:card')).toBe('summary_large_image');
  });

  it("names a picture that's in public/, by its full address, at the size it says", () => {
    const url = new URL(tag('og:image'));
    expect(url.origin).toBe(new URL(tag('og:url')).origin);
    const picture = file(`public${url.pathname}`);
    expect(jpegSize(picture)).toEqual({ width: Number(tag('og:image:width')), height: Number(tag('og:image:height')) });
    expect(picture.length).toBeLessThan(300_000); // some messaging apps drop bigger ones
  });
});
