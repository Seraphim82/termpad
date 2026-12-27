#!/bin/bash
# Só na CI, numa conta descartável Fedora/Arch, sem systemd.
# Serviço systemd e iPad: PENDENTES. Subir/parar à mão não valida o serviço.
# Não roda atualizações nem altera o teste Ubuntu/macOS em testar.sh.
set -euo pipefail

if [ "${GITHUB_ACTIONS:-}" != true ]; then
  echo "Este teste só roda no GitHub Actions, numa conta descartável." >&2
  exit 1
fi
[ "$(uname -s)" = Linux ] || { echo "Este teste exige Linux." >&2; exit 1; }
[ "$(id -u)" -ne 0 ] || { echo "Não rode como root." >&2; exit 1; }
[ ! -d /run/systemd/system ] || { echo "Este roteiro exige contêiner sem systemd." >&2; exit 1; }

aqui="$(cd "$(dirname "$0")" && pwd)"
arquivos="$(cd "$1" && pwd)"
app="$HOME/termpad"
export TERMPAD_LANG=pt
export TERMPAD_HOST=127.0.0.1 TERMPAD_PORT=7681
falha() { echo "❌ $*" >&2; exit 1; }
responde() { curl --max-time 2 -s -o /dev/null -w '%{http_code}' "http://127.0.0.1:7681$1" || true; }
foto() { python3 "$aqui/conta.py" "$HOME"; }

[ ! -e "$app" ] && [ ! -L "$app" ] || falha "a conta já tem ~/termpad"
[ ! -e "$HOME/.termpad" ] && [ ! -L "$HOME/.termpad" ] || falha "a conta já tem estado do termpad"
[ "$(responde /)" = 000 ] || falha "a porta do teste já está ocupada"
case "$(uname -m)" in
  x86_64) alvo=linux-x64 ;;
  aarch64) alvo=linux-arm64 ;;
  *) falha "processador sem pacote" ;;
esac

# Pré-existentes: o comando não pode apagar outros atalhos nem mudar o shell da conta.
mkdir -p "$HOME/.local/bin"
printf 'arquivo da conta\n' > "$HOME/.local/bin/meu-arquivo"
obra="$(mktemp -d)"
site="" servidor=""
limpar() {
  if [ -n "$servidor" ]; then kill "$servidor" 2>/dev/null || true; wait "$servidor" 2>/dev/null || true; fi
  if [ -n "$site" ]; then kill "$site" 2>/dev/null || true; wait "$site" 2>/dev/null || true; fi
  rm -rf "$obra"
}
trap limpar EXIT
foto > "$obra/antes.json"
mkdir "$obra/publicado"
arquivo="termpad-$alvo.tar.gz"
cp "$arquivos/$arquivo" "$arquivos/$arquivo.sha256" "$obra/publicado/"
cp "$obra/publicado/$arquivo.sha256" "$obra/correto.sha256"
# O tar fica intacto; adulterar só a soma deve impedir a instalação de verdade.
printf '%064d  %s\n' 0 "$arquivo" > "$obra/publicado/$arquivo.sha256"
python3 -m http.server 8099 --bind 127.0.0.1 --directory "$obra/publicado" > "$obra/site.log" 2>&1 &
site=$!
export TERMPAD_PACOTE_URL=http://127.0.0.1:8099
pronto=false
for _ in $(seq 60); do
  if curl --max-time 2 -fs -o /dev/null "$TERMPAD_PACOTE_URL/$arquivo.sha256"; then pronto=true; break; fi
  sleep 0.5
done
[ "$pronto" = true ] || falha "o site local não subiu"

echo "=== Recusar SHA-256 adulterado (sem root) ==="
if python3 "$aqui/responder.py" bash "$aqui/../install-linux.sh" > "$obra/recusa.log" 2>&1; then
  falha "aceitou SHA-256 adulterado"
fi
grep -q 'não confere com o SHA-256' "$obra/recusa.log" || falha "não recusou pelo SHA-256"
[ ! -e "$app" ] || falha "instalou mesmo com soma errada"
foto > "$obra/recusado.json"
cmp "$obra/antes.json" "$obra/recusado.json" || falha "a recusa alterou a conta"

echo "=== Instalar pacote correto (sem Node/npm/git/compilador do sistema) ==="
cp "$obra/correto.sha256" "$obra/publicado/$arquivo.sha256"
python3 "$aqui/responder.py" bash "$aqui/../install-linux.sh" 2>&1 | tee "$obra/instalacao.log" || falha "o instalador falhou"
grep -q 'Arquivo conferido (SHA-256)' "$obra/instalacao.log" || falha "faltou conferir a soma"
[ -f "$app/pacote.json" ] && [ ! -e "$app/.git" ] || falha "não usou o pacote pronto"
[ -x "$HOME/.local/bin/termpad" ] || falha "faltou o atalho"
[ -s "$HOME/.termpad/token" ] || falha "o instalador guiado não terminou"

echo "PENDENTE: serviço systemd e iPad; servidor iniciado e parado à mão."
TERMPAD_DAEMON=1 "$app/runtime/bin/node" "$app/src/main.ts" > "$obra/servidor.log" 2>&1 &
servidor=$!
pronto=false
for _ in $(seq 60); do
  kill -0 "$servidor" 2>/dev/null || falha "o servidor encerrou"
  if [ "$(responde /)" = 200 ]; then pronto=true; break; fi
  sleep 0.5
done
[ "$pronto" = true ] || falha "GET / não respondeu 200"
[ "$(responde /api/version)" = 401 ] || falha "a API respondeu sem senha"
echo "✅ GET / = 200; GET /api/version sem senha = 401"

# Sem serviço instalado, o desinstalador não é responsável por este processo manual.
kill "$servidor"
wait "$servidor" || true
servidor=""
echo "=== Desinstalar ==="
RESPOSTA=s python3 "$aqui/responder.py" "$app/termpad" uninstall
[ "$(responde /)" = 000 ] || falha "o servidor continuou no ar"
[ -f "$app/pacote.json" ] || falha "apagou a pasta do pacote que deveria preservar"
foto > "$obra/depois.json"
cmp "$obra/antes.json" "$obra/depois.json" || falha "sobraram alterações na conta (fora ~/termpad, preservado por contrato)"
echo "✅ Conta restaurada; ~/termpad preservado pelo desinstalador. Serviço e iPad PENDENTES."
