# Notas da versão 2.5.0 (rascunho)

**Português** · [English](./NOTAS-2.5.0.en.md)

> Rascunho do que mudou desde a **2.0.0**. Os itens ainda não testados de verdade estão em [A conferir antes de publicar](#a-conferir-antes-de-publicar).

## O que mudou para quem usa

- **Copiar e colar no iPad com o trackpad (inclusive no Claude Code):** arrastar o texto com o trackpad no app nativo agora copia direto para a área de transferência do iPad — tanto no terminal comum quanto dentro de programas que controlam o mouse, como o Claude Code (nesse caso aparece o aviso rápido *"copiado pelo programa da aba"*). Por segurança, o terminal só grava (nunca lê o que você copiou), só vale para a aba aberta na tela e ignora o histórico reenviado ao reconectar. Conferido no iPad físico ligado ao Mac.
- **O app diz "Mac" ou "servidor" conforme a máquina conectada:** ao conectar num Linux, as telas, avisos e a versão passam a falar em **servidor**; no Mac (ou em servidores mais antigos), continuam falando em **Mac**. Na tela de adicionar servidor e ao escanear o QR, os textos dizem **"Mac ou servidor"**. Mac e Linux ficam salvos lado a lado na lista do iPad para alternar sem perder o acesso.
- **Reinstalação do app explicada quando está ligado ao Linux:** como só um Mac com Xcode reinstala o app nativo do iPad, ao tocar em reinstalar (ou no aviso de vencimento de 7 dias) enquanto conectado ao Linux, o app e a página agora explicam claramente que a reinstalação deve ser feita pelo Mac. No Mac, a mensagem de validade do `ios:deploy` também ficou mais clara sobre a renovação automática nas últimas 48 h e a opção `-- --renovar` antes disso.
- **Nome das abas no Linux:** as abas novas agora recebem o nome do shell em uso na máquina (por exemplo, **bash 1**, **bash 2** no Ubuntu), em vez de aparecerem sempre como **zsh 1**. No Mac com zsh nada muda.
- **Instalação e guias no Linux:** o comando de uma linha do GitHub foi conferido no Ubuntu com o pacote pronto (instalação, QR, serviço automático, proteção da API e desinstalação), e os guias em português e inglês foram atualizados para quem usa Linux pelo pacote pronto (sem `npm`, `node` nem `git`).
- **Agentes de IA no servidor Linux:** Claude Code, Codex e agy conferidos no Ubuntu, pelo app do iPad: o pedido de aprovação aparece num cartão, e **Permitir uma vez** e **Negar** valem na máquina. O passo a passo para instalar e entrar nas contas está em [AGENTES-NO-LINUX.md](./AGENTES-NO-LINUX.md).

## A conferir antes de publicar

Estes pontos ainda não foram testados de ponta a ponta e precisam ser conferidos antes de publicar a 2.5.0:

- **App nativo no iPad físico ligado ao Linux:** reinstalar o app, parear pelo QR e testar abas, blocos (`📦`), arquivos (`🗂`), Git (`🔀`), portas (`🔌`), painel dos agentes (`🤖`), cartão de aprovação com mini-diff, colar imagem com ⌘V, tela ligada, aviso com o iPad bloqueado e a troca entre Mac e Linux.
- **Copiar e colar com o trackpad ligado ao Linux:** testar no iPad com o servidor Linux (no terminal comum e dentro do Claude Code, Codex e agy, conferindo quais agentes disparam a cópia ao arrastar).
- **Liberar porta pelo `🔌` no Linux:** testar com o operador do Tailscale configurado (`sudo tailscale set --operator=$USER`) e sem ele.
- **Fedora e Arch:** os testes automáticos do pacote e do `systemd` passaram no GitHub; o uso com máquina real e iPad nessas duas segue pendente.
- **Fechamento da versão:** atualizar o número da versão no `package.json`, atualizar e gerar os PDFs em português e inglês, criar a tag e publicar a Release.
