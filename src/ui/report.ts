import './report.css';

/** A panel with a measurement as JSON, to read on screen or save for comparison. */
export function showReport(root: HTMLElement, title: string, data: object, fileName: string): void {
  // Three decimals are below what timestamps and frame pacing can tell apart.
  const json = JSON.stringify(data, (_, value: unknown) => (typeof value === 'number' ? Math.round(value * 1000) / 1000 : value), 2);
  const panel = document.createElement('section');
  panel.className = 'report';
  const heading = document.createElement('h2');
  heading.textContent = title;
  const close = document.createElement('button');
  close.type = 'button';
  close.textContent = '×';
  close.ariaLabel = 'Fechar';
  close.onclick = () => panel.remove();
  const text = document.createElement('pre');
  text.textContent = json;
  const save = document.createElement('a');
  save.href = URL.createObjectURL(new Blob([json], { type: 'application/json' }));
  save.download = fileName;
  save.textContent = 'Baixar JSON';
  panel.append(heading, close, text, save);
  root.append(panel);
}
