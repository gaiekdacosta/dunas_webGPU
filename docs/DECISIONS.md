# Decisões

Registro das escolhas feitas onde a documentação era ambígua (regra da Parte 2 do
`deserto-webgpu-spec.md`). O critério de desempate é sempre o resultado visual mais realista.

## Escopo

- **O projeto construído é o "Dunas"** (`deserto-webgpu-spec.md`). O `projeto-webgpu-spec.md`
  descreve outra cena (jardim subaquático) com a mesma stack; dele foram aproveitadas as
  convenções comuns: interface `Pass`, scripts do `package.json`, `devicePixelRatio` limitado
  a 2, `prefers-reduced-motion` e a tela de fallback.
- O projeto fica na raiz do repositório, não numa subpasta `dunas/`.
- Este arquivo fica em `docs/`, não na raiz, seguindo a regra de que toda documentação mora em `docs/`.

## Terreno

- **LOD por geometry clipmap** (8 níveis, texel de 0,25 m a 32 m, alcance de ~11 km: quantos a
  distância de desenho pede, ver "Distância de desenho e poeira no ar"). Cada
  nível é uma textura toroidal de 4x4 chunks de 256 texels; só os chunks que entram na
  janela são gerados no compute. É assim que "chunks com streaming" e "LOD contínuo" convivem.
- **Malha com quads de 1 m no nível mais fino** (4 texels por quad). Com dunas de 1 km isso mantém
  a mesma proporção de antes com um quarto dos triângulos; o detalhe fino vem das normais e dos ripples.
- **Sem costuras**: perto da borda de um nível os vértices ímpares convergem para a altura
  que a malha do nível seguinte tem naquele ponto, e as normais fazem a mesma transição.
  O nível mais grosso é descartado no fragment shader dentro do quadrado do nível mais fino.
  A borda de cada nível tem uma "saia" que mergulha sob o nível seguinte: sem ela, diferenças de
  arredondamento entre as duas superfícies abriam furos de um pixel em ângulo rasante.
- **Normais** saem da própria função de altura (diferenças finitas no compute), em `rgba16float`;
  a altura fica em `r32float` (16 bits não bastam para dunas de 100 m).
- **Dunas gigantes**: 1100 m de crista a crista e até 180 m de altura (270 m nas dunas-estrela),
  na escala das maiores dunas reais. O tamanho dos mares de dunas e das regiões de cada tipo é
  proporcional ao comprimento de onda, então basta mudar `duneWavelength` e `duneHeight`.
- **Ondas de ~34 m sobre os flancos** (até 0,9 m de altura, em manchas): preenchem o vazio entre
  os ripples e as dunas, que deixava o chão liso à média distância. São geometria de verdade
  (projetam sombra e o jogador sobe e desce por elas) e somem nos níveis de LOD grossos demais
  para desenhá-las.
- **Forma das dunas**: perfil assimétrico por comprimento de onda (rampa suave, crista em
  quina, face de deslizamento). A largura da face de sotavento é proporcional à altura local,
  então o ângulo fica perto do repouso (30-40 graus, coberto por teste) em dunas de qualquer tamanho.
- **Altura no CPU**: `world/noise.ts` espelha `shaders/common/noise.wgsl` e
  `shaders/terrain/dunes.wgsl` com hash inteiro. O resultado difere do GPU apenas pela
  precisão (f64 x f32), na ordem de milímetros.
- Renderização relativa à câmera (matriz view-projection sem translação) e Z invertido
  com plano distante infinito, para manter precisão a 8 km.
- **Cristas arredondadas por nível de LOD**: uma quina viva cruzando a grade em diagonal vira
  zigue-zague na silhueta e na linha de luz. Cada nível arredonda a crista na largura que consegue
  desenhar: um quad da malha para a altura e um texel para as normais (que continuam nítidas). O
  nível mais fino arredonda 1 m, que é também o chão em que o jogador pisa (`terrainHeight`).
  Como os níveis deixaram de ter alturas idênticas nos vértices comuns, a transição entre eles
  passou a ler a altura do próprio nível mais grosso.

## Atmosfera

- Modelo de Hillaire (2020): LUT de transmitância e de espalhamento múltiplo calculadas uma
  vez; sky-view e harmônicos esféricos do ambiente recalculados quando o sol gira ~0,25 grau
  ou a câmera muda 20 m de altura.
- **Perspectiva aérea lida de um volume** que acompanha a câmera (`render/air.pass.ts`), não mais
  marchada em cada pixel: ver "Distância de desenho e poeira no ar". O céu continua vindo da
  tabela sky-view.
- **Poeira no ar limita a visão** (`DUST` em `config/world.ts`): além da névoa fina do céu limpo,
  há uma camada de poeira levantada pelo vento, mais densa no fundo dos vales, que cai a um terço
  a cada 200 m de altura e absorve mais o azul. As dunas somem crista após crista, o horizonte
  fica claro e empoeirado e o sol baixo ganha um halo largo. Do alto de uma duna vê-se mais longe
  do que no fundo de um vale.
- A poeira também esconde o que não aguenta ser visto de perto: os níveis grossos do terreno, o
  fim do terreno e o alcance das sombras. É a principal estratégia para manter o realismo.
- As tabelas de transmitância e de espalhamento múltiplo usam a raiz da altitude e passos que
  crescem com o quadrado da distância: sem isso a camada de poeira, fina perto do chão, caía
  inteira dentro de um único texel ou de um único passo.
- O disco solar usa radiância limitada (2000), bem abaixo do valor físico, para o buffer HDR
  não estourar.
- **Exposição em dois estágios**: a base vem da luz incidente (sol ou lua + céu no chão plano),
  aplicada no lighting pass, e mantém o buffer HDR numa faixa estável. Sobre ela, o
  `exposure.pass` mede a imagem (média geométrica da luminância, com peso no centro, lida do menor
  nível do bloom) e corrige até 1 ponto para cima ou para baixo, adaptando em ~1 s como o olho:
  olhar para o sol escurece, olhar para a sombra clareia. A medição usa a imagem antes da correção,
  então não realimenta.

## Noite

- **Lua cheia** sempre oposta ao sol (um pouco elevada, para já estar visível no crepúsculo),
  desenhada com o dobro do tamanho real, com mares e quase sem escurecimento de borda.
- Quando o sol passa de ~4,5 graus abaixo do horizonte, **a lua vira a luz principal**: ilumina o
  terreno e projeta as sombras em cascata. O luar é muito mais forte que a proporção real em
  relação ao sol (e azulado), senão a noite ficaria ilegível numa tela.
- **O céu noturno é iluminado pela lua**: há um segundo mapa de céu (sky-view) calculado com a
  direção da lua, somado ao do sol. O céu fica azul-escuro em vez de preto, a lua ganha um halo e o
  ar entre a câmera e as dunas distantes também espalha o luar. Não há salto na troca: os dois
  mapas coexistem durante o crepúsculo.
- **Luz da cena num só lugar** (`SceneLight`, em `atmosphere.wgsl`): harmônicos esféricos do
  ambiente (céu do sol + céu da lua + luz rebatida na areia), luz principal e exposição são
  calculados uma vez, quando o céu é atualizado, e lidos por todo shader que ilumina algo.
- **Estrelas**: duas camadas, poucas brilhantes e muitas fracas, que cintilam mais perto do
  horizonte. A Via Láctea foi removida a pedido.
- **Visão noturna**: à noite a imagem perde cor e puxa para o azul (efeito Purkinje), no tone mapping.

## Sombras e oclusão

- **4 cascatas de 2048 px** com divisões em 30 / 140 / 700 / 2700 m (a última é a distância de
  desenho). Cada fatia do frustum é
  envolvida por uma esfera e a projeção anda em texels inteiros no espaço do mundo (coberto por
  teste), então a sombra não tremula quando a câmera anda ou gira.
- **Penumbra física (PCSS)** em vez de PCF de tamanho fixo: a largura da penumbra vem da distância
  entre quem projeta e quem recebe e do raio angular do sol. Com sol rasante é isso que dá a borda
  macia das sombras longas; o raio mínimo de 2 texels esconde o serrilhado da silhueta das cristas.
- A rotação do filtro muda a cada quadro e o TAA faz a média: a penumbra sai lisa. Por isso bastam
  4 amostras de bloqueio e 8 de filtro (eram 8 e 16): nas capturas com TAA convergido a penumbra
  ficou igual, e o lighting pass caiu ~0,3 ms em 2024x1024.
- Cada cascata só desenha os níveis do terreno com quads maiores que o seu texel de sombra.
- **Cada cascata só desenha as estruturas que caem nela** (`sphereInCascade` em
  `render/cascades.ts`, coberto por teste): a esfera de cada malha carregada é testada contra a caixa
  da cascata, que se estende na direção do sol, então o que está longe a favor do sol e projeta
  sombra comprida para dentro dela continua sendo desenhado. Sem mudança visual; as sombras caíram
  de ~1,9 para ~1,4 ms no Alto e de ~4,2 para ~3,7 ms no Ultra (2024x1024).
