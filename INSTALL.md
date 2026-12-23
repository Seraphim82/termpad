# Guia de Instalação Passo a Passo — Termpad

Este guia ensina do zero como instalar o **Termpad** no seu Mac e usar no iPad — tanto no modo **PWA (sem Xcode e sem expirar)** quanto no modo **App Nativo iPadOS (com atalhos `Cmd+T`, `Cmd+1..9`, QR scanner e notificações)**.

> Servidor num Linux (mini PC, por exemplo)? Veja [Servidor no Linux](./README.md#servidor-no-linux) no README.

---

## Pré-requisitos no Mac

1. **Node.js 23.6 ou superior:**
   ```bash
   brew install node
   node -v
   ```
2. **Tailscale (recomendado para usar fora de casa com segurança):**
   - Instale o [Tailscale](https://tailscale.com) no **Mac** e no **iPad** usando a mesma conta.
   - Assim o tráfego fica criptografado (WireGuard) e o Termpad funciona até no 4G/5G ou Wi-Fi de café.

---

## Parte 1 — Instalação Guiada no Mac (1 comando)

Clone o repositório e rode o instalador interativo:

```bash
git clone https://github.com/Seraphim82/termpad.git
cd termpad
npm install
npm run setup
```

O instalador guiado (`npm run setup`) faz tudo com você passo a passo:
1. Verifica a versão do Node.js e se o Tailscale está ativo.
2. Pergunta se deseja travar o servidor **apenas no IP do Tailscale** (recomendado: invisível em Wi-Fi público).
3. Detecta seus drives em nuvem (**iCloud Drive, Google Drive, OneDrive, Dropbox**) e cria atalhos em `~/termpad-drives/`.
4. Pergunta se você quer **avisos do Claude Code no iPad** (quando ele terminar uma tarefa ou pedir aprovação) e liga os hooks com backup do seu `~/.claude/settings.json`.
5. Instala o serviço automático `launchd` + `caffeinate -s` (o Termpad inicia sozinho com o Mac e não dorme na tomada).
6. Gera e exibe o **QR Code** pronto para o iPad!

> **O QR vale 3 minutos e para um aparelho** (é um código de uso único, não a senha). Expirou ou vai parear outro aparelho? Rode `npm run qr`. No Mac, ele também abre o **QR grande numa janela do navegador**, mais fácil de ler; a janela some quando o código vence.

---

## Parte 2 — Escolher como usar no iPad

### Opção A — Modo PWA (mais simples · sem Xcode · nunca expira)

Ideal para começar em 30 segundos, sem cabo e sem renovação de certificado:

1. Aponte a câmera do iPad para o **QR Code** exibido no Mac e abra o link no **Safari**. Aparece a tela **Bem-vindo ao termpad**.
2. Toque em **Preparar ícone**.
3. Toque no botão **Compartilhar** (quadrado com seta para cima) → **Adicionar à Tela de Início** → **Adicionar**.
4. Abra o ícone **termpad** na Tela de Início em até 3 minutos: ele já entra conectado e pergunta se você quer **Ativar avisos**.
5. Se o ícone pedir acesso: no Mac rode `npm run qr` e, no ícone, toque em **📷 Ler QR Code do Mac**.

---

### Opção B — App Nativo iPadOS (atalhos `Cmd+T`/`Cmd+1..9`, QR Scanner, Keychain e Notificações)

#### Primeira instalação (com cabo USB — 1 única vez)
1. Instale o **Xcode** pela Mac App Store.
2. Abra o projeto no Xcode:
   ```bash
   open ios/Termpad.xcodeproj
   ```
3. Configure **sua assinatura** num arquivo local que **nunca vai para o Git**:
   ```bash
   cp ios/Config/Local.xcconfig.example ios/Config/Local.xcconfig
   ```
   Edite `ios/Config/Local.xcconfig`:
   - `DEVELOPMENT_TEAM` = seu Team ID *(10 letras/números; veja em **Xcode → Settings → Accounts** → seu time — pode ser conta gratuita)*.
   - `PRODUCT_BUNDLE_IDENTIFIER` = um nome único seu (ex.: `com.seunome.termpad`).

   > Não escolha o Team pela aba **Signing & Capabilities**: o Xcode gravaria seus dados no `project.pbxproj` (e o `npm run check` acusa).
4. Conecte o iPad no Mac por cabo USB, selecione seu iPad no topo do Xcode e aperte **Run (▶)** (`Cmd + R`).
5. **No iPad (apenas na 1ª vez):**
   - **Ajustes → Privacidade e Segurança → Modo de Desenvolvedor** → Ativar (o iPad reinicia para confirmar).
   - **Ajustes → Geral → Gestão de VPN e Dispositivos** → toque no seu e-mail → **Confiar**.
6. Abra o app **Termpad** no iPad, toque em **Escanear QR Code do Mac** e aponte para o QR do Terminal!

#### Ativar instalação e renovação SEM CABO (Wi-Fi)
> **Sobre a regra dos 7 dias da Apple:** com conta Apple gratuita, a assinatura do app no iPad vale por **7 dias** (seus dados e o Keychain nunca se perdem). Com conta **Apple Developer Program (US\$ 99/ano)**, vale **1 ano** (ou **TestFlight** sem cabo/Xcode).

Para atualizar ou renovar em **1 comando pelo Wi-Fi** (sem cabo USB):
1. Com o iPad conectado 1 última vez por cabo, abra no Xcode: **Window → Devices and Simulators**.
2. Selecione seu iPad na esquerda e marque **Connect via network**.
3. Desconecte o cabo! Sempre que quiser atualizar ou renovar o app, rode no Mac:
   ```bash
   npm run ios:deploy
   ```

---

## Comandos úteis do dia a dia

| Comando | O que faz |
|---|---|
| `npm run setup` | Instalador guiado completo (rede, drives, serviço e QR Code) |
| `npm run qr` | Exibe os links e o QR Code para parear o iPad (também numa janela grande; `-- --no-window` para não abrir) |
| `npm run service:status` | Verifica se o servidor em segundo plano está rodando |
| `npm run service:uninstall` | Para e remove o serviço automático do Mac |
| `npm run drives:setup` | Atualiza os atalhos de drives em `~/termpad-drives/` |
| `npm run ios:deploy` | Compila e instala/renova o app nativo no iPad via Wi-Fi ou cabo |
| `npm run check` | Roda `typecheck` + sintaxe JS + toda a suíte de testes |
