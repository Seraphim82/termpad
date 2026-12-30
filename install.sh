#!/bin/bash
# Instalador do termpad em 1 linha (macOS). Cole no Terminal do Mac:
#
#   curl -fsSL https://raw.githubusercontent.com/Seraphim82/termpad/main/install.sh | bash
#
# O que ele faz, nesta ordem (e nada além disso):
#   1. confere que é um Mac e que você NÃO está como administrador (root);
#   2. se você aceitar, baixa o pacote pronto da última versão (já traz o Node.js), confere o SHA-256,
#      instala em ~/termpad e abre o instalador guiado, que pergunta cada passo. Fim.
#      Pacote com atualizador seguro usa `termpad update`; pacote antigo recebe a troca do pacote novo.
#
# Sem pacote pronto para este Mac, ou se ~/termpad já for uma cópia do GitHub, o caminho é este:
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
TERMPAD_RELEASE="https://github.com/Seraphim82/termpad/releases/latest/download"
NODE_MIN_MAJOR=23
NODE_MIN_MINOR=6

# Português ou inglês, pelo idioma do sistema (TERMPAD_LANG=pt ou en escolhe à mão).
IDIOMA="${TERMPAD_LANG:-}"
if [ -z "$IDIOMA" ]; then
  case "${LC_ALL:-${LC_MESSAGES:-${LANG:-}}}" in
    "" | C | C.* | POSIX | pt | pt[_.@-]* | PT*) IDIOMA=pt ;; # C: nenhum idioma escolhido
    *) IDIOMA=en ;;
  esac
fi
export TERMPAD_LANG="$IDIOMA"

# Textos em pares: português e depois inglês.
tr_() { if [ "$IDIOMA" = en ]; then printf '%s' "${2:-$1}"; else printf '%s' "$1"; fi; }
say() { printf '%s\n' "$(tr_ "$@")"; }
fail() {
  printf '\n❌ %s\n' "$(tr_ "$@")" >&2
  exit 1
}