- Cache das cascatas (redesenhar só o que mudou) foi avaliado e descartado por ora: as cascatas
  seguem a direção do olhar, então andar ou girar a câmera já obriga a redesenhar; só ganharia com o
  jogador parado e custaria um segundo mapa de sombra (~64 MB no Alto, ~256 MB no Ultra).
- As duas cascatas distantes são refeitas em quadros alternados (uma por quadro) e guardam o
  ajuste anterior no intervalo: mudam devagar e ninguém vê um quadro de atraso a centenas de metros.
- A profundidade de cada cascata cobre um raio a mais atrás da fatia, e a troca de cascata usa a
  distância ao centro da esfera nos três eixos. Sem isso, o filtro largo lia a parte vazia do mapa
  perto do limite de profundidade e contava como bloqueio: apareciam linhas escuras finas no chão.
- Sombras custam ~2 ms numa GPU intermediária com cascatas de 2048 px (eram ~3 ms antes da malha
  mais leve e da atualização alternada das cascatas distantes): a resolução já é
  controlada pelos presets (ver "Presets e tela inicial"); o número de cascatas ainda é fixo.
- **GTAO** em resolução cheia (3 fatias x 4 passos por lado, raio de 2 m), ruído intercalado 4x4
  e filtro 4x4 sensível à profundidade. Atua só na luz do céu, com a correção de múltiplos
  rebotes pelo albedo.

## Material da areia

- **Ondulações de vento em duas escalas**: ripples de 11 cm (6 mm de altura, proporção real de
  15-20:1) e ondas de 1,7 m que mantêm a superfície viva à média distância. O perfil é
  assimétrico (subida suave contra o vento, queda mais íngreme atrás) e as cristas são entortadas
  por ruído. A profundidade dos ripples varia por manchas de alguns metros, como na areia real,
  onde o vento não trabalha tudo por igual.
- **Relevo de verdade, não só normal**: o shader segue o raio de visão para baixo da malha até
  encontrar o relevo (paralaxe, 3 passos), então os vales somem atrás das cristas quando se olha
  rasante; e caminha do ponto visto em direção à luz para saber se uma crista faz sombra nele
  (5 passos). Com sol baixo as sombras das ondulações alongam, como numa foto.
- **Sem cintilação**: cada escala some antes de ficar mais fina que ~4 pixels. As ondulações que
  deixaram de ser desenhadas continuam escurecendo o chão pela sua sombra média, para a areia não
  clarear com a distância.
- **Ruído por textura**: o detalhe lê uma textura de ruído que se repete (`world/detail.ts`, 256 px,
  gerada uma vez na GPU, com o gradiente guardado junto), em vez de calcular ruído por pixel. Foi o
  que pagou o relevo: o G-buffer caiu de ~2,0 para ~0,85 ms mesmo com paralaxe e sombra.
- **De perto** a areia ganha manchas de grãos mais grossos e mais finos (2,5 cm) e grãos avulsos,
  na cor e numa leve inclinação da normal; nas faces de deslizamento aparecem as línguas de areia
  dos últimos escorregamentos, e ali não há ripples (a areia acabou de escorregar).
- **Brilho dos grãos**: uma faceta com inclinação aleatória por célula de uma grade em espaço de
  mundo, em oitavas que acompanham o tamanho do pixel; pisca quando alinha com o vetor médio. O
  Fresnel o deixa mais forte com sol baixo; a intensidade é contida para não parecer sal.
- **Difusa de Oren-Nayar** (areia é mais plana e clara contra a luz que uma superfície de Lambert)
  e especular GGX com F0 de quartzo.
- A sombra em cascata usa a normal da geometria (reconstruída da profundidade), não a normal com
  ripples; a sombra das próprias ondulações viaja no canal alfa do G-buffer de normais.

## Pegadas

- **Cada passo deixa uma pegada** (`world/footprints.ts`): o contador de passos do jogador gera uma
  marca por passo, alternando esquerda e direita, 18 cm uma da outra, apontada para onde ele vai.
  Correndo, as pegadas ficam mais espaçadas.
- **Mapa de deformação em volta do jogador**: 1024 x 1024 texels de 3 cm (30 m de lado), toroidal
  como o terreno, em duas texturas que se alternam. Um compute carimba a pegada nova (2,4 cm de
  fundo, com a borda de areia empurrada 8 mm para cima), limpa o que entra na janela e deixa o
  vento refazer a areia (cerca de 150 s). Sem pegada nova, só roda a cada 8 quadros.
- **Desenhadas pelo mesmo relevo das ondulações**: o shader da areia soma a pegada à altura do
  relevo, então ela ganha paralaxe e sombra própria de graça (com sol baixo a cavidade escurece
  de um lado), apaga os ripples onde se pisou e escurece de leve a areia remexida.
- Técnica tirada de Batman: Arkham Origins e Rise of the Tomb Raider (ver `REFERENCIAS.md`).
- Limite: as pegadas só existem a até ~14 m do jogador; a trilha some atrás dele.

## Partículas

- **Areia soprada pelo vento** (`render/particles.pass.ts`): 65 mil partículas simuladas em compute
  num quadrado de 112 m em volta do jogador. Cada uma é um punhado de grãos que salta rente ao chão
  (a maioria a poucos centímetros), acompanhando a altura do terreno lida do nível mais fino.
- **A areia anda em fitas**: os grãos só são levantados dentro de faixas alongadas que serpenteiam
  com o vento. É isso que dá o desenho de véus, em vez de uma névoa uniforme.
- **Rajadas que atravessam o terreno** (`world/wind.ts`, `shaders/common/blown-sand.wgsl`): a força
  do vento num ponto é uma função única, igual no CPU e na GPU. As rajadas são frentes de ~90 m de
  profundidade e ~150 m de largura que andam na velocidade do vento (9 m/s), então num lugar parado
  chega uma a cada ~20 s, com calmaria entre elas. Na rajada sobe mais areia, os grãos andam mais
  rápido e saltam mais alto; na calmaria sobra 15%. O som do vento usa a mesma função na posição do
  jogador: a rajada que se vê chegando é a que se ouve.
- **Poeira suspensa**: uma em cada 32 partículas é uma nuvem de poeira fina, e não areia saltando.
  Só nasce onde a rajada passa sobre uma fita, viaja quase na velocidade do ar, sobe com a
  turbulência até a altura de uma pessoa e é desenhada grande (cerca de 3 m, crescendo) e quase
  transparente (5%). É ela que dá a sensação de poeira passando pelo corpo, e não só rente ao chão.
- **Véu de areia até longe** (no `lighting.wgsl`): as partículas só existem a 56 m do jogador. Além
  disso, a areia soprada é um véu calculado por pixel sobre o chão, com as mesmas fitas e rajadas e
  iluminado como as partículas. A espessura cresce quanto mais rasante é o olhar, então ele aparece
  nas encostas distantes e junto às cristas, e some aos pés. Fitas mais finas que um pixel viram a
  média, para não cintilar; some entre 250 e 600 m, onde a poeira do ar assume.
- **Areia molhada não voa**: nada é levantado a menos de 40 cm acima da água de um oásis, os grãos
  passam por cima do lago e os que caem nele somem.
- **Cristas**: ao passar da crista o chão some debaixo dos grãos, que seguem no vento e caem na
  face de deslizamento; na sombra de vento junto ao chão eles assentam. A pluma nasce da física,
  sem emissor especial.
- **Desenho como névoa, não como riscos**: cada partícula é uma nuvem achatada (1,1 m ao longo do
  vento, 18 cm de altura) com borda macia, rasgada em fiapos por um ruído que anda com o vento, e
  que se espalha e afina com a idade. Sozinha quase não se vê (12% de opacidade); o véu aparece
  onde muitas se sobrepõem, sobretudo olhando rasante. Riscos finos pareciam chuva.
- Iluminada pela luz principal com espalhamento frontal (acende contra o sol), sombreada pelas
  cascatas, dissolvida onde encosta na areia e apagada bem perto do olho, para nenhuma nuvem
  encher a tela. Desenhada sobre a cena iluminada, antes do TAA; não escreve profundidade.
- **Desenhada em meia resolução**: a névoa é macia, então as partículas vão para uma textura com um
  quarto dos pixels e depois são postas sobre a cena (`shaders/particles/composite.wgsl`). Cada pixel
  mistura os quatro texels mais próximos, favorecendo os que foram desenhados contra a mesma
  profundidade que a dele, para a poeira não vazar pela borda do que está na frente; onde não há
  areia o pixel é descartado logo. Sem halo visível nas capturas junto à torre.
- Custo: ~1,1 ms nas partículas com picos de ~2,4 ms (eram ~1,4 a 2,3 ms com picos de ~4,5 ms, quando
  a poeira passa perto da câmera), em 2024x1024; o véu não aparece na medição do lighting pass.

## Pós-processamento

