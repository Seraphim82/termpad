# Notas da versão 3.0.0

**Português** · [English](./NOTAS-3.0.0.en.md)

> O que mudou desde a **2.6.0**.

## O que muda para quem usa

- **O termpad agora roda no Windows:** instale com uma linha no PowerShell, sem administrador, e use o PC pelo iPad, em abas do PowerShell. O pacote já traz tudo, inclusive o Node.js, e é conferido antes de abrir. Passo a passo no [INSTALL-WINDOWS.md](../INSTALL-WINDOWS.md).
- **Mac, Linux e Windows lado a lado (app do iPad):** o botão do Windows acende na mesma barra, e um toque troca de computador.
- **Liga sozinho no Windows:** o termpad começa quando você entra na conta e volta se cair. Se uma versão nova não ligar, a anterior volta.
- **As IAs funcionam no Windows:** a pergunta "Como você quer trabalhar?", **Novo projeto**, o uso das IAs, os avisos e o cartão de aprovação valem para o Claude Code, o Codex e o Antigravity. Uma IA recém-instalada aparece já na próxima aba.
- **Blocos 📦 no PowerShell:** cada comando vira um card, com resultado e duração, sem configurar nada.
- **Mac em uma linha, mais simples:** o comando do Terminal baixa o pacote pronto e não precisa mais de git, Node.js nem Homebrew. Uma cópia do GitHub em `~/termpad` continua como está.

## O que foi corrigido nos três sistemas

- **A primeira aba volta com a pergunta:** depois de atualizar o servidor e recarregar, a primeira aba também mostra "Como você quer trabalhar?".
- **Cartão do Antigravity:** aparece também quando ele demora a perguntar. Nesse caso, os botões só aparecem se o comando na tela for igual, letra por letra; senão, fica só o aviso.
- **TP Avisos:** dois servidores no mesmo computador aparecem com nomes diferentes na lista.

## Para atualizar

1. No Mac e no Linux: `~/termpad/termpad update` (pacote pronto), `npm run update` (cópia do GitHub) ou **Atualizar tudo**, no app. As abas abertas fecham.
2. Reinstale o app do iPad pelo Mac, para ele ficar na mesma versão.
3. No Windows, siga o [INSTALL-WINDOWS.md](../INSTALL-WINDOWS.md).

## Limites conhecidos

- **Windows:** testado no Windows 11 de 64 bits (x64). O Windows 10 deve funcionar, mas não foi testado. Windows em ARM ainda não funciona.
- **Depois de desligar o PC:** o termpad volta quando alguém entra na conta do Windows.
- **Codex no Windows:** aberto na sua pasta pessoal, a proteção dele pode dar às contas isoladas que ele cria acesso à pasta que guarda a chave do termpad. O termpad percebe e fecha de novo, mas ela pode ficar aberta por alguns segundos. Prefira abrir o Codex na pasta de um projeto.
- **Atualizar tudo:** a troca de versão foi provada com o serviço de verdade no Ubuntu e no Windows. No Mac, passou nos testes automáticos, mas ainda não foi usada numa atualização real.
- **Novo projeto:** por enquanto, só com o Claude Code.
