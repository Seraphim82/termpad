# TermPad 2.6 — Vários sistemas ao mesmo tempo

**Objetivo:** o iPad como central: um agente trabalhando no Mac, outro no Linux e, na 3.0, outro no Windows, tudo na mesma tela.

Ideia do usuário em 2026-12-27: "hoje trabalhamos com mais de um agente e se trabalharmos com mais de um sistema ao mesmo
tempo?". Ele aprovou o registro como versão **2.6**, depois da 2.5 (`docs/ROADMAP-2.5.md`) e antes do Windows (`docs/ROADMAP-3.0.md`).
**O plano de cada item ainda precisa da aprovação dele antes de implementar.** Valem as regras do `docs/ROADMAP-3.0.md`.

## Como é hoje (lido no código em 2026-12-27)

- O app guarda vários servidores (`ServerVault`, `ios/Termpad/ConnectionConfig.swift`), mas só um fica ativo (`activeProfile`), numa página só.
- A página fala só com o servidor de onde veio: WebSocket e rotas `/api` no mesmo endereço, e o servidor recusa WebSocket de outra
  origem (`isAllowedOrigin`, `src/server.ts`).
- O painel 🤖 lista só as abas do servidor conectado (`GET /api/agents` e a mensagem `ag`).

## Caminho proposto

O app nativo mantém **uma página viva por sistema**. Cada página continua falando só com o próprio servidor, com o próprio token:
nenhum token passa de um sistema para outro, e a conferência de origem não é afrouxada.

## O que fecha a 2.6 (decidido pelo usuário, 2026-12-29)
- **Código pronto em 2026-12-29:** itens 5, 7 e os acertos do 8. Vistos no iPad na mesma noite. **Falta:** a troca real de versão
  do "Atualizar tudo" no Mac (fica para a primeira versão depois da 2.6), a revisão do Codex das últimas mudanças e a publicação (só com o ok dele).
- **Fica para depois do Windows (3.0),** para nascer já com os três sistemas e não dar retrabalho: itens 2 (tela dividida entre sistemas), 3 (painel 🤖 único)
  e 4 (arquivo de um sistema para o outro), e o condutor leve (ideia B).

## Itens, em ordem

### 1. Protótipo da troca instantânea — ✅ aprovado no iPad, bateria medida em 2026-12-29
- Mac e Linux abertos ao mesmo tempo, com uma barra para pular de um para o outro sem recarregar.
- **A barra, como o usuário pediu (2026-12-27):** três botões, **MAC**, **LINUX** e **WINDOWS**, no espaço vazio do canto inferior direito, na
  linha das teclas. Sistema operando = colorido; fora do ar = apagado. Tocar troca o servidor. O topo da tela e o ⌘, (Configurar servidor…)
  continuam iguais.
- **Bolinha verde (usuário, 2026-12-27):** "o sistema que estiver operando fica com uma bolinha verde dentro da caixa dele os outros não".
  A bolinha marca o sistema em uso na tela, um só por vez; a cor diz quais estão no ar. Confirmado por ele.
- **Ícone no lugar do texto (usuário, 2026-12-27):** cada botão mostra o símbolo do sistema, sem escrever MAC, LINUX ou WINDOWS. Ícones
  escolhidos por ele em `docs/icones-2.6/` (`mac.svg`, `linux.svg`, `windows.svg`): conjuntos Boxicons e Ant Design, pelo nome dos arquivos. São
  de uma cor só e seguem a cor do botão (`currentColor`); conferir a licença dos dois conjuntos e dar o crédito. O nome fica só para o leitor de tela. Antes de publicar, conferir as regras de uso das marcas da Apple e da Microsoft.
- **Cores com o sistema ligado (usuário, 2026-12-27):** Apple **branco**, Linux **amarelo**, Windows **azul**. Desligado = apagado, em cinza.
- A decidir com ele: o que faz o toque num apagado; dois servidores do mesmo sistema; WINDOWS
  aparece apagado até a 3.0; onde ficam os botões quando faltar espaço (iPad em pé, teclado virtual).
- A estudar: os botões podem vir antes das duas páginas vivas, trocando como hoje (recarrega a página), se ele quiser mais cedo.
- Medir no iPad físico a memória, a bateria e o que acontece ao bloquear e voltar, com dois sistemas.
- **Botões prontos e juntados na `feat/versao-2.6` (2026-12-28):** trocam recarregando a página. Verificação completa verde (1118 testes, 1112
  passaram, 6 pulados; e2e, Swift e build do iOS). Falta reinstalar o app e o usuário testar a troca no iPad.
- **Visto no iPad com o Linux (2026-12-28):** os três aparecem, Linux amarelo com a bolinha. A pedido do usuário: barriga do pinguim branca e botões
  mais à esquerda (o botão de teclado do iPadOS cobria o Windows). 
- **Troca com um toque conferida no iPad (usuário, 2026-12-28):** Mac ↔ Linux direta, sem QR nem pergunta, em no máximo 1,5 segundo. Ele perguntou se dá
  para tirar essa espera. Medido: a página inteira (33 pedidos, cerca de 1 MB, sem compressão e com `no-store`) é baixada de novo a cada troca; o
  Tailscale fica ligado o tempo todo e não é trocado. Decisão dele: ir direto para as páginas vivas; comprimir os arquivos
  "não faz sentido, é trabalho desperdiçado".
- **Plano das páginas vivas (aprovado pelo usuário em 2026-12-28, com o segundo sistema abrindo sozinho por trás):**
  1. Regras puras em Swift, com teste: quais páginas ficam vivas (uma por sistema, no máximo duas), qual sai quando entra outra, quando recarregar.
  2. Cada servidor vivo ganha a própria página e a própria ponte com o app. O toque só mostra a outra: sem recarregar, sem pergunta e sem perder
     rascunho. Teclado, atalhos, colar e downloads vão só para a página à mostra.
  3. Bordas: bloquear e voltar, página encerrada pelo iPadOS por falta de memória (hoje o app não trata), servidor que cai, token trocado, e a tela
     ligada (uma página não pode desligar o pedido da outra).
  4. No iPad: tempo da troca, memória e bateria com uma e com duas páginas, e quanto tempo a conexão da página escondida dura.
  - A página escondida precisa se declarar "não visível" ao servidor, para os avisos daquele sistema continuarem chegando (`shouldPush`). A conferir no iPad.
  - Nenhum token passa de uma página para a outra. Só o app muda; exige reinstalar. Se não ficar bom, os botões de hoje continuam.
- **Páginas vivas: código pronto (2026-12-28), falta o iPad.** A página escondida sai da janela (`PageHostView`), então se declara "não visível", e o
  WebKit não a suspende (`inactiveSchedulingPolicy`). Provado no simulador com o código real e dois servidores falsos: 10 trocas sem recarregar nem perder
  estado; a outra página aparece em 55 a 211 ms; conexão escondida de pé após 35 s; aviso do sistema escondido sai e o da tela não; página encerrada
  volta no toque seguinte. A medir no iPad: tempo real, memória, bateria e bloqueio longo.
