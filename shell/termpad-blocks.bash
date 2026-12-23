# Blocos de comando do TermPad no bash 5+ (item 10 do roteiro). Mesmo protocolo e mesmas regras de
# termpad-blocks.zsh: OSC 133 com a chave da sessão; os marcadores só desenham cards.
#
# Não usa `trap DEBUG` (é do usuário e do bash-preexec): o começo do comando vem do PS0, que o bash
# expande depois do Enter, e o fim vem do PROMPT_COMMAND. O que já houver nos dois continua rodando.
# O texto do comando vem do histórico: se o bash não o gravou (repetido ou começando com espaço, com
# HISTCONTROL=ignoreboth), o card sai sem o texto, em vez de mostrar o comando errado.

[[ $- == *i* && -n ${TERMPAD-} && ${TERMPAD_BLOCKS_NONCE-} =~ ^[0-9a-f]{32}$ ]] || return 0
(( BASH_VERSINFO[0] >= 5 )) || return 0
[[ -z ${_termpad_blocks_key-} ]] || return 0

_termpad_blocks_key=$TERMPAD_BLOCKS_NONCE
# Fora do ambiente: programas e agentes abertos nesta aba não veem a chave.
unset TERMPAD_BLOCKS_NONCE
_termpad_blocks_running=0
_termpad_blocks_start=
_termpad_blocks_last=
_termpad_blocks_x=
_termpad_blocks_b=$'\e]133;B;k='$_termpad_blocks_key$'\a'
export -n _termpad_blocks_key _termpad_blocks_b

# `%`, `;` e caracteres de controle (C0, DEL, C1) viram %XX (código do caractere). Corta em 2000.
_termpad_blocks_enc() {
  local s=${1:0:2000} out= c hex i
  local LC_ALL=C # daqui em diante, byte a byte
  s=${s//\%/%25}
  s=${s//;/%3B}
  if [[ $s != *[^\ -~]* ]]; then
    REPLY=$s
    return
  fi
  for (( i = 0; i < ${#s}; i++ )); do
    c=${s:i:1}
    if [[ $c == [$'\x01'-$'\x1f'$'\x7f'] ]]; then
      printf -v hex '%%%02X' "'$c"
      out+=$hex
    elif [[ $c == $'\xc2' && ${s:i+1:1} == [$'\x80'-$'\x9f'] ]]; then
      # C1 em UTF-8 (C2 80…C2 9F): alguns terminais tratam como ESC.
      printf -v hex '%d' "'${s:i+1:1}"
      printf -v hex '%%%02X' $(( hex & 255 ))
      out+=$hex
      (( i++ ))
    else
      out+=$c
    fi
  done
  REPLY=$out
}

_termpad_blocks_history() {
  HISTTIMEFORMAT= builtin history 1 2>/dev/null
}

# Roda no PS0, num subshell: só escreve o marcador C.
_termpad_blocks_preexec() {
  local line cmd= REPLY
  line=$(_termpad_blocks_history)
  # "  501  comando" ("*" no lugar do espaço se a linha do histórico foi editada).
  if [[ $line != "$_termpad_blocks_last" && $line =~ ^\ *[0-9]+[*\ ]\ (.*)$ ]]; then
    cmd=${line#"${line%%[0-9]*}"}
    cmd=${cmd#"${cmd%%[!0-9]*}"}
    cmd=${cmd:2}
  fi
  _termpad_blocks_enc "$cmd"
  printf '\e]133;C;k=%s;cmd=%s\a' "$_termpad_blocks_key" "$REPLY"
}

# Primeiro da fila: pega o código de saída antes dos outros, e o devolve para eles.
_termpad_blocks_precmd() {
  local code=$?
  if (( _termpad_blocks_running )); then
    local now=${EPOCHREALTIME//[.,]/} ms=0
    [[ -n $_termpad_blocks_start ]] && (( ms = (now - _termpad_blocks_start) / 1000 ))
    (( ms < 0 )) && ms=0
    printf '\e]133;D;%d;k=%s;ms=%d\a' "$code" "$_termpad_blocks_key" "$ms"
    _termpad_blocks_running=0
  fi
  printf '\e]133;A;k=%s\a' "$_termpad_blocks_key"
  return "$code"
}

# Último da fila: quem monta o PS1 a cada prompt (starship, git-prompt) já montou.
_termpad_blocks_ps1() {
  local code=$?
  _termpad_blocks_last=$(_termpad_blocks_history)
  # Só o nome da variável vai no PS1: a chave não aparece em `echo $PS1` nem num PS1 exportado.
  [[ $PS1 == *_termpad_blocks_b* ]] || PS1+='\[${_termpad_blocks_b-}\]'
  return "$code"
}

if (( BASH_VERSINFO[0] > 5 || BASH_VERSINFO[1] >= 1 )); then
  PROMPT_COMMAND=(_termpad_blocks_precmd "${PROMPT_COMMAND[@]}" _termpad_blocks_ps1)
else
  PROMPT_COMMAND="_termpad_blocks_precmd"$'\n'"${PROMPT_COMMAND-}"$'\n'"_termpad_blocks_ps1"
fi

# A conta dentro de ${x:$((…))} roda no próprio shell (um $(…) perderia as variáveis) e não imprime nada.
PS0="${PS0-}"'${_termpad_blocks_x:$((_termpad_blocks_running=1,_termpad_blocks_start=${EPOCHREALTIME//[.,]/},0)):0}$(_termpad_blocks_preexec)'
