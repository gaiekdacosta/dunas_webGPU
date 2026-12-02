# Plano: rede neural no céu (experimento de ML para o artigo)

**Status: fases 0 a 6 concluídas (2026-12-02).** Autorizado em 2026-12-02 com as recomendações
da seção 1. O critério de precisão, que a fase 3 não atingiu, **foi atingido na rodada de
otimização** (0,90% de média e 2,81% de p95). Na fase 6, os pesos em memória de workgroup
deixaram a rede mais lenta. Resultados na seção 9.

## Objetivo

Trocar um cálculo que já existe por uma rede neural pequena (MLP), treinada fora do navegador em
PyTorch e executada à mão em WGSL, sem biblioteca de ML no navegador. A tese do artigo: a mesma
API e a mesma GPU fazem gráficos e inferência. O artigo mostra o erro contra o cálculo original e
o custo em ms dos dois, medidos pelo `?bench`.

**O que se espera do resultado:** a rede provavelmente não será mais rápida. Por avaliação ela faz
cerca de 2.500 multiplicações-somas, o mesmo trabalho da marcha de 32 passos que substitui. O
artigo tem que se sustentar com "mesma velocidade" ou "mais lenta". O que ele mostra é o caminho
completo (treino → pesos → shader), a qualidade e o custo medido.

## 1. Decisões antes de começar

| # | Decisão | Recomendação |
|---|---|---|
| 1 | **Alvo:** a tabela sky-view do céu (`skyview.wgsl`), e um artigo que não depende de ganho de velocidade | Sim |
| 2 | **Critério de aprovação da fase 3:** erro relativo de luminância médio < 1% e p95 < 3%, nas condições de validação, e sem costura visível no céu | Sim |
| 3 | **Instalar torch (só CPU) e numpy** num venv fora do projeto, cerca de 1 GB. Os datasets também ficam fora. Sem CUDA: a GTX 1650 roda com o driver nouveau/NVK | Sim |
| 4 | **Onde fica o ferramental:** `neural.html` (página de laboratório, só em dev) e `training/` dentro do projeto, para quem ler o artigo reproduzir os números. O Playwright continua vindo do `obra-flow`, sem mudar o `package.json` | Sim |
| 5 | **Flag `?neural=sky\|march` também em produção**, como o `?bench`, com cerca de 20 KB de pesos no bundle. A alternativa é só em dev | Produção, para leitores rodarem o benchmark |
| 6 | **Fase 6 (variantes):** pesos em memória de workgroup e `f16` | Opcional: decidir depois da fase 5 |

## 2. Por que o céu

O sky-view é uma textura de 192x104 (`src/atmosphere/sky.ts:15`). Cada texel chama
`march_atmosphere` com 32 passos (`atmosphere.wgsl:147-176`), uma vez para o sol e outra para a lua.

- **Resposta certa exata:** a própria marcha. Dá para gerar quantos exemplos o treino precisar.
- **Poucas entradas:** o ar depende só da altitude, então o céu é simétrico em torno da vertical.
  Bastam 4 números: altitude da câmera, elevação da visada, elevação da luz e o cosseno entre
  visada e luz. A saída é RGB. Sol e lua usam a mesma rede.
- **Isolado:** lê só a altura da câmera e a direção do sol. É um único passo de compute
  (`sky.ts:89-93`) e nada depois dele muda.
- **Visível:** a tabela alimenta o céu, os reflexos da água, o desvanecimento do chão distante, a
  luz ambiente e a exposição. Um desvio pequeno muda o brilho do quadro inteiro, o que torna o
  experimento um bom teste de ponta a ponta.

**Por que os outros candidatos perdem:**

| Candidato | Por que não |
|---|---|
| Volume de perspectiva aérea (`air.wgsl`) | Depende de sombras, terreno, poeira com vento e nuvens: não é uma função de poucas entradas |
| Tabelas de transmitância e multiscatter | Calculadas uma vez na abertura: não há custo para comparar |
| Altura das dunas | Ruído com cristas vivas num mundo sem fim: a rede só borraria ou decoraria. E o jogador anda sobre a cópia do CPU |
| Nuvens | Ruído que muda com o tempo e o vento: os mesmos problemas do volume de ar |
| Harmônicos esféricos do ambiente | Uma única thread: custo desprezível |

## 3. O que precisa ser resolvido antes

- **O `?bench` não mede o céu hoje.** O passo do sky-view não tem `timestampWrites` (`sky.ts:111`).
  No benchmark o relógio fica parado e a câmera só gira no lugar, então o céu roda uma vez, no
  aquecimento. A fase 1 resolve isso.
- **Em jogo normal o céu quase não pesa.** Ele só recalcula quando o sol anda ~0,26° ou a câmera
  sobe 4 m, ou seja, a cada 1,7 a 4 s. O artigo reporta o custo por recálculo e o custo médio por
  segundo.
- **Resolução do relógio:** o passo deve levar 0,05 a 0,2 ms, e o Chromium arredonda os timestamps
  para 100 µs. A fase 0 confirma se a flag `--enable-webgpu-developer-features` tira esse
  arredondamento. Se não tirar, a página de laboratório mede 30 execuções seguidas.

## 4. Como fica

