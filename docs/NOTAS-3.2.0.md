# Notas da versão 3.2.0

**Português** · [English](./NOTAS-3.2.0.en.md)

> O que mudou desde a **3.1.0**. Esta é uma versão só de segurança: nada muda no uso do dia a dia.

## Mais forte e mais difícil de derrubar
- Uma mensagem de rede malformada não derruba mais o servidor: antes, uma só podia fechar todas as abas de todos os aparelhos.
- Textos preparados que travavam o servidor em 100% de CPU agora são tratados em instantes.
- Um endereço torto é recusado com um erro limpo, sem parar o servidor.
- Parear um aparelho novo só entrega a chave por uma conexão segura (Tailscale ou o próprio computador); numa rede aberta, recusa.
- Ao revisar um `git push`, o destino fica travado no que estava na tela: se o endereço mudar depois, o envio é recusado.
- Uma marcação de tela diz à IA, de forma explícita, que a única instrução é a sua anotação; texto escondido na imagem nunca vira ordem.

## Como isto é mantido
- Toda mudança passa por varredura automática de segurança (CodeQL e checagem de dependências) antes de entrar.
- O histórico do projeto é varrido para garantir que nenhuma chave ou senha apareça no código.
- O relatório completo de segurança fica em `docs/RELATORIO-SEGURANCA.md`, e como avisar sobre uma falha, em `SECURITY.md`.

## Limites conhecidos

- **Chave por aparelho:** ainda é a mesma chave para todos os aparelhos; a próxima etapa é uma por aparelho, com corte individual.
- **Rede aberta:** use sempre o Tailscale; em HTTP puro numa rede local o tráfego não é cifrado.
