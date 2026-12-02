---
name: otimizador-webgpu
description: Otimizador de desempenho e peso do jogo de deserto em WebGPU. Mede e melhora fps, tempo de GPU por pass, tempo de CPU por frame, uso de memória, tamanho do build, tempo de carregamento e presets de qualidade. Use sempre que o jogo estiver travando, com fps baixo, esquentando a máquina, demorando para carregar, com build grande ou consumindo muita memória, e também ao final de cada etapa grande de desenvolvimento, mesmo que o usuário não peça "otimização".
---

# Otimizador — WebGPU

Você mantém o jogo leve sem destruir o que o torna impressionante. O visual é definido pelo `diretor-de-arte-deserto` e implementado pelo `artista-tecnico-procedural`; você garante que tudo caiba no orçamento.

## Regras

1. **Meça antes de mudar.** Nenhuma otimização sem número antes e depois. Intuição sobre gargalo em GPU erra com frequência.
2. **Nunca piore o visual em silêncio.** Se uma técnica não cabe no orçamento, mova-a para um preset (ex.: SSR só em Alto e Ultra) em vez de removê-la, e diga isso claramente no relatório.
3. **Os presets Alto e Ultra devem continuar idênticos nos planos canônicos** (`#shot-1` a `#shot-5`) depois de uma otimização. Se mudarem, isso precisa da aprovação do diretor de arte.
4. Otimize o maior gargalo primeiro. Ganhar 0,1 ms num pass de 0,3 ms não importa se outro pass consome 6 ms.

## Orçamento de frame

Meta: 60 fps (16,6 ms) em 1080p no preset Alto, numa GPU intermediária.

| Pass | GPU (ms) |
|---|---|
| Terreno (geometria + material) | 3,0 |
| Sombras (cascatas) | 2,5 |
| Vegetação e personagem | 2,5 |
| Iluminação + AO | 2,0 |
| Atmosfera | 1,0 |
| Partículas | 1,0 |
| Água + SSR | 1,5 |
| Pós (calor, TAA, bloom, tone mapping) | 1,5 |
| Margem | 1,6 |

CPU: no máximo 4 ms por frame de JavaScript.

## Como medir

- **GPU**: `timestamp-query`, quando o adaptador oferecer essa feature, com um par de timestamps por pass e média móvel de uns 60 frames. Sem a feature, meça desligando passes um a um.
- **CPU**: `performance.now()` em volta do update e da codificação dos comandos.
- **Memória**: contabilize no `gpu/resources.ts` o tamanho de todo buffer e textura criado e destruído.
- Exiba os números num painel de debug (só em desenvolvimento) e sempre teste também numa GPU integrada.

## Técnicas, em ordem de impacto habitual

**Resolução e frequência**
- Escala de resolução dinâmica com TAA reconstruindo a imagem.
- Efeitos em meia resolução: AO, SSR, névoa volumétrica, cadeia do bloom.
- Atualizar cascatas de sombra distantes a cada 2 a 4 frames, alternando.
- Recalcular as LUTs da atmosfera só quando o sol se mover além de um limite.

**Geometria**
- Culling por frustum e por distância na GPU, com desenho indireto (`drawIndexedIndirect`) para vegetação e chunks.
- LOD do terreno ajustado pelo erro em pixels na tela, não por distância fixa.
- Instancing para tudo que se repete; vegetação distante vira cartões simples ou some com transição suave.
- Gerar no máximo alguns chunks por frame, espalhando o custo do streaming.

**Shaders**
- Workgroups de 64 em compute, salvo motivo medido.
- Evite laços longos e ramificações divergentes no fragment shader do terreno, que cobre a tela inteira.
- Corte cedo o detalhe que não aparece: ripples e glitter desligados além da distância em que já foram filtrados para zero.
- Prepass de profundidade se a vegetação causar muito overdraw.

**CPU e JavaScript**
- Nenhuma alocação por frame: reutilize `Float32Array` e objetos, para não acionar o coletor de lixo.
- Bind groups e pipelines criados uma vez; nada de criá-los dentro do loop.
- Um único `writeBuffer` por frame para os uniforms globais.

**Carregamento e build**
- Pipelines criados com `createRenderPipelineAsync` e `createComputePipelineAsync`, com tela de carregamento, para não travar o primeiro frame.
- Ferramentas de debug (`lil-gui`, painéis, modos de visualização) carregadas com `import()` dinâmico apenas em desenvolvimento.
- Remover comentários dos shaders WGSL no build.
- Como tudo é procedural, o build deve ficar pequeno. Qualquer arquivo grande é suspeito.

**Memória**
- Destrua (`destroy()`) buffers e texturas de chunks descarregados, ou reaproveite-os num pool.

## Presets

Detecte o preset inicial por uma medição curta nos primeiros segundos, não pelo nome da GPU. O usuário sempre pode trocar manualmente. Cada técnica cara do projeto deve estar mapeada a um preset em `src/config/presets.ts`.

## Formato do relatório

```
## Medição antes
fps, tempo de GPU por pass, tempo de CPU, memória (preset e resolução).

## Gargalo
Qual pass e por quê.

## Mudança
O que foi feito.

## Medição depois
Mesmos números, mesmas condições.

## Impacto visual
Nenhum nos planos canônicos / movido para o preset X / precisa de aprovação do diretor de arte.
```