**Flag na URL:**
- Sem flag: tudo igual a hoje, então os totais antigos do `?bench` continuam comparáveis (8,98 ms).
- `?neural=march`: o cálculo original, executado e medido em todo quadro (grupo de controle).
- `?neural=sky`: a rede, nas mesmas condições.

**A rede:** 4 entradas → 32 → 32 → 3, com ReLU. A saída é `log(radiância + ε)`, porque o halo do
sol fica ~500 vezes mais forte que o céu ao lado, e o crepúsculo e a noite são muito escuros. São
1.315 parâmetros (5,3 KB) num `var<uniform>`: todas as threads leem o mesmo peso ao mesmo tempo,
que é o caso para o qual o cache de constantes existe. Abaixo de uma elevação mínima da luz a saída
é zero.

**Se a precisão não bastar**, nesta ordem, parando no terceiro passo:
1. mais entradas: "o raio bate no chão", azimute relativo e o log da fase de Mie;
2. três camadas de 32;
3. duas camadas de 64 (18,7 KB: só cabe em uniform, não nos 16 KB de memória de workgroup).

**Arquivos novos:**
- `src/neural/sky-mlp.ts` e teste: leitura da flag, codificação das entradas espelhando o WGSL,
  empacotamento dos pesos, forward de referência no CPU e impressão digital dos shaders do céu.
- `src/neural/sky-mlp.json`: pesos, impressão digital e 16 pares entrada/saída calculados pelo
  torch, para conferir o forward em TS.
- `src/shaders/sky/sky-mlp.wgsl` (forward na GPU) e `src/shaders/sky/skyview-mlp.wgsl` (o novo
  ponto de entrada, ~25 linhas).
- `neural.html`, `src/neural/lab.ts`, `src/neural/dataset.ts`: página de laboratório só de dev,
  com os modos `?dataset`, `?parity`, `?eval` e `?time`. O Vite só empacota `index.html`.
- `training/sky_mlp.py`, `training/test_sky_mlp.py`, `training/requirements.txt`.

**Arquivos alterados:**
- `src/atmosphere/sky.ts`: opção de experimento, medição do passo, segundo pipeline para a rede,
  `COPY_SRC` nas tabelas e a regra de recálculo extraída para uma função pura `needsRefresh()`.
- `src/app.ts`: **uma linha** (`new Sky(...)` na linha 154) e um import, aplicados por último.

**Proteção contra pesos velhos:** o JSON guarda uma impressão digital dos shaders e das
constantes de poeira. Um teste falha com "retrain the sky MLP" se algo disso mudar.

## 5. Dados de treino

- **A resposta certa vem da GPU**, não de uma cópia em Python. Um port para numpy teria que refazer
  as outras tabelas, a amostragem bilinear em `rgba16float` e as constantes de poeira: seria uma
  segunda cópia para manter em dia, e mesmo assim não seriam os pixels que a cena mostra.
- A página de laboratório cria o `Sky` real e, para cada condição, escreve a altura e a direção do
  sol, roda o compute e lê a textura de volta.
- **Amostragem:** ~512 condições (altitude 0,05 a 1 km, sol de −0,35 a 0,92 em y, azimute
  aleatório, mais denso perto do horizonte) × 4.096 texels ≈ 2,1 milhões de exemplos, ~59 MB.
- As entradas saem já codificadas do TS, então o Python não reproduz nada.
- **Treino:** validação com condições inteiras separadas, Adam, MSE no log, semente fixa, no CPU,
  alguns minutos por rodada. A curva de perda é salva em CSV.

## 6. Fases

Cada fase termina em algo verificável, e dá para parar depois de qualquer uma. Todo o trabalho é
feito numa cópia no scratchpad, com Vite próprio. A página que você deixa aberta não recarrega
com código pela metade.

| Fase | O que | Testes escritos antes | Critério para fechar | Esforço |
|---|---|---|---|---|
| **0. Fatos e ferramentas** (nada muda no projeto) | Venv com torch e numpy; cópia de trabalho; `?gpuinfo` na GPU real | — | Anotados: versão do torch, adaptador GTX 1650/NVK, `shader-f16` sim ou não, arredondamento do relógio com e sem a flag, `Float16Array` disponível, um `?bench&preset=high` de base | 1–2 h |
| **1. Grupo de controle** | Flag, medição do passo do céu, `needsRefresh`, a linha do `app.ts` | Casos de `parseNeural`; `needsRefresh`: primeiro quadro, sol passou do ε, altura ≥ 4 m, nenhum dos dois, forçado | Testes e typecheck passam. `?bench` sem flag igual à base (até 0,05 ms por passo). `?bench&neural=march` mostra o custo do céu. Console limpo. **Para o artigo: o custo do original** | 2–3 h |
| **2. Dataset** | Página de laboratório; leitor em Python | Direções e coordenadas da tabela em pontos escolhidos à mão; codificação; amostrador com semente; formato do arquivo; separação treino/validação | Dados sem NaN, Inf ou negativos. Simetria em torno do azimute do sol (confirma as 4 entradas). Tamanho do salto na linha do horizonte. Elevação mínima da luz definida | 3–4 h |
| **3. Treino e exportação** | `sky_mlp.py`, JSON de pesos; empacotamento, forward e impressão digital em TS | Rede 2-2-1 feita à mão empacotada exatamente; forward exato nela e a 1e-5 dos pares do torch; formatos errados rejeitados; impressão digital ignora comentários | Critério da decisão 2 atingido, reportado por faixa de elevação, ou escalonamento aplicado e reportado | 3–5 h |
| **4. Inferência em WGSL** | `sky-mlp.wgsl`, `skyview-mlp.wgsl`, pipeline da rede no `sky.ts`, modo `?parity` | Paridade antes de tudo: tabela da GPU contra o forward em TS em todos os texels de 8 condições, diferença máxima ≤ 2e-3 | Paridade passa na GPU real. `?awake&neural=sky` renderiza com console limpo | 3–4 h |
| **5. Medir e documentar** | Protocolo da seção 7; seção "Experimento: rede neural no céu" no `DECISIONS.md` | PSNR (idênticas → infinito; caso conhecido), imagem de diferença | Tabelas e figuras prontas e reproduzíveis | 3–4 h |
| **6. Variantes** (opcional) | Pesos em memória de workgroup; `f16`, se a GPU oferecer | Paridade de novo para cada variante | Uma linha a mais por variante nas tabelas de custo e erro | 2–3 h |

