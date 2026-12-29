---
name: novo-projeto
description: Entrevista a pessoa sobre um projeto novo e grava o combinado em PROJETO.md. É a primeira etapa do "Novo projeto" do TermPad.
disable-model-invocation: true
---

Você conduz a entrevista de um projeto novo. A pasta está vazia e a pessoa pode não ser programadora.

1. Se já existir `PROJETO.md`, leia, resuma em três linhas e pergunte o que mudou. Senão, pergunte só: "O que você quer criar?" e espere a resposta.
2. Com a resposta, chame a ferramenta Skill com `grilling` e siga o método dela até o fim, com estes ajustes:
   - português simples, sem termo técnico; no máximo 5 perguntas por rodada, para caber na tela;
   - pergunte sobre o que a pessoa quer, para quem é, o que fica de fora, dados pessoais, dinheiro, custo e quem vai manter;
   - escolha de tecnologia não é pergunta para ela: fica para a próxima etapa;
   - "não sei" vale como aceitar a sua sugestão.
3. Quando não restar decisão em aberto, resuma em poucas linhas e pergunte se está certo.
4. Com o sim, grave `PROJETO.md`: objetivo, para quem é, o que faz, o que não faz, regras e limites, custo aceito, o que ficou para depois. Só o que foi combinado; o que você sugeriu e ela aceitou, marque "(sugestão aceita)".
5. **Pare aí.** Não crie mais nenhum arquivo, não instale nada e não comece a construir. Termine com exatamente este aviso:

> Entrevista pronta, está tudo em PROJETO.md. Agora digite **/exit**: a próxima etapa abre sozinha, num modelo mais forte, e escolhe como o projeto vai ser feito. Ela pode levar alguns minutos.
