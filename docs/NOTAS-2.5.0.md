# Notas da versão 2.5.0

**Português** · [English](./NOTAS-2.5.0.en.md)

> O que mudou desde a **2.0.0**.

## O que mudou para quem usa

- **Copiar e colar no iPad com o trackpad (inclusive no Claude Code):** arrastar o texto com o trackpad no app nativo agora copia direto para a área de transferência do iPad — tanto no terminal comum quanto dentro de programas que controlam o mouse, como o Claude Code (nesse caso aparece o aviso rápido *"copiado pelo programa da aba"*). Por segurança, o terminal só grava (nunca lê o que você copiou), só vale para a aba aberta na tela e ignora o histórico reenviado ao reconectar. Conferido no iPad físico ligado ao Mac e ao Linux.
- **O app diz "Mac" ou "servidor" conforme a máquina conectada:** ao conectar num Linux, as telas, avisos e a versão passam a falar em **servidor**; no Mac (ou em servidores mais antigos), continuam falando em **Mac**. Na tela de adicionar servidor e ao escanear o QR, os textos dizem **"Mac ou servidor"**. Mac e Linux ficam salvos lado a lado na lista do iPad para alternar sem perder o acesso.
- **Reinstalação do app explicada quando está ligado ao Linux:** como só um Mac com Xcode reinstala o app nativo do iPad, ao tocar em reinstalar (ou no aviso de vencimento de 7 dias) enquanto conectado ao Linux, o app e a página agora explicam claramente que a reinstalação deve ser feita pelo Mac. No Mac, a mensagem de validade do `ios:deploy` também ficou mais clara sobre a renovação automática nas últimas 48 h e a opção `-- --renovar` antes disso.
- **Nome das abas no Linux:** as abas novas agora recebem o nome do shell em uso na máquina (por exemplo, **bash 1**, **bash 2** no Ubuntu), em vez de aparecerem sempre como **zsh 1**. No Mac com zsh nada muda.
- **Instalação e guias no Linux:** o comando de uma linha do GitHub foi conferido no Ubuntu com o pacote pronto (instalação, QR, serviço automático, proteção da API e desinstalação), e os guias em português e inglês foram atualizados para quem usa Linux pelo pacote pronto (sem `npm`, `node` nem `git`).
- **Agentes de IA no servidor Linux:** Claude Code, Codex e agy conferidos no Ubuntu, pelo app do iPad: o pedido de aprovação aparece num cartão, e **Permitir uma vez** e **Negar** valem na máquina. O passo a passo para instalar e entrar nas contas está em [AGENTES-NO-LINUX.md](./AGENTES-NO-LINUX.md).
- **Avisos escolhidos na primeira conexão do app:** ao conectar a um computador pela primeira vez, o app nativo oferece o **ícone na Tela de Início** (sem outro app), o **ntfy** ou **Agora não**. O **🔔** reabre a escolha quando você quiser.
- **Um aviso só, e dizendo de onde veio:** o iPad que confirmou o canal do ntfy não mostra mais o mesmo aviso duas vezes, e o título leva o símbolo do sistema: **🍎** no Mac, **🐧** no Linux.
- **O agy avisa como os outros:** quando termina, quando faz uma pergunta no meio da tarefa e, com texto próprio, quando para com um erro.
- **Sem texto estranho ao voltar para a aba:** trocar de servidor e voltar não deixa mais `11;rgb:…` escrito na linha de comando.
- **Atualização mais segura:** se o HTTPS do Tailscale estiver desligado, a atualização não troca mais o endereço do servidor, e uma versão que não liga volta sozinha para a anterior.
- **Liberar porta pelo `🔌` no Linux:** conferido com o Tailscale de verdade: abre com um link HTTPS temporário e para de abrir quando você encerra.
- **Tema Neon Boate mais nítido:** o brilho ficou mais leve e afastado das letras, que pareciam embaçadas.

## Limites conhecidos

- **Fedora e Arch:** a instalação e o serviço passam nos testes automáticos do GitHub; o uso com uma máquina real e o iPad ainda não foi testado nessas duas.
- **Avisos com o iPad bloqueado:** o app nativo precisa do ícone da Tela de Início ou do ntfy, porque a Apple só entrega avisos diretos a apps feitos com a conta paga de desenvolvedor.