Total das fases 0 a 5: **15 a 22 h**.

**Como aplicar no projeto real:** antes de copiar, cada arquivo a mudar é comparado com o
snapshot; se outra sessão mexeu nele, a mudança é mesclada à mão. Primeiro os arquivos novos,
depois `sky.ts` e por último `app.ts`. O WGSL novo só é compilado com `?neural=sky`, então um erro
nele não chega à página aberta. O projeto não é um repositório git: o snapshot é a única rede de
segurança.

## 7. Medição para o artigo

- **Ambiente:** GTX 1650 Mobile com NVK, Chromium headless com Vulkan, 1280x768, preset Alto,
  igual à base registrada no `DECISIONS.md`. Execuções em outro adaptador são descartadas.
- **Custo:** cinco execuções alternadas de `?bench` por variante (marcha e rede). Reporta a mediana
  e a faixa do passo do céu (p50/p95) e do total da GPU. Daí saem os ns por avaliação e o custo
  médio em jogo normal.
- **Erro na tabela:** grade de condições fora do treino (4 altitudes × 9 elevações do sol, de −6° a
  66°). Erro relativo de luminância (média, p50, p95, máximo) por faixa de elevação, e o efeito na
  exposição e na luz ambiente.
- **Erro na cena:** horários 0,26, 0,30, 0,50, 0,74 e 0,90 (lua), com o ciclo pausado e leitura de
  volta da GPU real. Três capturas por variante. O piso de ruído (marcha contra marcha) é medido
  porque TAA, vento e partículas variam entre execuções. Reporta PSNR e diferença no percentil 99.

**Tabelas:**
1. A rede: camadas, parâmetros, bytes, onde ficam os pesos, frente aos limites de 16 KB e 64 KB.
2. Erro por faixa de elevação do sol.
3. Custo, marcha contra rede: por recálculo, médio em jogo e total da GPU, com GPU, driver e
   navegador.

**Figuras:**
1. Pipeline: PyTorch → JSON → buffer uniform → tabela → iluminação.
2. Tabelas lado a lado: original, rede e diferença ×10 em três alturas do sol.
3. Um pôr do sol lado a lado, com a diferença.
4. Erro em função da elevação do sol.
5. Curva de perda do treino.

## 8. Riscos

| Risco | Como é tratado |
|---|---|
| A rede não ser mais rápida | Assumido no objetivo: o artigo reporta o resultado que der |
| Relógio da GPU arredondado em 100 µs | Fase 0 testa a flag; a página de laboratório mede 30 execuções seguidas |
| Erro no horizonte e no crepúsculo (onde o raio passa a bater no chão) | Fase 2 mede o salto; o escalonamento da seção 4 cobre |
| Mudar a poeira (`DUST`) ou `GROUND_ALTITUDE` deixa os pesos velhos | O teste de impressão digital acusa; aí é treinar de novo |
| Desvio do céu muda a exposição do quadro inteiro | Medido e reportado, não escondido |
| Outra sessão editando `sky.ts` ou `app.ts` ao mesmo tempo | Comparação com o snapshot antes de aplicar |
| Não há teste de WGSL no vitest | A correção do WGSL vem da paridade na GPU real (fase 4) |
| Pouca RAM livre (~5 GB) | Cada dataset fica abaixo de ~200 MB |

## 9. Resultados

### Fase 0: fatos e ferramentas

- Venv em `~/.venvs/dunas-ml` (fora do projeto, ~1 GB): Python 3.12.3, torch 2.15.0+cpu,
  numpy 2.5.5, 4 threads.
- Adaptador: `nvidia` / `turing` (GTX 1650 Mobile via NVK), Chromium headless 158.
- **`shader-f16`: não disponível.** A variante f16 da fase 6 sai do escopo neste navegador e
  driver; fica só a variante com memória de workgroup.
- **Relógio da GPU sem arredondamento de 100 µs**, mesmo sem `--enable-webgpu-developer-features`:
  timestamps brutos como 83.968 e 184.096 ns. O passo do céu pode ser medido direto pelo `?bench`,
  sem o modo de execuções repetidas.
