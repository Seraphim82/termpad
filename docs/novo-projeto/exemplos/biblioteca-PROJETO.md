# Controle de empréstimos da biblioteca do condomínio

Resumo do que foi combinado em 29/12/2026. A tecnologia ainda não foi escolhida e nada foi construído.

## O problema

Hoje os empréstimos ficam num caderno. As pessoas esquecem de devolver, ninguém cobra e os livros somem.

## O objetivo

Saber, a qualquer momento, com quem está cada livro e quem está atrasado, e facilitar a cobrança.

## Quem usa e em que condições

- Três voluntárias, de mais idade, registram tudo. Os moradores não usam o sistema.
- Normalmente fica uma voluntária por vez na biblioteca.
- Elas usam o próprio celular: um iPhone e dois Android. Também deve funcionar no computador.
- O sinal de internet na biblioteca é ruim e às vezes cai.
- São cerca de 800 livros e menos de 20 empréstimos por semana.

## Como deve funcionar

### Uso no dia a dia

- Letras grandes e três botões principais: **Emprestar**, **Devolver** e **Atrasados**.
- Abre por um ícone na tela do celular, sem loja de aplicativos.
- Funciona sem sinal: o celular guarda o registro e o envia sozinho quando o sinal voltar. Até lá, as outras voluntárias não veem esse registro.

### Acesso

- Cada voluntária tem seu próprio acesso, entra uma vez e continua conectada.
- Fica registrado quem fez cada empréstimo.
- O responsável pelo projeto pode bloquear um celular perdido.

### Livros

- Cada livro recebe um número simples, escrito à mão numa etiqueta. Dois exemplares iguais têm números diferentes.
- A busca é pelo número ou pelo título.
- A lista de 2019 em Excel, incompleta, será importada com todos os livros marcados como "não conferido".
- O livro passa a "conferido" quando for encontrado na estante ou emprestado. Os que sobrarem são os prováveis sumidos.
- Livros fora da lista são cadastrados aos poucos, no primeiro empréstimo.

### Moradores

- Guardar só nome, apartamento e telefone.
- Só as voluntárias e o responsável pelo projeto veem esses dados.

### Regras de empréstimo

- Prazo de 15 dias, com uma renovação.
- Até 3 livros por apartamento.
- Se o morador tiver livro atrasado, o sistema avisa na hora de um novo empréstimo. A voluntária pode liberar mesmo assim.
- Após 60 dias de atraso, o livro aparece como "perdido".

### Cobrança

- Ao tocar no nome de um atrasado, abre o WhatsApp com a mensagem pronta. A voluntária só envia.

### Passagem do caderno para o sistema

- Lançar só os empréstimos ainda não devolvidos.
- O prazo de 15 dias deles começa no dia do lançamento.
- O caderno fica guardado como histórico.

### Dados e cópia de segurança

- Os dados ficam num serviço gratuito na internet, em conta no nome do responsável, se possível com um e-mail da biblioteca.
- Uma vez por mês, uma cópia de tudo, que abra no Excel, é feita **automaticamente**, sem depender da memória de ninguém.
- Se a cópia falhar, o responsável recebe um aviso.

## Custo

Zero por mês.

## Fora da primeira versão

- Multas
- Reservas
- Avaliações de livros
- Aplicativo na loja do celular
- Envio automático de cobranças

## Pendências antes de construir

- [ ] O responsável coloca o Excel de 2019 na pasta do projeto.
- [ ] Escolher a tecnologia e confirmar que o plano gratuito atende a tudo, inclusive ao uso sem sinal e à cópia automática.
- [ ] Definir onde a cópia mensal será guardada, de preferência fora do serviço principal.
- [ ] Criar a conta, se possível com um e-mail da biblioteca.
