# Notas da versão 2.6.0

**Português** · [English](./NOTAS-2.6.0.en.md)

> O que mudou desde a **2.5.0**.

## O que muda para quem usa

- **Mac e Linux abertos ao mesmo tempo (app do iPad):** botões com o ícone de cada sistema ficam no canto de baixo da tela. Um toque mostra o outro computador na hora, porque as duas páginas continuam vivas. O sistema em uso leva uma bolinha verde; o que está fora do ar fica apagado.
- **"Como você quer trabalhar?":** ao abrir um terminal, uma pergunta em texto mostra as IAs instaladas naquele computador (Codex, Claude Code, Antigravity e OpenCode) e **Só terminal**. Escolha com um toque, com as setas ou pelo número. Ela também volta quando você reabre o app com a aba parada e quando sai de uma IA, e nunca aparece com um programa rodando ou com algo escrito na linha.
- **Novo projeto:** na mesma pergunta, dê um nome e o Claude Code entrevista você sobre a ideia. Ao sair da entrevista com `/exit`, ele monta um plano de trabalho com testes, segurança e revisão. Nenhuma ferramenta é instalada antes do seu "aprovo".
- **Uso das IAs à vista:** três anéis ao lado do "online" mostram quanto você já usou do Claude, do Codex e do Antigravity. Passe o ponteiro ou toque para ver quanto falta e quando renova. A consulta não gasta a sua cota.
- **TP Avisos, um ícone só para os avisos de todos os computadores:** ele fica na Tela de Início, recebe os avisos com o iPad bloqueado e, ao tocar num aviso, abre o app no computador certo. O **🔔** mostra o que está ligado e deixa testar, desligar e religar.
- **Avisos mais claros:** o título diz de onde veio, por exemplo **Linux · Codex**, e abrir uma IA sem pedir nada não gera mais "Tarefa concluída".
- **Atualizar tudo:** no menu **Ajuda** do app ou na paleta, atualiza o computador conectado sem ir até ele. Se a versão nova não ligar, a anterior volta sozinha. No Mac, também reinstala o app do iPad.
- **Aviso de versão nova:** depois que o servidor é atualizado, uma faixa oferece **Recarregar** e avisa antes se houver algo não enviado ou não salvo na tela.
- **Copiar o link inteiro:** tocar num link quebrado em várias linhas, como os de login das IAs, mostra o endereço completo com **Copiar inteiro** e **Abrir**.
- **Tela dividida do iPad:** a barra de teclas acompanha o tamanho da janela, e os controles `•••` do iPadOS não cobrem mais o nome da primeira aba.
- **⌘R recarrega de verdade** no app, sem ficar preso em "Conectando".

## Para atualizar

1. No computador, como nas versões anteriores: `~/termpad/termpad update` (pacote pronto) ou `npm run update` (cópia do GitHub). As abas abertas fecham.
2. Reinstale o app do iPad pelo Mac: os botões dos sistemas, o **Atualizar tudo** do menu **Ajuda** e o espaço dos `•••` são do app.
3. A partir daí, as próximas versões podem usar o **Atualizar tudo**.

## Limites conhecidos

- **Atualizar tudo:** a troca de versão e a volta automática foram provadas com o serviço de verdade no Ubuntu. No Mac, passaram nos testes automáticos, mas ainda não foram usadas numa atualização real.
- **Botões dos sistemas:** só no app do iPad; no Safari continua um computador por página. O botão do Windows já aparece, mas o servidor para Windows ainda não existe.
- **Novo projeto:** por enquanto, só com o Claude Code.
- **TP Avisos:** cada computador precisa do endereço HTTPS do Tailscale.