- **TAA**: jitter de Halton (16 amostras) na projeção, reprojeção pela profundidade com a matriz
  do quadro anterior, histórico limitado às cores da vizinhança 3x3 e mistura em faixa comprimida
  para o sol e o brilho dos grãos não piscarem. O vetor de movimento desconta o jitter, então com a
  câmera parada o histórico é lido exatamente no centro do pixel e não borra. Em movimento ele é
  lido com filtro Catmull-Rom (9 amostras), que preserva o detalhe fino.
- **Bloom** em 6 níveis (redução de 13 amostras, ampliação em tenda), somado em 5%. Sem limiar:
  é espalhamento de lente, então vale para a imagem toda.
- **Grão de filme** leve depois do tone mapping, que também elimina as faixas do degradê do céu.
- **Color grading** leve antes da curva ACES: um pouco mais de saturação, sombras puxando para o
  frio e altas luzes para o quente.
- Ainda falta da etapa 10: resolução dinâmica (o orçamento de pixels por preset já existe).

## Jogador

- **Sempre a pé, na altura dos olhos (1,7 m)**. Não existe voo, nem como opção de desenvolvimento:
  a câmera só recebe a posição do `Walker` (`player/controller.ts`), que segue a altura do terreno
  calculada no CPU. Um teste garante que nenhuma entrada tira o jogador do chão.
- **Duas velocidades**: 5 m/s por padrão e 10 m/s com Shift. Começaram em 1,8 e 3,6 e foram
  aumentadas duas vezes a pedido (a primeira para 3 e 6), porque cruzar uma duna de 1 km levava
  tempo demais. 10 m/s é um pique de corrida, o limite para ainda parecer uma pessoa a pé.
- **Andar suave**: a velocidade se aproxima da desejada por suavização exponencial (cerca de 0,2 s
  para arrancar, 0,25 s para parar), a diagonal não é mais rápida, e os olhos seguem o chão com um
  filtro curto que esconde degraus pequenos sem atrasar nas dunas.
- **A areia pesa**: subir reduz o passo conforme a inclinação, descer acelera um pouco, e acima de
  ~27 graus a areia cede e leva o jogador para baixo. Subir uma face de deslizamento é quase
  impossível, como numa duna de verdade.
- **A cabeça se move com o corpo** (`player/animation.ts`): balanço a cada passo (2 cm para o
  lado, 3 cm para cima), inclinação de até ~1,2 grau ao andar de lado, respiração de 4 mm quando
  parado e campo de visão até ~5 graus mais aberto na corrida. Tudo com amortecimento, e tudo
  desligado para quem pede menos movimento (`prefers-reduced-motion`).
- **Um contador de passos, três efeitos**: o mesmo passo balança a cabeça, deixa a pegada e toca
  o som, então os três nunca saem de sincronia.
- **Som procedural** (`audio/soundscape.ts`), sem amostras: vento (ruído filtrado que acompanha
  as rajadas) e passos na areia (estalo curto de ruído, com timbre sorteado a cada passo e mais
  forte na corrida). Começa ao entrar, porque o navegador só libera áudio depois de um gesto.
- **O passeio começa num lugar diferente a cada vez**: `player/spawn.ts` sorteia um ponto num
  disco de 5 km em volta da origem e, a até 1,5 km dele, escolhe o ponto mais alto e pouco
  inclinado que não esteja no terreno de uma estrutura, para a primeira imagem ser o campo de
  dunas visto de cima de uma delas. O limite de 5 km mantém as coordenadas precisas em float32.
  Desde a queda do avião (abaixo), o jogador acorda ao lado do destroço, que fica no trecho
  plano mais próximo desse ponto.
- **Estruturas barram o caminho**: cada uma devolve círculos de colisão; o `Walker` é empurrado
  de volta para a borda do círculo, o que o faz contornar em vez de travar.
- Ainda não há personagem em terceira pessoa (seção 4.7 da spec): a visão é só em primeira pessoa.

### Relógio de pulso

A hora do dia é lida e controlada num relógio analógico no pulso esquerdo, pedido para substituir
a tecla que só adiantava o tempo.

- **Duração do dia**: um ciclo completo leva 30 minutos reais, 20 de claro (do nascer ao pôr do
  sol, hora 0,25 a 0,75: `DAYLIGHT`) e 10 de escuro (`DARKNESS`). O relógio corre em dois ritmos,
  e o sol desce mais rápido sob o horizonte. Como o começo no fim da tarde (0,7) daria só 2
  minutos de claro, o passeio agora começa de manhã cedo (0,3), com 18 minutos de sol pela frente.

- **Controles**: `T` levanta o braço e guarda de volta. Com o relógio à vista, a roda do mouse
  gira os ponteiros (20 minutos de jogo por passo, para frente ou para trás) e o clique pausa o
  ciclo. Uma linha de ajuda aparece embaixo enquanto o braço está levantado.
- **A pausa dura 5 minutos** e o dia volta a correr sozinho; um segundo clique retoma antes. A
  ajuda mostra a contagem. A lógica fica em `atmosphere/clock.ts` (`DayClock`), que também
  suaviza o ajuste: os ponteiros e o sol varrem até a hora nova em vez de pular.
- **O movimento** (`player/left-arm.ts`) não é uma interpolação entre duas poses:
  - O pulso segue uma curva (sai do quadril, vai para frente e entra até o ponto de leitura),
    guiado por duas molas criticamente amortecidas em cascata. Isso dá partida e chegada suaves,
    sem ultrapassar, e continua suave se `T` for apertado no meio do caminho.
  - O cotovelo é resolvido pelos comprimentos dos ossos (ombro fixo, braço de 29 cm, antebraço
    de 26 cm) e abre para fora enquanto o braço sobe, como quem levanta o cotovelo para ver a hora.
  - O pulso só gira o mostrador para os olhos depois que o braço já está a caminho, e a cabeça
    baixa cerca de 11 graus com um pequeno fechamento do campo de visão.
  - Levantado, o braço respira, balança com os passos e fica um pouco para trás quando a visão
    gira rápido.
  - Com `prefers-reduced-motion` o braço ainda sobe (é o único jeito de ver a hora), mas sem o
    movimento da cabeça nem os balanços.
- **A malha é modelada no Blender** (`assets/blender/arm.py`, exportada para
  `public/models/arm.mesh`; ver "Modelos do Blender"). A mão parte da mão realista do pacote
  *Human Base Meshes* do Blender Studio (CC0): espelhada para virar a esquerda, dedos relaxados
  com um esqueleto descartável, subdividida e com dobras nos nós. Manga, pulseira moldada no
  contorno do pulso e caixa do relógio com chanfros são modeladas em volta dela. 36 mil
  vértices, 1,3 MB.
- **Traje de piloto, sem pele à mostra** (pedido do usuário, 23/11/2026) nas duas mãos, a do
  relógio e a da bússola, saídas das mesmas funções (`build_hand`, `build_sleeve` e `build_cuff`
  em `arm.py`): só a pose dos dedos muda (um teste compara as duas e outro falha se algum
  vértice do braço tiver cor de pele).
  - **Luva de voo de couro escuro** (o couro escuro era pedido anterior): engrossa a mão 0,9 mm,
    costura dos lados dos dedos, três nervuras no dorso, vira no pulso e segue como cano fino
    pelo antebraço até dentro da manga. O relógio fica por cima do cano, como os relógios de
    piloto usados sobre a roupa. Gasto mais claro e liso nos nós, pontas, palma e nervuras.
  - **Manga de macacão de voo verde-sálvia**: punho com bainha e forro, fechado logo atrás da
    caixa do relógio por uma aba com ponta arredondada presa num retalho de fecho de contato;
    atrás do punho o tecido é franzido, depois cai em dobras longas e amassa no cotovelo; uma
    costura rebatida corre a manga inteira. Nenhuma dobra entra no braço (um piso no raio).
  - **Os pontos de linha são geometria** (cerca de 360, 6 vértices cada): bainha, as duas
    carreiras da costura, contorno da aba e do retalho e o quadrado em X onde a aba é presa.
    Pintados por vértice ficariam borrados na densidade da malha.
  - A cor é por vértice: tecido desbotado nas cristas das dobras e na borda do punho, mais
    escuro nos vales, com poeira das dunas no que olha para o céu. A trama fina continua vindo
    do shader (`arm.wgsl`, sem mudança). Interpretação minha: "roupa de piloto" = macacão de voo
    militar verde-sálvia; a cor é a constante `SUIT`.
- **O mostrador é desenhado no shader** (`shaders/player/arm.wgsl`) a partir da hora do dia:
  marcas, ponteiro das horas (duas voltas por dia) e dos minutos, e a sombra dos ponteiros
  conforme a direção da luz. Mostrador preto com tinta clara, legível de dia e ao luar.
- **Braço e relógio entram no G-buffer** (`render/arm.pass.ts`) e recebem a mesma luz, sombras
  e névoa da cena. O alfa da normal vale -2 nesses pixels, e o TAA os reprojeta com a matriz do
  braço no quadro anterior: o braço se move com a visão, não com o mundo, e sem isso deixava
  rastro transparente enquanto subia.
