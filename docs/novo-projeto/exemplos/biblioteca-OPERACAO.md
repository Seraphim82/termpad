# Operação: biblioteca do condomínio

Ficha de 29/12/2026. **Aguardando aprovação.** Nada foi instalado nem construído.

## Em uma frase

Uma página com ícone no celular, que funciona sem sinal e guarda tudo numa planilha Google do responsável, construída pelo Claude Code e conferida pelo Codex.

## Como vai funcionar

- **No celular:** a página guarda uma cópia da lista e os registros feitos sem sinal. Quando o sinal volta e a página está aberta, ela envia tudo sozinha.
- **Na internet:** uma planilha Google guarda os dados. Um pequeno programa dentro dela (Google Apps Script) confere quem está registrando e aplica as regras. A planilha não é compartilhada com ninguém.
- **Acesso:** cada voluntária digita um código uma única vez. O responsável bloqueia um celular na própria planilha.
- **Cópia mensal:** o mesmo programa envia um arquivo de Excel para um segundo e-mail. Chega um e-mail todo mês; se a cópia falhar, chega um aviso. Se não chegar nada, também é sinal de problema.

## Ferramentas

**Nada a instalar**, nem no computador nem nos celulares. O código será próprio, sem peças de terceiros, para haver menos o que manter.

Serviços usados, ambos no plano gratuito:

| Serviço | Para quê |
|---|---|
| Google Planilhas + Apps Script | Guardar os dados, aplicar as regras e enviar a cópia mensal |
| Cloudflare Pages | Publicar a página. Recebe só a página, nunca os dados dos moradores |

## Quem faz o quê

- **Claude Code:** constrói, testa e escreve os guias.
- **Codex:** confere o trabalho nas tarefas 3 e 7, sem alterar nada e só com dados inventados.
- **Responsável:** cria as contas, cola o programa na planilha e publica a página, com guia passo a passo. Nenhuma senha é passada às IAs.
- **Antigravity e OpenCode:** não participam.

## Tarefas

1. **Provar a parte arriscada.** Uma página mínima, ligada à planilha, num iPhone e num Android.
   *Pronto quando:* um registro feito em modo avião aparece na planilha depois que o sinal volta, nos dois celulares. Se falhar, paramos e revemos esta ficha.
2. **Acesso, Emprestar e Devolver.** Inclui cadastro de livro e morador, busca, renovação e limite de 3 livros.
   *Pronto quando:* você empresta, renova e devolve um livro inventado, e a planilha mostra quem registrou.
3. **Conferência de segurança pelo Codex.**
   *Pronto quando:* você vê a lista do que ele achou, com os problemas graves corrigidos, e um celular bloqueado não consegue mais registrar nem receber dados.
4. **Atrasados e WhatsApp.** Inclui o aviso de atraso ao emprestar e "perdido" após 60 dias.
   *Pronto quando:* tocar num atrasado inventado abre o WhatsApp com a mensagem pronta.
5. **Cópia mensal.**
   *Pronto quando:* a cópia de teste abre no Excel e uma falha provocada gera o aviso por e-mail.
6. **Importar a lista de 2019.**
   *Pronto quando:* o total de livros bate com o do Excel e todos aparecem como "não conferido".
7. **Conferência final e teste com as voluntárias.** O Codex confere tudo contra o `PROJETO.md`; depois, cada voluntária testa no próprio celular.
   *Pronto quando:* cada uma empresta e devolve um livro sem ajuda, inclusive sem sinal.
8. **Começar a usar.** Apagar os dados de teste, lançar os empréstimos abertos do caderno e entregar um guia de uma página.
   *Pronto quando:* todos os empréstimos abertos do caderno estão no sistema.

## O que depende de você

- **Para a tarefa 1:** uma conta Google, de preferência da biblioteca e com verificação em duas etapas, e uma conta gratuita na Cloudflare.
- **Para a tarefa 5:** um segundo e-mail, diferente da conta principal, para receber as cópias.
- **Para a tarefa 6:** o Excel de 2019 nesta pasta.
- **Custo:** zero por mês nos limites atuais, bem acima do uso previsto. Os planos gratuitos podem mudar.

## Limites que convém saber

- Sem sinal, duas voluntárias podem registrar o mesmo livro. O sistema guarda os dois registros e avisa para resolver.
- Um celular perdido mantém a lista guardada até voltar a ter sinal; só então o bloqueio a apaga. As voluntárias precisam usar senha na tela.
- Registros ainda não enviados se perdem se o ícone for apagado. A página mostrará quantos faltam enviar.

## Ainda não confirmado

Não consegui abrir as páginas oficiais dos serviços; li apenas resumos de busca. A comunicação entre a página e a planilha tem só relatos de desenvolvedores, sem garantia oficial. Por isso, a tarefa 1 vem antes de tudo.

## Ficou de fora

- **Supabase:** o plano gratuito pausa o projeto após cerca de uma semana de pouco uso, risco real nas férias.
- **Firebase:** atenderia, mas exige peças grandes demais para ler por inteiro e uma solução separada para a cópia mensal.
- **GitHub para a cópia mensal:** não confirmei que o agendamento continua ativo num projeto parado.
- **Verify Bridge (já instalado):** faz a mesma conferência que o Codex fará diretamente.
- **Skills de fora:** nenhuma necessidade pediu uma, então não procurei.
- **Cópias de trabalho separadas:** as tarefas são feitas uma após a outra.
