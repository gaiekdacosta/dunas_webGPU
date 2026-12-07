import type { Controls } from '../input/controls';
import { stickPush } from '../input/stick';
import './touch.css';

/** Milliseconds between notches while − or + is held on the raised watch. */
const WIND_REPEAT = 120;
/** How far the knob travels from the center, as a share of the stick's radius. */
const KNOB_TRAVEL = 0.55;

export interface TouchState {
  /** The walk is the player's: awake, on their feet, nothing open over the view. */
  walking: boolean;
  /** What is in the hand. */
  watch: boolean;
  compass: boolean;
  /** The day is held still. */
  paused: boolean;
  /** The book is within reach or already the player's. */
  book: boolean;
}

/**
 * What a phone has in place of keys and mouse: a stick to walk (pushed to the rim, to run)
 * and buttons for the watch, the compass and the book. They feed `Controls` as the keys do.
 */
export class TouchControls {
  private readonly element = document.createElement('div');
  private readonly stick: HTMLElement;
  private readonly knob: HTMLElement;
  private readonly buttons: Record<'book' | 'wind' | 'pause' | 'watch' | 'compass', HTMLElement>;
  private winding = 0;
  private shown = '';

  constructor(root: HTMLElement, private readonly controls: Controls) {
    this.element.className = 'touch';
    this.element.hidden = true;
    this.element.innerHTML = `
      <div class="touch-stick" role="group" aria-label="Andar"><span class="touch-knob"></span></div>
      <div class="touch-buttons">
        <button type="button" data-item="book" data-press="KeyE">Livro</button>
        <div data-item="wind">
          <button type="button" data-wind="-1" aria-label="Atrasar a hora">−</button>
          <button type="button" data-wind="1" aria-label="Adiantar a hora">+</button>
        </div>
        <button type="button" data-item="pause" data-press="Mouse0">Pausar</button>
        <button type="button" data-item="watch" data-press="KeyT">Relógio</button>
        <button type="button" data-item="compass" data-press="Mouse0">Bússola</button>
      </div>`;
    this.stick = this.element.querySelector<HTMLElement>('.touch-stick')!;
    this.knob = this.element.querySelector<HTMLElement>('.touch-knob')!;
    const item = (name: string) => this.element.querySelector<HTMLElement>(`[data-item=${name}]`)!;
    this.buttons = { book: item('book'), wind: item('wind'), pause: item('pause'), watch: item('watch'), compass: item('compass') };

    this.stick.addEventListener('pointerdown', (e) => {
      this.push(e);
      this.stick.setPointerCapture(e.pointerId);
    });
    this.stick.addEventListener('pointermove', (e) => {
      if (this.stick.hasPointerCapture(e.pointerId)) this.push(e);
    });
    for (const type of ['pointerup', 'pointercancel']) this.stick.addEventListener(type, () => this.release());

    for (const button of this.element.querySelectorAll<HTMLElement>('[data-press]')) {
      button.addEventListener('pointerdown', () => controls.press(button.dataset.press!));
    }
    // Held down, − and + keep turning the hands.
    for (const button of this.element.querySelectorAll<HTMLElement>('[data-wind]')) {
      const notch = Number(button.dataset.wind);
      button.addEventListener('pointerdown', () => {
        this.stopWinding();
        controls.wheel += notch;
        this.winding = window.setInterval(() => (controls.wheel += notch), WIND_REPEAT);
      });
      for (const type of ['pointerup', 'pointercancel', 'pointerleave']) button.addEventListener(type, () => this.stopWinding());
    }
    // A long press must not open the browser's menu over the scene.
    this.element.addEventListener('contextmenu', (e) => e.preventDefault());
    root.append(this.element);
  }

  /** Call every frame: shows what can be used right now. */
  show(state: TouchState): void {
    const shown = JSON.stringify(state);
    if (shown === this.shown) return;
    this.shown = shown;
    this.element.hidden = !state.walking;
    if (!state.walking) {
      this.release();
      this.stopWinding();
    }
    const { book, wind, pause, watch, compass } = this.buttons;
    book.hidden = !state.book;
    wind.hidden = pause.hidden = !state.watch;
    if (!state.watch) this.stopWinding();
    compass.hidden = state.watch; // with the watch up the hand is taken
    pause.textContent = state.paused ? 'Retomar' : 'Pausar';
    watch.setAttribute('aria-pressed', String(state.watch));
    compass.setAttribute('aria-pressed', String(state.compass));
  }

  remove(): void {
    this.release();
    this.stopWinding();
    this.element.remove();
  }

  private push(e: PointerEvent): void {
    const { left, top, width, height } = this.stick.getBoundingClientRect();
    const radius = width / 2;
    const [side, ahead] = stickPush(e.clientX - left - radius, e.clientY - top - height / 2, radius);
    this.controls.stick = [side, ahead];
    const travel = radius * KNOB_TRAVEL;
    this.knob.style.transform = `translate(${side * travel}px, ${-ahead * travel}px)`;
  }

  private release(): void {
    this.controls.stick = [0, 0];
    this.knob.style.transform = '';
  }

  private stopWinding(): void {
    clearInterval(this.winding);
    this.winding = 0;
  }
}