- Custo medido na GTX 1650 Mobile, 1280×768: 0,10 ms por quadro com o braço levantado, zero
  com ele guardado (a passada nem é aberta).

### Bússola e relíquias

Pedido: uma bússola que abre com o clique do mouse e aponta para 8 relíquias douradas, perto de
construções ou na areia, em lugares sorteados.

- **Controles**: o clique tira a bússola do bolso e guarda de volta. Com o relógio levantado o
  clique continua pausando o ciclo; a bússola só responde com o relógio guardado. É o mesmo braço
  esquerdo: para trocar de um para o outro ele desce, some da vista e sobe de novo.
- **Para onde aponta**: a ponta dourada da agulha aponta para a relíquia mais próxima ainda não
  encontrada. A agulha vive no mundo, não na mão (`player/compass.ts`): balança em torno do alvo
  antes de parar e mantém a direção quando o jogador gira. Sem relíquias restantes, gira devagar.
- **Coletar** não foi pedido, mas sem isso a agulha ficaria presa na primeira: chegar a 1,8 m de
  uma relíquia a recolhe (dois toques de sino e um aviso com a contagem), e a agulha passa para a
  seguinte. A contagem aparece na linha de ajuda enquanto a bússola está aberta. Nada é salvo: a
  cada carregamento as relíquias são sorteadas de novo.
- **Onde ficam** (`world/relics.ts`, parâmetros em `config/relics.ts`): entre 150 m e 3 km do
  ponto de partida. Até 4 ficam em construções sorteadas dentro desse raio, uma por construção:
  diante da porta da torre, junto à fogueira do acampamento, junto ao poço da vila. As outras
  ficam em pontos sorteados de areia aberta, fora das faces de deslizamento e a pelo menos 300 m
  umas das outras. Caverna e oásis não contam como construção. Um teste monta os locais com os
  modelos reais e garante que nenhuma relíquia cai dentro de uma parede.
- **Fim da caminhada** (pedido em 02/12/2026: ao achar as 8, um clarão na tela, como um novo
  desmaio, e a volta ao menu). Tempos em `config/fainting.ts`, curva em `player/fainting.ts`:
  1,5 s para o aviso da última relíquia; depois a visão dobra, desfoca e estoura (os mesmos
  efeitos do despertar no `tonemap`), o som abafa e o zumbido volta; aos 3,5 s os joelhos cedem
  (a cabeça desce 0,6 m e inclina, o jogador perde o controle); aos 5 s a tela está toda branca
  e aos 6,5 s a caminhada acaba. O branco é um elemento da página (`ui/flash.ts`), não do
  shader: ele cobre a troca. O `main.ts` destrói o app e o device, monta uma caminhada nova
  (outro ponto de partida, outras relíquias) e o branco se desfaz em 2,5 s sobre a tela de
  início. Com `prefers-reduced-motion` só vem o branco. A demora antes do desmaio, a queda da
  cabeça e os tempos são leitura minha. Em desenvolvimento, `?found=7&relic=7&near=1` começa a
  um passo da última.
- **Modelos** (`assets/blender/relics.py`): cálice, gato sentado num pedestal, escaravelho e
  coroa, de 3,2 a 3,8 mil triângulos e 63 a 87 KB cada. São desenhados 1,4 vez maiores que o
  modelado (um cálice de 27 cm sumia nas dunas), afundados alguns centímetros e inclinados.
  Saem pelo mesmo pass dos animais (`render/wildlife.pass.ts`), com sombra, até 500 m.
- **A mão com a bússola** (`assets/blender/compass.py`, `compass.mesh`, 1,4 MB) é o mesmo braço
  do relógio com a palma para cima, os dedos em concha e uma bússola de bolso de latão de 52 mm
  com tampa. A tampa é modelada fechada e o shader a gira na dobradiça quando a mão chega em
  cima. A rosa e a agulha são desenhadas no shader (`shaders/player/arm.wgsl`), como o mostrador
  do relógio, com a sombra da agulha conforme a luz.
- **Metal**: o G-buffer não tinha canal de metal. O alfa da normal ganhou dois valores (-0,25
  para metal parado, -3 para metal na mão do jogador) e a iluminação trata esses pixels sem
  difuso, com o reflexo da cor do metal e a luz do céu na direção espelhada. Não há reflexo
  nítido da cena: o ouro é um espelho fosco.
- Custo medido na GTX 1650 Mobile, Alto, 2024×1024: com a bússola guardada nada mensurável
  (iluminação 4,13 → 4,15 ms, animais e relíquias 0,22 → 0,23 ms); com ela na mão, 0,2 ms.

### Queda do avião e despertar

O passeio começa com o jogador acordando ao lado de um monomotor destruído, pedido para dar um
início à caminhada: tela preta, os olhos se abrem em piscadas e só então o controle é dele.

- **O destroço** (`world/wreck.ts`, modelo `assets/blender/wreck.py`) é um avião leve de asa alta
  que pousou de barriga numa duna: nariz enterrado e amassado, capô de cima arrancado deixando o
  motor à mostra, hélice dobrada, asa direita arrancada pela raiz e caída atrás, asa esquerda com
  a ponta cravada na areia e dobrada, cone de cauda partido, porta do piloto aberta, bagagem e
  pedaços de chapa espalhados, areia amontoada no nariz e nos dois lados do sulco por onde ele veio.
- **Onde ele fica**: o ponto de partida antigo é o topo de uma duna, e uma crista não comporta
  um avião de 14 m (em 60 sorteios o chão saía de um plano em 1,5 m no pior décimo dos casos).
  Agora, a partir desse topo, procura-se em espiral o ponto livre mais próximo em que o chão,
  num raio de 9 m, cabe num plano com folga de 8 cm e inclinação de até 8 graus; quase sempre
  fica a menos de 60 m do topo. O modelo inteiro é inclinado com esse plano e afundado 5 cm.
  Um teste sorteia 40 inícios nas dunas reais e exige o chão a menos de 15 cm do plano em 90%
  deles e a menos de 30 cm em todos.
- **Um modelo só, inclinado inteiro**: as peças soltas saem do mesmo arquivo e seguem o mesmo
  plano. Por isso tudo o que encosta no chão foi modelado enterrado alguns centímetros e os
  montes de areia descem 30 cm abaixo do solo: a folga do terreno não deixa nada no ar.
- **A primeira imagem é composta**: o sobrevivente fica a uns 7 m, na diagonal entre o nariz e a
  asa esquerda, e o destroço é girado para que o sol da hora inicial fique atrás dele e de lado
  (`WRECK.sunAngle`), com a sombra vindo na direção de quem olha.
- **Desenho**: entra nas mesmas passagens das estruturas (G-buffer e sombras), carregado uma vez
  na linha principal antes do primeiro quadro; some do desenho além da distância em que a poeira
  já o esconde. 45 mil triângulos, 1 MB.
- **O despertar** (`player/waking.ts`, tempos em `config/waking.ts`) é uma linha do tempo pura,
  testada: 1,6 s no escuro, duas piscadas (a primeira abre 20%, a segunda 50%), os olhos ficam
  abertos aos 5,1 s, a cabeça sai da areia aos 6 s, senta, e aos 9,6 s o corpo está de pé; aos
  10 s o mouse e o teclado passam ao jogador. A câmera começa deitada de lado a 24 cm do chão.
- **O que os olhos veem** é feito na última passagem (`shaders/post/tonemap.wgsl`), sem passagem
  nem textura nova:
  - *Pálpebras*: uma máscara em forma de amêndoa, com a pálpebra de cima andando mais que a de
    baixo e as bordas bem desfocadas. Fechadas, não são pretas: deixam passar um vermelho escuro
    proporcional à claridade da cena, que só aparece quando a consciência volta.
  - *Fora de foco*: reaproveita a cadeia do bloom, que já guarda a cena borrada em 6 tamanhos; a
    diferença entre dois níveis vizinhos é a cena naquele tamanho. Custa de 2 a 4 leituras de
    textura, só enquanto dura.
  - *Visão dupla*: a cena lida duas vezes, afastada 2,2% da largura, e a média das duas.
  - *Ofuscamento*: a cada vez que os olhos abrem o mundo está claro demais e a exposição desce
    em 2,5 s.
  Depois que o jogador está de pé, o shader pula tudo isso.
- **Som**: tudo o que é do deserto passa por um filtro passa-baixa que abre de 220 Hz até o
  normal conforme a audição volta, e um zumbido (dois tons perto de 4,3 kHz) some junto.
- **Menos movimento** (`prefers-reduced-motion`): sem piscadas, sem câmera deitada e sem visão
  dupla; o escuro só se desfaz em 2,5 s com o jogador já de pé.
- **Em desenvolvimento**: `?awake` começa de pé (assim como `?site`, `?relic`, `?snake` e
  `?hold`), e `?wake=4.5` congela o despertar naquele segundo, para capturar um quadro.

