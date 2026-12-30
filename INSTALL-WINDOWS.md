# Instalar o Termpad no Windows — Passo a Passo

**Português** · [English](./INSTALL-WINDOWS.en.md)

Este guia instala o **Termpad** do zero num computador com Windows para você usar o PowerShell dele no iPad.

> O computador é um Mac? Siga o [INSTALL.md](./INSTALL.md). É Linux? Siga o [INSTALL-LINUX.md](./INSTALL-LINUX.md).

**Você vai precisar de:**
- Windows 10 ou 11 de 64 bits com processador Intel ou AMD (x64; testado no Windows 11). Windows em ARM ainda não funciona;
- a sua conta comum do Windows; o Termpad não pede administrador;
- o iPad e uma conta gratuita do [Tailscale](https://tailscale.com).

---

## Passo 1 — Ligar o Tailscale

O Tailscale cria um caminho criptografado entre o iPad e o computador, que funciona também fora de casa.

1. No Windows, instale pela [página oficial](https://tailscale.com/download/windows) e entre na sua conta. Este programa pode pedir administrador.
2. No iPad, instale o **Tailscale** pela App Store, entre com a **mesma conta** e deixe ligado.

---

## Passo 2 — Instalar o Termpad

Abra o menu Iniciar, digite **PowerShell** e abra normalmente, **sem** "Executar como administrador". Cole:

```powershell
irm https://raw.githubusercontent.com/Seraphim82/termpad/main/install-windows.ps1 | iex
```

Ele pergunta se pode instalar em `%LOCALAPPDATA%\TermPad`: aperte **Enter** para aceitar. O pacote já traz o Node.js, e o instalador confere o arquivo (SHA-256) antes de abrir. As perguntas saem em português ou inglês, conforme o idioma do Windows; para escolher à mão, rode antes `$env:TERMPAD_LANG = 'pt'` (ou `'en'`).

---

## Passo 3 — Responder às perguntas

**Enter** aceita a opção em letra maiúscula: em `[S/n]` é sim, em `[s/N]` é não.

| Pergunta | O que responder |
|---|---|
| **Ativar HTTPS automático…** | **Enter**. Sem HTTPS, o iPad não recebe avisos bloqueado |
| **Restringir o termpad APENAS ao Tailscale…** (só aparece sem HTTPS) | **Enter**. Assim ele não aparece para outras pessoas no Wi-Fi |
| **Tailscale não detectado. Expor na rede Wi-Fi…** | **Enter** (não). Volte ao passo 1 e rode o `setup` de novo |
| **Ligar os avisos do Claude Code / do Codex** (só se estiverem instalados) | **Enter**, se quiser avisos no iPad |
| **Ligar o termpad sozinho quando você entrar nesta conta…** | **Enter** |

No fim aparece um **QR Code**.

> O Termpad liga quando você **entra na sua conta** do Windows. Se o computador reiniciar sozinho, ele só volta depois que alguém entrar.

---

## Passo 4 — Abrir no iPad

> O QR vale **3 minutos** e serve para **um aparelho**. Não mande foto dele a ninguém: ele dá acesso ao seu terminal.

- **App do iPad:** na tela de servidores, toque em **Escanear QR Code do Mac ou servidor** e confirme em **Conectar**.
- **Sem o app:** aponte a **Câmera** do iPad para o QR e abra o link no Safari.

O QR venceu? Gere outro com o comando `qr`, abaixo.

---

## Instalar as IAs

São opcionais. Cole uma linha por vez no PowerShell. Depois abra uma aba nova: ela encontra o que acabou de ser instalado.

**Claude Code**
```powershell
irm https://claude.ai/install.ps1 | iex
```

**Codex** (escreva assim mesmo: a linha curta do site pode falhar numa janela normal do PowerShell)
```powershell
powershell -NoProfile -Command "irm https://chatgpt.com/codex/install.ps1 | iex"
```

**Antigravity**
```powershell
powershell -NoProfile -Command "irm https://antigravity.google/cli/install.ps1 | iex"
```

Para entrar na conta do Codex pelo iPad, use `codex login --device-auth`: ele mostra um endereço e um código para abrir no Safari.

---

## Comandos do dia a dia

Cole no PowerShell do computador ou numa aba do Termpad.

| Comando | O que faz |
|---|---|
| `& "$env:LOCALAPPDATA\TermPad\termpad.cmd" qr` | Mostra um QR novo para conectar o iPad |
| `& "$env:LOCALAPPDATA\TermPad\termpad.cmd" status` | Diz se o Termpad está rodando |
| `& "$env:LOCALAPPDATA\TermPad\termpad.cmd" update` | Baixa a versão mais nova. Fecha as abas abertas; se a nova não ligar, a anterior volta |
| `& "$env:LOCALAPPDATA\TermPad\termpad.cmd" setup` | Abre as perguntas do passo 3 de novo |
| `& "$env:LOCALAPPDATA\TermPad\termpad.cmd" token:rotate` | Troca a senha de acesso; todo iPad precisa ler o QR de novo |
| `& "$env:LOCALAPPDATA\TermPad\termpad.cmd" uninstall` | Desinstala, depois de confirmar |

> Não guarde arquivos seus na pasta do Termpad: atualizar troca a pasta inteira.

---

## Se algo der errado

**"Esta janela é de administrador"**
Feche e abra o PowerShell normal, sem "Executar como administrador".

**"O arquivo baixado não confere com o SHA-256"**
Nada foi instalado. Tente de novo; se repetir, [avise no GitHub](https://github.com/Seraphim82/termpad/issues).

**O antivírus ou o Windows bloqueou**
Não desligue a proteção. Veja no Histórico de proteção qual arquivo foi bloqueado e [avise no GitHub](https://github.com/Seraphim82/termpad/issues).

**O iPad não abre a página**
1. Veja se o Tailscale está ligado no iPad e no Windows.
2. Rode o comando `status`, acima.
3. Veja o motivo no registro:
   ```powershell
   Get-Content "$HOME\.termpad\server.err.log" -Tail 30
   ```

**O computador some depois de um tempo parado**
O Termpad não impede o Windows de dormir. Mude em **Configurações → Sistema → Energia**.
