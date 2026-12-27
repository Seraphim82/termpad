#!/bin/bash
# Instalador do termpad em 1 linha (Linux com systemd). Cole no terminal da máquina:
#
#   curl -fsSL https://raw.githubusercontent.com/Seraphim82/termpad/main/install-linux.sh | bash
#
# O que ele faz, nesta ordem (e nada além disso):
#   1. confere que é Linux e que você NÃO está como root;
#   2. se você aceitar, baixa o pacote pronto da última versão (já traz o Node.js), confere o SHA-256,
#      instala em ~/termpad e abre o instalador guiado, que pergunta cada passo. Fim.
#
# Sem pacote pronto para esta máquina, ou se ~/termpad já for uma cópia do GitHub, o caminho é este:
#   2. confere git, python3, make e g++ (o node-pty é compilado aqui). Faltou? Mostra o comando e para;
#   3. garante Node.js 23.6+ (se você aceitar, baixa o oficial só para a sua conta e confere o SHA-256);
#   4. baixa o termpad em ~/termpad (ou atualiza, se já existir) e instala as dependências (npm ci);
#   5. abre o instalador guiado (npm run setup), que pergunta cada passo.
#
# Nunca usa sudo: quando precisa de administrador, mostra o comando para você rodar.
# Pasta diferente: TERMPAD_DIR=~/outra-pasta (antes do bash).
#
# Tudo fica dentro de main(): se o download for cortado no meio, nada roda pela metade.

set -euo pipefail

TERMPAD_REPO="https://github.com/Seraphim82/termpad.git"
TERMPAD_RELEASE="https://github.com/Seraphim82/termpad/releases/latest/download"
NODE_DIST="https://nodejs.org/dist/latest-v24.x"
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
    return 1 # sem teclado: na dúvida, não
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

packages_hint() {
  if command -v apt-get >/dev/null 2>&1; then
    say "  sudo apt install git python3 build-essential"
  elif command -v dnf >/dev/null 2>&1; then
    say "  sudo dnf install git python3 make gcc-c++"
  elif command -v pacman >/dev/null 2>&1; then
    say "  sudo pacman -S --needed git python base-devel"
  else
    say "  (instale git, python3, make e g++ pelo gerenciador de pacotes do seu sistema)"
  fi
}

# Node oficial em pasta própria da conta, sem versão no nome: o serviço não quebra ao atualizar.
install_node() {
  local dest="$1" arch file sums tmp
  case "$(uname -m)" in
    x86_64 | amd64) arch="x64" ;;
    aarch64 | arm64) arch="arm64" ;;
    *) fail "Não há Node.js oficial para este processador ($(uname -m))." ;;
  esac
  command -v curl >/dev/null 2>&1 || fail "Falta o curl para baixar o Node.js."
  tmp="$(mktemp -d)"
  sums="$(curl -fsSL "$NODE_DIST/SHASUMS256.txt")" || fail "Não consegui baixar a lista do Node.js. Confira a internet."
  file="$(printf '%s\n' "$sums" | sed -n "s/^[0-9a-f]\{64\}  \(node-v[0-9.]*-linux-${arch}\.tar\.gz\)\$/\1/p")"
  [ -n "$file" ] || fail "Não achei o Node.js para linux-${arch}."
  say "Baixando ${file}…"
  curl -fsSL -o "$tmp/$file" "$NODE_DIST/$file" || fail "O download do Node.js falhou."
  (cd "$tmp" && printf '%s\n' "$sums" | grep "  ${file}\$" | sha256sum -c - >/dev/null) || fail "O Node.js baixado não confere com o SHA-256 oficial. Nada foi instalado."
  mkdir -p "$tmp/node"
  tar -xzf "$tmp/$file" -C "$tmp/node" --strip-components=1 || fail "Não consegui abrir o pacote do Node.js."
  mkdir -p "$(dirname "$dest")"
  if [ -e "$dest" ]; then mv "$dest" "$tmp/antigo"; fi
  mv "$tmp/node" "$dest"
  rm -rf "$tmp"
}

