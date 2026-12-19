---
name: pdf-manager
description: Converte imagens (JPEG/PNG) em PDF e mescla arquivos PDF, com scripts determinísticos. Use quando o usuário pedir para transformar imagens em PDF ou juntar/mesclar/empilhar PDFs.
argument-hint: "imagem <imagens> -o saida.pdf | mesclar <pdfs> -o saida.pdf"
disable-model-invocation: true
effort: low
allowed-tools: Read, Bash(node "${CLAUDE_SKILL_DIR}/scripts/pdf.mjs":*), PowerShell(node "${CLAUDE_SKILL_DIR}/scripts/pdf.mjs":*)
---

# pdf-manager

O script decide e faz o trabalho; você só monta o comando e relata o resultado.

```bash
# imagem (JPEG/PNG) → PDF, uma página por imagem na ordem dada
node "${CLAUDE_SKILL_DIR}/scripts/pdf.mjs" imagem <img1> [img2...] -o saida.pdf

# mesclar PDFs na ordem dada
node "${CLAUDE_SKILL_DIR}/scripts/pdf.mjs" mesclar <a.pdf> <b.pdf> [...] -o saida.pdf
```

## O que fazer

1. **Classifique o pedido.** Converter/transformar fotos, prints ou imagens em
   PDF → `imagem`. Juntar, unir, mesclar ou empilhar PDFs → `mesclar`.

2. **Monte a lista de entradas na ordem que o usuário pediu.** Em `imagem`,
   passe todas as imagens que devem virar páginas do mesmo PDF; aceita só JPEG
   e PNG. Em `mesclar`, passe os PDFs na ordem final.

3. **`-o ARQ` é obrigatório.** Se o usuário não disse onde salvar, escolha um
   nome ao lado das entradas (por exemplo `<nome>.pdf` para uma imagem,
   `mesclado.pdf` para várias) e diga qual foi o caminho na resposta. Nunca
   sobrescreva sem o usuário pedir: só use `--sobrescrever` quando ele mandar.

4. **Rode o comando** com Bash (ou PowerShell). Não use qpdf, python,
   ImageMagick nem outro utilitário; não leia, edite ou reescreva os arquivos
   por conta própria.

5. **Apresente a saída do script** (caminho criado, páginas, tamanho e
   `Verificado: OK`) e diga o que foi feito. Se o script falhar, mostre o
   `CÓDIGO: mensagem` exatamente como veio e não tente contornar.

## Opções úteis

| Opção | Comando | Para que serve |
|---|---|---|
| `--natural` | imagem | Página do tamanho da imagem (1 px = 1 pt) em vez de A4 |
| `--dpi N` | imagem + `--natural` | Escala do modo natural (padrão 72) |
| `--margem MM` | imagem (A4) | Margem da página A4 (padrão 10 mm) |
| `--sobrescrever` | ambos | Substitui uma saída existente (só com pedido do usuário) |
| `--exit-zero` | ambos | Sai com 0 mesmo em erro de entrada |
| `doctor` | — | Diagnóstico e auto-teste |

## Limites que importam na resposta

- PDF criptografado é recusado (`PDF_CRIPTOGRAFADO`); não tente abrir senha.
- No modo A4 a página é retrato ou paisagem conforme a imagem exibida.
- `mesclar` preserva o conteúdo e os recursos das páginas, mas não sumário,
  anexos, formulários, assinaturas nem ações de links; anotações visuais ficam
  sem interatividade. Diga isso se o usuário esperar bookmarks ou formulários.
- Nunca diga que um PDF foi criado se o script não terminou com código 0 e
  `Verificado: OK`.

Detalhes de formatos, estruturas de PDF e códigos estão em `reference.md`.
