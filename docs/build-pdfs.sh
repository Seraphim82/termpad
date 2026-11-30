#!/bin/sh
# Gera os PDFs de docs/ a partir de docs/src/*.html com o Chrome headless (mesmo motor dos PDFs anteriores).
# Uso: sh docs/build-pdfs.sh
set -eu
cd "$(dirname "$0")"
CHROME="${CHROME:-/Applications/Google Chrome.app/Contents/MacOS/Google Chrome}"
for name in guia-completo manual-tecnico; do
  "$CHROME" --headless=new --disable-gpu --no-pdf-header-footer --run-all-compositor-stages-before-draw \
    --print-to-pdf="termpad-$name.pdf" "file://$(pwd)/src/$name.html" 2>/dev/null
  echo "ok: docs/termpad-$name.pdf"
done