has_keyboard() {
  { exec 3</dev/tty; } 2>/dev/null || return 1
  exec 3<&-
}

# Instala o pacote pronto em $1. Devolve 1 se não houver pacote que sirva (aí vale o caminho que compila).
# SHA-256 errado nunca vira "tenta de outro jeito": para tudo.
install_package() {
  local dir="$1" arch file work tool base="${TERMPAD_PACOTE_URL:-$TERMPAD_RELEASE}" # TERMPAD_PACOTE_URL: só para os testes
  case "$(uname -m)" in
    x86_64 | amd64) arch="x64" ;;
    aarch64 | arm64) arch="arm64" ;;
    *) return 1 ;;
  esac
  for tool in curl tar gzip sha256sum mktemp; do
    command -v "$tool" >/dev/null 2>&1 || return 1
  done
  file="termpad-linux-${arch}.tar.gz"
  # Ao lado do destino: a troca é só mudar nomes.
  mkdir -p "$(dirname "$dir")" || fail "Não consegui criar $(dirname "$dir")."
  work="$(mktemp -d "$(dirname "$dir")/.termpad-instalando.XXXXXX")" || fail "Não consegui criar uma pasta ao lado de $dir."

  say "Baixando o termpad…"
  if ! curl -fsSL -o "$work/$file" "$base/$file" || ! curl -fsSL -o "$work/$file.sha256" "$base/$file.sha256"; then
    rm -rf "$work"
    say "Não achei um pacote pronto. Vou pelo caminho que compila aqui."
    return 1
  fi
  if ! (cd "$work" && sha256sum -c "$file.sha256" >/dev/null 2>&1); then
    rm -rf "$work"
    fail "O arquivo baixado não confere com o SHA-256. Nada foi instalado."
  fi
  say "✅ Arquivo conferido (SHA-256)"
  if ! tar -xzf "$work/$file" -C "$work" || ! (cd "$work/termpad" && ./runtime/bin/node -e 'require("node-pty")' >/dev/null 2>&1 </dev/null); then
    rm -rf "$work"
    say "O pacote pronto não funciona neste Linux. Vou pelo caminho que compila aqui."
    return 1
  fi

  if [ -d "$dir" ]; then mv "$dir" "$work/anterior" || fail "Não consegui trocar a pasta $dir. Nada foi alterado."; fi
  if ! mv "$work/termpad" "$dir"; then
    if [ -d "$work/anterior" ]; then mv "$work/anterior" "$dir"; fi
    rm -rf "$work"
    fail "Não consegui criar $dir."
  fi
  rm -rf "$work"
  say "✅ Instalado em $dir"
}

