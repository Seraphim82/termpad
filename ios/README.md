# Termpad para iPadOS (SwiftUI + WKWebView)

Wrapper nativo em SwiftUI para rodar o Termpad como app real no iPadOS, liberando atalhos de teclado físico (`Cmd+T`, `Cmd+W`, `Cmd+1..9`, `Cmd+K`, `Cmd+,`) e salvando o servidor/token no **Keychain**.

## Como instalar no iPad (Xcode com conta Apple gratuita)

1. Abra o projeto no Xcode:
   ```bash
   open ~/Desktop/meu-projeto/termpad/ios/Termpad.xcodeproj
   ```
2. Clique em **Termpad** no topo da barra esquerda → aba **Signing & Capabilities**:
   - Em **Team**, selecione sua **Apple ID** (se não aparecer, adicione em **Xcode → Settings → Accounts**).
   - Em **Bundle Identifier**, mude para algo único seu (ex.: `com.seuusuario.termpad`).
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
