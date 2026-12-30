# Operação: cardápio da pastelaria

**Situação:** aguardando aprovação. Nada foi instalado nem criado além desta ficha.

## Em uma frase
Uma página simples com 14 pastéis e 5 bebidas, feita pelo Claude Code sem instalar nada, publicada de graça e aberta pelo QR da mesa.

## Ferramentas
**Nenhuma para instalar.** A página será um arquivo comum e uma pasta de fotos. Para reduzir as fotos e gerar o QR, uso recursos que já vêm no Mac.

**Hospedagem (serviço, não instalação):** Cloudflare Pages, plano gratuito. Você arrasta a pasta para o site deles e recebe um endereço `nome.pages.dev`. Segundo a [documentação](https://developers.cloudflare.com/pages/functions/pricing/), acessos a páginas simples como esta são gratuitos e ilimitados.

## Quem faz o quê
- **Claude Code:** faz a página, prepara as fotos, gera o QR e muda os preços quando você pedir.
- **Você:** entrega o material, publica e testa no celular.
- **A dona:** confere nomes e preços antes de imprimir o QR.

## Tarefas
1. **Reunir o material.** Pronto quando houver 19 itens com nome e preço, e uma foto para cada um.
2. **Fazer a página.** Pronto quando, no seu computador, os 19 itens aparecerem com nome, preço e a foto certa, legíveis em uma janela estreita como a de um celular.
3. **Conferir com a dona.** Pronto quando ela disser que nomes, preços e fotos estão certos.
4. **Publicar.** Pronto quando a página abrir no seu celular usando só os dados móveis, sem demora.
5. **Gerar o QR e testar impresso.** Pronto quando uma folha de teste, na mesa, abrir a página em um iPhone e em um Android.

**Para mudar preços depois:** você me manda os preços novos, eu altero o arquivo, você confere e arrasta a pasta de novo no **mesmo projeto**. O endereço e o QR continuam iguais.

## O que depende de você
- **Material:** a lista de nomes e preços e as fotos. Elas ainda não estão nesta pasta.
- **Conta gratuita na Cloudflare:** de preferência em um e-mail da pastelaria, para não depender só de você. Eu não preciso da senha.
- **Nome do endereço:** escolha antes de imprimir. Se ele mudar, os QR das mesas param de funcionar.
- **Custos:** R$ 0 por mês. Só a impressão do QR é paga.

**Riscos:** o cliente precisa de internet para abrir, então vale ter um cardápio de papel no balcão. A página não coleta dados de ninguém.

## Ficou de fora
- **Codex, Antigravity e OpenCode:** o trabalho é pequeno e quem confere preço é a dona, não outra IA.
- **Skills já instaladas (memória e troca de mensagens entre IAs, entrevista):** o projeto cabe em uma página e não precisa delas.
- **Worktree:** não há tarefas paralelas.
- **WordPress, banco de dados ou painel de edição:** manutenção demais para duas mudanças por ano.
- **GitHub Pages:** também é gratuito, mas as [regras](https://docs.github.com/en/pages/getting-started-with-github-pages/github-pages-limits) restringem o uso para negócios, e no plano grátis os arquivos ficam públicos.
- **Geradores de QR da internet:** desnecessários; alguns usam um endereço intermediário que pode parar de funcionar.
- **Domínio próprio (`.com.br`):** tem custo anual.
