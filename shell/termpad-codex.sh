# Codex nas abas do TermPad (zsh e bash). Carregado pelo bloco que o `npm run codex:setup` põe no fim
# do ~/.zshrc (ou ~/.bashrc); fora de uma aba do termpad não faz nada.
#
# Desde a versão 0.179 o Codex atende todas as abas num processo de fundo, e os hooks rodam nele com o
# ambiente de quem o ligou: o pedido de aprovação ia para a aba errada, ou para nenhuma. Aqui o `codex`
# abre com:
#   --no-daemon                 os hooks rodam no Codex desta aba, e o cartão chega ao iPad;
#   approvals_reviewer=user     quem responde aos pedidos é você, e não a revisão automática.
# O que você passar na linha de comando, ou escolher no config.toml do Codex, continua valendo.

if [ -n "${TERMPAD-}" ] && [ -n "${TERMPAD_SESSION-}" ] && ! typeset -f codex >/dev/null 2>&1; then
  # `function nome`, e não `nome()`: com um alias `codex` do usuário, a outra forma daria erro.
  function codex {
    # Comandos que não abrem uma conversa aqui: vão como estão.
    case "${1-}" in
      agents | app | app-server | archive | completion | debug | delete | doctor | e | exec | exec-server | features | help | \
        login | logout | mcp | migrate-* | plugin | queue | remote-control | review | sandbox | unarchive | update | \
        -h | --help | -V | --version)
        command codex "$@"
        return
        ;;
    esac
    # Codex antigo não tem a opção (nem o processo de fundo): abre como sempre.
    case "$(command codex --help 2>/dev/null)" in
      *--no-daemon*) ;;
      *)
        command codex "$@"
        return
        ;;
    esac
    local arg daemon=1 reviewer=1
    for arg in "$@"; do
      case "$arg" in
        --) break ;;
        --no-daemon | --remote | --remote=*) daemon= ;;
        *approvals_reviewer* | --approve-for-me | --dangerously-bypass-approvals-and-sandbox) reviewer= ;;
      esac
    done
    if [ -n "$reviewer" ] && command grep -Eq '^[[:space:]]*approvals_reviewer[[:space:]]*=' "${CODEX_HOME:-$HOME/.codex}/config.toml" 2>/dev/null; then
      reviewer=
    fi
    [ -z "$reviewer" ] || set -- -c approvals_reviewer=user "$@"
    [ -z "$daemon" ] || set -- --no-daemon "$@"
    command codex "$@"
  }
fi
