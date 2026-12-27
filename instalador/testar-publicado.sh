#!/bin/bash
# Somente conta descartável Ubuntu na CI. Testa main + Release publicada, nunca o pacote do PR.
set -euo pipefail
aqui="$(cd "$(dirname "$0")" && pwd)"
source "$aqui/servico-ci.sh"
preparar_conta
unset TERMPAD_PACOTE_URL TERMPAD_DIR TERMPAD_TOKEN TERMPAD_PUBLIC_URL TERMPAD_HOST
# Responder sim à exposição na rede permite gerar o QR no runner descartável.
# EXIGIR_QR verifica os blocos do QR em memória e omite toda a saída do instalador.
RESPOSTA=s EXIGIR_QR=1 python3 "$aqui/responder.py" bash -o pipefail -c \
  'curl -fsSL https://raw.githubusercontent.com/Seraphim82/termpad/main/install-linux.sh | bash'
conferir_instalacao
[ -s "$HOME/.termpad/pairing.json" ] || falha "faltou o estado de pareamento do QR"
conferir_desinstalacao
