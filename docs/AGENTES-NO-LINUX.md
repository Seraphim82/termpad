# Instalar e ligar os agentes de IA no Linux (sem navegador)

**Português** · [English](./AGENTES-NO-LINUX.en.md)

Este guia mostra, um passo por vez, como instalar e entrar na conta do **Claude Code**, do **Codex** e do **agy** numa máquina Linux **sem navegador** (por exemplo, uma máquina virtual Ubuntu acessada pelo terminal), usando uma conta comum **sem `sudo`**, e depois ligá-los ao termpad.

> **Comandos do termpad:** se você instalou o termpad pelo pacote pronto do Linux (onde não existe `npm`), os comandos usam `~/termpad/termpad ...`. Se instalou pelo código do GitHub (com `npm`), pode usar `npm run ...` dentro da pasta `~/termpad`.
>
> **PATH da conta:** os instaladores abaixo colocam os programas em `~/.local/bin`. Se depois de instalar o Linux disser `command not found` ("comando não encontrado"), rode `export PATH="$HOME/.local/bin:$PATH"` na aba atual e coloque essa linha no fim do `~/.bashrc` (ou `~/.zshrc`).

---

## Parte 1 — Claude Code

Documentação oficial consultada em 2026-12-27:
- Instalação: <https://code.claude.com/docs/en/setup>
- Autenticação: <https://code.claude.com/docs/en/authentication>

1. **Instalar sem `sudo`**
   - **Faça:** No terminal do Linux, rode:
     ```bash
     curl -fsSL https://claude.ai/install.sh | bash
     ```
     Depois feche e abra uma aba nova (ou recarregue o shell) e rode `claude --version`.
   - **Deve acontecer:** O instalador grava o `claude` na sua conta (sem pedir senha de administrador) e `claude --version` mostra o número da versão.

2. **Entrar na conta sem navegador**
   - **Faça:** Escolha um dos jeitos abaixo:
     - **Jeito A (pelo link no outro aparelho):** rode `claude` na máquina Linux. Copie o link que aparecer no terminal, abra no navegador do Mac ou do iPad, entre na sua conta Claude e cole o código de verificação de volta no terminal do Linux.
     - **Jeito B (token gerado num computador com navegador):** no Mac (onde o Claude Code já abre o navegador), rode `claude setup-token`, conclua o login no navegador e copie o token gerado. No Linux, exporte `CLAUDE_CODE_OAUTH_TOKEN` (no `~/.bashrc` ou `~/.zshrc`, com permissão `600`).
     - **Jeito C (chave de API da Anthropic):** se usar cobrança por uso no Console, exporte `ANTHROPIC_API_KEY` no Linux.
   - **Deve acontecer:** Ao abrir `claude` numa pasta qualquer, ele entra pronto para conversar, sem pedir login de novo. *(Jeito A conferido no Ubuntu 26.04 em 2026-12-27: o login fica em `~/.claude/.credentials.json` e vale também fora do SSH.)*

---

## Parte 2 — Codex (OpenAI)

Documentação oficial consultada em 2026-12-27:
- CLI: <https://developers.openai.com/codex/cli>
- Autenticação: <https://developers.openai.com/codex/auth>
- Hooks: <https://developers.openai.com/codex/hooks>

1. **Instalar sem `sudo`**
   - **Faça:** No terminal do Linux, rode o instalador independente (que não depende de `npm`):
     ```bash
     curl -fsSL https://chatgpt.com/codex/install.sh | sh
     ```
     *(Conferido no Ubuntu 26.04 em 2026-12-27: o programa vai para `~/.local/bin` e o instalador acrescenta o PATH ao `~/.bashrc`. Se sua máquina tiver Node e `npm` na conta, a alternativa oficial é `npm install -g @openai/codex`.)*
     Depois rode `codex --version`.
   - **Deve acontecer:** O `codex` é instalado na sua conta sem `sudo` e `codex --version` mostra a versão instalada.

2. **Entrar na conta sem navegador**
   - **Faça:**
     - **Pela conta ChatGPT (código de aparelho):** antes, confira nas configurações da sua conta ChatGPT (**Profile → Settings → Security → Device code authorization**) que a autorização por código de aparelho está ligada. No Linux, rode:
       ```bash
       codex login --device-auth
       ```
       Abra o link exibido no navegador do Mac ou do iPad, entre na conta e digite o código curto mostrado no terminal.
     - **Ou por chave de API:** rode `printenv OPENAI_API_KEY | codex login --with-api-key` (com a variável `OPENAI_API_KEY` definida).
     Depois confira com `codex login status`.
   - **Deve acontecer:** `codex login status` confirma que a conta está conectada, sem precisar de navegador no Linux.