- **Avisos (decisão do usuário, 2026-12-28):** título "Linux · Codex" no lugar do emoji, frase curta embaixo. Feito (b1ac27b), falta ver no iPad.
- **Conferido no iPad (usuário, 2026-12-28):** troca instantânea; depois de cerca de 1 hora fora, os dois sistemas voltaram sem precisar reconectar;
  "Linux · Codex" chegou com o Linux escondido (dobrado, ver item 8) e com o iPad bloqueado, um só, pelo ícone: o Codex terminou às 17:35:46 e a foto
  da tela bloqueada, das 17:35:54, já mostra o aviso. iPad em pé e janela solta: aprovados (abaixo).
  Computador fora do ar: com o Mac de teste desligado (18:05 a 18:06), a maçã ficou cinza, o Linux seguiu normal e a maçã voltou a branca sozinha. A cor
  demora a mudar porque o app confere os sistemas a cada 30 s (mais até 6 s de espera pela resposta). Falta: memória e bateria.
  Bateria antes da medição (Ajustes do iPad, por hora de tela): 25/12 22% em 2h07 = 10,4%/h; 26/12 27% em 2h31 = 10,7%/h; 27/12 38% em 4h25 = 8,6%/h; média
  9,6%/h, com uma página. Em 28/12, até 18:11: 15% em 57 min = 15,8%/h, dia misto (só depois das 15:07 com duas páginas, e cheio de testes: girar,
  redimensionar, reabrir). Não conclui; medir em uso normal a partir de 15% e 57 min.
  Segunda leitura (28/12, 19:00): 22% em 1h30 na tela. De 18:11 a 19:00 foram 7% em 33 min, cerca de 12,7% por hora (de 11% a 14,5%, pelo
  arredondamento), ainda com testes no meio e só 2 min em segundo plano no dia. Fica entre o normal (9,6%) e o limite combinado (15%): sem conclusão,
  medir de novo em 1 a 2 h de uso normal.
  **Medida final (fotos do usuário, 29/12, 23:54):** 15% em 2h20 na tela = 6,4%/h, com Mac e Linux no app e 2 min em segundo plano; 28/12 fechou em 24% em 1h37 = 14,8%/h.
  O dia 29 fica abaixo da média com uma página (9,6%/h) e do limite combinado (15%), mesmo com testes. **Bateria aprovada.** O 28/12 foi o dia dos testes pesados.
- **iPad em pé (foto do usuário, 2026-12-28):** a barra cortava a tecla `ctrl` e escondia as setas. As 18 teclas agora encolhem juntas
  (mínimo 36 px) e cabem numa linha.
  Conferido no iPad dele às 17:45: as 18 teclas e os três sistemas inteiros em pé. Às 17:50, com o Mail ao lado, os três sistemas aparecem inteiros e as teclas rolam.
- **A barra acompanha a janela (decisão do usuário, 2026-12-28):** "tem que ancorar de acordo com as dimensões que a janela informa". Nada de tamanhos
  fixos: `barLayout` (`public/keys.js`) recebe a largura e a altura da janela e devolve o menor número de linhas em que as 18 teclas cabem inteiras (36 a
  48 px). Os sistemas ficam ao lado, ou em pé quando isso poupa linhas. A barra ocupa até 40% da altura; só abaixo disso ela rola, na vertical, e a
  tecla vale ao soltar o dedo (`onBarPress`). Provado em toda largura de 320 a 1600 px e em 12 janelas seguidas no Chrome, sem recarregar.
  **Aprovado pelo usuário no iPad (2026-12-28)**, puxando a janela para vários tamanhos.
  Com isso, as provas `system-switcher-browser.ts` e `system-switcher-7b-browser.ts` deixaram de exigir a rolagem lateral e exigem tudo à vista.
- **Medidas dos iPads, para testar a tela:** o do usuário é o Pro de 11" (M5), e ele pensa no de 13".

  | iPad Pro (M5) | Pixels (Apple) | Em pé, tela padrão | Em pé, "Mais Espaço" |
  |---|---|---|---|
  | 11" | 2420 × 1668, 264 ppi | 834 × 1210 pontos | **970 × 1408** (medido na foto dele, 1940 × 2816) |
  | 13" | 2752 × 2064, 264 ppi | 1032 × 1376 pontos | a medir |

  Fonte: support.apple.com/en-us/125406 (11") e 125407 (13"). Tela padrão = pixels ÷ 2.
- Aceite: o usuário experimenta no iPad e decide se segue. Se não ficar bom, a 2.6 para aqui.

### 2. Tela dividida entre sistemas — ⬜ → depois do Windows (3.0)
- Um sistema de cada lado, sempre com o nome do sistema visível. Teclado, colar e atalhos vão só para o lado ativo.
- Definir como convive com os pares de abas que já existem dentro de cada página.
- Copiar e colar entre sistemas: selecionar com o trackpad num lado e colar no outro. A cópia feita pelo programa (OSC 52, `bindProgramCopy` em
  `public/keys.js`) hoje exige a aba ativa e a página na tela; com duas páginas na tela, só a do **lado ativo** pode gravar.

### 3. Painel 🤖 único — ⬜ → depois do Windows (3.0)
- Agentes de todos os sistemas numa lista só (ex.: "Linux · Codex · esperando aprovação"); um toque leva à aba certa.
- O cartão de aprovação diz de qual sistema é o pedido, e a resposta vai só para ele. Sistema fora do ar aparece como desligado.

### 4. Arquivo de um sistema para o outro — ⬜ (a estudar) → depois do Windows (3.0)
- Só por gesto explícito, com confirmação do destino e as mesmas proteções de envio e download de hoje.

### 5. Relógio de uso de cada agente — ✅ aprovado no iPad com o Mac de teste em 2026-12-29 (pedido do usuário, 2026-12-27)
- Ícone na barra de cima, ao lado do "online". Ao tocar, um relógio por agente com quanto já usou, quanto falta e quando renova.
- De onde ler (visto no Mac): o Codex grava `rate_limits` nas sessões em `~/.codex/sessions` (janelas de 5 h e de 7 dias, com `used_percent` e
  `resets_at`); o agy tem o comando `agy usage`. O Claude ainda precisa ser conferido.
