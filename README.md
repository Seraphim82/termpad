<p align="center">
  <img src="public/icon.svg" alt="termpad logo" width="88" height="88">
</p>

<h1 align="center">termpad</h1>

<p align="center"><a href="./README.en.md">English</a> · <b>Português</b></p>

<p align="center">
  <a href="https://github.com/Seraphim82/termpad/actions/workflows/ci.yml">
    <img src="https://github.com/Seraphim82/termpad/actions/workflows/ci.yml/badge.svg" alt="CI">
  </a>
  <a href="./LICENSE">
    <img src="https://img.shields.io/badge/license-MIT-3ddc84.svg" alt="License: MIT">
  </a>
  <img src="https://img.shields.io/badge/node-%3E%3D23.6-brightgreen.svg" alt="Node >= 23.6">
  <img src="https://img.shields.io/badge/iPadOS-PWA%20%2B%20SwiftUI-blue.svg" alt="iPadOS PWA + SwiftUI">
</p>

<p align="center">
  <strong>A native-quality terminal on the iPad, connected to your Mac, Linux or Windows computer's real shell.</strong><br>
  Run <code>claude</code>, <code>agy</code>, <code>git</code>, dev servers and everything else, at home or away, through Tailscale.
</p>

<p align="center">
  <a href="https://github.com/Seraphim82/termpad/releases/download/v3.0.0/termpad-3.0-en.mp4"><img src="docs/video/capa-en.jpg" alt="TermPad 3.0 intro video: free and open source, for Mac, Linux and Windows" width="640"></a><br>
  <a href="https://github.com/Seraphim82/termpad/releases/download/v3.0.0/termpad-3.0-en.mp4">▶️ Intro video (1 min 6 s, with sound)</a>
</p>

<p align="center"><a href="./README.en.md"><b>Read everything in English, with the install steps →</b></a></p>

---

<h2 align="center">Português</h2>

<p align="center">
  <strong>Terminal de nível app nativo no iPad conectado ao shell real do seu Mac, Linux ou Windows.</strong><br>
  Rode <code>claude</code>, <code>agy</code>, <code>git</code>, servidores dev e tudo mais — de casa ou da rua via Tailscale.
</p>

<p align="center">
  <a href="https://github.com/Seraphim82/termpad/releases/download/v3.0.0/termpad-3.0-pt.mp4"><img src="docs/video/capa-pt.jpg" alt="Vídeo de apresentação do TermPad 3.0: gratuito e de código aberto, para Mac, Linux e Windows" width="640"></a><br>
  <a href="https://github.com/Seraphim82/termpad/releases/download/v3.0.0/termpad-3.0-pt.mp4">▶️ Vídeo de apresentação (1 min 11 s, com som)</a>
</p>

<p align="center">
  <img src="docs/video/demo-pt.gif" alt="Uma IA pede para mudar um arquivo; no iPad, o cartão mostra a mudança e um toque permite" width="640">
</p>

---

```text
iPad (App Nativo SwiftUI ou PWA) ──WebSocket + Bearer Token (Tailscale)──▶ Mac, Linux ou Windows (termpad) ──▶ zsh / bash / PowerShell
```

O iPadOS isola aplicativos em sandbox e não permite rodar Node, Docker, Claude Code ou Antigravity localmente. No **termpad**, o processamento fica no seu Mac, Linux ou Windows e o iPad vira uma tela rápida, responsiva e com atalhos reais de teclado.

## Recursos

