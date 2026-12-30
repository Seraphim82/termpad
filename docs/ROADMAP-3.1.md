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

## 2. ⬜ Atualizar sem apagar arquivos da pessoa (achado do Codex na 3.0)
`termpad update`, `install-linux.sh` e o `postinstall` do `.pkg` não podem apagar o que a pessoa guardou em `~/termpad`, nem trocar arquivos com o
serviço ligado.

## Para depois, com conversa antes
IA administradora, painel 🤖 único, arquivos entre sistemas e tela dividida entre sistemas.