- Mostrar porcentagem, com a hora da última leitura. Sem dado, dizer "sem informação", nunca zero. Contagem exata de tokens só se o agente informar.
- Só números chegam à página: nenhum texto de conversa, conta ou token. Rota nova com `checkHttpAuth`.
- **Feito (2026-12-29), no estilo "ilha dinâmica" sugerido pelo usuário:** três anéis ao lado do "online"; com o mouse em cima ou um toque, crescem e mostram uso,
  resto e renovação. `GET /api/usage` (`src/usage.ts`, `src/usage-claude.ts`), tela em `public/usage.js`. O Claude responde por `claude -p "/usage"`, sem modelo e sem gastar
  cota, sem carregar hooks nem configurações. O agy pergunta pela rede e leva de 2 a 10 s; guardado por 3 min (Claude, 5 min). Só consulta com a página à vista.
  Provas: `test/usage.test.ts`, `test/usage-client.test.ts`, `test/usage-browser.ts`; números reais das três lidos no Mac. No iPad, o usuário pediu e aprovou: um cartão de vidro por IA e a ilha mais larga, sem quebrar linha.
  No Linux, o login do Antigravity só valia nas abas (opção no `.bashrc`): o relógio agora tenta de novo como a aba faria.
  No Linux de teste (2026-12-29): Claude (que lá escreve a hora com vírgula) e Codex lidos. O agy fica "sem informação" porque só foi conectado por SSH, e ele guarda esse login à
  parte: basta abrir o `agy` numa aba do TermPad e entrar uma vez.

### 6. Copiar o link inteiro — ✅ (pedido do usuário, 2026-12-27; aprovado no iPad com o Mac e o Linux em 2026-12-29)
- Link comprido quebrado em várias linhas (como os de login das IAs): oferecer **Copiar inteiro** e **Abrir**, sem precisar selecionar.
- Juntar só linhas quebradas pela largura da tela; na dúvida, mostrar o link antes. Nada abre sozinho; o link não vai para logs nem avisos.
- Login que termina em `127.0.0.1` ou `localhost`: avisar "termine este login no navegador do computador".

- **Código (2026-12-29), feito no piloto da ideia B:** `public/links.js` (lógica) e painel em `app.js`. Link numa linha só abre direto, como antes; em várias
  linhas, abre o painel; `localhost` sempre mostra o aviso de login. Provas: `test/links.test.ts`, `test/links-browser.ts`.
  No iPad (app nativo, Mac de teste): toque na segunda linha, **Copiar inteiro** e colar no Notas, link completo. Repetido e aprovado com o Linux. Falta um login real.
  Limite: a mais de 200 linhas do começo de um link, o toque não o encontra. Só a página e o servidor mudam; não precisa reinstalar o app.

### 7. "Atualizar tudo" pelo app — 🟨 visto no iPad e provado no Linux, falta a troca real no Mac (aprovado pelo usuário, 2026-12-27)
- No menu Ajuda: atualiza o TermPad do Mac e depois reinstala o app do iPad, sem precisar ir até o Mac. Avisa antes que as abas vão fechar.
- Hoje **Reinstalar app agora** usa o código que já está no Mac (`POST /api/redeploy` roda `ios-deploy`); não atualiza o Mac antes.
- A atualização precisa rodar fora do serviço e das abas: numa cópia do GitHub, `src/update.ts` reinicia o serviço de dentro do próprio processo,
  e a aba que o chamou fecha no meio. Manter a volta sozinha para a versão anterior e mostrar o resultado quando o app reabrir.
- Rota nova com `checkHttpAuth`, comando fixo (nada vindo da página) e um pedido por vez. Ligado ao Linux: só atualiza o servidor; o app continua com o Mac.
- Antes, conferir com a 2.5.0 que o **Ajuda** sozinho instala uma versão nova do app.
- **Feito (2026-12-29) pelo Codex, revisado e corrigido pelo Claude:** menu Ajuda e paleta. Baixa e prova o `npm ci` numa cópia ao lado; troca no lugar (`src/git-update.ts`),
  preservando stash, ramos e arquivos da pessoa; se o serviço não responder, volta. `npm run update` usa o mesmo caminho. O bloqueio em disco (`src/maintenance.ts`) vale também
  para o "Reinstalar app" e se recupera se o Mac desligar no meio. Servidor aberto à mão recusa, para não instalar um serviço por cima de outro.
  Provas: `test/update-all*.test.ts`, `test/update-8b.test.ts`, `test/update-all-browser.ts`. **No iPad com o Linux de teste (2026-12-29, 23:26):** menu Ajuda, pergunta e resultado certos com o
  servidor já na versão publicada; o serviço não reiniciou. 
  **Troca real provada no Linux de teste (2026-12-29, pacote montado para o teste, systemd de verdade):** pacote bom: 4,0 s do pedido ao fim, uns 0,3 s fora do ar;
  pacote quebrado de propósito: voltou sozinho em 6,3 s (uns 2,7 s fora do ar), arquivos iguais aos de antes. Token e avisos intactos nos dois. **Não provado:** a troca no Mac com o launchd.
  **Revisão final do Codex (30/12, `dcdc3b3..6a59ccf`):** 8 defeitos, todos corrigidos com teste: texto escrito durante "Carregando…" se perdia; o ×
  não cancelava a recarga; recarregar nos 5 s de leitura apagava o resultado; resposta atrasada abria dois cards; consulta de 1 s sem prazo; leitura de
  uso guardada além de 30 min; opção de login do agy lembrada para sempre; aviso de falha que garantia "está tudo funcionando".
  **Ideias do usuário no teste (2026-12-29):** botão apagado em "Carregando…" até o servidor responder, card de espera pelo tempo de leitura (3 palavras por segundo, no mínimo 5 s), e textos sem susto na volta e na espera.
  Sem versão nova no Linux, a espera entre pedidos cai de 60 para 10 s.

### 8. Acertos pequenos — 🟨
- **Versão 2.6.0 preparada (30/12):** número, notas (`docs/NOTAS-2.6.0.md` e `.en.md`), READMEs e PDFs nos dois idiomas. `docs/build-pdfs.sh` roda os testes a partir da raiz
  (falhava, porque testes mais novos leem `public/` por caminho relativo). Falta: merge do PR, tag, publicação, app do iPad e servidores.
- Teste do instalador publicado: falhou nas duas tentativas da 2.5.0 ao preparar a conta, antes de instalar (faltava `sudo` para ver o barramento).
  Corrigido no arquivo; falta rodar no GitHub (`workflow_dispatch`) depois do merge.
- CI: ao enviar um ajuste para um PR, cancelar as checagens antigas dele, para não ocuparem a fila das máquinas Mac. **Feito** (só PR; main e tag nunca).
- README: as marcas dos sistemas são dos respectivos donos e o TermPad não tem ligação com eles; manter os créditos dos ícones. **Feito.**
- **Bug: "Tarefa concluída" sem tarefa nenhuma (achado no iPad, 2026-12-28).** Visto: o Codex foi aberto no Linux, o usuário trocou para o Mac e chegou
  "Linux · termpad", sem nenhum pedido ter sido enviado ao Codex (o registro dele mostra só a abertura). Causa: o palpite da página
  (`createIdleNotifier`, 200 caracteres e 3 s de silêncio fora da tela) toma a tela de abertura de um programa por tarefa terminada, e só se cala depois
  do primeiro aviso de verdade daquela aba (`claudeHooks`). Com as páginas vivas, o sistema escondido conta como fora da tela, então aparece mais.
  Reproduzir: abrir o `codex` numa aba e tocar em outro sistema em até 3 s.
  **Feito (2026-12-29):** o servidor avisa a página que há uma IA recém-aberta (`agentFresh`), e o palpite fica calado até o primeiro Enter. **Aprovado no iPad (2026-12-29):** quieto ao abrir o Codex, aviso certo depois do pedido.
  O Codex revisou a parte do Claude e achou 5 erros reais, corrigidos com teste: pedido na linha de comando ou dado cedo demais perdia o aviso verdadeiro; consulta de uso
  deixava processo aberto; o relógio mostrava cota já renovada; "Atualizar tudo" podia apagar um arquivo ignorado pelo Git; falha esperava 60 s.
