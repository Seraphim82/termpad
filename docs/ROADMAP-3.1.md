# Roteiro 3.1

Base: 3.0.0 publicada em 2026-12-30. Commits locais em `feat/versao-3.1`; push e PR só com pedido do usuário.

## 1. ⬜ Marcar na tela e mandar para a IA (pedido do usuário)
1. No 🔌, "Abrir" mostra o site dentro do app do iPad. No navegador comum continua abrindo em outra aba.
2. **Marcar** congela a tela; a pessoa desenha com o dedo ou o Pencil, com desfazer e limpar.
3. Escreve a anotação, vê para qual aba e sistema vai, e toca em **Enviar**: a imagem sobe e a IA da aba já começa.
4. **Revisar**: a IA só dá opinião, sem alterar arquivos (pedido por escrito, não uma trava).

Regras:
- Só envia com Enter se houver uma IA aberta na aba de destino; num terminal comum a anotação viraria comando.
- O destino é a aba de onde o site foi aberto. Se ela fechou ou mudou de programa, nada é enviado, e a marcação não se perde.
- O endereço vai sem usuário, senha, parâmetros nem `#`.
- O site aberto não recebe a ponte do app nem o token do TermPad.

**Feito (30/12), falta o iPad:** `src/mark.ts`, `public/mark.js`, `ios/Termpad/PreviewView.swift`.
- Provado no simulador: abrir, congelar, desenhar, enviar, linha e Enter no terminal, endereço sem parâmetros, ponte invisível para o site.
- Provado com Claude, Codex e agy de verdade, sem Enter: a linha aparece em menos de meio segundo; com a pergunta "confia nesta pasta?" aberta, ela não aparece.
- Revisado pelo Antigravity; corrigidos: pergunta em texto livre, `claude; cmd` no Windows, marcação perdida ao abrir um terceiro sistema, endereço que
  mudava depois da foto e imagem repetida a cada tentativa.

- Revisado também pelo Codex; corrigidos: destino que mudava ao abrir outro site, tecla no instante do Enter, envio não confirmado que aparecia como feito,
  marcação perdida com a página do terminal encerrada e toque duplo em Marcar. Prova no simulador repetida depois disso.

- iPad do usuário, 30/12: aprovados abrir, dedo e Pencil, girar, guardar a marcação, Enviar (corrigiu em 20 s só o que foi marcado) e Revisar (nenhum arquivo mudou).
  Corrigidos no caminho: terminal por cima da barra ao voltar (`test/bar-fit-browser.ts`) e site que voltava com a página antiga (falta conferir no iPad).

**Teste no iPad**
1. No Mac de teste, abrir uma IA na pasta de um site e deixar o site rodando.
2. 🔌 → Abrir: o site aparece dentro do app, inteiro e rolando.
3. Marcar, circular com o dedo e com o Pencil, desfazer um traço, escrever.
4. Terminal e de volta pelo 🔌: a marcação continua lá.
5. Enviar: "A IA já começou", e ela corrige o ponto certo.
6. Revisar: ela opina sem mexer em arquivo.
7. Sair da IA e enviar: recusa clara, e a marcação fica.
8. Girar o iPad com a tela congelada: o desenho continua no lugar.

9. Desenhar, fechar o app sem enviar e abrir o site de novo: o desenho e o texto voltam.
10. Enviar, abrir o 🔌: a tela está em **Telas marcadas**. Mandar de novo, Concluir e Descartar funcionam.

### Nada se perde até a pessoa aprovar (pedido do usuário, 30/12)
Se a energia cair, a IA reinicia sem saber o que faltava. Por isso:
- O iPad salva o desenho e o texto sozinho, e apaga a cópia só depois de enviar ou descartar.
- No computador, cada tela enviada fica em `<envios>/marcacoes/<projeto>/`, com a imagem, o pedido e uma linha em `marcacoes-pendentes.md`.
- No 🔌, **Telas marcadas**: mandar de novo, continuar todas, aprovar, descartar. Quem limpa é o TermPad, depois da última aprovação; nunca a IA.