### Livro junto à bagagem

Pedido: ao lado das coisas jogadas do jogador, um livro que, ao ser pego, aparece na tela com um
texto; a história ainda vai ser escrita.

- **Modelo**: caderno de bolso de capa dura em couro escuro com elástico, como os diários de bordo
  de pilotos dos anos 40–50 (`assets/blender/book.py` → `public/models/book.mesh`, 15 × 21 cm,
  6,4 mil triângulos). Fica fechado no chão, ao lado da mala aberta, a ~1,6 m de onde o jogador
  acorda (`src/config/book.ts`).
- **Pegar**: a 1,5 m aparece o aviso "E pegar o livro"; E tira o livro da areia e o abre na tela.
  Aberto, o jogador fica parado e E fecha. Depois de pego, E o abre de novo em qualquer lugar.
- **Texto**: `src/content/book.txt` — primeira linha é o título, linha em branco separa
  parágrafos. Ele corre da página esquerda para a direita; texto maior que as duas páginas
  continua em colunas à direita, com rolagem (ainda sem virar páginas).
- **Desenho**: entra no pass dos modelos avulsos como uma relíquia (parado, sem metal), sem
  mudança de shader.

### Controles de toque

Pedido: adaptar o jogo ao celular, que só girava a câmera.

- **Quando aparecem**: só onde o ponteiro principal é o dedo (`pointer: coarse`, o mesmo teste
  que escolhe o preset Baixo). No computador nada muda.
- **Alavanca** no canto esquerdo (`src/ui/touch.ts`, conta em `src/input/stick.ts`): o passo
  acompanha o quanto ela é empurrada; na borda (90% do curso) vira corrida. Zona morta de 15%.
- **Botões** no canto direito: `Relógio`, `Bússola`, `Livro` (só com o livro ao alcance ou já
  pego) e, com o relógio levantado, `−` `+` (um passo de 20 min por toque; segurando, repete a
  cada 120 ms) e `Pausar`/`Retomar`. Eles alimentam o mesmo `Controls` do teclado e do mouse,
  então as regras do jogo são as mesmas.
- **Olhar**: arrastar o dedo em qualquer outro ponto da tela. O giro é calculado pela posição do
  dedo, não por `movementX`, que nem todo navegador preenche no toque. No toque o mouse não é
  capturado (pointer lock), porque a captura bloqueia os dedos.
- **Avisos**: no toque a linha de aviso vai para o topo da tela e perde os nomes de teclas; ficam
  só as notícias (pausa, contagem de relíquias). O livro aberto ganha um botão `Fechar`.
- **Conferido** no Chromium com emulação de celular (toque, deitado e em pé) na GPU: andar,
  correr, olhar com um segundo dedo, relógio, hora, pausa, bússola e livro, sem erros.

## Estruturas

- **Cinco tipos**: torre ancestral em ruínas, acampamento beduíno abandonado (tendas de pelo de
  cabra, poço, fogueira, curral de pedra), afloramento de arenito com caverna, oásis (lago,
  tamareiras, capim e juncos) e vila abandonada de casas de barro.
