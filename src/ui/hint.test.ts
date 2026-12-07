import { describe, expect, it } from 'vitest';
import { bookHint, relicHint, watchHint } from './hint';

describe('hints on a touch screen', () => {
  it('names no key or mouse button: the buttons on the screen carry their own labels', () => {
    const lines = [watchHint(true, 0, true), watchHint(true, 90, true), bookHint(true, true), relicHint(true, 3, 8, false, true), relicHint(true, 8, 8, false, true)];
    for (const line of lines) expect(line).not.toContain('<kbd>');
  });

  it('still tells how long the pause has left', () => {
    expect(watchHint(true, 90, true)).toBe('<strong>Ciclo pausado · volta em 1:30</strong>');
  });

  it('still counts the relics and gives the news of a find', () => {
    expect(relicHint(true, 3, 8, false, true)).toBe('Relíquias 3/8 · a agulha aponta para a mais próxima');
    expect(relicHint(false, 4, 8, true, true)).toBe('<strong>Relíquia encontrada</strong> · 4 de 8');
  });
});

describe('hints with keyboard and mouse', () => {
  it('name the keys', () => {
    expect(watchHint(true, 0)).toContain('<kbd>T</kbd> guardar');
    expect(bookHint(true)).toBe('<kbd>E</kbd> pegar o livro');
    expect(relicHint(true, 3, 8, false)).toContain('<kbd>Clique</kbd> guardar');
  });
});
