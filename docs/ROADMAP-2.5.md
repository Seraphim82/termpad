# TermPad 2.5 — Linux completo

**Objetivo:** tudo o que o termpad faz hoje no Mac pronto e testado com o servidor no **Linux**, inclusive pelo app nativo do iPad.
Depois vêm a 2.6, vários sistemas ao mesmo tempo (`docs/ROADMAP-2.6.md`), e o Windows, sozinho, na 3.0 (`docs/ROADMAP-3.0.md`).

Ordem e versões decididas pelo usuário em 2026-12-27: "primeiro temos que fazer o linux"; ao terminar, versão **2.5**; o
Windows fica para a **3.0**. Plano aprovado por ele no mesmo dia.

As regras são as mesmas do `docs/ROADMAP-3.0.md` ("Regras que valem para todos os itens"). A principal aqui: **o que o Mac faz
hoje não muda**, e cada mudança leva um teste que prova isso.

## O que falta (lido no código em 2026-12-27)

- `GET /api/version` devolve só a versão: o app não sabe se o servidor é um Mac ou um Linux.
- O app tem textos fixos com "Mac" (`ios/Termpad/ConnectionConfig.swift`, `ContentView.swift`, `KeychainStore.swift`). O
  `applyHostName` (`src/static.ts`) troca só os textos da página.
- "Reinstalar agora" ligado ao Linux recebe 503 e mostra uma mensagem genérica. Só o Mac com Xcode reinstala o app.
- O nome automático da aba é "zsh N" mesmo com o bash (achado do item 10 da 2.0).
- Nunca testado de verdade no Linux: agentes (o mini-diff só com pedidos simulados), liberar porta pelo 🔌, o comando de uma
  linha puxado do GitHub, Fedora e Arch.

## Itens, em ordem

### 1. Servidor — ✅ (branch `feat/linux-servidor`; testado na VM Ubuntu em 2026-12-27)
- `GET /api/version` informa também o sistema, sem mudar o campo `version` (app antigo continua funcionando).
- O nome automático da aba segue o shell em uso.
- Aceite: testes novos dos dois; no Mac com zsh a aba continua "zsh N".
- Feito: o sistema vai no cabeçalho `X-Termpad-Platform` (`darwin` ou `linux`) e o corpo da resposta não muda, porque os testes de hoje
  exigem o corpo exato. A aba nova pode mostrar "zsh N" por um instante, até o servidor mandar o nome.

