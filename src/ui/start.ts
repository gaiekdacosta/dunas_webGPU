import { PRESETS, type PresetName } from '../config/presets';
import './start.css';

// Placeholder: the repository does not exist yet. Replace it with the real address.
const REPO_URL = 'https://github.com/OWNER/REPO';

const GITHUB_MARK =
  'M8 0c4.42 0 8 3.58 8 8a8.013 8.013 0 0 1-5.45 7.59c-.4.08-.55-.17-.55-.38 0-.27.01-1.13.01-2.2 0-.75-.25-1.23-.54-1.48 1.78-.2 3.65-.88 3.65-3.95 0-.88-.31-1.59-.82-2.15.08-.2.36-1.02-.08-2.12 0 0-.67-.22-2.2.82-.64-.18-1.32-.27-2-.27-.68 0-1.36.09-2 .27-1.53-1.03-2.2-.82-2.2-.82-.44 1.1-.16 1.92-.08 2.12-.51.56-.82 1.28-.82 2.15 0 3.06 1.86 3.75 3.64 3.95-.23.2-.44.55-.51 1.07-.46.21-1.61.55-2.33-.66-.15-.24-.6-.83-1.23-.82-.67.01-.27.38.01.53.34.19.73.9.82 1.13.16.45.68 1.31 2.69.94 0 .67.01 1.3.01 1.49 0 .21-.15.45-.55.38A7.995 7.995 0 0 1 0 8c0-4.42 3.58-8 8-8Z';

export interface StartOptions {
  selected: PresetName;
  /** Preset detected for this device; marked on the selector. */
  recommended: PresetName;
  /** Whether the frame rate readout is on. */
  stats: boolean;
  onSelect(name: PresetName): void;
  onStats(visible: boolean): void;
  /** Runs inside the click, so it may capture the mouse. */
  onStart(): void;
}

/** Title screen over the running scene: graphics quality, frame rate readout and the way in. */
export function showStart(root: HTMLElement, options: StartOptions): void {
  root.querySelector('.start')?.remove(); // still open when a lost device restarts the app behind it

  const names = Object.keys(PRESETS) as PresetName[];
  const screen = document.createElement('main');
  screen.className = 'start';
  screen.innerHTML = `
    <div class="start-panel">
      <h1>Dunas</h1>
      <div class="start-actions">
        <button class="start-enter" type="button">Entrar</button>
        <a class="start-repo" href="${REPO_URL}" target="_blank" rel="noopener">
          <svg viewBox="0 0 16 16" width="18" height="18" aria-hidden="true"><path fill="currentColor" d="${GITHUB_MARK}" /></svg>
          GitHub
        </a>
      </div>

      <div class="start-settings">
        <div class="start-presets" role="radiogroup" aria-label="Qualidade gráfica" aria-describedby="start-hint">
          ${names
            .map(
              (name) => `
          <label${name === options.recommended ? ' class="recommended"' : ''}>
            <input type="radio" name="preset" value="${name}" />
            <span>${PRESETS[name].label}</span>
          </label>`,
            )
            .join('')}
        </div>
        <label class="start-stats">
          <input type="checkbox" role="switch" />
          <span>FPS</span>
        </label>
      </div>
      <p class="start-hint" id="start-hint"></p>

      <p class="start-keys">
        <kbd>WASD</kbd> andar · <kbd>Mouse</kbd> olhar · <kbd>Shift</kbd> caminhar rápido ·
        <kbd>T</kbd> relógio · <kbd>Clique</kbd> bússola · <kbd>F</kbd> FPS
      </p>
      <p class="start-touch">Arraste para olhar · alavanca à esquerda para andar · botões à direita para o relógio e a bússola</p>
    </div>`;

  const hint = screen.querySelector<HTMLElement>('.start-hint')!;
  const describe = (name: PresetName) => {
    hint.textContent = PRESETS[name].summary + (name === options.recommended ? ' · recomendado' : '');
  };
  screen.querySelector<HTMLInputElement>(`input[value="${options.selected}"]`)!.checked = true;
  describe(options.selected);
  screen.querySelector('.start-presets')!.addEventListener('change', (event) => {
    const name = (event.target as HTMLInputElement).value as PresetName;
    describe(name);
    options.onSelect(name);
  });

  const stats = screen.querySelector<HTMLInputElement>('.start-stats input')!;
  stats.checked = options.stats;
  stats.addEventListener('change', () => options.onStats(stats.checked));

  const enter = screen.querySelector<HTMLButtonElement>('.start-enter')!;
  enter.addEventListener('click', () => {
    options.onStart();
    screen.inert = true; // the scene takes the input while the screen fades out
    const duration = matchMedia('(prefers-reduced-motion: reduce)').matches ? 0 : 600;
    screen.animate({ opacity: [1, 0] }, { duration, easing: 'ease-out', fill: 'forwards' }).onfinish = () => screen.remove();
  });

  root.append(screen);
}
