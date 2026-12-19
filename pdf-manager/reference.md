# Referência — pdf-manager

Carregado sob demanda. O `README.md` explica como instalar e usar; aqui ficam
os detalhes para quando algo precisa ser investigado.

## Comandos e opções

```
pdf.mjs imagem <img1> [img2...] -o saida.pdf [--natural] [--margem MM] [--dpi N]
     [--sobrescrever] [--exit-zero]
pdf.mjs mesclar <a.pdf> <b.pdf> [...] -o saida.pdf [--sobrescrever] [--exit-zero]
pdf.mjs listar <pasta> [--tudo | --imagens | --pdfs]
pdf.mjs ordenar <arq1> [arq2...]
pdf.mjs doctor
```

- `imagem`: uma página por imagem, na ordem. Sem `--natural`, página A4
  (`595,276 × 841,89 pt`); paisagem se a imagem exibida é mais larga que alta;
  imagem encaixada preservando proporção, centralizada, margem `--margem`
  (padrão 10 mm). Com `--natural`, página `px * 72 / dpi` (dpi padrão 72).
  `--dpi` sem `--natural` e `--margem` com `--natural` são erro de uso.
- `mesclar`: páginas de cada arquivo na ordem dos argumentos. Entradas
  repetidas são permitidas (viram páginas repetidas com objetos próprios).
- `listar`: arquivos regulares da pasta indicada (não entra em subpastas),
  caminhos absolutos, um por linha, já em ordem alfabética; pasta vazia ou
  sem correspondência imprime nada e sai 0. `--tudo` (padrão) lista todos;
  `--imagens` mantém JPEG/PNG reconhecidos pelos magic bytes; `--pdfs` mantém
  arquivos com `%PDF-` nos primeiros 1024 bytes (mesma regra do leitor). Só o
  cabeçalho de cada arquivo é lido (até 1024 bytes). Não aceita `-o`,
  `--natural`, `--dpi`, `--margem` nem `--sobrescrever`; filtros diferentes
  juntos (`--imagens --pdfs`) são erro de uso. Falha de leitura de um arquivo
  é `ERRO_IO` com o caminho, não é omitida em silêncio.
- `ordenar`: imprime os argumentos em ordem alfabética, um por linha, sem
  tocar em arquivos nem validar existência. Usa `Intl.Collator` pt-BR
  (`numeric: true`, `sensitivity: 'base'`) com desempate por code unit:
  caixa e acento não mudam a ordem principal, números são naturais (`2` antes
  de `10`) e o resultado não depende da ordem de leitura da pasta. Não aceita
  opções além de `--` (fim das opções) e `--exit-zero`.
- `-o/--saida` obrigatório em `imagem` e `mesclar`. Sem `--sobrescrever`,
  saída existente é recusada. Saída igual a qualquer entrada é sempre recusada.
  `--` encerra as opções.
- `--exit-zero` faz erro de entrada (código 1) sair 0; erro de uso/ambiente
  continua 3.

### Códigos de saída

| Código | Quando |
|---|---|
| 0 | PDF escrito e verificado (ou `doctor` OK) |
| 1 | `ErroPdf`: entrada inválida ou não suportada |
| 3 | `ErroUso`: argumentos, E/S, saída existente, verificação, ambiente |

### Códigos de erro

| Código | Origem | Significado |
|---|---|---|
| `FORMATO_NAO_SUPORTADO` | imagem | conteúdo não é JPEG nem PNG |
| `JPEG_INVALIDO` | imagem | SOI/SOF/segmento/EOI ausente ou malformado |
| `JPEG_NAO_SUPORTADO` | imagem | não tem 8 bits, não tem 1 ou 3 componentes, ou frame sem perda/aritmético |
| `JPEG_CMYK_NAO_SUPORTADO` | imagem | JPEG CMYK/YCCK (4 componentes) |
| `PNG_INVALIDO` | imagem | assinatura, CRC, chunk, IDAT ou tamanho inconsistente |
| `PNG_INTERLACADO_NAO_SUPORTADO` | imagem | PNG entrelaçado (Adam7) |
| `PNG_COR_NAO_SUPORTADA` | imagem | tipo de cor / bit depth fora da lista |
| `IMAGEM_SEM_PIXELS` | imagem | largura ou altura zero |
| `PDF_INVALIDO` | PDF | cabeçalho, xref, object stream, tokenizer, Length, offset, página, referência não resolvida, ciclo |
| `PDF_CRIPTOGRAFADO` | PDF | `/Encrypt` presente no trailer de qualquer revisão |
| `PDF_SEM_PAGINAS` | PDF | árvore de páginas vazia |
| `PDF_FILTRO_NAO_SUPORTADO` | PDF | filtro/preditor não suportado num stream que precisa ser decodificado (xref/ObjStm) |
| `USO` | CLI | argumento inválido ou combinação inválida |
| `ARQUIVO_NAO_ENCONTRADO` | CLI | entrada ausente ou não é arquivo |
| `DIRETORIO_NAO_ENCONTRADO` | CLI | diretório da saída não existe |
| `SAIDA_JA_EXISTE` | CLI | saída existe sem `--sobrescrever` |
| `SAIDA_IGUAL_ENTRADA` | CLI | saída aponta para uma entrada |
| `ERRO_IO` | CLI | falha ao ler/gravar/renomear |
| `VERIFICACAO_FALHOU` | CLI | saída gerada não passou no reparse |