main() {
  say ""
  say "=== Instalador do termpad (Linux) ==="
  say ""

  [ "$(uname -s)" = "Linux" ] || fail "Este instalador é para Linux. No Mac, use o install.sh (veja o README)."
  [ "$(id -u)" -ne 0 ] || fail "Não rode como root. Rode de novo com a sua conta, sem sudo: o termpad vive nela."

  local dir="${TERMPAD_DIR:-$HOME/termpad}"
  case "$dir" in
    /*) ;;
    *) fail "TERMPAD_DIR precisa ser um caminho completo (começando com /)." ;;
  esac

  # Pacote pronto: só com alguém no teclado para aceitar, e nunca por cima de uma cópia do GitHub ou de outra coisa.
  if [ ! -L "$dir" ] && [ ! -e "$dir/.git" ] && { [ -f "$dir/pacote.json" ] || [ -z "$(ls -A "$dir" 2>/dev/null)" ]; } && has_keyboard; then
    ask_yes "Baixar e instalar o termpad em ${dir}?" || fail "Nada foi instalado."
    if install_package "$dir"; then
      "$dir/termpad" link >/dev/null 2>&1 || true # atalho em ~/.local/bin, para usar só "termpad"
      say ""
      (cd "$dir" && ./runtime/bin/node src/setup.ts </dev/tty)
      say ""
      say "Para atualizar depois:  $dir/termpad update"
      say "Para desinstalar:       $dir/termpad uninstall"
      say "Todos os comandos:      $dir/termpad help"
      return 0
    fi
  fi

  local missing="" tool
  for tool in git python3 make g++; do
    command -v "$tool" >/dev/null 2>&1 || missing="$missing $tool"
  done
  if [ -n "$missing" ]; then
    say "Faltam programas:${missing}. Instale com:"
    packages_hint
    fail "Depois cole o comando do termpad de novo."
  fi
  say "✅ git e compilador"

  local node_dir="${XDG_DATA_HOME:-$HOME/.local/share}/termpad-node" own_node=""
  if ! node_ok && [ -x "$node_dir/bin/node" ]; then
    PATH="$node_dir/bin:$PATH"
    own_node=1
  fi
  if ! node_ok; then
    if ask_yes "Falta o Node.js ${NODE_MIN_MAJOR}.${NODE_MIN_MINOR}+. Baixar o oficial (nodejs.org) só para a sua conta, em ${node_dir}?"; then
      install_node "$node_dir"
      PATH="$node_dir/bin:$PATH"
      own_node=1
      hash -r
    else
      fail "O termpad precisa do Node.js ${NODE_MIN_MAJOR}.${NODE_MIN_MINOR}+: https://nodejs.org/en/download"
    fi
    node_ok || fail "O Node.js instalado não funcionou neste sistema."
  fi
  export PATH
  say "✅ Node.js: $(node -v)"

  if [ -d "$dir/.git" ]; then
    local remote
    remote="$(git -C "$dir" remote get-url origin 2>/dev/null || true)"
    case "$remote" in
      "$TERMPAD_REPO" | "${TERMPAD_REPO%.git}" | "git@github.com:Seraphim82/termpad.git") ;;
      *) fail "$dir já é outro projeto git (origin: ${remote:-nenhum}). Use outra pasta: TERMPAD_DIR=~/termpad2" ;;
    esac
    say "Atualizando o termpad em ${dir}…"
    git -C "$dir" pull --ff-only || fail "Não consegui atualizar $dir (há mudanças locais?). Rode lá: git status"
  elif [ -f "$dir/pacote.json" ]; then
    fail "$dir foi instalado pelo pacote pronto, e não consegui baixar o novo. Nada foi alterado; tente de novo mais tarde."
  elif [ -e "$dir" ] && [ -n "$(ls -A "$dir" 2>/dev/null)" ]; then
    fail "$dir já existe e não está vazia. Use outra pasta: TERMPAD_DIR=~/termpad2"
  else
    say "Baixando o termpad em ${dir}…"
    git clone --depth 1 "$TERMPAD_REPO" "$dir" || fail "Não consegui baixar do GitHub. Confira a internet e tente de novo."
  fi

  say "Instalando as dependências (npm ci; o node-pty compila em cerca de 1 minuto)…"
  (cd "$dir" && npm ci --no-audit --no-fund) || fail "npm ci falhou. Confira a internet e rode de novo."

  say ""
  if [ -n "$own_node" ]; then
    say "Para usar os comandos npm do termpad, ponha o Node.js no PATH (uma vez):"
    say "  echo 'export PATH=\"${node_dir}/bin:\$PATH\"' >> ~/.profile"
    say ""
  fi
  if { exec 3</dev/tty; } 2>/dev/null; then
    exec 3<&-
    (cd "$dir" && npm run setup </dev/tty)
  else
    say "Pronto! Para terminar, rode no terminal:"
    say "  cd \"$dir\" && npm run setup"
    return 0
  fi

  say ""
  say "Para atualizar depois:  cd \"$dir\" && npm run update"
  say "Para desinstalar:       cd \"$dir\" && npm run uninstall:all"
}

main "$@"
