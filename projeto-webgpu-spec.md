# Projeto WebGPU — Especificação inicial

> Documento para orientar o Claude na criação do esqueleto do projeto.
> Pode ser usado como prompt direto ou salvo como `CLAUDE.md` na raiz do repositório.

## 1. Objetivo

Criar uma cena visual interativa que roda inteiramente no navegador usando **WebGPU**, no estilo de um "jardim subaquático": fundo azul-escuro com gradiente, partículas flutuando, vegetação balançando e pós-processamento com névoa e brilho.

O projeto é um **site estático**, sem backend.

## 2. Stack

| Camada | Escolha |
|---|---|
| Build / dev server | Vite |
| Linguagem | TypeScript (modo `strict`) |
| Gráficos | WebGPU puro (sem Three.js) |
| Shaders | WGSL, em arquivos `.wgsl` separados |
| Tipos WebGPU | `@webgpu/types` |
| Matemática | `wgpu-matrix` |
| Ajustes em tempo real (só em dev) | `lil-gui` |
| Deploy | Site estático (GitHub Pages, Vercel ou Cloudflare Pages) |

Use as versões estáveis atuais de cada pacote e fixe as versões no `package.json`.

## 3. Arquitetura

- **Loop por frame** com três etapas, nesta ordem:
  1. `update` no CPU: tempo, câmera, input, escrita do uniform buffer.
  2. `compute`: simulação na GPU (partículas, movimento da vegetação).
  3. `render`: desenho da cena e pós-processamento.
- **Dados pesados ficam na GPU**, em storage buffers. O JavaScript não percorre partículas nem instâncias a cada frame.
- **Instancing** para desenhar muitos elementos iguais (partículas, folhas).
- **Cada efeito é um "pass" independente**, com sua própria pipeline, criado uma vez e executado pelo loop principal.
- **Um uniform buffer global por frame** (tempo, resolução, matrizes da câmera) compartilhado por todos os shaders.
- Sem arquiteturas pesadas: nada de ECS completo, DDD ou camadas de abstração além do necessário. Módulos pequenos, cada um com uma responsabilidade.

## 4. Estrutura de pastas

```
projeto-webgpu/
├── index.html
├── package.json
├── vite.config.ts
├── tsconfig.json
├── public/                 # favicon, texturas, imagens
└── src/
    ├── main.ts             # entrada: checa suporte, cria o app, inicia o loop
    ├── app.ts              # loop principal: update → compute → render
    ├── gpu/
    │   ├── device.ts       # adaptador, device, tratamento de device perdido
    │   ├── context.ts      # canvas, formato, redimensionamento
    │   └── resources.ts    # helpers para criar buffers e texturas
    ├── passes/
    │   ├── background.pass.ts
    │   ├── particles.compute.ts
    │   ├── kelp.pass.ts
    │   └── post.pass.ts    # névoa, bloom, cor final
    ├── shaders/
    │   ├── common.wgsl     # funções compartilhadas (ruído, cores)
    │   ├── particles.wgsl
    │   ├── kelp.wgsl
    │   └── post.wgsl
    ├── scene/
    │   ├── camera.ts
    │   ├── params.ts       # configurações: quantidades, cores, velocidades
    │   └── garden.ts       # monta a cena juntando os passes
    ├── input/
    │   └── controls.ts     # mouse, toque, teclado
    ├── ui/
    │   ├── overlay.ts      # título e botões
    │   └── fallback.ts     # mensagem amigável quando não há WebGPU
    └── utils/
        ├── math.ts
        └── time.ts
```

## 5. Convenções

- Shaders importados como texto pelo Vite:
  ```ts
  import kelpShader from './shaders/kelp.wgsl?raw';
  ```
- Nomes de arquivos em `kebab-case` ou `nome.tipo.ts` (ex.: `kelp.pass.ts`).
- Todo pass expõe a mesma interface:
  ```ts
  interface Pass {
    init(device: GPUDevice): Promise<void> | void;
    resize?(width: number, height: number): void;
    encode(encoder: GPUCommandEncoder, frame: FrameContext): void;
    destroy?(): void;
  }
  ```
- Parâmetros ajustáveis (quantidade de partículas, cores, velocidades) ficam centralizados em `scene/params.ts`.
- `lil-gui` só é carregado em modo de desenvolvimento (`import.meta.env.DEV`).
- Código e comentários em inglês; textos exibidos ao usuário em português.

## 6. Requisitos obrigatórios

1. **Detecção de suporte em duas etapas**:
   - Sem `navigator.gpu` → navegador não suporta WebGPU.
   - `requestAdapter()` retornando `null` → tentar de novo com `{ powerPreference: "low-power" }`; se ainda falhar, sem adaptador disponível.
2. **Tela de fallback amigável** (`ui/fallback.ts`) que explica o problema e sugere soluções: usar Chrome ou Edge atualizados, ativar aceleração de hardware, e no Firefox ativar `dom.webgpu.enabled` em `about:config`. Nada de mostrar apenas "No WebGPU adapter found".
3. **Tratamento de `device.lost`**: registrar o motivo e tentar recriar o device e os passes.
4. **Redimensionamento** correto do canvas, com `devicePixelRatio` limitado a 2.
5. **Pausar o loop** quando a aba estiver oculta (`visibilitychange`).
6. Respeitar `prefers-reduced-motion`, reduzindo a velocidade das animações.

## 7. Scripts do `package.json`

| Script | Função |
|---|---|
| `dev` | servidor local do Vite |
| `build` | checagem de tipos (`tsc --noEmit`) + build de produção |
| `preview` | servir o build localmente |
| `typecheck` | apenas checagem de tipos |

## 8. Entrega em etapas

Implemente nesta ordem, garantindo que cada etapa rode antes de seguir:

1. **Esqueleto**: Vite + TypeScript configurados, estrutura de pastas criada, `npm run dev` funcionando.
2. **Inicialização do WebGPU**: `gpu/device.ts`, `gpu/context.ts`, fallback funcionando e canvas limpo com uma cor azul-escura.
3. **Loop e uniforms**: `app.ts` com o loop, uniform buffer global com tempo e resolução.
4. **Fundo**: `background.pass.ts` com gradiente radial azul-escuro animado suavemente.
5. **Partículas**: compute shader movendo alguns milhares de partículas em storage buffer, renderizadas com instancing, com leve deriva para cima e ruído.
6. **Vegetação**: `kelp.pass.ts` com algas desenhadas por instancing, balançando via ruído no vertex shader.
7. **Pós-processamento**: névoa por profundidade e bloom simples.
8. **Interação**: o mouse/toque desvia as partículas próximas.
9. **Overlay e deploy**: título, botões e workflow de deploy estático.

## 9. Critérios de aceite

- `npm run build` termina sem erros de tipo.
- A cena roda a 60 fps estáveis num notebook comum com GPU integrada.
- Em um navegador sem WebGPU, aparece a tela de fallback, sem erros não tratados no console.
- Redimensionar a janela não distorce nem quebra a cena.
- Nenhum erro de validação do WebGPU no console.

## 10. O que NÃO fazer

- Não usar Three.js, Babylon.js ou outra engine.
- Não adicionar backend, banco de dados ou autenticação.
- Não criar abstrações genéricas "para o futuro" (sistemas de plugins, ECS, injeção de dependência).
- Não ler dados da GPU de volta para o CPU a cada frame.