- **As peças são modeladas no Blender** e o jogo as distribui por código (ver "Modelos do
  Blender"). Cada local sorteia quais peças usa, onde, viradas para onde, em que escala e com que
  tom, então dois acampamentos ou duas vilas nunca saem iguais.
- **Vila abandonada** (`world/builders/village.ts`): 5 a 7 casas em anel solto em volta do poço,
  com a porta virada para ele; um santuário de cúpula ao fundo; do lado para onde a vila olha, o
  portão em arco e os trechos de muro que sobraram; jarros junto de algumas portas. As casas são
  de três modelos (inteira, com anexo e escada externa, em ruína sem teto), com cantos em degraus,
  respiros triangulares sob o teto e pontas de viga saindo da parede, como nas casas de barro da
  Arábia. Um teste confere a planta: nada sobreposto, tudo dentro do chão nivelado.
- **Sempre distantes entre si** (`world/sites.ts`): o mapa é dividido em células de 1800 m e
  cada uma tem exatamente uma estrutura, a no máximo 500 m do centro da célula. Isso garante por
  construção pelo menos 800 m entre duas estruturas e sempre alguma a menos de ~2 km do jogador.
  Um teste confere as duas distâncias.
- **O lugar é escolhido, não só sorteado**: entre 6 pontos da célula fica o de terreno mais
  calmo; o oásis prefere terreno baixo e a torre, alto.
- **O terreno se molda à estrutura**: em volta dela o chão é nivelado e volta às dunas por uma
  faixa de transição; o oásis é escavado em bacia até 3 m, com 1,4 m de água. A mesma regra roda
  no CPU (colisão, posição das malhas) e na GPU (geração do terreno), que lê as estruturas de uma
  tabela por célula enviada pelo CPU, para os dois lados nunca discordarem.
- **Malhas** (`world/mesh.ts`, `world/builders/`): triângulos em espaço de mundo com cor,
  rugosidade, balanço ao vento e luz por vértice. Cada modelo é copiado para a malha do local já
  na posição final (`MeshBuilder.place`), então o desenho continua sendo um buffer por local, sem
  instâncias nem mudança nos shaders. A mesma estrutura e a mesma semente geram sempre a mesma
  malha. Entram no G-buffer e nas 4 cascatas de sombra.
- **Carregadas por distância** (`world/structures.ts`): construída ao chegar à distância de
  desenho (2,7 km, onde a poeira ainda a esconde por inteiro), liberada
  a 2,8 km.
- **Construídas num Web Worker** (`world/builders/worker.ts`): montar um local leva dezenas de
  milissegundos, o que travaria a caminhada por vários quadros a cada estrutura que entra no
  alcance. O worker baixa os modelos uma vez ao iniciar. Os construtores são código puro, sem DOM
  nem GPU, e os testes de unidade os chamam direto com os modelos lidos do disco.
- **O lago não é um círculo**: a distância ao centro do oásis é esticada conforme a direção (2 e
  5 lóbulos, com fase tirada da posição), então cada lago tem um contorno próprio. A mesma conta
  roda no CPU e na GPU.
- **A caverna tem boca de verdade**: o afloramento é um volume de arenito do qual se escava a
  passagem (cortes booleanos), com camadas em degraus como rocha sedimentar. Dá para entrar uns
  10 m; a colisão segue as paredes.
- **A torre é feita pedra por pedra**: 30 fiadas de 50 cm, cada pedra com chanfro, tom e
  desalinho próprios; porta com verga, seteiras, pedras faltando, o topo desabado de um lado e os
  blocos caídos em volta e dentro. Por trás das pedras fica o enchimento escuro, visto pelas frestas.
- **Tendas com pano simulado**: o pano é preso nos mastros e no chão e deixado assentar com o
  simulador de tecido do Blender, por isso cai em barrigas entre os mastros. A segunda tenda tem
  mastros tortos e o teto meio arriado.
- **Colisão tirada da própria malha**: na exportação, tudo o que o modelo tem entre 35 cm e 1,7 m
  de altura vira círculos numa grade de 35 cm. Portas, a boca da caverna e a porta da torre ficam
  abertas sem nenhum ajuste à mão, e dá para entrar nas casas.
- **A água não é malha** (`lighting.wgsl`, `shaders/common/pool.wgsl`): tudo o que está abaixo do
  nível da água, dentro do contorno da bacia, é visto através dela. O lighting pass acha o ponto
  em que o raio de visão cruza a superfície e monta a cor em duas partes:
  - **Fundo**: a areia (e os juncos, pedras e pegadas) iluminada como sempre, escurecida e tingida
    pela coluna d'água que a luz atravessa na descida e na volta. Raso é transparente; no meio do
    lago fica verde-escuro. As ondulações deslocam o ponto do fundo que se vê (refração) e
    concentram a luz em linhas claras (cáusticas), mais fortes a um ou dois palmos de fundura.
  - **Espelho**: por Fresnel, quase nada olhando para baixo e quase tudo olhando rasante. Reflete o
    céu e, onde a imagem mostra, o que está em volta: o raio refletido é seguido na tela (32
    passos até 400 m, mais 5 de refino) e a cor vem do quadro anterior, já antialiasado. Fora da
    tela, o reflexo volta a ser só o céu.
  - O sol e a lua brilham nas ondulações (GGX), limitados ao brilho do próprio disco refletido.
  - Ondulação puxada pelo vento, em duas escalas, com cristas atravessadas ao vento. As rajadas
    encrespam o lago em manchas que o atravessam; entre elas a água fica lisa e o reflexo, nítido.
  - Motivo de não ser malha: uma malha opaca no G-buffer esconde o fundo. Assim não há passe
    extra nem cópia da imagem, e a margem sai macia porque a água afina até zero.
  - Custo: com o lago enchendo a tela o lighting pass vai de ~1,4 ms para 3,3 a 4 ms (GTX 1650
    Mobile, 1280x768, preset Alto); longe de um oásis não custa nada.
- **Dois lagos por vez**: o quadro leva os dois oásis carregados mais próximos; os demais ficam a
  mais de 800 m e aparecem secos até virarem um dos dois.
- **Anéis ao pisar na água** (`world/wake.ts`): cada passo dentro do lago solta um anel que se
  espalha a 0,55 m/s e some em 7 s. Valem os 4 passos mais recentes.
- A areia em volta fica molhada (mais escura e lisa) perto da linha d'água, e toda ela sob a água.
- **Atalho de desenvolvimento**: `?site=tower|camp|cave|oasis` na URL começa a 45 m da estrutura
  mais próxima daquele tipo, olhando para ela. Só existe em `npm run dev`.

## Modelos do Blender

- **Por que sair do "tudo por código"**: pedido do usuário, para ganhar qualidade nas estruturas e
  na mão. O terreno, o céu, a areia, a água e as partículas continuam procedurais.
- **Os modelos são scripts** (`assets/blender/*.py`), não arquivos editados à mão: cada peça é
  construída com as ferramentas do Blender (união por voxel, cortes booleanos, chanfro, subdivisão,
  simulação de tecido, redução de triângulos) e sai igual toda vez. `build_all.py` refaz tudo e
  grava `assets/blender/dunas.blend`, com as peças lado a lado para abrir e olhar:
  `blender --background --python assets/blender/build_all.py`.
- **Sem texturas**: a aparência vai nos vértices (cor, rugosidade, balanço ao vento e oclusão
  calculada por raios na exportação), como já era nas malhas geradas por código. O grão fino
  continua vindo do ruído de detalhe no shader. Motivo: não exigiu carregador de imagens, UVs nem
  mudança nos shaders. Limite: manchas e detalhes de cor só existem na escala dos vértices.
- **Formato próprio** (`public/models/*.mesh`, lido por `world/prefab.ts`): cabeçalho JSON
  (contagens, círculos de colisão e extras, como o mostrador do relógio) e vértices de 24 bytes
  (posição, normal em 3 bytes, cor, rugosidade, balanço, luz). Motivo: é o que o jogo desenha;
  um carregador de glTF traria um formato inteiro para usar uma fração dele.
- **Paredes de barro**: caixas unidas por voxel num volume só, recortes booleanos para portas,
  janelas, respiros e para os pedaços que o tempo levou, nova união, erosão por ruído e redução a
  ~8% dos triângulos. As vigas só ficam onde as duas paredes que as seguram ainda existem.
- **Peso**: 33 modelos, 9,6 MB sem compressão (o braço 1,3 MB, a mão com a bússola 1,4 MB, o avião 1,0 MB, as duas montanhas 0,8 MB cada, a torre
  0,6 MB, casas 0,2 a 0,4 MB; a cobra e a águia menos de 0,1 MB cada).
  É o maior item do build; servidores comprimem esse tipo de arquivo em trânsito.
- **Licença**: a mão vem do pacote *Human Base Meshes* do Blender Studio, domínio público (CC0).
  Só a mão foi copiada para o projeto (`assets/blender/vendor/realistic_hand.blend`). Todo o
  resto foi modelado para o jogo.
- **Blender sem janela**: os scripts rodam com `blender --background`. Na sessão em que foram
  escritos, o Blender aberto do usuário caiu ao trocar objetos enquanto a lista era percorrida
  (corrigido em `common.py`); em segundo plano o erro não derruba nada de ninguém.

## Animais, montanhas e nuvens

- **Cobras** (`wildlife/snakes.ts`, modelo `assets/blender/wildlife.py`): de tempos em tempos (5 a
  14 s) uma atravessa a areia à frente do jogador, de fora da vista até fora da vista (36 m para
  cada lado), a 3,4 m/s, passando a 2 a 6 m. O modelo é reto (4,6 mil triângulos); o shader o dobra
  por uma curva de 32 pontos calculada na CPU sobre a altura do terreno. As ondas ficam paradas
  na areia e o corpo corre por elas, como numa cobra de verdade. Nunca cruza um sítio (lago,
  acampamento). As escamas são desenhadas no shader e somem com a distância.
- **Tamanho da cobra**: 1,7 m, com o modelo ampliado. Com 1,25 m e 3 cm de espessura ela tinha
  um pixel de largura a 5 m e passava despercebida.
- **Águias** (`wildlife/eagles.ts`): planam em círculos, até 3 por coluna de ar quente, uma coluna
  por célula de 600 m (80% das células), 25 a 120 m acima do chão mais alto sob o círculo. Posição
  é função pura do tempo e da seed. Inclinam na curva (o ângulo que a curva pede) e batem as asas
  em rajadas de 4 batidas a cada 14 a 34 s. O modelo tem as asas retas (4 mil triângulos); o shader
  dobra no ombro e no pulso. As 8 mais próximas são desenhadas.
- **Sombras**: cobras e águias entram nas cascatas (`render/wildlife.pass.ts` desenha depois do
  pass de sombras, nas mesmas texturas).
- **TAA**: o que se move sozinho é marcado com -1 no alfa da normal e guarda só 40% do histórico,
  para não deixar rastro; não há buffer de velocidade.
- **Montanhas** (`world/mountains.ts`, modelos `assets/blender/mountains.py`): 5 cordilheiras em
  volta do horizonte, a 12,5 a 15,5 km, a partir de 2 modelos (34 mil triângulos cada, relevo com
  erosão por área de drenagem, oclusão cozida nos vértices). **Ficam sempre à mesma distância do
  jogador**: o mundo é infinito e ninguém caminha 13 km; assim não precisam de colisão nem de
  encaixe no terreno. A névoa de poeira esconde o pé e deixa os cumes. Sem sombra própria além da
  oclusão cozida (estão além das cascatas).
- **Nuvens** (`shaders/sky/clouds.wgsl`, parâmetros em `config/clouds.ts`): procedurais, não
  modeladas no Blender, porque nuvem em malha não fica realista. Uma camada de cúmulos de 2,1 a
  3,1 km, com base plana e topo encaroçado, percorrida em 8 amostras por pixel de céu; luz do sol
  ou da lua já filtrada pela atmosfera (ficam rosadas no pôr do sol), do céu e da areia embaixo.
  Somem perto do horizonte, onde a poeira as esconderia. Projetam sombra no chão (some com o sol
  baixo) e escondem o sol, a lua e as estrelas. Derivam com o vento.
- **Custo medido** (GTX 1650 Mobile, Alto, 2024x1024): o pass de iluminação foi de 3,1 para 4,3 ms
  com as nuvens e a sombra delas; o pass dos animais e montanhas custa 0,2 ms.
- **Atalhos de desenvolvimento**: `?snake` começa com uma cobra prestes a cruzar; o painel ganhou
  o campo "inclinação" para olhar para o céu.

## Distância de desenho e poeira no ar

- **O chão é desenhado até 11 km** (`config/world.ts › DRAW_DISTANCE`), o alcance de 8 níveis de
  clipmap. Antes eram 2,7 km, fechados por uma parede de poeira pintada num anel em volta da
  câmera: ela andava junto com o jogador e escondia todas as dunas além da primeira. Parede de
  poeira com frente definida é sinal de tempestade (haboob); a poeira soprada de um dia de vento
  não tem borda (ver `REFERENCIAS.md`).
- **O que fecha a vista é a poeira do próprio modelo de atmosfera**: visibilidade de 7 km no fundo
  dos vales (`DUST.visibility`; pela lei de Koschmieder sobram 2% do contraste nessa distância),
  dentro da faixa que a meteorologia chama de poeira soprada (1 a 10 km). Os vales ficam
  leitosos, as cristas somem uma atrás da outra e as montanhas aparecem por cima da camada, com
  o pé escondido. Como as tabelas do céu usam a mesma poeira, o horizonte e o sol baixo mudam
  junto, sem ajuste à parte.
- **O ar é um volume alinhado à câmera** (`render/air.pass.ts`, `shaders/sky/air.wgsl`): 160x88
  colunas na tela por 64 fatias ao longo da vista, até 20 km (passa das montanhas), com fatias
  finas perto e longas longe. Cada coluna acumula a luz que o ar manda ao olho e o que ele deixa
  passar; o lighting pass lê duas texturas 3D. É o volume de perspectiva aérea de Hillaire (2020)
  com o que a névoa volumétrica acrescenta (Wronski, 2014). Um volume só cobre tudo, do olho às
  montanhas, como em Ghost of Tsushima.
- **Bancos de poeira presos ao mundo**: um ruído levado pelo vento (9 m/s) engrossa a poeira em
  bancos de ~700 m rentes ao chão (resta um terço a 35 m de altura), com até 8 vezes a poeira
  normal no miolo. Eles seguem o relevo, passam por cima das cristas e deixam de ser calculados
  além de 4 km, onde já não se distinguem.
- **Sombra dentro da poeira**: cada fatia consulta as cascatas de sombra e a sombra das nuvens.
  Com o sol baixo, a poeira do vale à sombra de uma duna fica escura e a de cima, acesa.
- **Colunas que entram numa duna**: a coluna é mais larga que um pixel, então os pixels vizinhos
  que olham por cima da crista leem as mesmas amostras. Dentro da areia a amostra conta como ar
  aberto (iluminado e sem banco); sem isso as cristas ganhariam uma franja escura.
- **O fim do chão não aparece**: no último quinto da distância o chão dá lugar ao céu que está
  atrás dele (a mesma tabela sky-view). A poeira já tirou quase todo o contraste ali, então a
  troca só é notada nas dunas mais altas, que somem aos poucos em vez de surgir de uma vez.
- **Sombras e estruturas param em 2,7 km** (`DETAIL_DISTANCE`). Num teste com as duas até 11 km
  (1280x768) as sombras foram a 9,2 ms e o G-buffer a 5,1 ms: a área com estruturas cresce 16
  vezes. As estruturas surgem aos poucos entre 2,6 e 2,2 km (pixels sorteados a cada quadro, que
  o TAA funde) em vez de aparecer de uma vez.
- **Níveis grossos desenhados como anel** (`world/clipmap.ts`): cada nível redesenhava o miolo que
  o nível mais fino já cobre, para descartá-lo no fragment shader. Sem esse miolo na lista de
  índices, 8 níveis custam o que 6 custavam (com o miolo: sombras 2,19 ms e G-buffer 2,21 ms; sem
  ele: 1,69 e 1,84 ms).
- **Custo medido** (GTX 1650 Mobile, Alto, 2024x1024, média de 4 direções, 16h48, antes de o
  avião entrar na cena): sombras 1,64 → 1,71 ms, G-buffer 1,92 → 1,86 ms, iluminação 4,03 →
  4,30 ms e o volume de ar, que é novo, 0,32 ms. Soma: +0,6 ms. A iluminação subiu porque há mais
  chão para iluminar e as nuvens baixas, que a parede tapava, voltaram a ser calculadas; ler o
  volume não custa nada mensurável. As texturas do terreno voltaram de 72 para 96 MB e o volume
  ocupa 14 MB.
- **Tentado e desfeito**: sombra com uma leitura só além de 2,7 km (sem ganho medido).

## Presets e tela inicial

- **Tela inicial sobre a cena viva** (`ui/start.ts`): o deserto já está renderizando atrás do
  título, com a câmera girando devagar, e a troca de preset aparece na hora. A câmera só
  responde ao jogador depois de "Entrar", que também captura o mouse.
- **Interface mínima**: só título, "Entrar", link do GitHub, qualidade gráfica, a chave de FPS e
  uma linha de controles, num canto escurecido; o resto da tela é a cena. O painel `lil-gui`
  (só em dev) começa recolhido.
- **FPS opcional**: o painel de quadros por segundo e tempo de GPU por pass (este só com
  `timestamp-query`) agora existe também em produção, desligado por padrão. Liga pela chave na
  tela inicial ou pela tecla F dentro da cena; a escolha fica no `localStorage` (`dunas.stats`).
  O texto é atualizado mesmo escondido, então scripts de captura podem lê-lo em `.profiler`.
- **Presets** (`config/presets.ts`) controlam só o que existe hoje e pesa no profiler:

  | Preset | Imagem (orçamento de pixels) | Cascata de sombra | GTAO | Volume de ar (colunas) | Nuvens |
  |---|---|---|---|---|---|
  | Baixo | 540p | 1024 px | desligado | 80x48 | meia resolução |
  | Médio | 720p | 2048 px | desligado | 120x68 | meia resolução |
  | Alto | 1080p | 2048 px | desligado | 160x88 | por pixel |
  | Ultra | nativa (até 2x) | 4096 px | ligado | 160x88 | por pixel |

- **Nuvens em meia resolução no Baixo e no Médio** (`fs_clouds` em `post/lighting.wgsl`): a marcha
  das nuvens é a parte cara do céu e vai para uma textura com um quarto dos pixels antes do
  lighting, que a lê meio texel deslocado numa direção que muda por pixel e por quadro (o TAA
  precisa desse ruído por pixel para alisar a borda). No Médio o lighting caiu de 1,86 para
  1,44 ms (1239x744); no Alto cairia ~0,9 ms, mas a borda das nuvens fica um pouco serrilhada
  lado a lado, então Alto e Ultra continuam por pixel (decisão do usuário, 2026-12-02).
- As estrelas só são calculadas à noite (o teste é o mesmo em toda a tela) e a normal geométrica
  do lighting reconstrói os vizinhos sem a matriz inteira: ~0,07 ms a menos, sem mudança visual.

- O volume de ar não fica mais barato com menos pixels, então os presets baixos usam menos
  colunas (sempre 64 fatias). Na GTX 1650 Mobile: 0,18 ms no Baixo e 0,32 ms no Alto. Com menos
  colunas a sombra dentro da poeira fica mais borrada.

- O GTAO ficou só no Ultra: nas dunas lisas ele não muda a imagem e custava ~1,5 ms em 768p
  (mais em 1080p). Volta para Médio e Alto quando houver vegetação, personagem ou pegadas.
- **Resolução por orçamento de pixels**, não por escala fixa: a janela é renderizada na razão do
  monitor até o limite de pixels do preset. Assim o custo é o mesmo num monitor 1080p, numa tela
  HiDPI ou num celular em pé, e o navegador amplia o canvas.
- **Troca ao vivo, sem recriar o app**: o preset viaja no `FrameContext`. O canvas se ajusta no
  próximo quadro, o mapa de sombras é recriado quando a resolução muda, o volume de ar quando o
  número de colunas muda, e o pass de AO passa a só limpar a textura (branco) quando está desligado.
- **Detecção inicial** pelo que o adaptador informa: renderização por software ou tela de toque
  começam no Baixo; NVIDIA, AMD e Apple no Alto; Intel e desconhecidos no Médio. Ultra nunca é
  escolhido sozinho. A escolha do usuário fica no `localStorage` e vale nas próximas visitas.
- Medido numa GTX 1650 Mobile, janela de 2024x1024 (soma dos passes): Baixo 5,1 ms, Alto 17,9 ms,
  Ultra 22,6 ms.

## Benchmark e relatório da GPU

Para comparar GPUs, navegadores e backends (e ter números para o artigo), a mesma cena precisa
sair igual em toda execução.

- **`?bench`** (dev e produção): começa acordado, sem tela inicial, com o ponto de partida, as
  relíquias e as cobras sorteados pela seed do mundo (`rng(WORLD.seed)` no lugar de
  `Math.random`), o sol parado em `START_TIME_OF_DAY` e o painel de FPS ligado com o progresso.
  Depois de 3 s de aquecimento (pipelines compilando, terreno chegando) a câmera dá uma volta
  completa no lugar em 20 s (`config/bench.ts`). No fim aparece um painel com o JSON e o link
  "Baixar JSON"; a mesma linha sai no console como `dunas-bench {...}` para scripts.
- O relatório traz data, user agent, preset, tamanho do canvas, seed, o adaptador (abaixo),
  quadros, fps, tempo entre quadros (média, p50, p95) e, com `timestamp-query`, o tempo de GPU
  total e por pass. Percentis pelo método do posto mais próximo (`bench/stats.ts`). Cada leitura
  de GPU entra uma vez só (`Profiler.readings`), não a cada quadro em que ela continua na tela.
- **`?gpuinfo`**: painel com vendor, arquitetura, `isFallbackAdapter`, features em ordem
  alfabética e todos os limits do adaptador (`bench/adapter.ts`). Os limits são os do adaptador,
  não os do device (que pede os padrões).
- **`?preset=low|medium|high|ultra`** escolhe a qualidade só nesta visita (não grava).
- **`?neural=march|sky|sky-workgroup`** (dev e produção): recalcula a tabela sky-view em todo
  quadro e mede o passo como `skyview`; `march` usa a marcha original, `sky` uma rede neural
  treinada nela e `sky-workgroup` a mesma rede lendo os pesos da memória de workgroup
  (`docs/PLANO-REDE-NEURAL.md`). Sem a flag o céu só é recalculado quando o sol anda ~0,26° ou a
  câmera muda 4 m, então o `?bench` (sol parado) não o mede. Na GTX 1650 o recálculo custa
  0,111 ms com a marcha e 0,461 ms com a rede (ver "Experimento: rede neural no céu").
- O tempo entre quadros inclui CPU e vsync: para custo de GPU use `gpuMs` e `passes`. Sem
  `timestamp-query` (ver `features` no relatório) só o tempo entre quadros vale.
- Compare sempre com o mesmo tamanho de janela: a resolução muda o custo de `gbuffer` e
  `lighting` em até 2x.
- Repetição medida (GTX 1650 Mobile, Chromium headless com Vulkan, 1280x768, Alto): duas
  execuções deram GPU total de 8,98 e 8,99 ms, com cada pass a até 0,05 ms entre uma e outra.

## Experimento: rede neural no céu

Uma rede neural pequena (MLP) treinada em PyTorch troca a marcha de raios da tabela sky-view,
executada à mão em WGSL, sem biblioteca de ML no navegador. Plano, decisões e todos os números em
`docs/PLANO-REDE-NEURAL.md`; figuras em `docs/rede-neural/`.

- **Só com `?neural=sky` ou `sky-workgroup`.** Sem a flag o céu continua sendo a marcha, o
  pipeline da rede nem é compilado e os pesos nem são baixados: o `main.ts` chama `loadSkyMlp()`,
  que importa o JSON dinamicamente, antes de criar o `App`. Num chunk à parte, eles somam 21,5 KB
  gzip só para quem usa a flag; o bundle principal fica em 100,4 KB gzip.
- **A rede:** as 4 entradas (altitude, altura da visada, altura da luz, cosseno entre as duas)
  viram 28 com senos e cossenos em 3 oitavas, passam por 3 camadas de 32 com ReLU e saem como
  log A, log B e log C (RGB cada). O shader monta `fase_Rayleigh(cos) × A + fase_Mie(cos) × B + C`,
  a mesma soma que a marcha faz, com as fases exatas de `atmosphere.wgsl`: o halo do sol não é
  trabalho da rede. 3.337 parâmetros num `var<uniform> array<vec4f, 835>` (13,4 KB).
- **Precisão:** erro relativo de luminância de 0,79% de média e 2,25% de p95 numa grade fixa fora
  do treino (4 altitudes × 9 elevações do sol). A meta era 1% e 3%.
- **Custo (GTX 1650, NVK):** 0,461 ms por recálculo contra 0,111 ms da marcha, 4,1 vezes mais.
  Em jogo normal o céu só é recalculado a cada 1,7 a 4 s.
- **Pesos no uniform, não na memória de workgroup.** Copiar os pesos para `var<workgroup>`
  (`?neural=sky-workgroup`) deixou a rede 1,8 vez mais lenta (0,831 ms). Todas as threads leem o
  mesmo peso ao mesmo tempo, e esse padrão o cache de constantes do uniform já atende. O braço
  fica para o artigo.
- **Pesos velhos:** o JSON guarda a impressão digital dos shaders do céu. Se `atmosphere.wgsl`, a
  poeira ou os passes de transmitância, multiscatter e sky-view mudarem, um teste falha pedindo
  novo treino: `neural.html?dataset` gera os dados de novo e
  `python training/sky_mlp.py ~/.local/share/dunas-ml src/neural/sky-mlp.json` treina (~7 min no
  CPU).
- **Laboratório** (`neural.html`, só em dev): `?dataset` gera as tabelas de treino, `?parity`
  compara os dois braços da rede na GPU com o forward em TS (pior diferença 1,17e-3 em ambos) e
  `?grid` mede o erro na grade fixa e exporta as tabelas para `training/figures.py`.

## Pendências conhecidas

- O despertar foi conferido em quadros parados (renderizador por software) e sem erros na GPU;
  o movimento contínuo não foi visto numa janela de navegador, e o som (abafado, zumbido) não
  foi ouvido.
- A cutscene do despertar não pode ser pulada, e se repete se o dispositivo gráfico for perdido.
- Ao levantar não aparece o corpo do jogador (mãos, pernas): só a câmera se move.
- O avião não tem matrícula nem textura, não solta fumaça e o vidro quebrado é só a falta dele.
  O sulco por onde ele veio é areia amontoada dos dois lados: o terreno não é escavado.
- O desfoque do despertar vem de níveis do bloom ampliados com filtro bilinear: em telas grandes
  pode mostrar a grade do nível mais grosso.

- Bússola e relíquias foram conferidas em imagens paradas e num roteiro automático (clique, relógio,
  coleta) na GPU; o balanço da agulha e a abertura da tampa não foram vistos numa janela de navegador.
- As relíquias encontradas não são salvas e não há tela de fim ao achar as 8.
- A mão com a bússola repete a malha inteira do braço (1,4 MB a mais no download).
- De perto as relíquias são simples: a gravura do cálice e a coleira do gato são grosseiras.
- As nuvens custam ~0,9 ms no Alto e no Ultra (2024x1024), acima do orçamento de atmosfera. No
  Baixo e no Médio elas são marchadas em meia resolução (ver "Presets e tela inicial"); no Alto e
  no Ultra continuam por pixel, porque em meia resolução a borda delas fica um pouco serrilhada.
- Cobras e águias foram conferidas em imagens paradas (renderizador por software) e sem erros na
  GPU; o movimento não foi visto numa janela de navegador.
- A cobra não deixa rastro na areia e não reage ao jogador; as águias voam também à noite.
- De perto os modelos são simples: a cabeça da cobra e a da águia só se sustentam a alguns metros.
- As partículas de areia não recebem a sombra das nuvens.
- O preset Baixo não foi medido numa GPU integrada. Se não chegar a 30 fps, os próximos
  controles são a densidade da malha do terreno e o número de cascatas.
- Os presets ainda não controlam cascatas nem alcance do LOD (seção 6 da spec): a distância de
  desenho é uma só, fixa na compilação dos shaders.
- Depois de entrar, só dá para trocar o preset recarregando a página.
- Os controles de toque não foram testados num celular de verdade, só na emulação do Chromium.
  No toque não há botão para o contador de FPS (só a chave da tela inicial), a página não entra
  em tela cheia e não pede o aparelho deitado.
- A pele do braço não tem espalhamento de luz e o braço não projeta sombra no chão.
- A mão é "realista" na forma e na cor por vértice, não em textura: não há poros, pelos nem mapa
  de normais, e os dedos não se mexem.
- Os modelos do Blender não têm níveis de detalhe: de longe desenham os mesmos triângulos, e o
  preset não muda isso.
- A porta das casas é fixa (entreaberta ou caída); os interiores estão vazios.

- Transmissão de luz nas cristas (seção 4.2) não foi feita: a areia só deixa passar luz por
  milímetros, o que fica abaixo de um pixel a qualquer distância. O brilho das cristas contra o
  sol vem na verdade da areia soprada, que é da etapa 9.
- O pé das faces de deslizamento (quina côncava) ainda não é arredondado como a crista e pode
  serrilhar de leve; arredondá-lo sem mudar a altura das dunas distantes pede outra abordagem.
- A lua é sempre cheia.
- As plumas de areia das cristas só existem perto do jogador; ao longe há o véu rente ao chão,
  que engrossa nas cristas, mas não a pluma que se solta delas.
- As palmeiras e as tendas ainda balançam com uma onda própria, não com as rajadas da areia.
- A sombra dentro da poeira só existe onde há cascata de sombra (até uns 3 a 6 km, conforme a
  direção): mais longe as dunas não projetam sombra nem no chão nem no ar. O céu em si não
  mostra essas sombras (não há raios de luz desenhados contra o céu).
- Os bancos de poeira não entram nas tabelas do céu nem no reflexo dos lagos, que usam a poeira média.
- O volume de ar não tem filtro temporal próprio. Foi conferido em imagens paradas e num giro
  pequeno da câmera, sem padrão de blocos; não foi visto em movimento numa janela de navegador.
- O volume de ar nos presets Baixo e Médio não foi medido numa GPU integrada.
- O som não foi ouvido, só executado sem erro: volume e timbre precisam de ajuste de ouvido.
- Não há blur de movimento.
- O reflexo da água só mostra o que está na tela: olhando para baixo, a copa das palmeiras sai
  do quadro e some do reflexo, que volta a ser céu. O reflexo também vem do quadro anterior, com
  um quadro de atraso ao girar a câmera.
- A refração da água é só o deslocamento do fundo pelas ondulações: o fundo não parece mais raso
  do que é, e o que está fora da água não é visto distorcido de dentro dela.
- As folhas das palmeiras são opacas: contra o sol não ficam translúcidas.
- O balanço das folhas não entra nos vetores de movimento do TAA; pode borrar de leve com vento.
- Dá para atravessar o lago andando pelo fundo (1,4 m no ponto mais fundo, olhos a 1,7 m): os
  passos soltam anéis na água, mas o som é o de pisar na areia, não há respingo e a água não
  freia a caminhada.
- A poeira, o véu de areia, a água e os anéis foram conferidos em imagens paradas e sem erros na
  GPU; o movimento (rajadas passando, ondulação, anéis) não foi visto numa janela de navegador.
- As estruturas foram conferidas em imagens paradas e sem erros na GPU; falta vê-las em
  movimento numa janela de navegador.
- O GTAO praticamente não aparece nas dunas lisas; só vai ser exercitado de verdade com
  vegetação, personagem e pegadas.

## Verificação

- Sem engine de testes de GPU: as regras de negócio (ruído/dunas, janela de chunks, seed,
  sol, presets) têm testes de unidade com Vitest; o render foi conferido em Chromium headless.
- Não há API HTTP, então testes de integração de endpoint e collection do Postman não se aplicam.
