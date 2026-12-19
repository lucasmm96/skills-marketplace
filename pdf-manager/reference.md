# Referência — pdf-manager

Carregado sob demanda. O `README.md` explica como instalar e usar; aqui ficam
os detalhes para quando algo precisa ser investigado.

## Comandos e opções

```
pdf.mjs imagem <img1> [img2...] -o saida.pdf [--natural] [--margem MM] [--dpi N]
     [--sobrescrever] [--exit-zero]
pdf.mjs mesclar <a.pdf> <img.jpg> [...] -o saida.pdf [--natural] [--margem MM] [--dpi N]
     [--sobrescrever] [--exit-zero]
pdf.mjs pasta <pasta> -o saida.pdf [--ignorar-outros] [--natural] [--margem MM] [--dpi N]
     [--sobrescrever] [--exit-zero]
pdf.mjs listar <pasta> [outra pasta...] [--tudo | --imagens | --pdfs] [--com-tipo]
pdf.mjs ordenar <arq1> [arq2...]
pdf.mjs doctor
```

- `imagem`: uma página por imagem, na ordem. Sem `--natural`, página A4
  (`595,276 × 841,89 pt`); paisagem se a imagem exibida é mais larga que alta;
  imagem encaixada preservando proporção, centralizada, margem `--margem`
  (padrão 10 mm). Com `--natural`, página `px * 72 / dpi` (dpi padrão 72).
  `--dpi` sem `--natural` e `--margem` com `--natural` são erro de uso.
- `mesclar`: páginas de cada entrada na ordem dos argumentos. Entrada com
  assinatura de JPEG/PNG vira uma página, com as mesmas regras do `imagem`, em
  memória (nenhum temporário); o resto é lido como PDF. Por isso entradas só de
  PDF se comportam exatamente como antes, inclusive nos erros: o que não tem
  assinatura de imagem continua sendo tratado como PDF. Entradas
  repetidas são permitidas (viram páginas repetidas com objetos próprios).
  `--natural`, `--dpi` e `--margem` valem só para as imagens e são erro de uso
  quando nenhuma entrada é imagem.
- `pasta`: um PDF só com os arquivos regulares da pasta indicada (não entra em
  subpastas), em ordem alfabética, intercalando imagens e PDFs pelo nome do
  arquivo original. Imagem vira uma página (regras do `imagem`); PDF contribui
  com todas as suas páginas, na ordem em que já estão. Arquivo que não é imagem
  nem PDF é erro `ARQUIVO_NAO_SUPORTADO` com a lista completa; com
  `--ignorar-outros` ele fica de fora e é listado na saída. Pasta sem nada
  aproveitável é erro de uso. `--natural`, `--dpi` e `--margem` valem só para as
  imagens. Toda a pasta conta como entrada: saída que já existe dentro da
  pasta é `SAIDA_IGUAL_ENTRADA`, mesmo com `--sobrescrever` — salve fora da
  pasta, ou num nome que ainda não existe dentro dela. Se houver subpastas, um
  aviso vai para stderr (a saída padrão não muda). Ver "Pasta → PDF único".
- `listar`: arquivos regulares das pastas indicadas (não entra em subpastas),
  caminhos absolutos, um por linha, já em ordem alfabética; pasta vazia ou
  sem correspondência imprime nada e sai 0. `--tudo` (padrão) lista todos;
  `--imagens` mantém os de tipo `IMG` e `--pdfs` os de tipo `PDF` (ver
  "Classificação por conteúdo"). Só o cabeçalho de cada arquivo é lido (até
  1024 bytes). Não aceita `-o`, `--natural`, `--dpi`, `--margem`,
  `--sobrescrever` nem `--ignorar-outros`; filtros diferentes juntos
  (`--imagens --pdfs`) são erro de uso. Falha de leitura de um arquivo
  é `ERRO_IO` com o caminho, não é omitida em silêncio.
  - `--com-tipo` põe o tipo antes de cada caminho: `IMG <caminho>`,
    `PDF <caminho>`, `OUTRO <caminho>`. A listagem padrão continua sendo só a
    lista de caminhos; `--com-tipo` acrescenta o tipo e nada mais.
  - Com mais de uma pasta, cada grupo vem sob o cabeçalho `## <pasta>` (inclusive
    pasta vazia); com uma pasta só não há cabeçalho e a saída é a de sempre.
  - Se a pasta tem subpastas, sai em stderr uma linha `Aviso: N subpastas
    ignoradas em <pasta> (o comando não entra em subpastas): <nomes>` (até 20
    nomes; o resto é resumido em `… e mais N`). O stdout não muda.
- `ordenar`: imprime os argumentos em ordem alfabética, um por linha, sem
  tocar em arquivos nem validar existência. Usa `Intl.Collator` pt-BR
  (`numeric: true`, `sensitivity: 'base'`) com desempate por code unit:
  caixa e acento não mudam a ordem principal, números são naturais (`2` antes
  de `10`) e o resultado não depende da ordem de leitura da pasta. Não aceita
  opções além de `--` (fim das opções) e `--exit-zero`.
- `-o/--saida` obrigatório em `imagem`, `mesclar` e `pasta`. Sem
  `--sobrescrever`, saída existente é recusada. Saída igual a qualquer entrada
  é sempre recusada. `--` encerra as opções.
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
| `ARQUIVO_NAO_SUPORTADO` | pasta | arquivo da pasta não é imagem (JPEG/PNG) nem PDF; a mensagem lista todos, com a dica de usar `--ignorar-outros` |

Em `mesclar` e `pasta`, um erro de conteúdo vem com o nome do arquivo de origem
(`PDF_INVALIDO: quebrado.pdf: …`, `PNG_INVALIDO: quebrada.png: …`). Os códigos
de imagem (`JPEG_*`, `PNG_*`) também aparecem ali quando uma entrada com
assinatura de imagem tem o corpo inválido; isso é erro, nunca é tratado como
`OUTRO`.

