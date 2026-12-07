import './hint.css';

const WHEEL = '<kbd>Roda do mouse</kbd> mudar a hora';
const PUT_AWAY = '<kbd>T</kbd> guardar';

/**
 * One line at the bottom of the view: what the mouse does to what the player holds, and the news of a find.
 * On a touch screen (`touch`) the buttons carry their own labels, so only the news is left.
 */
export class Hint {
  private readonly element = document.createElement('p');
  private text = '';

  constructor(root: HTMLElement) {
    this.element.className = 'hint';
    this.element.hidden = true;
    root.append(this.element);
  }

  /** `text`: the line, as HTML; empty hides it. */
  show(text: string): void {
    if (text === this.text) return;
    this.text = text;
    this.element.hidden = text === '';
    this.element.innerHTML = text;
  }

  remove(): void {
    this.element.remove();
  }
}

/** The line under the raised watch. `pauseLeft` is in seconds: 0 while the day runs, endless when held from the dev panel. */
export function watchHint(raised: boolean, pauseLeft: number, touch = false): string {
  if (!raised) return '';
  if (pauseLeft <= 0) return touch ? '' : `${WHEEL} · <kbd>Clique</kbd> pausar o ciclo por 5 min · ${PUT_AWAY}`;
  const seconds = Math.ceil(pauseLeft);
  const left = Number.isFinite(pauseLeft) ? ` · volta em ${Math.floor(seconds / 60)}:${String(seconds % 60).padStart(2, '0')}` : '';
  const paused = `<strong>Ciclo pausado${left}</strong>`;
  return touch ? paused : `${paused} · <kbd>Clique</kbd> retomar · ${WHEEL} · ${PUT_AWAY}`;
}

/** The line by the book on the sand, while it is within reach. */
export function bookHint(within: boolean, touch = false): string {
  return within && !touch ? '<kbd>E</kbd> pegar o livro' : '';
}

/** The line about the relics: the news of one just found, or the count while the compass is out. */
export function relicHint(compassOut: boolean, found: number, total: number, justFound: boolean, touch = false): string {
  const all = `<strong>Todas as ${total} relíquias encontradas</strong>`;
  if (justFound) return found < total ? `<strong>Relíquia encontrada</strong> · ${found} de ${total}` : all;
  if (!compassOut) return '';
  const count = found < total ? `Relíquias ${found}/${total} · a agulha aponta para a mais próxima` : all;
  return touch ? count : `${count} · <kbd>Clique</kbd> guardar`;
}
