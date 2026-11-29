# Resposta à Revisão de Segurança e Qualidade — termpad (v1.1)

- **Data:** 29/11/2026
- **Commits desta rodada:** `5610a15` → `195914f` (branch `main`)
- **Verificação final:**
  - `npm run check`: **102/102 testes verdes** (`tsc --noEmit` + `node --check public/app.js` + 16 suítes incluindo testes compilados em Swift)
  - `xcodebuild -project ios/Termpad.xcodeproj -target Termpad -sdk iphonesimulator -configuration Debug CODE_SIGNING_ALLOWED=NO build`: **`BUILD SUCCEEDED`**
  - `ios/Termpad.xcodeproj/project.pbxproj`: **intocado no Git** (nenhum Team ID, Bundle ID pessoal, IP real ou token no histórico).

---

## 1. O que foi feito (e por quê)

### Item 2 — `unhandledRejection` no upload/PATCH (`5610a15`)
- **O que foi feito:** envolvemos `saveUpload` em `try/catch` respondendo `500 { error: "upload_failed" }`, adicionamos `.catch(...)` nas chains assíncronas de `POST /api/upload` e `PATCH /api/sessions/:id` em `src/server.ts`, e registramos um handler global `process.on("unhandledRejection", ...)` em `src/main.ts`.
- **Por quê:** uma falha de I/O (disco cheio, permissão ou `uploadDir` apontando para arquivo) derrubava o processo Node e matava todas as sessões PTY abertas (ex.: um Claude Code no meio de uma tarefa).
- **Teste adicionado:** `test/uploads.test.ts` — upload com `uploadDir` inválido responde `500` em `<1s` e o servidor segue respondendo `200` em `GET /`.

### Item 6.6 — Detecção exata do Tailscale `100.64.0.0/10` (`3108ff5`)
- **O que foi feito:** criamos `src/net.ts` com `isTailscaleIp()` e `findTailscaleIp()` validando estritamente a faixa CGNAT `100.64.0.0/10` (segundo octeto `64..127` e octetos IPv4 válidos), substituindo todos os `startsWith("100.")` em `src/qr.ts`, `src/setup.ts` e `src/service.ts`.
- **Por quê:** `startsWith("100.")` gerava falso positivo em IPs públicos `100.0.0.0–100.63.255.255` e `100.128.0.0–100.255.255.255`.
- **Testes adicionados:** `test/net.test.ts` (bordas da faixa `/10`, IPs públicos `100.1.2.3`, entradas malformadas).

### Item 1 — Host padrão seguro, aviso em `0.0.0.0`, `npm run token:rotate` e HTTPS via `tailscale serve` (`b4589b5`)
- **O que foi feito:**
  - `loadConfig()` (`src/config.ts`) deixou de usar `0.0.0.0` como padrão: agora escolhe o IP do Tailscale quando detectado, ou `127.0.0.1` caso contrário. Expor na LAN exige `TERMPAD_HOST=0.0.0.0` explícito.
  - `insecureBindWarning()` (`src/config.ts` / `src/main.ts`) imprime aviso visível quando o servidor sobe em `0.0.0.0` ou `::` sem TLS.
  - `src/setup.ts` agora recomenda `127.0.0.1` quando o Tailscale não está ativo e pergunta explicitamente antes de abrir em `0.0.0.0`.
  - Criamos `rotateToken()` (`src/auth.ts`) e o comando `npm run token:rotate` (`src/rotate-token.ts`), que gera novo token de 192 bits com permissão `0600`, reinicia o `launchd` via `launchctl kickstart -k` (se instalado) e exibe o novo QR Code.
  - Documentamos `tailscale serve --https=443 http://127.0.0.1:7681` e `npm run token:rotate` no `README.md`.
- **Por quê:** era o único risco real de exposição de credencial fora da VPN — em Wi-Fi público sem Tailscale, `0.0.0.0` em HTTP permitiria interceptar o token na rede local, e antes não havia comando pronto para revogar/trocar o token.
- **Testes adicionados:** `test/config.test.ts` (padrão seguro sem `0.0.0.0`, preferência por Tailscale, aviso em `0.0.0.0`) e `test/auth.test.ts` (`rotateToken` gera token diferente com modo `0600`).

