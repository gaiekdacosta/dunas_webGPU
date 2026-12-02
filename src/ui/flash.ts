import { FAINTING } from '../config/fainting';
import './flash.css';

/** The white that takes the view when the survivor passes out, and lifts once a new walk is ready behind it. */
export class Flash {
  private readonly element = document.createElement('div');

  constructor(root: HTMLElement) {
    this.element.className = 'flash';
    this.element.hidden = true;
    root.append(this.element);
  }

  /** `level`: 0 nothing .. 1 all white. */
  show(level: number): void {
    this.element.hidden = level <= 0;
    this.element.style.opacity = String(level);
  }

  /** Fades the white away. */
  lift(): void {
    this.element.animate({ opacity: [1, 0] }, { duration: FAINTING.lift * 1000, easing: 'ease-in' }).onfinish = () => this.show(0);
  }
}
