# Dunas — Jogo de caminhada no deserto em WebGPU

> Documentação técnica + prompt de execução.
> Use como `CLAUDE.md` na raiz do repositório ou cole inteiro como prompt. O prompt pronto está na **Parte 2**.

---

# PARTE 1 — DOCUMENTAÇÃO

## 1. Visão

Um viajante caminha por um deserto infinito de **dunas gigantes**, gerado proceduralmente a partir de uma seed. De tempos em tempos surgem **oásis** (água, palmeiras, vegetação) em posições aleatórias, mas determinísticas.

O foco é **impacto visual hiper-realista**: luz do sol física, céu atmosférico, areia com micro-ondulações e brilho, poeira soprando nas cristas, distorção de calor, pegadas na areia e um ciclo de dia e noite com céu estrelado.

Não há combate nem objetivos complexos. A experiência é contemplativa: caminhar, observar, encontrar oásis.

## 2. Stack

| Camada | Escolha |
|---|---|
| Build / dev server | Vite |
| Linguagem | TypeScript (`strict`) |
| Gráficos | WebGPU puro, sem engine |
| Shaders | WGSL em arquivos `.wgsl` separados |
| Tipos | `@webgpu/types` |
| Matemática | `wgpu-matrix` |
| Áudio | Web Audio API (som procedural) |
| Debug (só em dev) | `lil-gui` + painel de tempo por pass via `timestamp-query` quando disponível |
| Deploy | Site estático (GitHub Pages, Vercel ou Cloudflare Pages) |

Todos os assets são **procedurais**: terreno, texturas, vegetação, céu e personagem. Não depender de arquivos externos é requisito, para a cena funcionar a partir de uma seed.

## 3. Pipeline de renderização (por frame)

1. **Update (CPU)**: input, física do personagem, câmera, ciclo do sol, streaming de chunks, uniform buffer global.
2. **Compute**:
   - geração de altura e normais dos chunks novos;
   - atualização da textura de pegadas;
   - simulação das partículas de poeira e areia soprada;
   - LUTs da atmosfera (só quando o sol muda o suficiente).
3. **Shadow pass**: cascaded shadow maps (4 cascatas) do sol.
4. **G-buffer / forward+**: terreno, vegetação, água, personagem.
5. **Iluminação**: sol direto, céu ambiente (harmônicos esféricos amostrados da atmosfera), GTAO.
6. **Atmosfera**: céu + perspectiva aérea aplicada à cena (névoa física por distância e altura).
7. **Transparentes**: água, partículas de poeira.
8. **Pós-processamento**: distorção de calor → TAA → bloom → exposição automática → tone mapping (AgX ou ACES) → color grading → grão de filme sutil.

Tudo em **HDR** (`rgba16float`) até o tone mapping.

## 4. Sistemas técnicos

### 4.1 Terreno e dunas

- Mundo infinito dividido em **chunks** com streaming ao redor do jogador. Seed global determinística.
- Altura gerada em **compute shader**:
  - base de ruído de baixa frequência para o relevo geral;
  - dunas com **ruído "ridged" orientado pelo vento**: lado de barlavento com rampa suave e lado de sotavento com **face de deslizamento íngreme** (~32°–34°), cristas afiadas;
  - mistura de tipos de duna por região (transversais, barcanas, estrela) usando um ruído de bioma;
  - **corredores interdunas** planos, onde os oásis podem surgir.
- Renderização com **LOD contínuo** (geometry clipmaps ou CDLOD) sobre um grid deslocado no vertex shader, sem costuras entre níveis.
- Normais em alta resolução calculadas no compute e salvas em textura.
- Alcance visual de pelo menos **8 km**, com dunas distantes desaparecendo na perspectiva aérea.

### 4.2 Material da areia

- PBR (albedo, rugosidade, normal), com variação de cor por altura, inclinação e exposição ao vento.
- **Micro-ondulações de vento** (ripples) procedurais no fragment shader, alinhadas à direção do vento e mais fracas nas faces íngremes.
- **Detalhe em múltiplas escalas**: macro (dunas), meso (ripples) e micro (grãos), com transição suave pela distância para não cintilar.
- **Brilho dos grãos** (glitter): especular esparso e estável em espaço de mundo, mais forte sob sol baixo.
- Transmissão e espalhamento sutis nas cristas contra o sol.

### 4.3 Pegadas

- Textura de deformação em espaço de mundo centrada no jogador (rolagem toroidal).
- Cada passo grava uma depressão com borda levantada; o shader do terreno desloca e ajusta as normais.
- As pegadas desaparecem lentamente com o vento.

### 4.4 Céu e atmosfera

- Modelo físico baseado em LUTs (no estilo de Hillaire, 2020): transmitância, espalhamento múltiplo, sky-view e perspectiva aérea.
- Disco solar com escurecimento de borda; luz do sol tingida pela transmitância (dourada no nascer e no pôr do sol).
- **Ciclo de dia e noite** acelerado e configurável. À noite: estrelas procedurais, Via Láctea sutil e lua.
- Iluminação ambiente derivada do céu em harmônicos esféricos, atualizada com o sol.