- **Bug: o 🔔 do app não mostra como desligar os avisos (usuário, 2026-12-28).** Com o ntfy ligado no servidor, o painel só oferece "Criar ícone", "Usar app
  ntfy" e "Agora não"; o "Desligar avisos" fica escondido dentro de "Usar app ntfy". O painel devia dizer o que está ligado (ícone, ntfy) e deixar
  desligar cada um ali mesmo. Fazer junto do item 10.
- **Bug: aviso dobrado com o app aberto e o ícone ligado (iPad, 2026-12-28).** Um pedido só ao Codex no Linux, com o Mac na tela e o ntfy desligado:
  "Linux · Codex" apareceu duas vezes seguidas. Um é o aviso local do app e o outro vem do ícone; só um ficou na Central, porque o do app é
  mostrado sem `.list` (`NotificationManager.willPresent`). Causa: `ntfyCoversNotice` só evita a repetição com o ntfy. O app não sabe se o ícone
  inscrito é deste iPad ou de outro aparelho (`webPushDevices` é só a contagem), então calar o aviso local por ela poderia deixar este iPad sem aviso.
  Fazer junto do item 10, quando o app passar a conhecer o ícone deste iPad.
- **Bug: ao girar para em pé, a página pode ficar com a altura de deitado (foto do usuário, 2026-12-28, 17:45).** A largura girou (970 pontos), mas a barra
  parou em 893 pontos, com preto embaixo: 893 = 970 (altura deitado) menos 77 da faixa do teclado. Não é sempre: às 17:37 a barra parou em 1331 de 1408,
  o certo. Causa ainda não encontrada.
  **Descartado no simulador (iPad Pro 11" M5, código real, aparelho girado por XCUITest, duas páginas e trocas de sistema):** com o teclado na tela, 34
  de 34 giros ficaram certos, e a página usou sempre a altura que o iPadOS informou (`visualViewport`). Então conferir de novo na página, a ideia
  anterior, não deve resolver. **Suspeita:** o iPadOS informa a posição velha do teclado quando há teclado físico, ou quando ele é solto na hora de
  girar; o simulador não imita isso. Candidata a correção, só vista num ensaio que não vale como prova: o app soltar e retomar o foco do terminal
  (`endEditing` + `becomeFirstResponder`) quando a posição do teclado não bater com a janela. **Em observação:** o usuário girou de novo no iPad
  (18:30) e abriu na tela inteira; ele acha que foi falha pontual do iPadOS. No Safari do simulador, com a barra de atalhos do teclado físico à vista, 3 de
  3 medidas certas (poucas: o ensaio estourou o tempo). Não mexer sem o defeito voltar; se voltar, anotar o teclado usado e se tocar no terminal arruma.
- **Bug: com outro app ao lado, os controles de janela do iPadOS (•••) cobrem o nome da primeira aba (foto do usuário, 2026-12-28, 17:50).** Só em janela
  dividida; em tela cheia não aparecem.
  **Feito (2026-12-29):** o app informa o espaço ocupado e a barra de abas começa depois dele (iPadOS 26). **No iPad (2026-12-29):** em janela dividida, as abas começam depois dos •••, e o espaço some em tela cheia. **Aprovado.**
- **Teste instável: `blocks-zsh` (2026-12-28).** Falhou uma vez com `ENOTEMPTY` ao apagar a pasta temporária no fim (linha 17), com o Mac carregado; passou
  na rodada seguinte. Provável: o zsh ainda gravava na pasta. A decidir: esperar o zsh sair antes de apagar.

- **Página antiga depois de atualizar o servidor (achado no iPad, 2026-12-29):** a página aberta só se reconecta e continua com o código velho, sem dizer nada;
  o usuário achou que o "copiar o link inteiro" não funcionava. ⌘R resolveu. Proposto: ao reconectar, comparar a versão da página com a do servidor e oferecer
  "Há uma versão nova. Recarregar", sem recarregar sozinha.
  **Pronto e aprovado no iPad com o Linux (2026-12-29):** mensagem `pv` ao conectar e linha entre as abas e o terminal. O Codex revisou duas vezes e achou três erros reais, corrigidos:
  o nome de "Novo projeto" pela metade se perdia, recarregar com uma aba ainda reconectando a perdia, e os dois avisos se repetiam em círculo. Provas: `test/page-version.test.ts` e
  `test/version-browser.ts`. O servidor precisa reiniciar para começar a avisar.

- **Pergunta que não aparecia ao reabrir uma aba (achado no iPad com o Linux, 2026-12-29):** a página desistia em silêncio se a consulta falhasse na rede ou se
  tivesse carregado escondida (o app carrega o outro computador antes). Agora tenta de novo por alguns segundos e espera a tela aparecer.
  Provado em `test/start-browser.ts`. Aprovado no iPad com o Linux em 2026-12-29.

- **Pergunta só na aba da frente ao reabrir (visto pelo usuário no iPad, 2026-12-29):** com duas abas paradas, só a que estava na tela perguntou; a outra ficou no
  terminal puro. É como foi feito (`askOnOpen` só vai para a aba ativa). **Aprovado por ele, primeiro da próxima sessão:** cada aba parada pergunta na primeira vez que for
  mostrada depois de abrir o app, com as mesmas regras (nada rodando, nada escrito) e sem repetir ao ir e voltar entre abas.
  **Feito e aprovado no iPad com o Mac de teste (2026-12-29)**; prova: `test/start-browser.ts`.

- **⌘R do app não recarregava e o "Conectando" ficava preso (achado no iPad, 2026-12-29):** o app pedia o mesmo endereço, só com o `#t=`, e o WebKit tratava como
  troca de âncora (provado com o WKWebView no Mac: nenhum pedido ao servidor). Corrigido no app (`reload()` com endereço novo, vale na próxima instalação)
  e na página (serve ao app já instalado; aprovado no iPad com o Linux em 2026-12-29). A correção do app em si só entra na próxima instalação.

### 9. "Como você quer trabalhar?" ao abrir um terminal — ✅ (pedido do usuário, 2026-12-28; aprovado no iPad com o Linux em 2026-12-29)
- **Plano aprovado pelo usuário (2026-12-29), em duas partes:** A, o cartão; B, "Novo projeto", só depois da A aprovada no iPad e começando só com o Claude Code.
- **Parte A, código (2026-12-29):** `src/start-options.ts` acha as IAs perguntando ao mesmo shell das abas e lê só modelo e esforço; `GET /api/start`;
  `public/start.js` tem a lista fechada de nomes e comandos (nada que venha do servidor é digitado). O shell abre atrás do cartão; a escolha digita o comando nele.
  Codex, Claude Code, Antigravity e OpenCode, nesta ordem; o Gemini CLI fica de fora. Sem IA, ou com servidor antigo, a aba abre como antes.
  Escolha do Claude, a confirmar no uso: começar a digitar outra coisa tira o cartão, e a letra vai para o terminal.
  Limite: tocar para abrir outro shell na mesma aba, depois de um `exit`, não mostra o cartão.
  Prova: `test/start.test.ts` e `test/start-browser.ts` (página real no Chrome, tela dividida incluída).
  **Aprovada no iPad (2026-12-29, Mac e Linux de teste):** toque (Claude Code), setas e Enter (Só terminal, nada digitado), número (Codex) e
  tela dividida (cartão só na metade nova, OpenCode abriu ali).
  **Pedido do usuário depois do teste (2026-12-29):** "só queria que aparecesse o texto igual ao terminal, não abrir um card", "clicar em + ninguém vai usar".
  Saiu o visual de cartão: agora é texto com a letra, o tamanho e as cores do terminal. A combinar com ele: em que momento a pergunta aparece sem o +.
- **Parte B, instalação depois do "aprovo" (2026-12-29, projetos inventados, Claude Code):** clínica em 140 s, só a `security-audit` no commit da ficha, sem os
  arquivos de teste, dentro do projeto; cardápio em 26 s, nada instalado, porque a ficha não pedia. Pastas de skills e configuração do usuário não mudaram. As duas
  pararam na primeira tarefa. Achado: só ao instalar a skill avisou que os autores recomendam um contêiner; isso devia estar na ficha, antes da aprovação.
Ideia anotada em `docs/IDEIAS.md`. Ao abrir um terminal novo, um cartão pergunta:

```text
Como você quer trabalhar?
<pasta atual>

> 1. Codex        · <modelo> · <esforço>
  2. Claude Code  · <modelo> · <esforço>
  3. Só terminal  · Abrir o shell
```

- **Decisões do usuário:** lista sempre as IAs instaladas na máquina em que se vai trabalhar; mostra modelo e esforço, e escreve "padrão" quando a
  IA não informar; escolhe com 1/2/3, setas e Enter; Esc vai para o shell; não precisa de opção para desligar a pergunta.
- Proposto: tocar na opção também escolhe (iPad sem teclado); a pergunta não aparece ao reconectar, restaurar abas ou abrir um workspace.
- Caminho: a aba abre o shell e a IA é chamada dentro dele, para o terminal continuar aberto quando ela sair. Só comandos de uma lista fechada.
- Rota nova com `checkHttpAuth`, que devolve só nome, modelo, esforço e pasta. Servidor antigo, sem a rota: abre o shell como hoje.
- De onde ler (visto no Mac): Codex em `~/.codex/config.toml` (`model`, `model_reasoning_effort`); agy no `settings.json` dele (`model`, com o
  esforço entre parênteses); Claude em `~/.claude/settings.json`, hoje sem modelo nem esforço definidos, então mostraria "padrão".
- A conferir: o serviço pode não ter no `PATH` as pastas onde as IAs ficam (`~/.local/bin`, `/opt/homebrew/bin`). Hoje a aba nova abre sempre na pasta
  configurada no servidor, não na pasta da aba anterior.
- Muda só o servidor e a página; pela leitura do código, não exige reinstalar o app.

**"Novo projeto" no mesmo cartão (ideia do usuário, 2026-12-29; plano antes do código):**
- Ordem do cartão: as IAs encontradas (Codex, Claude Code, Antigravity, OpenCode…), **Novo projeto** e **Só terminal**.
- **Caminho definido pelo usuário:** 1. a **Grill me** entrevista e pauta o projeto; 2. uma skill nossa, de **montagem da operação**, lê o projeto e decide
  quais ferramentas usar. **Quem sabe o que usar é a skill (decisão do usuário, 2026-12-29):** worktree, security-audit-skill, Ponytail e Superpowers foram
  só exemplos dele, não uma lista.
- Proposto, a confirmar: a entrevista termina num `PROJETO.md`; a montagem escreve um `OPERACAO.md` com cada ferramenta, o motivo, e quem faz o quê; a pessoa
  aprova ou altera antes de instalar ou começar qualquer coisa. A skill parte do que o projeto precisa, olha o que já está instalado e procura fora o que
  faltar. Antes de propor algo de fora, confere origem, licença, manutenção e lê o conteúdo; instala com versão fixa e só naquele projeto.
- Proposto, a confirmar: na 2.6, até a operação aprovada e as tarefas escritas, com envio manual; mandar, cobrar e devolver sozinha fica para a ideia B.
- **Aprovação única (decisão do usuário, 2026-12-29):** a skill decide sozinha, mas só instala depois que a pessoa aprovar a ficha, no fim.
- Worktree só quando houver tarefas paralelas de verdade; projeto novo começa numa pasta só.
- Originais dos exemplos, conferidos no GitHub em 2026-12-29, todos MIT: `mattpocock/skills` (a `grill-me` só chama a `grilling`: levar as duas), `obra/superpowers`,
  `DietrichGebert/ponytail`, `cloudflare/security-audit-skill`. Há muitas cópias com nomes parecidos: a skill precisa achar o original.
- A estudar: o Superpowers já traz entrevista (`brainstorming`), planos e worktrees, e pode disputar com a Grill me e com a nossa skill.
- **Teste das duas skills à mão (2026-12-29), em projetos inventados, com o Claude fazendo o papel da pessoa:** rascunho da skill em
  `projeto/montar-operacao/SKILL.md` (vai junto no pacote), projetos e fichas em `docs/novo-projeto/exemplos/`.
  Entrevista (Grill me, commit `558baad`): 4 rodadas de 12 a 18 s, em português simples, perguntas com resposta sugerida; aceitou os "não" e parou no
  `PROJETO.md` quando pedido. Sem esse pedido, ela diz que vai construir em seguida: o cartão precisa mandar parar.
  Montagem: biblioteca (2 min) e cardápio (1 min) sem nenhuma ferramenta de fora; clínica (7 min) escolheu sozinha a `security-audit` original da
  Cloudflare, com commit fixo, e recusou uma cópia. Não instalou nada antes da aprovação.
  **Não provado:** a instalação depois do "aprovo"; Codex, agy e OpenCode rodando as duas skills; pessoa de verdade respondendo.
  **A acertar:** a leitura do conteúdo de fora foi feita por agentes que relataram, e a ficha disse isso; decidir se basta. A espera de 7 min pede um aviso na tela.
- **2ª volta (pedida pelo usuário, 2026-12-29), código pronto, falta o iPad:**
  - A pergunta aparece sozinha ao abrir o app numa aba parada, ao voltar depois de 5 min fora e ao sair de uma IA; nunca com um programa rodando nem com algo
    escrito na linha. Fica abaixo do prompt, sem cobrir o texto. Uma cor por linha, que se escreve uma vez, e um brilho na escolhida (sem animação contínua).
  - "Novo projeto": pede o nome, cria `~/Projetos/<nome>` (nunca usa uma que já exista) com as skills de `projeto/` e abre o Claude Code.
  - **Decisão do usuário:** a Grill me roda no modelo mais simples, para gastar pouco. A entrevista abre com `--model haiku`; com `/exit`, a montagem abre sozinha
    no modelo normal da pessoa, só se o `PROJETO.md` existir.
  - Provado: saída real das 4 IAs no Mac e das 3 no Linux; entrevista real no Haiku (respostas de 4 a 13 s) e montagem no Opus (54 s, nada instalado, avisos do
    serviço na ficha). Não provado: os dois passos seguidos num terminal de verdade, com `/exit` no meio, e o iPad.
  - Ideia do usuário, sem decisão: escolher o modelo antes de abrir a IA. Hoje ela abre no modelo já configurado.
- **Finalidade e padrão de qualidade (pedido do usuário, 2026-12-29):** a entrevista pergunta "é para você, para vender, ou para você agora e talvez vender
  depois?" e dá uma opinião franca antes de seguir; a montagem tem um padrão fixo de 7 itens (coerência, testes, prova, segurança desde o desenho, revisão por
  quem não fez, auditoria final, sim da pessoa para publicar), gravado no `AGENTS.md` do projeto depois do "aprovo", para toda IA seguir.
  Provado com um projeto inventado (recibos de jardinagem): entrevista no Haiku, respostas de 1 a 16 s; montagem no Opus, 79 s, F1 a F7 com tarefa e teste,
  Codex como revisor; "aprovo" em 21 s, sem começar a tarefa; o Codex, aberto na pasta, repetiu as regras certas.
  **Não provado:** uma tarefa inteira feita e revisada seguindo o padrão (é o piloto da ideia B).
