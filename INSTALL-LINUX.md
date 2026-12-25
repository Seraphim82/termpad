# Instalar o Termpad no Linux — Passo a Passo

Este guia instala o **Termpad** do zero num computador com Linux (um mini PC, por exemplo) para você usar o terminal dele no iPad.

> O computador é um Mac? Siga o [INSTALL.md](./INSTALL.md).

**Você vai precisar de:**
- um Linux de 64 bits com **systemd** (Ubuntu, Debian, Fedora e a maioria dos outros; testado no Ubuntu 26.04);
- uma conta comum nele, **nunca root**, e a senha de administrador para os passos 1 e 2;
- o iPad e uma conta gratuita do [Tailscale](https://tailscale.com).

Os comandos são colados no **terminal do Linux**. Quando o `sudo` pedir a senha, nada aparece enquanto você digita: é normal.

---

## Passo 1 — Instalar os programas necessários

**Ubuntu ou Debian:**
```bash
sudo apt update
sudo apt install curl git python3 build-essential
```

**Fedora:**
```bash
sudo dnf install curl git python3 make gcc-c++
```

**Arch:**
```bash
sudo pacman -S --needed curl git python base-devel
```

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

Ele baixa o Termpad em `~/termpad`. Se faltar o Node.js 23.6 ou mais novo, pergunta se pode baixar o oficial só para a sua conta: aperte **Enter** para aceitar. Se faltar algum programa do passo 1, ele mostra o comando e para; instale e cole de novo.

---

## Passo 4 — Responder às perguntas

O instalador guiado abre sozinho. **Enter** aceita a opção em letra maiúscula: em `[S/n]` é sim, em `[s/N]` é não.

| Pergunta | O que responder |
|---|---|
| **Ativar HTTPS automático…** | **Enter**. Tem que aparecer `✅ HTTPS ativo`. Apareceu `⚠️`? Falta o item 4 do passo 2: termine, faça o item 4 e rode `npm run setup` de novo |
| **Restringir o termpad APENAS ao Tailscale…** (só aparece sem HTTPS) | **Enter**. Assim ele não aparece para outras pessoas no Wi-Fi |
| **Tailscale não detectado. Expor na rede Wi-Fi…** | **Enter** (não). Volte ao passo 2 e depois rode `npm run setup` de novo |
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

O QR venceu? Gere outro com `npm run qr` (depois do passo 6).

---

## Passo 6 — Liberar os comandos do Termpad

Só é preciso se o instalador **baixou o Node.js** no passo 3. Sem isto, o terminal responde `npm: command not found`. Cole uma vez:

```bash
echo 'export PATH="$HOME/.local/share/termpad-node/bin:$PATH"' >> ~/.profile
```

Depois **saia da sua conta e entre de novo** (por SSH, basta desconectar e conectar). Confira:

```bash
cd ~/termpad
npm run service:status
```

---

## Comandos do dia a dia

Rode sempre dentro da pasta do Termpad:

```bash
cd ~/termpad
```

| Comando | O que faz |
|---|---|
| `npm run qr` | Mostra um QR novo para conectar o iPad |
| `npm run service:status` | Diz se o Termpad está rodando |
| `npm run update` | Atualiza o Termpad |
| `npm run blocks:setup` | Liga os blocos de comando (`📦`) no zsh ou no bash 5+; depois abra uma aba nova |
| `npm run codex:setup` | Aprovar o Codex pelo iPad: o `codex` das abas passa a perguntar a você, na aba certa; depois abra uma aba nova |
| `npm run setup` | Abre as perguntas do passo 4 de novo |
| `npm run token:rotate` | Troca a senha de acesso; todo iPad precisa ler o QR de novo |
| `npm run uninstall:all` | Desinstala, depois de confirmar (`~/termpad-uploads` e a pasta do projeto ficam) |

---

## Se algo der errado

**`npm: command not found`**
Faça o passo 6. Se já fez, saia da sua conta e entre de novo.

**"Não foi possível ativar tailscale serve"**
1. Faça o item 4 do passo 2.
2. No [painel do Tailscale](https://login.tailscale.com/admin/dns), confira se **MagicDNS** e **HTTPS Certificates** estão ligados.
3. Rode `npm run setup` de novo.

**O iPad não abre a página**
1. Veja se o Tailscale está ligado no iPad e no Linux (`tailscale status`).
2. Rode `npm run service:status`. Se não estiver rodando: `npm run service:install`.
3. Veja o motivo no registro:
   ```bash
   tail -n 30 ~/.termpad/server.log ~/.termpad/server.err.log
   ```

**A máquina some depois de um tempo parada**
O Termpad não impede o Linux de dormir. Desligue a suspensão automática nas configurações de energia do sistema.

**No `📦`, um comando aparece sem o texto**
O bash do Ubuntu não guarda comando repetido em seguida nem começado por espaço. O resultado (verde ou vermelho) continua certo.
