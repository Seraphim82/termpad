# TermPad 3.0 — Roteiro de evolução

**Objetivo:** o termpad no **Windows**. Mac e Linux ficam prontos antes: o que falta no Linux, inclusive o app nativo do iPad ligado
a ele, é a versão 2.5 (`docs/ROADMAP-2.5.md`). Depois dela vem a 2.6, vários sistemas ao mesmo
tempo (`docs/ROADMAP-2.6.md`), e só então a 3.0 (ordem decidida pelo usuário em 2026-12-27).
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
- Ao fim dos dois itens: versão **3.0.0** (`package.json`, tag e Release). Publicar a Release é decisão do usuário.

## Itens, em ordem

### 1. Host Windows — 🟨 em andamento (`feat/versao-3.0`)

**Decidido pelo usuário em 30/12/2026:** o TermPad liga quando a pessoa entra na conta do Windows (sem administrador); a 3.0 é só o
Windows, e tela dividida, painel 🤖 único e arquivos entre sistemas ficam para a 3.1; a instalação é por uma linha no PowerShell, sem
instalador de janelas.

**Prova curta aprovada no iPad (30/12):** PowerShell com cores, botão do Windows azul, Claude, Codex e agy respondendo, troca de sistema e volta.

**Medido no Windows 11 de verdade:**
- O ConPTY que vem no `node-pty` (`useConptyDll`) preservou cor, link, mouse e OSC 52/133/7501; o do Windows foi mais lento e pareceu alterar alguns.
- Tarefa agendada "ao entrar" pode ser criada sem administrador. A política de scripts é `Restricted`: nada nosso depende de `.ps1`.
- O instalador do Codex falha dentro de uma aba comum; funciona com `powershell -NoProfile -Command "irm https://chatgpt.com/codex/install.ps1 | iex"`.

**Fase A, feito:** aba "PowerShell 1"; programa instalado depois aparece nas abas novas; pastas com segredo, caminhos de rede e nomes reservados
recusados; o PowerShell informa se está parado, o que roda e em que pasta (OSC 133 com a chave da sessão). **Falta:** permissão do arquivo da
chave, Git e editor no Windows, revisão do Codex e teste no iPad.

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
  - Aba com PowerShell pelo ConPTY; o nome automático da aba segue o shell (feito para o Linux no item 1 da 2.5).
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
  Conferir junto o selecionar, copiar e colar (corrigido na 2.5): se o ConPTY deixa passar o OSC 52 dos agentes, se arrastar com o
  trackpad copia para o iPad com o agente aberto e no PowerShell puro, e se colar várias linhas mantém as quebras.
- **Fase E — pacote do Windows:** alvo `win32-x64` em `src/pacote.ts` (Node oficial para Windows, binário do `node-pty`
  mantido, `termpad.cmd`), montado e testado na CI (`windows-latest`) e anexado à Release. Guia `INSTALL-WINDOWS.md` em
  português e inglês (`*.en.md`, coberto pelo `test/guias-idiomas.test.ts`) e o Windows no README.
- **Andamento (30/12/2026, madrugada):**
  - Provado no Windows 11 real: aba do PowerShell com nome, pasta e blocos 📦; IAs achadas sem religar; uso das três IAs; hooks de
    Claude, Codex, agy e Gemini; serviço que liga em segundos, volta se cair e se o supervisor morrer; portas 🔌 com liberar,
    fechar e queda forçada no Tailscale de verdade.
  - Corrigido no caminho: segredo no cartão por `arquivo::$DATA`; liberar porta recusava sempre e, ao fechar, podia deixar o
    `tailscale` solto com a porta aberta.
  - **Sem administrador (conta limitada, sem elevação), provado:** instalar pela linha única até o QR (19 s); pacote adulterado recusado;
    atualização quebrada volta à anterior; atualização boa; "Atualizar tudo" pela rota do app; arquivo da pessoa preservado; reinstalar
    por cima; comando `termpad` em janela nova; desinstalação completa com o PATH igual ao de antes.
  - Três passadas do Codex, tudo o que ele achou foi corrigido (a última correção ainda não voltou para ele).
  - Suíte no Windows, sem os arquivos que são só do Mac ou do Linux: 1025 passaram e 72 falharam. A lista inteira foi lida, e as
    suspeitas, examinadas uma a uma. Defeitos reais achados e corrigidos: "Novo projeto" (o comando era de bash), aspas do caminho
    de arquivo enviado e o atalho `ls -la`. O resto é do teste: permissão 0600, `/bin/sh`, nomes que o Windows proíbe, `HOME`, pasta
    temporária dentro de `AppData` (protegida de propósito).
  - "Novo projeto" provado numa aba real do PowerShell 5.1 com um `claude` de mentira. Falta com o Claude de verdade e mandar para a
    lixeira a pasta em que ele está aberto (o Windows pode recusar).
  - **Falta:** iPad (pergunta, blocos 📦, cartões, avisos, trocar de sistema); HTTPS pelo Tailscale no Windows; reinício de verdade do
    Windows; queda de energia no meio da troca; Windows 10; a CI, que só roda depois do push; e o `install.sh` do Mac com pacote pronto.
