#!/bin/sh
# Gera os PDFs de docs/ a partir de docs/src/*.html com o Chrome headless,
# atualizando automaticamente a contagem de testes e suítes a partir de `npm test`.
# Uso: sh docs/build-pdfs.sh
set -eu
cd "$(dirname "$0")"
ROOT="$(cd .. && pwd)"
CHROME="${CHROME:-/Applications/Google Chrome.app/Contents/MacOS/Google Chrome}"

# Conta suítes e testes reais via Node e sincroniza nos HTMLs antes de gerar os PDFs.
NODE_BIN="${NODE_BIN:-$(command -v node || echo /opt/homebrew/bin/node)}"
"$NODE_BIN" -e '
  const { execFileSync } = require("node:child_process");
  const { readdirSync, readFileSync, writeFileSync } = require("node:fs");
  const { join } = require("node:path");
  const root = process.argv[1];
  const suites = readdirSync(join(root, "test")).filter((f) => f.endsWith(".test.ts")).length;
  const out = execFileSync(process.execPath, ["--test", ...readdirSync(join(root, "test")).filter((f) => f.endsWith(".test.ts")).map((f) => join(root, "test", f))], { cwd: root, encoding: "utf8", env: { ...process.env, TERMPAD_BUILDING_PDFS: "1" } });
  const m = out.match(/tests\s+(\d+)/);
  if (!m) { console.error("Não foi possível detectar contagem de testes"); process.exit(1); }
  const count = m[1];
  for (const name of ["guia-completo.html", "manual-tecnico.html", "guia-completo.en.html", "manual-tecnico.en.html"]) {
    const file = join(root, "docs", "src", name);
    let html = readFileSync(file, "utf8");
    html = html
      .replace(/\b\d+\s*\/\s*\d+(?=\s*(?:testes|Verdes|tests|Green|<\/div>))/g, (match) => match.includes(" / ") ? `${count} / ${count}` : `${count}/${count}`)
      .replace(/\b\d+(?=\s+Testes\b)/g, count)
      .replace(/\b\d+(?=\s+testes\b)/g, count)
      .replace(/\b\d+(?=\s+(?:Automated )?[Tt]ests\b)/g, count)
      .replace(/\b\d+(?=\s+suítes(?=\s))/g, String(suites))
      .replace(/\b\d+(?=\s+suites\b)/g, String(suites));
    writeFileSync(file, html);
  }
  console.log(`sincronizado: ${suites} suítes · ${count} testes`);
' "$ROOT"

for name in guia-completo manual-tecnico guia-completo.en manual-tecnico.en; do
  "$CHROME" --headless=new --disable-gpu --no-pdf-header-footer --run-all-compositor-stages-before-draw \
    --print-to-pdf="termpad-$name.pdf" "file://$(pwd)/src/$name.html" 2>/dev/null
  echo "ok: docs/termpad-$name.pdf"
done