# Pergunta sim/não lendo do teclado (o próprio script chega pelo cano do curl).
ask_yes() {
  local answer=""
  if ! { exec 3</dev/tty; } 2>/dev/null; then
    return 1 # sem teclado (ex.: rodando sem Terminal): na dúvida, não
  fi
  printf '%s %s: ' "$(tr_ "$@")" "$(tr_ "[S/n]" "[Y/n]")"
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

has_keyboard() {
  { exec 3</dev/tty; } 2>/dev/null || return 1
  exec 3<&-
}

# Instala o pacote pronto em $1. Devolve 1 se não houver pacote que sirva (aí vale o código do GitHub).
# SHA-256 errado nunca vira "tenta de outro jeito": para tudo.
install_package() {
  local dir="$1" arch file work tool base="${TERMPAD_PACOTE_URL:-$TERMPAD_RELEASE}" # TERMPAD_PACOTE_URL: só para os testes
  case "$(uname -m)" in
    arm64) arch="arm64" ;;
    # Um Terminal aberto pelo Rosetta diz x86_64 num Mac com Apple Silicon.
    x86_64) if [ "$(sysctl -n hw.optional.arm64 2>/dev/null)" = 1 ]; then arch="arm64"; else arch="x64"; fi ;;
    *) return 1 ;;
  esac
  for tool in curl tar gzip shasum mktemp; do
    command -v "$tool" >/dev/null 2>&1 || return 1
  done
  file="termpad-darwin-${arch}.tar.gz"
  # Ao lado do destino: a troca é só mudar nomes.
  mkdir -p "$(dirname "$dir")" || fail "Não consegui criar $(dirname "$dir")." "Could not create $(dirname "$dir")."
  work="$(mktemp -d "$(dirname "$dir")/.termpad-instalando.XXXXXX")" || fail "Não consegui criar uma pasta ao lado de $dir." "Could not create a folder next to $dir."

  say "Baixando o termpad…" "Downloading termpad…"
  if ! curl -fsSL -o "$work/$file" "$base/$file" || ! curl -fsSL -o "$work/$file.sha256" "$base/$file.sha256"; then
    rm -rf "$work"
    say "Não achei um pacote pronto. Vou pelo código do GitHub." "No ready-made package was found. I will use the GitHub code instead."
    return 1
  fi
  if ! (cd "$work" && shasum -a 256 -c "$file.sha256" >/dev/null 2>&1); then
    rm -rf "$work"
    fail "O arquivo baixado não confere com o SHA-256. Nada foi instalado." "The downloaded file does not match its SHA-256. Nothing was installed."
  fi
  say "✅ Arquivo conferido (SHA-256)" "✅ File checked (SHA-256)"
  if ! tar -xzf "$work/$file" -C "$work" || ! (cd "$work/termpad" && ./runtime/bin/node -e 'require("node-pty")' >/dev/null 2>&1 </dev/null); then
    rm -rf "$work"
    say "O pacote pronto não funciona neste Mac. Vou pelo código do GitHub." "The ready-made package does not run on this Mac. I will use the GitHub code instead."
    return 1
  fi

  # New payload owns the transaction; an old installed updater may still delete personal files.
  [ ! -L "$dir" ] && [ ! -L "$work/termpad" ] || fail "Pasta é um atalho. Nada foi alterado." "Folder is a symbolic link. Nothing was changed."
  if [ -f "$work/termpad/src/package-install.ts" ]; then
    if ! "$work/termpad/runtime/bin/node" "$work/termpad/src/package-install.ts" "$dir" "$work"; then
      fail "A instalação falhou. Consulte as pastas preservadas acima." "Installation failed. Check the preserved folders above."
    fi
    rm -rf "$work"
    say "✅ Instalado em $dir" "✅ Installed in $dir"
    return 0
  fi
  # Legacy payload: only swap offline; retain the COMPLETE old tree, including edited shipped files.
  if [ -e "$HOME/Library/LaunchAgents/com.termpad.server.plist" ] || [ -e "$HOME/.config/systemd/user/termpad.service" ]; then
    rm -rf "$work"
    fail "Pacote antigo sem troca segura de serviço. Nada foi alterado." "Old package lacks safe service replacement. Nothing was changed."
  fi
  # Assinatura pessoal do app do iPad: é da pessoa, passa para a pasta nova.
  if [ ! -L "$dir/ios" ] && [ ! -L "$dir/ios/Config" ] && [ ! -L "$dir/ios/Config/Local.xcconfig" ] && [ -f "$dir/ios/Config/Local.xcconfig" ]; then
    [ ! -L "$work/termpad/ios" ] && [ ! -L "$work/termpad/ios/Config" ] && [ ! -L "$work/termpad/ios/Config/Local.xcconfig" ] || fail "Assinatura aponta para fora da pasta. Nada foi alterado." "Signing settings point outside the folder. Nothing was changed."
    if ! mkdir -p "$work/termpad/ios/Config" || ! cp -p "$dir/ios/Config/Local.xcconfig" "$work/termpad/ios/Config/Local.xcconfig"; then
      rm -rf "$work"
      fail "Não consegui guardar a sua assinatura do app do iPad. Nada foi alterado." "Could not keep your iPad app signing settings. Nothing was changed."
    fi
  fi
  # A pasta de antes pode ter arquivos da pessoa: fica ao lado, nunca é apagada aqui.
  local kept="" n=2
  if [ -d "$dir" ] && [ -n "$(ls -A "$dir" 2>/dev/null)" ]; then
    kept="${dir}-anterior"
    while [ -e "$kept" ] || [ -L "$kept" ]; do kept="${dir}-anterior-${n}"; n=$((n + 1)); done
    if ! mv "$dir" "$kept"; then
      rm -rf "$work"
      fail "Não consegui trocar a pasta $dir. Nada foi alterado." "Could not replace the folder $dir. Nothing was changed."
    fi
  elif [ -d "$dir" ]; then
    rmdir "$dir" || fail "Não consegui trocar a pasta $dir." "Could not replace the folder $dir."
  fi
  if ! mv "$work/termpad" "$dir"; then
    rm -rf "$work"
    if [ -n "$kept" ] && ! mv "$kept" "$dir"; then
      fail "Não consegui criar $dir. A instalação de antes está inteira em $kept" "Could not create $dir. The previous installation is intact in $kept"
    fi
    fail "Não consegui criar $dir. Nada foi alterado." "Could not create $dir. Nothing was changed."
  fi
  rm -rf "$work"
  if [ -n "$kept" ]; then say "A pasta de antes ficou guardada em $kept" "The previous folder was kept in $kept"; fi
  say "✅ Instalado em $dir" "✅ Installed in $dir"
}