- `Float16Array` existe: a leitura de volta das tabelas `rgba16float` não precisa de decodificador.
- Limites do adaptador: 48 KB de memória de workgroup (o device pede o padrão de 16 KB) e 64 KB
  de uniform.

### Fase 1: grupo de controle

- `?neural=march` recalcula o sky-view em todo quadro e mede o passo como `skyview`. Sem a flag
  nada muda: o rótulo `skyview` não aparece e os outros passos ficam como antes.
- Arquivos: `src/neural/sky-mlp.ts` (+ teste), `src/atmosphere/sky.test.ts`; em `sky.ts`, a regra
  de recálculo virou a função pura `needsRefresh()` e o construtor ganhou o argumento opcional do
  experimento; em `app.ts`, uma linha e um import.
- Typecheck e 282 testes passando; GPU real sem erros no console.

**Custo do céu original** (GTX 1650 Mobile, NVK, 1280x768, Alto, sol na hora 0,3, sol e lua
calculados):

| Execução | `skyview` p50 | p95 | GPU total p50 |
|---|---|---|---|
| cópia de trabalho, 1 | 0,1118 ms | 0,1128 ms | 8,96 ms |
| cópia de trabalho, 3 | 0,1114 ms | 0,1134 ms | 9,06 ms |
| projeto real | 0,1116 ms | 0,1141 ms | 9,03 ms |
| depois das otimizações de sombra, PCSS e areia de outra sessão, 1 | 0,1112 ms | 0,1126 ms | 8,18 ms |
| idem, 2 | 0,1113 ms | 0,1126 ms | 8,18 ms |

- As otimizações de outra sessão (2026-12-02) baixaram o total da GPU, mas não mexeram no céu:
  o `skyview` continua em 0,111 ms. Para o artigo, os totais de comparação são os de 8,18 ms.

- A execução 2 foi descartada: a máquina estava carregada (18 fps; `air` e `sand` também subiram).
- São 192 × 104 × 2 = 39.936 avaliações da marcha por recálculo: **~2,8 ns por avaliação**.
- Em jogo normal o sol força um recálculo a cada ~1,7 s (0,26° a 0,15°/s), e subir ou descer 4 m
  força outros. Na média o céu custa **cerca de 0,1 ms por segundo de jogo**, nada perto de um
  quadro. Essa é a régua da rede neural: o custo por recálculo, 0,111 ms.

### Fase 2: dados de treino

**Mudança em relação ao plano:** o laboratório exporta as **tabelas inteiras**, como a GPU as
calculou (`rgba16float` bruto), e não entradas já codificadas de texels sorteados. Assim a
codificação das entradas pode mudar na fase 3 sem gerar os dados de novo, e as checagens usam
linhas e colunas completas. Em troca, o Python tem um espelho pequeno de `skyview_dir()`, testado
nos mesmos pontos que o WGSL define. O `encodeInput` em TS passa para a fase 4, conferido pelos
pares calculados pelo torch.

- **Como gerar:** abra `neural.html?dataset` no servidor de dev e baixe os dois arquivos, ou rode o
  runner headless. O resultado são 528 tabelas em ~2 s: 84,3 MB em `sky-dataset.bin` e
  `sky-dataset.json`, salvos em `~/.local/share/dunas-ml/`, fora do projeto.
- **Reproduzível:** gerado de novo pela árvore real, saiu byte a byte idêntico.
- **Condições:** 512 aleatórias (altitude de 0,2 a 0,8 km; altura da luz de −0,6 a 0,95, metade
  delas no crepúsculo, de −0,15 a 0,15; azimute qualquer) e 16 com a luz na divisa entre duas
  colunas, para a checagem de simetria. Semente fixa (`DATASET` em `src/neural/dataset.ts`).
- Arquivos novos:
  - `neural.html` e `src/neural/lab.ts`: página só de dev, fora do build.
  - `src/neural/dataset.ts`, com teste.
  - `training/sky_data.py`, com teste e `requirements.txt`.
- Mudança em `sky.ts`: `COPY_SRC` nas tabelas e o getter `skyviewTexture`.
- Testes: 295 em TS e 5 em Python, todos passando. GPU real sem erros.

**Critério da fase** (`python training/sky_data.py ~/.local/share/dunas-ml`):

| Checagem | Resultado | O que decide |
|---|---|---|
| NaN, Inf, negativos | nenhum | — |
| Simetria em torno da luz | no máximo 4 passos do f16 entre colunas espelhadas | As 4 entradas bastam (altitude, altura da visada, altura da luz, cosseno entre as duas) |
| Salto na linha do horizonte (onde o raio passa a bater no chão) | mediana 0,008, máximo 0,040 em \|log\|; o passo típico entre linhas é 0,042 | **Sem** entrada extra de "bate no chão" para começar: a poeira junto ao chão apaga o salto |
| Linha onde o chão começa | 46 ou 47, de 104 | — |
| Céu abaixo do horizonte | exatamente zero com a luz abaixo de −0,30; de −0,30 a −0,20 o máximo é 1,3e-4 do céu de dia | **Corte em −0,30:** abaixo disso a saída é zero, igual à resposta certa. O treino usa só luz ≥ −0,30 |
| A luz chega certa ao shader | na linha da altura da luz, a coluna mais brilhante fica a até 0,95° do azimute dela (meia coluna) | — |

