# Relatório de Segurança — TermPad

**Data:** 31 de dezembro de 2026
**Versão auditada:** 3.1.0 (`main`), mais as correções desta rodada na branch `feat/seguranca-3.2`
**Autor da auditoria:** Claude (Opus 4.8), com ataques orquestrados por Codex e Antigravity
**Método:** caixa-cinza (com acesso ao código), contra cópias locais e descartáveis — nunca contra os servidores de uso diário

> Este relatório é honesto sobre o que foi feito e o que não foi. Onde uma verificação ainda
> precisa de uma pessoa ou de uma ferramenta externa, está escrito como pendência, não como feito.

---

## 1. Resumo

O TermPad dá a um iPad um terminal de verdade numa máquina Mac, Linux ou Windows, pela rede
Tailscale do próprio dono. Quem tem a chave de acesso tem, na prática, um shell naquela máquina.
Por isso a auditoria tratou qualquer queda do servidor ou vazamento da chave como grave.

Foram rodadas as dez classes de teste de segurança combinadas (seção 3). O resultado:

- **9 falhas corrigidas**, cada uma com um teste automático que reproduz o problema e prova a correção.
- **1 falha das 9 era crítica na prática:** uma única mensagem de WebSocket malformada derrubava o
  processo inteiro, fechando todas as abas de todos os aparelhos.
- **0 falhas conhecidas em dependências** depois da atualização da `ws`.
- **0 segredos reais** em 543 commits de histórico.
- **A base de criptografia foi verificada e está sólida:** chave de 192 bits, código de pareamento
  de 128 bits, comparação em tempo constante, arquivo `0600`, limite de força bruta que segura
  mesmo a chave certa enquanto o IP está bloqueado.
- **Varredura automática de segurança foi ligada no CI** (CodeQL + `npm audit`), rodando em todo
  pull request, na `main` e uma vez por semana.

Restam recomendações (seção 6), nenhuma delas um buraco aberto conhecido: são camadas a mais e
decisões de produto (chave por aparelho, proteção da branch, pentest por uma pessoa, distribuição
pela TestFlight).

---

## 2. Modelo de ameaças

**O que protege o quê:** a defesa de verdade é a rede Tailscale (WireGuard). O servidor só é
alcançável por quem está na tailnet do dono, e o cabeçalho `Host` é limitado a `localhost`,
`*.ts.net` e hosts liberados. Em cima disso, a chave de acesso autentica cada pedido.

| Quem | De onde | O que quer | O que o protege |
|---|---|---|---|
| Alguém na internet | fora da tailnet | alcançar o servidor | Tailscale: o servidor não está exposto publicamente |
| Alguém na mesma rede local (Wi-Fi) | se o dono rodar em HTTP puro, sem Tailscale | capturar a chave no ar | pareamento recusado fora de transporte seguro (correção desta rodada); recomendação: sempre Tailscale |
| Um site ou arquivo malicioso aberto no navegador do dono | DNS rebinding / CSWSH | falar com o servidor pelo navegador da vítima | `Host` e `Origin` conferidos |
| Um cliente com a chave, porém bugado ou hostil | de dentro, autenticado | derrubar o servidor | quedas por pedido/quadro malformado corrigidas (desta rodada) |
| Um site cujo print o dono mandou revisar | texto escondido na imagem | fazer a IA obedecer ao site | moldura explícita: a imagem é referência, não ordem (desta rodada) |
| Quem acha um QR fotografado | código de pareamento | parear um aparelho depois | código de uso único, expira em 3 min, consumido de forma atômica |

**O que está fora do alcance desta auditoria:** a segurança da conta do Tailscale do dono, da conta
do GitHub, e do macOS/Windows/Linux onde o servidor roda. O TermPad confia nessas camadas.

---

## 3. O que foi testado (as dez classes)

Segue a lista combinada de dez testes de segurança e o que foi feito em cada uma.

| # | Classe | Ferramenta usada | Como ficou |
|---|---|---|---|
| 1 | SAST (análise estática do código) | semgrep (local) + **CodeQL** (ligado no CI) | Rodado. Achados = 1 falso positivo (CORS, ver abaixo) e tags de action mutáveis (recomendação F). |
| 2 | DAST (ataque à aplicação rodando) | bateria de pedidos malformados + fuzzer do Antigravity | Rodado contra cópias isoladas. Achou a queda pré-chave e as três falhas de WebSocket/ReDoS. |
| 3 | SCA (falhas nas dependências) | `npm audit` + osv-scanner | **0 falhas** depois de subir `ws` para 8.23.4. |
| 4 | Varredura de segredos | gitleaks (543 commits) | **0 segredos reais**; só fixtures de teste, agora numa lista de exceção. |
| 5 | Fuzzing | bateria própria + fuzzer do Antigravity (**6.258** disparos) | Nada sem chave derruba; com chave, achou 3 falhas (corrigidas). |
| 6 | WebSocket e escape ANSI/PTY | revisão do upgrade + fuzzing de quadros | `Host`/`Origin`/limite conferidos; quedas por quadro malformado corrigidas; ANSI tratado nas marcações. |
| 7 | MAST (segurança do app iOS) | revisão do código Swift | Token no Keychain (`AfterFirstUnlockThisDeviceOnly`), ATS/TLS. Pendência: MobSF completo (recomendação). |
| 8 | Autenticação, força bruta e timing | prova ao vivo + revisão | Comparação em tempo constante; limite por IP provado ao vivo (travou no 21º palpite). |
| 9 | Hardening HTTP, CSP e DOM-XSS | revisão dos headers + regra do cliente | CSP, `X-Frame-Options: DENY`, `nosniff`, `no-referrer`, `no-store` presentes; sem `innerHTML` com dado dinâmico. |
| 10 | Pentest manual (caixa-cinza) | revisão adversária do Codex | Feita. Pendência: uma pessoa de segurança como porta final (recomendação). |

