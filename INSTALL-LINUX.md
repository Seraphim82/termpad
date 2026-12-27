# Instalar o Termpad no Linux — Passo a Passo

**Português** · [English](./INSTALL-LINUX.en.md)

Este guia instala o **Termpad** do zero num computador com Linux (um mini PC, por exemplo) para você usar o terminal dele no iPad.

> O computador é um Mac? Siga o [INSTALL.md](./INSTALL.md).

**Você vai precisar de:**
- um Linux de 64 bits com **systemd** (Ubuntu, Debian, Fedora e a maioria dos outros; testado no Ubuntu 26.04);
- uma conta comum nele, **nunca root**, e a senha de administrador para o passo 2;
- o iPad e uma conta gratuita do [Tailscale](https://tailscale.com).

Os comandos são colados no **terminal do Linux**. Quando o `sudo` pedir a senha, nada aparece enquanto você digita: é normal.

---

## Passo 1 — Conferir o curl

O instalador traz tudo pronto. Só precisa do `curl`, que quase todo Linux já tem:

```bash
curl --version
```

Não achou? No Ubuntu ou Debian: `sudo apt install curl`. No Fedora: `sudo dnf install curl`. No Arch: `sudo pacman -S curl`.

---

## Passo 2 — Ligar o Tailscale

O Tailscale cria um caminho criptografado entre o iPad e o Linux, que funciona também fora de casa.

1. No Linux, instale seguindo a [página oficial](https://tailscale.com/download/linux).
2. Conecte e abra o link que aparecer para entrar na sua conta:
   ```bash
   sudo tailscale up
   ```
3. No iPad, instale o **Tailscale** pela App Store, entre com a **mesma conta** e deixe ligado.
4. **Recomendado:** permita que a sua conta do Linux configure o Tailscale. Sem isso não há HTTPS, e sem HTTPS o iPad não recebe avisos bloqueado nem libera portas pelo `🔌`.
   ```bash
   sudo tailscale set --operator=$USER
   ```
   > A sua conta não pode usar `sudo`? Peça ao administrador para rodar `sudo tailscale set --operator=NOME`, com o nome da sua conta.

   > Isso dá à sua conta o controle do Tailscale **desta máquina**. Se outras pessoas usam a mesma conta do Linux, pense antes de ligar.

---

## Passo 3 — Instalar o Termpad

Cole **sem `sudo`**:

```bash
curl -fsSL https://raw.githubusercontent.com/Seraphim82/termpad/main/install-linux.sh | bash
```

Ele pergunta se pode instalar em `~/termpad`: aperte **Enter** para aceitar. O pacote já traz o Node.js, e o instalador confere o arquivo (SHA-256) antes de abrir. As perguntas saem em português ou inglês, conforme o idioma do sistema; para escolher à mão, rode antes `export TERMPAD_LANG=pt` (ou `en`).

> **Linux mais antigo** (glibc abaixo da 2.35, anterior ao Ubuntu 22.04) ou pasta `~/termpad` que já é uma cópia do GitHub: o instalador compila o Termpad na hora. Se faltar algum programa, ele mostra o comando e para; instale e cole de novo. Se faltar o Node.js 23.6, ele pergunta se pode baixar o oficial só para a sua conta.

---

## Passo 4 — Responder às perguntas

O instalador guiado abre sozinho. **Enter** aceita a opção em letra maiúscula: em `[S/n]` é sim, em `[s/N]` é não.

| Pergunta | O que responder |
|---|---|
| **Ativar HTTPS automático…** | **Enter**. Tem que aparecer `✅ HTTPS ativo`. Apareceu `⚠️`? Falta o item 4 do passo 2: termine, faça o item 4 e rode `~/termpad/termpad setup` |
| **Restringir o termpad APENAS ao Tailscale…** (só aparece sem HTTPS) | **Enter**. Assim ele não aparece para outras pessoas no Wi-Fi |
| **Tailscale não detectado. Expor na rede Wi-Fi…** | **Enter** (não). Volte ao passo 2 e depois rode `~/termpad/termpad setup` |
| **Criar atalhos rápidos em ~/termpad-drives/…** (só com drives em nuvem) | Como preferir |
| **Ligar os avisos do Claude Code / do Codex** (só se estiverem instalados) | **Enter**, se quiser avisos no iPad |
| **Instalar serviço automático (systemd…)** | **Enter**. O Termpad passa a ligar sozinho com a máquina |

No fim aparece um **QR Code** no terminal.

---

## Passo 5 — Abrir no iPad

> O QR vale **3 minutos** e serve para **um aparelho**. Não mande foto dele a ninguém: ele dá acesso ao seu terminal.

1. Aponte a **Câmera** do iPad para o QR e abra o link no Safari.
2. Confira se o terminal mostra o nome da sua conta e da sua máquina Linux.

**Com HTTPS, ponha o ícone na Tela de Início:**
1. Na tela de boas-vindas, toque em **Preparar ícone**.
2. Toque em **Compartilhar** → **Adicionar à Tela de Início** → **Adicionar**.
3. Abra o ícone em até 3 minutos e toque em **Ativar avisos**.

O QR venceu? Gere outro com `~/termpad/termpad qr`.

---

## Comandos do dia a dia

Funcionam em qualquer pasta. Depois de sair da conta e entrar de novo, na maioria dos sistemas basta `termpad qr`, sem o caminho.

| Comando | O que faz |
|---|---|
| `~/termpad/termpad qr` | Mostra um QR novo para conectar o iPad |
| `~/termpad/termpad status` | Diz se o Termpad está rodando |
| `~/termpad/termpad update` | Baixa a versão mais nova. Fecha as abas abertas; se a nova não ligar, a anterior volta |
| `~/termpad/termpad blocks:setup` | Liga os blocos de comando (`📦`) no zsh ou no bash 5+; depois abra uma aba nova |
| `~/termpad/termpad codex:setup` | Aprovar o Codex pelo iPad: o `codex` das abas passa a perguntar a você, na aba certa; depois abra uma aba nova |
| `~/termpad/termpad setup` | Abre as perguntas do passo 4 de novo |
| `~/termpad/termpad token:rotate` | Troca a senha de acesso; todo iPad precisa ler o QR de novo |
| `~/termpad/termpad uninstall` | Desinstala, depois de confirmar (`~/termpad-uploads` e a pasta do projeto ficam) |

> Não guarde arquivos seus na pasta `~/termpad`: instalar de novo por cima troca a pasta inteira.

**Numa cópia do GitHub** também dá para usar o npm dentro de `~/termpad`: `npm run qr`, `npm run service:status`, `npm run update`, `npm run setup`, `npm run token:rotate` e `npm run uninstall:all`. Se o instalador baixou o Node.js, ponha-o no PATH uma vez e entre de novo na conta:

```bash
echo 'export PATH="$HOME/.local/share/termpad-node/bin:$PATH"' >> ~/.profile
```

---

## Se algo der errado

**`npm: command not found`**
Use `~/termpad/termpad` no lugar de `npm run`. Ex.: `~/termpad/termpad qr`.

**"Não foi possível ativar tailscale serve"**
1. Faça o item 4 do passo 2.
2. No [painel do Tailscale](https://login.tailscale.com/admin/dns), confira se **MagicDNS** e **HTTPS Certificates** estão ligados.
3. Rode `~/termpad/termpad setup`.

**O iPad não abre a página**
1. Veja se o Tailscale está ligado no iPad e no Linux (`tailscale status`).
2. Rode `~/termpad/termpad status`. Se não estiver rodando: `~/termpad/termpad service:install`.
3. Veja o motivo no registro:
   ```bash
   tail -n 30 ~/.termpad/server.log ~/.termpad/server.err.log
   ```

**A máquina some depois de um tempo parada**
O Termpad não impede o Linux de dormir. Desligue a suspensão automática nas configurações de energia do sistema.

**No `📦`, um comando aparece sem o texto**
O bash do Ubuntu não guarda comando repetido em seguida nem começado por espaço. O resultado (verde ou vermelho) continua certo.