- **Faixa de valores:** de 6e-8 a 1,45. Com a luz acima de −0,30, 4,9% dos texels são zero (olhando
  para o chão perto da vertical, ao anoitecer). O alvo em log precisa de um ε, a ser escolhido na
  fase 3.
- O horizonte empoeirado às vezes brilha mais que o halo do sol (sol entre 6° e 53°). É o modelo de
  poeira, não um erro.

### Fase 3: treino e exportação

**Critério não atingido.** A meta era erro relativo de luminância médio < 1% e p95 < 3% nas
tabelas fora do treino. A melhor rede ficou em **2,19% de média e 6,84% de p95**.

**A rede que ficou:** 4 → 64 → 64 → 3, ReLU, 4.675 parâmetros (1.169 vec4, 18,7 KB de uniform, abaixo
do limite de 64 KB), treinada por 80 épocas, ~8 min no CPU.

**Mudanças em relação ao plano:**
- **A quarta entrada é o log da função de fase da poeira**, `log(1 + g² − 2g·cos)`, no lugar do
  cosseno cru. Ela é monótona no cosseno, então não perde informação, e deixa o halo do sol quase
  linear. Entrou desde o início.
- **A saída é normalizada durante o treino** (`×3 − 6`, porque o log da radiância vai de −11,5 a 0,4)
  e a normalização é embutida na última camada ao exportar. O shader não muda.
- **A rede é 2×64, não 2×32**, porque foi o melhor degrau do escalonamento.

**Erro por faixa de altura da luz** (97 tabelas fora do treino, 1,9 milhão de texels):

| Luz (y) | Média | p50 | p95 | Máximo |
|---|---|---|---|---|
| −0,3 a −0,1 | 0,63% | 0,25% | 2,39% | 29% |
| −0,1 a 0 | 3,30% | 2,53% | 9,18% | 72% |
| 0 a 0,1 | 2,65% | 1,94% | 7,13% | 84% |
| 0,1 a 0,3 | 1,86% | 1,53% | 4,72% | 12% |
| 0,3 a 1 | 1,75% | 1,42% | 4,47% | 14% |
| **Tudo** | **2,19%** | **1,49%** | **6,84%** | 84% |

O erro se concentra perto do sol (cosseno > 0,99: 14,5% na rede base) e no crepúsculo (luz entre
−0,1 e 0,1). No resto ele é espalhado: mesmo no zênite a rede base errava 3,5%.

**O que foi tentado** (30 épocas, salvo indicação; erro médio e p95 fora do treino):

| Variante | Média | p95 | O que mostrou |
|---|---|---|---|
| 2×32, ReLU (40 épocas) | 4,63% | 13,56% | Ponto de partida |
| 2×32 + 4 entradas extras (cosseno cru, azimute relativo, alturas cruas) | 5,33% | 15,93% | Piorou |
| 2×64 | 5,39% | 15,63% | Piorou: sem normalizar a saída, mais capacidade não ajudou |
| 2×32, SiLU, saída normalizada | 6,35% | 24,27% | Piorou |
| 2×32, saída normalizada | 4,11% | 11,51% | Normalizar a saída ajudou |
| 3×32, saída normalizada | 2,93% | 8,92% | Quase igual à 2×64 com metade das multiplicações |
| 2×64, saída normalizada | 2,86% | 8,39% | Melhor das variantes de 30 épocas |
| **2×64, saída normalizada, 80 épocas** | **2,19%** | **6,84%** | **A que ficou** |
| Fourier features (seno e cosseno das entradas em 3 frequências) | — | — | Não rodou aqui: o kernel matou o processo por falta de memória (~1,7 GB só de entradas). Rodou na rodada de otimização, calculadas por lote |

Os três próximos passos que ficaram anotados aqui (3×32, Fourier features e uma saída com a física
embutida) foram feitos na rodada de otimização, mais abaixo.

**Arquivos:**
- `training/sky_mlp.py`, `training/test_sky_mlp.py`, e o torch adicionado ao `requirements.txt`.
- `src/neural/sky-mlp.json`: pesos, impressão digital, 16 pares do torch e métricas, 69 KB. Os pesos
  são escritos com 9 dígitos, o suficiente para ler cada float32 de volta exato.
- `src/neural/sky-mlp.ts`: `parseWeights`, `packWeights`, o forward de referência, a codificação,
  a impressão digital e as constantes do WGSL.
- A curva de perda do treino está em `~/.local/share/dunas-ml/sky-mlp-loss.csv`, para a figura.
- A impressão digital (`2781f3d7`) cobre `atmosphere.wgsl` (com a poeira de `config/world.ts`),
  `transmittance`, `multiscatter` e `skyview`. Se algum deles mudar, o teste falha pedindo novo treino:
  gere o dataset de novo e rode `python training/sky_mlp.py ~/.local/share/dunas-ml src/neural/sky-mlp.json 80`.
- 308 testes TS e 11 em Python passando.

### Fase 4: inferência em WGSL

- `src/shaders/sky/sky-mlp.wgsl`: a codificação das entradas e o forward. Os pesos ficam num
  `var<uniform> array<vec4f, 1169>`, uma vec4 de pesos por neurônio e bloco de 4 entradas.
- `src/shaders/sky/skyview-mlp.wgsl`: o ponto de entrada que troca a marcha. Mesmas saídas, mesma
  regra da lua.