- Depois da fase E: o app nativo do iPad ligado ao Windows, com o mesmo teste do item 5 da 2.5.
- Não entra: Windows arm64 (sem máquina para testar; fica PENDENTE) e WSL (o objetivo é o Windows de verdade; quem usa
  WSL pode tentar o caminho do Linux, sem garantia).

### 2. Instalação de uma linha nos três sistemas — 🟨 falta a CI contra a Release 3.0.0
**Feito (30/12/2026):** Windows pela linha do PowerShell; no Mac, o `install.sh` usa o pacote pronto (só `curl`), confere o SHA-256, guarda a assinatura
do app do iPad e deixa git e Homebrew de reserva. Provado no Mac com o pacote publicado da 2.6.0, até antes do setup; a conta limpa fica PENDENTE.

Um comando só, colado no terminal, instala o termpad e termina no QR, sem administrador, sem git e sem npm.
Lido no código em 2026-12-27:
- **Linux:** o comando já existe (`curl ... install-linux.sh | bash`) e baixa o pacote pronto da Release com conferência do
  SHA-256 (item 12 da 2.0). O teste numa conta limpa, Fedora e Arch são o item 4 da 2.5.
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

## Defeitos achados no caminho (corrigir antes de publicar)

- ✅ **Cartão do agy não abria no modo `auto`** (visto no iPad com o Windows; a regra é a mesma nos três sistemas): ele avalia o comando por
  uns 6 s antes de perguntar, e o TermPad guardava o comando por 3 s. Agora guarda por até 60 s, e depois dos 3 s o cartão só abre se a pergunta
  na tela for exatamente a do comando guardado; senão, só o aviso "esperando você". Conferido no iPad com o Windows.
- ✅ **Atualização que voltava atrás no Windows depois de usar o Codex** ("falha ao registrar tarefa", 2026-12-30): a volta automática funcionou.
  Causa provada: a proteção do Codex no Windows dá às contas dela (`CodexSandboxUsers`) permissão na pasta onde ele roda; aberto na pasta da
  pessoa, isso inclui `~/.termpad`, onde fica a chave. A instalação tentava fechar a pasta com `Set-Acl`, que sem administrador falha. Agora usa
  outra forma, testada sem administrador. O motivo da falha também passou a aparecer na tela, e cada passo tem 20 s em vez de 6.
- ✅ **Fechar a pasta da chave também sem reinstalar:** o Codex pode reabrir `~/.termpad` cada vez que rodar na pasta da pessoa. O servidor confere ao
  ligar, quando a permissão da chave muda e a cada 5 min, e fecha de novo (`src/windows-private-state.ts`). Provado no Windows com uma permissão
  dada de propósito numa pasta de teste; falta ver com o Codex de verdade. Não impede que a pasta fique aberta por alguns segundos.
- ✅ **HTTPS do Tailscale no Windows** (2026-12-30): ligado por `termpad setup`, sem administrador; certificado válido e aba aberta pelo endereço novo.
  O primeiro acesso demorou mais de 24 s, até o certificado ficar pronto. No iPad: conectado pelo QR novo, e o TP Avisos recebeu o teste do Windows.
- ✅ **TP Avisos mostrava dois "Mac (macbook-air-de-luis)" iguais** (visto no iPad): dois servidores no mesmo computador, em portas diferentes, ficam
  com o mesmo nome na lista. Agora a porta aparece quando não é a comum; falta conferir no iPad.
- ✅ **Aviso com o iPad bloqueado, no Windows, pelo TP Avisos:** conferido no iPad. Com o app parado no Mac, o toque abriu o TermPad já no Windows.
- ⏸ **Tocar no aviso do ntfy abre o ntfy, não o TermPad:** não será corrigido agora. Decisão do usuário em 2026-12-30: não vai usar o ntfy; o
  caminho é o "TP Avisos", que já abre o TermPad no computador certo e no Windows depende do HTTPS do Tailscale. Se voltar: campo `click` do ntfy
  com `termpad://abrir`.
- ✅ **Reinício de verdade do Windows** (2026-12-30): o TermPad voltou sozinho, em cerca de 50 s desde o início do Windows. Achado: em "Reiniciar", o
  Windows 11 pode abrir a sessão da pessoa sozinho e deixá-la bloqueada; o TermPad ligou aí, 1 min antes de ela entrar. Conferir se os guias
  dizem isso; depois de "Desligar" ou queda de energia, o esperado é só ligar quando a pessoa entrar (não provado).
