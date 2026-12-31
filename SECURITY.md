# Security Policy

TermPad gives an iPad a real terminal on your Mac, Linux, or Windows machine, over
your own Tailscale network. Whoever holds the access key effectively has a shell on
that machine, so security is treated as a first-class feature, not an afterthought.

## Reporting a vulnerability

Please report security issues **privately**, never in a public issue:

- Open a private report through GitHub: **Security → Report a vulnerability**
  (GitHub private security advisories) on this repository.

Include what you found, how to reproduce it, and the impact. You will get an
acknowledgement, and a fix or an explanation. Please give a reasonable window
before any public disclosure.

## Supported versions

The latest published release receives security fixes. Older versions do not.

## Security model (summary)

- **One machine, one long key.** Access uses a 192-bit token, stored `0600` in the
  user's home, compared in constant time. Pairing a new device uses a single-use
  128-bit code (3-minute expiry) carried in the QR, so a photographed QR is useless
  afterwards.
- **Reachable only over your tailnet.** The `Host` header is restricted to
  `localhost` / `*.ts.net` / explicitly allowed hosts (anti-DNS-rebinding), and the
  WebSocket checks `Origin` (anti-CSWSH). Traffic rides Tailscale's WireGuard tunnel;
  pairing is refused over plaintext transport on an ordinary LAN.
- **Brute force is rate-limited** per client, with constant-time comparisons.
- **No secrets in the repo.** History is scanned on every change (see below).

## Automated checks

Every pull request and the `main` branch run, in addition to the test suite:

- **CodeQL** (static analysis / SAST) over the TypeScript and JavaScript.
- **`npm audit`** (dependency CVEs), failing on high/critical.
- **gitleaks** configuration (`.gitleaks.toml`) keeps the history free of real secrets.

A full write-up of the audit, its method, findings, and what was verified safe is in
[`docs/RELATORIO-SEGURANCA.md`](docs/RELATORIO-SEGURANCA.md).

---

# Política de segurança

O TermPad leva um terminal de verdade do seu Mac, Linux ou Windows para o iPad, pela
sua rede Tailscale. Quem tem a chave de acesso tem, na prática, um shell naquela
máquina — por isso a segurança é tratada como parte central do produto, não como algo
deixado para depois.

## Como avisar sobre uma falha

Avise **em particular**, nunca num issue público:

- Abra um aviso privado pelo GitHub: **Security → Report a vulnerability**
  (aviso de segurança privado do GitHub) neste repositório.

Diga o que encontrou, como reproduzir e qual o impacto. Você receberá uma confirmação
e, depois, a correção ou uma explicação. Por favor, dê um prazo razoável antes de
tornar a falha pública.

## Versões com suporte

A última versão publicada recebe correções de segurança. Versões antigas, não.

## Modelo de segurança (resumo)

- **Uma máquina, uma chave longa.** O acesso usa um token de 192 bits, guardado com
  permissão `0600` na pasta do usuário e comparado em tempo constante. Parear um
  aparelho novo usa um código de uso único de 128 bits (vale 3 minutos) no QR, então
  um QR fotografado depois não serve para nada.
- **Alcançável só pela sua tailnet.** O cabeçalho `Host` é limitado a
  `localhost` / `*.ts.net` / hosts liberados (contra DNS rebinding), e o WebSocket
  confere o `Origin` (contra sequestro entre origens). O tráfego anda pelo túnel
  WireGuard do Tailscale; o pareamento é recusado por transporte aberto numa rede
  local comum.
- **Força bruta tem limite** por cliente, com comparações em tempo constante.
- **Nenhum segredo no repositório.** O histórico é varrido a cada mudança.

## Checagens automáticas

Em todo pull request e na `main`, além da suíte de testes, rodam:

- **CodeQL** (análise estática / SAST) sobre o TypeScript e o JavaScript.
- **`npm audit`** (falhas conhecidas nas dependências), travando em alta/crítica.
- Uma configuração do **gitleaks** (`.gitleaks.toml`) mantém o histórico sem segredos reais.

O relatório completo da auditoria — método, achados e o que foi verificado como seguro —
está em [`docs/RELATORIO-SEGURANCA.md`](docs/RELATORIO-SEGURANCA.md).