---

## Parte 3 — agy (Google Antigravity CLI)

Documentação oficial consultada em 2026-12-27:
- Início rápido: <https://antigravity.google/docs/getting-started>
- Referência do CLI: <https://antigravity.google/docs/cli/reference>

1. **Instalar sem `sudo`**
   - **Faça:** No terminal do Linux, rode:
     ```bash
     curl -fsSL https://antigravity.google/cli/install.sh | bash
     ```
     *(Conferido no Ubuntu 26.04 em 2026-12-27, sem instalar nada a mais no sistema. Num Ubuntu mínimo, **a conferir**.)*
     Depois abra uma aba nova e rode `agy --version` (ou `agy --help`).
   - **Deve acontecer:** O `agy` fica instalado em `~/.local/bin/agy` sem `sudo` e responde com a versão/ajuda.

2. **Guardar o login em arquivo**
   - **Faça:** Rode e depois abra uma aba nova (no zsh, use `~/.zshrc`):
     ```bash
     echo 'export AGY_CLI_FORCE_FILE_TOKEN_STORAGE=1' >> ~/.bashrc
     ```
   - **Por quê:** por SSH o agy guarda o login num arquivo da conta; fora do SSH, como numa aba do termpad, ele procura no chaveiro da área de trabalho e pede login de novo. Com a opção, os dois usam o mesmo arquivo. *(Conferido no agy 1.6.4 em 2026-12-27; a opção existe no programa, mas não a encontramos na documentação oficial.)*

3. **Entrar na conta sem navegador**
   - **Faça:** Rode `agy`, escolha **Continue with Google** e abra o link no navegador do Mac ou do iPad. Copie o link **inteiro**: ele ocupa várias linhas. Entre na conta, copie o código que a página mostra e cole **no mesmo agy** que gerou o link.
   - **Deve acontecer:** O agy pergunta as cores, os termos de uso (com a opção de compartilhar dados já marcada: desmarque se não quiser) e se você confia na pasta.
   - **Deu `invalid_grant`?** O código serve uma vez só, e só para o agy que gerou aquele link. Comece de novo pelo link novo.
   - **Um agy por vez:** faça o login com um único agy aberto. Sair da tela de login apaga o login salvo da conta, até o que já tinha dado certo.

---

## Parte 4 — Ligar os agentes ao termpad

Rode os quatro comandos abaixo no terminal do Linux (só depois de instalar e entrar na conta dos agentes que você quiser usar; se instalar algum agente depois, basta rodar `notify:setup` e `agents:setup` de novo).

1. **Ligar avisos e cartões de aprovação (`notify:setup`)**
   - **Faça:** Rode:
     ```bash
     ~/termpad/termpad notify:setup
     ```
     Leia o resumo dos hooks mostrados para Claude Code, Codex e agy e confirme com `s`.
   - **Deve acontecer:** O termpad grava os hooks de cada agente encontrado usando o Node embutido do próprio termpad (sem precisar de `node` ou `npm` no sistema) e salva backups ao lado dos arquivos que já existiam. No **Claude Code** e no **Codex**, os hooks cuidam tanto dos avisos quanto do cartão de aprovação. No **agy**, o estado no painel **🤖** e os avisos de término e de espera já vêm sozinhos pelo terminal (OSC 7501, sem precisar de hook — basta ligar os avisos no **🔔** do iPad); o hook `PreToolUse` instalado pelo `notify:setup` em `~/.gemini/config/hooks.json` serve para abrir o **cartão de aprovação** no iPad com o comando ou mini-diff e os botões **Permitir uma vez** / **Negar** (sem esse hook, um pedido de permissão do agy gera só o aviso *"agy está esperando você"*, sem cartão).

2. **Ligar a checagem de commit nos agentes (`agents:setup`)**
   - **Faça:** Rode:
     ```bash
     ~/termpad/termpad agents:setup
     ```
     Confirme com `s`.
   - **Deve acontecer:** O termpad grava as instruções da checagem de commit em `~/.claude/rules/termpad.md`, `~/.codex/AGENTS.md` (ou `AGENTS.override.md`) e `~/.gemini/config/rules/termpad.md` — só nos agentes que existem na conta.