### Item 5 — Proteção anti-DNS rebinding no header `Host` (`b6e983a`)
- **O que foi feito:** criamos `extractHostname()` e `isAllowedHost()` em `src/server.ts`, validando o header `Host` tanto no HTTP quanto no upgrade WebSocket contra: `localhost`, `127.0.0.1`, `::1`, IPs das interfaces locais da máquina, `*.ts.net` (MagicDNS do Tailscale) e a variável opcional `TERMPAD_ALLOWED_HOSTS` (lista separada por vírgula). Qualquer outro `Host` recebe `403 Forbidden`.
- **Por quê:** embora o token continuasse barrando acesso ao shell, a checagem anterior de `Origin` comparava apenas com o `Host` da própria requisição, deixando passar `Host: evil.com` + `Origin: http://evil.com`. Agora a camada de defesa em profundidade está fechada.
- **Teste adicionado:** `test/security.test.ts` — WebSocket e HTTP com `Host: evil.com:<porta>` e `Origin` igual recebem `403`, enquanto `127.0.0.1`, `*.ts.net` e `TERMPAD_ALLOWED_HOSTS` funcionam normalmente.

### Item 4 — Uploads em stream direto para disco + limite de concorrência (`445b7f6`)
- **O que foi feito:**
  - Substituímos a leitura em memória (`readBinaryBody` + `Buffer.concat`) por `streamUpload()` (`src/uploads.ts`), que abre um arquivo temporário exclusivo (`O_CREAT | O_EXCL`, `0600`) dentro de `uploadDir`, grava chunk a chunk com backpressure, apaga o temporário em caso de `413`/erro e publica atomicamente via `linkSync` + `unlinkSync` (sem nunca sobrescrever arquivos existentes).
  - Adicionamos `maxConcurrentUploads` (padrão `5`, configurável em `ServerOptions`), respondendo `429 Too Many Requests` (`too_many_uploads`) quando excedido.
- **Por quê:** 10 uploads simultâneos de 19 MB consumiam ~400 MB de RAM. Com stream para disco + teto de concorrência, o uso de memória fica na casa de dezenas de KB por upload e não há vazamento de arquivos `.termpad-tmp-*` em caso de aborto.
- **Teste adicionado:** `test/uploads.test.ts` — valida `429` no upload N+1 simultâneo, `201` nos permitidos e zero arquivos temporários restantes após `413`.

### Itens 3, 6.1 e 6.10 — Hardening do App Nativo iPadOS (`893dd69`)
- **O que foi feito:**
  - **Item 3 (QR sem confirmação):** adicionamos `HostClassification` (`tailscale`, `privateNetwork`, `publicHost`) e `ConnectionConfig.classifyHost()` em `ios/Termpad/ConnectionConfig.swift`. No `ContentView.swift`, escanear um QR não salva nem conecta mais imediatamente — exibe um `.alert` com `host:porta` e um aviso explícito quando o host não é Tailscale nem rede privada.
  - **Item 6.10 (`decidePolicyFor navigationAction`):** no `TerminalWebView.swift`, restringimos a navegação dentro do `WKWebView` apenas ao host/porta do servidor ativo (e `about:blank`). Qualquer outro link `http`/`https` abre no Safari; outros esquemas (`javascript:`, `file:`, `data:`) são cancelados.
  - **Item 6.1 (multi-window):** alteramos `UIApplicationSupportsMultipleScenes` para `false` em `ios/Termpad/Info.plist`, evitando o bug de `TerminalBridge` compartilhado entre duas janelas.
- **Por quê:** impede phishing por QR Code malicioso, impede que páginas/links externos sequestrem o WebView do terminal e elimina o conflito de foco de atalhos entre múltiplas janelas.
- **Testes adicionados:** `test/swift-logic.test.ts` — 15 asserções compiladas com `swiftc` cobrindo `classifyHost` (`100.64/10`, `*.ts.net`, RFC1918, `100.1.2.3`, domínios públicos) e `hostAndPortLabel`.

