# Referências de mercado

O que jogos e motores de referência fazem nos temas em que o Dunas quer parecer real, e o que
foi aproveitado aqui. Pesquisa de 18/11/2026. Boa parte das fontes é secundária (resumos de
palestras, entrevistas, tutoriais): os slides originais não foram lidos, então os detalhes
valem como direção, não como especificação.

## Pegadas e deformação do chão

| Referência | O que fazem | No Dunas |
|---|---|---|
| **Batman: Arkham Origins** (GDC 2014, Colin Barré-Brisebois) | Mapa de altura da deformação numa textura "pingue-pongue": cada quadro acumula as marcas novas e subtrai um pouco, para a neve se refazer. Um blur pequeno suaviza. Em consoles é desenhado com *relief mapping*, que não depende da densidade da malha; no PC, com tessellation. Menos de 1 ms e 2 a 4 MB. | Adotado quase inteiro: mapa de pegadas em duas texturas que se alternam, vento refazendo a areia, leitura por relief mapping no shader da areia (`world/footprints.ts`). |
| **Rise of the Tomb Raider** (GPU Pro 7; SIGGRAPH 2015) | "Deferred snow deformation": a marca é reconstruída no próprio shader da neve, com compute shaders, independente da malha, com depressão **e** elevação em volta. | Adotado: carimbo em compute e a borda de areia empurrada para fora da pegada. |
| **God of War Ragnarök** (entrevista com Paolo Surricchio, 80.lv) | Sistema de neve funda refeito para todo o mundo do jogo. Os detalhes não estavam no trecho lido. | Só confirma a direção: deformação persistente em volta do jogador. |

## Areia

| Referência | O que fazem | No Dunas |
|---|---|---|
| **Journey** (GDC 2013, John Edwards; série de Alan Zucconi) | Camadas: difuso com contraste próprio, normal de grão, realce de borda (rim) em ângulo rasante, "ocean specular" (um especular largo que faz a areia parecer líquida), brilho de grãos raro e muito forte, e ondulações escolhidas pela orientação e inclinação da superfície. Também citam mipmaps afiados e máscara anisotrópica para o brilho não sumir ao longe. | Adotados: brilho de grãos raro e forte, ondulações que dependem da inclinação (lisas nas faces íngremes), difuso próprio para areia (Oren-Nayar). **Não adotados**: rim e ocean specular. São escolhas de estilo do Journey; numa cena que busca foto, deixam a areia com cara de seda. |

## Distância de visão

A parte de poeira e alcance é de 23/11/2026 e veio dos slides e artigos originais, salvo a
primeira e a última linha da tabela.

| Referência | O que fazem | No Dunas |
|---|---|---|
| **"Fake it 'til you make it"** (Game Developer, jogos mobile) | Em vez de desenhar longe: silhuetas simples dos marcos altos, pintadas na cor da névoa, com o corte da geometria caindo dentro da névoa. | Adotado como princípio: o fim do chão cai dentro da poeira, que também esconde os níveis grossos do terreno e o alcance das sombras. |
| **Red Dead Redemption 2** (SIGGRAPH 2019, Fabian Bauer) | Volume de 160x88x64 células só até 160 m; daí em diante, ray marching a meia resolução. A névoa desigual vem de um mapa 2D no espaço do mundo (ruído + clima), e a sombra do terreno de um mapa próprio de 128². | Adotados o tamanho do volume e a densidade desigual presa ao mundo. Não adotado o ray marching separado: aqui um volume só cobre tudo. |
| **Ghost of Tsushima** (SIGGRAPH 2021, Jasmin Patry) | Um único volume de 128x64x64 cobre de 10 cm a 100 km, com fatias que crescem 20% cada, e só densidades analíticas. Cerca de 0,5 ms no PS4. | Adotado: um volume só, do olho às montanhas (160x88x64 até 20 km). |
| **Assassin's Creed IV** (SIGGRAPH 2014, Bartłomiej Wronski) | Névoa volumétrica em 160x90x64: densidade = uma oitava de ruído animada pelo vento vezes uma queda exponencial com a altura. | Adotado para os bancos de poeira, aqui rentes ao chão, e para a sombra das dunas dentro dela. |
| **Hillaire** (EGSR 2020) | Volume de perspectiva aérea de 32³ lido no shading, em vez de marchar em cada pixel. | Adotado: o lighting pass lê o volume; o céu continua na tabela sky-view. |
| **CryEngine 2** (SIGGRAPH 2006, Carsten Wenzel) | A cor da névoa é a cor do céu no horizonte naquela direção, então o relevo dissolve no céu. | Adotado no último trecho do chão. |
| **Geometry clipmaps** (Losasso e Hoppe, 2004) | Cada nível dobra o espaçamento, então dobra o alcance com os mesmos vértices. | Adotado: dois níveis a mais levam o chão de 2,7 para 11 km, e os níveis grossos são desenhados como anel. |
| **Meteorologia** (Kok et al. 2012; atlas da WMO; Dubovik et al. 2002) | Poeira soprada: visibilidade de 1 a 10 km; tempestade: abaixo de 1 km. Visibilidade = 3,912 / extinção (Koschmieder). Parede com frente definida é haboob, de tempestade; a bruma comum não tem borda. A poeira mineral absorve o azul. | A parede de poeira saiu. A densidade vem de uma visibilidade em metros (`DUST.visibility`, 7 km). |
| Mundos abertos em geral (HLOD, impostores) | Trocar objetos distantes por malhas fundidas ou cartões. | Não se aplica ainda: as estruturas só existem até 2,7 km e surgem aos poucos. |