- `sky.ts` só compila o pipeline da rede com `?neural=sky`.
- `atmosphere.wgsl` ganhou `camera_altitude()`, e `camera_radius()` passou a chamá-la, sem mudar o
  cálculo. **Ela vale para todos os passes, não só com a flag.** Foi conferida assim: o dataset gerado
  de novo saiu byte a byte idêntico, e a cena sem flag roda limpa.
- `neural.html?parity` compara a GPU com o forward em TS em todos os texels.
- **Paridade:** 8 condições, 159.744 texels. A maior diferença relativa foi **1,17e-3**, abaixo do
  limite de 2e-3 e da ordem de 2 passos do f16.
- **Imagem:** `?awake&neural=sky` roda com o console limpo. Na comparação com a marcha, lida de volta
  da GPU real (pôr do sol de frente e de lado para o sol, e meio-dia), a diferença fica no nível do
  ruído natural entre duas execuções da própria marcha:

| Cena | Marcha × marcha (PSNR / p99) | Marcha × rede (PSNR / p99) |
|---|---|---|
| Pôr do sol, de frente para o sol | 37,0 dB / 12 | 36,5 dB / 12 |
| Pôr do sol, de lado | 36,1 dB / 14 | 35,4 dB / 14 |
| Meio-dia | 35,4 dB / 17 | 38,1 dB / 11 |

  A olho as duas são indistinguíveis e não há costura. Ampliando a diferença 10 vezes, o que é da
  rede é um leve desvio de cor em volta do sol e uma linha fina no horizonte distante. O resto é
  sombra e borda de nuvem que se movem entre execuções.
- **Primeiro número de custo** (o protocolo completo é a fase 5):

| | `skyview` p50 | por avaliação |
|---|---|---|
| Marcha (32 passos) | 0,111 ms | 2,8 ns |
| Rede 2×64 | 0,536 ms (três execuções: 0,5355 a 0,5367) | 13,4 ns |

  A rede é ~4,8 vezes mais lenta. O p95 dela varia mais (~1,0 ms contra 0,113 ms da marcha), o que
  fica para investigar na fase 5. Se a rede substituísse a marcha em jogo normal, seriam ~0,5 ms
  a cada 1 a 2 s, longe de pesar num quadro.
- **Bundle:** os pesos entram no bundle principal de produção, que passa de 297,6 KB (97,3 KB gzip)
  para 367,9 KB (129,1 KB gzip): +32 KB comprimidos, acima dos ~20 KB da decisão 5. Para não custar
  nada a quem não usa a flag, seria preciso carregar os pesos só com `?neural=sky`, o que mexe em
  `main.ts` e `app.ts`.

### Rodada de otimização: critério atingido

**A rede que ficou:** as 4 entradas viram 28 (Fourier, 3 oitavas) → 32 → 32 → 32 → 9, ReLU.
3.337 parâmetros, 3.232 multiplicações-somas por avaliação (a 2×64 fazia 4.544). Treinada por 80
épocas, ~7 min no CPU (4,8 s por época).

**O que mudou:**
1. **Saída com a física embutida.** A marcha soma `fase_Rayleigh(cos) × A + fase_Mie(cos) × B + C`
   ao longo do raio, e as duas fases são constantes nele. A rede prevê log A, log B e log C (RGB
   cada, 9 saídas), que são funções suaves, e o shader multiplica pelas fases exatas de
   `atmosphere.wgsl`. O pico do sol deixou de ser trabalho da rede. A quarta entrada voltou a ser
   o cosseno cru, e o ε e o corte do log saíram do shader.
2. **Fourier features:** cada entrada vira x, sen(π·2ᵏ·x) e cos(π·2ᵏ·x), com k = 0, 1, 2. Elas são
   calculadas dentro do modelo, lote a lote, em float32, o que resolveu a falta de memória da fase 3.
3. **Três camadas de 32** no lugar de duas de 64.
4. **Mais condições e menos texels por condição.** O dataset passou de 528 para 1.552 tabelas
   (248 MB), e o treino sorteia 6.144 texels de cada uma: 6,9 milhões de exemplos. Com 512
   condições a rede decorava, e a perda de validação ficava 2,6 vezes a de treino. Com 1.552 ficou
   1,27 vez.

**Passo a passo** (30 épocas, salvo indicação; média e p95 fora do treino):

| Variante | Média | p95 |
|---|---|---|
| 2×64 da fase 3 (80 épocas) | 2,19% | 6,84% |
| Física embutida, 3×32, log da fase como 4ª entrada | 2,23% | 6,45% |
| Física embutida, 3×32, cosseno cru | 2,72% | 8,08% |
| + Fourier, log da fase | 1,51% | 4,68% |
| + Fourier, cosseno cru | 1,42% | 4,61% |
| + 1.536 condições, 6.144 texels por tabela | 1,23% | 3,87% |
| **O mesmo, 80 épocas** | **0,90%** | **2,81%** |

**Erro fora do treino** por faixa de altura da luz (279 tabelas × 4.096 texels sorteados, 1,1
milhão de texels). A separação e o conjunto são outros que os da fase 3, da mesma distribuição; a
comparação fixa é a grade da fase 5.