- **No iPad com o Linux (2026-12-29), aprovado pelo usuário:** a pergunta aparece sozinha ao abrir o app e ao sair da IA; "Novo projeto" cria a pasta e abre
  a entrevista; a entrevista vai até o fim; com `/exit`, a montagem abre sozinha. A ficha saiu em cerca de 4 min,
  com as cinco funções cobertas, e o "aprovo" gravou as regras e parou antes da tarefa 1.
  Achados do teste, corrigidos na entrevista: não ficava claro que era a vez da pessoa (agora cada rodada termina em "Sua vez"); "celular ou computador" ficou
  sem decidir (agora pergunta o aparelho); supôs o gênero da pessoa; e, num teste meu, adiou justo o que foi pedido (agora o pedido original entra na 1ª versão).
- **Apagar e recomeçar (pedido do usuário, 2026-12-29):** o projeto só é apagado depois de um segundo sim, a pasta inteira vai para a lixeira, e a IA orienta
  a usar `/exit` e "Novo projeto". Se a pasta sumiu, o terminal volta para a pasta pessoal quando a IA fecha (senão a próxima IA abriria dentro da lixeira).
  Provado: 4 sessões reais pediram a confirmação, uma recebeu o sim e mandou a pasta inteira; comando conferido no zsh e no bash. A regra precisa de título
  próprio no `AGENTS.md`: colada no fim de outro parágrafo, uma sessão nova a ignorou. Limite: projeto reaberto pela opção "Claude Code" (e não pelo
  "Novo projeto") e apagado ali deixa o terminal dentro da lixeira.
