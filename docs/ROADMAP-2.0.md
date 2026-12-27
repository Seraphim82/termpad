# TermPad 2.0 — Roteiro de evolução

**Objetivo:** abrir o Mac cada vez menos. Cada item abaixo é feito **numa janela de contexto separada**,
em ordem, um de cada vez. Este arquivo é a fonte da verdade do plano (substitui o antigo
"Plano Diretor v1.1", cujas ideias úteis de segurança já estão incorporadas aqui).

## Como cada janela começa

Cole isto na janela nova, trocando o número do item:

```text
Vamos fazer o item N do docs/ROADMAP-2.0.md do TermPad. Leia AGENTS.md e o roteiro.
Antes de mexer: confira git status, crie a branch do item, leia o código envolvido e
me proponha o plano (arquivos, testes, riscos). Só implemente depois que eu aprovar.
Ao terminar: npm run verify verde, relatório no formato do final do roteiro, e marque
o item como feito aqui.
```

## Regras que valem para todos os itens

- `AGENTS.md` manda: testes novos para tudo, **nunca afrouxar teste**, `npm run verify` verde, commit por microetapa.
- Uma branch por item (`feat/<nome-do-item>`). Push e PR só com autorização.
- Nada executa sozinho: conteúdo colado, saída do terminal, arquivo do repositório ou mensagem de agente nunca viram comando ou aprovação sem gesto explícito do usuário.
- Toda rota nova passa por `checkHttpAuth`; nenhum diretório arbitrário servido; `textContent`, nunca `innerHTML` com dado dinâmico.
- Push notification nunca leva comando, caminho, token ou texto do agente: só o tipo do aviso. Detalhes só dentro do app, por canal autenticado.
- Falta de resposta = nada aprovado, nada apagado, nada sobrescrito (fail-closed).
- Dependência nova só com justificativa escrita (o projeto é zero-build e enxuto).
- Se faltar iPad físico, Xcode ou host para testar: marcar **PENDENTE**, nunca fingir que testou.

## Itens, em ordem

### 1. Colagem segura / Composer — ✅ (branch `feat/colagem-segura`; testado no iPad pelo Safari em 2026-12-16)
Dor real (a-Shell): colar script multilinha executava linhas soltas.
- Colagem com várias linhas abre um editor: **Inserir** (sem Enter), **Executar** (após revisão) ou **Salvar como arquivo** no host.
- Mostra destino (host, aba, pasta) e número de linhas. Preserva bytes: aspas, emoji, CRLF, heredoc, tabs.
- Avisa (sem bloquear) caracteres de controle/ESC e comandos destrutivos óbvios — aviso, não garantia.
- Em app de tela cheia (vim, agentes) colagem literal, sem transformar o texto.
- Aceite: script Python de 30 linhas salvo byte a byte; nenhuma linha roda antes de Executar.

