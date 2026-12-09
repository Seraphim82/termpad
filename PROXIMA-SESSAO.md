# termpad: onde paramos (09/12/2026)

## Como trabalhar comigo
- Responder em **português simples**, passo a passo (sou leigo). Cada comando num bloco `bash` separado.
- **Um PR por item**, sempre com testes novos em `test/`. Seguir o `AGENTS.md`: nunca afrouxar teste e rodar `npm run check` antes de concluir.
- Claude acompanha a CI do PR. **Eu** junto (merge) e **eu** publico as releases.
- Meu termpad no Mac fica em `~/termpad`. Atualizo com `cd ~/termpad && npm run update`.

## Situação atual
- **Versão:** v1.5.2, já no `main` e publicada.
- **Testes:** 332 (44 suítes), todos verdes.
- **Entregue nesta última sessão:**
  - **PR #19:** sessões não somem quando o iPad dorme (24 h parada; nunca expira com a IA trabalhando). Aviso amarelo quando a sessão não existe mais. Abas reaproveitam o menor número livre.
  - **PR #20:** ⚡ com "claude continuar" (`claude --continue`), "agy continuar" (`agy --continue`) e "codex continuar" (`codex resume --last`). Testado: o Claude e o agy voltaram as conversas.
  - **PR #22:** avisos do **Codex** no iPad (aprovação e "terminou"), com os botões certos `y` / `a` / Esc. Também corrigiu o bug do anti-spam que perdia o segundo pedido de aprovação seguido.
  - **PR #21:** release v1.5.2, com o guia e o manual em PDF refeitos.
- **Decisão:** não vamos fazer o botão "desfazer" ao fechar aba. O "continuar" das IAs resolve.

## O que falta eu fazer / testar
1. [ ] No Mac, **esperar o Codex terminar** (o update fecha as abas do termpad) e rodar:
   ```bash
   cd ~/termpad && npm run update
   ```
2. [ ] Ligar os avisos do Codex:
   ```bash
   npm run notify:setup
   ```
3. [ ] Abrir o Codex. Em **"Hooks need review"**, escolher **Trust all and continue**.
4. [ ] No iPad, fechar o termpad e abrir de novo.
5. [ ] Numa aba do termpad, pedir ao Codex algo que precise de aprovação. Conferir:
   - o aviso chega no iPad, inclusive bloqueado;
   - os botões **y · Sim / a · Sempre / Esc** funcionam.
6. [ ] Testar o **codex continuar** do ⚡ (o Claude e o agy já foram testados).

## Ideias / pendências para depois
- **Avisos do agy (Antigravity):** ainda não existe, porque não achamos documentação de hooks dele. Se aparecer, dá para ligar igual ao Codex.
- Se o aviso do Codex não chegar, ver:
  - se o hook está em `~/.codex/hooks.json`;
  - se o Codex mostrou "Trust";
  - se a aba foi aberta **depois** do `notify:setup`.

## Para começar a próxima sessão
Cole isto no chat:

> Leia o PROXIMA-SESSAO.md do repositório termpad e continue de onde paramos. Fiz (ou não fiz) os testes da lista: [conte aqui o que deu certo e o que não deu].
