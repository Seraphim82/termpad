# Roteiro de teste do termpad

**Português** · [English](./ROTEIRO-DE-TESTE.en.md)

Obrigado por testar! Este roteiro leva uns **20 minutos**. Não precisa saber programar: é só seguir os passos e anotar o que aconteceu. No fim tem um modelo de relatório.

**O que você precisa:**
- um **Mac** (macOS 13.5 ou mais novo), ligado na tomada;
- um **iPad** (ou iPhone);
- uma conta grátis do **Tailscale** (crie no próprio passo 2);
- opcional: **Claude Code** instalado no Mac, para testar os avisos.

> **Cronometre** a Parte 1 e a Parte 2. Queremos saber quanto tempo leva para alguém que nunca viu o termpad.

> **Privacidade nos prints:** antes de tirar print do Terminal, digite `clear` e aperte Enter. **Nunca** mande print do QR Code nem de linhas com "token". Se um print com QR vazar, rode `npm run token:rotate` no Mac.

---

## Parte 1 — Instalar no Mac (⏱️ anote o tempo)

Há dois jeitos. Escolha um e diga no relatório qual usou.

**Pelo instalador:** baixe o [TermPad.pkg](https://github.com/Seraphim82/termpad/releases/latest/download/TermPad.pkg), abra e responda às perguntas nas janelas. Na primeira vez o macOS bloqueia: vá em **Ajustes do Sistema → Privacidade e Segurança** e clique em **Abrir Mesmo Assim**. Nesse jeito, troque `npm run` por `~/termpad/termpad` nos comandos abaixo (por exemplo, `~/termpad/termpad qr`).

**Pelo Terminal:**

1. Abra o **Terminal** (Cmd + Espaço, digite `Terminal`, Enter).
2. Cole este comando e aperte Enter:
   ```bash
   curl -fsSL https://raw.githubusercontent.com/Seraphim82/termpad/main/install.sh | bash
   ```
3. Siga as perguntas. Na dúvida, aperte **Enter**: a resposta já marcada é a recomendada.
   - Só se não houver pacote pronto, ele pode pedir as Ferramentas da Apple: conclua a janela que abriu e cole o comando de novo.
   - Se faltar o Homebrew: instale pelo site que ele mostra e cole o comando de novo.
   - **Tailscale:** instale, faça login e deixe conectado. No passo do **HTTPS**, responda **Sim**. Se aparecer um link, abra e aprove.
   - **Importante:** no ícone do Tailscale (barra de cima do Mac) → **Settings** → marque **Launch at login**. Sem isso, depois de reiniciar o Mac o Tailscale fica desligado e o iPad não conecta.
   - **Avisos do Claude Code:** responda **Sim**, se tiver o Claude Code.
   - **Serviço automático:** responda **Sim**.
4. No fim aparece um **QR Code** no Terminal e, numa **janela do navegador**, o mesmo QR **grande e nítido** (aponte a câmera para esse, é mais fácil). Ele vale **3 minutos** e **um aparelho só**. Se demorar, rode `~/termpad/termpad qr` para ganhar um novo.

✅ **Deu certo se:** o instalador disse que o serviço está instalado e rodando, e o QR Code apareceu.

---

## Parte 2 — Primeiro uso no iPad (⏱️ anote o tempo)

1. Instale o app **Tailscale** no iPad (App Store), entre com a **mesma conta** do Mac e deixe ligado. Dica: no app, ative **On Demand** para ele reconectar sozinho.
2. Abra a **Câmera** e aponte para o QR do Mac. Toque no link amarelo: abre no **Safari**.
3. Deve aparecer **"Bem-vindo ao termpad! 👋"**. Toque em **Preparar ícone**.
4. Toque em **Compartilhar** (quadrado com seta ↑) → **Adicionar à Tela de Início** → **Adicionar**.
5. Abra o ícone **termpad** na Tela de Início (em até 3 minutos).
   - Ele deve entrar **direto**, sem pedir nada.
   - Se pedir acesso: rode `npm run qr` no Mac e toque em **📷 Ler QR Code do Mac** no ícone.
6. Deve aparecer **"Tudo pronto! ✅"**. Toque em **Ativar avisos** e permita as notificações. Chega uma **notificação de teste**.

✅ **Deu certo se:** você vê o terminal do Mac no ícone e recebeu a notificação de teste.

---

## Parte 3 — Usar (marque ✅ ou ❌)

| # | Teste | Resultado |
|---|---|---|
| 1 | Digite `ls` e Enter: aparece a lista de arquivos do Mac | |
| 2 | Toque em **+**: abre uma aba nova; troque entre as abas | |
| 3 | Botões de baixo: **esc**, **tab**, **^C**, **↑ ↓ ← →** funcionam | |
| 4 | **A+ / A-** mudam o tamanho da letra; **◐** abre a lista de temas; tocar em um troca na hora | |
| 5 | **📎**: envie uma foto do iPad; ela aparece em `~/termpad-uploads` no Mac | |
| 6 | **📥**: baixe um arquivo do Mac (ex.: `~/Desktop/algum-arquivo.pdf`) | |
| 7 | Feche o ícone, abra de novo: volta conectado, com as mesmas abas | |
| 8 | Desligue o Wi-Fi do iPad (use 4G/5G, se tiver): continua funcionando | |
| 9 | Reinicie o Mac, **entre com a senha** e espere 2 minutos: o iPad reconecta sozinho. Se não reconectar em ~30 s, o termpad mostra o que conferir (quase sempre o Tailscale desligado) | |
| 10 | (Claude Code) Rode `claude` numa aba, peça algo simples e **bloqueie o iPad**: chega "Mac · Claude" com "Terminou a tarefa" | |
| 11 | (Claude Code) Peça algo que precise de aprovação: o iPad mostra o comando com **Permitir uma vez / Negar / Abrir aba**; **Permitir** faz o Claude seguir, **Negar** faz ele parar aquele passo | |
| 11b | Peça outra aprovação e **não toque em nada** por 90 s: nada é aprovado, o painel some e o aviso volta com **1 · Sim / Esc** (mexer o mouse não o esconde) | |
| 11d | Peça outra aprovação e responda **no terminal**: o painel do iPad some sozinho | |
| 11c | (Codex, se tiver) Repita o 11: mesmos botões, a decisão vale no Codex | |
| 12 | Copie uma captura de tela no iPad e aperte **⌘V** no terminal: o caminho da imagem aparece na linha, sem executar nada | |
| 13 | (Claude Code) Toque em **🤖** enquanto o Claude trabalha: a aba dele aparece como rodando e, no fim, como terminou | |
| 14 | Numa aba dentro de um repositório Git com mudanças, toque em **🔀**: aparecem os arquivos mudados e o diff | |

---

## Parte 4 — Testes de segurança (rápidos)

| # | Teste | Esperado | Resultado |
|---|---|---|---|
| S1 | Escaneie o **mesmo QR** de novo, num aparelho que ainda não está conectado | "já foi usado ou expirou" | |
| S2 | Gere um QR (`npm run qr`), espere **4 minutos** e escaneie | "já foi usado ou expirou" | |
| S3 | Num celular **fora** do Tailscale, tente abrir o endereço do termpad | não abre | |
| S4 | No termpad, baixe `~/.ssh/config` pelo **📥** | "caminho bloqueado por segurança" (aparece por 3 segundos) | |
| S5 | No iPad, abra o Safari numa **aba privada** (botão de abas → **Privada**) e entre no endereço do termpad: como a aba privada não guarda o acesso, aparece a tela de acesso. Cole este código inventado `AAAAAAAAAAAAAAAAAAAAAA` (22 letras A) e toque em **Conectar**; repita até a mensagem mudar (umas 10 vezes). Depois feche a aba privada e **espere 1 minuto** antes de usar o termpad de novo | primeiro "Código recusado: já foi usado ou passou dos 3 minutos"; depois "Muitas tentativas erradas. Espere 1 minuto" | |

---

## Parte 5 — Desinstalar (opcional, para testar de novo do zero)

No Mac (pelo instalador, use `~/termpad/termpad uninstall`):
```bash
cd ~/termpad && npm run uninstall:all
```
Ele mostra o que vai remover e pergunta antes. Seus arquivos enviados (`~/termpad-uploads`) ficam. No iPad, segure o ícone → **Remover App**. Para apagar também a pasta do projeto, use o comando que ele mostra no fim.

---

## Parte 6 — Testar o iPad com servidor Linux (app nativo)

Esta parte confere se tudo o que já funciona no Mac também funciona quando o servidor do termpad roda num **Linux** (como uma máquina virtual ou PC com Ubuntu), usando o **app nativo** do termpad no iPad.

**Antes de começar:**
- os comandos abaixo são os do Linux instalado pelo pacote pronto, que não tem `npm`. Se `~/termpad` for uma cópia do GitHub, use `npm run` dentro da pasta (ex.: `npm run qr`);
- o termpad já está instalado e rodando no Linux, ligado à mesma conta do **Tailscale** (a rede privada que liga seus aparelhos) que o iPad;
- o app nativo do termpad está instalado no iPad (para o passo 12, tenha também o Mac salvo na lista de servidores do app);
- para os passos de blocos e agentes, rode antes no Linux `~/termpad/termpad blocks:setup` (se quiser testar os blocos) e deixe um agente de IA instalado e configurado (por exemplo, Claude Code com `~/termpad/termpad notify:setup` e `~/termpad/termpad agents:setup`, ou Codex com `~/termpad/termpad codex:setup`).

Siga um passo por vez e confira se o resultado bate.

1. **Parear pelo QR**
   - **Faça:** No Linux, rode `~/termpad/termpad qr`. No app do termpad no iPad, aperte **⌘,** (Command + vírgula) para abrir a lista de servidores — se não houver nenhum servidor salvo, essa tela já aparece sozinha. Toque em **Escanear QR Code do Mac ou servidor** (o botão da câmera), aponte para o QR do Linux e toque em **Conectar** no aviso que confirma o endereço.
   - **Deve acontecer:** O Linux entra em **Servidores salvos (Keychain)** (o cofre seguro do iPad), a janela fecha e o terminal do Linux abre conectado (ponto verde no topo). Os textos da tela do terminal passam a falar em "servidor" em vez de "Mac".

2. **Abas**
   - **Faça:** Toque em **+** no canto superior direito (ou aperte **⌘T**) para abrir uma aba nova; digite `pwd` e aperte Enter. Depois toque na primeira aba e volte para a nova.
   - **Deve acontecer:** A aba nova abre com o nome do programa de comandos (shell) do Linux — por exemplo, **bash 1** e **bash 2** (ou **zsh 1** e **zsh 2** se o Linux usar zsh). Cada aba mantém sua própria tela quando você troca entre elas.

3. **Blocos de comando (`📦`)**
   - **Faça:** Numa aba aberta depois de rodar `~/termpad/termpad blocks:setup` no Linux, rode um comando que funciona (`echo oi`) e um que falha (`false`). Toque em **📦** na barra de baixo e depois toque em `echo oi` na lista.
   - **Deve acontecer:** O painel **Blocos de comando** lista cada comando (o mais novo em cima), com o resultado (`✓ 0` para o que funcionou e `✗ 1` para o que falhou) e a duração. Tocar no comando leva o terminal direto até ele. (Se os blocos estiverem desligados, o painel avisa para rodar `~/termpad/termpad blocks:setup` e abrir uma aba nova.)

4. **Arquivos (`🗂`)**
   - **Faça:** Toque em **🗂** na barra de baixo, abra uma pasta e toque num arquivo de texto de teste. Mude uma palavra, toque em **Salvar**, confira a mensagem, e depois toque em **Desfazer último salvar** e em **Voltar à pasta**.
   - **Deve acontecer:** As pastas e arquivos do Linux aparecem normalmente; **Salvar** grava a mudança no Linux e **Desfazer último salvar** volta o arquivo ao estado anterior.

5. **Git (`🔀`)**
   - **Faça:** Numa aba que esteja dentro de uma pasta controlada pelo Git (um repositório) com algum arquivo alterado, toque em **🔀** na barra de baixo. Toque num arquivo listado para ver a comparação de linhas (o *diff*, que mostra o que saiu e o que entrou). Opcional: toque em **Preparar**, escreva uma mensagem em **Mensagem do commit** e toque em **Commit**.
   - **Deve acontecer:** O painel **Git** mostra os arquivos alterados e, ao tocar em um deles, exibe as linhas removidas e adicionadas. **Preparar** e **Commit** funcionam no repositório do Linux (a checagem automática barra segredos, conflitos ou arquivos protegidos).

6. **Portas (`🔌`)**
   - **Faça:** Numa aba do Linux, suba um servidor web simples só na máquina local — por exemplo `python3 -m http.server 8000 --bind 127.0.0.1` — e toque em **🔌** na barra de baixo. Na linha da porta `8000`, toque em **Liberar no Tailscale**, leia o aviso e toque em **Confirmar** (em até 5 segundos). Depois toque em **Abrir** e, ao terminar, toque em **Fechar**.
   - **Deve acontecer:** A porta `8000` aparece como disponível só no servidor (`só neste servidor`). Depois de confirmar, o Tailscale libera um endereço privado só para os seus aparelhos (por até 8 horas, nunca na internet pública), **Abrir** abre a página no iPad e **Fechar** desliga o acesso. (Se o Linux ainda não autorizou sua conta a controlar o Tailscale, aparece a instrução para rodar uma vez `sudo tailscale set --operator=$USER` no Linux.)

7. **Painel dos agentes (`🤖`)**
   - **Faça:** Abra um agente de IA numa aba do Linux (ex.: `claude` ou `codex`), peça uma tarefa curta e toque em **🤖** na barra de baixo enquanto ele trabalha e quando terminar. Toque na linha da aba dentro do painel.
   - **Deve acontecer:** O painel **Agentes** mostra a aba com o nome do agente, o estado (**Rodando**, **Pedindo aprovação**, **Esperando você** ou **Terminou**) e há quanto tempo mudou; quando precisa de você, aparece um número no selo do botão **🤖**. Tocar na linha abre aquela aba.

8. **Cartão de aprovação com mini-diff**
   - **Faça:** Com o agente rodando no Linux (ex.: Claude Code com `~/termpad/termpad notify:setup` feito), peça para ele editar uma linha de um arquivo de teste (algo que exija aprovação). Confira o cartão que aparece e teste **Permitir uma vez**; em outro pedido, teste **Negar** ou **Abrir aba**.
   - **Deve acontecer:** O cartão mostra o pedido junto com um **mini-diff** (as linhas exatas que serão removidas e adicionadas antes de você aceitar) e os botões **Permitir uma vez**, **Negar** e **Abrir aba**. **Permitir uma vez** deixa o agente aplicar a mudança; **Negar** impede aquele passo.

9. **Colar imagem com ⌘V**
   - **Faça:** Copie uma foto ou captura de tela no iPad, volte para o terminal do termpad (na linha de comando ou no agente) e aperte **⌘V**.
   - **Deve acontecer:** O termpad envia a imagem para `~/termpad-uploads` no Linux (com nome `colado-...`), mostra `salvo: ...` e escreve o caminho completo do arquivo na linha do terminal, **sem apertar Enter** (nada roda sozinho).

10. **Manter a tela ligada**
    - **Faça:** Toque em **🤖** na barra de baixo e marque **Manter a tela ligada enquanto uma IA trabalha**. Enquanto uma IA estiver rodando (ou pedindo aprovação), deixe o iPad parado por mais tempo do que o bloqueio normal da tela. Depois espere a IA terminar e olhe a linha abaixo da caixa.
    - **Deve acontecer:** Com a IA trabalhando, a linha mostra **Tela ligada agora. Volta ao normal após 30 min sem toque.** e o iPad não apaga a tela. Quando nenhuma IA está rodando, muda para **Nenhuma IA rodando: bloqueio normal.** e o iPad volta a bloquear normalmente.

11. **Aviso com o iPad bloqueado**
    - **Faça:** Confira se os avisos estão ligados no botão do sino (**🔔** no topo; se estiver **🔕**, toque e permita as notificações). Peça uma tarefa curta ao agente numa aba do Linux e **bloqueie o iPad** em seguida.
    - **Deve acontecer:** Quando o agente terminar ou pedir aprovação, a notificação chega na tela bloqueada do iPad.

12. **Trocar para o Mac e voltar para o Linux**
    - **Faça:** Aperte **⌘,** para abrir **Servidores salvos (Keychain)**, toque no servidor do **Mac** e veja o terminal do Mac carregar. Depois aperte **⌘,** de novo e toque no servidor **Linux**.
    - **Deve acontecer:** O app troca para o Mac e volta para o Linux sem pedir QR Code nem token de novo; cada servidor mantém suas próprias abas e o token guardado em separado no Keychain.

13. **Copiar com o trackpad (no shell puro e com o agente aberto)**
    - **Faça:**
      - **No shell puro (linha de comando comum, sem agente aberto):** rode `echo teste-shell-linux`, arraste com o trackpad sobre o texto para selecionar (ao soltar ele já copia; você também pode apertar **⌘C**) e cole no app Notas do iPad ou em outra aba com **⌘V**.
      - **Com o agente aberto (ex.: Claude Code, Codex ou agy):** abra o agente numa aba do Linux, arraste com o trackpad sobre um trecho da resposta dele para selecionar e copiar, e cole no app Notas ou em outra aba com **⌘V**.
    - **Deve acontecer:**
      - No shell puro, aparece o aviso rápido **copiado** e o texto colado no Notas ou na outra aba é exatamente o que você selecionou.
      - Com o agente aberto (quando o próprio programa captura o mouse e pede a cópia pelo terminal, usando um comando interno chamado OSC 52), aparece o aviso rápido **copiado pelo programa da aba** e o texto cola no Notas ou na outra aba. Se algum agente no Linux não disparar a cópia ao arrastar, anote qual agente foi.

---

## Modelo de relatório

Copie, preencha e mande:

```
Mac: (modelo e versão do macOS)       iPad: (modelo e versão do iPadOS)
Instalou por: instalador / Terminal
Tempo Parte 1 (Mac): __ min           Tempo Parte 2 (iPad): __ min
O ícone entrou direto no passo 2.5?   sim / não (precisou do 📷 Ler QR Code)
Notificação de teste chegou?          sim / não

Parte 3: números que deram ❌ e o que aconteceu:
Parte 4: números que deram diferente do esperado:

Onde você travou ou ficou em dúvida (o mais importante!):
Alguma mensagem que você não entendeu? Copie o texto:
Nota de 0 a 10 para a facilidade de instalar:
```
