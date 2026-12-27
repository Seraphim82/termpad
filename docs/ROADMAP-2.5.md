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

### 2. App do iPad — ⬜
- Textos "Mac" ou "servidor" conforme o servidor conectado. Servidor antigo, que não informa o sistema: continua "Mac".
- "Reinstalar agora" e o aviso de vencimento, ligados ao Linux, explicam que a reinstalação é feita pelo Mac.
- Mac e Linux lado a lado na lista, trocando de um para o outro sem perder o token.
- Junto: o texto de `describeProvisionExpiry` (`src/ios-deploy.ts`). Renovar antes do vencimento **funciona** desde 2026-12-26 (PR #49):
  nas últimas 48 h o comando pede assinatura nova sozinho; antes disso, só com `npm run ios:deploy -- --renovar`. O texto para mais de
  2 dias ainda manda rodar o comando simples, que não renova. O aviso do app, na véspera, está certo.
- Aceite: testes da lógica do Swift e build do iOS verdes. O teste no iPad é o item 5.

### 3. Agentes no Linux — ⬜
- Na VM Ubuntu: Claude Code, Codex e agy instalados na conta, com o login feito pelo usuário.
- `notify:setup`, `agents:setup`, `blocks:setup` e `codex:setup` de verdade.
- Aceite: com cada agente, aviso, pedido aprovado e negado pelo cartão, mini-diff e estado no painel 🤖. Agente que não rodar no
  Linux fica anotado, sem forçar.

### 4. Instalação e portas — ⬜
- O comando de uma linha puxado do GitHub, numa conta limpa: do zero ao QR, e a desinstalação deixa a conta como estava.
- Fedora e Arch em contêiner na CI. O serviço (systemd) e o iPad nessas duas ficam **PENDENTES** se não houver máquina.
- Liberar porta pelo 🔌 com o operador do Tailscale configurado (pede `sudo` uma vez, feito pelo usuário) e a mensagem certa sem ele.

### 5. iPad físico com o servidor na VM Ubuntu — ⬜
- Reinstalar o app e parear pelo QR; abas, blocos 📦, 🗂, 🔀, 🔌, painel 🤖, cartão com mini-diff, colar imagem com ⌘V, tela
  ligada, aviso com o iPad bloqueado; trocar para o Mac e voltar.

### 6. Versão 2.5.0 — ⬜
- `package.json`, guias em português e inglês, PDFs, tag e Release. Push, PR e tag com autorização; quem publica é o usuário.

## Correções achadas no caminho

- ⬜ **Selecionar, copiar e colar no iPad (relato do usuário, 2026-12-27):** "no ipad ele não reconhece o selecionar copiar e colar". Falta
  saber se foi com o dedo ou com o trackpad, e no app ou no Safari. Lido no código, ainda não reproduzido:
  - Com um programa que captura o mouse (o Claude Code pode fazer isso), arrastar com o trackpad não seleciona no termpad: só com
    Option (⌥) + arrastar. Se o programa seleciona sozinho e copia por OSC 52, o termpad ignora.
  - No app nativo, a cópia com o dedo vai pelo canal `termpadCopy`, porque a gravação pela página dizia "copiado" e o iPad ficava com o
    texto antigo (item 11 da 2.0). A cópia com mouse ou trackpad (`createTerminalClipboard`, `public/keys.js`) ainda usa a gravação pela página.
  - Ideia: a cópia com trackpad usar o mesmo canal do app; aceitar OSC 52 só para gravar (nunca responder leitura), com limite e aviso.

## Fica para depois

| O quê | Onde |
|---|---|
| Windows | 3.0 |
| `install.sh` do Mac usando o pacote pronto (hoje usa git e Homebrew) | 3.0, junto com o comando de uma linha do Windows |