## Classificação por conteúdo

`listar --com-tipo`, os filtros do `listar`, `mesclar` e `pasta` usam a mesma
regra (`classificarConteudo`), aplicada só no começo do arquivo (até 1024
bytes). A extensão nunca decide.

| Tipo | Regra | Quem aceita |
|---|---|---|
| `IMG` | assinatura de JPEG (`FF D8 FF`) ou de PNG no primeiro byte | `imagem`, `mesclar`, `pasta` |
| `PDF` | `%PDF-` nos primeiros 1024 bytes, sem assinatura de imagem antes | `mesclar`, `pasta` |
| `OUTRO` | nenhum dos dois | ninguém; `pasta` só dispensa com `--ignorar-outros` |

- A assinatura de imagem vale mais que o cabeçalho de PDF: um arquivo que começa
  como JPEG ou PNG é imagem mesmo que traga `%PDF-` em seguida. Assim o que
  `--imagens` lista é exatamente o que `imagem` aceita, e o que `--pdfs` lista
  é exatamente o que `mesclar` e `pasta` leem como PDF.
- O tipo diz o que o arquivo **parece**. O conteúdo só é validado quando
  `imagem`, `mesclar` ou `pasta` abrem o arquivo de verdade.
- `listar` sem `--com-tipo` e com o filtro padrão não abre nenhum arquivo.

## Ordem alfabética

A chave é o **nome do arquivo original, com a extensão**, comparada com
`Intl.Collator` pt-BR (`numeric: true`, `sensitivity: 'base'`) e desempate por
code unit. Na prática, numa pasta:

- caixa e acento não mudam a ordem principal e números são naturais
  (`Parcela 2` antes de `Parcela 10`);
- quando o nome-base é o mesmo, a extensão decide pela ordem alfabética:
  `nota.jpg` < `nota.pdf` < `nota.png`;
- nomes que só diferem em caixa (`foto.JPG` e `foto.jpg`) empatam e são
  desempatados por code unit (maiúsculas antes).

A comparação é feita sobre o caminho absoluto, mas como os arquivos de uma
pasta dividem o mesmo diretório o resultado equivale a ordenar pelos nomes.

## Pasta → PDF único

O comando `pasta` segue estes passos, parando no primeiro erro:

1. **Valida os argumentos**: uma pasta só, `-o` obrigatório, opções de imagem
   coerentes (`--dpi` exige `--natural`; `--margem` não vale com `--natural`).
   Não aceita filtros (`--tudo`/`--imagens`/`--pdfs`) nem `--com-tipo`.
2. **Lista e classifica** os arquivos regulares da pasta pelo conteúdo, em ordem
   alfabética. Subpastas ficam de fora e geram o aviso em stderr.
3. **Valida a saída**: diretório existe, saída não existe (ou `--sobrescrever`),
   saída não é nenhum arquivo da pasta.
4. **Recusa o que não é imagem nem PDF** (`ARQUIVO_NAO_SUPORTADO`), a menos que
   se use `--ignorar-outros`. Se não sobrar nada, é erro de uso.
5. **Lê, converte e mescla**: cada imagem vira uma página em memória e entra na
   mesma mesclagem dos PDFs, na ordem alfabética total.
6. **Verifica e grava**: relê a saída, confere a contagem de páginas e grava por
   rename atômico. O relatório usa os nomes dos arquivos originais.

Não há intermediários: o único temporário é o da própria gravação, no diretório
da saída, apagado em seguida. O relatório tem uma linha por arquivo, na ordem
em que viraram páginas, e — com `--ignorar-outros` — a lista dos dispensados.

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

### Imagens na mesclagem

Em `mesclar` e `pasta`, uma entrada com assinatura de JPEG/PNG vira um PDF de
uma página **em memória**, montado por `pdfDeImagens` com as mesmas opções de
geometria do comando `imagem`, e entra na mesclagem como qualquer outro
documento. A página resultante é a que `imagem` criaria — mesma caixa, mesmo
conteúdo de desenho, mesmo XObject e `/SMask` —, só com os números de objeto
renumerados. Nenhum arquivo intermediário é escrito.

### O que fica de fora

Catálogo antigo, sumário/bookmarks, anexos, formulários, assinaturas,
estrutura de tags, destinos nomeados, metadados do documento original. Links
ficam sem ação/destino. Se o PDF de entrada tinha criptografia, é recusado.

## Arquivos de apoio

- `scripts/pdf.mjs` — o CLI (`imagem`, `mesclar`, `pasta`, `listar`,
  `ordenar`, `doctor`).
- `scripts/lib/arquivos.mjs` — ordenação pt-BR, classificação por conteúdo
  (`classificarConteudo`) e listagem de pasta (`inspecionarPasta`,
  `listarArquivos`).
- `scripts/lib/erros.mjs` — `ErroPdf` e `ErroUso` com código estável.
- `scripts/lib/png.mjs` — CRC32, filtros/preditor PNG e decodificação de PNG.
- `scripts/lib/imagem.mjs` — sniff, JPEG/Exif, PNG normalizado e geometria.
- `scripts/lib/escrita_pdf.mjs` — modelo de valores, serializador, xref
  clássica e `pdfDeImagens`.
- `scripts/lib/leitura_pdf.mjs` — lexer/parser, xref, object streams, árvore de
  páginas.
- `scripts/lib/mesclar.mjs` — cópia transitiva, saneamento, `mesclarPdfs` e
  `juntarPdfsEImagens` (PDFs com imagens, sem temporários).
- `tests/fixtures/sintetico.mjs` — geradores de PNG/JPEG/PDF sintéticos.