### 4.5 Clima e efeitos

- **Distorção de calor** perto do chão nas horas quentes, com miragens ao longe (reflexo do céu no horizonte).
- **Areia soprada das cristas**: partículas em compute shader emitidas nas cristas na direção do vento.
- **Rajadas de poeira** ocasionais, que reduzem a visibilidade com névoa volumétrica.
- Sombras de nuvens altas e esparsas projetadas no chão (opcional, por preset).

### 4.6 Oásis

- Posições sorteadas por seed com **amostragem de Poisson** em escala grande, aceitas apenas em corredores interdunas.
- O terreno é aplanado e rebaixado ao redor do oásis com transição suave.
- **Água**: reflexo do céu e da cena (SSR com fallback para o céu), refração, ondulações por ruído, cor mais escura no fundo, Fresnel correto.
- **Vegetação procedural** com instancing:
  - palmeiras geradas por código (tronco segmentado com anéis, folhas com curvatura), cada uma com variação;
  - grama e arbustos ao redor da água, em densidade decrescente;
  - animação de vento em todas as plantas, coerente com a direção do vento global.
- Areia úmida mais escura e mais lisa perto da água.

### 4.7 Personagem e câmera

- **Viajante em terceira pessoa** vestindo um manto longo. O manto esconde boa parte do corpo e permite um modelo procedural convincente.
- Animação procedural de caminhada: ciclo de passos, IK nos pés para se adaptar ao relevo, inclinação do corpo nas subidas, tecido do manto balançando ao vento.
- Caminhada mais lenta e pesada em subidas íngremes; escorregamento nas faces de deslizamento.
- Câmera orbital suave com colisão no terreno. Tecla para alternar para **primeira pessoa** com balanço de cabeça.
- Sombra do personagem nas cascatas próximas.

### 4.8 Áudio

- Vento procedural com intensidade ligada à altitude e às rajadas.
- Passos na areia (ruído filtrado) sincronizados com a animação.
- Som ambiente perto dos oásis (água, folhas).

## 5. Controles

| Ação | Teclado / mouse | Toque |
|---|---|---|
| Andar | WASD | joystick virtual |
| Correr | Shift | — |
| Câmera | mouse | arrastar |
| 1ª / 3ª pessoa | V | botão |
| Avançar tempo | T | — |
| Esconder interface | H | — |

## 6. Desempenho e qualidade

- Meta: **60 fps em 1080p** numa GPU intermediária; 30 fps estáveis em GPU integrada no preset Baixo.
- **Presets** (Baixo, Médio, Alto, Ultra) controlam: resolução de render, cascatas de sombra, alcance do LOD, densidade de vegetação e partículas, qualidade do SSR e do GTAO.
- Escala de resolução dinâmica + TAA para manter o fps.
- Nenhuma leitura de dados da GPU para o CPU por frame, exceto a altura sob o jogador (lida de forma assíncrona ou calculada também no CPU pela mesma função de ruído).

## 7. Estrutura de pastas

```
dunas/
├── index.html
├── package.json
├── vite.config.ts
├── tsconfig.json
└── src/
    ├── main.ts                 # entrada, detecção de suporte, fallback
    ├── app.ts                  # loop principal e ordem dos passes
    ├── config/
    │   ├── presets.ts          # Baixo / Médio / Alto / Ultra
    │   └── world.ts            # seed, vento, escala das dunas, ciclo do dia
    ├── gpu/
    │   ├── device.ts           # adaptador, device, device perdido
    │   ├── context.ts          # canvas, resize, resolução dinâmica
    │   ├── resources.ts        # buffers, texturas, pools
    │   └── profiler.ts         # timestamp-query
    ├── world/
    │   ├── noise.ts            # ruído idêntico ao do WGSL (para física no CPU)
    │   ├── chunks.ts           # streaming de chunks
    │   ├── terrain.ts          # LOD e malha do terreno
    │   ├── oases.ts            # sorteio e posicionamento
    │   └── footprints.ts
    ├── atmosphere/
    │   ├── sky.ts              # LUTs e céu
    │   ├── sun.ts              # posição, cor, ciclo
    │   └── weather.ts          # vento, rajadas, calor
    ├── vegetation/
    │   ├── palm.ts             # geração procedural de palmeiras
    │   ├── grass.ts
    │   └── wind.ts
    ├── water/
    │   └── water.ts
    ├── player/
    │   ├── controller.ts       # movimento e física
    │   ├── character.ts        # malha procedural e manto
    │   ├── animation.ts        # caminhada e IK
    │   └── camera.ts
    ├── render/
    │   ├── shadows.pass.ts
    │   ├── gbuffer.pass.ts
    │   ├── lighting.pass.ts
    │   ├── ao.pass.ts
    │   ├── particles.pass.ts
    │   ├── ssr.pass.ts
    │   └── post/
    │       ├── heat-haze.pass.ts
    │       ├── taa.pass.ts
    │       ├── bloom.pass.ts
    │       ├── exposure.pass.ts
    │       └── tonemap.pass.ts
    ├── shaders/
    │   ├── common/             # ruído, BRDF, atmosfera, utilitários
    │   ├── terrain/
    │   ├── sky/
    │   ├── vegetation/
    │   ├── water/
    │   ├── character/
    │   ├── particles/
    │   └── post/
    ├── audio/
    │   └── soundscape.ts
    ├── input/
    │   └── controls.ts
    └── ui/
        ├── hud.ts              # interface mínima
        ├── settings.ts         # seletor de preset
        └── fallback.ts         # tela amigável sem WebGPU
```

