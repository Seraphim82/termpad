# Item 2, fases B e C: um prompt por agente

OpenCode e Cursor CLI ficaram de fora por decisão do usuário (2026-12-18).

Cole cada bloco no agente correspondente e traga a resposta inteira.

---

## 1. Antigravity (agy)

```
Preciso integrar um aplicativo meu (TermPad) para aprovar ou negar pelo iPad os pedidos de permissão que você faz. Não altere nenhum arquivo, só responda. Use a documentação da SUA versão atual (rode o comando de versão e diga qual é). Se não souber algo com certeza, escreva "não sei" em vez de supor.

Já sei que existe ~/.gemini/config/hooks.json com o evento PreToolUse. Responda neste formato, numerando:

1. Versão instalada e link da documentação de hooks que você usou.
2. Existe algum evento que dispara SÓ quando você vai pedir aprovação ao usuário (e não em toda ferramenta)? Nome exato, ou "não existe".
3. Exemplo completo de hooks.json registrando um comando externo no PreToolUse (e no evento do item 2, se existir).
4. Exemplo real do JSON que o hook recebe pela entrada padrão (stdin): nome da ferramenta, comando ou arquivo, id da sessão, pasta, e se vem algum campo dizendo se aquela chamada vai precisar de aprovação.
5. Formato exato da resposta do hook para: (a) permitir, (b) negar com mensagem, (c) "não decido, siga o fluxo normal e pergunte ao usuário". É JSON na saída padrão, código de saída, ou os dois?
6. Tempo máximo que você espera o hook. O que acontece se ele demorar, travar ou sair com erro: a ferramenta roda (falha aberta) ou é bloqueada?
7. Como o hook pode saber se aquela chamada precisaria mesmo de aprovação (modo de permissão, lista de permitidos), para eu só esperar o iPad nesses casos?
8. Se houver vários hooks no mesmo evento, em que ordem rodam e quem decide?
```

---

## 2. Gemini CLI

```
Preciso integrar um aplicativo meu (TermPad) para aprovar ou negar pelo iPad os pedidos de permissão que você faz. Não altere nenhum arquivo, só responda. Use a documentação da SUA versão atual (rode gemini --version e diga qual é). Se não souber algo com certeza, escreva "não sei" em vez de supor.

Responda neste formato, numerando:

1. Versão instalada, link da documentação de hooks e se o Gemini CLI ainda é mantido ou foi substituído pelo Antigravity (agy).
2. Existe hook que dispara quando você vai pedir aprovação ao usuário e que pode DECIDIR (permitir/negar), e não só observar? Nome exato do evento, ou "não existe". Se só existir um evento que roda antes de toda ferramenta (tipo BeforeTool/PreToolUse), diga o nome.
3. Arquivo de configuração e exemplo completo registrando um comando externo nesse evento.
4. Exemplo real do JSON que o hook recebe pela entrada padrão (stdin): ferramenta, comando ou arquivo, id da sessão, pasta, e se vem algum campo dizendo se a chamada vai precisar de aprovação.
5. Formato exato da resposta do hook para: (a) permitir, (b) negar com mensagem, (c) "não decido, pergunte ao usuário normalmente". JSON na saída padrão, código de saída, ou os dois?
6. Tempo máximo de espera do hook. Se ele demorar, travar ou der erro, a ferramenta roda ou é bloqueada?
7. Como o hook pode saber se aquela chamada precisaria mesmo de aprovação (modo YOLO, lista de permitidos)?
```

