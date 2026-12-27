#!/bin/bash
# Instala o termpad de verdade numa máquina limpa do GitHub, usa, atualiza e desinstala.
# Uso (só na CI): bash instalador/testar.sh <pasta com os arquivos montados>
set -euo pipefail

# Instala, troca o serviço e apaga ~/termpad: num computador de verdade levaria junto o termpad em uso.
if [ "${GITHUB_ACTIONS:-}" != "true" ]; then
  echo "Este teste só roda no GitHub Actions: ele instala e apaga o termpad da conta." >&2
  exit 1
fi

aqui="$(cd "$(dirname "$0")" && pwd)"
arquivos="$(cd "$1" && pwd)"
export TERMPAD_LANG=pt
app="$HOME/termpad"
sistema="$(uname -s)"

passo() { printf '\n=== %s\n' "$*"; }
falha() { printf '❌ %s\n' "$*" >&2; tail -n 30 "$HOME/.termpad/server.err.log" "$HOME/.termpad/server.log" 2>/dev/null || true; exit 1; }
responde() { curl -s -o /dev/null -w '%{http_code}' "http://127.0.0.1:7681$1" || true; }
no_ar() {
  for _ in $(seq 60); do
    if [ "$(responde /)" = 200 ]; then
      [ "$(responde /api/version)" = 401 ] || falha "a API respondeu sem a senha"
      echo "✅ servidor no ar"
      return 0
    fi
    sleep 0.5
  done
  falha "o servidor não respondeu"
}
instalar() {
  if [ "$sistema" = Darwin ]; then
    if ! installer -verboseR -pkg "$arquivos/TermPad.pkg" -target CurrentUserHomeDirectory; then
      grep -h "TermPad" /var/log/install.log 2>/dev/null | tail -n 20 || true
      falha "o .pkg não instalou"
    fi
    "$app/termpad" service:install
  else
    TERMPAD_PACOTE_URL="$url" python3 "$aqui/responder.py" bash "$aqui/../install-linux.sh"
  fi
  [ -f "$app/pacote.json" ] && [ ! -e "$app/.git" ] || falha "não instalou pelo pacote"
  no_ar
}

[ ! -e "$app" ] || falha "a máquina não está limpa: $app já existe"
case "$sistema-$(uname -m)" in
  Darwin-arm64) alvo=darwin-arm64 ;;
  Darwin-x86_64) alvo=darwin-x64 ;;
  Linux-x86_64) alvo=linux-x64 ;;
  Linux-aarch64) alvo=linux-arm64 ;;
  *) falha "sistema inesperado" ;;
esac

# Faz as vezes da página de versões do GitHub.
obra="$(mktemp -d)"
mkdir "$obra/publicado"
cp "$arquivos/termpad-$alvo".* "$obra/publicado/"
python3 -m http.server 8099 --bind 127.0.0.1 --directory "$obra/publicado" >"$obra/site.log" 2>&1 &
site=$!
trap 'kill "$site" 2>/dev/null || true' EXIT
url="http://127.0.0.1:8099"
# No Mac, o servidor do Python pode demorar a subir (procura o nome da máquina na rede).
for _ in $(seq 120); do
  curl -fs -o /dev/null "$url/termpad-$alvo.json" && break
  sleep 0.5
done
if ! curl -fsS -o /dev/null "$url/termpad-$alvo.json"; then
  cat "$obra/site.log"
  falha "o site de mentira do teste não subiu"
fi

passo "Instalar do zero"
instalar
versao="$("$app/termpad" version)"
echo "$versao"
[ -x "$HOME/.local/bin/termpad" ] || falha "faltou o comando termpad"
"$app/termpad" status
senha="$(shasum -a 256 "$HOME/.termpad/token")"

passo "Instalar por cima"
instalar
[ "$(shasum -a 256 "$HOME/.termpad/token")" = "$senha" ] || falha "a senha de acesso mudou"

passo "Atualizar: já na mais nova"
TERMPAD_PACOTE_URL="$url" "$app/termpad" update | tee "$obra/saida"
grep -q "já está na versão mais nova" "$obra/saida" || falha "deveria dizer que já está na mais nova"

passo "Atualizar para uma versão nova"
mkdir "$obra/nova"
tar -xzf "$obra/publicado/termpad-$alvo.tar.gz" -C "$obra/nova"
python3 - "$obra/nova/termpad" <<'PY'
import json, sys
for name, changes in (("pacote.json", {"version": "99.0.0", "commit": "f" * 40}), ("package.json", {"version": "99.0.0"})):
    path = f"{sys.argv[1]}/{name}"
    data = json.load(open(path)) | changes
    json.dump(data, open(path, "w"), indent=2)
PY
cp "$obra/nova/termpad/pacote.json" "$obra/publicado/termpad-$alvo.json"
COPYFILE_DISABLE=1 tar -czf "$obra/publicado/termpad-$alvo.tar.gz" -C "$obra/nova" termpad
(cd "$obra/publicado" && shasum -a 256 "termpad-$alvo.tar.gz" >"termpad-$alvo.tar.gz.sha256")
TERMPAD_PACOTE_URL="$url" "$app/termpad" update
[ "$("$app/termpad" version)" = "termpad 99.0.0" ] || falha "a versão não mudou"
no_ar
[ "$(shasum -a 256 "$HOME/.termpad/token")" = "$senha" ] || falha "a senha de acesso mudou"

if [ "$sistema" = Darwin ]; then
  passo "Janelas do instalador, em demonstração, nos dois idiomas"
  for lang in pt en; do
    mkdir -p "$arquivos/../fotos/$lang"
    perl -e 'alarm 90; exec @ARGV' "$app/instalador/mac/TermPad.app/Contents/MacOS/TermPad" --demo --idioma "$lang" --fotos "$arquivos/../fotos/$lang"
    total="$(find "$arquivos/../fotos/$lang" -name '*.png' | wc -l | tr -d ' ')"
    [ "$total" -ge 8 ] || falha "só $total janelas em $lang"
    echo "✅ $total janelas em $lang"
  done
fi

passo "Desinstalar"
RESPOSTA=s python3 "$aqui/responder.py" "$app/termpad" uninstall
[ "$(responde /)" = 000 ] || falha "o servidor continuou no ar"
[ ! -e "$HOME/.termpad" ] && [ ! -e "$HOME/.local/bin/termpad" ] || falha "sobrou coisa da instalação"
echo "✅ desinstalado"

if [ "$sistema" = Darwin ]; then
  passo "Pasta que é cópia do GitHub: o instalador não toca"
  rm -rf "$app"
  mkdir -p "$app/.git"
  echo meu >"$app/arquivo.txt"
  if installer -pkg "$arquivos/TermPad.pkg" -target CurrentUserHomeDirectory; then falha "instalou por cima da cópia do GitHub"; fi
  [ "$(cat "$app/arquivo.txt")" = meu ] && [ ! -e "$app/pacote.json" ] || falha "mexeu na cópia do GitHub"
  echo "✅ recusou e não mexeu em nada"
fi

passo "Tudo certo ($versao, $alvo)"