- ✅ "Novo projeto" com o Claude de verdade e aviso do ntfy com o iPad bloqueado: conferidos no iPad com o Windows.
- ✅ **Revisão do Codex nos commits de 2026-12-30** (b9f26b9 a d9e128c): 4 achados graves, todos corrigidos com teste. (1) A comparação do cartão do agy
  ignorava espaços e podia trocar o alvo; agora é letra por letra, e comando quebrado em duas linhas na tela só avisa, sem botões. (2) A espera
  de uma pergunta podia abrir o cartão na pergunta seguinte; agora cada pergunta tem a sua vez, que uma tecla ou estado novo encerra. (3) Pasta
  com `$`, crase, `%` ou `&` no nome era interpretada pelo PowerShell no aviso do Codex; agora o caminho vai codificado. (4) A vigia da pasta da
  chave só ligava no serviço; agora liga também com `npm start`.
  Na conferência, o Codex deu 1 a 3 como resolvidos e apontou mais dois pontos, também corrigidos: o servidor do Windows agora espera a pasta da
  chave ser fechada antes de aceitar conexões (até 8 s; se a conferência falhar, liga assim mesmo e avisa no log, para a pessoa não ficar sem
  acesso), e o ajuste do `codex` na aba reconhece também o aviso codificado.
- **Versão 3.0.0 preparada (2026-12-30):** número, notas (`docs/NOTAS-3.0.0.md` e `.en.md`), READMEs, guias e PDFs nos dois idiomas; `npm run verify`
  verde no Mac. Instalada no Windows de teste a e7c11e8, com o cartão do agy repetido no iPad. Falta: push, PR, CI (a primeira do Windows), merge,
  tag, publicação, app do iPad e servidores.
- iPad com o Windows, 2026-12-30: aprovados a troca pela linha única, a pergunta na aba nova, os blocos 📦 e o cartão de aprovação do Claude.
- ✅ **Cartão do Codex não aparecia no Windows** ("hook exited with code 1", visto no iPad): o Codex 0.180 roda os avisos no PowerShell, e o
  comando começava com aspas, que ali é erro. Agora começa pelo `cmd.exe`, que vale no PowerShell e no `cmd`. O ajuste do `codex:setup` também
  não existia no Windows: as abas já abrem com ele quando os avisos do Codex estão ligados. Conferido no iPad com o Codex
  de verdade.
- ✅ **A primeira aba voltava sem a pergunta** (relatado pelo usuário em 2026-12-30, nos três sistemas), depois de reiniciar o servidor e dar ⌘R.
  Causa provada com servidor e zsh de verdade: sem nenhuma sessão viva, a página recriava a última aba por um caminho que nunca pedia a pergunta.
  A causa suposta antes (terminal ainda abrindo) estava errada. Prova em `test/start-browser.ts`; falta conferir no iPad.

- ✅ **PowerShell 7 (CI do Windows, 2026-12-30):** aberto a partir dele, o termpad herdava `PSModulePath`, e o PowerShell 5.1 do
  Windows não conseguia fechar a pasta da chave. A variável não passa mais para ele nem para as abas.
- ✅ **Fim de linha:** o pacote montado no Windows do GitHub levava CRLF; o `.gitattributes` fixa LF (menos em `*.cmd`).
- ✅ **`install.sh` sobre um pacote que já existe (revisão do Codex):** quem troca é o `termpad update`; se a instalação estiver
  quebrada, a pasta de antes fica guardada ao lado, nunca apagada.
- ⬜ **`termpad update` e arquivos da pessoa em subpastas (revisão do Codex):** hoje ele guarda a pasta antiga só se houver algo
  novo no primeiro nível; `~/termpad/docs/minhas-notas.txt` iria embora. Já era assim nas versões publicadas.
- ⬜ **`termpad update` troca a pasta com o serviço ainda ligado** e reinicia logo depois. Avaliar parar antes (as abas fecham igual).
- ⬜ **O mesmo no `install-linux.sh` e no `postinstall` do `.pkg`:** já era assim antes da 3.0. Reinstalar por cima apaga arquivos
  que a pessoa tenha guardado em `~/termpad`. Usar o mesmo caminho do Mac.

- ✅ **Vídeo da 3.0** (português e inglês), aprovado pelo usuário em 2026-12-30 e anexado à Release 3.0.0. Texto em
  `docs/VIDEO-NARRACAO-3.0.md`. Na página do projeto e na Release, o inglês vem primeiro e o português depois (pedido dele).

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