---

## 4. Achados e correções

Todos corrigidos na branch `feat/seguranca-3.2`, cada um com teste. Gravidade pela escala comum
(Crítica / Alta / Média / Baixa).

### 4.1 Queda do servidor por mensagem de WebSocket malformada — **Crítica**
O WebSocket aceito não tinha ouvinte de `error`. Um quadro malformado, ou uma mensagem acima do
limite (~6 MB), fazia a biblioteca `ws` emitir `error` sem ninguém ouvindo, e o Node **encerrava o
processo inteiro** — fechando as abas de todos os aparelhos. Alcançável por qualquer cliente
autenticado, inclusive um cliente bugado.
**Correção:** `ws.on("error", …)` que derruba só a conexão ruim. (commit `0b6b22e`)
**Teste:** `test/pedido-malformado.test.ts` — manda 8 MB numa conexão real e confirma que o servidor
continua de pé (e falha sem a correção).

### 4.2 Queda do servidor por pedido HTTP malformado — **Alta**
Um endereço como `GET //` ou `http://[` lançava exceção no roteador e derrubava o servidor, sem
precisar de chave.
**Correção:** `requestUrl()` devolve 400 para endereço inválido; todo o atendimento HTTP e o upgrade
ficam dentro de try/catch. (commit `a387c42`)
**Teste:** `test/pedido-malformado.test.ts`.

### 4.3 ReDoS em `isUserKeystroke` — **Alta**
Uma regex com quantificador aninhado travava o servidor por horas (100% de CPU) com ~700 bytes de
`\x1b[200~…\x1b[201~` repetido numa mensagem autenticada.
**Correção:** varredura linear, sem backtracking. (commit `0b6b22e`)
**Teste:** `test/approvals.test.ts` — a carga venenosa responde em milissegundos.

### 4.4 ReDoS em `agyAsksFor` — **Alta**
Regex com classes sobrepostas dava backtracking O(n³) com uma saída de terminal preparada, travando
o event loop.
**Correção:** passos lineares, cada repetição ancorada por quebra de linha. (commit `0b6b22e`)
**Teste:** `test/agy-gemini-approval.test.ts`.

### 4.5 Pareamento entregava a chave por transporte aberto — **Alta**
As rotas de pareamento devolviam a chave do servidor sem conferir o transporte. Numa rede local em
HTTP puro (sem Tailscale), quem estivesse na mesma rede poderia capturá-la.
**Correção:** `/api/pair` e `/api/pair/new` só entregam por transporte seguro (localhost, Tailscale,
ou `*.ts.net` atrás do proxy HTTPS); fora disso, 403. O uso normal por Tailscale/localhost não muda.
(commit `87642fc`)
**Teste:** `test/security.test.ts` (`isSecureTransport`).

### 4.6 Destino do `git push` podia mudar entre a revisão e o envio — **Média**
Entre o momento em que o dono revisa o push no iPad e o envio, o endereço do remoto podia ter sido
trocado, mandando o commit para outro lugar.
**Correção:** o push trava no endereço que estava na tela; se o remoto mudou, recusa com
`remote_changed`. (commit `87642fc`)
**Teste:** `test/git.test.ts`.

### 4.7 Permissão do arquivo do token não era reapertada — **Média**
Ao reusar um token já existente, o arquivo não voltava para `0600` se tivesse sido afrouxado.
**Correção:** reaperta `0600` a cada carregamento. (commit `ef58851`)
**Teste:** `test/auth.test.ts`.

### 4.8 Limite de força bruta prendia a chave certa — **Média**
Erros de digitação contavam no limite e, depois de bloquear o IP, nem a chave certa passava — podia
virar negação de serviço para o próprio dono.
**Correção:** acertar a chave zera as falhas daquele IP; o limite contra força bruta continua.
(commit `87642fc`)
**Teste:** `test/security.test.ts`.

### 4.9 Código de pareamento "falhava aberto" e limite contornável por corrida — **Baixa**
Se o apagamento do código de uso único falhasse, ele ainda valia; e uma rajada de pedidos
simultâneos passava antes de o limite contar a falha.
**Correção:** o código é consumido por rename atômico (vale só se o rename deu certo); o limite é
reconferido depois de ler o corpo. (commit `ef58851`)
**Teste:** `test/pairing.test.ts` ("fecha fechado" e "corrida").