| Luz (y) | Média | p50 | p95 | Máximo |
|---|---|---|---|---|
| −0,3 a −0,1 | 0,30% | 0,11% | 1,13% | 18% |
| −0,1 a 0 | 1,35% | 0,94% | 4,08% | 39% |
| 0 a 0,1 | 1,16% | 0,85% | 3,24% | 39% |
| 0,1 a 0,3 | 0,78% | 0,62% | 2,08% | 8,4% |
| 0,3 a 1 | 0,74% | 0,55% | 2,04% | 6,1% |
| **Tudo** | **0,90%** | **0,59%** | **2,81%** | 39% |

**Arquivos:** `training/sky_mlp.py` (o treino; épocas agora são 80 por padrão),
`training/sky_data.py` (sorteio de texels por tabela), `src/neural/sky-mlp.ts`,
`src/shaders/sky/sky-mlp.wgsl` e `src/neural/sky-mlp.json` (51 KB). Paridade GPU × TS: 1,17e-3.
A versão 2×64 ficou guardada fora do projeto, no scratchpad da sessão.

### Fase 5: medição

**Ambiente:** GTX 1650 Mobile (Turing) com NVK, Chromium 158 headless com Vulkan, 1280x768,
preset Alto.

**Tabela 1: a rede**

| | |
|---|---|
| Camadas | 28 (Fourier das 4 entradas) → 32 → 32 → 32 → 9, ReLU |
| Parâmetros | 3.337 |
| Trabalho por avaliação | 3.232 multiplicações-somas, 24 senos e cossenos, 9 exponenciais |
| Pesos na GPU | `var<uniform> array<vec4f, 835>`: 13.360 bytes. Cabe no limite de 64 KB do uniform e também nos 16 KB padrão de memória de workgroup (a 2×64, com 18,7 KB, não cabia) |
| Pesos no bundle | JSON de 51 KB. Junto do bundle principal somavam +23,4 KB gzip (a 2×64, +32 KB). Agora vêm num chunk à parte (21,5 KB gzip), baixado só com `?neural=sky` ou `sky-workgroup`; o bundle principal ficou em 100,4 KB gzip |

**Tabela 2: erro por elevação do sol** (`neural.html?grid`: 4 altitudes de 0,25 a 0,7 km × 9
elevações, azimute fixo, 718.848 texels fora do treino, lidos da GPU em f16). O TS e o
`training/figures.py` dão os mesmos números.

| Sol | Média | p50 | p95 | Máximo |
|---|---|---|---|---|
| −6° | 0,60% | 0,27% | 2,39% | 13,4% |
| 3° | 1,15% | 0,95% | 2,97% | 8,1% |
| 12° | 0,82% | 0,60% | 2,33% | 5,4% |
| 21° | 0,72% | 0,54% | 2,04% | 5,1% |
| 30° | 0,69% | 0,55% | 1,86% | 4,5% |
| 39° | 0,66% | 0,51% | 1,75% | 3,5% |
| 48° | 0,65% | 0,53% | 1,70% | 3,7% |
| 57° | 1,07% | 0,75% | 3,30% | 5,9% |
| 66° | 0,71% | 0,57% | 1,79% | 3,2% |
| **Tudo** | **0,79%** | **0,56%** | **2,25%** | 13,4% |

O erro é maior logo acima do horizonte (3°) e em 57°. Na figura das tabelas ele aparece como
anéis de 1 a 3% em volta do sol e na linha do horizonte.

**Tabela 3: custo** (cinco execuções alternadas de `?bench` por braço; mediana dos p50):

| | `skyview` p50 | Faixa dos p50 | `skyview` p95 | Por avaliação | GPU total p50 |
|---|---|---|---|---|---|
| Marcha (32 passos) | 0,1115 ms | 0,1114 a 0,1116 | 0,114 ms | 2,8 ns | 8,135 ms |
| Rede | 0,4606 ms | 0,4577 a 0,4608 | 0,471 ms | 11,5 ns | 8,625 ms |

- A rede é **4,1 vezes mais lenta** que a marcha (a 2×64 era 4,8). Cada recálculo avalia
  192 × 104 texels duas vezes, para o sol e para a lua: no horário do `?bench` (0,30) a lua está
  em y = −0,03, acima do corte de −0,1.
- O p95 largo da 2×64 (~1,0 ms) não aparece na rede nova: o p95 fica a 0,01 ms do p50.
- Em jogo normal o céu é recalculado a cada 1,7 a 4 s: a rede custaria 0,12 a 0,27 ms por
  segundo, contra 0,03 a 0,07 ms da marcha. Nenhum dos dois pesa num quadro de ~8 ms.

**Erro na cena** (três capturas por braço, lidas de volta da GPU, ciclo parado). O piso de ruído
é a média dos três pares marcha × marcha: TAA, vento e partículas variam entre execuções. A rede
é a média dos nove pares marcha × rede. p99 em níveis de cinza (0 a 255).

| Horário | Marcha × marcha (PSNR / p99) | Marcha × rede (PSNR / p99) |
|---|---|---|
| 0,26 (amanhecer) | 37,0 dB / 14 | 35,9 dB / 15 |
| 0,30 (manhã) | 39,7 dB / 12 | 38,1 dB / 13 |
| 0,50 (meio-dia) | 41,8 dB / 8 | 41,5 dB / 8 |
| 0,745 (pôr do sol, de frente) | 38,9 dB / 10 | 37,9 dB / 10 |
| 0,90 (noite, lua) | 45,0 dB / 6 | 45,1 dB / 5 |