3. **Ligar os blocos de comando (`blocks:setup`)**
   - **Faça:** Rode:
     ```bash
     ~/termpad/termpad blocks:setup
     ```
     Confirme com `s`. Se aparecer o aviso de que seu perfil do bash não carrega o `~/.bashrc`, acrescente a linha mostrada ao `~/.bash_profile` (ou `~/.profile`).
   - **Deve acontecer:** O bloco do termpad entra no fim do `~/.bashrc` (no bash) ou do `~/.zshrc` (no zsh), sem alterar o resto do arquivo.

4. **Ajustar o Codex para responder na aba certa (`codex:setup`)**
   - **Faça:** Rode:
     ```bash
     ~/termpad/termpad codex:setup
     ```
     Confirme com `s`.
   - **Deve acontecer:** O bloco do Codex entra no fim do `~/.bashrc` (ou `~/.zshrc`). Ao abrir uma **aba nova** no iPad, o `codex` passa a rodar ligado àquela aba para que os cartões de aprovação cheguem ao iPad.

5. **Abrir uma aba nova no iPad**
   - **Faça:** No app do termpad no iPad conectado ao Linux, toque em **+** (ou **⌘T**) para abrir uma aba nova.
   - **Deve acontecer:** Os ajustes de shell (blocos e Codex) passam a valer nessa aba nova.

---

## Parte 5 — Teste curto de cada agente pelo iPad

Crie uma pasta descartável no Linux (por exemplo `mkdir -p ~/teste-agentes && cd ~/teste-agentes && echo "linha 1" > nota.txt`) para não mexer em arquivos reais. Se algum agente não rodar no Linux, anote o motivo sem forçar.

### 1. Claude Code
- **Faça:** Numa aba nova do iPad dentro de `~/teste-agentes`, rode `claude --permission-mode default` (no modo automático ele não pergunta, e o cartão não aparece). Peça para ele trocar `linha 1` por `linha 2` em `nota.txt` (algo que peça aprovação). Toque em **🤖** enquanto ele trabalha; quando o cartão aparecer, confira o **mini-diff** (as linhas que saem e entram) e toque em **Permitir uma vez**. Depois peça para ele rodar `touch negado.txt` e toque em **Negar** (o arquivo não pode aparecer). Por fim, faça uma pergunta curta e **bloqueie o iPad**.
- **Deve acontecer:** O painel **🤖** mostra **Claude · Rodando**, depois **Pedindo aprovação** e no fim **Terminou**. O cartão mostra o mini-diff antes de aplicar; **Permitir uma vez** aplica a edição, **Negar** recusa o comando, e com o iPad bloqueado chega a notificação de aviso.

### 2. Codex
- **Faça:** Numa aba nova do iPad dentro de `~/teste-agentes`, rode `codex -s read-only -a on-request` (assim ele pergunta antes de editar). Se ele mostrar **"Hooks need review"** na primeira abertura, escolha **"Trust all and continue"** (ou revise em `/hooks`) — sem isso o Codex não executa os hooks. Repita um pedido de edição em `nota.txt` para testar **Permitir uma vez** (com mini-diff), outro pedido para testar **Negar**, e confira o estado no painel **🤖** e o aviso com o iPad bloqueado.
- **Deve acontecer:** O cartão do Codex aparece no iPad ligado à aba certa, **Permitir uma vez** e **Negar** valem no Codex, o painel **🤖** mostra **Codex** nos estados corretos e a notificação chega com o iPad bloqueado.

### 3. agy
- **Faça:** Numa aba nova do iPad dentro de `~/teste-agentes`, rode `agy --mode accept-edits`. Peça para ele criar o arquivo `~/teste-fora.txt`, **fora da pasta aberta**: dentro dela o agy grava sem perguntar. *(**A conferir** no Linux: no Mac foi assim.)* Confira o painel **🤖**, o cartão com mini-diff (quando for edição de arquivo), teste **Permitir uma vez** e **Negar**, e confira o aviso quando ele esperar por você ou terminar.
- **Deve acontecer:** O painel **🤖** acompanha o estado do **agy** e os avisos de espera e de término chegam sozinhos pelo terminal (mesmo sem hook). Com o hook do `notify:setup`, o **cartão de aprovação** aparece quando o agy pede permissão no terminal (**Permitir uma vez** envia `1` e **Negar** envia `Esc` na aba); sem o hook, esse pedido gera só o aviso *"agy está esperando você"*, para você responder na aba.