## Imagem → PDF

### JPEG

- A partir de `FF D8` (SOI), anda pelos marcadores (pula segmentos pelo
  comprimento; dados de scan terminam no próximo marcador que não seja
  `FF 00` nem RST `D0..D7`). Frames aceitos: SOF0, SOF1, SOF2 (8 bits, 1 ou 3
  componentes). SOF3/5/6/7/9–11/13–15 e precisão ≠ 8 dão erro.
- Os bytes do SOI até o EOI são copiados literalmente com `/Filter
  /DCTDecode`; bytes depois do EOI são descartados.
- Exif em APP1 (`Exif\0\0`): lê a tag `0x0112` (Orientation, 1–8, IFD0,
  little/big endian). A orientação vira geometria; os pixels não mudam.
- Cor: 1 componente → `/DeviceGray`; 3 → `/DeviceRGB`.

### PNG

- Chunks com CRC verificado: `IHDR` primeiro, `PLTE`, `tRNS`, `IDAT` (vários
  concatenados), `IEND`. `IDAT` é inflado com limite do tamanho esperado.
- Tipos de cor: 0 cinza (1/2/4/8/16 bits), 2 RGB (8/16), 3 paleta
  (1/2/4/8), 4 cinza+alpha (8/16), 6 RGBA (8/16). 16 bits → guarda o byte alto.
- Filtros de linha 0–4 (None/Sub/Up/Average/Paeth), com `bpp =
  max(1, ceil(canais * bits / 8))`.
- Paleta expande para RGB; `tRNS` de paleta vira alpha por índice; `tRNS` de
  cinza/RGB vira transparência por cor. Alpha (4/6/tRNS) vira imagem
  `/DeviceGray` em `/SMask`; se todo alpha for 255, o SMask é omitido.
- Entrelaçado (Adam7) é recusado; gama/perfil ICC não são aplicados.

### Página e matriz de desenho

- Modo A4: orientação da página segue a imagem exibida (após EXIF); escala
  `contain` dentro da área útil (página − 2 × margem). Nunca recorta.
- Modo natural: página = imagem exibida em `px * 72 / dpi`.
- A imagem é desenhada com um `cm` que já inclui a orientação EXIF. Matrizes
  (quadrado unitário da imagem → quadrado unitário exibido, `x' = a·u + c·v +
  e`, `y' = b·u + d·v + f`):

  | Orientação | Matriz | Lados trocados? |
  |---|---|---|
  | 1 | `[1 0 0 1 0 0]` | não |
  | 2 | `[-1 0 0 1 1 0]` | não |
  | 3 | `[-1 0 0 -1 1 1]` | não |
  | 4 | `[1 0 0 -1 0 1]` | não |
  | 5 | `[0 -1 -1 0 1 1]` | sim |
  | 6 | `[0 -1 1 0 0 1]` | sim |
  | 7 | `[0 1 1 0 0 0]` | sim |
  | 8 | `[0 1 -1 0 1 0]` | sim |

- Conteúdo da página: `q <cm> cm /Im0 Do Q`.
- Objeto imagem: `/FlateDecode` (PNG, dados = pixels crus) ou `/DCTDecode`
  (JPEG, bytes originais), `/BitsPerComponent 8`.

## Leitura e mesclagem de PDF

### Estrutura lida

- Cabeçalho `%PDF-x.y` em até 1024 bytes do início; último `startxref`;
  cadeia `/Prev` (limite de 200 revisões e detecção de ciclo).
