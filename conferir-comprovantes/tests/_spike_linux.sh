#!/usr/bin/env bash
# Spike de paridade do backend unix. Roda dentro de um container Linux:
#
#   docker run --rm \
#     -v "/caminho/dos/dados:/dados:ro" \
#     -v "/caminho/do/repo:/skill:ro" \
#     node:20-bookworm bash /skill/conferir-comprovantes/tests/_spike_linux.sh
#
# Não é um teste automatizado: serve para medir o tesseract contra o backend do
# Windows, que é o que decide se o Linux sai de "experimental".
set -e

export DEBIAN_FRONTEND=noninteractive
apt-get update -qq
apt-get install -y -qq poppler-utils tesseract-ocr tesseract-ocr-por >/dev/null

echo "=== ferramentas ==="
pdftotext -v 2>&1 | head -1
tesseract --version 2>&1 | head -1
echo -n "idiomas: "
tesseract --list-langs 2>&1 | tail -n +2 | tr '\n' ' '
echo
node --version

echo
echo "=== doctor ==="
node /skill/conferir-comprovantes/scripts/conferir.mjs doctor

echo
echo "=== check (backend unix, pool 4) ==="
inicio=$(date +%s)
node /skill/conferir-comprovantes/scripts/conferir.mjs check /dados --backend unix --exit-zero
fim=$(date +%s)
echo "tempo total: $((fim - inicio)) s"