- **Múltiplas abas/sessões persistentes:** sessões continuam vivas no Mac quando você bloqueia o iPad ou troca de app, com ponto indicador de atividade em segundo plano e renomeação por duplo toque.
- **App Nativo iPadOS (`ios/`) + PWA:** funciona direto no Safari (*Adicionar à Tela de Início*, sem expirar) ou como app nativo SwiftUI com atalhos reais do Magic Keyboard (`Cmd+T`, `Cmd+W`, `Cmd+1..9`, `Cmd+K`, `Cmd+F` busca, `Cmd+\` Split View, `Cmd+Shift+P` paleta, `Cmd+`/`Cmd-`/`Cmd+0`, `Cmd+,`), scanner nativo de QR Code com confirmação de host, múltiplos servidores no Keychain e notificações locais.
- **Mac, Linux e Windows ao mesmo tempo (app nativo):** botões com o ícone de cada sistema trocam de computador na hora, com as páginas vivas. Bolinha verde = em uso; apagado = fora do ar.
- **"Como você quer trabalhar?":** ao abrir um terminal, escolha entre as IAs instaladas naquele computador ou **Só terminal**, com um toque, setas ou número. **Novo projeto** cria a pasta em `~/Projetos/`, e o Claude Code entrevista você e monta o plano; nada é instalado antes do seu "aprovo".
- **Uso das IAs:** três anéis ao lado do "online" mostram quanto já foi usado do Claude, do Codex e do Antigravity; abra para ver quanto falta e quando renova. Só números chegam à página, e a consulta não gasta cota.
- **Atualizar tudo:** pelo menu **Ajuda** do app ou pela paleta, atualiza o computador conectado e volta sozinho à versão anterior se a nova não ligar. No Mac, também reinstala o app do iPad. As abas fecham.
- **Busca, Split View e Snippets (`🔍` / `◫` / `⚡`):** busque no histórico do terminal com `@xterm/addon-search`, divida a tela com 2 abas lado a lado e dispare comandos rápidos personalizáveis com 1 toque.
- **Colagem segura:** colar texto com várias linhas (ou com caracteres de controle) abre um editor antes de qualquer coisa chegar ao shell: **Inserir** (vai para a linha de comando, sem Enter), **Executar** (depois de revisar), **Salvar como arquivo** no Mac (bytes idênticos, em `~/termpad-uploads/`) ou **Colar direto**. Mostra o destino (host e aba), linhas e bytes, e avisa (sem bloquear) sobre ESC/controle, separadores de linha invisíveis do Notas (`<2028>`) e comandos destrutivos óbvios. Em apps de tela cheia (vim, less, agentes em tela alternativa) a colagem continua literal.
- **Zoom:** ajuste de fonte instantâneo (`A-` / `A+`).
- **Links clicáveis inteligentes:** abre URLs no Safari e reescreve `localhost` / `127.0.0.1` automaticamente para o IP do Mac.
- **Colar imagem com ⌘V:** copie uma captura (rabiscada ou não) ou uma imagem de qualquer app e cole no terminal. Ela vai para `~/termpad-uploads/` e o caminho entra na linha, sem Enter, pronto para a IA ler. PNG, JPEG, GIF ou WebP, até 20 MB; se houver texto copiado junto, vale o texto. As imagens ficam no Mac até você apagar.
- **Teclas F1 a F12:** o teclado do iPad não tem; na paleta `⌘`, busque "F2", por exemplo.
- **Arquivos nos dois sentidos (`📎` / `📥`) + Drives em nuvem:** envie arquivos do iPad para `~/termpad-uploads/` ou baixe arquivos do Mac para o iPad (`GET /api/download`, com validação `realpath` e bloqueio de segredos), além de `npm run drives:setup` para mapear drives em `~/termpad-drives/`.
- **Git e diff (`🔀`):** revise o que o agente mudou antes de aprovar: status do repositório da aba, diff colorido (preparado ou não; tocar no número da linha abre o editor), **Preparar**/**Tirar** por arquivo, commit e push em dois toques (nunca `--force`; sem botão de reset/clean). O commit só sai se o que está preparado for o que você revisou, e roda as checagens do TermPad (segredo, marcador de conflito, arquivo protegido, arquivo acima de 5 MB, mensagem curta); hooks e configurações do repositório que executam programas não rodam. As mesmas checagens rodam no terminal: `~/termpad/termpad git:check` (ou `npm --prefix ~/termpad run git:check` numa cópia do GitHub) na pasta do repositório.
- **Portas / preview (`🔌`):** veja o que está rodando no Mac (porta, programa e pasta do projeto) e abra no iPad com um toque. Porta que só atende no próprio Mac (`127.0.0.1`, comum no Vite) pode ser liberada em dois toques: um HTTPS temporário só dentro do seu Tailscale (`tailscale serve`, nunca Funnel), que fecha em **Fechar**, depois de 8 h, quando o programa sai ou quando o termpad para. Enquanto liberada, a porta fica visível para todo aparelho com acesso ao Mac na sua tailnet, **sem o token do termpad**. Se o Vite recusar o endereço, inclua `.ts.net` em `server.allowedHosts`.
- **Marcar na tela (app do iPad):** pelo `🔌`, o site abre dentro do app. Toque em **Marcar**, circule com o dedo ou o Apple Pencil, escreva o que quer e toque em **Enviar**: a IA da aba recebe a imagem e já começa. **Revisar** pede só a opinião. O desenho fica salvo até você enviar, e cada tela enviada fica no computador, em **Telas marcadas**, até você decidir. Se algo ficou parado (a energia caiu, a IA fechou), na sua próxima mensagem **a própria IA lembra e pergunta** se é para continuar, concluir ou descartar, e faz o que você responder. Tela parada por 5 dias sai sozinha, e o `historico.md` guarda uma linha de cada uma (as últimas 200). O lembrete vem junto com os avisos (`npm run notify:setup`; quem já usava o agy precisa rodar de novo). (No Windows, uma queda no instante exato da gravação ainda pode perder a tela.)
- **Painel dos agentes (`🤖`):** todas as abas do Mac e o que a IA está fazendo em cada uma: **pedindo aprovação** (amarelo), **esperando você** (azul), **terminou** (verde) ou **rodando** (cinza pulsando), com a pasta e há quanto tempo. O mais urgente vem primeiro; o selo no 🤖 conta o que pede você ("terminou" sai do selo quando você abre a aba). Tocar abre a aba, inclusive a de uma sessão aberta por outro aparelho. O painel nunca aprova nem digita nada: o pedido de aprovação aparece na aba, como sempre. Também pela paleta (⌘ → "Painel dos agentes"), e o ponto de cada aba na barra ganha a mesma cor. Claude Code e Codex avisam pelos hooks (o `UserPromptSubmit` marca "rodando"; ligue de novo pelo 🔔 se a instalação for antiga). O agy (Antigravity CLI 1.6+) avisa pelo próprio terminal (OSC 7501): o termpad liga `AGY_CLI_OSC7501=on` e `AGY_CLI_OSC7501_MESSAGES=brief` nas abas novas (se você já definiu essas variáveis, valem as suas). Só o tipo do estado é guardado, na memória do Mac: o texto da IA nunca vai para o painel. Um programa que imprima a sequência do agy pode mudar o que o painel mostra daquela aba, nada além disso.
- **Responder na aba (`💬`):** para agentes sem integração com o termpad (ex.: Aider). O painel mostra o fim da tela da aba ao vivo e botões para **y, n, 1, 2, 3, ↑, ↓, Esc** e **Enter**. Cada toque manda uma tecla só, e o Enter é sempre um toque à parte: você vê a letra na pergunta antes de confirmar. Se a tela mudar, os botões travam até ela parar; sem conexão ou com um cartão de aprovação aberto na aba, nada é enviado. O termpad não avisa quando esses agentes perguntam: quem lê a pergunta e abre o painel é você. Também pela paleta (⌘ → "Responder à pergunta na tela").
- **Temas (`◐`):** 13 temas escuros, do OLED a três neon (SynthWave '84, Neon e o Neon Boate, com as letras brilhando como letreiro). A lista mostra uma amostra das cores e o toque aplica na hora, com o terminal à vista. Também pela paleta (⌘ → "Tema: …").
- **Enquanto você saiu:** ao voltar depois de 5 minutos ou mais fora do app, um cartão mostra, por aba, quem terminou, quem espera você e quais pedidos de aprovação venceram, com o horário. Se nada aconteceu, ele não aparece. Tocar numa linha abre a aba; o cartão nunca aprova nem digita nada. O histórico fica só na memória do Mac (até 24 h, sem texto da IA) e se perde se o serviço reiniciar ou a aba fechar.
- **Tela ligada enquanto uma IA trabalha:** no painel 🤖, o botão **Manter a tela ligada enquanto uma IA trabalha** (desligado de início, vale só para aquele aparelho) impede o iPad de bloquear sozinho enquanto alguma aba está rodando ou pedindo aprovação, com o TermPad na frente e conectado ao Mac. Quando a IA termina ou espera você, ou após 30 minutos sem toque nem tecla, o iPad volta a bloquear normalmente. No navegador precisa do endereço HTTPS; no app nativo, de uma versão instalada depois desta novidade. Com a tela ligada, o terminal fica à vista: não deixe o iPad sozinho em lugar público. Se o iPad não bloquear nem com a IA parada, veja se o **Controle Universal** (mouse e teclado do Mac no iPad) está ligado: ele mantém o iPad acordado, com ou sem o termpad.
- **Blocos de comando (`📦`, opcional):** com `~/termpad/termpad blocks:setup` (ou `npm run blocks:setup` numa cópia do GitHub), cada comando do zsh (ou do bash 5+ no Linux) vira um card com o código de saída e a duração, e o prompt ganha uma faixa na margem (verde = deu certo, vermelha = erro, azul = rodando). Toque num card para ir até ele na tela; **Copiar comando** e **Copiar saída** só copiam quando você toca. O shell marca os comandos com OSC 133 e uma chave que muda a cada aba: um arquivo ou programa que imprima um marcador falso não cria card, e marcador nenhum executa, digita ou copia nada sozinho. Em apps de tela cheia (vim, Claude Code, Codex) nada muda. Vale para abas novas; `~/termpad/termpad blocks:remove` (ou `npm run blocks:remove`) desliga.
- **Paleta de comandos e workspaces (`⌘`, `Ctrl+Shift+P`, `Cmd+Shift+P` no app nativo):** procure ações, abas, snippets e workspaces digitando parte do nome (sem acento; vale até só as iniciais, como `dvt` para Dividir tela); setas escolhem, Enter executa, Esc fecha. Nada roda sem Enter ou toque. **Salvar workspace…** guarda as abas abertas (até 9) com o nome e a pasta atual de cada uma, a aba ativa e a divisão de tela, em `~/.termpad/workspaces.json` no Mac (o Safari e o app nativo veem a mesma lista). **Abrir workspace** abre abas novas ao lado das atuais, cada uma já na sua pasta: **nenhum comando é guardado nem executado**, e nenhuma aba aberta é fechada. Pasta fora da raiz de arquivos, protegida ou apagada abre na pasta padrão com aviso. Apagar pede confirmação.
- **Zero fricção no Mac + HTTPS automático:** instalador guiado (`npm run setup`) com opção de HTTPS automático via `tailscale serve --https=443`, serviço `launchd` + `caffeinate -s` com retry no boot e QR Code no terminal (`npm run qr`).

## Início rápido

> Guia completo passo a passo (incluindo iPad PWA, App Nativo via Xcode e deploy Wi-Fi): **[INSTALL.md](./INSTALL.md)** · Apresentação em PDF: **[termpad-guia-completo.pdf](./docs/termpad-guia-completo.pdf)** · Manual Técnico: **[termpad-manual-tecnico.pdf](./docs/termpad-manual-tecnico.pdf)**

**No Mac, com o instalador** (macOS 13.5 ou mais novo, sem Terminal e sem senha de administrador):

1. Baixe o **[TermPad.pkg](https://github.com/Seraphim82/termpad/releases/latest/download/TermPad.pkg)** e abra.
2. Na primeira vez o macOS bloqueia, porque o TermPad não tem a assinatura paga da Apple. Vá em **Ajustes do Sistema → Privacidade e Segurança**, desça até o aviso do TermPad e clique em **Abrir Mesmo Assim** ([passo a passo](./INSTALL.md)).
3. Responda às perguntas nas janelas e leia o QR com o iPad.

Ele já traz tudo o que precisa, inclusive o Node.js, e fala português ou inglês, conforme o idioma do Mac. Depois, use o comando `~/termpad/termpad` (`qr`, `update`, `status`, `uninstall`, `help`).

**No Mac, em 1 linha** (cole no Terminal, não precisa de sudo):

```bash
curl -fsSL https://raw.githubusercontent.com/Seraphim82/termpad/main/install.sh | bash
```

Ele pergunta antes, baixa o pacote pronto (com o Node.js incluído), confere o SHA-256, instala em `~/termpad` e abre o instalador guiado. Só se não houver pacote para o seu Mac, ou se `~/termpad` já for uma cópia do GitHub, ele usa o código do GitHub, que precisa de git e Node.js. Prefere ler antes de rodar? Abra o [install.sh](./install.sh): é comentado e sem sudo. Para programar no termpad, use o código:

```bash
git clone https://github.com/Seraphim82/termpad.git
cd termpad
npm ci
npm run setup
```

Vai testar o termpad para alguém? Siga o **[roteiro de teste](./docs/ROTEIRO-DE-TESTE.md)**.

Escaneie o **QR Code** no iPad e pronto. O QR leva um **código de pareamento de uso único que vale 3 minutos** (não o token): se expirar, ou para parear outro aparelho, rode `npm run qr` de novo. No Mac, o QR também abre **grande e nítido numa janela do navegador** (mais fácil para a câmera que o QR de letras do Terminal); a janela some sozinha quando o código vence. Para não abrir: `npm run qr -- --no-window` ou `TERMPAD_QR_WINDOW=0`.

**Primeira vez no iPad:** ao abrir pelo Safari, o termpad mostra uma tela de boas-vindas que ensina a pô-lo na **Tela de Início**. O botão **Preparar ícone** gera um código novo de uso único (3 minutos) e o deixa no endereço, então o ícone já abre **conectado**, sem QR nem token. Se o ícone pedir acesso, toque nele em **📷 Ler QR Code** e leia o QR do `npm run qr` (a câmera abre dentro do próprio termpad; o leitor jsQR é servido pelo Mac, sem internet), ou toque em **Copiar código** no Safari e cole lá. Na primeira abertura pelo ícone, ele oferece **Ativar avisos** (o iPad pergunta "Permitir notificações?"). Cada tela aparece uma vez só; para rever o guia, abra no Safari o endereço do termpad com `/?install=1` no fim.

### Servidor no Linux

> Passo a passo do zero: **[INSTALL-LINUX.md](./INSTALL-LINUX.md)**

Serve qualquer Linux com systemd (testado no Ubuntu 26.04). Na máquina, com a sua conta (nunca root):

```bash
curl -fsSL https://raw.githubusercontent.com/Seraphim82/termpad/main/install-linux.sh | bash
```

- Ele baixa um pacote pronto, com o Node.js incluído, e confere o SHA-256: só precisa do `curl`. Vale para Linux de 64 bits (x64 ou arm64) com glibc 2.35 ou mais nova, como o Ubuntu 22.04. Depois, use `~/termpad/termpad` (`qr`, `update`, `status`, `uninstall`, `help`).
- Num sistema mais antigo, ou se `~/termpad` já for uma cópia do GitHub, ele compila na hora e aí precisa de `git`, `python3`, `make` e `g++` (Ubuntu/Debian: `sudo apt install git python3 build-essential`). O instalador nunca usa sudo: mostra o comando e para.
- Nesse caminho, sem Node.js 23.6+, ele oferece baixar o oficial só para a sua conta (`~/.local/share/termpad-node`), conferindo o SHA-256.
- `~/termpad/termpad service:install` (ou `npm run service:install` numa cópia do GitHub) cria um serviço do systemd **da sua conta** (`~/.config/systemd/user/termpad.service`), que sobe junto com a máquina. `status`, `service:uninstall`, `update`, `token:rotate` e `uninstall` funcionam como no Mac.
- HTTPS do Tailscale e liberar portas pelo `🔌` pedem permissão uma vez: `sudo tailscale set --operator=$USER`. Isso dá à sua conta o controle do Tailscale dessa máquina.
- Os blocos de comando (`📦`) funcionam no zsh e no bash 5+. No bash, um comando repetido em seguida ou começado por espaço não vai para o histórico (`HISTCONTROL=ignoreboth`, padrão do Ubuntu) e o card aparece sem o texto dele.
- Só no Mac: `caffeinate` (o termpad não impede o Linux de dormir), instalar o app do iPad (`ios:deploy`) e a janela do QR Code (no Linux ele sai no terminal).

### Servidor no Windows

> Passo a passo do zero: **[INSTALL-WINDOWS.md](./INSTALL-WINDOWS.md)**

Windows 10 ou 11 de 64 bits (x64; testado no Windows 11). No PowerShell normal, sem administrador:

```powershell
irm https://raw.githubusercontent.com/Seraphim82/termpad/main/install-windows.ps1 | iex
```

- Ele baixa um pacote pronto, com o Node.js incluído, confere o SHA-256 e instala em `%LOCALAPPDATA%\TermPad`. Não muda antivírus, firewall nem a política de execução do PowerShell.
- O termpad liga quando você **entra na sua conta** do Windows, e volta sozinho se cair.
- As abas abrem no PowerShell, com os blocos de comando (`📦`) já ligados.
- Ainda não funciona no Windows em ARM.

## Comandos

Instalou pelo pacote? Troque `npm run` por `~/termpad/termpad` (por exemplo, `~/termpad/termpad qr`; `npm start` vira `~/termpad/termpad start`). O `check` é só para a cópia do GitHub, e o `ios:deploy` só funciona no Mac com Xcode.

| Comando | Descrição |
|---|---|
| `npm run setup` | Instalador guiado (Node, Tailscale, drives, `launchd` no Mac ou `systemd` no Linux e QR Code) |
| `npm start` | Inicia o servidor no terminal atual e exibe links + QR Code |
| `npm run qr` | Exibe um QR Code de pareamento novo (uso único, vale 3 minutos) no Terminal e, no Mac, numa janela grande do navegador (`-- --no-window` para não abrir) |
| `npm run token:rotate` | Gera um novo token (`0600`), reinicia o serviço e exibe o novo QR Code |
| `npm run notify:setup` | Liga os avisos do Claude Code e do Codex no iPad (hooks + push pelo ntfy) e manda um teste |
| `npm run notify:test` | Manda um push de teste pelo app ntfy (pelo ícone da Tela de Início, o teste chega ao ativar os avisos) |
| `npm run notify:remove` | Desliga os avisos: tira os hooks do termpad do Claude Code e do Codex e apaga o canal do ntfy |
| `npm run agents:setup` | Ensina o Claude Code, o Codex e o agy a usar a checagem de commit do TermPad (instruções globais; mostra o texto e pergunta antes) |
| `npm run agents:remove` | Tira essas instruções dos três agentes; o resto dos seus arquivos fica igual |
| `npm run blocks:setup` | Liga os blocos de comando: põe um bloco marcado no fim do `~/.zshrc` (ou `$ZDOTDIR/.zshrc`) ou do `~/.bashrc` (Linux com bash), só ativo dentro do termpad; mostra o texto e pergunta antes, com backup |
| `npm run blocks:remove` | Tira esse bloco; o resto do `.zshrc` ou `.bashrc` fica igual |
| `npm run codex:setup` | Faz o `codex` das abas do termpad mandar os pedidos de aprovação para a aba certa e perguntar a você (bloco marcado no `~/.zshrc` ou `~/.bashrc`; com backup). `npm run codex:remove` tira |
| `npm run drives:setup` | Vincula iCloud Drive, Google Drive, OneDrive e Dropbox em `~/termpad-drives/` (no Linux, detecta `~/Dropbox`) |
| `npm run service:install` | Instala e inicia o serviço em segundo plano (`launchd` + `caffeinate -s` no Mac; `systemd` da conta no Linux) |
| `npm run service:status` | Verifica status do serviço e IP do Tailscale |
| `npm run service:uninstall` | Para e remove o serviço em segundo plano |
| `npm run uninstall:all` | Desinstala tudo para recomeçar do zero: serviço, HTTPS do Tailscale do termpad, avisos no Claude Code e no Codex, instruções dos agentes, blocos de comando e ajuste do Codex no `.zshrc`/`.bashrc` e `~/.termpad` (seus arquivos em `~/termpad-uploads` ficam) |
| `npm run ios:deploy` | Só no Mac (com Xcode): compila e instala o app nativo no iPad via Wi-Fi ou cabo e diz até quando ele vale. Perto do vencimento, pede uma assinatura nova; `-- --renovar` pede antes disso. Se o iPad não abrir o app, confie no desenvolvedor em Ajustes → Geral → Gestão de VPN e Dispositivos |
| `npm run check` | Roda `tsc --noEmit`, a sintaxe de todos os `.js` de `public/` e toda a suíte de testes |

## Configuração (variáveis de ambiente)

| Variável | Padrão | Descrição |
|---|---|---|
| `TERMPAD_PORT` | `7681` | Porta HTTP/WebSocket |
| `TERMPAD_HOST` | IP Tailscale ou `127.0.0.1` | Endereço de escuta seguro por padrão. Só use `0.0.0.0` em rede confiável |
| `TERMPAD_ALLOWED_HOSTS` | *(vazio)* | Hostnames extras aceitos no header `Host` separados por vírgula (anti-DNS rebinding) |
| `TERMPAD_CWD` | `$HOME` | Diretório inicial das sessões |
| `TERMPAD_SHELL` | `$SHELL` | Shell utilizado |
| `TERMPAD_SESSION_TTL_MIN` | `1440` (24 h) | Minutos que uma sessão sem cliente conectado sobrevive, contados da última atividade (enquanto o Claude trabalha, ela não expira) |
| `TERMPAD_UPLOAD_DIR` | `~/termpad-uploads` | Destino dos arquivos enviados pelo botão `📎` |
| `TERMPAD_FILES_DIR` | `$HOME` | Raiz do navegador/editor de arquivos (`🗂`); `off` desliga. Versões anteriores ficam em `~/.termpad/backups` (20 por arquivo, 7 dias) |
| `TERMPAD_KEEP_AWAKE` | `1` | `0` desativa `caffeinate -s` no serviço `launchd` |
| `TERMPAD_TOKEN` | gerado | Token fixo opcional (padrão salvo em `~/.termpad/token` com `0600`) |
| `TERMPAD_NTFY_URL` | `https://ntfy.sh` | Servidor ntfy próprio para os avisos (HTTPS; HTTP só em endereço local/Tailscale) |
| `TERMPAD_LANG` | idioma do sistema | Idioma do instalador e dos comandos: `pt` ou `en` |

## Avisos do Claude Code (e do Codex) no iPad

Quando o Claude Code, o Codex ou o agy **termina uma tarefa**, **pede aprovação** ou **fica esperando você** numa aba do termpad:

- **com o termpad aberto no iPad**, aparece um aviso no topo com o nome da aba;
- **pedido de aprovação**: o iPad mostra o que está sendo aprovado (a ferramenta e o comando ou o arquivo) com **Permitir uma vez**, **Negar** e **Abrir aba**. A pergunta também aparece no terminal ao mesmo tempo: responda onde for mais fácil (responder no terminal fecha o pedido no iPad). O iPad aceita a resposta por até **90 s**; depois disso nada é aprovado, o painel some e volta o aviso com as teclas **1 · Sim / Esc** (Claude) ou **y · Sim / Esc** (Codex), que respondem no terminal. Cada decisão vale uma vez, só para aquele pedido. Não existe botão de "permitir sempre": isso você escolhe no próprio terminal;
- **com o iPad bloqueado ou o app fechado**, chega uma notificação. Para ligar, toque no **🔕** da barra de ferramentas:

| Como você abre o termpad | O que o 🔕 faz |
|---|---|
| **Pelo ícone da Tela de Início** (Safari › Compartilhar › Adicionar à Tela de Início), com HTTPS | **Web Push**: o iPad pede "Permitir notificações?" e pronto. **Nenhum app extra.** O servidor fala direto com o serviço de push da Apple e a mensagem vai cifrada de ponta a ponta |
| **App nativo** (Xcode / `npm run ios:deploy`) | Mostra o que está ligado naquele computador, **TP Avisos** e **ntfy**, com **Testar** e **Desligar** em cada um. Na primeira conexão a cada servidor, oferece **Usar TP Avisos** (recomendado, sem outro app), **Usar app ntfy** ou **Agora não** |
| **Safari comum** | Leva à tela do **TP Avisos**, com um link de uso único (3 minutos) |

**TP Avisos:** um ícone branco na Tela de Início, um só para todos os seus computadores, que recebe os avisos e nunca abre o terminal. No app, abra **Configurar servidor** (`⌘,`), toque em **Configurar avisos no Safari** e siga os passos. É preciso HTTPS. Depois toque no **🔔** e em **Confirmar TP Avisos**: chega um aviso de teste e o app pergunta se chegou neste iPad. Com o seu sim, este iPad mostra cada aviso uma vez só; se o ícone for desligado, o app volta a avisar sozinho. Com o TP Avisos e o ntfy ligados, cada aviso chega duas vezes. Sem um desses caminhos, o app nativo não garante avisos com o iPad bloqueado. Quem já usa o termpad pelo ícone antigo da Tela de Início continua recebendo por ele.

Na primeira vez, o termpad pergunta se pode ligar os avisos no Claude Code deste Mac ou servidor Linux (quatro hooks, `Stop`, `Notification`, `PermissionRequest` e `UserPromptSubmit`, em `~/.claude/settings.json`, com backup e sem mexer nos seus outros hooks; o `PermissionRequest` mostra o pedido no iPad e só aprova ou nega se você tocar, com limite de 100 s; funciona junto com apps como o NotchNook). Se o Codex estiver na máquina (`~/.codex` ou `CODEX_HOME`), liga também três hooks nele (`PermissionRequest`, `Stop` e `UserPromptSubmit`, em `~/.codex/hooks.json`, com backup). O `UserPromptSubmit` só serve ao painel dos agentes 🤖 (mostra "rodando"): nunca manda push e não lê o texto do seu pedido. **No Codex há um passo a mais, só uma vez:** por segurança ele não roda hook novo sem você aprovar. Ao abrir, ele mostra *"Hooks need review"*: escolha **Trust all and continue** (ou revise em `/hooks`). O termpad nunca aprova isso por você. No ícone da Tela de Início, tocar no **🔔** de novo desliga. No app nativo, toque em **🔔** e em **Desligar TP Avisos** ou **Desligar ntfy**. Depois de ligar, abas abertas antes precisam ser fechadas e abertas de novo.

Pelo terminal do Mac ou Linux também dá: `~/termpad/termpad notify:setup` (ou `npm run notify:setup` numa cópia do GitHub), `notify:test` e `notify:remove`.

Privacidade e segurança:

- o push leva **só textos fixos** ("Terminou a tarefa.", "Precisa da sua aprovação.", "Está esperando você."). Nada do que a IA escreveu, nenhum comando, caminho, nome de projeto ou de aba sai do Mac. O título leva só o sistema e a IA ("Mac · Claude", "Linux · Codex"), para você saber de onde veio; o nome do computador não vai;
- Web Push: chaves VAPID em `~/.termpad/vapid.json` e inscrições em `~/.termpad/push-subscriptions.json` (`0600`); o Mac só envia para serviços de push conhecidos (Apple, Google, Mozilla, Microsoft) e a mensagem vai cifrada (RFC 8291/8292; a implementação confere byte a byte com o exemplo oficial do RFC);
- o canal do ntfy é um nome aleatório (`termpad-xxxx-xxxx-xxxx-xxxx`) em `~/.termpad/ntfy-topic` (`0600`), nunca gravado em log;
- as rotas do 🔔 (`/api/push/*`) exigem o token principal; a chave de avisos dos shells não serve para elas;
- o comando ou arquivo de um pedido de aprovação vai **só para o app**, pelo canal autenticado: nunca para push nem para log. Caracteres de controle e invisíveis (ESC, bidi, largura zero) aparecem como símbolos, para não esconder parte do comando;
- o hook usa uma chave própria (`TERMPAD_NOTIFY_KEY`, nova a cada início do servidor) que **só** serve para `POST /api/notify` e `POST /api/approval`: não abre o terminal nem outras rotas, e não decide nada (a decisão só vem do iPad, pelo WebSocket com o token principal). O token principal continua fora dos shells;
- o hook só age dentro de um shell do termpad; o Claude no Terminal do Mac não é afetado. Os avisos nunca travam a IA (tempo limite de 2 s). O hook de aprovação espera até 90 s **só** quando há um iPad com a aba aberta ou push ligado; sem ninguém para ver, responde na hora. Ele só escreve a decisão; sem decisão não escreve nada, o que para o Claude e o Codex quer dizer "não decido", e a pergunta normal aparece no terminal;
- "terminou" só vira push quando nenhum aparelho está com a aba aberta; aprovação e espera sempre viram push. Há limite anti-spam: o mesmo aviso da mesma aba no máximo a cada 10 s, exceto pedidos de aprovação, que só têm 1,5 s (aprovou um comando, vem outro logo: os dois chegam).
- o agy (Antigravity) já avisa sozinho quando termina ou espera resposta (pelo terminal, OSC 7501, sem precisar de hook: basta ligar o **🔔** no iPad); o **cartão de aprovação** dele depende do hook instalado pelo `~/termpad/termpad notify:setup` (ou `npm run notify:setup` numa cópia do GitHub; o 🔔 do app instala os hooks do Claude Code e do Codex): o pedido abre o mesmo cartão no iPad, e a sua resposta digita a tecla certa na pergunta que já está no terminal (sem o hook, o pedido de permissão vira só o aviso "agy está esperando você").

## Segurança

- **QR Code sem segredo permanente:** o QR leva um código de pareamento de **uso único que vale 3 minutos** (`#p=`), trocado pelo token em `POST /api/pair`. Um print ou foto do QR depois não serve para nada. Só o hash SHA-256 do código fica em disco (`~/.termpad/pairing.json`, `0600`); gerar outro invalida o anterior; tentativas erradas contam no mesmo limite anti-força-bruta e não apagam o código certo. O app nativo aceita os dois formatos (`#p=` e o antigo `#t=`).

- **Token de 192 bits** salvo em `~/.termpad/token` (`0600`), validado com comparação em tempo constante (`SHA-256` + `timingSafeEqual`), nunca gravado em logs no modo daemon.
- **Proteção contra força bruta:** rate limit em `/auth`, `/api/*` e `/ws` (`429 Too Many Requests` após 20 falhas `401`/min por IP).
- **Hardening HTTP e uploads:** lista fechada de arquivos estáticos (zero path traversal), `CSP`, `X-Frame-Options: DENY`, `nosniff`, `no-referrer`, `no-store`, limite de sessões simultâneas (`503`), uploads atômicos (`flag: "wx"`, `0600`, máx. 20 MB).
- **Marcador da saída nunca vira ação:** os blocos de comando só aceitam OSC 133 com a chave da aba (nova a cada sessão, enviada ao app pelo canal autenticado e tirada do ambiente dos programas pelo próprio zsh). O marcador só desenha o card; copiar e rolar até o comando exigem um toque.
- **Workspace nunca executa nada:** o arquivo não tem campo de comando; restaurar só cria shells. A pasta de cada aba nova (`cwd` no `/ws`) é conferida no Mac com a mesma regra do navegador de arquivos (dentro da raiz, `realpath` contra `..` e symlink, itens protegidos fora) e vale só para sessão nova. Arquivo de workspaces ilegível não é sobrescrito.
- **Colagem nunca executa sozinha:** texto colado com quebra de linha só chega ao shell por um botão do editor; marcadores de *bracketed paste* embutidos no texto (`ESC[201~`, truque para escapar do bloco e rodar comandos) são removidos; aba desconectada não recebe nada pela metade.
- **Rede e HTTPS:** por padrão, o servidor escuta apenas no IP do **Tailscale** (criptografia WireGuard) ou em `127.0.0.1` — nunca em `0.0.0.0` sem opção explícita (`TERMPAD_HOST=0.0.0.0`). Para HTTPS/WSS com certificado válido na sua tailnet, use `tailscale serve --https=443 http://127.0.0.1:7681`. Se suspeitar de vazamento de token, rode `npm run token:rotate`.

- **Auditoria e política:** o relatório completo de segurança está em [`docs/RELATORIO-SEGURANCA.md`](./docs/RELATORIO-SEGURANCA.md) (método, achados corrigidos com teste e recomendações). Para avisar sobre uma falha, veja [`SECURITY.md`](./SECURITY.md). Todo PR roda CodeQL e `npm audit`.

## Estrutura do projeto

```text
src/
  auth.ts         geração e validação de token em tempo constante
  blocks-setup.ts liga/desliga os blocos de comando no .zshrc ou .bashrc (blocks:setup)
  codex-setup.ts  liga/desliga o ajuste do Codex nas abas (codex:setup)
  config.ts       leitura tipada de variáveis de ambiente
  drives.ts       detecção e vínculo de drives em nuvem (~/termpad-drives)
  ios-deploy.ts   build e instalação do app nativo no iPad via USB/Wi-Fi
  launchd.ts      geração de LaunchAgent (.plist) com caffeinate
  main.ts         ponto de entrada com retry de bind no boot
  pair.ts         CLI para exibir links e QR Code (npm run qr)
  qr-window.ts    QR grande numa janela do navegador (só o código de uso único; apagado ao vencer)
  protocol.ts     validação do protocolo JSON WebSocket
  pty.ts          pseudo-terminal real via node-pty
  qr.ts           endereços de rede e renderização de QR Code no terminal
  server.ts       HTTP + WebSocket + REST + rate limiter + headers
  session-cwd.ts  pasta inicial de aba nova (workspaces), sempre dentro da raiz
  service.ts      CLI de gerenciamento do serviço (launchd no Mac, systemd no Linux)
  sessions.ts     gerenciamento de sessões PTY persistentes e scrollback
  setup.ts        instalador guiado interativo (npm run setup)
  static.ts       allowlist fechada de arquivos servidos
  uploads.ts      sanitização e gravação atômica de uploads do iPad
  workspaces.ts   workspaces salvos no Mac (validação, limites, troca atômica)
public/           cliente web (xterm.js, abas, temas, teclas PT-BR, upload, colagem segura em paste.js, blocos em blocks.js, paleta em palette.js, workspaces em workspaces.js)
shell/            termpad-blocks.zsh, termpad-blocks.bash e termpad-codex.sh (blocos OSC 133 e ajuste do Codex)
ios/              app nativo iPadOS em SwiftUI + WKWebView + Keychain + QR Scanner
test/             suíte automatizada (unitários, segurança, E2E e lógica Swift)
```

TypeScript roda direto no **Node 23.6+** (zero-build).

## Licença

[MIT](./LICENSE)

Apple, macOS, Linux, Windows e os demais nomes e logotipos são marcas dos respectivos donos; o TermPad não tem ligação com eles.
Ícones dos sistemas: [Boxicons](https://github.com/box-icons/boxicons) e [Ant Design Icons](https://github.com/ant-design/ant-design-icons), ambos com licença MIT ([textos completos](./docs/ICONES-SISTEMAS-LICENCAS.md)).