### 2. Aprovar ou negar agente pelo iPad — 🟨 fase A ✅ (branch `feat/aprovar-pelo-ipad`; testada no iPad físico em 2026-12-16: Claude Code e Codex, pelo ícone da Tela de Início); fase B ✅ (branch `feat/aprovar-agy-gemini`; testada no iPad físico em 2026-12-18); fase C feita, ⚠️ não testada; fase D ✅ (branch `feat/responder-na-aba`; testada no Chrome do Mac e no iPad físico pelo app nativo em 2026-12-26)
Antes, o aviso chegava na hora (hook `PermissionRequest`, `src/claude-hook.ts`), mas o hook **nunca decidia**.
Fase A feita: hook `approve` + `POST /api/approval` + painel no iPad, espera de 90 s (escolha do usuário), botão "Sempre" removido.
Teste no iPad achou e corrigiu: (1) a pergunta também aparece no terminal na hora, e responder lá não encerrava o pedido
no iPad; agora uma tecla de verdade na aba (ou "terminou"/"esperando") encerra; (2) mexer o mouse escondia o aviso;
(3) respostas automáticas do terminal às consultas do Claude Code (ESC [ c) contavam como tecla. Codex só chama o hook se ele
estiver ligado em `/hooks` (o do NotchNook segue desligado). Para testar, o Claude precisa estar fora do modo automático
(`claude --permission-mode default`) e o Codex sem escrita (`codex -s read-only -a on-request`).

Fases B e C (perguntas feitas aos próprios agentes em `docs/prompts-item2-agentes.md`; documentação conferida em 2026-12-18):
agy 1.6.0 e Gemini CLI 0.74.0 não têm hook que espera a decisão e devolve "permitido" sem perguntar de novo. Por isso o
cartão responde à pergunta que **já está no terminal**, digitando a tecla dela na aba (`ANSWER_KEYS`, `src/approvals.ts`).
Prazo vencido, tecla sua na aba ou agente que já saiu da pergunta = nada é digitado. Nunca Enter.
- Fase B — agy: o `PreToolUse` (`matcher: "*"`, em `~/.gemini/config/hooks.json`, grupo `termpad-approval`) só conta ao
  termpad qual ferramenta vem a seguir (`POST /api/agent-prompt`, guardada 3 s só na memória) e devolve `{}` na hora. Quem
  abre o cartão é o próprio agy, quando mostra a pergunta (OSC 7501 `blocked:permission`). Permitir uma vez = `1`
  ("1. Yes, run command"), Negar = Esc ("Interrupted"): conferido num pedido real do agy 1.6.0, com o hook de verdade
  (a pergunta chega ~20 ms depois da ferramenta). Sem a ferramenta do hook (hook não instalado, "confiar nesta pasta",
  OSC impresso por um `cat`): só o aviso "esperando você", sem cartão.
  Teste no iPad físico (servidor de teste na porta 7682, `agy --mode accept-edits`), 2026-12-18: os 6 passos passaram:
  (1) "confiar nesta pasta" = só o aviso; (2) Permitir uma vez criou o arquivo; (3) Negar = "User declined"; (4) responder
  no terminal fechou o cartão sem digitar nada; (5) com o iPad bloqueado chegou o push sem o comando e o cartão esperava
  ao abrir; (6) 90 s sem resposta = "Tempo esgotado", nada digitado e a pergunta ficou no terminal.
- Fase C — Gemini CLI: a Notification `ToolPermission` (em `~/.gemini/settings.json`, `timeout` em ms) dispara com a
  pergunta na tela. O Gemini não deixa hook aprovar, então o cartão só tem **Negar** (Esc) e **Abrir aba**. ⚠️ Não testado:
  o Gemini CLI 0.74.0 recusa a conta pessoal ("no longer supported for Gemini Code Assist for individuals… migrate to the
  Antigravity suite"); só funciona com conta Google Cloud/Enterprise.
- Instalação: `npm run notify:setup` (mostra, pergunta e faz backup de cada arquivo; `notify:remove` tira só o do termpad).
  O botão 🔔 do app continua ligando só Claude Code e Codex.
- OpenCode e Cursor CLI: fora, por decisão do usuário (2026-12-18).
- O que está sendo aprovado (comando/arquivo) aparece só no app, nunca no push. Decisão vale uma vez, ligada ao pedido (ID
  único); repetida ou expirada é rejeitada. Sem botão "permitir tudo".
- Fase D — modo genérico para agentes sem hook (ex.: Aider), plano aprovado em 2026-12-26: botão 💬 (e paleta) abre um painel preso à
  aba ativa, com as últimas 14 linhas da tela ao vivo (`public/reply.js`) e teclas de uma lista fechada: y, n, 1, 2, 3, ↑, ↓, Esc e
  Enter. Um toque = uma tecla; o Enter vai sempre sozinho, então, se o agente já saiu, a letra aparece na linha de comando antes de
  qualquer confirmação. No toque a tela é lida de novo: se não for a mostrada, ou se mudou há menos de 0,7 s, nada vai. Também não vai
  sem conexão ou com cartão de aprovação aberto na aba; trocar de aba fecha o painel. Só no cliente: servidor e app nativo não mudam.
  Limite: o termpad não sabe que esses agentes estão perguntando, então não há aviso nem push.
  Teste no Chrome do Mac (porta 7683, `HOME` de teste, programa que imita a pergunta do Aider), 2026-12-26: 13 passos. ⚠️ Aider de
  verdade não testado (não está instalado neste Mac).
  Teste no iPad físico pelo app nativo (servidor de teste na porta 7682), 2026-12-26: o **y** aparece na pergunta sem confirmar e o
  **Enter** do painel confirma; com a tela mudando os botões ficam apagados e nenhum toque chega; depois que o programa sai, a letra só
  fica na linha de comando, sem rodar (limpar com ^C); com um cartão real do Claude Code aberto, o painel manda responder pelo cartão e
  volta depois do Negar. Trocar de aba fechar o painel foi conferido no Chrome. Não testado: Safari.

### 3. Reconexão sem perda — ✅ (branch `feat/reconexao-sem-perda`; testado no iPad físico pelo Safari em 2026-12-16)
Antes, a saída voltava pelo scrollback (`src/sessions.ts`) inteira a cada reconexão: a tela era apagada e redesenhada,
sem garantia de não perder/duplicar.
Feito: cada `{ t: "o" }` leva `n` (posição no fluxo); o app reconecta com `&from=n` e o `{ t: "s" }` responde
`r: "resume"` (só o que falta, sem apagar a tela) ou `r: "gap", gap: N` (redesenha o que sobrou e avisa a perda).
Sem `from`, ou com `from` inválido, fica como antes. Entrada nunca é reenviada (sem fila; testado).
Teste no iPad (servidor de teste na porta 7682 com `TERMPAD_SCROLLBACK=20000`), os 3 passaram: (1) contagem longa com o
iPad bloqueado no meio continua sem pular, repetir nem piscar; (2) saída demais com o iPad fora mostra o aviso amarelo de
perda e o que sobrou; (3) `date >> arquivo` seguido de várias reconexões grava uma linha só (entrada não é reenviada).
- Estender o protocolo atual (chaves curtas `t`, `d`): número de sequência na saída e "continue a partir de N" ao reconectar. Não criar protocolo novo.
- Se o trecho já saiu da memória, avisar ("parte da saída se perdeu") em vez de fingir.
- **Nunca reenviar entrada** depois de reconectar.
- Compatível com app e PWA antigos.

### 4. Arquivos e editor — ✅ (branch `feat/arquivos-e-editor`; testado no iPad físico pelo Safari em 2026-12-16/17)
Feito: botão 🗂 na barra → pastas da raiz (`TERMPAD_FILES_DIR`, padrão `$HOME`; `off` desliga) → editor de texto
(UTF-8 até 1 MB; binário/Latin-1 não abre). Salvar = temporário + fsync + rename, mantendo a permissão; leva a versão
(hash) de quando abriu e responde 409 se o arquivo mudou por fora (Recarregar / Sobrescrever com dois toques).
Conferência dupla logo antes do rename (link fixa o arquivo atual) e releitura depois (avisa se outro programa gravou).
Versão substituída vai para `~/.termpad/backups` (0700/0600, 20 por arquivo, 7 dias) e "Desfazer último salvar" volta
em vários níveis; sem backup possível, nada é gravado. `.git/` e quebras de linha misturadas: só leitura; CRLF preservado.
`caminho:linha[:col]` na saída abre o editor na linha; relativo usa a pasta atual da aba (lsof / `/proc`), sempre dentro
da raiz. Testado no Chrome do Mac (servidor de teste na porta 7683): link do `grep -rn`, salvar CRLF + emoji byte a byte,
conflito, Sobrescrever, Desfazer, pastas protegidas escondidas, fechar sem salvar pergunta.
Teste no iPad físico pelo Safari (servidor de teste na porta 7682, pasta `~/termpad-teste-item4`), 2026-12-16: 13 de 14
passaram (pastas, teclado virtual sem cobrir o Salvar, Magic Keyboard, CRLF, conflito, Sobrescrever, Desfazer, fechar sem
salvar, link com o dedo, link relativo, bloqueios, arquivo de ~1 MB e recusa do de 2,5 MB). O 12 falhou como previsto: com o
Claude Code aberto, ele pega o toque e o link não abre. Contorno: campo **Abrir caminho** no topo do painel (`src/app.ts:12`,
`~/proj/README.md` ou uma pasta; relativo = pasta da aba ativa; aceita crases/aspas/parênteses copiados da resposta do Claude).
O link antigo (de antes de um `cd`) agora explica: "Não encontrado a partir da pasta atual da aba (~/proj/src)".
Reteste no iPad (2026-12-17): campo Abrir caminho, mensagem de link antigo e abrir pasta pelo campo passaram; e, na
segunda tentativa, o toque no link dentro da resposta do Claude Code também abriu (1º toque sublinha, 2º abre).
- Navegar pastas do host, abrir e editar texto, salvar com troca atômica e aviso se o arquivo mudou por fora.
- Raiz permitida explícita; bloquear `..`, symlink para fora e caminhos estranhos. Arquivo binário não abre como texto.
- Clicar em `arquivo:linha` na saída abre no editor (só dentro da raiz permitida).

### 5. Git e diff — ✅ (fase A: branch `feat/git-e-diff`, testada no iPad físico pelo Safari em 2026-12-17; fase B: branch `feat/pack-agentes`, testada nos três agentes em 2026-12-17)
Feito (fase A): botão 🔀 na barra → painel do repositório da aba ativa (pasta atual via lsof, como no item 4) ou de um
caminho digitado. Status por `status --porcelain=v2 -z --branch`; diff colorido preparado/não preparado (arquivo novo
aparece inteiro, binário avisado, corte em 1 MB); número da linha nova abre o editor do item 4. **Preparar**/**Tirar**
por arquivo (`add` / `restore --staged`, com `:(literal)` e `--`; caminho só vale se estiver no status). Commit leva a
"impressão" do que estava preparado na revisão (HEAD + `diff --cached --raw`) e, para não sobrar janela de
milissegundos (ideia do usuário, "imprimir uma cópia"), é feito numa **cópia do índice**: confere a impressão na cópia,
roda as checagens do TermPad nela, `write-tree` + `commit-tree`, e o branch só anda com `update-ref HEAD <novo> <antigo>`.
O que o agente preparar durante o commit fica preparado, fora dele; se o agente fizer commit no meio, 409 e o commit
dele fica intacto (testes "corrida 1" e "corrida 2", que falham no código anterior). Push em dois toques mostra remoto, URL (sem credencial) e commit; envia exatamente aquele commit
(`<oid>:refs/heads/<branch>`), nunca `--force`; primeiro envio passa a acompanhar o remoto. Sem botão de reset, clean,
checkout, rebase ou force.
Segurança (`src/git-safe.ts`): todo comando leva `-c core.fsmonitor=false`, `core.hooksPath=<hooks do TermPad>`, sem
pager, sem `ext::`; ambiente limpo (sem `GIT_DIR` herdado, sem prompt de senha). Configuração **local** do repositório
que executa programa e não dá para neutralizar (filtros, textconv, `sshCommand`, credential helper, `gpg.program`,
hooks por config...) recusa o repositório com a lista das chaves; a global do usuário (git-lfs, `gh`) vale. Repositório
e topo dele precisam estar dentro de `TERMPAD_FILES_DIR`; `.env`/chaves aparecem no status, mas diff e preparar dão 403.
Hooks do TermPad (`src/git-hooks/`, ideia do usuário): no commit pelo iPad rodam só as regras deles (o servidor chama
o mesmo `git-check.ts` direto na cópia do índice; hooks do repositório nunca rodam, e nada é gravado no repositório). Regras em `src/git-check.ts`: segredo nas linhas adicionadas (chave privada,
AWS, GitHub, Anthropic, OpenAI, Slack, Google, Stripe, npm; nunca mostra o segredo), marcador de conflito, arquivo
protegido (`.env`, `id_rsa`...), arquivo acima de 5 MB, mensagem com menos de 4 caracteres. O agente roda as mesmas
regras no terminal: `npm --prefix ~/termpad run git:check` (ou `node ~/termpad/src/git-check.ts`).
Teste no Chrome do Mac (servidor na porta 7683, pasta `~/termpad-teste-item5`): status com seções e `.env` protegido,
diff com números, linha abrindo o editor, commit barrado por chave AWS falsa, commit normal e push em dois toques.
Teste no iPad físico pelo Safari (servidor de teste na porta 7682, mesma pasta), 2026-12-17: os 7 passos acima passaram
(inclusive teclado virtual sem cobrir os botões e push voltando sozinho após 5 s). O passo 8 (cópia do índice) falhou como
escrito: ele mandava fechar o painel, e reabrir recarrega o status, o que conta como revisão nova; reteste com o painel
aberto e o "agente" preparando pelo Mac: commit recusado, nada commitado. O teste mostrou um problema de uso, corrigido:
ao recarregar, o que entrou ou mudou em Preparados sem gesto do usuário ganha o selo **"novo desde a sua revisão"**
(o status traz a versão do conteúdo preparado de cada arquivo; abrir o diff, preparar/tirar pelo painel e commitar
contam como revisão) e o Commit pede dois toques quando há item marcado. Selo testado no iPad: aparece, sai ao ver o
diff, Commit em dois toques volta sozinho após 5 s.
- Status, diff (staged/unstaged), stage por arquivo, commit. Ler formatos estáveis (`--porcelain=v2 -z`), comandos com argumentos separados (sem `sh -c`).
- Reset/clean/force push não viram botão rápido. Push só com confirmação.
- Uso principal: revisar o que o agente mudou antes de aprovar.
Feito (fase B): `npm run agents:setup` / `agents:remove` (`src/agents-setup.ts`). Instruções globais, com o caminho real da
instalação e do Node: `~/.claude/rules/termpad.md`, `~/.gemini/config/rules/termpad.md` (arquivos só do termpad; o do agy
precisa do cabeçalho `trigger: always_on`, senão é descartado calado) e um bloco marcado em `~/.codex/AGENTS.md` (ou
`AGENTS.override.md`, se tiver conteúdo: o Codex lê só um). Mostra o texto, pergunta, faz backup; marcador quebrado,
arquivo de outra origem ou fora de UTF-8 = nada gravado. O `uninstall:all` também tira. Teste real: num repositório com
`.env` e marcador de conflito preparados, Claude Code 2.1.352, Codex 0.178.0 e agy 1.5.32 rodaram o comando certo,
explicaram os dois motivos e não mudaram o índice. É instrução, não trava: a trava segue sendo a checagem no commit pelo
iPad. Fora do pack, de propósito: ligar os hooks no terminal com `core.hooksPath` (desligaria os hooks do projeto).
- Fase B — pack para os agentes: texto curto de instruções (o que cada regra significa, qual comando rodar quando o
  commit for barrado) instalado e removido sob pedido nos arquivos que cada agente lê (Claude Code, Codex, agy),
  como o `notify:setup` faz com os avisos. Confirmar na documentação de cada agente onde ele lê instruções.

### 6. Painel de portas / preview — ✅ (branch `feat/painel-de-portas`; testado no iPad físico pelo Safari em 2026-12-17)
Feito: botão 🔌 na barra → portas TCP dos processos do usuário (`lsof`, `src/ports.ts`), projetos primeiro e o resto em
"Outras". Porta aberta na rede: **Abrir** direto em `http://<mac>:porta`. Porta só do Mac (`127.0.0.1` ou `[::1]`):
**Liberar no Tailscale** em dois toques (`src/port-share.ts`), com `tailscale serve --https=PORTA` em primeiro plano, sem
`--bg`: a regra some com o processo. Regra do próprio usuário aparece como "já publicada" e nunca é alterada.
Recusa: programa trocado desde a lista, mais de um programa na porta, porta do termpad, regra ou Funnel no mesmo número,
porta que não responde HTTP, Tailscale sem resposta. Fecha sozinha: programa fora por 30 s (tolerância para reinício com o
mesmo programa e pasta), outro programa na porta, 8 h, termpad parado. Até 5 por vez. Só macOS; Linux fica para o item 10.
Achados com o Tailscale real: (1) `/usr/local/bin/tailscale` é um script; encerrá-lo deixa o programa real órfão e a porta
liberada, por isso só o binário serve; (2) com ambiente mínimo (launchd) o binário tenta abrir a janela do app e sai com 0:
precisa de `TAILSCALE_BE_CLI=1`; (3) termpad morto à força: um processo guarda (`src/port-share-guard.ts`) percebe pelo
stdin e fecha a regra.
Testado no Chrome do Mac (porta 7683, ambiente como o do launchd): lista, dois toques, página aberta pela tailnet, Fechar e
fechamento sozinho depois de derrubar o site; regras do usuário (443 e 8443) idênticas no fim.
Teste no iPad físico pelo Safari (servidor de teste na porta 7682, três serviços de exemplo), 2026-12-17: os 9 passos
passaram (lista, Abrir pela rede, dois toques, desarme em 5 s, Abrir por HTTPS, Fechar, recusa do que não é página web,
rolagem sem toque acidental) e, com o site derrubado, a porta liberada pelo iPad fechou sozinha em 33 s.
Não testado: Vite real (pode pedir `.ts.net` em `server.allowedHosts`) e o app nativo.
- Listar portas abertas por processos do usuário no host e abrir no iPad pelo Tailscale com um toque.
- Nunca expor porta na internet; sem proxy aberto.

### 7. Blocos de comando — ✅ (branch `feat/blocos-de-comando`; testado no iPad físico pelo Safari em 2026-12-17)
Feito: `npm run blocks:setup` / `blocks:remove` (`src/blocks-setup.ts`) põem/tiram um bloco marcado no fim do `~/.zshrc`
(ou `$ZDOTDIR/.zshrc`), com backup; marcador quebrado, fora de UTF-8 ou link quebrado = nada gravado; `uninstall:all` também
tira. O bloco usa `if` (com `[[ ]] &&` o primeiro prompt fora do termpad mostraria erro) e só carrega
`shell/termpad-blocks.zsh` com `TERMPAD=1`. O script usa `add-zsh-hook`/`add-zle-hook-widget` (não mexe no PS1 nem nos hooks
de p10k/starship; o nosso precmd vai primeiro para pegar o código de saída) e manda OSC 133 A/B/C/D com `k=<chave>`; o C leva
o comando com `%XX` no lugar de `%`, `;` e caracteres de controle; o D leva código e duração (medida no shell).
Chave: 32 hex nova a cada sessão (`TERMPAD_BLOCKS_NONCE` no ambiente, `bk` no `{ t: "s" }`); o zsh tira a chave do ambiente
logo ao carregar, então `cat`, agentes e outros programas não a veem e um marcador forjado na saída é ignorado.
App (`public/blocks.js` + `app.js`): faixa na margem do prompt (verde/vermelha/azul) e painel 📦 com comando, código e
duração; tocar leva ao comando; **Copiar comando**/**Copiar saída** só com toque. Tela alternativa: marcadores ignorados.
Reconexão: `resume` continua; tela apagada recria os blocos a partir do histórico que o Mac reenviar.
Achados no teste pelo Chrome (porta 7683, ZDOTDIR de teste): (1) `registerDecoration` do xterm 6 exige `allowProposedApi`
(o erro era engolido e a faixa não aparecia); (2) trocar `className` apagava a classe que posiciona a faixa. Corrigidos,
com teste. Observação: o `clear` do zsh apaga o histórico rolável (`ESC[3J`); os cards de antes dele ficam, mas "ir até" e
"Copiar saída" avisam que o trecho saiu da memória da tela.
Teste no iPad físico pelo Safari (servidor de teste na porta 7682, `.zshrc` de teste), 2026-12-17: os 8 passos passaram
(faixas verde/vermelha/azul→verde; painel com os três; tocar leva ao comando; Copiar saída; marcador falso sem card; vim sem
mudança; `sleep 20` com o iPad bloqueado terminou certo; Esc e teclado virtual). O passo 4 falhou na primeira vez e foi
corrigido: pelo endereço `http` do Tailscale (o padrão) o Safari não tem `navigator.clipboard`; agora a cópia usa um campo
temporário + `execCommand("copy")` dentro do toque. (Os outros botões de copiar do app têm o mesmo limite em `http`.)
Na mesma branch: corrigido o bug do Web Push (item 2) achado pelo `npm run verify` instável: em ~0,4% das gerações a chave
VAPID privada saía com 31 bytes, era recusada e trocada a cada início (as inscrições do iPad paravam). Agora sempre 32 bytes,
e a chave curta já salva é completada e conferida com a pública, sem trocar.
Para ligar no seu zsh: `npm run blocks:setup` e uma aba nova. Não testado: `.zshrc` com p10k/oh-my-zsh reais e o app nativo.
- Integração opcional com zsh (marcadores OSC 133): cada comando vira card com saída, código de saída e duração.
- Marcador vindo da saída nunca dispara ação. Apps de tela cheia continuam no modo clássico. Instalar/remover sem estragar o `.zshrc` do usuário.

### 8. Workspaces e paleta de comandos — ✅ (branch `feat/workspaces-e-paleta`; testado no iPad físico pelo Safari e pelo app nativo em 2026-12-17/18)
Feito: paleta (`public/palette.js` + `app.js`) pelo botão ⌘, `Ctrl+Shift+P` (web) e `Cmd+Shift+P` (app nativo, menu e
`UIKeyCommand`); acha ações, abas, snippets e workspaces sem acento e por iniciais; setas, Enter, Esc. Nada roda sem
Enter ou toque (snippet = mesmo efeito do chip ⚡). Workspaces no Mac (`src/workspaces.ts`, `~/.termpad/workspaces.json`,
0600, troca atômica; até 20, 9 abas cada): nome + pasta de cada aba (`~/…`, lida do shell no Mac na hora de salvar), ativa
e divisão. **Sem campo de comando.** Arquivo ilegível: lista vazia com aviso e nada gravado por cima (409). Rotas
`GET`/`PUT`/`DELETE /api/workspaces` com `checkHttpAuth`. Restaurar abre abas novas (não fecha nenhuma) com `cwd` no `/ws`
só para sessão nova (`src/session-cwd.ts`: dentro da raiz, realpath, itens protegidos fora); pasta recusada = pasta padrão +
aviso no terminal (`cw: "refused"`). Respeita o limite de abas do Mac (`max` no `GET /api/sessions`): a ativa e a da divisão
entram primeiro. Apagar pede confirmação. Atalho escolhido: `Cmd+Shift+P`/`Ctrl+Shift+P` (o `Cmd+K` já limpa a tela).
Teste no Chrome do Mac (porta 7683, `HOME` e raiz de teste): salvar 2 abas com divisão, fechar tudo, restaurar (cada aba na
sua pasta, divisão de volta, nenhum comando), pasta por symlink para fora e pasta apagada com aviso, apagar com confirmação.
Achado e corrigido: restaurar um workspace sem divisão deixava ligada a divisão anterior.
Para testar no iPad (servidor de teste na porta 7682): (1) ⌘ abre a paleta e o teclado; (2) `Ctrl+Shift+P` no Magic Keyboard
pelo Safari e `Cmd+Shift+P` no app nativo; (3) digitar `dvt` e Enter divide a tela; (4) salvar 2 abas em pastas diferentes;
(5) fechar as abas e restaurar: pastas e divisão certas, nada executado; (6) restaurar com o iPad bloqueando no meio;
(7) apagar pede confirmação.
Teste no iPad físico (servidor de teste na porta 7682, `HOME` e raiz de teste), 2026-12-17/18: os 7 passos passaram, no
Safari e no app nativo (reinstalado com `npm run ios:deploy`; `Cmd+Shift+P` abre a paleta). Achados e corrigidos na hora:
(1) o ⌘ abria a paleta sem o teclado virtual (abrir no `pointerdown`; agora no `click`); (4) **Salvar workspace…** ficava no
fim da lista, atrás do teclado (agora logo depois das abas, e a lista encolhe com o teclado); (6) restaurar ao lado de uma
aba "zsh 1" aberta mostrava dois "zsh 1" (o nome automático `zsh N` não é mais imposto: o Mac dá o próximo número livre;
nome escolhido volta igual); reabrir o app com várias abas (ou restaurar) disparava vários "Tarefa concluída" falsos
(histórico e prompt inicial contavam no palpite; agora os 3 s depois de cada conexão não contam; o aviso real do Claude,
pelo servidor, não muda). Fora do item 8, achados no app nativo e anotados para outra branch: colar um link `#p=` no
campo do app não funciona (só o scanner entende); quando a página aceita um token novo, o app não atualiza o Keychain e
volta a pedir token ao reabrir; a janela do QR (`npm run qr`) não abriu no Mac.
- Projeto salvo = abas, pastas e layout. Restaurar **não reexecuta** comandos sozinho.
- Paleta (atalho a definir sem conflitar com os existentes) para ações, abas, snippets.

### 9. Painel dos agentes — ✅ (branch `feat/painel-dos-agentes`; testado no Chrome do Mac e no iPad físico pelo app nativo em 2026-12-18)
Feito: estado de cada aba no Mac (`src/agent-state.ts`, só na memória): **rodando**, **pedindo aprovação**, **esperando você**,
**terminou**. Vem dos avisos (`/api/notify`), dos pedidos de aprovação (permitido/negado/cancelado → rodando; vencido →
esperando) e de um aviso novo, `start` (hook `UserPromptSubmit` do Claude Code e do Codex, confirmado na documentação oficial
do Codex), que só muda o painel: nunca aviso nem push, não lê o texto do pedido e não imprime nada. O estado anda mesmo quando
o aviso é segurado pelo limite. `GET /api/agents` (`checkHttpAuth`; a chave dos hooks não abre) lista todas as abas do Mac com a
pasta (só o último nome, dentro da raiz). Mensagem `{ t: "ag" }` para todo aparelho conectado, ao conectar e a cada mudança
(agrupadas em 150 ms). **agy:** não tem hook de aprovação nem de espera (os 6 eventos do `hooks.json` foram conferidos na
documentação embutida), mas desde a 1.4 informa o estado pelo terminal (OSC 7501). Formato gravado de sessões reais do agy
1.6.0: `ESC ] 7501 ; state=<idle|working|done|failed|blocked>[:kind=<question|permission|auth|…>]:app=antigravity[:msg=…] BEL`.
`src/osc-status.ts` lê isso na saída de cada aba (inclusive cortado entre pedaços, com limite), só a lista fechada; o `msg`
(texto do agy: título, pergunta, a própria resposta) é descartado. As abas ganham `AGY_CLI_OSC7501=on` e
`AGY_CLI_OSC7501_MESSAGES=brief` (sem sobrescrever as do usuário). Qualquer programa que imprima a sequência muda só o que o
painel mostra daquela aba; nada é aprovado. No iPad (`public/agents.js` + `app.js`): botão 🤖 com selo (aprovação e espera
sempre; "terminou" até você abrir a aba, guardado em `termpad.agents.seen`), painel com o mais urgente primeiro, agente,
estado, tempo e pasta; tocar abre a aba ou liga uma aba nova à sessão do Mac; paleta "Painel dos agentes"; ponto da aba na
barra com a cor do estado. O painel nunca aprova, digita nem manda nada ao terminal.
Teste no Chrome do Mac (porta 7683, `HOME` de teste), 2026-12-18: agy esperando pelo `printf` da sequência, Codex rodando e
depois terminando pelo hook real, selo 1 → 2 → 1 ao abrir a aba que terminou, sessão aberta por "outro aparelho" (cliente
WebSocket) aparecendo em primeiro como aprovação e abrindo numa aba nova, paleta, sem erro no console. Achado e corrigido: as
cores dos pontos dentro do painel eram cobertas por uma regra de CSS.
Para testar no iPad (servidor de teste na porta 7682, `npm run notify:setup` de novo na instalação de teste para ligar o
`UserPromptSubmit`): (1) Claude Code numa aba: mandar um pedido → 🤖 mostra "Rodando" e ponto cinza pulsando; (2) ao terminar,
ponto verde e selo +1 se você estiver em outra aba; abrir a aba tira do selo; (3) `claude --permission-mode default` pedindo
aprovação: amarelo, selo +1; aprovar no cartão da aba volta a "Rodando"; (4) Codex (`codex -s read-only -a on-request`): os mesmos
passos; (5) agy numa aba nova: pedido → "Rodando"; pergunta (ask_question) → "Esperando você"; fim → "Terminou"; (6) com o
Safari e o app ao mesmo tempo **não** (um cliente por vez); abrir uma aba no Mac pelo Chrome e conferir que ela aparece no painel
do iPad e abre ao tocar; (7) bloquear o iPad durante uma tarefa e voltar: o painel está atualizado.
Teste no iPad físico pelo app nativo (servidor de teste na porta 7682, `HOME` de teste), 2026-12-18: os 7 passos passaram.
Claude: rodando, terminou com selo até abrir a aba, aprovação pelo cartão. Codex: idem; a aprovação veio pelo cartão na
segunda sessão (a primeira não mostrou cartão; anotado no item 11, não reproduzido). agy: rodando, esperando você (só na
pergunta com opções; pergunta em texto solto conta como resposta terminada) e terminou. Sessões abertas no Chrome do Mac
aparecem no painel do iPad e abrem ao tocar, e o contrário também. iPad bloqueado durante uma tarefa: o painel voltou
atualizado. Achado (item 11): o cartão de aprovação cobre a primeira linha do painel. No `HOME` de teste, o login do
Claude só funcionou com `~/Library/Keychains` ligado ao `HOME` real: o `security` procura o Keychain pelo `HOME`.
- Ver de relance quem está rodando, esperando aprovação ou terminou, por aba/projeto. Usa os avisos dos itens 2 e 3.

### 8b. Pares de abas divididas e bugs do app nativo — ✅ (branch `feat/pares-de-abas`; testado no iPad físico pelo Safari e pelo app nativo em 2026-12-18)
Achados no teste do item 8 no iPad físico (2026-12-18). Branch própria, depois do item 8 e antes do 9.
Feito: `public/pairs.js` (módulo puro) troca o `splitTab` único por uma lista de pares `[esquerda, direita]`; o lado é
decidido ao criar o par (a que vem antes na barra fica à esquerda) e fixado por coluna no CSS (`split-left`/`split-right`),
então nada "pula" de lado. `Cmd+\`/◫ numa aba solta faz par com a solta mais próxima (direita, senão esquerda) ou abre
uma aba nova; numa aba com par, desfaz o par. Até 4 pares. Fechar uma aba do par deixa a outra sozinha e ativa. Cada par
tem uma cor na barra (texto forte, fundo transparente). Os pares ficam guardados no aparelho (`termpad.pairs`, só ids de
sessão e cor) e voltam ao recarregar a página ou reabrir o app. Workspaces guardam `pairs: [[i, j], …]`; o formato antigo
(`split`) ainda é lido (vira um par) e é regravado no novo no próximo salvar. Salvar com pares pergunta **"Salvar todos os
pares?"** (Sim selecionado: Enter salva tudo); no Não, caixinhas todas marcadas por par e por aba solta (o nome digitado
fica; tocar numa caixinha devolve a seleção ao **Salvar os marcados**). App nativo: colar o link `#p=` no campo passa pelo
mesmo caminho do scanner (`AddServerInput`); quando a página aceita um token novo, ela avisa o app (`termpadToken`), que
só aceita do frame principal e da mesma origem, confere o token no Mac e grava no Keychain sem recarregar a página.
Janela do QR: **não reproduzida** (no Mac, pelo Terminal com TTY, ela abriu); agora `npm run qr` diz por que não abriu
(sem Terminal, `--no-window`, `TERMPAD_QR_WINDOW=0`, ou o erro do `open`). Se voltar a falhar, a mensagem mostra a causa.
Para testar no iPad (servidor de teste na porta 7682, um cliente por vez): (1) ◫ numa aba: par com a vizinha, mesma cor;
(2) tocar na outra aba do par: as duas ficam nos mesmos lados; (3) abrir uma aba solta: tela toda; voltar ao par: ele volta;
(4) segundo par com outra cor; (5) fechar uma aba do par: a outra fica sozinha; (6) reabrir o app: os pares voltam;
(7) salvar workspace: Enter (Sim) e, em outro, Não + desmarcar uma aba; restaurar os dois; (8) app nativo: colar o link
do `npm run qr` (com `#p=`) no campo de servidor; (9) app nativo com token recusado: colar o código na tela de acesso da
página, fechar e reabrir o app: não pede token de novo; (10) `npm run qr` no Terminal do Mac: a janela abre ou diz por quê.
Teste no iPad físico (servidor de teste na porta 7682, `HOME` de teste), 2026-12-18: os 10 passos passaram. Os passos 1–7
no cliente web; 8 e 9 no app nativo reinstalado com `npm run ios:deploy`; 10: a janela do QR abriu no Mac e a câmera leu.
A primeira tentativa do passo 8 falhou por erro de instalação, não de código: o `ios/Config/Local.xcconfig` da cópia de
desenvolvimento tinha um bundle antigo e o deploy criou um segundo app (o aberto era o antigo); corrigido o bundle,
reinstalado no app certo e o duplicado removido. Antes de `ios:deploy`, conferir o bundle no `Local.xcconfig`.
- **Pares de abas (proposta do usuário):** a divisão vira um **par de abas** que fica junto, em vez de uma
  configuração da tela. Hoje a divisão guarda uma única aba "secundária" fixa, e o lado de cada metade segue
  a ordem das abas na barra, por isso a linha verde e as abas "pulam" de lado.
  - Abrir qualquer aba de um par mostra as duas lado a lado, cada uma sempre no mesmo lado.
  - Aba sem par ocupa a tela toda; os pares continuam existindo em segundo plano e voltam como estavam.
  - Pode haver vários pares (ex.: 4 abas = pares 1+2 e 3+4).
  - `Cmd+\` (e o botão de dividir) numa aba sem par: faz par com uma aba **solta que já existe**, se houver;
    se não houver, cria uma aba nova já dividindo a tela.
  - Fechar uma aba do par: a outra fica sozinha, na tela toda.
  - Na barra, as duas abas de um par têm **a mesma cor**: texto na cor forte (legível) e o fundo da aba na
    mesma cor, transparente. Cada par, uma cor.
  - Workspaces salvam e restauram todos os pares (o formato hoje guarda um único `split`).
  - Ao salvar um workspace, a paleta pergunta **"Salvar todos os pares?"**, com **Sim** já marcado (Enter salva
    tudo, rápido como hoje). No **Não**, abre uma lista com caixinhas, todas marcadas, com cada par e cada aba
    solta; você desmarca o que não quer e salva o resto.
- **Bugs antigos do app nativo:** colar um link `#p=` no campo do app não funciona (só o scanner entende);
  quando a página aceita um token novo, o app não atualiza o Keychain e volta a pedir token ao reabrir;
  a janela do QR (`npm run qr`) não abriu no Mac.
- Lição de teste: usar um cliente por vez (Safari **ou** app) no mesmo servidor de teste; as sessões do Mac
  aparecem nos dois, e uma aba aberta no outro parece "fantasma".

### 10. Host Linux (mini PC) — ✅ (branch `feat/host-linux`; testado numa VM do mini PC e no iPad físico pelo Safari em 2026-12-23)
Feito (2026-12-23), sem mudar o que o Mac faz:
- **Serviço:** `src/systemd.ts` e `src/service-linux.ts` criam a unit da própria conta (`~/.config/systemd/user/termpad.service`,
  0600), sem sudo, e ligam o "linger" para subir no boot. `service:*`, `update`, `token:rotate` e `uninstall:all` funcionam.
  `OOMPolicy=continue`: um build que estoura a memória numa aba não derruba o servidor.
- **Portas:** `src/ports-linux.ts` lê o `/proc` (sem depender de `lsof`/`ss`), só dos processos da conta.
- **Blocos no bash 5+:** `shell/termpad-blocks.bash` (PS0 + PROMPT_COMMAND, sem `trap DEBUG`). Comando que o bash não grava no
  histórico (repetido em seguida ou começado por espaço, com o `ignoreboth` do Ubuntu) vira card sem o texto.
- **Instalação:** `install-linux.sh` (o `install.sh` segue só para o Mac) e `npm run setup` detectando shell, systemd e Docker.
  O `node-pty` não traz binário para Linux: compila na hora (python3, make, g++).
- **Guia:** `INSTALL-LINUX.md`, passo a passo do zero (separado do `INSTALL.md`, que é do Mac).
- **Textos:** no Linux a tela diz "servidor" onde dizia "Mac" (troca ao servir, `applyHostName`). CI ganhou um job em Ubuntu.
Testado na VM (Ubuntu 26.04, conta sem sudo): suíte e e2e; aba real, blocos e lista de portas pelo Tailscale; `kill -9` no
servidor (voltou sozinho); desinstalar e reinstalar o serviço.
Teste no iPad físico pelo Safari (servidor na VM), 2026-12-23: os passos passaram: entrar pelo QR; `ls` e `false` com as marcas
verde e vermelha e a lista do 📦; abrir, mudar e salvar um arquivo pelo 🗂; bloquear por um minuto e voltar. A VM foi reiniciada
e o serviço subiu sozinho em 7 s.
Guia `INSTALL-LINUX.md` seguido pelo usuário numa conta nova da VM (sem sudo), 2026-12-23: `install-linux.sh` baixou o Node, setup,
serviço, QR, blocos no bash, HTTPS, ícone na Tela de Início, aviso com o iPad bloqueado, `update` e `uninstall:all` passaram. Achado e corrigido: o passo do PATH do Node estava escondido no fim.
PENDENTE: o app nativo ligado ao Linux; liberar porta pelo 🔌 (pede o operador do Tailscale); o comando de 1 linha (`curl`), que só vale depois do merge;
Fedora e Arch.
Achado, não corrigido: o nome automático da aba é "zsh N" mesmo quando o shell é o bash.

### 11. Correções achadas no caminho — ✅ (branch `fix/correcoes-do-caminho`; testado no iPad físico pelo Safari e pelo app nativo em 2026-12-18)
Proposta do usuário (2026-12-18): uma etapa só, no fim, para corrigir tudo o que for achado durante o resto do roteiro.
Cada achado entra aqui na hora, sem perguntar, com o que se viu e o que já se sabe; a correção vem com teste, como sempre.
Exceção: bug que impeça o programa de rodar (ou trave o item em andamento) é corrigido na hora.
- **Copiar numa aba e colar na outra (tela dividida, app nativo):** o texto selecionado na resposta do Claude Code não
  chegou à área de transferência; a tela de colagem abriu com o texto antigo do Notas. Suspeitas lidas no código: (a) o
  Claude Code seleciona sozinho e copia por OSC 52, que o termpad ignora (só o OSC 133 é tratado); (b) na tela dividida, a
  seleção começa na metade que ainda não é a ativa e a cópia é conferida contra a outra. Falta saber se apareceu "copiado" e
  qual aba estava ativa. Ideia: aceitar OSC 52 só para gravar (nunca responder leitura `?`), com limite, e um botão "Copiar"
  (o Safari exige um toque para gravar na área de transferência); "Usar o último copiado do terminal" na tela de colagem.
- **Rolagem por trackpad e por toque não funciona no app nativo:** falhou no zsh puro (`seq 1 500`), na tela inteira e na
  dividida. Falta o teste no Safari para separar app nativo (suspeito: `webView.scrollView.isScrollEnabled = false` em
  `ios/Termpad/TerminalWebView.swift`) de regressão da página (itens 8/8b).
- **Cartão de aprovação cobre o painel dos agentes (app nativo, teste do item 9, passo 3):** com o painel 🤖 aberto, o
  cartão "Claude pede aprovação" aparece por cima da primeira linha do painel e esconde o estado ("Pedindo aprovação") e a
  pasta; só se vê o ponto amarelo e "Claude ·". Causa lida no CSS: `#approval` é `position: fixed` no topo com `z-index: 40`,
  e `#agents` tem `z-index: 26`. Ideias: com o painel aberto, empurrar a lista para baixo da altura do cartão, ou mostrar o
  cartão embaixo; conferir também a paleta e o navegador de arquivos, que usam a mesma camada.
- **Aprovação do Codex sem cartão, uma vez (app nativo, teste do item 9, passo 4) — não reproduzida:** na primeira sessão
  do Codex (`-s read-only -a on-request`), o pedido `require_escalated` (`mkdir`) apareceu só no terminal e não veio
  cartão no iPad, embora o log do Codex mostre o hook `PermissionRequest` rodando por 17 s. Na segunda sessão, minutos
  depois, o painel passou por "Pedindo aprovação", o cartão apareceu e aprovar por ele funcionou. Falta saber se o primeiro
  pedido chegou ao `/api/approval`; o servidor não registra os pedidos de aprovação, então não dá para conferir depois.
Feito (2026-12-18), um commit por achado:
- **Cartão sobre o painel:** com o cartão na tela, o `app.js` marca `body.approval-open` e `--approval-bottom` (acompanha a
  altura com `ResizeObserver`), e os painéis de tela cheia (agentes, arquivos, git, portas, blocos, colagem, paleta) começam
  abaixo dele. Um teste confere que todo painel de tela cheia abaixo do cartão entra na regra.
- **Rolagem:** eram duas causas. (1) O xterm.js 6 não rola com o toque: `public/touch-scroll.js` (puro) conta as linhas
  com folga de 8 px; no terminal normal rola o histórico (`scrollLines`), com programa que pega o mouse ou na tela
  alternativa manda o mesmo evento de roda do trackpad. (2) No app nativo, `scrollView.isScrollEnabled = false` (desde a
  v1.0.0) deixava o gesto do trackpad com o iPadOS (barra cinza, nada rolava): a rolagem ficou ligada, sem barra e sem
  bounce, e o `Coordinator` prende a janela em zero (o teclado continua sem empurrar a tela). No Safari o trackpad já rolava.
- **Copiar com o dedo:** o problema original (cópia pelo mouse não chegar) não se repetiu: mouse/trackpad copia ao soltar.
  Faltava selecionar com o dedo: segurar 450 ms marca a palavra, arrastar estende, soltar copia. No app nativo a cópia vai
  pelo canal `termpadCopy` (frame principal, mesma origem, até 200 mil caracteres) direto para o `UIPasteboard`, porque a
  gravação pela página dizia "copiado" e o iPad ficava com o texto antigo. No Safari usa `navigator.clipboard` e, se o iOS
  recusar (soltar o dedo não conta como toque), aparece o botão "Copiar". OSC 52 continua ignorado.
- **Codex sem cartão:** não reproduzido. Agora o `server.log` tem uma linha por pedido de aprovação (agente, ferramenta,
  resultado, incluindo `no-session` e `no-viewer`, espera, aparelhos com a aba aberta e push; nunca o comando, a sessão,
  o token ou a chave). Se voltar a acontecer, a linha diz por quê.
Teste no iPad físico (servidor de teste na porta 7682, `HOME` de teste), 2026-12-18: cartão abaixo do painel no app; dedo
e trackpad rolando no Safari e no app (zsh, Claude Code, tela dividida: a roda rola a metade sob o cursor); teclado virtual
sem empurrar a tela no app; segurar/arrastar/soltar copiando e colando na outra metade e no Notas (app) e pelo botão
"Copiar" (Safari).


### 12. Instalador fácil (Mac pelo GitHub, iPad pelo TestFlight) — 🟨 em andamento (branch `feat/instalador`)
Proposta do usuário (2026-12-18): instalar sem Terminal, no estilo "avançar, avançar, aceitar", baixando pelo GitHub.
**Próximo item (decisão do usuário em 2026-12-26):** vem antes da publicação do vídeo.
**Escopo decidido pelo usuário em 2026-12-26:** instalador do Mac sem conta paga da Apple (fase B) e instalador do Linux também.
As fases A e C, que dependem da conta paga, ficam de fora por enquanto.
Plano aprovado em 2026-12-26 (`.pkg` com perguntas em janelas no Mac; pacote pela linha de comando no Linux). Etapas:
1. ✅ Pacote pronto, com Node e `node-pty` (`npm run pacote`, `src/pacote.ts`). Mac arm64 montado e testado; Mac Intel montado,
   não testado; Linux x64 montado e testado na VM; Linux arm64 não montado.
2. ✅ `.pkg` do Mac (`npm run pacote -- mac`, peças em `instalador/mac/`), para Apple Silicon e Intel, 81 MB, sem senha de
   administrador. Se `~/termpad` já for cópia do git, para sem tocar em nada (conferido no Mac do usuário, só por consulta).
   O passo final rodou com os arquivos reais numa pasta de mentira, e o servidor abriu. Instalado de verdade em Macs
   limpos da CI (Apple Silicon e Intel), 2026-12-27. O ícone do `TermPad.app` saía quadrado no macOS 15: agora é gerado no formato
   do Mac (`instalador/mac/icone.swift`, `test/icone-mac.test.ts`). Aviso do macOS conferido pelo
   usuário em 2026-12-27 (macOS 27.4, `.pkg` baixado pelo Safari): bloqueio, Abrir Mesmo Assim, e o instalador para sozinho
   quando `~/termpad` é cópia do GitHub.
3. ✅ Perguntas em janelas: `src/setup-janelas.ts` (o que perguntar e fazer) e `TermPad.app` (`instalador/mac/app`, só a tela).
   A primeira (ideia do usuário, 2026-12-26) pergunta "Como você prefere instalar o TermPad no iPad?", com dois cartões que
   explicam cada caminho: Safari (recomendado) ou Xcode (app nativo, pelo `ios:deploy`). O instalador segue só pelo escolhido,
   e do Xcode dá para voltar ao Safari. O time da conta da Apple é achado sozinho no Xcode. O pacote do Mac leva `ios/` (só os
   arquivos do Git, nunca o `Local.xcconfig`). Se outro TermPad já funciona no Mac, avisa e para. `--demo` mostra tudo sem
   mudar nada. Sideloadly e parecidos ficam fora (decisão de 2026-12-26). Demonstração aprovada pelo
   usuário e `ios:deploy` pelo cabo conferido no iPad em 2026-12-27. Não testado: o caminho do Xcode inteiro, do zero, num Mac
   sem o TermPad.
4. ✅ `install-linux.sh` usando o pacote pronto; git e compilador ficam de reserva (sem pacote publicado ou sistema sem suporte).
   Testado de verdade na VM (Ubuntu 26.04, conta sem sudo), 2026-12-26: do zero ao QR em 8 s; por cima da instalação (mesmo
   token, serviço reiniciado); recusar; arquivo adulterado; desinstalar; reserva sem pacote. Instalar por cima troca a pasta
   `~/termpad` inteira: arquivo pessoal guardado ali dentro se perde (dizer no guia).
5. ✅ Comando `termpad` (`src/cli.ts`) e atualização pelo pacote (`src/package-update.ts`), sem git nem npm. Testado na VM em
   2026-12-26: atualizar de dentro de uma aba (volta sozinho na versão nova), já na mais nova, versão que não liga (a anterior volta),
   desinstalar (recusando e aceitando) e instalar de novo. No Mac só com testes automáticos, até a etapa 6.
6. ✅ CI monta e testa os arquivos (PR #50, tudo verde em 2026-12-27) e, num tag, deixa a Release em rascunho (rodou com o
   tag `v2.0.0`, publicada em 2026-12-27; downloads conferidos). O pacote do Linux tem de ser montado no **Ubuntu 22.04**:
   feito no 26.04, só abre com glibc 2.42 ou mais nova (nem no Ubuntu 24.04). `src/pacote.ts` já recusa isso na CI.
7. ✅ README, `INSTALL.md` e `INSTALL-LINUX.md` com o instalador novo, em português e inglês (`*.en.md`), no mesmo PR (pedido do
   usuário em 2026-12-26). `test/guias-idiomas.test.ts` acusa diferença entre os dois. O link do `TermPad.pkg` funciona desde
   a v2.0.0. Telas do aviso do macOS conferidas em 2026-12-27; o guia ganhou o botão certo (OK) e o segundo aviso do Safari.
**Inglês (pedido do usuário em 2026-12-26):** ✅ instaladores, janelas, `.pkg` e comando `termpad` seguem o idioma do sistema
(`src/idioma.ts`; `TERMPAD_LANG` escolhe à mão). Conferido com fotos das janelas e instalação completa na VM nos dois idiomas. O app do
iPad e os avisos continuam só em português: o inglês cita o nome do botão e explica ao lado.
Hoje já existem `install.sh` (1 linha no Terminal, sem sudo), `npm run setup` (instalador guiado) e `npm run uninstall:all`.
Ordem decidida pelo usuário: a fase A (TestFlight) pode entrar na pauta já; as fases B e C só depois dos testes pendentes
(agy fora do modo automático, item 2).
- Fase A — iPad pelo TestFlight: depende da conta Apple Developer paga (99 dólares por ano, decisão do usuário). App com
  validade de 1 ano em vez de 7 dias, instalação por link público (até 10 mil testadores; builds valem 90 dias; a Apple faz
  uma revisão de beta mais leve que a da App Store). A assinatura pessoal continua fora do Git (`ios/Config/Local.xcconfig`;
  `test/ios-signing.test.ts`). Conferir na documentação atual da Apple o que a revisão de beta pede para um app que só
  funciona com o servidor do próprio usuário (sem servidor de demonstração aberto na internet).
- Fase B — Mac: instalador `.pkg` (assistente padrão do macOS) nas Releases do GitHub, levando o próprio Node (sem Homebrew)
  e o `node-pty` já compilado (arm64 e x86_64), instalando por usuário (sem sudo, em `~/termpad`) e abrindo o `npm run setup`
  e o QR no fim. Sem assinatura, o Gatekeeper bloqueia o arquivo baixado ("não é possível verificar o desenvolvedor"):
  documentar como liberar em Ajustes do Sistema. O Tailscale continua sendo instalado à parte (o setup confere e explica).
- Fase C — assinar e autenticar (Developer ID + notarização) o `.pkg`, para abrir sem aviso. Mesma conta paga da fase A.
- Não entra: App Store (exigiria servidor de demonstração aberto na internet para a revisão, risco de recusa por "app que só
  embrulha um site" e suporte público; decisão de 2026-12-18).

### 13. Mini-diff no cartão de aprovação — ✅ (PR #43; em uso desde 2026-12-25; testado no iPad físico pelo app nativo, com pedidos reais do Claude Code, do Codex e do agy, e pelo ícone do Safari com o Claude Code)
Resumo dos testes de 2026-12-25: o Codex precisa do `npm run codex:setup` (item 17). O agy 1.6.4 só pergunta em `accept-edits` e
fora da pasta aberta; em `auto`, grava direto. No Linux, servidor, aba e hook de verdade com 4 pedidos simulados (a VM não tem agente
instalado): cores, "arquivo novo", `.env` protegido, permitir e negar certos. Não testado: navegador do Windows.
Feito: `src/approval-diff.ts` monta o diff dentro do hook, comparando o pedido com o arquivo atual (linhas inteiras, número e 3 de
contexto), para Claude Code (Edit, Write, NotebookEdit), Codex (`apply_patch`) e agy (`edit_file`, `write_file`). Vai só pelo canal
autenticado; push e log seguem sem conteúdo. Até 200 linhas, 400 caracteres por linha e 24 mil no total, sempre com aviso de corte.
Decisões do usuário (2026-12-25): diff cortado e arquivo protegido (`.env`, chaves; conteúdo nunca sai do computador) pedem **dois
toques** em Permitir, e o prazo segue em 90 s. Também pedem dois toques: diff que não deu para montar e célula de notebook.
Aviso "já tem alteração sem commit": o git tem até 2 s (agy: 0,25 s); passou disso, o cartão diz que não deu para conferir.
Achado no iPad (2026-12-25): com 0,7 s, a primeira execução do git da Apple estourava o prazo e o aviso sumia sem dizer nada.
Corrigido junto: edição acima de 64 mil caracteres abria cartão só com "ferramenta" e Permitir ativo. Agora aparece com corte;
evento acima de 8 milhões de caracteres ou ilegível não abre cartão, e a pergunta fica no terminal.
Formato conferido em pedidos reais do Claude Code 2.1.358 e do agy 1.6.3. Codex: não capturado (pediu para confiar num hook novo
ou alterado); o leitor segue o formato documentado do patch e, se não reconhecer, avisa e pede dois toques.
Teste no iPad físico pelo app nativo (servidor de teste na porta 7682, `HOME` de teste), 2026-12-25: passaram o diff com cores,
números e linha comprida quebrada; o aviso de alteração sem commit; o `.env` sem conteúdo; e um pedido real do Claude Code
2.1.358, permitido no cartão e gravado no arquivo.
O arquivo de 640 linhas (diff cortado, dois toques) também passou, segundo o usuário. As quatro respostas levaram de 24 a 33 s,
capturas inclusas: os 90 s ficam.
PENDENTE: Safari; um pedido real do Codex e um do agy.
Origem dos itens 13 a 16: ideias do agy discutidas e aprovadas pelo usuário em 2026-12-19 (aprovada a entrada no roteiro; o
plano de cada item ainda é proposto e aprovado na janela dele).
Hoje o cartão de uma edição mostra só o caminho do arquivo (`describeToolInput`, `src/approvals.ts`): aprova-se sem ver a mudança.
- Mostrar as linhas que saem e as que entram, com limite de tamanho e aviso claro quando houver corte (nunca cortar em silêncio).
- O diff aparece só dentro do app, por canal autenticado: nunca no push nem no `server.log`. Sempre `textContent`.
- Aviso quando o arquivo já tem alteração sem commit; avaliar no teste se aparece demais.
- Começar pelo Claude Code. Codex: o `apply_patch` já chega como texto, falta colorir. agy: conferir antes o que o hook entrega.
- Não entra: ponto de retorno e "reverter" (reverter pode apagar trabalho feito depois; `git stash create` não guarda arquivo
  novo ainda fora do Git).

### 14. Cartão "Enquanto você saiu" — ✅ (branch `feat/enquanto-voce-saiu`; testado no Chrome do Mac e no iPad físico pelo app nativo em 2026-12-26)
Feito: o Mac guarda na memória o que terminou e as aprovações que venceram (`AgentBoard.history`, `src/agent-state.ts`): até 200
eventos, 20 por aba, 24 h; fechar a aba apaga os dela e reiniciar o serviço zera. `GET /api/agents/history` (`checkHttpAuth`; a
chave dos hooks não abre) manda o estado atual e os eventos, sempre com "há quanto tempo", sem texto da IA, comando ou caminho.
No iPad (`public/away.js` + `app.js`): a hora de saída fica no aparelho (`termpad.away.since`, vale também se o iPadOS encerrar o
app); na volta, uma linha por aba, mais urgente primeiro, só com o que aconteceu enquanto você esteve fora. Sem rede na volta, tenta
de novo quando a conexão voltar. Tocar abre a aba; nunca aprova nem digita. Fica abaixo do cartão de aprovação.
Decisões do usuário (2026-12-26): só depois de **5 minutos** fora; fica até fechar ou tocar numa linha (sair com ele aberto não
perde o que já mostrava); aba fechada sai do histórico.
Teste no Chrome do Mac (porta 7683, `HOME` de teste): agy terminou, Codex esperando e aprovação vencida de verdade em 90 s; saída
simulada de 2 min não mostra cartão, de 15 min mostra; cada linha abre a sua aba; aprovação aberta por cima; console sem erro.
Teste no iPad físico pelo app nativo (servidor de teste na porta 7682, Claude Code 2.1.358 de verdade), 2026-12-26: passaram a
aprovação vencida com o iPad bloqueado, a saída de 1 min sem cartão, o app fechado pelo seletor por mais de 5 min e o toque na linha.
Achado e corrigido: o Claude avisa que está parado 60 s depois de terminar, e a aba aparecia como "Esperando você"; agora o Mac marca
esse caso (`finished`) e o cartão mostra "Terminou" com a hora do fim (reteste no iPad passou). O painel 🤖 segue como era.
Achado depois do teste, na captura do usuário: o cartão escondia o aviso "Não consigo falar com o Mac"; agora ele desce para baixo do
aviso (conferido no Chrome do Mac).
Pedido feito sem aparelho conectado e sem push (caso do servidor de teste) não espera os 90 s: vai direto para o terminal e o cartão
mostra só "Esperando você", sem "venceu". Não testado no iPad: o cartão abaixo de uma aprovação aberta (conferido no Chrome) e o Safari.
- Ao voltar ao iPad: quem terminou, quem espera você e quais pedidos de aprovação venceram, com horário. Sem IA.
- O painel dos agentes (item 9) guarda só o estado atual; falta um histórico curto, com limite e sem texto do agente.
- O cartão só informa e abre a aba ao tocar; nunca aprova nem digita.
- Segunda etapa, se fizer falta: arquivos alterados e resultado do último comando.

### 15. Colar imagem com ⌘V — ✅ (PR #49, junto com o item 17)
- Troca pedida pelo usuário em 2026-12-26 no lugar do "Rabisco com Apple Pencil": o iPadOS já rabisca capturas, então uma tela de
  desenho no TermPad não teria uso. O que falta é a entrega: hoje só texto é colado, e a imagem exige salvar e procurar pelo 📎.
- Captura (rabiscada ou não) → Copiar → ⌘V no TermPad: a imagem vai para `~/termpad-uploads` e o caminho entra na linha, **sem Enter**.
  Reaproveita o envio do 📎 (`/api/upload`, `src/uploads.ts`).
- Código pronto em 2026-12-26: a página trata a imagem colada (Safari) e o app nativo lê a imagem copiada e a entrega à página.
  Conferido no Chrome do Mac e, em 2026-12-26, no app do iPad: a captura chegou inteira e o caminho ficou parado na linha, sem Enter.
  Com o Claude Code aberto na aba, ele leu a captura colada e descreveu até os rabiscos. **Não testado:** colar pelo Safari do iPad.

### 16. Divulgação: vídeo, GIF e GitHub em português e inglês — 🟨 (branch `feat/video-readme`)
Só depois do item 13, que é a melhor cena da demonstração.
- **Vídeo (decisão do usuário em 2026-12-26):** deitado, com narração por IA em português e inglês. Narração em `docs/VIDEO-NARRACAO.md`.
  A versão com tela gravada (`docs/VIDEO-GRAVACAO.md`) foi trocada por uma animação, sem ninguém em cena. Primeira versão pronta nos
  dois idiomas (68 s e 60 s), fora do Git. ✅ Aprovados pelo usuário e publicados em 2026-12-26, anexados à versão v1.5.2 no GitHub; a capa com link nos READMEs vai no
  PR do instalador.
  O GIF sai da mesma animação.
- **Português e inglês em tudo no GitHub (pedido do usuário em 2026-12-26), depois do vídeo:** README, guias de instalação (Mac, Linux e
  iPad), roteiro de teste, PDFs e descrição do repositório. README e guias em inglês (`*.en.md`) e
  instaladores nos dois idiomas foram feitos no item 12; `README.md` segue em português, porque os PDFs apontam para a seção "Início
  rápido" dele. Roteiro de teste e PDFs em inglês prontos em 2026-12-27 (`*.en.md`, `*.en.pdf`), com os PDFs atualizados para a 2.0.0.
  Descrição do repositório nos dois idiomas em 2026-12-27. Telas do app do iPad: decidir com o usuário.
- ✅ Tópico `tailsacale` do repositório corrigido para `tailscale` (2026-12-27).
- ✅ GIF nos dois READMEs (`docs/video/demo-*.gif`, 22 s e 20 s, tirado da animação do vídeo), 2026-12-27. Pedido original, 20 a 30 s: o cartão aparece no iPad, o diff é lido, toque em Permitir. Conferir que não mostra token, IP nem dado pessoal.
- Nenhuma afirmação sobre concorrentes sem fonte conferida. Publicar em Show HN ou Reddit é decisão e ação do usuário.

### 17. Correções, 2ª rodada — ✅ (PR #49, junto com o item 15); sobra a renovação com a assinatura vencida, que só dá para reproduzir depois de 02/01/2027, 17:31
Continua o item 11, que está encerrado. Mesma regra do usuário: cada achado entra aqui na hora, sem perguntar, com o que se
viu, o que já se sabe e como reproduzir; a correção vem com teste, numa etapa só, no fim do roteiro.
Exceção: bug que impeça o programa de rodar (ou trave o item em andamento) é corrigido na hora.
- ✅ *Corrigido em 2026-12-26 (`npm run check:js`):* **A checagem de sintaxe só cobre o `public/app.js` (auditoria de 2026-12-23):** `npm run check` roda `node --check` em 1 dos
  17 arquivos `.js` de `public/`. Os 17 passam hoje, então não há defeito, só falta de cobertura. Ideia: o `check` conferir
  todos, com um teste que falhe se um arquivo novo ficar de fora, e atualizar a linha correspondente do `AGENTS.md`.
- ✅ *Limites de tempo, etapas com horário e resultado salvo em arquivo, com uma reinstalação real pelo Mac em 2026-12-26 (14 s). A causa de 23/12 segue desconhecida, e o pedido pelo iPad com a versão nova não foi testado:* **Reinstalar o app pela notificação pareceu dar certo, mas não chegou ao iPad (2026-12-23, 14:22):** o `deploy.log` só tem a
  linha do pedido, sem "Dispositivo encontrado", compilação nem "✅ Termpad instalado", e o Mac não falou com o iPad naquele dia
  (última conexão no `devicectl`: 18/12). Causa não confirmada; suspeita: a busca pelo iPad travou, porque não tem limite de tempo nem
  escreve nada antes. Em 24/12 a mesma busca respondeu em 1 s. O estado só fica na memória do serviço, e o Mac reiniciou às 18:24.
  Registro guardado em `~/.termpad/backups/deploy-2026-12-23.log`. Ideia: limite de tempo na busca, cada etapa com horário no
  registro, resultado final salvo em arquivo e o app dizendo "instalado, vale até tal dia" ou "falhou".
- 🟨 *Corrigido em 2026-12-26 com testes; não rodado com o Tailscale desligado de verdade:* **`npm run update` com o Tailscale desligado tira o acesso do iPad (2026-12-24):** a atualização recria o plist, e o
  `collectServiceEnv` (`src/launchd.ts`) só acha o endereço HTTPS se o `tailscale serve` responder na hora. Desligado, o plist novo
  sai sem `TERMPAD_PUBLIC_URL`, e ligar o Tailscale depois não o traz de volta: é preciso reinstalar o serviço. O aviso aparece,
  mas o final diz "✅ atualizado com sucesso". Reproduzir: desligar o Tailscale e rodar `npm run update`. Contorno: ligar o
  Tailscale e rodar `npm run service:install` de novo. Ideia: sem detecção, manter os valores do plist anterior e avisar no fim.
- ✅ *Corrigido em 2026-12-26: só diz "renovado" se a validade mudou; na véspera ou com `-- --renovar`, pede perfil novo. Testado de verdade 6 dias antes de vencer: a validade passou de 01/01 para 02/01/2027:* **"Reinstalar agora" antes do vencimento reinstala, mas não renova (2026-12-24, 01:21):** acompanhado ao vivo, o pedido do iPad
  funcionou inteiro em 12 s (achou o iPad, compilou, instalou), então a falha de 23/12 não se repetiu e segue sem causa. Só que o
  Xcode reaproveitou o perfil ainda válido (criado em 18/12, vence 24/12 às 23:40): o registro diz "✅ instalado/renovado" e, logo
  abaixo, "vence em 24/12 (faltam 0 dias)", e o aviso do app promete "mais 7 dias". Registro em
  `~/.termpad/backups/deploy-2026-12-24-ok.log`. Ideia: comparar a validade antes e depois, só dizer "renovado" se ela mudou e
  estudar como forçar um perfil novo na véspera.
- 🟨 *Sem causa confirmada: só dá para reproduzir depois de 02/01/2027, 17:31 (a assinatura foi renovada em 26/12). Em 2026-12-26 o pedido passou a sair também pela página (paleta ⌘, no Safari), porque com a assinatura vencida o app nem abre, e o Mac registra a chegada do pedido:* **Com a assinatura vencida, renovar pelo iPad não funcionou (2026-12-25, por volta de 11:30):** o usuário tentou com o iPad
  desbloqueado e no mesmo Wi-Fi, mas o pedido não deixou registro no Mac: o `deploy.log` continuava com a data de 24/12, 01:21.
  Causa não confirmada. O Tailscale do Mac estava desligado às 11:29 (o Mac reiniciou às 11:27) e ligado às 11:31; falta saber
  o que apareceu no iPad. `npm run ios:deploy` no Mac funcionou às 11:32 e, com o perfil anterior já vencido, o Xcode criou um
  novo: validade de 7 dias, até 01/01/2027. Reproduzir: deixar vencer e pedir a renovação pelo iPad, com o Tailscale ligado.
  Depois da reinstalação o app abriu e conectou, mas o iPad pediu para confiar de novo no desenvolvedor (Ajustes → Geral → VPN e
  Gerenciamento de Dispositivo): a mensagem final do `ios:deploy` e o guia devem avisar desse passo.
- ✅ *Corrigido e conferido no app do iPad em 2026-12-26: a tela recebe o sinal U+FE0E, e a cópia sai sem ele (`public/symbols.js`):* **Símbolos do Claude Code viram emoji e cobrem o texto no iPad (2026-12-25, capturas do usuário no app nativo):** a bolinha antes
  de "Update(nota.txt)" e a pausa antes de "manual mode on" aparecem como quadrado azul e encostam na primeira letra. Suspeita, não
  conferida: o iPadOS desenha ⏺ e ⏸ como emoji, mais largo que a única coluna que o terminal reserva. Reproduzir: abrir o Claude
  Code numa aba do app e pedir uma edição. Ideia: forçar o desenho como texto (fonte própria ou seletor U+FE0E na tela).
- ✅ *Corrigido e conferido no app do iPad em 2026-12-26: a lista mostra quem está no ar, apagar tem botão e confirmação, a tela de erro oferece os outros, e falha ao salvar avisa. O Keychain atualiza sem apagar antes:* **App preso num servidor desligado, sem indicar a saída (2026-12-25):** depois de o servidor de teste (porta 7682) ser desligado, o
  usuário relatou que o app não funcionava, enquanto o Safari conectou normalmente ao servidor de sempre. O app voltou com o servidor
  de sempre selecionado. Causa provável, não confirmada: o de teste seguia como ativo. No código, o app não troca de servidor sozinho.
  Na lista, apagar só existe deslizando a linha (nada na tela diz isso), tocar nela conecta, e o usuário apagou outro servidor por
  engano. Reproduzir: parear com um segundo servidor, desligá-lo e reabrir o app. Ideia: botão de apagar visível com confirmação,
  marcar quais servidores respondem e, na tela de erro, oferecer os outros servidores salvos. Junto: `saveVault` devolve falso se não
  conseguir salvar, e `persistVault` ignora isso; avisar.
- ✅ *Corrigido e conferido no app do iPad com a notificação de verdade em 2026-12-26: em tela alta, o cartão começa mais abaixo. O push continua sempre sendo enviado, para nenhum aviso se perder:* **A notificação cobre por alguns instantes o topo do cartão de aprovação — prioridade baixa (2026-12-25, capturas do usuário no app nativo):** com o TermPad aberto na
  frente, o aviso "Claude precisa da sua aprovação" aparece por cima do cartão e esconde o título e parte do contador. As linhas do
  diff e os botões ficam visíveis, e o aviso some sozinho (confirmado pelo usuário). Reproduzir: Claude Code em modo manual numa aba do app, pedir uma edição. Causa provável,
  não confirmada: o texto "from termpad" indica o Web Push do ícone da Tela de Início (Safari), que é outro app para o iPadOS e não
  sabe que o nativo está na frente; o servidor registrou `push: sent` com 1 aparelho na aba. Ideia: atrasar ou não mandar o push
  quando um aparelho está com a aba visível, sem perder o aviso se ele não responder.
- **✅ corrigido (PR #44), com o cartão conferido no iPad em 2026-12-25 — Codex: o cartão de aprovação não aparece, a pergunta fica só no terminal (2026-12-25, reproduzido no iPad pelo usuário):** o Codex
  0.179/0.180 liga sozinho um processo de fundo (`daemon_auto_start`) que atende todas as abas, e os hooks rodam nele com o ambiente
  de quem o iniciou. Conferido: o processo tinha `TERMPAD_SESSION` e `TERMPAD_NOTIFY_URL` de um teste de captura do item 13 feito de
  manhã (porta já fechada), e não os da aba; o hook rodou e nada chegou ao servidor. Ligado por outra aba, o cartão iria para a aba
  errada; ligado pelo Terminal do Mac, não haveria cartão. Afeta também "terminou" e "Rodando" no painel. Contorno confirmado no
  iPad: `codex --no-daemon` (o cartão veio com as linhas e o "permitir" chegou ao Codex). O modo de permissão escolhido em
  `/permissions` não passou para a sessão seguinte: o Codex voltou para a revisão automática (relatado pelo usuário). Reproduzir: abrir o Codex numa aba, sair, abrir em outra e pedir edição fora da pasta aberta. Correção:
  `npm run codex:setup` põe um bloco no `~/.zshrc` (ou `~/.bashrc`) e o `codex` das abas abre com `--no-daemon` e
  `approvals_reviewer=user` (`shell/termpad-codex.sh`); a escolha do usuário na linha de comando ou no `config.toml` vence. Conferido
  no Mac com o Codex 0.180 de verdade e o processo de fundo antigo ligado: o pedido chegou à aba certa e o "negar" voltou.
  Não vale para o Codex aberto por script. No iPad, digitando só `codex`, o cartão veio com a linha antiga e a nova.
  Sobrou: o Codex 0.180 mostra o aviso "-c/--config is deprecated for approvals_reviewer" a cada abertura. Hoje só avisa; se uma
  versão futura tirar o `-c`, trocar por outra forma que não mude o Codex fora do TermPad.
- ✅ *Corrigido e conferido no app do iPad em 2026-12-26: estão na paleta ⌘:* **Faltam as teclas F1 a F12 no iPad (2026-12-25, relatado pelo usuário):** o Codex pede "f2 to view" para mostrar um aviso, e o
  teclado do iPad não tem essa tecla. Reproduzir: abrir o Codex com um aviso pendente. Ideia: teclas F num menu da barra de baixo ou
  na paleta de comandos.

### 18. Manter a tela do iPad ligada enquanto uma IA trabalha — ✅ (branch `feat/tela-ligada`; testado no Chrome do Mac e no iPad físico, pelo app nativo e pelo ícone da Tela de Início, em 2026-12-26)
Ideia do usuário em 2026-12-26 (o "caffeinate do iPad"); plano aprovado no mesmo dia: 30 min sem toque e botão desligado de início.
Feito: botão no painel 🤖, guardado por aparelho (`termpad.awake`). A regra fica em `public/awake.js`: a tela só fica ligada com o
botão ligado, o TermPad na frente, conexão com o Mac e alguma aba "Rodando" ou "Pedindo aprovação". "Esperando você", "Terminou",
queda de conexão ou 30 min sem toque nem tecla devolvem o bloqueio normal. O painel diz a situação e o motivo.
- Safari: Screen Wake Lock, só em HTTPS. O WebKit só aceita o primeiro pedido junto com um toque; por isso, depois de recarregar, o
  primeiro toque na página já garante a permissão.
- App nativo: `isIdleTimerDisabled` pela mensagem `termpadAwake` (frame principal, mesma origem). O pedido vence em 60 s se a página
  não renovar (ela renova a cada 15 s), e recarregar ou trocar de servidor solta a tela. App antigo: o painel pede para reinstalar.
- Limite conhecido: IA interrompida sem avisar o Mac fica "Rodando" no painel; os 30 min sem toque cobrem esse caso.
- Não resolve iPad bloqueado nem outro app na frente: aí valem o push e o cartão "Enquanto você saiu" (item 14).
Teste no Chrome do Mac (porta 7683, `HOME` de teste, estados do agy pelo OSC 7501), 2026-12-26: 11 passos, com a trava real do Chrome.
Teste no iPad físico (Bloqueio Automático em 2 min, o mínimo do aparelho), 2026-12-26. App nativo, tudo passou: com o botão desligado
bloqueia mesmo com IA rodando; ligado, fica aceso enquanto a IA roda e bloqueia uns 2 min depois do fim; em outro app bloqueia e, na
volta, segura de novo; fechar e reabrir mantém a escolha; pedido de aprovação real do Claude Code segura e, vencido, solta.
Ícone da Tela de Início (HTTPS): aceso durante os 3 min de IA; bloqueou uns 4 min depois do fim, com a atenção ligada e o usuário por
perto; na rodada seguinte, curta, bloqueou de novo. A causa provável da demora é o recurso de atenção, que ficou ligado.
Duas coisas do iPadOS impedem o bloqueio e parecem defeito do TermPad (custaram a tarde do teste):
- **Controle Universal** (mouse e teclado do Mac no iPad): com o iPad ligado ao Mac, ele não bloqueou nem na tela de início, recém-ligado
  e sem o TermPad aberto; desligado no Mac (Ajustes → Telas → Avançado), voltou a bloquear em 2 min.
- **Recursos que Reconhecem Atenção** (Face ID): com o seu rosto por perto, a contagem pode recomeçar. Virar o iPad resolve no teste.

### 19. Mais temas e lista de escolha — ✅ (branch `feat/mais-temas`; Chrome do Mac e iPad físico em 2026-12-26)
Pedido do usuário em 2026-12-26. 9 temas novos: Nord, Gruvbox, One Dark, Solarized Dark, Rosé Pine, Monokai, SynthWave '84, Neon
(feito para o termpad, em preto puro) e Neon Boate (de brincadeira: brilho em volta das letras, `text-shadow`, só nele). O ◐ abre uma lista com amostra das cores, sem cobrir o terminal; os temas entram também na
paleta. "Trocar tema" no menu do app nativo continua passando para o próximo. Paletas públicas, com poucas trocas para ler melhor
(anotadas em `public/themes.js`); `test/themes.test.ts` cobra contraste mínimo dos novos. Só no cliente.
- iPad físico, app nativo (servidor de teste na porta 7682), 2026-12-26: temas neon vistos e aprovados pelo usuário; no Neon Boate, com
  bastante texto na tela, a rolagem ficou lisa e o texto legível. Os outros temas novos e a paleta só foram conferidos no Chrome.
- Não entra: tema claro (os painéis usam texto claro fixo; seria outra etapa).

## Fora do plano (e por quê)

| Ideia | Motivo |
|---|---|
| Linux/Docker/Node rodando no iPad | iPadOS não deixa app criar processos (`fork`/`exec`) |
| Python local, modo offline, SSH/SFTP/Mosh direto do iPad | Exigiriam terminal embutido no app (hoje a tela vem do Mac); a-Shell, Blink e Termius já fazem |
| Trocar xterm.js (Ghostty), emulador iSH | Reescrita sem ganho visível; iSH é lento e GPL |
| Orquestrador multiagente | Já existe o AlFork |
| Xcode no iPad | Não existe; `npm run ios:deploy` já dispara build/instalação do iPad pelo Mac |

## Relatório ao fim de cada item

```markdown
# Entrega — item N
- Branch e commit de partida:
- O que mudou e por quê (arquivos):
- Comportamentos antigos preservados:
- Testes novos e resultado do npm run verify:
- Testado no iPad físico? (ou PENDENTE e como testar):
- Riscos que sobraram:
- Como desfazer:
```
- ⬜ *Suspeita, não reproduzida (2026-12-26):* **`npm run update` e `service:install` de dentro de uma aba do termpad**, na cópia do GitHub,
  podem ser interrompidos quando o serviço reinicia, porque a aba morre junto (no Linux, o systemd encerra o grupo todo). A atualização
  pelo pacote já evita isso rodando fora da aba. Reproduzir: numa cópia do GitHub na VM, rodar `npm run update` numa aba do iPad.
