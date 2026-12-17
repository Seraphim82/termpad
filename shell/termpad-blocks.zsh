# Blocos de comando do TermPad (item 7 do roteiro). Carregado pelo bloco que o
# `npm run blocks:setup` põe no fim do ~/.zshrc; fora de uma aba do termpad não faz nada.
#
# Marca cada comando com OSC 133 (A = começa o prompt, B = termina o prompt, C = começa a saída,
# D = terminou), sempre com a chave da sessão (k=...). O app ignora marcador sem a chave certa:
# um `cat` de arquivo com 133 não cria card. Os marcadores só desenham cards; nunca executam nada.
#
# Não mexe no PS1 nem troca hooks de outros (p10k, starship, oh-my-zsh): usa add-zsh-hook e
# add-zle-hook-widget, que encadeiam.

[[ -o interactive && -n $TERMPAD && ${#TERMPAD_BLOCKS_NONCE} -eq 32 && $TERMPAD_BLOCKS_NONCE != *[^0-9a-f]* ]] || return 0
(( ${+_termpad_blocks_key} )) && return 0

# A chave fica só no shell: os programas filhos (agentes, `cat`, `env`) não a veem.
typeset -g _termpad_blocks_key=$TERMPAD_BLOCKS_NONCE
unset TERMPAD_BLOCKS_NONCE
typeset -g _termpad_blocks_start=
typeset -g _termpad_blocks_running=0

zmodload zsh/datetime 2>/dev/null
autoload -Uz add-zsh-hook add-zle-hook-widget

# Comando no marcador C: `%`, `;` e caracteres de controle (C0, DEL, C1) viram %XX (XX = código
# do caractere), para nada encerrar o OSC nem virar sequência no terminal. Corta em 2000.
_termpad_blocks_enc() {
  emulate -L zsh
  setopt multibyte
  local s=${1[1,2000]} out= c hex
  s=${s//\%/%25}
  s=${s//;/%3B}
  if [[ $s != *[^\ -~]* ]]; then
    REPLY=$s
    return
  fi
  for c in ${(s::)s}; do
    if (( #c < 32 || #c == 127 || (#c >= 128 && #c < 160) )); then
      printf -v hex '%%%02X' $(( #c ))
      out+=$hex
    else
      out+=$c
    fi
  done
  REPLY=$out
}

_termpad_blocks_precmd() {
  local code=$?
  emulate -L zsh
  if (( _termpad_blocks_running )); then
    local -i ms=0
    # Inteiro direto (int() precisaria do zsh/mathfunc).
    [[ -n $_termpad_blocks_start && -n $EPOCHREALTIME ]] &&
      (( ms = (EPOCHREALTIME - _termpad_blocks_start) * 1000 ))
    (( ms < 0 )) && ms=0
    printf '\e]133;D;%d;k=%s;ms=%d\a' $code $_termpad_blocks_key $ms
    _termpad_blocks_running=0
  fi
  printf '\e]133;A;k=%s\a' $_termpad_blocks_key
  return $code
}

_termpad_blocks_preexec() {
  emulate -L zsh
  local REPLY
  _termpad_blocks_enc "$1"
  _termpad_blocks_start=$EPOCHREALTIME
  _termpad_blocks_running=1
  printf '\e]133;C;k=%s;cmd=%s\a' $_termpad_blocks_key "$REPLY"
}

# Fim do prompt: o zle chama isto com o prompt já desenhado.
_termpad_blocks_line_init() {
  emulate -L zsh
  printf '\e]133;B;k=%s\a' $_termpad_blocks_key >${TTY:-/dev/tty}
}

add-zsh-hook preexec _termpad_blocks_preexec
# O nosso precmd roda primeiro: pega o código de saída antes que outro hook o troque.
add-zsh-hook precmd _termpad_blocks_precmd
precmd_functions=(_termpad_blocks_precmd ${precmd_functions:#_termpad_blocks_precmd})
add-zle-hook-widget line-init _termpad_blocks_line_init
