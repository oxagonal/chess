/** The Chip and Button parts (components/ui.tsx): which kind renders as what. */
import { createElement as h } from 'react';
import { renderToStaticMarkup } from 'react-dom/server';
import { describe, expect, it } from 'vitest';
import { Button, ButtonLink, Chip } from '../components/ui';

describe('Chip', () => {
  it('a label is plain text in a pill: no link, no ›', () => {
    expect(renderToStaticMarkup(h(Chip, { children: 'Beginner' }))).toBe('<span class="chip">Beginner</span>');
  });
  it('a link opens something: an <a> (or a button) ending in a ›', () => {
    const a = renderToStaticMarkup(h(Chip, { href: '#/repertoire/x', title: 'Caro-Kann', children: 'Caro-Kann · 0%' }));
    expect(a).toContain('<a class="chip chip-link" href="#/repertoire/x" title="Caro-Kann">');
    expect(a).toContain('<span class="chip-go" aria-hidden="true">›</span>');
    expect(renderToStaticMarkup(h(Chip, { onClick: () => {}, children: 'e4 · 1 in 3' }))).toMatch(/^<button type="button" class="chip chip-link">/);
  });
  it('a status is tinted by its tone', () => {
    expect(renderToStaticMarkup(h(Chip, { tone: 'good', children: 'Solved' }))).toBe('<span class="chip chip-good">Solved</span>');
  });
});

describe('Button', () => {
  it('primary is the green next step, secondary the plain button, ghost the quiet one', () => {
    expect(renderToStaticMarkup(h(Button, { kind: 'primary' }, 'Next'))).toBe('<button class="primary">Next</button>');
    expect(renderToStaticMarkup(h(Button, null, 'Later'))).toBe('<button>Later</button>');
    expect(renderToStaticMarkup(h(Button, { kind: 'ghost', small: true }, '×'))).toBe('<button class="ghost small">×</button>');
    expect(renderToStaticMarkup(h(ButtonLink, { kind: 'primary', href: '#/' }, 'Home'))).toBe('<a href="#/" class="btn primary">Home</a>');
  });
});