### Itens 6.4, 6.5, 6.7 e 6.9 — Qualidade, PWA, logs e `ios-deploy` (`195914f`)
- **6.4 (`public/app.js`):** o formulário de login agora ignora envio com token vazio ou só espaços (em vez de salvar string vazia e esconder o formulário).
- **6.5 (`src/launchd.ts` + `src/main.ts`):** adicionamos `rotateLogIfOversized()` (limite padrão 5 MB → renomeia para `.1`) executado no boot do daemon para `~/.termpad/server.log` e `server.err.log`, com teste em `test/launchd.test.ts`.
- **6.7 (`public/apple-touch-icon.png`, `public/index.html`, `src/static.ts`):** geramos `apple-touch-icon.png` (180×180) a partir do ícone oficial do app e adicionamos à allowlist `ROUTES`, corrigindo o ícone genérico do PWA na Tela de Início do iPadOS.
- **6.9 (`src/ios-deploy.ts`):** trocamos `-destination id=... -derivedDataPath ...` (que não funcionam corretamente com `-target`) por `-sdk iphoneos SYMROOT=...`, garantindo que `Termpad.app` seja gerado exatamente no caminho esperado pelo `devicectl`.

---

## 2. O que NÃO foi feito (e por quê)

| Item | O quê | Por que NÃO mexemos agora |
|---|---|---|
| **6.2** | Atalhos registrados em dois lugares (`TermpadApp.swift` `.commands` + `TermpadWKWebView`) | A arquitetura em camadas foi implementada após testes reais no iPad físico porque o `WKWebView` do iPadOS engolia atalhos de menu (`Cmd+1..9` e `Cmd+T`). Remover uma camada sem validar ao vivo no aparelho físico traz risco real de quebrar atalhos que já estão funcionando. Se aparecer duplicação no uso real (ex.: `Cmd+T` abrindo 2 abas), ajustamos com teste direto no iPad. |
| **6.3** | `resize` em sessão compartilhada sobrescrever o tamanho do viewer anterior | O `termpad` é uma ferramenta single-user (1 pessoa alternando entre Mac/iPad ou reconectando). Usar o menor tamanho entre clientes penalizaria quem reconecta com uma tela maior caso uma conexão antiga demore segundos para cair. Mantido como está por decisão consciente de UX. |
| **6.8** | Token do PWA no `localStorage` | Limitação estrutural da plataforma web (não existe Keychain no Safari/PWA). A mitigação já está no projeto: oferecer o **App Nativo iPadOS** com `KeychainStore` (`kSecAttrAccessibleAfterFirstUnlockThisDeviceOnly`) como opção recomendada. |
| **6.11** | Reescrever `Scrollback.push` em buffer de blocos + parser ANSI | Otimização prematura sem gargalo medido: o teto de 200 KB já corta em `\n` e o impacto em CPU no Mac é desprezível no uso real. Reescrever parser de sequências de escape ANSI introduziria complexidade e risco de bug visual por retorno mínimo. |

---

## 3. Checklist de Aceite

- [x] `npm run check` verde (102/102 testes, incluindo todos os novos)
- [x] `xcodebuild ... -sdk iphonesimulator ... CODE_SIGNING_ALLOWED=NO build` verde
- [x] Upload com pasta inválida responde `500` e o servidor continua de pé
- [x] Servidor não sobe em `0.0.0.0` sem opção explícita (`TERMPAD_HOST=0.0.0.0`) e emite aviso visível
- [x] Comando documentado para trocar o token (`npm run token:rotate`)
- [x] QR no iOS pede confirmação mostrando `host:porta` e destaca hosts públicos
- [x] Upgrade do WebSocket e HTTP com `Host` desconhecido recebem `403`
- [x] `isTailscaleIp` substitui todos os `startsWith("100.")`
- [x] Nenhum Team ID, Bundle ID pessoal, IP real ou token no diff
