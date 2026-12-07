/** Pixels of scrolling that count as one notch of a mouse wheel. */
const WHEEL_NOTCH = 100;

/** Keyboard state, look deltas from mouse (pointer lock) or touch drag, and the mouse wheel. The on-screen controls of a phone feed it too. */
export class Controls {
  /** Notches the wheel turned since the last `endFrame`: positive scrolls down. */
  wheel = 0;
  /** Where the on-screen stick is pushed: [to the right, ahead], no longer than 1. */
  stick: [number, number] = [0, 0];
  private readonly keys = new Set<string>();
  /** Keys and buttons that went down since the last `endFrame`. */
  private readonly presses = new Set<string>();
  private lookX = 0;
  private lookY = 0;
  /** Where each finger dragging on the canvas last was: not every browser reports the movement of a touch. */
  private readonly drags = new Map<number, [number, number]>();
  private readonly abort = new AbortController();

  constructor(private readonly canvas: HTMLCanvasElement) {
    const signal = this.abort.signal;
    window.addEventListener(
      'keydown',
      (e) => {
        this.keys.add(e.code);
        if (!e.repeat) this.presses.add(e.code);
      },
      { signal },
    );
    window.addEventListener('keyup', (e) => this.keys.delete(e.code), { signal });
    window.addEventListener('blur', () => this.keys.clear(), { signal });
    canvas.addEventListener(
      'pointerdown',
      (e) => {
        // The first click captures the mouse; from then on a click is a button press.
        if (e.pointerType !== 'mouse') {
          this.drags.set(e.pointerId, [e.clientX, e.clientY]);
          canvas.setPointerCapture(e.pointerId);
        } else if (document.pointerLockElement === canvas) this.presses.add(`Mouse${e.button}`);
        else this.lock();
      },
      { signal },
    );
    canvas.addEventListener(
      'pointermove',
      (e) => {
        const last = this.drags.get(e.pointerId);
        if (last) {
          this.lookX += e.clientX - last[0];
          this.lookY += e.clientY - last[1];
          this.drags.set(e.pointerId, [e.clientX, e.clientY]);
        } else if (document.pointerLockElement === this.canvas) {
          this.lookX += e.movementX;
          this.lookY += e.movementY;
        }
      },
      { signal },
    );
    for (const type of ['pointerup', 'pointercancel'] as const) canvas.addEventListener(type, (e) => this.drags.delete(e.pointerId), { signal });
    // Firefox reports the wheel in lines, three to a notch; the others in pixels.
    window.addEventListener('wheel', (e) => (this.wheel += e.deltaMode === 1 ? e.deltaY / 3 : e.deltaY / WHEEL_NOTCH), { signal, passive: true });
  }

  /** Captures the mouse to look around. Needs a user gesture; the browser may still refuse. */
  lock(): void {
    // Phones have no pointer lock: there the look comes from dragging.
    void Promise.resolve(this.canvas.requestPointerLock?.()).catch(() => {});
  }

  isDown(code: string): boolean {
    return this.keys.has(code);
  }

  /** True on the frame a key (`KeyT`) or a mouse button (`Mouse0`) went down. */
  pressed(code: string): boolean {
    return this.presses.has(code);
  }

  /** Counts as a key or button going down now: what an on-screen button does. */
  press(code: string): void {
    this.presses.add(code);
  }

  /** Call at the end of every frame: presses and wheel turns last a single frame. */
  endFrame(): void {
    this.presses.clear();
    this.wheel = 0;
  }

  /** -1, 0 or 1 from a pair of opposing keys. */
  axis(negative: string, positive: string): number {
    return Number(this.isDown(positive)) - Number(this.isDown(negative));
  }

  /** Look movement in pixels since the last call. */
  consumeLook(): [number, number] {
    const look: [number, number] = [this.lookX, this.lookY];
    this.lookX = 0;
    this.lookY = 0;
    return look;
  }

  destroy(): void {
    this.abort.abort();
  }
}
