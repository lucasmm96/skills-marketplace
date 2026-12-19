---
name: pdf-manager
description: Converte imagens (JPEG/PNG) em PDF, mescla arquivos PDF e lista/ordena arquivos de uma pasta, com scripts determinísticos. Use quando o usuário pedir para transformar imagens em PDF, juntar/mesclar/empilhar PDFs ou listar e ordenar arquivos.
argument-hint: "imagem <imagens> -o saida.pdf | mesclar <pdfs> -o saida.pdf | listar <pasta> [--imagens|--pdfs] | ordenar <arquivos>"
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

# listar arquivos da pasta: caminhos absolutos, já em ordem alfabética
node "${CLAUDE_SKILL_DIR}/scripts/pdf.mjs" listar <pasta> [--tudo | --imagens | --pdfs]

# ordenar uma lista de arquivos: um por linha, ordem alfabética
node "${CLAUDE_SKILL_DIR}/scripts/pdf.mjs" ordenar <arq1> [arq2...]
```

## O que fazer

1. **Classifique o pedido.** Converter/transformar fotos, prints ou imagens em
   PDF → `imagem`. Juntar, unir, mesclar ou empilhar PDFs → `mesclar`.
   Listar arquivos de uma pasta → `listar`. Ordenar uma lista de nomes →
   `ordenar`.

2. **Use `listar` no lugar de `ls`/`dir`/globs.** Se o usuário apontou uma
   pasta, rode `listar` com o filtro que couber e use os caminhos impressos,
   na ordem em que vieram, direto no próximo comando. A saída é só a lista
   (um caminho absoluto por linha, já ordenado), pensada para poupar tokens:
   não precisa reescrevê-la na resposta ao usuário.

3. **Monte a lista de entradas na ordem que o usuário pediu.** Em `imagem`,
   passe todas as imagens que devem virar páginas do mesmo PDF; aceita só JPEG
   e PNG. Em `mesclar`, passe os PDFs na ordem final. Se o usuário deu nomes
   fora de ordem e pediu ordem alfabética, rode `ordenar` e use a saída.

4. **`-o ARQ` é obrigatório.** Se o usuário não disse onde salvar, escolha um
   nome ao lado das entradas (por exemplo `<nome>.pdf` para uma imagem,
   `mesclado.pdf` para várias) e diga qual foi o caminho na resposta. Nunca
   sobrescreva sem o usuário pedir: só use `--sobrescrever` quando ele mandar.

5. **Rode o comando** com Bash (ou PowerShell). Não use qpdf, python,
   ImageMagick nem outro utilitário; não leia, edite ou reescreva os arquivos
   por conta própria.

6. **Apresente a saída do script** (caminho criado, páginas, tamanho e
   `Verificado: OK`) e diga o que foi feito. Se o script falhar, mostre o
   `CÓDIGO: mensagem` exatamente como veio e não tente contornar.

## Opções úteis

| Opção | Comando | Para que serve |
|---|---|---|
| `--tudo` / `--imagens` / `--pdfs` | listar | Filtro por conteúdo: tudo (padrão), JPEG/PNG ou PDF (`%PDF-`) |
| `--natural` | imagem | Página do tamanho da imagem (1 px = 1 pt) em vez de A4 |
| `--dpi N` | imagem + `--natural` | Escala do modo natural (padrão 72) |
| `--margem MM` | imagem (A4) | Margem da página A4 (padrão 10 mm) |
| `--sobrescrever` | imagem, mesclar | Substitui uma saída existente (só com pedido do usuário) |
| `--exit-zero` | imagem, mesclar | Sai com 0 mesmo em erro de entrada |
| `doctor` | — | Diagnóstico e auto-teste |

## Limites que importam na resposta

- PDF criptografado é recusado (`PDF_CRIPTOGRAFADO`); não tente abrir senha.
- No modo A4 a página é retrato ou paisagem conforme a imagem exibida.
- `mesclar` preserva o conteúdo e os recursos das páginas, mas não sumário,
  anexos, formulários, assinaturas nem ações de links; anotações visuais ficam
  sem interatividade. Diga isso se o usuário esperar bookmarks ou formulários.
- `listar` olha só a pasta indicada (não entra em subpastas) e não escreve
  nada; `ordenar` só reordena os argumentos, não renomeia arquivos. O tipo vem
  do conteúdo, não da extensão: um `.txt` com JPEG aparece em `--imagens` e um
  `.png` de texto não aparece.
- A ordem alfabética é pt-BR: caixa e acento não mudam a comparação e números
  ficam em ordem natural (`Parcela 2` antes de `Parcela 10`).
- Nunca diga que um PDF foi criado se o script não terminou com código 0 e
  `Verificado: OK`.

Detalhes de formatos, estruturas de PDF e códigos estão em `reference.md`.
