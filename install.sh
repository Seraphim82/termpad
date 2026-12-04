#!/bin/bash
# Instalador do termpad em 1 linha (macOS). Cole no Terminal do Mac:
#
#   curl -fsSL https://raw.githubusercontent.com/Seraphim82/termpad/main/install.sh | bash
#
# O que ele faz, nesta ordem (e nada além disso):
#   1. confere que é um Mac e que você NÃO está como administrador (root);
#   2. garante git (Ferramentas de Linha de Comando da Apple) e Node.js 23.6+ (via Homebrew, se você aceitar);
#   3. baixa o termpad em ~/termpad (ou atualiza, se já existir);
#   4. instala as dependências (npm ci, versões travadas no package-lock.json);
#   5. abre o instalador guiado (npm run setup), que pergunta cada passo.
#
# Nunca usa sudo. Baixado pelo Terminal (curl/git), o macOS não põe o "quarentena" do Gatekeeper.
# Pasta diferente: TERMPAD_DIR=~/outra-pasta (antes do bash).
#
# Tudo fica dentro de main(): se o download for cortado no meio, nada roda pela metade.

set -euo pipefail

TERMPAD_REPO="https://github.com/Seraphim82/termpad.git"
NODE_MIN_MAJOR=23
NODE_MIN_MINOR=6

say() { printf '%s\n' "$*"; }
fail() {
  printf '\n❌ %s\n' "$*" >&2
  exit 1
}

# Pergunta sim/não lendo do teclado (o próprio script chega pelo cano do curl).
ask_yes() {
  local answer=""
  if ! { exec 3</dev/tty; } 2>/dev/null; then
    return 1 # sem teclado (ex.: rodando sem Terminal): na dúvida, não
  fi
  printf '%s [S/n]: ' "$1"
  IFS= read -r answer <&3 || answer="n"
  exec 3<&-
  case "$answer" in
    "" | [sSyY]*) return 0 ;;
    *) return 1 ;;
  esac
}

node_ok() {
  command -v node >/dev/null 2>&1 || return 1
  local v major minor
  v="$(node -p 'process.versions.node' 2>/dev/null)" || return 1
  major="${v%%.*}"
  minor="${v#*.}"
  minor="${minor%%.*}"
  case "$major$minor" in *[!0-9]* | "") return 1 ;; esac
  [ "$major" -gt "$NODE_MIN_MAJOR" ] || { [ "$major" -eq "$NODE_MIN_MAJOR" ] && [ "$minor" -ge "$NODE_MIN_MINOR" ]; }
}

find_brew() {
  local b
  # TERMPAD_BREW_PATHS: só para os testes simularem um Mac sem Homebrew.
  for b in ${TERMPAD_BREW_PATHS:-/opt/homebrew/bin/brew /usr/local/bin/brew}; do
    [ -x "$b" ] && { printf '%s' "$b"; return 0; }
  done
  command -v brew 2>/dev/null || return 1
}

main() {
  say ""
  say "=== Instalador do termpad ==="
  say ""

  [ "$(uname -s)" = "Darwin" ] || fail "Este instalador é para macOS. Em outro sistema, siga o README (git clone + npm ci + npm run setup)."
  [ "$(id -u)" -ne 0 ] || fail "Não rode como administrador (sudo/root). Rode de novo sem sudo: o termpad vive na sua conta."

  # 1) git (vem nas Ferramentas de Linha de Comando da Apple)
  if ! xcode-select -p >/dev/null 2>&1 || ! command -v git >/dev/null 2>&1; then
    say "Falta o git (Ferramentas de Linha de Comando da Apple). Vou abrir o instalador da Apple."
    xcode-select --install >/dev/null 2>&1 || true
    fail "Conclua a instalação na janela que abriu e cole o mesmo comando de novo."
  fi
  say "✅ git: $(git --version)"

  # 2) Node.js 23.6+
  if ! node_ok; then
    local brew=""
    brew="$(find_brew)" || brew=""
    if [ -z "$brew" ]; then
      say "Falta o Node.js ${NODE_MIN_MAJOR}.${NODE_MIN_MINOR}+ e o Homebrew (que instala o Node)."
      say "1) Instale o Homebrew seguindo https://brew.sh (um comando, pede a senha do Mac)."
      say "2) Depois cole o comando do termpad de novo."
      fail "Node.js não encontrado."
    fi
    if ask_yes "Instalar/atualizar o Node.js pelo Homebrew agora (brew install node)?"; then
      "$brew" install node || fail "O Homebrew não conseguiu instalar o Node.js. Tente: brew install node"
      eval "$("$brew" shellenv)"
      hash -r
    else
      fail "O termpad precisa do Node.js ${NODE_MIN_MAJOR}.${NODE_MIN_MINOR}+. Instale com: brew install node"
    fi
    node_ok || fail "Node.js ainda abaixo de ${NODE_MIN_MAJOR}.${NODE_MIN_MINOR}. Rode: brew upgrade node"
  fi
  say "✅ Node.js: $(node -v)"

  # 3) Baixar ou atualizar o termpad
  local dir="${TERMPAD_DIR:-$HOME/termpad}"
  case "$dir" in
    /*) ;;
    *) fail "TERMPAD_DIR precisa ser um caminho completo (começando com /)." ;;
  esac
  if [ -d "$dir/.git" ]; then
    local remote
    remote="$(git -C "$dir" remote get-url origin 2>/dev/null || true)"
    case "$remote" in
      "$TERMPAD_REPO" | "${TERMPAD_REPO%.git}" | "git@github.com:Seraphim82/termpad.git") ;;
      *) fail "$dir já é outro projeto git (origin: ${remote:-nenhum}). Use outra pasta: TERMPAD_DIR=~/termpad2" ;;
    esac
    say "Atualizando o termpad em ${dir}…"
    git -C "$dir" pull --ff-only || fail "Não consegui atualizar $dir (há mudanças locais?). Rode lá: git status"
  elif [ -e "$dir" ] && [ -n "$(ls -A "$dir" 2>/dev/null)" ]; then
    fail "$dir já existe e não está vazia. Use outra pasta: TERMPAD_DIR=~/termpad2"
  else
    say "Baixando o termpad em ${dir}…"
    git clone --depth 1 "$TERMPAD_REPO" "$dir" || fail "Não consegui baixar do GitHub. Confira a internet e tente de novo."
  fi

  # 4) Dependências travadas (package-lock.json)
  say "Instalando as dependências (npm ci)…"
  (cd "$dir" && npm ci --no-audit --no-fund) || fail "npm ci falhou. Confira a internet e rode de novo."

  # 5) Instalador guiado (lê o teclado do Terminal, não o cano do curl)
  say ""
  if { exec 3</dev/tty; } 2>/dev/null; then
    exec 3<&-
    (cd "$dir" && npm run setup </dev/tty)
  else
    say "Pronto! Para terminar, rode no Terminal:"
    say "  cd \"$dir\" && npm run setup"
    return 0
  fi

  say ""
  say "Para atualizar depois:  cd \"$dir\" && npm run update"
  say "Para desinstalar:       cd \"$dir\" && npm run uninstall:all"
}

main "$@"