## 8. Convenções

- Shaders importados como texto: `import code from './shaders/terrain/height.wgsl?raw'`.
- Todo pass implementa a mesma interface (`init`, `resize`, `encode`, `destroy`).
- Funções compartilhadas de WGSL (ruído, BRDF) ficam em `shaders/common/` e são concatenadas na criação do módulo.
- **A função de altura existe em WGSL e em TypeScript com resultado idêntico**, para a física do personagem não depender de leitura da GPU.
- Constantes físicas e artísticas centralizadas em `config/`.
- Código e comentários em inglês; textos da interface em português.

## 9. Requisitos obrigatórios

1. Detecção de suporte: sem `navigator.gpu`, ou `requestAdapter()` retornando `null` mesmo após tentar `{ powerPreference: "low-power" }`, mostra uma tela de fallback que explica o problema e as soluções (Chrome ou Edge atualizados, aceleração de hardware ativada, `dom.webgpu.enabled` no Firefox).
2. Tratamento de `device.lost` com recriação dos recursos.
3. Loop pausado com a aba oculta.
4. Seed configurável pela URL (`#seed-12345`); a mesma seed gera o mesmo mundo.
5. Seletor de preset na interface, com detecção automática inicial.
6. Nenhum erro de validação do WebGPU no console.

## 10. Critérios de aceite visuais

- Uma captura no pôr do sol deve parecer fotografia à primeira vista: sombras longas nas faces das dunas, cristas iluminadas, horizonte com névoa dourada.
- As dunas têm forma reconhecível de duna real (rampa suave + face íngreme + crista afiada), não "morros de ruído".
- Ripples visíveis de perto, sem cintilação ao se afastar.
- Nenhuma costura ou "pop" visível entre níveis de LOD durante a caminhada.
- Os oásis surgem como recompensa visual: água refletindo o céu, palmeiras balançando, contraste de verde contra a areia.
- Pegadas visíveis atrás do personagem.

---

# PARTE 2 — PROMPT

> Cole o texto abaixo no Claude junto com este arquivo (ou com ele salvo como `CLAUDE.md`).

```
Você vai construir "Dunas", um jogo de caminhada no deserto em WebGPU puro, seguindo
exatamente a documentação deste arquivo (stack, arquitetura, estrutura de pastas,
convenções e requisitos).

Prioridade máxima: impacto visual hiper-realista. Cada decisão técnica deve servir a
isso, dentro das metas de desempenho da seção 6. Use técnicas reais de renderização
(atmosfera física por LUTs, PBR, cascaded shadow maps, GTAO, TAA, HDR com tone mapping),
não aproximações baratas.

Trabalhe em etapas. Ao fim de cada etapa, o projeto deve compilar sem erros
(`npm run build`) e rodar no navegador. Descreva em poucas linhas o que foi feito e o
que verificar visualmente, e então siga para a próxima.

Etapas:
1. Esqueleto: Vite + TypeScript, estrutura de pastas, detecção de suporte, fallback,
   loop, resize, profiler.
2. Terreno: compute de altura com dunas orientadas pelo vento, chunks com streaming,
   LOD sem costuras, câmera livre para inspeção.
3. Atmosfera e sol: LUTs de céu, perspectiva aérea, iluminação do sol, ambiente por
   harmônicos esféricos, ciclo de dia e noite com estrelas.
4. Sombras e AO: cascaded shadow maps e GTAO.
5. Material da areia: ripples, detalhe multiescala, glitter, variação de cor.
6. Personagem: viajante de manto procedural, controle, caminhada com IK, câmera em
   terceira e primeira pessoa, função de altura espelhada no CPU.
7. Pegadas.
8. Oásis: sorteio por seed, aplanamento do terreno, água com SSR e refração,
   palmeiras e grama procedurais com vento.
9. Efeitos: areia soprada das cristas, rajadas de poeira, distorção de calor, miragens.
10. Pós-processamento completo: TAA, bloom, exposição automática, tone mapping,
    color grading, resolução dinâmica.
11. Áudio procedural, presets de qualidade, interface mínima e seed pela URL.
12. Polimento: revise cada critério da seção 10, ajuste parâmetros artísticos e
    elimine erros de validação.

Regras:
- Não use engines nem assets externos; tudo é procedural.
- Não deixe TODOs ou funções vazias para trás ao concluir uma etapa.
- Se uma técnica não couber na meta de desempenho, implemente-a atrás de um preset
  em vez de removê-la.
- Se algo da documentação estiver ambíguo, escolha a opção mais realista visualmente
  e registre a decisão em `DECISIONS.md`.

Comece pela etapa 1.
```
