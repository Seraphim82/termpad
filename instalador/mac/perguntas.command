#!/bin/bash
# Abre as perguntas do TermPad (aberto pelo TermPad.pkg; pode ser aberto de novo com dois cliques).
cd "$(dirname "$0")/../.." || exit 1
exec ./runtime/bin/node src/setup.ts