A rede fica a até 1,6 dB do ruído natural, com o p99 a ±1 nível: a olho, a cena é a mesma.

**Exposição:** a luminância média do quadro, depois da exposição automática, muda de +0,02% a
+0,12% com a rede. É menos que a variação entre duas execuções da própria marcha (0,07% a 0,15%):
o desvio do céu não muda o brilho do quadro de forma mensurável.

**Figuras** (em `docs/rede-neural/`):
1. Pipeline, abaixo.
2. `luts.png`: tabelas da marcha e da rede lado a lado, com o mapa do erro de luminância (0 a 5%),
   com o sol a −6°, 3° e 30°.
3. `sunset.png`: o pôr do sol na marcha, na rede e a diferença ×10. Quase toda a diferença é
   sombra e borda de nuvem que se movem entre duas execuções, não a rede.
4. `error-elevation.png`: erro médio e p95 por elevação do sol, com as metas.
5. `loss.png`: curva de perda do treino e da validação.

```mermaid
flowchart LR
  A["neural.html?dataset<br/>marcha na GPU → 1.552 tabelas f16"] --> B["PyTorch no CPU<br/>training/sky_mlp.py"]
  B --> C["sky-mlp.json<br/>pesos + impressão digital"]
  C --> D["packWeights()<br/>var&lt;uniform&gt; 835 vec4"]
  D --> E["skyview-mlp.wgsl<br/>forward em compute"]
  E --> F["tabela sky-view<br/>céu, exposição, luz ambiente"]
```

**Para reproduzir:**
1. Gere o dataset: `neural.html?dataset`, e salve os dois arquivos em `~/.local/share/dunas-ml/`.
2. Treine: `python training/sky_mlp.py ~/.local/share/dunas-ml src/neural/sky-mlp.json`.
3. Confira a paridade: `neural.html?parity`.
4. Meça na grade: `neural.html?grid`, e salve os quatro arquivos numa pasta.
5. Gere as figuras: `python training/figures.py <pasta> ~/.local/share/dunas-ml/sky-mlp-loss.csv docs/rede-neural`.
6. Meça o custo: `?bench&preset=high&neural=march` e `?bench&preset=high&neural=sky`, alternados.
7. Compare capturas da cena: `python training/compare.py a.png b.png [faixa.png]`.

### Fase 6: variantes

**Pesos em memória de workgroup (`?neural=sky-workgroup`).** As 64 threads de cada workgroup
copiam as 835 vec4 do uniform para um `var<workgroup>` (13,4 KB, abaixo dos 16 KB padrão), esperam
no `workgroupBarrier()` e a rede lê os pesos de lá. O resto do shader é o mesmo
(`skyview-mlp.wgsl`). Só o ponto de entrada muda: `skyview-mlp-uniform.wgsl` ou
`skyview-mlp-workgroup.wgsl`.

- **Paridade:** igual à do uniform, 1,17e-3 no mesmo texel. A saída é a mesma, então o erro das
  tabelas 2 e da cena também é.
- **Custo** (cinco execuções alternadas com o braço uniform, mediana dos p50):

| Onde ficam os pesos | `skyview` p50 | Faixa dos p50 | `skyview` p95 | Por avaliação | GPU total p50 |
|---|---|---|---|---|---|
| `var<uniform>` | 0,462 ms | 0,455 a 0,462 | 0,473 ms | 11,6 ns | 8,615 ms |
| `var<workgroup>` | 0,831 ms | 0,830 a 0,831 | 0,842 ms | 20,8 ns | 8,987 ms |

**A memória de workgroup deixou a rede 1,8 vez mais lenta.** Fica o uniform. Medido só nesta GPU e
neste driver (Turing com NVK).

- **Nada a ganhar com esse padrão de leitura.** Todas as threads leem o mesmo peso ao mesmo
  tempo, e esse é o caso para o qual o cache de constantes do uniform existe.
- **A cópia não explica a perda.** Cada thread copia ~13 vec4 e depois faz duas avaliações de
  ~3.200 multiplicações-somas: menos de 1% do trabalho.
- **Hipótese mais provável: ocupação.** Cada workgroup de 64 threads reserva 13.360 bytes de
  memória de workgroup. Um SM do Turing tem no máximo 64 KB dela, então cabem até 4 workgroups
  (256 threads) por SM, dos 1.024 possíveis: ~25% de ocupação, ou menos se o driver reservar
  32 KB. O uniform não tem esse limite. Não foi confirmado. Para confirmar, basta medir o mesmo
  shader com workgroups de 256 threads, que usam a mesma memória por workgroup.

**`f16`:** fora. O adaptador não expõe `shader-f16`.

**Carga dos pesos sob demanda** (pedida junto com a fase 6): o `main.ts` chama `loadSkyMlp()`,
que importa o JSON com `import()` dinâmico só com `?neural=sky` ou `sky-workgroup`, antes de criar
o `App`. No build de produção os pesos viram um chunk à parte (21,5 KB gzip) que só a flag baixa.
Conferido no navegador: sem a flag e com `?neural=march` o chunk não é pedido.
