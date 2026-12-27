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
   - Se ele pedir as Ferramentas da Apple: conclua a janela que abriu e cole o comando de novo.
   - Se faltar o Homebrew: instale pelo site que ele mostra e cole o comando de novo.
   - **Tailscale:** instale, faça login e deixe conectado. No passo do **HTTPS**, responda **Sim**. Se aparecer um link, abra e aprove.
   - **Importante:** no ícone do Tailscale (barra de cima do Mac) → **Settings** → marque **Launch at login**. Sem isso, depois de reiniciar o Mac o Tailscale fica desligado e o iPad não conecta.
   - **Avisos do Claude Code:** responda **Sim**, se tiver o Claude Code.
   - **Serviço automático:** responda **Sim**.
4. No fim aparece um **QR Code** no Terminal e, numa **janela do navegador**, o mesmo QR **grande e nítido** (aponte a câmera para esse, é mais fácil). Ele vale **3 minutos** e **um aparelho só**. Se demorar, rode `npm run qr` dentro da pasta `~/termpad` para ganhar um novo.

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
| 10 | (Claude Code) Rode `claude` numa aba, peça algo simples e **bloqueie o iPad**: chega "Claude terminou uma tarefa" | |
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
