# Dunas

Um jogo de caminhada contemplativo num deserto infinito de dunas gigantes, feito em **WebGPU puro**,
sem engine. Você acorda ao lado de um avião caído e caminha. Não há combate nem pontos: só a luz,
a areia, o vento e algumas coisas para encontrar.

O mundo é procedural e sai de uma seed. O foco é o realismo visto da altura dos olhos.

## Destaques

- **Terreno infinito**: geometry clipmap com 8 níveis de LOD (de 0,25 m a 32 m por texel, até
  ~11 km de alcance), gerado em compute shader. Dunas de até 270 m com face de deslizamento no
  ângulo de repouso real, ondulações e micro-ripples.
- **Atmosfera física**: LUTs de transmitância, multiscatter e sky-view, nuvens volumétricas,
  perspectiva aérea e um volume de poeira que limita a visão de forma natural.
- **Ciclo de dia e noite**: noite com lua e estrelas, controlado por um relógio de pulso em 3D.
- **Areia**: BRDF própria (Oren-Nayar), brilho de grãos e pegadas persistentes que o vento apaga.
- **Pipeline HDR**: G-buffer, cascaded shadow maps, GTAO, partículas, TAA, bloom, exposição
  automática e tone mapping.
- **Mundo vivo**: oásis, ruínas, águias, cobras, som procedural de vento e de passos.
- **Experimento de ML**: uma rede neural (MLP) treinada em PyTorch e executada à mão em WGSL
  substitui o cálculo do céu. Veja [docs/PLANO-REDE-NEURAL.md](docs/PLANO-REDE-NEURAL.md).

![Pôr do sol: céu calculado, céu da rede neural e a diferença ×10](docs/rede-neural/sunset.png)

## Requisitos

- Um navegador com WebGPU (Chrome ou Edge recentes; nos outros navegadores o suporte varia).
- Node.js 20.19+ ou 22.12+.

Sem WebGPU, a página mostra uma tela explicando o motivo.

## Como rodar

```bash
npm install
npm run dev      # servidor de desenvolvimento (Vite)
npm run build    # checagem de tipos + build de produção em dist/
npm run preview  # serve o build
npm test         # testes unitários (Vitest)
```

## Controles

| Tecla | Ação |
|---|---|
| `W` `A` `S` `D` | Andar |
| `Shift` | Correr |
| Mouse | Olhar em volta (o primeiro clique captura o mouse) |
| `T` | Levantar ou guardar o relógio de pulso |
| Roda do mouse (com o relógio) | Adiantar ou atrasar a hora |
| Clique (com o relógio) | Pausar o dia por 5 minutos |
| Clique | Abrir ou guardar a bússola, que aponta para as relíquias douradas |
| `E` | Pegar e ler o livro junto à bagagem |
| `F` | Mostrar FPS e tempo de GPU por pass |

### No celular

Em telas de toque aparecem controles na tela:

| Toque | Ação |
|---|---|
| Arrastar o dedo | Olhar em volta |
| Alavanca (canto esquerdo) | Andar; empurrada até a borda, correr |
| `Relógio` | Levantar ou guardar o relógio de pulso |
| `−` `+` (com o relógio) | Atrasar ou adiantar a hora; segurar repete |
| `Pausar` (com o relógio) | Pausar o dia por 5 minutos |
| `Bússola` | Abrir ou guardar a bússola |
| `Livro` | Pegar o livro junto à bagagem e, depois, abri-lo de novo |

## Parâmetros de URL

| Parâmetro | Efeito |
|---|---|
| `?preset=low\|medium\|high\|ultra` | Escolhe a qualidade gráfica só nesta visita |
| `?bench` | Benchmark repetível: cena fixa, volta de câmera de 20 s, relatório em JSON |
| `?gpuinfo` | Mostra o adaptador, as features e os limits da GPU |
| `?neural=march\|sky\|sky-workgroup` | Compara o céu calculado com o céu da rede neural |

Detalhes do benchmark e dos presets em [docs/DECISIONS.md](docs/DECISIONS.md).

## Estrutura

```
src/
  atmosphere/  sol, céu e relógio do dia
  gpu/         device, recursos e profiler
  render/      passes (G-buffer, sombras, iluminação, partículas, pós-processamento)
  shaders/     WGSL por área (terreno, céu, estruturas, partículas, pós)
  world/       ruído, clipmap, pegadas, vento, estruturas e relíquias
  player/      caminhada, câmera, braço, relógio e bússola
  wildlife/    águias e cobras
  audio/       som procedural
  bench/       benchmark e relatório da GPU
  neural/      dados e grade de erro do experimento de rede neural
  ui/          tela inicial, livro e avisos
  config/      parâmetros do mundo, presets e balanceamento
public/models/ modelos exportados do Blender
assets/blender scripts que geram esses modelos
training/      treino da rede neural do céu (PyTorch)
docs/          decisões, referências e o plano da rede neural
```

## Documentação

- [docs/DECISIONS.md](docs/DECISIONS.md): cada escolha técnica e de design, com o motivo.
- [docs/REFERENCIAS.md](docs/REFERENCIAS.md): o que jogos de referência fazem e o que foi adotado.
- [docs/PLANO-REDE-NEURAL.md](docs/PLANO-REDE-NEURAL.md): o experimento da rede neural no céu.
- [deserto-webgpu-spec.md](deserto-webgpu-spec.md): a especificação original do projeto.

## Stack

TypeScript (strict), WebGPU e WGSL, [wgpu-matrix](https://github.com/greggman/wgpu-matrix),
Vite, Vitest e Web Audio API. O `lil-gui` aparece só em desenvolvimento.