- **Achar as IAs (medido no Mac, 2026-12-29):** perguntar ao shell de login leva 0,1 s e achou claude, codex, agy, gemini e opencode. Só com o `PATH` do serviço
  (`src/launchd.ts`) aparece apenas o gemini. Lista fechada de IAs conhecidas. Proposto: deixar o Gemini CLI de fora, porque não aceita mais conta pessoal.

### 10. Ícone "TP Avisos", um só para todos os sistemas — ✅ (pedido do usuário, 2026-12-28; aprovado no iPad em 2026-12-29)

- **Problema:** um ícone por servidor, todos com a cara do TermPad, confunde na hora de abrir. Só o app deve abrir terminal.
- **Decidido pelo usuário:** um ícone branco com "T|>" (o `>` verde no alto da barra forma um P, pontas retas) e "Avisos" embaixo:
  `docs/icones-2.6/avisos.svg`. Tocar nele abre só a lista dos sistemas (ligar, desligar, testar), sem terminal.
- **Etapas:** 1. provar no iPad um ícone recebendo de dois computadores, cada um com a própria chave (dois service workers, um escopo por servidor);
  se não der, voltar ao usuário antes de compartilhar chave. 2. ícone e tela de avisos. 3. o app cadastra os avisos de cada servidor já salvo.
  4. junto: fim do aviso repetido e 🔔 mostrando o que está ligado. 5. tocar no aviso tenta abrir o app. 6. apagar os ícones antigos.
- **Etapa 1, inscrição (iPad, 2026-12-28 18:52):** um ícone aceitou duas inscrições diferentes, uma por chave. Enviados às 18:55:29 (Mac) e
  18:55:47 (Linux), com o iPad bloqueado: o usuário viu os dois chegarem. A foto das 18:56 mostra "Linux · Codex" com o ícone novo; o do Mac não aparece
  nela, só no relato. O iPadOS acrescenta sozinho a linha "from TP Avisos". **Etapa 1 aprovada: não é preciso compartilhar chave.** Falta, no aceite
  final, o aviso do Linux com o Mac desligado.
- **Etapa 2, código (2026-12-28):** tela em `/avisos/` (`public/avisos.*`, `src/avisos.ts`), com ligar, desligar e testar. O ícone não recebe o token:
  troca um código próprio de 3 minutos por uma chave que só abre `/api/avisos/*` (hash em `avisos.json`, 0600; até 5 ícones). O código do ícone não
  serve no terminal, nem o do terminal no ícone. Prova: `test/avisos.test.ts` e `test/avisos-browser.ts` (push simulado).
  **Aprovada no iPad (Linux de teste, 19:26):** ícone criado pelo QR, avisos ligados e teste recebido na hora.
  Ainda mostra só o próprio computador e o 🔔 ainda cria o ícone antigo: isso muda nas etapas 3 e 4.