# Já existe um pacote que abre? Quem troca é o `termpad update`: para o serviço, guarda os arquivos da pessoa e volta
# atrás se a versão nova não ligar. Devolve 1 se a instalação estiver quebrada (aí vale instalar de novo).
update_package() {
  local dir="$1"
  [ -f "$dir/pacote.json" ] && [ -x "$dir/termpad" ] || return 1
  # Published older updaters do not stop first or preserve edited/nested files.
  # Download a new payload instead of executing that implementation.
  if [ -f "$dir/src/package-update.ts" ]; then
    [ ! -L "$dir/src" ] && [ ! -L "$dir/src/package-update.ts" ] && [ ! -L "$dir/src/package-preserve.ts" ] || return 1
    [ -f "$dir/src/package-preserve.ts" ] && grep -q 'stopPackageService' "$dir/src/package-update.ts" && grep -q 'preservePrevious' "$dir/src/package-update.ts" || return 1
  fi
  (cd "$dir" && ./runtime/bin/node -e 'require("node-pty")' >/dev/null 2>&1 </dev/null) || return 1
  "$dir/termpad" update </dev/null || fail "Não consegui atualizar o termpad que já está em $dir. Veja o motivo acima." "Could not update the termpad already in $dir. See the reason above."
}

main() {
  say ""
  say "=== Instalador do termpad ===" "=== termpad installer ==="
  say ""

  [ "$(uname -s)" = "Darwin" ] || fail "Este instalador é para macOS. No Linux, use o install-linux.sh (veja o README)." "This installer is for macOS. On Linux, use install-linux.sh (see README.en.md)."
  [ "$(id -u)" -ne 0 ] || fail "Não rode como administrador (sudo/root). Rode de novo sem sudo: o termpad vive na sua conta." "Do not run as administrator (sudo/root). Run it again without sudo: termpad lives in your account."

  local dir="${TERMPAD_DIR:-$HOME/termpad}"
  case "$dir" in
    /*) ;;
    *) fail "TERMPAD_DIR precisa ser um caminho completo (começando com /)." "TERMPAD_DIR must be a full path (starting with /)." ;;
  esac

  # Pacote pronto: só com alguém no teclado para aceitar, e nunca por cima de uma cópia do GitHub ou de outra coisa.
  if [ ! -L "$dir" ] && [ ! -e "$dir/.git" ] && { [ -f "$dir/pacote.json" ] || [ -z "$(ls -A "$dir" 2>/dev/null)" ]; } && has_keyboard; then
    ask_yes "Baixar e instalar o termpad em ${dir}?" "Download and install termpad in ${dir}?" || fail "Nada foi instalado." "Nothing was installed."
    local ready=""
    if update_package "$dir"; then
      if [ -n "${TERMPAD:-}" ]; then return 0; fi # numa aba do termpad: a troca continua por fora e fecha a aba
      ready=1
    elif install_package "$dir"; then
      ready=1
    fi
    if [ -n "$ready" ]; then
      "$dir/termpad" link >/dev/null 2>&1 || true # atalho em ~/.local/bin, para usar só "termpad"
      say ""
      (cd "$dir" && ./runtime/bin/node src/setup.ts </dev/tty)
      say ""
      say "Para atualizar depois:  $dir/termpad update" "To update later:  $dir/termpad update"
      say "Para desinstalar:       $dir/termpad uninstall" "To uninstall:     $dir/termpad uninstall"
      say "Todos os comandos:      $dir/termpad help" "All commands:     $dir/termpad help"
      return 0
    fi
  fi

  # 1) git (vem nas Ferramentas de Linha de Comando da Apple)
  if ! xcode-select -p >/dev/null 2>&1 || ! command -v git >/dev/null 2>&1; then
    say "Falta o git (Ferramentas de Linha de Comando da Apple). Vou abrir o instalador da Apple." "git is missing (Apple Command Line Tools). I will open Apple's installer."
    xcode-select --install >/dev/null 2>&1 || true
    fail "Conclua a instalação na janela que abriu e cole o mesmo comando de novo." "Finish the installation in the window that opened and paste the same command again."
  fi
  say "✅ git: $(git --version)"

  # 2) Node.js 23.6+
  if ! node_ok; then
    local brew=""
    brew="$(find_brew)" || brew=""
    if [ -z "$brew" ]; then
      say "Falta o Node.js ${NODE_MIN_MAJOR}.${NODE_MIN_MINOR}+ e o Homebrew (que instala o Node)." "Node.js ${NODE_MIN_MAJOR}.${NODE_MIN_MINOR}+ and Homebrew (which installs it) are missing."
      say "1) Instale o Homebrew seguindo https://brew.sh (um comando, pede a senha do Mac)." "1) Install Homebrew from https://brew.sh (one command, asks for the Mac password)."
      say "2) Depois cole o comando do termpad de novo." "2) Then paste the termpad command again."
      fail "Node.js não encontrado." "Node.js was not found."
    fi
    if ask_yes "Instalar/atualizar o Node.js pelo Homebrew agora (brew install node)?" "Install/update Node.js with Homebrew now (brew install node)?"; then
      "$brew" install node || fail "O Homebrew não conseguiu instalar o Node.js. Tente: brew install node" "Homebrew could not install Node.js. Try: brew install node"
      eval "$("$brew" shellenv)"
      hash -r
    else
      fail "O termpad precisa do Node.js ${NODE_MIN_MAJOR}.${NODE_MIN_MINOR}+. Instale com: brew install node" "termpad needs Node.js ${NODE_MIN_MAJOR}.${NODE_MIN_MINOR}+. Install it with: brew install node"
    fi
    node_ok || fail "Node.js ainda abaixo de ${NODE_MIN_MAJOR}.${NODE_MIN_MINOR}. Rode: brew upgrade node" "Node.js is still older than ${NODE_MIN_MAJOR}.${NODE_MIN_MINOR}. Run: brew upgrade node"
  fi
  say "✅ Node.js: $(node -v)"

  # 3) Baixar ou atualizar o termpad
  if [ -d "$dir/.git" ]; then
    local remote
    remote="$(git -C "$dir" remote get-url origin 2>/dev/null || true)"
    case "$remote" in
      "$TERMPAD_REPO" | "${TERMPAD_REPO%.git}" | "git@github.com:Seraphim82/termpad.git") ;;
      *) fail "$dir já é outro projeto git (origin: ${remote:-nenhum}). Use outra pasta: TERMPAD_DIR=~/termpad2" "$dir is already another git project (origin: ${remote:-none}). Use another folder: TERMPAD_DIR=~/termpad2" ;;
    esac
    say "Atualizando o termpad em ${dir}…" "Updating termpad in ${dir}…"
    git -C "$dir" pull --ff-only || fail "Não consegui atualizar $dir (há mudanças locais?). Rode lá: git status" "Could not update $dir (local changes?). Run there: git status"
  elif [ -f "$dir/pacote.json" ]; then
    fail "$dir foi instalado pelo pacote pronto, e não consegui baixar o novo. Nada foi alterado; tente de novo mais tarde." "$dir was installed from the ready-made package, and I could not download the new one. Nothing was changed; try again later."
  elif [ -e "$dir" ] && [ -n "$(ls -A "$dir" 2>/dev/null)" ]; then
    fail "$dir já existe e não está vazia. Use outra pasta: TERMPAD_DIR=~/termpad2" "$dir already exists and is not empty. Use another folder: TERMPAD_DIR=~/termpad2"
  else
    say "Baixando o termpad em ${dir}…" "Downloading termpad to ${dir}…"
    git clone --depth 1 "$TERMPAD_REPO" "$dir" || fail "Não consegui baixar do GitHub. Confira a internet e tente de novo." "Could not download from GitHub. Check the internet and try again."
  fi

  # 4) Dependências travadas (package-lock.json)
  say "Instalando as dependências (npm ci)…" "Installing dependencies (npm ci)…"
  (cd "$dir" && npm ci --no-audit --no-fund) || fail "npm ci falhou. Confira a internet e rode de novo." "npm ci failed. Check the internet and run it again."

  # 5) Instalador guiado (lê o teclado do Terminal, não o cano do curl)
  say ""
  if { exec 3</dev/tty; } 2>/dev/null; then
    exec 3<&-
    (cd "$dir" && npm run setup </dev/tty)
  else
    say "Pronto! Para terminar, rode no Terminal:" "Done! To finish, run in the Terminal:"
    say "  cd \"$dir\" && npm run setup"
    return 0
  fi

  say ""
  say "Para atualizar depois:  cd \"$dir\" && npm run update" "To update later:  cd \"$dir\" && npm run update"
  say "Para desinstalar:       cd \"$dir\" && npm run uninstall:all" "To uninstall:     cd \"$dir\" && npm run uninstall:all"
}

main "$@"