### 4.10 Marcações na tela — moldura anti-injeção — **endurecimento**
Uma marcação de tela vira um documento que a IA lê. Se um site enchesse a imagem de texto
escondido, uma IA ingênua poderia obedecer ao site.
**Correção:** moldura explícita no documento — a única instrução é a anotação da pessoa; o texto
dentro da imagem é conteúdo não confiável e não deve ser obedecido, mesmo que se diga do sistema ou
urgente. (commit `87642fc`)
**Teste:** `test/mark.test.ts`.

---

## 5. O que foi verificado e está seguro

- **Chave de acesso:** 192 bits, guardada `0600`, comparada em tempo constante (`timingSafeEqual`
  sobre SHA-256). Força bruta provada ao vivo: travou no 21º palpite, e com o IP bloqueado nem a
  chave certa passa.
- **Pareamento:** código de uso único de 128 bits, expira em 3 minutos, consumido de forma atômica.
- **DNS rebinding:** `Host` limitado a `localhost` / `*.ts.net` / hosts liberados.
- **CSWSH (sequestro de WebSocket entre origens):** `Origin` conferido no upgrade.
- **Travessia de diretório:** caminhos resolvidos com `realpath` antes e depois, presos à pasta.
- **Injeção de comando:** execução por `execFile` com lista de argumentos, sem shell.
- **XSS no cliente:** sem `innerHTML` com dado dinâmico (só `textContent`); CSP no lugar.
- **Headers de resposta:** CSP, `X-Frame-Options: DENY`, `nosniff`, `no-referrer`, `no-store`.
- **Arquivos estáticos:** lista fechada (`src/static.ts`), nunca servir diretório arbitrário.
- **Logs:** sem token ou segredo; URLs de remoto com credencial escondida.
- **iOS:** token no Keychain (`AfterFirstUnlockThisDeviceOnly`), ATS/TLS; assinatura pessoal só em
  arquivo ignorado pelo Git (`test/ios-signing.test.ts` barra se voltar ao projeto).

---

## 6. Riscos que ficam (recomendações)

Nenhum é buraco aberto conhecido; são camadas a mais e decisões de produto.

- **A. Chave por aparelho (Alta, produto).** Hoje todos os aparelhos recebem a mesma chave do
  servidor. Perder um iPad obriga a trocar a chave de todos. O ideal: uma chave por aparelho, com um
  botão para cortar só aquele. É a próxima grande peça da fase de amadurecimento.
- **B. Sempre Tailscale, nunca HTTP puro na LAN (Média).** O pareamento agora recusa transporte
  aberto, mas o tráfego seguinte, se alguém insistir em HTTP numa rede local, não é cifrado. Tratar
  o Tailscale como obrigatório, não como opção.
- **C. Fixar as GitHub Actions por commit (Média, cadeia de suprimentos).** As actions estão presas
  por tag maior (`@v5`), como o resto do repositório. Fixar por SHA de commit remove o risco de uma
  tag ser movida para código malicioso.
- **D. Proteger a branch `main` (Média).** Exigir PR e checagens verdes antes de qualquer merge na
  `main`; bloquear push direto e force-push.
- **E. Atualização assinada (Média).** A soma de verificação do pacote fica junto do pacote. Quem
  invadisse o GitHub trocaria os dois. Assinar o pacote com uma chave fora do GitHub fecha isso.
- **F. Pentest por uma pessoa de segurança (porta final).** Até aqui só IAs revisaram. Antes de
  abrir para pessoas de fora, uma revisão humana é a porta final.
- **G. MobSF no app iOS (baixa).** Rodar o MobSF completo além da revisão manual do Swift.
- **H. Distribuição pela TestFlight.** Sem ela, testadores precisam de um Mac com Xcode. É também o
  caminho para os cinco testadores externos da fase de amadurecimento.

---

## 7. Como repetir as varreduras

```sh
# Dependências (falhas conhecidas)
npm audit

# Segredos no histórico inteiro
gitleaks git --no-banner --redact -c .gitleaks.toml

# Dependências por CVE (OSV, Google)
osv-scanner scan --lockfile=package-lock.json

# Análise estática local
semgrep --config auto src/ public/

# Suíte completa, igual à CI
npm run verify
```

No CI, o fluxo `.github/workflows/seguranca.yml` roda CodeQL e `npm audit` em todo PR, na `main` e
toda segunda-feira.

---

## 8. Ferramentas e versões

| Ferramenta | Papel |
|---|---|
| CodeQL (GitHub) | SAST no CI |
| semgrep | SAST local |
| `npm audit` | SCA (CVEs de npm), no CI |
| osv-scanner (Google) | SCA local |
| gitleaks | varredura de segredos (local e config no repo) |
| fuzzer próprio + do Antigravity | DAST / fuzzing contra cópias isoladas |
| Codex | revisão adversária, só leitura |

---

*As varreduras rodaram contra cópias locais e descartáveis (`127.0.0.1`, portas altas aleatórias,
PTY falso), nunca contra os servidores de uso diário. Nenhuma chave real aparece neste relatório.*
