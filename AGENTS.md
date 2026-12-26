# Regras do Projeto — termpad (Vibe Coding)

Estas regras valem para **qualquer implementação, correção ou refatoração** neste repositório.

## 1. Disciplina de Testes (Obrigatório)
- **O código passa no teste — nunca o teste no código:** se um teste quebrar, **corrija o código**, jamais afrouxe ou reescreva um teste rigoroso para "fazer passar".
- **Toda nova funcionalidade ou correção de bug** deve vir acompanhada de **novos testes automatizados** em `test/` cobrindo casos felizes, bordas e possíveis regressões.
- **Antes de concluir qualquer alteração**, sempre rodar e garantir 100% verde:
  - `npm test` (`node --test test/*.test.ts`)
  - `npm run typecheck` (`tsc --noEmit`)
  - `npm run check:js` (sintaxe de todos os `.js` de `public/`, quando mexer no cliente web)
  - `xcodebuild -project ios/Termpad.xcodeproj -target Termpad -sdk iphonesimulator -configuration Debug CODE_SIGNING_ALLOWED=NO build` (quando mexer em `ios/`)
- Ou, de uma vez no backend/web: `npm run check`.
- **Tudo de uma vez (igual à CI), antes de release:** `npm run verify` (check + e2e com zsh real + Swift em 3 fusos + build do iOS).

## 2. Segurança Inegociável
- Nunca commitar `DEVELOPMENT_TEAM` pessoal, `PRODUCT_BUNDLE_IDENTIFIER` pessoal, IPs reais do Tailscale, tokens ou dados pessoais em `ios/Termpad.xcodeproj/project.pbxproj` ou nos testes. A assinatura pessoal fica só em `ios/Config/Local.xcconfig` (ignorado pelo Git); `test/ios-signing.test.ts` falha se ela voltar para o pbxproj.
- Nunca gravar tokens ou segredos em logs (`server.log`, `console.log` no modo daemon ou `print` no Swift).
- Toda nova rota de API em `src/server.ts` deve passar por `checkHttpAuth` (Bearer token em tempo constante + `AuthRateLimiter`).
- Manter a lista fechada de arquivos estáticos em `src/static.ts` (nunca servir diretórios arbitrários).
- Manter os headers de segurança (`CSP`, `X-Frame-Options: DENY`, `nosniff`, `no-referrer`, `no-store`) e limites de recursos (`maxSessions`, `MAX_API_BODY_BYTES`, `MAX_INPUT_CHARS`).
- No cliente web (`public/`), nunca usar `innerHTML` com dados dinâmicos (usar apenas `textContent`).

## 3. Arquitetura & Fluxo (Jornada IA: Vibe Coding)
- Planejar em microetapas pequenas e verificáveis antes de alterar vários arquivos.
- Manter o projeto enxuto: Node 23.6+ com TypeScript nativo (zero-build) e dependências mínimas.
- Commitar no Git a cada microetapa validada: o commit local na branch do item está autorizado; push e PR só quando o usuário pedir.
