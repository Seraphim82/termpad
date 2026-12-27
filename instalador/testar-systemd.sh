#!/bin/bash
# Só dentro do contêiner descartável da CI, com systemd de verdade como PID 1.
set -euo pipefail
aqui="$(cd "$(dirname "$0")" && pwd)"
source "$aqui/servico-ci.sh"
preparar_conta
arquivos="$(cd "$1" && pwd)"
export TERMPAD_HOST=127.0.0.1
case "$(uname -m)" in
  x86_64) alvo=linux-x64 ;;
  aarch64) alvo=linux-arm64 ;;
  *) falha "processador sem pacote" ;;
esac
mkdir "$obra/publicado"
cp "$arquivos/termpad-$alvo.tar.gz" "$arquivos/termpad-$alvo.tar.gz.sha256" "$obra/publicado/"
python3 -m http.server 8099 --bind 127.0.0.1 --directory "$obra/publicado" > "$obra/site.log" 2>&1 &
site=$!
export TERMPAD_PACOTE_URL=http://127.0.0.1:8099
pronto=false
for _ in $(seq 60); do
  if curl --max-time 2 -fs -o /dev/null "$TERMPAD_PACOTE_URL/termpad-$alvo.tar.gz.sha256"; then pronto=true; break; fi
  sleep 0.5
done
[ "$pronto" = true ] || falha "site local não subiu"
# Enter aceita o pacote e o serviço, e recusa a exposição na LAN (padrão não).
python3 "$aqui/responder.py" bash "$aqui/../install-linux.sh"
conferir_instalacao
conferir_reinicio
conferir_desinstalacao
