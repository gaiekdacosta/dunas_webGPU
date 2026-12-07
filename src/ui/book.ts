import text from '../content/book.txt?raw';
import './book.css';

export interface BookText {
  title: string;
  paragraphs: string[];
}

/** The text of the book: its first line is the title, and blank lines part the paragraphs. */
export function readBook(source: string): BookText {
  const [title = '', ...rest] = source.replace(/\r\n/g, '\n').trim().split('\n');
  const paragraphs = rest
    .join('\n')
    .split(/\n\s*\n/)
    .map((paragraph) => paragraph.trim().replace(/\s*\n\s*/g, ' '))
    .filter(Boolean);
  return { title: title.trim(), paragraphs };
}

/** The book picked up from the sand, open over the view: the text runs from the left page to the right one. */
export class BookView {
  private readonly element = document.createElement('div');

  constructor(root: HTMLElement) {
    const { title, paragraphs } = readBook(text);
    this.element.className = 'book';
    this.element.hidden = true;
    const spread = document.createElement('article');
    spread.className = 'book-spread';
    const heading = document.createElement('h2');
    heading.textContent = title;
    spread.append(heading, ...paragraphs.map((paragraph) => Object.assign(document.createElement('p'), { textContent: paragraph })));
    const hint = document.createElement('p');
    hint.className = 'book-hint';
    hint.innerHTML = '<kbd>E</kbd> fechar · <kbd>E</kbd> abre de novo quando quiser';
    // A touch screen has no E: a button under the pages closes the book.
    const close = Object.assign(document.createElement('button'), { type: 'button', className: 'book-close', textContent: 'Fechar' });
    close.addEventListener('click', () => this.show(false));
    this.element.append(spread, hint, close);
    root.append(this.element);
  }

  get open(): boolean {
    return !this.element.hidden;
  }

  show(open: boolean): void {
    this.element.hidden = !open;
  }

  remove(): void {
    this.element.remove();
  }
}
