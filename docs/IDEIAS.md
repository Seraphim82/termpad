# Ideias para o TermPad

Ideias anotadas para decidir depois. Nada aqui está aprovado nem entrou em roteiro.

## Escolher o que abrir em cada terminal novo (2026-12-28)

**Entrou na fila em 2026-12-28:** item 9 do `docs/ROADMAP-2.6.md`, com as decisões do usuário.

Ao abrir uma tela de terminal, o termpad pergunta: abrir uma das IAs que tenho instaladas ou só o shell.

Referência vista em outra ferramenta:

```text
Qual agente você quer usar?
<pasta atual>

> 1. Codex        · <modelo> · <esforço>
  2. Claude Code  · <modelo> · <esforço>
  3. Só terminal  · Abrir o shell

↑/↓ para escolher · Enter para abrir · Esc para shell
```

Pontos a decidir:

- Listar só as IAs encontradas no computador.
- Mostrar modelo e nível de esforço ao lado de cada uma, como na referência.
- Funcionar no teclado e no toque (iPad).
- Permitir desligar a pergunta para quem quer ir direto ao shell.