- **Etapa 3, código (2026-12-28), com o passo a passo pedido pelo usuário:** em Configurar servidor, "Configurar avisos no Safari" (ou "Copiar link dos
  avisos") pede a cada servidor salvo um código de uso único e junta tudo num link. O ícone conecta e testa um por vez ("Chegou?"), pula quem está fora
  do ar e vira uma lista com liga/desliga. O token não sai do app; cada computador aceita o ícone de outro só em `/api/avisos/*` e só vindo de HTTPS
  `*.ts.net`. Servidor salvo por HTTP fica de fora, com aviso. Prova no Chrome com três computadores falsos.
  **Teste real (28/12, à noite):** Chrome temporário no lugar do iPad, link montado pelo código do app, Mac e Linux de teste por HTTPS e avisos entregues
  de verdade. Achou e corrigiu três falhas: aviso de um computador apagava o do outro; o recebedor de avisos instalado nunca se atualizava; a tela ficava
  presa se o serviço de avisos não respondesse. **No iPad (28/12, 20:49):** um ícone só
  conectou ao Mac de teste e ao Linux pelo link do app, e o usuário viu chegar o aviso dos dois. **Etapa 3 aprovada.** O usuário já apagou os ícones
  antigos. A melhorar: a pessoa leu o QR sem saber se era pelo app ou pela câmera, e o primeiro link saiu só com o Linux sem a tela dizer isso no Safari.
- **Etapa 5 aprovada no iPad (2026-12-29):** o app registra `termpad://abrir?c=<impressão digital do computador>` (começo do SHA-256 do
  endereço, igual ao `scopeOf` do ícone) e só troca para um servidor já salvo; o toque no aviso abre `/avisos/?c=`, que tenta passar para o app e mostra o
  botão "Abrir no TermPad"; "Configurar TP Avisos" no 🔔 abre Configurar servidor pelo canal `termpadSettings`. Prova: `test/avisos-abrir-app.test.ts`.
  **Provado (2026-12-29):** no simulador, com três computadores falsos por HTTPS e o link aberto pelo sistema: troca com o app aberto, em segundo plano e
  fechado; computador desconhecido, link com algo a mais e configuração aberta não trocam nada; o pedido da página abre Configurar servidor. No Chrome:
  `?c=` e mensagem chamam o app uma vez, sem o app a lista segue funcionando (`test/avisos-browser.ts`), e o botão do 🔔 (`test/avisos-painel-browser.ts`).
  **No iPad (29/12, Mac e Linux de teste, app reinstalado antes):** o usuário tocou nos avisos e o app abriu sozinho, no computador certo. Fica o jeito B (a
  tela passa sozinha), com o botão de reserva; o jeito A (abrir o app direto do service worker) não foi preciso e não foi escrito.
  A pergunta "Abrir com termpad?", vista no simulador, o usuário não notou no iPad. Ordem ao publicar: primeiro o app novo, depois os servidores.
- **Etapa 4 aprovada no iPad (2026-12-29):** o 🔔 do app mostra TP Avisos e ntfy, cada um com Testar e Desligar. "Confirmar TP Avisos" manda um aviso a um
  ícone só e pergunta se chegou neste iPad; com o sim, o app guarda o id curto dele e para de repetir. O servidor manda junto de cada aviso (`np`, campo `i`) os
  ícones ligados naquela hora, então desligar vale no aviso seguinte. Na dúvida, o app avisa. Prova: `test/avisos-sem-dobro.test.ts` e
  `test/avisos-painel-browser.ts`. Não precisa reinstalar o app.
  **No iPad (29/12, Linux de teste):** ícone confirmado pelo 🔔; com o app aberto, o primeiro aviso chegou dobrado, mas o segundo vinha do ícone antigo, ainda na
  Tela de Início; apagado o ícone, chegou um só (13:25:53). Por isso o 🔔 passou a mostrar também o **ícone antigo**, com "Desligar ícone antigo".
  Também conferido: iPad bloqueado recebe; com o TP Avisos desligado pelo 🔔, o app volta a avisar, uma vez só (13:52:08).
  **Religar pelo 🔔 (pedido do usuário):** desligar pelo app guarda a inscrição no servidor, e "Ligar TP Avisos" a devolve com um aviso de teste, sem abrir o
  ícone. Desligado pelo próprio TP Avisos, só religa por ele. Prova: `test/avisos-religar.test.ts`.
  **Defeito corrigido no caminho:** os três sistemas às vezes não apareciam na página recém-aberta (o app avisava antes de `systems.js` rodar); agora
  `boot-check.js` guarda esse aviso. Prova: `test/system-switcher-cedo.test.ts` e simulador do iPad.
  Limite: ícone apagado do iPad só é descoberto no primeiro envio (a Apple responde 410); nesse aviso o app fica calado, no seguinte volta.
  O 🔔 não oferece mais o ícone antigo.
  As boas-vindas do Safari continuam ensinando o ícone que abre o terminal, que os guias recomendam a quem não tem o app nativo.
- **Etapa 6 (2026-12-29):** o usuário já apagou os ícones antigos do iPad. Com o ok dele, saiu o código que ensinava a criá-los pelo app
  (`openNativeInstallGuide`), o endereço `?install=1`, que só ele gerava, e os três testes dele. Fica "Desligar ícone antigo" no 🔔, para quem ainda tem um.
- **Windows (pedido do usuário):** quando existir, entra neste mesmo ícone como mais um sistema, sem criar ícone novo. A lista não pode ter o número
  de sistemas fixo.
- **Instalador:** ícone e tela vão no pacote do Mac e do Linux. A Apple não deixa instalador criar ícone no iPad: o app oferece na primeira conexão e
  guia até "Adicionar à Tela de Início".
- **Limite:** o ícone fica ligado ao endereço do Mac; com o Mac desligado os avisos do Linux chegam, mas a lista não abre.
- **Cuidados:** segredo em arquivo 0600, nunca em log; revogar um servidor sem derrubar os outros; ícone apagado (404/410) some de todos.
- **Por que não o ntfy:** em 2026-12-28 um aviso saiu do Linux às 15:25:59 e só apareceu no iPad uns 3 minutos depois.
- Aceite: um ícone, avisos do Mac e do Linux chegando por ele com o iPad bloqueado, e o do Linux também com o Mac desligado.
  **Teste final (2026-12-29):** com o Mac desligado, o aviso do Linux chegou ao iPad (relato do usuário). **Item 10 aprovado.**

## Ideias em conversa com o usuário (2026-12-27, ainda sem ordem nem aprovação para fazer)

### A. Marcar na tela e mandar para a IA
- Pré-visualização aberta dentro do app (hoje o 🔌 abre no Safari); **Marcar** congela a tela, a pessoa circula com o dedo ou o Pencil, escreve e toca em
  **Enviar** (a IA que faz o trabalho) ou **Revisar** (outra IA opina, sem mexer). Aproveita o envio de imagem que já existe.
- Mandar junto a página e o tamanho da tela, sem senha nem token do endereço. A pessoa vê a imagem e o destino antes.
- A estudar: vídeo tocando pode sair preto na captura; exige reinstalar o app. A decidir: se a IA já começa ou se o recado espera um Enter.
- Lembrado pelo usuário em 2026-12-30, durante o fechamento da 3.0: "ele abre o pré-visualizador dentro do TermiPad, eu vou, circulo o que eu preciso
  fazer, faço a anotação, clico num botãozinho enviar, você já vê o que eu te mandei e aí você faz as correções". Pela descrição, tocar em **Enviar** já
  põe a IA para trabalhar. Proposta do Claude: primeiro item da 3.1. Falta o usuário confirmar a ordem.

### B. IA administradora (orquestrador)
- A pessoa escolhe uma IA como administradora. Ela divide o trabalho, manda cada parte para outra IA (fazer, revisar, dar opinião), dizendo
  **como quer receber**, e junta tudo numa resposta só. Substitui o vai e vem manual de `TAREFA.md` e `ENTREGA.md`.
- Limites propostos: a administradora não aprova pedidos no lugar da pessoa, não faz push, merge nem publicação; uma pasta por IA; limite de tarefas e de
  idas e voltas; aviso quando a cota estiver acabando (item 5); botão **Parar tudo**.
- **Autonomia (decisão do usuário, 2026-12-27):** a administradora manda sozinha, sem a pessoa tocar em nada a cada envio. Ela recebe e analisa cada entrega:
  ficou ruim, devolve para a mesma IA com o que corrigir; precisa de um acerto leve, ela mesma resolve e avança; ficou bom, segue. Com a pessoa, ela
  discute o resultado e o que for decisão dela.
- **Reunião de pauta (decisão do usuário, 2026-12-27):** antes de começar, a administradora apresenta a pauta: o que entendeu do pedido, quem faz o quê,
  em qual pasta, como cada um entrega, o que pode sem perguntar e o que fica de fora. A pessoa **aprova ou altera**; só então o trabalho começa.
  O que foi aprovado vale para aquele trabalho, e mudar o combinado no meio volta para a pessoa.
- No fim, um relatório no mesmo formato: o que foi pedido, o que ficou pronto, o que foi testado, o que voltou para corrigir e o que falta decidir.
- Proposto, a confirmar: depois de 3 devoluções da mesma tarefa, para e conta à pessoa; uma linha do tempo mostra quem está com o quê.
- **Cota (decisão do usuário, 2026-12-27):** a administradora monitora a cota de todas.
  - Percebeu que uma IA vai parar no meio: a própria administradora redistribui o trabalho e espera a renovação daquela IA para delegar a ela de novo.
  - Todas no limite: **pausa o projeto inteiro**, como o botão de pânico de uma linha de montagem. Daí em diante vigia os relógios e, conforme cada IA é
    liberada, já manda trabalhar.
- Proposto, a confirmar: quem vigia o relógio é o TermPad, não a IA (não gasta cota e funciona com a administradora também parada); antes de pausar, cada
  IA salva o que fez e escreve onde parou, com uma folga de cota para isso; a pauta mostra a cota de cada uma.
- **Todas as frentes ao mesmo tempo (decisão do usuário, 2026-12-27):** num projeto novo, a reunião de pauta pergunta **onde o programa vai rodar** (Mac,
  Linux, Windows…). Quem monta o projeto escolhe. O trabalho anda pareado em todos os escolhidos, em vez de fazer um sistema e depois adaptar ao outro.
- Proposto, a confirmar: um projeto só, com o que é comum feito uma vez e o que é próprio de cada sistema dividido entre as IAs; uma etapa só fecha
  quando passa em todos os escolhidos; sistema desligado conta como "não verificado", nunca como "passou". Windows depende da 3.0.
- A estudar: como o TermPad garante o combinado em cada IA (permissões diferentes em cada uma), em vez de só pedir por escrito.

- **Decisões do usuário (2026-12-29), depois de dois documentos escritos pelo Dot** (`TermPad_Plano_Seguranca_4_Portoes.md` e
  `TermPad_AlFork_Arquitetura_Orquestracao.md`, nos Downloads dele):
  - O **AlFork fica guardado** no GitHub como referência, sem investimento novo e sem apagar nada; não entra no TermPad. Vão as ideias: programa confere o
    teste, quem revisa não é quem fez, outra IA continua quando a cota acaba, nada é publicado sem a pessoa.
  - O caminho é um **condutor leve** dentro do TermPad (fila de tarefas, registro do andamento, vai e volta entre quem faz e quem revisa).
  - **Antes de escrever o condutor, um piloto:** projeto pequeno no Mac, Claude fazendo e Codex revisando, comparado com uma IA sozinha em tempo, token e
    qualidade. Sem ganho, o condutor não é feito.
  - **Resultado do piloto (2026-12-29), item 6 desta lista, mesma tarefa e mesmo modelo nos dois lados; avaliação escrita antes das entregas:**
    Claude sozinho: 14 min, 48 de 49 casos de lógica e 25 de 25 de tela. Claude com o Codex revisando: 14,5 min para fazer e mais 13,5 min em 3 revisões e
    correções (o preço de tabela dos tokens do Claude foi de US$ 3,33 a US$ 4,48; sozinho, US$ 3,87); 49 de 49 e 25 de 25.
    Antes da revisão essa versão já acertava os 49 e os 25: o Codex achou **6 erros reais que nem o Claude nem a avaliação viram**, 4 deles também na versão
    feita sozinha. Uma 4ª leitura achou mais 2, raros, tratados com aviso. Escolhida a versão revisada.
    Vale para uma tarefa só; não mediu duas IAs em paralelo nem tarefa grande.
  - Aprovações: uma para começar (a ficha), outra para publicar; no meio, só se travar ou mudar o combinado. A skill sugere as IAs, a pessoa troca se quiser.
  - A 3.0 continua sendo o Windows.
- **Padrão de qualidade (decisão do usuário, 2026-12-29):** "tudo de melhor em práticas de codificação, segurança, revisão, auditoria e coerência tem que
  estar presente", mesmo que só ele use: "é essa nossa marca". O risco muda a profundidade, nunca tira um item.

### C. Tailscale do Linux e do Windows
- Pedido do usuário em 2026-12-28: "anota ai para discutirmos depois o tailscale do linux e provavelmente do windows também". Falta ele dizer o que quer discutir.
- O que aconteceu naquele dia, para lembrar: o Tailscale do Mac estava desligado e o Linux não era encontrado; ao entrar no Linux por SSH, o Tailscale
  pediu confirmação num link, e a primeira tentativa caiu por um limite de tempo posto pelo Claude.

## Limites

- Só no app nativo. No Safari seria preciso juntar servidores e tokens numa página só, mais trabalhoso e menos seguro.
- Em segundo plano o iPadOS suspende as conexões; com o app fechado, os avisos continuam sendo as notificações de cada servidor.
- Mais de dois sistemas ao mesmo tempo só depois da medição do item 1.