O complemento que nenhuma dessas fontes resolve sozinho é **preencher todas as escalas**: entre
os ripples de 11 cm e as dunas de 1 km não havia nada, e a meia distância o chão ficava liso. Por
isso o terreno ganhou ondas de ~34 m (ver "Terreno" em `DECISIONS.md`).

## Movimento em primeira pessoa

Fontes aqui são tutoriais, plugins e mods (Unity, Unreal, Roblox, Skyrim), não palestras.

| Prática comum | No Dunas |
|---|---|
| Balanço da câmera dirigido pelo movimento e sincronizado com os passos (e com o som deles). | Adotado: o mesmo contador de passos move a cabeça, deixa a pegada e toca o som. |
| Voltar ao centro com suavidade em vez de parar seco. | Adotado: aceleração e parada exponenciais, inclinação e campo de visão com amortecimento. |
| Inclinação e deriva por mola nos movimentos laterais. | Adotado: até ~1,2 grau de inclinação ao andar de lado. |
| Respiração ou balanço muito lento quando parado. | Adotado: 4 mm, uma respiração a cada 4 s. |
| Campo de visão mais aberto ao correr; blur em giros rápidos. | Adotado o primeiro (até ~5 graus). O blur de movimento não foi feito. |
| Avisos de enjoo: sempre oferecer versão sem balanço. | Adotado: tudo isso desliga com `prefers-reduced-motion`. |

## Abrir os olhos (início do passeio)

Pesquisa de 23/11/2026. As fontes são fóruns, páginas de ferramentas e resenhas: descrevem o
efeito, não o código, então valem como direção.

| Referência | O que fazem | No Dunas |
|---|---|---|
| Fóruns da Unreal ("Waking up effect in first person", "Eyes closing/opening post processing material") | Vinheta própria num material de pós-processamento, com a intensidade amarrada ao desfoque da profundidade de campo. Quem tentou com degradês retos pediu uma borda curva, "em forma de olho". | Adotado: máscara em amêndoa (mais aberta no meio) e desfoque que acompanha a abertura. |
| EyeOpeningEffect para Unity URP (josephy5) e "Eye Blink Effect" (Asset Store) | Pálpebra que não é preta: tom avermelhado da luz atravessando a pele; a visão borra durante a piscada. | Adotado: vermelho escuro proporcional à claridade da cena, e foco que só chega depois da última piscada. |
| Tutoriais de edição de vídeo (transição de piscada) | Manter a pálpebra escura e fora de foco, para a atenção ficar na cena atrás; ajustar à situação (acordar sob sol forte pede claridade estourada). | Adotado: bordas largas e desfocadas, e ofuscamento a cada abertura dos olhos. |
| Jogos que começam com o personagem voltando a si (BioShock, The Forest, Uncharted 2, Alone in the Dark de 2008, que faz o jogador piscar para limpar a visão) | Tela preta, som abafado, visão que vai e volta, e o controle entregue aos poucos. As resenhas lidas não descrevem a técnica. | Adotado como roteiro: escuro, duas piscadas, foco, levantar. O controle só é entregue no fim, de uma vez. |
| Relatos de acidentes com monomotores no deserto (NTSB, imprensa local) | Nariz cravado na terra, hélice dobrada, asas amassadas e pedaços espalhados; em pouso forçado em solo mole o trem do nariz afunda e o avião capota ou para de nariz. | Base do modelo: nariz enterrado, hélice dobrada, trem arrancado, asa partida. |

O que nenhuma fonte dava e foi escolha daqui: tirar o desfoque da cadeia do bloom (custo quase
zero, sem passagem nova) em vez de um desfoque próprio.

## Fontes