### 2. App do iPad — 🟡 (código pronto na `feat/app-linux`; falta o iPad físico)
- Textos "Mac" ou "servidor" conforme o servidor conectado. Servidor antigo, que não informa o sistema: continua "Mac".
- "Reinstalar agora" e o aviso de vencimento, ligados ao Linux, explicam que a reinstalação é feita pelo Mac.
- Mac e Linux lado a lado na lista, trocando de um para o outro sem perder o token.
- Junto: o texto de `describeProvisionExpiry` (`src/ios-deploy.ts`). Renovar antes do vencimento **funciona** desde 2026-12-26 (PR #49):
  nas últimas 48 h o comando pede assinatura nova sozinho; antes disso, só com `npm run ios:deploy -- --renovar`. O texto para mais de
  2 dias ainda manda rodar o comando simples, que não renova. O aviso do app, na véspera, está certo.
- Aceite: testes da lógica do Swift e build do iOS verdes. O teste no iPad é o item 5.
- Feito em 2026-12-27: o app lê o `X-Termpad-Platform` e guarda o sistema no servidor salvo (campo opcional: a lista antiga do Keychain
  continua abrindo). Ligado ao Linux, "Reinstalar app agora" e o aviso de vencimento explicam que é pelo Mac, sem pedir nada ao servidor.
  Antes de conhecer o sistema (QR, pareamento), os textos dizem "Mac ou servidor".
- Corrigido junto: no Linux, a página dizia que a reinstalação "só funciona no servidor com Xcode" (a troca automática de "Mac").
- O texto de `describeProvisionExpiry` foi corrigido pelo agy, revisado e juntado em 2026-12-27.

### 3. Agentes no Linux — ✅ (Claude Code, Codex e agy conferidos no iPad ligado à VM em 2026-12-27)
- Preparo feito pelo agy e revisado em 2026-12-27: os quatro comandos conferidos na VM em HOME temporário (59 testes) e guia
  `docs/AGENTES-NO-LINUX.md`.
- 2026-12-27, na VM Ubuntu, sem `sudo`: instalados Claude Code 2.1.358, Codex 0.180.0 e agy 1.6.4, todos em `~/.local/bin`, com o termpad do
  pacote montado pela CI no PR #55. Login das três contas feito com o usuário; os quatro comandos do termpad aplicados; os três respondem
  também fora do SSH (o agy só com `AGY_CLI_FORCE_FILE_TOKEN_STORAGE=1`, explicado no guia).
- 2026-12-27, no iPad físico (app nativo) ligado à VM: com os três, o cartão apareceu, **Permitir uma vez** valeu e **Negar** também (arquivos
  conferidos na VM). Com o Claude Code, também o mini-diff, o 🤖 marcando 1 pedido e o aviso com o iPad bloqueado. Copiar e colar
  com o trackpad: certo nos três e na linha de comando.
- Copiar e colar com o trackpad na VM (2026-12-27): agy certo. Codex falhou na primeira tentativa e funcionou na segunda, **sem nada ter sido
  mudado**: causa desconhecida. Conferido: ele copia ao soltar o botão, e na VM mandou a cópia (OSC 52) nas 10 linhas com texto de uma
  seleção simulada, com e sem área de trabalho. Se voltar, anotar se apareceu o aviso "copiado pelo programa da aba".
- Cuidado com o agy: sair da tela de login dele apaga o login salvo da conta inteira. Fazer login com um único agy aberto.
- Na VM Ubuntu: Claude Code, Codex e agy instalados na conta, com o login feito pelo usuário.
- `notify:setup`, `agents:setup`, `blocks:setup` e `codex:setup` de verdade.
- Aceite: com cada agente, aviso, pedido aprovado e negado pelo cartão, mini-diff e estado no painel 🤖. Agente que não rodar no
  Linux fica anotado, sem forçar.

### 4. Instalação e portas — ✅ (iPad com Fedora e Arch segue PENDENTE, sem máquina)
- O comando de uma linha puxado do GitHub, numa conta limpa: do zero ao QR, e a desinstalação deixa a conta como estava.
- Fedora e Arch em contêiner na CI. O serviço (systemd) e o iPad nessas duas ficam **PENDENTES** se não houver máquina.
- Liberar porta pelo 🔌 com o operador do Tailscale configurado (pede `sudo` uma vez, feito pelo usuário) e a mensagem certa sem ele.

- Fedora e Arch: job `testar-linux-distros` feito pelo Codex, revisado e juntado em 2026-12-27. O mesmo roteiro passou no Fedora 45 e no
  Arch de verdade, isolados na VM (`bwrap`), com o pacote publicado da 2.0.0. O job passou no GitHub (PR #55); o iPad
  nessas duas segue PENDENTE.

- Comando de uma linha do GitHub: rodado na VM Ubuntu em 2026-12-27 com a 2.0.0 publicada (QR, serviço ligado, `/` = 200, API sem senha =
  401, desinstalação). A volta sozinha do serviço após SIGKILL também passou lá. Workflow próprio `instalador-publicado.yml`, à mão ou ao publicar.
- systemd de verdade no Fedora e no Arch: job `testar-linux-systemd` (Codex) verde no GitHub em 2026-12-27 (PR #55).
- 🔌 no Linux (Codex, revisado em 2026-12-27): ciclo completo com `/proc` real passou na VM com um `tailscale` falso; recusas do Tailscale e textos
  corrigidos; `termpad` atrás de link simbólico também. Com o Tailscale real,
  pelo iPad ligado à VM (usuário, 2026-12-27): a página abriu ao liberar e não abriu mais ao parar; conferido na VM que só a 443 ficou
  publicada e o Funnel desligado. A mensagem sem o operador foi conferida só com o `tailscale` falso.

### 5. iPad físico com o servidor na VM Ubuntu — ✅ (2026-12-27, usuário no iPad com o app novo)
- Reinstalar o app e parear pelo QR; abas, blocos 📦, 🗂, 🔀, 🔌, painel 🤖, cartão com mini-diff, colar imagem com ⌘V, tela
  ligada, aviso com o iPad bloqueado; trocar para o Mac e voltar.

- 2026-12-27, a pedido do usuário, feito pelo Claude **sem o iPad**: os mesmos pedidos do app, pelo HTTPS do Tailscale, contra a VM. Certos:
  marcas dos blocos 📦, 🔀 (status e diff), 🗂 (lista e leitura com acento), envio de imagem íntegro, sair 8 s e voltar à mesma aba, e 401 sem
  senha.
- 2026-12-27, usuário, no iPad com o app reinstalado e a VM: 📦, 🔀 com as linhas, 🗂, ⌘V de imagem, tela ligada com a IA trabalhando e
  trocar para o Mac e voltar sem pedir QR.

### 6. Versão 2.5.0 — 🟡 (preparada na `feat/versao-2.5.0`: número, notas e PDFs nos dois idiomas; faltam PR, conferir no iPad, tag e Release)
- `package.json`, guias em português e inglês, PDFs, tag e Release. Push, PR e tag com autorização; quem publica é o usuário.

## Correções achadas no caminho

- ✅ **Selecionar, copiar e colar no iPad (relato do usuário, 2026-12-27):** "no ipad ele não reconhece o selecionar copiar e colar". Foi
  com o trackpad, no app nativo. Corrigido na `feat/app-linux`
  e conferido no iPad físico em 2026-12-27, ligado ao Mac: com o Claude Code aberto e no shell puro. Falta com o servidor Linux (item 5).
  - Causa conferida com o Claude Code 2.1.358 de verdade: ele pega o mouse, seleciona sozinho e copia por OSC 52 (e pelo `pbcopy`, que só
    alcança o Mac). O termpad ignorava o OSC 52. Agora grava no iPad, com o aviso "copiado pelo programa da aba".
  - Só grava: pedido de leitura nunca é respondido. Só da aba ativa e na tela, até 200 mil caracteres, e o histórico reenviado ao
    reconectar (3 s) não conta.
  - No app nativo, a cópia com o trackpad passou a usar o canal `termpadCopy`, como a do dedo. O código do app não mudou.
- ⬜ **A mesma correção nos outros sistemas (pedido do usuário, 2026-12-27; anotado, não fazer agora):**
  - **Linux:** a correção está na página, então o servidor Linux já a recebe. Conferir no item 3 (Claude Code, Codex e agy na VM: arrastar
    com o trackpad e ver se cada um manda OSC 52) e no item 5 (iPad com a VM: copiar e colar no Notas e em outra aba).
  - **2.6 e Windows (3.0):** anotado nos roteiros deles.

- ✅ **Copiar e colar com Codex e agy no iPad (servidor no Mac):** conferido pelo usuário em 2026-12-27, junto com o Claude Code e a aba vazia.
- ✅ **(corrigido pelo Codex; atualização real provada na VM em 2026-12-27 com o HTTPS desligado: a versão quebrada de propósito voltou sozinha, a boa entrou, e endereço, porta e URL não mudaram; no Mac com launchd, só os testes automáticos)** **Atualizar com o HTTPS do Tailscale desligado troca o endereço do serviço (2026-12-27, na VM):** o serviço usava `127.0.0.1` com HTTPS.
  Com o `tailscale serve` desligado, a atualização refez o serviço no IP do Tailscale, onde o termpad de outra conta da mesma máquina já usava a
  porta 7681: nem a versão nova nem a anterior ligaram ("Porta 7681 ocupada"). Contorno: religar o `tailscale serve` e rodar
  `termpad service:install`. A corrigir: a atualização não deveria trocar o endereço, e a mensagem final deveria dizer o motivo.

- 🟡 **(corrigido pelo Codex, revisado e juntado; app reinstalado no iPad em 2026-12-27 às 18:01, falta ver as mensagens)** **Mensagens do app que só citam `npm run` (achado do agy, 2026-12-27):** token recusado, QR ou link inválido e erros de pareamento
  (`ContentView.swift`, `ConnectionConfig.swift`). No Linux pelo pacote o comando é `termpad ...`. Precisa reinstalar o app.

- ✅ **O agy não avisava quando terminava (usuário, 2026-12-27, na VM com o iPad bloqueado; no Mac era igual):** o servidor só mandava aviso no
  pedido de aprovação. Agora avisa também quando termina e quando pergunta no meio da tarefa (`src/server.ts`, `test/agy-aviso-fim.test.ts`).
  Conferido pelo usuário no iPad em 2026-12-27, ligado à VM, pelo ntfy. Tarefa 5 do agy: a cota dele acabou antes
  das correções; o Claude terminou com as gravações que ele fez do agy 1.6.4 real (viraram testes em `test/agy-aviso-fim.test.ts`).
  - Corrigido: o agy de hoje informa erro como `error`, e o servidor só entendia `failed`, então não avisava. O nome veio da leitura do
    programa; um erro de verdade **não foi provocado**.
  - Corrigido: um aviso visto só na tela segurava por 10 s o push seguinte. No Claude Code e no Codex (`/api/notify`) isso continua.
  - Conferido e certo: subagente, tarefa em segundo plano e fila dão um término só; Esc, Ctrl+C, sair e retomar não avisam.
  - Para decidir depois: "terminou uma tarefa" também aparece quando deu erro; tarefa que acaba enquanto o iPad está bloqueando avisa só na aba.
- ✅ **Avisos do Linux com o app aberto no Mac (usuário, 2026-12-27):** com o iPad de volta ao Mac, os avisos da VM continuam chegando pelo ntfy.
- ✅ **Avisos do agy, revisão final (agy, 2026-12-27, revisado e juntado pelo Claude):** negar com Esc deixava o painel 🤖 preso em "Rodando";
  `done` repetido contava a tarefa duas vezes no "Enquanto você saiu"; textos do 🔔 e guias citam o agy. Provado com o agy 1.6.4 real no Mac,
  inclusive o `error` de verdade. **Falta** repetir na VM e no iPad depois de instalar.
- ✅ **"agy parou com um erro"** em vez de "terminou uma tarefa" (proposta do agy, aprovada pelo usuário em 2026-12-27, com a mudança dos dois
  testes que fixavam o texto antigo). Só push com a tela fechada, como o término; na tela, a faixa fica até ser fechada. O painel 🤖 ainda
  mostra "Terminou". Falta instalar.
- ⬜ **Proposta do agy, para o usuário decidir:** tarefa que termina enquanto o iPad ainda está bloqueando: conferir de novo em ~1,8 s e aí
  mandar o push, para todas as IAs.
- ⬜ **Aprovação reenviada na reconexão vai sem `np`** (achado do agy, não conferido): quem reconecta olhando outra aba pode receber o aviso do
  app além do ntfy (`ApprovalStore.pendingFor`, `src/approvals.ts`).
- 🟡 **(feito pelo Codex em 2026-12-27, revisado e juntado; provado na página real no Chrome; não precisa reinstalar o app; falta ver no iPad)** **Escolher os avisos na primeira conexão (aprovado pelo usuário, 2026-12-27):** quem usa só o app nativo não recebe aviso com o iPad
  bloqueado sem o ntfy, e o app só explica isso ao ligar o 🔔. Oferecer a escolha ao conectar em cada servidor: ícone da Tela de Início
  (direto, sem outro app; recomendado) ou ntfy. Se o ntfy já estiver ligado, dar um jeito de ver o nome do canal sem desligar e religar.
- ✅ **(feito pelo Claude em 2026-12-27 com o símbolo do sistema, 🍎 ou 🐧, no título; o nome da máquina não sai dela; 🐧 conferido pelo usuário no iPad com o Linux, 🍎 falta)** **Nome do computador no aviso (aprovado pelo usuário, 2026-12-27):** com Mac e Linux juntos, os avisos são iguais e não dizem de onde
  vieram; isso confundiu os testes. Cuidado: no ntfy o texto passa pelo servidor dele, então decidir o que pode sair.
- ✅ **Aviso de término do Claude Code e do Codex na VM:** repetido com o iPad inscrito no canal; os dois chegaram (usuário, 2026-12-27) e os
  envios foram conferidos no ntfy.
- ✅ **(feito pelo Claude e conferido pelo usuário no iPad com a VM em 2026-12-27; falta instalar no Mac)** **Texto estranho na linha de comando ao trocar de servidor e voltar**
  (`11;rgb:0000/0000/0000…1;2c`), achado pelo usuário. O histórico reenviado traz perguntas antigas dos programas (cor de fundo, tipo do
  terminal); o xterm respondia de novo e a resposta caía no shell. O servidor manda `h` antes do histórico e a página cala só as respostas
  automáticas enquanto o lê. Reproduzido e provado com a página real num Chrome separado, antes e depois. Vale para Mac e Linux.
- ✅ **(feito pelo Claude e conferido pelo usuário no iPad ligado à VM em 2026-12-27: chega só o do ntfy)** **Aviso em dobro no app nativo (usuário, 2026-12-27):** logo depois de bloquear, chegam dois: o do ntfy e o do próprio app
  (`termpadNotify`, em `public/app.js`), que ainda está ativo por um tempo. Mandar um só sem perder nenhum: por exemplo, o app confirma que
  mostrou e o servidor só manda pelo ntfy se a confirmação não vier em poucos segundos.
  - A primeira ideia não serve: o usuário pode ter outros aparelhos no mesmo canal ("preservar todos os avisos"). A versão do Codex com ela não
    foi juntada; ficou sem commit em `termpad-codex`.
  - Feito, aprovado pelo usuário: quem se cala é o iPad. Ao tocar em "Já assinei: testar", ele guarda o canal; o servidor manda `np` antes do aviso
    que também sai por push, e o app não repete na notificação local. Sem reinstalar o app. Risco aceito: canal removido só no ntfy = sem aviso
    com o iPad bloqueado.
  - 2026-12-27, a pedido do usuário, conferido pelo Claude com a página real num Chrome separado, app e ntfy falsos: antes de confirmar, dois
    avisos; depois, um só no término, na espera e na aprovação, também após reabrir. Desligado o ntfy, o app volta a avisar. Aprovação que vence
    (90 s) ainda gera um lembrete do app, de propósito.
  - Junto: no app nativo, o 🔔 ligado mostra o nome do canal, com "Desligar avisos", em vez de desligar no toque.

## Fica para depois

| O quê | Onde |
|---|---|
| Windows | 3.0 |
| `install.sh` do Mac usando o pacote pronto (hoje usa git e Homebrew) | 3.0, junto com o comando de uma linha do Windows |
