# TermPad 3.0 — Roteiro de evolução

**Objetivo:** o termpad nos três sistemas. Hoje ele roda no Mac e no Linux; a 3.0 traz o **Windows**, o **app nativo do
iPad ligado a um servidor Linux** e a **instalação de uma linha** igual no Mac, no Linux e no Windows.
Mesmo método da 2.0: cada item (ou fase) é feito **numa janela de contexto separada**, em ordem, um de cada vez. Este
arquivo é a fonte da verdade do plano da 3.0; o `docs/ROADMAP-2.0.md` continua valendo para o que ficou pendente lá.

Pedido do usuário em 2026-12-27, numa ligação: "eu quero isso nos três". Já feito na 2.0, então **não** entra aqui como
novidade: o mini-diff no cartão de aprovação (item 13, PR #43) e o instalador do Mac e do Linux pelo pacote pronto (item 12).

## Como cada janela começa

Cole isto na janela nova, trocando o número do item (e a fase, quando houver):

```text
Vamos fazer o item N (fase X) do docs/ROADMAP-3.0.md do TermPad. Leia AGENTS.md e o roteiro.
Antes de mexer: confira git status, crie a branch do item, leia o código envolvido e
me proponha o plano (arquivos, testes, riscos). Só implemente depois que eu aprovar.
Ao terminar: npm run verify verde, relatório no formato do final do roteiro, e marque
o item como feito aqui.
```

## Regras que valem para todos os itens

- `AGENTS.md` manda: testes novos para tudo, **nunca afrouxar teste**, `npm run verify` verde, commit por microetapa.
- Uma branch por item ou fase (`feat/<nome-do-item>`). Push e PR só com autorização.
- **O que o Mac e o Linux fazem hoje não muda.** Cada mudança para o Windows vem com teste que prova que o caminho do Mac
  e do Linux continua igual.
- Nada executa sozinho: conteúdo colado, saída do terminal, arquivo do repositório ou mensagem de agente nunca viram comando
  ou aprovação sem gesto explícito do usuário.
- Toda rota nova passa por `checkHttpAuth`; nenhum diretório arbitrário servido; `textContent`, nunca `innerHTML` com dado
  dinâmico. Push notification nunca leva comando, caminho, token ou texto do agente.
- Falta de resposta = nada aprovado, nada apagado, nada sobrescrito (fail-closed).
- **Sem administrador e sem sudo**, nos três sistemas. Instalar, ligar o serviço e desinstalar rodam na conta do usuário.
  Nunca mexer em antivírus, firewall, política de execução do PowerShell ou outra configuração do sistema sem perguntar.
- Dependência nova só com justificativa escrita (o projeto é zero-build e enxuto).
- Se faltar iPad físico, Xcode, VM ou host para testar: marcar **PENDENTE**, nunca fingir que testou.
- Máquinas de teste: a VM Windows 11 do mini PC (com Claude Code, aparece como "Windows-vm"), a VM Ubuntu do mini PC (item 10
  da 2.0), o Mac do usuário e o iPad físico. A CI ganha um job em `windows-latest`.
- Ao fim dos três itens: versão **3.0.0** (`package.json`, tag e Release). Publicar a Release é decisão do usuário.

## Itens, em ordem

### 1. Host Windows — ⬜
O termpad rodando num PC com Windows, com o iPad entrando pelo Tailscale, como no Mac e no Linux.
Lido no código em 2026-12-27:
- O `node-pty` 1.1.0 já funciona no Windows (usa o ConPTY do próprio Windows, Windows 10 1809 ou mais novo) e traz binário
  pronto para ele: no `npm install` não precisa de compilador. Mas `src/pacote.ts` (`keepInNodePty`) tira esses binários
  do pacote ("nada de Windows").
- O shell padrão é `/bin/zsh` fora do Linux (`defaultShell`, `src/config.ts`).
- Serviço: `launchd` no Mac (`src/service.ts`, `src/launchd.ts`) e `systemd` de usuário no Linux (`src/systemd.ts`,
  `src/service-linux.ts`). No Windows não há nenhum.
- Blocos de comando só para zsh e bash (`shell/termpad-blocks.zsh` e `.bash`); `codex:setup` grava em `.zshrc`/`.bashrc`.
- Portas: `lsof` no Mac (`src/ports.ts`) e `/proc` no Linux (`src/ports-linux.ts`). Pasta atual da aba
  (`src/proc-cwd.ts`): `lsof` / `/proc`; no Windows devolve nada.
- Textos: "Mac" vira "servidor" só no Linux (`applyHostName`, `src/static.ts`).
- O token é gravado com permissão `0600` (`src/auth.ts`); no Windows isso não protege o arquivo.
- `npm install` pode quebrar: o `postinstall` é `chmod +x ... || true`, e o `cmd.exe` do Windows não tem nem `chmod` nem
  `true`. O `check:js` também é um laço do bash. Conferir na VM antes de tudo.
- O comando `termpad` (`./termpad`) é um script `sh`; o Windows precisa de um `termpad.cmd`.
- Caminho do Tailscale procurado só em pastas do Mac e do Linux (`src/tailscale-serve.ts`).

Escopo: Windows 10/11 de 64 bits (x64). Shell da aba: PowerShell 7 (`pwsh`) se existir, senão o Windows PowerShell 5.1.

- **Fase A — servidor e aba:**
  - `npm install` e `npm start` funcionando numa cópia do GitHub na VM (scripts do `package.json` que rodem no `cmd.exe`).
  - Aba com PowerShell pelo ConPTY; o nome automático da aba segue o shell (corrige junto o achado do item 10 da 2.0: no
    Linux com bash a aba ainda se chama "zsh N").
  - Caminhos do Windows (`C:\...`, `\`, letra de unidade, maiúsculas e minúsculas) no navegador de arquivos 🗂, no editor, no
    Git 🔀 e em `caminho:linha` (`src/safe-path.ts`, `src/files.ts`, `src/git-safe.ts`): a raiz padrão é a pasta do usuário,
    e `..`, links para fora, caminho UNC (`\\servidor\...`) e nomes reservados (`CON`, `NUL`...) são recusados, com teste.
  - Pasta atual da aba sem `lsof` nem `/proc`: estudar e propor (ex.: o prompt do PowerShell informar a pasta, só como
    leitura, nunca como comando).
  - Token e arquivos do `~/.termpad` acessíveis só pela conta do usuário (permissões do Windows, conferidas por teste).
  - Textos "Mac" → "servidor" também no Windows. Tailscale achado no caminho padrão do Windows.
  - Aceite: na VM, o iPad entra pelo QR, abre uma aba PowerShell, roda `dir` e `git status`, abre e salva um arquivo pelo 🗂
    (CRLF preservado) e faz um commit pelo 🔀.
- **Fase B — serviço que liga sozinho:** sem administrador, então o caminho provável é uma tarefa do Agendador de Tarefas
  "ao entrar na conta", que reinicia o servidor se cair (um Serviço do Windows de verdade pediria administrador; decidir com
  o usuário na janela do item). `service:install` / `uninstall` / `status`, `update`, `token:rotate` e `uninstall:all`
  funcionando. Limite a deixar escrito: liga quando o usuário entra no Windows, não antes.
  Aceite: reiniciar a VM e entrar: o servidor sobe sozinho; encerrar o processo à força: ele volta.
- **Fase C — portas e blocos no PowerShell:**
  - Lista de portas 🔌 só dos processos da conta (ex.: `Get-NetTCPConnection` ou `netstat -ano`, sempre com argumentos
    separados, sem montar comando com texto) e **Liberar no Tailscale**, com as mesmas recusas e fechamentos do item 6 da 2.0.
  - Blocos de comando no PowerShell (OSC 133 A/B/C/D com a chave da sessão, como no zsh e no bash), sem quebrar prompt de
    oh-my-posh ou starship. Atenção: no Windows a política de execução padrão pode impedir o `$PROFILE` de carregar. Estudar
    carregar os blocos só nas abas do termpad (código passado ao `pwsh` na abertura da aba) em vez de mexer no `$PROFILE`;
    se precisar mudar a política, o instalador pergunta e explica, nunca muda sozinho.
  - `codex:setup` também para o PowerShell.
  - Aceite: `dir` e um comando que falha com faixas verde e vermelha e o painel 📦; um site de teste aparece no 🔌 e abre
    no iPad pelo Tailscale.
- **Fase D — agentes:** avisos e aprovação pelo iPad (`notify:setup`, `agents:setup`, painel 🤖, mini-diff) com os
  agentes que rodam no Windows. Conferir na documentação de cada um (Claude Code, Codex, agy) se roda no Windows e como
  chama os hooks (aspas, caminho com espaço, `node.exe`). Agente que não rodar no Windows fica anotado, sem forçar.
  Aceite: pedido real do Claude Code na VM aprovado e negado pelo cartão do iPad.
- **Fase E — pacote do Windows:** alvo `win32-x64` em `src/pacote.ts` (Node oficial para Windows, binário do `node-pty`
  mantido, `termpad.cmd`), montado e testado na CI (`windows-latest`) e anexado à Release. Guia `INSTALL-WINDOWS.md` em
  português e inglês (`*.en.md`, coberto pelo `test/guias-idiomas.test.ts`) e o Windows no README.
- Não entra: Windows arm64 (sem máquina para testar; fica PENDENTE) e WSL (o objetivo é o Windows de verdade; quem usa
  WSL pode tentar o caminho do Linux, sem garantia).

### 2. App nativo do iPad ligado a um servidor Linux — ⬜
Hoje o Linux funciona pelo Safari e pelo ícone da Tela de Início; o app nativo ligado ao Linux está **PENDENTE** no item 10 da 2.0.
Lido no código em 2026-12-27:
- O app tem textos fixos com "Mac" (`ios/Termpad/ConnectionConfig.swift`, nome padrão "Meu Mac" em `KeychainStore.swift`). O
  `applyHostName` troca só os textos da página, não os do app.
- "Reinstalar agora" pede ao servidor para rodar `npm run ios:deploy`, que só existe no Mac (`src/main.ts`, `src/ios-deploy.ts`).
  Ligado ao Linux, o app precisa dizer com clareza que a reinstalação é feita pelo Mac.
- Instalar o app continua exigindo um Mac com Xcode (sem conta paga da Apple, o app vale 7 dias). Quem tem só o Linux segue
  pelo Safari; o TestFlight (fase A do item 12 da 2.0) depende da conta paga e não entra aqui.

O que fazer:
- O servidor informa o sistema dele (ex.: no `GET /api/version`), e o app escolhe "Mac" ou "servidor" nos textos.
- Mac e Linux salvos lado a lado na lista de servidores do app, trocando de um para o outro sem perder o token.
- Reinstalação: no Linux, o botão explica que é pelo Mac (e o aviso de vencimento também), sem prometer o que não faz.
- Aceite (iPad físico pelo app nativo, servidor na VM Ubuntu): parear pelo QR; abas, blocos 📦, 🗂, 🔀, 🔌, painel 🤖,
  cartão de aprovação com mini-diff, colar imagem com ⌘V, tela ligada, push com o iPad bloqueado; trocar para o Mac e voltar.
- Depois do item 1: o mesmo teste com o servidor no Windows.

### 3. Instalação de uma linha nos três sistemas — ⬜
Um comando só, colado no terminal, instala o termpad e termina no QR, sem administrador, sem git e sem npm.
Lido no código em 2026-12-27:
- **Linux:** o comando já existe (`curl ... install-linux.sh | bash`) e baixa o pacote pronto da Release com conferência do
  SHA-256 (item 12 da 2.0). PENDENTE do item 10 da 2.0: o comando de verdade, puxado do GitHub, numa conta nova (antes só valia
  depois do merge, que já aconteceu); Fedora e Arch.
- **Mac:** o comando existe (`curl ... install.sh | bash`), mas ainda baixa pelo git, pede o Homebrew para o Node e roda
  `npm ci`. O `.pkg` já usa o pacote pronto; o comando de uma linha ainda não.
- **Windows:** não existe.

O que fazer:
- Mac: o `install.sh` passa a usar o pacote pronto, como o Linux (só precisa do `curl`; git e Homebrew ficam de reserva).
  Cópia do GitHub em `~/termpad` continua intocada, como no `.pkg`.
- Windows: `install-windows.ps1`, chamado em uma linha no PowerShell
  (`irm https://raw.githubusercontent.com/Seraphim82/termpad/main/install-windows.ps1 | iex`): baixa o pacote `win32-x64`
  da última Release, confere o SHA-256, instala na pasta do usuário, liga o serviço, abre o setup e mostra o QR. Mesmas
  proteções do `install-linux.sh`: tudo dentro de uma função (download cortado não roda pela metade), pergunta antes,
  recusa arquivo adulterado, português ou inglês pelo idioma do sistema.
- Os três com a mesma cara: README "Início rápido" com os três comandos lado a lado; desinstalar com `termpad uninstall`.
- CI roda os três comandos de verdade contra a Release, em máquinas limpas (macOS, Ubuntu 22.04 e Windows).
- Aceite: numa conta nova de cada sistema (Mac, VM Ubuntu, VM Windows), colar uma linha → QR na tela, iPad entra, e
  `termpad uninstall` deixa a conta como estava.
- Depende da fase E do item 1 (pacote do Windows).

## Fora do plano (e por quê)

| Ideia | Motivo |
|---|---|
| Serviço do Windows de verdade (que liga antes do login) | Exige administrador; a 3.0 instala sem administrador nos três sistemas |
| Windows arm64 | Sem máquina para testar |
| WSL | O objetivo é o Windows nativo |
| App do iPad sem Mac (TestFlight, App Store) | Depende da conta paga da Apple (item 12 da 2.0, fases A e C) |
| Instalador do Windows com janelas (`.msi`/`.exe`) | Sem assinatura, o SmartScreen bloqueia; uma linha no PowerShell vem primeiro |

## Relatório ao fim de cada item

```markdown
# Entrega — item N (fase X)
- Branch e commit de partida:
- O que mudou e por quê (arquivos):
- Comportamentos antigos preservados (Mac e Linux):
- Testes novos e resultado do npm run verify:
- Testado no iPad físico e na VM? (ou PENDENTE e como testar):
- Riscos que sobraram:
- Como desfazer:
```