- [Sand Rendering in Journey (GDC Vault)](https://gdcvault.com/play/1017742/Sand-Rendering-in)
- [A Journey Into Journey's Sand Shader (Alan Zucconi)](https://www.alanzucconi.com/2019/10/08/journey-sand-shader-1/)
- [Deformable Snow Rendering in Batman: Arkham Origins (GDC Vault)](https://www.gdcvault.com/play/1020177/Deformable-Snow-Rendering-in-Batman)
- [Slides da mesma palestra (SlideShare)](https://www.slideshare.net/colinbb/gdc2014-deformable-snow-rendering-in-batman-arkham-origins)
- [Deferred Snow Deformation in Rise of the Tomb Raider (GPU Pro 7)](https://www.taylorfrancis.com/books/9780429160035/chapters/10.1201/b21261-5)
- [Labs R&D: Rendering Techniques in Rise of the Tomb Raider (SIGGRAPH 2015)](https://history.siggraph.org/learning/labs-rd-rendering-techniques-in-rise-of-the-tomb-raider)
- [Santa Monica sobre o sistema de neve de God of War Ragnarök (80.lv)](https://80.lv/articles/santa-monica-s-senior-programmer-on-how-god-of-war-ragnar-k-s-snow-system-was-made)
- [Fake it 'til you make it: faking extended draw distance in mobile games (Game Developer)](https://gamedeveloper.com/production/fake-it-til-you-make-it-faking-extended-draw-distance-in-mobile-games)
- [Red Dead Redemption 2 PC technical review (Prima Games)](https://primagames.com/featured/red-dead-redemption-2-pc-technical-review)
- [Creating the Atmospheric World of Red Dead Redemption 2 (SIGGRAPH 2019, slides)](https://advances.realtimerendering.com/s2019/slides_public_release.pptx)
- [Real-Time Samurai Cinema: Ghost of Tsushima (SIGGRAPH 2021)](https://advances.realtimerendering.com/s2021/jpatry_advances2021/index.html)
- [Volumetric Fog, Assassin's Creed IV (SIGGRAPH 2014, Wronski)](https://www.advances.realtimerendering.com/s2014/wronski/bwronski_volumetric_fog_siggraph2014.pdf)
- [A Scalable and Production Ready Sky and Atmosphere Rendering Technique (Hillaire, EGSR 2020)](https://sebh.github.io/publications/egsr2020.pdf)
- [Real-time Atmospheric Effects in Games (Wenzel, SIGGRAPH 2006)](https://advances.realtimerendering.com/s2006/Chapter6-Real-time%20Atmospheric%20Effects%20in%20Games.pdf)
- [Geometry Clipmaps (Losasso e Hoppe, 2004)](https://hhoppe.com/geomclipmap.pdf)
- [The physics of wind-blown sand and dust (Kok et al., 2012)](https://arxiv.org/pdf/1201.4353)
- [Blowing dust or sand (WMO International Cloud Atlas)](https://cloudatlas.wmo.int/en/blowing-dust-or-sand.html)
- [Variability of absorption and optical properties of key aerosol types (Dubovik et al., 2002)](https://www.cfa.harvard.edu/hitran/HITRAN2012/Aerosols/papers/dubovik_et_al._(2002).pdf)
- [Creating a Simple, Realistic Camera (Roblox DevForum)](https://devforum.roblox.com/t/creating-a-simple-realistic-camera-with-view-bobbing-dynamic-blur-sprinting/646943)
- [Banders Camera Essentials (fórum da Unreal Engine)](https://forums.unrealengine.com/t/banders-camera-essentials/2694160)
- ["Waking Up" effect in First Person (fórum da Unreal Engine)](https://forums.unrealengine.com/t/waking-up-effect-in-first-person/73695)
- [Eyes closing/opening post processing material (fórum da Unreal Engine)](https://forums.unrealengine.com/t/eyes-closing-opening-post-processing-material/44861)
- [EyeOpeningEffect para Unity URP (josephy5)](https://awesome.ecosyste.ms/projects/github.com%2Fjosephy5%2Feyeopeningeffect-unityurp)
- [Eye Blink Effect - URP (Unity Asset Store)](https://assetstore.unity.com/packages/vfx/shaders/fullscreen-camera-effects/eye-blink-effect-urp-379108)
- [Blinking eye transition in After Effects (PremiumBeat)](https://www.premiumbeat.com/blog/blinking-eye-transition-after-effects)
- [First-person "regain consciousness" (Giant Bomb)](https://giantbomb.com/first-person-regain-consciousness/3015-4959/)
- [The Forest: Plane Crash (wiki)](https://theforest.fandom.com/wiki/Plane_Crash)
- [Two injured in plane crash in Jean (Las Vegas Sun, 1997)](https://lasvegassun.com/news/1997/jun/17/two-injured-in-plane-crash-in-jean/)

- [Human Base Meshes, Blender Studio (CC0)](https://www.blender.org/download/demo-files/): a mão realista do pacote é a base da mão do jogador (`assets/blender/arm.py`).