- Xref clássica (subseções; entradas `n`/`f`) e xref stream (`/Type /XRef`,
  `/W` de 3 campos com largura 0 usando o padrão 1, `/Index` com pares de
  início/quantidade, `/DecodeParms` com `/Predictor 10..15`, `/Columns`,
  `/Colors`, `/BitsPerComponent`). `/XRefStm` híbrido é lido e complementa a
  tabela.
- Revisão mais nova vence, inclusive entrada livre (tombstone): objeto
  apagado numa atualização não volta a existir.
- `/Encrypt` em qualquer trailer da cadeia → `PDF_CRIPTOGRAFADO`.
- Object streams (`/Type /ObjStm`): FlateDecode, `/N`, `/First`, pares
  `num offset`; cada objeto é lido no seu intervalo (sem ambiguidade entre
  valores vizinhos).
- Streams: `/Length` direto ou indireto (resolução com detecção de ciclo);
  o corte é pelo `/Length` e o código confere se o próximo token é
  `endstream`. Bytes binários nunca passam por string.
- Só decodifica FlateDecode (+ preditor PNG) para xref stream e object
  streams. Qualquer outro stream é copiado codificado; o filtro pode ser
  desconhecido (JPXDecode etc.) sem impedir a mesclagem.
- Árvore de páginas a partir de `/Root /Pages`: percorre `/Kids` em ordem,
  detecta ciclo/nó repetido, ignora `/Count` e recalcula; herda `/MediaBox`,
  `/CropBox`, `/Resources`, `/Rotate` e grava o valor efetivo em cada página.
  Exige `/MediaBox` válido em cada página.

### Cópia e saneamento

- Cópia transitiva a partir das páginas, com mapa `objeto antigo → novo` por
  documento; a referência nova é registrada antes de descer nos filhos
  (preserva compartilhamento e encerra ciclos). Números de objeto iguais em
  arquivos diferentes são objetos diferentes.
- As páginas de cada documento são pré-numeradas antes da cópia, então uma
  referência de volta para a página cai na página certa.
- Chaves retiradas da página: `Parent` (reapontada), `StructParents`, `B`
  (article beads), `AA` (ações adicionais), `Metadata`. `/Type` vira `/Page`.
- Anotações: mantidas sem chaves `A`, `AA`, `PA`, `Dest`, `Popup`, `IRT`,
  `Parent`, `P` (reapontada para a página nova), `StructParent`; removidas por
  subtipo: `Widget`, `Sig`, `Popup`, `FileAttachment`, `Sound`, `Movie`,
  `Screen`, `3D`, `RichMedia`, `Redact`. Aparência (`/AP`), conteúdo, retângulo
  e demais chaves visuais vão junto.
- Qualquer referência não resolvida é erro, não é descartada em silêncio.
- Saída: catálogo novo com `/Pages`, xref clássica, versão = maior entre 1.7
  e as versões de entrada, `/Info` fixo com `/Producer (pdf-manager)`. Sem
  datas, IDs ou nomes de arquivo. Verificação: a saída é relida com o próprio
  leitor e a contagem de páginas é conferida antes do rename.

### O que fica de fora

Catálogo antigo, sumário/bookmarks, anexos, formulários, assinaturas,
estrutura de tags, destinos nomeados, metadados do documento original. Links
ficam sem ação/destino. Se o PDF de entrada tinha criptografia, é recusado.

## Arquivos de apoio

- `scripts/pdf.mjs` — o CLI (`imagem`, `mesclar`, `listar`, `ordenar`,
  `doctor`).
- `scripts/lib/arquivos.mjs` — ordenação pt-BR e listagem por conteúdo.
- `scripts/lib/erros.mjs` — `ErroPdf` e `ErroUso` com código estável.
- `scripts/lib/png.mjs` — CRC32, filtros/preditor PNG e decodificação de PNG.
- `scripts/lib/imagem.mjs` — sniff, JPEG/Exif, PNG normalizado e geometria.
- `scripts/lib/escrita_pdf.mjs` — modelo de valores, serializador, xref
  clássica e `pdfDeImagens`.
- `scripts/lib/leitura_pdf.mjs` — lexer/parser, xref, object streams, árvore de
  páginas.
- `scripts/lib/mesclar.mjs` — cópia transitiva, saneamento e `mesclarPdfs`.
- `tests/fixtures/sintetico.mjs` — geradores de PNG/JPEG/PDF sintéticos.