**Feito (30/12), falta o iPad:** `src/marks.ts`, `test/marks.test.ts`, `test/marks-browser.ts` (Chrome).
- Simulador: app encerrado à força no meio da marcação; ao reabrir, voltaram o traço, o texto e o código. Sem IA: recusa e guarda. Depois de enviar: site recarregado.
- Testes passaram no Mac, no Linux e no Windows. Revisão do Codex: seis achados corrigidos.
- Terceira revisão do Codex (30/12): cada imagem nova tem nome próprio, então falhar ao gravar a ficha não troca a foto; aprovar limpa também o que uma queda deixou para trás.
- **Mudou depois do teste no iPad (30/12):** "Aprovar" enganava (a pessoa entendeu "pode fazer"; o botão apagava). Agora é **Concluir**, e quem coordena é a IA:
  - na primeira mensagem de cada conversa, o hook que já existia leva à IA o que ficou parado, e ela pergunta (Claude e Codex: `UserPromptSubmit`; Antigravity: `PreInvocation`, grupo `termpad-marks`);
  - ela conclui ou descarta com `src/marks-cli.ts`, depois da resposta da pessoa; o código da tela inclui o envio, então decisão antiga não vale para pedido novo;
  - 5 dias sem envio: o servidor apaga; `historico.md` guarda as últimas 200 linhas;
  - a limpeza roda ao ligar e a cada 6 horas, então a tela pode sair até 6 horas depois do prazo;
  - revisão do Codex (30/12): só o servidor muda as telas, e o comando da IA deixa um pedido em arquivo (`decisao-*.json`) e espera a resposta (com o servidor desligado, vale quando ele ligar); caminho com `$`, crase ou aspas; lembrete só para o próprio computador; anotação tratada como informação, não como ordem; o hook confirma que entregou o lembrete, senão ele se repete; continuar recomeça os 5 dias; sem gravar o histórico, nada é apagado;
  - provado com o Claude e o Antigravity reais no Mac; Codex real: falta.
- Limite no Windows: o Node não garante, no instante da queda, o nome de um arquivo recém-gravado; o conteúdo é garantido.
- Limite: site aberto pelo 🔌; PDF e imagem não entram.

## 2. ✅ Atualizar sem apagar arquivos da pessoa (achado do Codex na 3.0)
`termpad update`, `install-linux.sh` e o `postinstall` do `.pkg` não podem apagar o que a pessoa guardou em `~/termpad`, nem trocar arquivos com o
serviço ligado.

## Para depois, com conversa antes
IA administradora, painel 🤖 único, arquivos entre sistemas e tela dividida entre sistemas.

**Feito (30/12, Codex; revisão e provas do Claude):** `src/package-inventory.ts`, `src/package-preserve.ts`.
- Provado no Linux com o serviço de verdade: arquivos em subpastas, permissão, link e pasta vazia voltaram ao lugar; o arquivo do TermPad editado e o de mesmo
  nome ficaram em `termpad-anterior`; um pacote quebrado voltou sozinho à versão anterior, com os arquivos e a chave.
- ✅ Windows 11 real, com a tarefa agendada e o pacote montado da `aa27ec4` (30/12): 3.0.0 → 3.1.0 em 33 s; pacote quebrado de propósito → a anterior voltou sozinha em 44 s; pacote bom → 3.1.0 em 30 s. Mesma chave nas três; no atualizador novo, uma nota numa subpasta ficou no lugar.
- Saindo da 3.0.0, quem atualiza ainda é o atualizador antigo: arquivos em subpastas vão para a pasta `-anterior` ao lado, sem se perder.
- Mac: o instalador passou nos Macs limpos do GitHub (Apple Silicon e Intel); a troca de versão por `.pkg` ainda não foi provada num Mac real.
- Limite: quem troca da 3.0.0 para a 3.1.0 ainda usa o atualizador da 3.0.0. A proteção vale a partir da atualização seguinte.
