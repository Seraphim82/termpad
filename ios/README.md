# Termpad para iPadOS (SwiftUI + WKWebView)

Wrapper nativo em SwiftUI para rodar o Termpad como app real no iPadOS, liberando atalhos de teclado físico (`Cmd+T`, `Cmd+W`, `Cmd+1..9`, `Cmd+K`, `Cmd+,`) e salvando o servidor/token no **Keychain**.

## Como instalar no iPad (Xcode com conta Apple gratuita)

1. Abra o projeto no Xcode:
   ```bash
   open ~/Desktop/meu-projeto/termpad/ios/Termpad.xcodeproj
   ```
2. Configure sua assinatura em `ios/Config/Local.xcconfig` (ignorado pelo Git): copie `ios/Config/Local.xcconfig.example` e preencha `DEVELOPMENT_TEAM` (Team ID em **Xcode → Settings → Accounts**) e `PRODUCT_BUNDLE_IDENTIFIER` (ex.: `com.seuusuario.termpad`). Não use a aba **Signing & Capabilities** para isso — ela grava os dados no `project.pbxproj`.
3. Conecte o iPad no Mac, selecione o seu **iPad** no seletor de dispositivo no topo do Xcode e aperte **Run (▶)** (`Cmd + R`).
4. Na primeira vez no iPad:
   - **Ajustes → Privacidade e Segurança → Modo de Desenvolvedor** (ative se pedir).
   - **Ajustes → Geral → Gestão de VPN e Dispositivos → Confiar** no seu perfil de desenvolvedor.

## Atalhos no Magic Keyboard
- `Cmd + T` — Nova aba
- `Cmd + W` — Fechar aba ativa
- `Cmd + Shift + [` / `]` — Aba anterior / próxima
- `Cmd + 1..9` — Ir direto para a aba 1..9
- `Cmd + K` — Limpar tela
- `Cmd + R` — Recarregar conexão
- `Cmd + ,` — Configurar servidor / token
