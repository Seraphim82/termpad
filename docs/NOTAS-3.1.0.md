# Notas da versão 3.1.0

**Português** · [English](./NOTAS-3.1.0.en.md)

> O que mudou desde a **3.0.0**.

## Marque na tela e mande para a IA
- No 🔌, **Abrir** mostra o seu site dentro do app do iPad.
- Toque em **Marcar**: a tela congela. Desenhe com o dedo ou o Apple Pencil e escreva o que quer mudar.
- **Enviar**: a imagem e a anotação vão para a IA da aba, e ela já começa. **Revisar**: ela só dá a opinião.
- **Terminal** volta ao terminal e guarda a marcação.
- Se não houver uma IA aberta na aba, ou se ela estiver esperando uma resposta sua, nada é enviado e a marcação continua lá.
- O desenho fica salvo no iPad até você enviar, mesmo se o app fechar.
- Cada tela enviada fica guardada no computador até você decidir. No 🔌, **Telas marcadas** tem **Mandar de novo**, **Continuar todas**, **Concluir** e **Descartar**.
- Se algo ficou parado, a própria IA lembra na sua próxima mensagem e pergunta: continuar, concluir ou descartar? Ela só mexe depois da sua resposta. Precisa dos avisos ligados; quem já usava o Antigravity deve rodar `termpad notify:setup` de novo.
- Tela parada por 5 dias sai sozinha. De cada uma que sai fica uma linha em `historico.md` (as últimas 200), sem a imagem.
- O site aberto não recebe a chave nem os dados do TermPad. O endereço vai para a IA sem usuário, senha e parâmetros.

É preciso atualizar o app do iPad e o servidor. No navegador, **Abrir** continua abrindo outra aba.

## Atualizar sem perder arquivos
- Arquivos que você guardou dentro da pasta `termpad` não são mais apagados pela atualização por pacote.
- Vale a partir da atualização seguinte à 3.1.0: a troca da 3.0.0 para a 3.1.0 ainda usa o atualizador antigo. Antes dela, tire da pasta `termpad` o que for seu.
- O serviço para antes da troca e volta depois; se a versão nova não ligar, a anterior retorna.

## Limites conhecidos

- **Marcar:** funciona com sites abertos pelo 🔌, no app do iPad. PDF e imagem ainda não.
- **Windows:** se a energia cair no instante exato em que a tela está sendo gravada, ela pode se perder.
