# CPM+ IK e animação: manual para quem anima

Para quem já anima (Maya, Blender, Spine...) e é novo no Blockbench e no CPM.
O foco é **fazer o seu**: o seu rig, os seus controles IK, as suas animações.
Os prontos (corpo do jogador, movimentos da aba Peças) ficam no fim.

Plugin: CPM+ beta44.4 ou mais novo ([como instalar](../README.md#instalar)).
A janela abre com a tecla **K** (ou menu **CPM+ > Animação > CPM+ IK e animação**). O **?** no topo dela abre este manual.

![Fazer o seu, do zero: pasta, controle, animação, arrastar](img/ik_fazer_o_seu.gif)

---

## 1. O Blockbench em um minuto (para quem vem de outro programa)

![A tela do Blockbench no modo Animar](img/ik_tela.png)

| Número | O que é | No Maya / Blender |
|---|---|---|
| 1 | **Modos**, no canto de cima à direita: Edit (modelar), Paint, **Animate** (animar). Só dá para criar chaves no **Animate**. | Modelagem / Animação |
| 2 | **Outliner**: a lista de pastas. **Cada pasta é um osso.** Pasta dentro de pasta = corrente (ombro > antebraço > mão). O ponto de giro da pasta (*pivot*) é a junta. Os cubos dentro da pasta são a "malha" que vai junto. | Hierarquia de joints |
| 3 | **Animations**: a lista das animações do modelo. Uma animação precisa estar escolhida para receber chaves. | Actions / clips |
| 4 | **Timeline**: o cursor de tempo (a linha azul) e as chaves (os losangos). Clique na régua para mudar o tempo. | Time slider / Dope sheet |
| 5 | **A vista 3D.** Com IK, aparecem bolinhas coloridas: você arrasta e o membro segue. | Viewport |
| 6 | **A janela CPM+ IK e animação** (tecla K). O topo dela é um guia de 4 passos. | — |

Atalhos que você vai usar: **Espaço** toca / pausa, **R** girar, **V** mover, **Ctrl+Z** desfaz (tudo do CPM+ desfaz com Ctrl+Z).

Sem IK, o Blockbench é FK puro: você clica numa pasta e gira. O CPM+ acrescenta o IK por cima, e na hora de exportar transforma tudo em animação normal do CPM (o jogo não precisa saber que existiu IK).

---

## 2. O guia no topo da janela

![Os 4 passos do guia](img/ik_guia.png)

O topo da janela sempre mostra **o próximo passo** e **o botão que faz ele**. Passo feito ganha um ✓.
Enquanto faltam os passos 1 a 3, a janela mostra **só o guia**; as ferramentas aparecem quando você clica numa aba (ou em "Ver todas as ferramentas").

1. **Controles IK**: criar as bolinhas de arrastar (ou pular, se você quer animar só no FK).
2. **Modo Animar**: o botão "Ir para o modo Animar" troca o modo para você.
3. **Animação**: escolher uma animação ou criar a sua ("Criar animação" / "+ Nova").
4. **Animar**: o guia acompanha as chaves. Com **0 chaves**: arraste a bolinha. Com **1 chave**: avisa que uma chave sozinha não mexe e oferece o botão **Ir para ... s e fazer a 2ª chave**. Com **2 ou mais**: "Já mexe" e o botão **▶ Tocar**. Depois de tocar uma vez, ele some.

Se um botão está apagado, pare o mouse em cima dele: aparece o que falta.

---

## 3. Fazer o seu controle IK (o passo que mais confunde)

Um controle IK é criado **a partir de uma pasta**. Você escolhe a pasta, a janela cria o controle nela e nas pastas acima.

### Qual pasta clicar

| Parte | Clique em | Resultado |
|---|---|---|
| **Braço ou perna** (3 pastas: ombro > antebraço > mão / coxa > canela > pé) | a pasta **de BAIXO**: o **antebraço** ou a **canela** | Membro com cotovelo / joelho: dobra num eixo só, e a mão / o pé vai junto. |
| **Pata de 2 pastas** (coxa > canela) | a **canela** | O mesmo: membro com joelho. |
| **Cauda, tentáculo, asa, cabelo** (3 pastas ou mais) | a pasta da **PONTA** | Corrente: curva inteira, cada junta com limite. |
| **Pasta solta** (olho, cabeça, canhão) | ela mesma | "Olhar para": a pasta aponta para a bolinha. |

> A armadilha: num braço com mão, clicar na **mão** faz uma corrente de 3 juntas (curva como cauda), não um braço com cotovelo.
> Para braço e perna, clique no **antebraço / canela**.

### Passo a passo

1. Comece no modo **Edit** (é onde o guia começa).
2. Clique na pasta certa **no Outliner** (a lista à direita). Uma pasta por vez.
3. Na janela, o botão muda para **Criar ligação IK até "nome da pasta"**. Clique.
4. Pronto: aparece no Outliner um objeto **IK nome** (a bolinha) e, nos membros, um **Dobra nome** (o quadradinho que diz para que lado o joelho / cotovelo aponta).
5. Repita para cada parte (cada perna, a cauda...).

Para as outras partes (outra perna, a cauda): clique na pasta e o botão aparece de novo no guia, em **Mais partes**. Ele também fica no topo da aba **Montar**, na faixa "Fazer o seu".
Se você quer escolher o tipo à mão (membro, corrente, olhar), abra a faixa **Escolher o tipo da ligação eu mesmo** na aba Montar, ou **Avançado > Criar uma ligação IK à mão**.

**Montar sozinho** (aba Montar) acha cada ramo solto do modelo e cria todos os controles de uma vez: bom para criaturas inteiras. Se o resultado não for o que você queria, Ctrl+Z.

---

## 4. Criar a sua animação

No passo 3 do guia, **Criar animação** (ou **+ Nova** depois que já existe uma) abre a escolha do tipo. No CPM, o tipo decide **quando** a animação toca no jogo:

| Tipo | Toca quando |
|---|---|
| Emote / gesto | o jogador aperta o botão na roda de gestos do CPM; toca uma vez |
| Liga / desliga | um botão liga e desliga; enquanto ligado, toca em loop (asas abertas, chapéu...) |
| Pose personalizada | o jogador escolhe no menu de poses (sentar, deitar); fica até trocar |
| Algo mexendo o tempo todo | sempre, somando com o resto (cauda, orelha, respiração) |
| Enfeitar o andar / correr | enquanto anda / corre, somando com o balanço do Minecraft |
| Trocar o andar inteiro | enquanto anda, no lugar do balanço do Minecraft |
| Peças que seguem o olhar | controlada pelo giro da cabeça |

Os outros tipos do CPM (segurar item, armadura, barra de valor...) estão em **+ Nova com TODOS os tipos do CPM**, na lista de animações do topo da janela.

A animação nova já fica escolhida. Para trocar de animação, use a lista no topo da janela ou o painel Animations.

---

## 5. Animar

### Com IK (as bolinhas)

1. Coloque o cursor de tempo onde quer a chave (clique na régua da timeline).
2. **Arraste a bolinha** na vista 3D. A chave nasce sozinha no cursor.
3. **Mude o tempo e arraste de novo.** Uma chave sozinha é uma pose parada: o movimento é a diferença entre **duas** chaves. O guia avisa e tem um botão que leva o cursor para o lugar da 2ª chave.
4. **Espaço** toca e para (ou o botão **▶ Tocar** do guia).

Cores das bolinhas: vermelho = lado direito, azul = esquerdo, amarelo = centro. Quadradinho = para onde a dobra aponta (arraste para virar o joelho / cotovelo).
Bolinhas sumiram? Botão **Bolinhas na tela**, ao lado da lista de controles (abas Montar, Animar e Avançado) ou no guia.

Dá para animar a bolinha também pelo Outliner: clique no objeto **IK nome** e mova com **V**, como qualquer objeto.

### Sem IK (FK puro)

No passo 1 do guia, **Sem IK: animar as pastas** pula os controles. Aí é o Blockbench comum: clique numa pasta, **R** para girar, **V** para mover; a chave nasce no cursor. Dá para voltar ("Quero IK") e criar controles depois.

### Ajustar à mão uma animação feita com IK

Aba **Montar > Finalizar > IK: virar keyframes** grava o que o IK faz como chaves normais de rotação, para você retocar junta por junta.
**Tirar o IK** apaga o controle e mantém o movimento igual.

---

## 6. As abas da janela

| Aba | Para quê |
|---|---|
| **Montar** | Criar controles: o seu (faixa "Fazer o seu"), escolher o tipo à mão, corpo do jogador pronto, e no fim **Finalizar** (virar keyframes, tirar o IK). |
| **Animar** | Escolher o controle, levar a mão / o pé para um ponto (chave no cursor), para onde o cotovelo / joelho aponta, espelhar para o outro lado, seguir outra peça, mostrar o caminho. |
| **Peças** | Movimentos prontos para qualquer peça (balançar, girar, abrir livro, porta, asa...). |
| **Avançado** | Uma lista de faixas fechadas; clique para abrir. Ajuste fino de cada controle (tipo, limites, valores exatos), ligação à mão e ferramentas de chave para qualquer animação (inverter no tempo, vai e volta, cascata, velocidade, duração...). |

![Avançado: ajustar um controle](img/ik_avancado.png)

Embaixo de todas as abas, a lista **Ver no jogo** mostra o modelo como o jogo posa ele (parado, andando, correndo, agachado...), com as suas animações tocando junto. Não muda nada no projeto.

---

## 7. Levar para o jogo

Exporte como sempre no CPM (**File > Export**, o mesmo export que você já usa). O CPM+ grava o que o IK faz como animação normal do CPM; os controles (bolinhas, quadradinhos) **não** vão para o jogo, só o movimento.
Os controles ficam salvos no `.cpmproject` / `.bbmodel`, então você pode reabrir e continuar animando com IK.

---

## 8. Problemas comuns

| O que acontece | Por quê / o que fazer |
|---|---|
| "Criar ligação IK" está apagado | Nenhuma pasta escolhida, ou a pasta já tem controle. Clique numa pasta no Outliner. |
| O braço curvou como cauda, sem cotovelo | Você clicou na mão. Ctrl+Z e clique no **antebraço**. |
| "A animação não mostra" / dou Espaço e nada mexe | Quase sempre é **uma chave só**: mude o tempo e faça a 2ª (o guia avisa, e o Espaço também avisa). |
| A animação só aparece na linha do tempo quando clico num bloco | A linha do tempo do Blockbench lista o que você clicou. Desde a beta44.4, num projeto CPM no modo Animar, tudo que tem chave na animação fica na linha do tempo, clicando no alvo ou num bloco. |
| Arrasto e não grava chave | Precisa estar no modo **Animate** e com uma animação escolhida. O guia no topo mostra o que falta. |
| Não vejo as bolinhas | Botão **Bolinhas na tela**, ao lado da lista de controles. |
| Um botão diz "precisa do modo Animar" | Clique em "Ir para o modo Animar" no topo da janela. |
| A janela sumiu | Tecla **K**. |
| Errei | **Ctrl+Z**. Tudo do CPM+ desfaz. |

---

## 9. Dicionário

| No CPM+ / Blockbench | No Maya / Blender |
|---|---|
| Pasta (grupo) | Osso / joint |
| Pivot da pasta | Posição da junta |
| Outliner | Outliner / hierarquia |
| Controle IK (a bolinha, objeto "IK nome") | IK handle / controller |
| "Dobra nome" (o quadradinho) | Pole vector |
| Membro (dobradiça) | IK de 2 ossos com pole |
| Corrente | Spline IK / IK chain |
| Olhar para | Aim constraint |
| Virar keyframes | Bake animation |
| Tipo da animação do CPM (gesto, liga/desliga, pose...) | Gatilho do clip no jogo |
