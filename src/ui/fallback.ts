import type { GpuFailure } from '../gpu/device';

const REASONS: Record<GpuFailure, string> = {
  unsupported: 'Este navegador não oferece suporte ao WebGPU, a tecnologia gráfica usada por Dunas.',
  'no-adapter': 'O navegador suporta WebGPU, mas nenhuma placa de vídeo compatível foi encontrada.',
  'device-lost': 'A conexão com a placa de vídeo foi perdida e não foi possível restabelecê-la.',
};

/** Friendly screen shown when the scene cannot run, with ways to fix it. */
export function showFallback(root: HTMLElement, reason: GpuFailure): void {
  root.innerHTML = `
    <section class="fallback" role="alert">
      <h1>Não foi possível abrir o deserto</h1>
      <p>${REASONS[reason]}</p>
      <p>O que você pode tentar:</p>
      <ul>
        <li>Use a versão mais recente do <strong>Chrome</strong> ou do <strong>Edge</strong>.</li>
        <li>Ative a <strong>aceleração de hardware</strong> nas configurações do navegador e reinicie-o.</li>
        <li>No Firefox, abra <code>about:config</code> e ative <code>dom.webgpu.enabled</code>.</li>
        <li>Atualize os drivers da sua placa de vídeo.</li>
      </ul>
    </section>`;
}
