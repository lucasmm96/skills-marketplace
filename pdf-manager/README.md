# pdf-manager

Utilitários de PDF com scripts determinísticos, sem dependências além do
Node.js:

1. **pasta → PDF** — junta numa saída só as imagens e os PDFs de uma pasta, em
   ordem alfabética e sem arquivos temporários. É o comando para "essa pasta
   inteira vira um PDF".
2. **imagem → PDF** — junta imagens JPEG e PNG num PDF, uma página por imagem,
   na ordem dos argumentos. Padrão A4 (retrato ou paisagem conforme a imagem,
   encaixada e centralizada) ou do tamanho natural da imagem.
3. **mesclar** — junta PDFs e imagens num só, na ordem dos argumentos.
4. **listar** — lista os arquivos de uma ou mais pastas (todos, só imagens ou
   só PDFs) em ordem alfabética, um caminho absoluto por linha, para montar o
   próximo comando sem gastar tokens com `ls`/`dir` nem ordenação no modelo.
   Com `--com-tipo`, cada linha diz se o arquivo é imagem, PDF ou outro.
5. **ordenar** — imprime uma lista de arquivos em ordem alfabética, um por
   linha, sem tocar nos arquivos.

O script decide; o modelo só monta o comando e relata. Toda a transformação é
feita por código: JPEG entra cru (sem recomprimir), PNG é decodificado em JS e
os PDFs são lidos/escritos em Node puro, com `node:zlib` como única biblioteca
externa — o próprio Node a traz.

## Requisitos

Node.js **18 ou mais novo**, só isso. Não precisa de qpdf, poppler, Ghostscript,
ImageMagick, Python nem rede. O mesmo comando funciona igual em Windows, Linux
e macOS.

```bash
node scripts/pdf.mjs doctor
```

Mostra o sistema, a versão do Node, o backend (nativo) e roda um auto-teste com
imagem→PDF e mesclagem em diretório temporário (apagado em seguida).

## Como instalar

Copie a pasta inteira para o diretório de skills:

```bash
cp -r pdf-manager ~/.claude/skills/
```

No Windows, `~/.claude/skills` é `C:\Users\<você>\.claude\skills`.

Para atualizar, **apague a pasta instalada e copie de novo** — symlink nativo
falha no Windows.

Ou, direto do marketplace deste repositório:

```
/plugin install lucasmm96 --marketplace lucasmm96/skills-marketplace
```

Instalado pelo marketplace, a invocação leva o prefixo do plugin:

```
/lucasmm96:pdf-manager imagem foto.jpg print.png -o documento.pdf
```

## Uso

```bash
# uma pasta inteira (imagens e/ou PDFs) → um único PDF, em ordem alfabética
node scripts/pdf.mjs pasta <pasta> -o saida.pdf

# imagens → PDF (A4, margem 10 mm)
node scripts/pdf.mjs imagem <img1> [img2...] -o saida.pdf

# imagens → PDF com a página do tamanho da imagem (1 px = 1 pt)
node scripts/pdf.mjs imagem <img1> [img2...] -o saida.pdf --natural

# modo natural com outra escala (96 dpi)
node scripts/pdf.mjs imagem <img1> [img2...] -o saida.pdf --natural --dpi 96

# PDFs e imagens → PDF, na ordem dos argumentos
node scripts/pdf.mjs mesclar <a.pdf> <foto.jpg> <b.pdf> [...] -o saida.pdf

# listar arquivos de uma ou mais pastas (todos, só imagens ou só PDFs), já ordenados
node scripts/pdf.mjs listar <pasta> [outra pasta...] [--tudo | --imagens | --pdfs]

# o mesmo, dizendo o tipo de cada arquivo: IMG, PDF ou OUTRO
node scripts/pdf.mjs listar <pasta> --com-tipo

# ordenar uma lista de arquivos (um por linha)
node scripts/pdf.mjs ordenar <arq1> [arq2...]

# diagnóstico e auto-teste
node scripts/pdf.mjs doctor
```

Opções:

| Opção | Para que serve |
|---|---|
| `-o`, `--saida ARQ` | Caminho de saída (obrigatório em `imagem`, `mesclar` e `pasta`) |
| `--tudo` / `--imagens` / `--pdfs` | Filtro de `listar`: todos (padrão), imagens ou PDFs, pelo conteúdo |
| `--com-tipo` | `listar`: antecede cada caminho com `IMG`, `PDF` ou `OUTRO` |
| `--ignorar-outros` | `pasta`: deixa de fora o que não é imagem nem PDF (e lista o que ficou de fora) |
| `--natural` | Página do tamanho da imagem em pontos (1 px = 1 pt) |
| `--dpi N` | Escala no modo natural (padrão 72); exige `--natural` |
| `--margem MM` | Margem da página A4 em mm (padrão 10); sem `--natural` |
| `--sobrescrever` | Substitui a saída se ela já existir (sem isso, recusa) |
| `--exit-zero` | Sai com 0 mesmo em entrada inválida/não suportada |
| `-h`, `--help` | Mostra a ajuda |

`--natural`, `--dpi` e `--margem` definem a página criada a partir de uma
imagem. Em `mesclar` e `pasta` valem só para as imagens (as páginas dos PDFs
de entrada não mudam) e dão erro de uso quando não há nenhuma imagem.

### Pasta → PDF único

`pasta` junta numa saída só os arquivos regulares da pasta indicada, sem
entrar em subpastas e em ordem alfabética: cada imagem (JPEG/PNG) vira uma
página e cada PDF entra com todas as suas páginas, intercalados pelo nome do
arquivo original. Não cria intermediários — a imagem vira página em memória —,
não altera a pasta de origem e termina com `Verificado: OK`.

- O tipo vem do conteúdo, não da extensão. Arquivo que não é imagem nem PDF é
  erro `ARQUIVO_NAO_SUPORTADO`, com a lista completa; com `--ignorar-outros`
  esses arquivos ficam de fora e aparecem no relatório.
- A saída pode ficar fora da pasta, ou num nome que ainda não existe dentro
  dela. Um arquivo que já existe na pasta conta como entrada e nunca é
  sobrescrito.
- Se a pasta tiver subpastas, o comando avisa em stderr que elas não entraram.
- Várias pastas independentes: uma chamada por pasta, cada uma com a sua
  saída.

`mesclar` aceita as mesmas imagens, mas segue a ordem dos argumentos: use
quando a ordem não for a alfabética ou quando a lista não for a pasta inteira.

### Listar e ordenar

`listar` imprime um caminho absoluto por linha, em ordem alfabética; pasta
vazia ou sem correspondência imprime nada e sai 0. O filtro olha o conteúdo,
não a extensão: `--imagens` aceita JPEG/PNG reconhecidos pelos magic bytes (os
mesmos que `imagem` aceita) e `--pdfs` aceita arquivos com cabeçalho `%PDF-`
nos primeiros 1024 bytes (a mesma regra do leitor) que não começam com
assinatura de imagem. A pasta é lida sem entrar em subpastas e só o cabeçalho
de cada arquivo é aberto. `listar` não recebe `-o`; `--tudo`, `--imagens` e
`--pdfs` são exclusivos entre si.

Com `--com-tipo`, cada linha ganha o tipo na frente: `IMG`, `PDF` ou `OUTRO`
(que não é imagem nem PDF). É a mesma classificação que `mesclar` e `pasta`
usam, então o que aparece como `IMG` ou `PDF` é o que eles aceitam. Com mais
de uma pasta, cada grupo vem sob um cabeçalho `## <pasta>`. Quando a pasta tem
subpastas, sai em stderr o aviso `Aviso: N subpastas ignoradas em <pasta> …`;
a saída padrão não muda.

`ordenar` imprime os argumentos recebidos em ordem alfabética, um por linha,
sem tocar em arquivos nem validar existência. A ordem é pt-BR (via
`Intl.Collator`): caixa e acento não alteram a comparação principal, números
ficam em ordem natural (`Parcela 2` antes de `Parcela 10`) e o empate é
desfeito por code unit.

Regras de segurança:

- A saída nunca pode ser uma das entradas, nem com `--sobrescrever`. Em
  `pasta`, todos os arquivos da pasta de origem contam como entradas.
- Sem `--sobrescrever`, uma saída existente é recusada e fica intacta.
- A gravação é atômica: arquivo temporário no diretório de destino, rename só
  depois de reabrir e verificar a saída; temporário apagado em erro.
- A saída é determinística: mesma entrada + mesmos argumentos + mesmo runtime
  do Node → os mesmos bytes no PDF (sem datas, sem aleatoriedade, ordem fixa).
  O zlib embutido no Node pode mudar entre versões do Node, então bytes
  idênticos valem para o mesmo runtime.

### Códigos de saída

| Código | Significado |
|---|---|
| 0 | PDF criado e verificado |
| 1 | entrada inválida ou não suportada (formato, PDF criptografado, PDF corrompido) |
| 3 | erro de uso ou ambiente (argumentos, arquivo não encontrado, saída existente, E/S, verificação) |

Erros saem em stderr com código estável: `PDF_CRIPTOGRAFADO: segredo.pdf está
protegido/criptografado...`.

### Saída

Poucas linhas, com o que foi verificado:

```
PDF criado: C:\...\documento.pdf
Páginas: 2
  1. foto.jpg — JPEG 4032×3024 — A4 paisagem
  2. print.png — PNG 1280×720 — A4 paisagem
Tamanho: 1,8 MB · Verificado: OK
```

```
PDF criado: C:\...\unido.pdf
Páginas: 7 (2 + 1 + 4)
  1. a.pdf — 2 páginas
  2. b.pdf — 1 página
  3. c.pdf — 4 páginas
Tamanho: 480 KB · Verificado: OK
```

```
PDF criado: C:\...\pasta.pdf
Pasta: C:\...\documentos · Arquivos: 3 (1 PDF + 2 imagens)
Páginas: 4 (1 + 2 + 1)
  1. foto.jpg — JPEG 4032×3024 — A4 paisagem
  2. relatorio.pdf — 2 páginas
  3. print.png — PNG 1280×720 — A4 paisagem
Ignorados (não são imagem nem PDF): nota.txt
Tamanho: 1,8 MB · Verificado: OK
```

A linha `Ignorados …` só aparece com `--ignorar-outros`.

## Formatos de imagem

- **JPEG** — 8 bits, 1 componente (cinza) ou 3 (RGB); baseline, estendido ou
  progressivo. Os bytes originais entram com `/DCTDecode`, sem recomprimir.
  A orientação EXIF (1–8) é aplicada na geometria da página. CMYK/YCCK, 12
  bits, sem perda/aritmético são recusados.
- **PNG** — não entrelaçado; tipos de cor 0 (cinza), 2 (RGB), 3 (paleta), 4
  (cinza+alpha), 6 (RGBA); bit depths 1/2/4/8 e 16 (guardado o byte alto);
  todos os filtros de linha; `tRNS` de paleta e por cor. Alpha vira `/SMask`
  (omitido se todo opaco). O PNG é recompactado com zlib (por isso o PDF pode
  ficar maior que o PNG original). Entrelaçado (Adam7) e CRC incorreto são
  recusados. Gama/ICC são ignorados.
- O formato é identificado pelo conteúdo (magic bytes), não pela extensão.

## PDFs na mesclagem

O leitor cobre o que aparece em PDFs reais:

- xref clássica e xref stream (PDF 1.5+), cadeia `/Prev` (atualizações
  incrementais), `/XRefStm` híbrido;
- object streams (`/ObjStm`), preditores PNG (`/Predictor 10..15`),
  `/Length` indireto;
- árvore de páginas com herança de `/MediaBox`, `/CropBox`, `/Resources` e
  `/Rotate` materializada em cada página;
- streams desconhecidos são copiados ainda codificados — só xref stream e
  object streams precisam de FlateDecode.

É recusado: PDF criptografado (inclusive com senha vazia), xref/offset/Length
incorreto, estrutura sem xref válida (não tenta reparar), filtro não suportado
onde a decodificação é necessária.

A saída é um PDF 1.7 (ou a versão da entrada, se maior) com xref clássica,
objetos achatados e sem metadados de data.

O que **não** é preservado na mesclagem: catálogo antigo, sumário/bookmarks,
anexos, formulários (AcroForm), assinaturas, marcação/estrutura de tags,
destinos nomeados e metadados de documento. Anotações visuais (notas, marcas,
estampas etc.) são mantidas com aparência, mas sem ações/destinos; widgets de
formulário, assinaturas, anexos, mídia e popups são removidos. Links perdem
ação e destino. Conteúdo, fontes, imagens, recursos e aparências vão junto.

Detalhes de estruturas, códigos de erro e mapa dos arquivos estão em
[`reference.md`](./reference.md).

## Privacidade

- O script **só lê** os arquivos de entrada e **só escreve** o caminho de
  saída (mais um temporário no mesmo diretório, apagado em seguida). `mesclar`
  e `pasta` não criam arquivos intermediários: a imagem vira página em memória.
  `listar` e `ordenar` não escrevem nada; `listar` abre só os primeiros 1024
  bytes de cada arquivo.
- Não acessa a rede, não guarda cache, não grava nomes de arquivo nem data
  dentro do PDF.
- A saída nunca pode apontar para uma entrada.

Este repositório é possivelmente público, então **nenhum dado real mora aqui**.
As fixtures dos testes são sintéticas, geradas em código (PNG, JPEG e PDFs
montados byte a byte). A guarda `tests/sem_pii.test.mjs` falha se algum arquivo
passar a conter CPF, CNPJ, código de barras de banco real, e-mail ou caminho de
máquina de alguém.

## Testes

```bash
node --test
```

Cobrem: decodificação PNG (todos os filtros, tipos de cor, alpha e tRNS),
marcadores e EXIF de JPEG, geometria A4/natural e as oito orientações,
serialização e xref, leitor PDF (classico, xref stream, object streams,
`/Prev`, tombstone, criptografia, erros), mesclagem (ordem, colisão de números
entre documentos, herança, anotações, filtros desconhecidos, determinismo) e
mesclagem de PDFs com imagens (página igual à do `imagem`), `pasta` (ordem
intercalada, três pastas com uma chamada cada, arquivos não reconhecidos,
saída dentro da pasta, subpastas), classificação por conteúdo, listagem
(`--com-tipo`, várias pastas) e ordenação pt-BR (caixa, acento, números
naturais, empate de nome-base, subpastas ignoradas), o CLI (códigos de saída,
sobrescrita, atomicidade, caminhos com espaço/acento), o `doctor` e a guarda
anti-PII.

Nenhum teste depende de rede, ferramenta externa ou documento real.

## Limites conhecidos

- **Tudo em memória**: arquivos muito grandes (centenas de MB de PDF ou
  imagens com muitos megapixels) podem estourar a memória; não há streaming.
- **Sem reparo de PDF**: um PDF com xref/offset errado é recusado, não
  reconstruído.
- **Sem criptografia**: PDF protegido por senha (mesmo vazia) é recusado.
- **Sem imagens além de JPEG/PNG**: BMP, GIF, TIFF, WebP, HEIC dão
  `FORMATO_NAO_SUPORTADO` no `imagem`. No `pasta` são recusados como "não é
  imagem nem PDF"; no `mesclar` são lidos como PDF e falham com
  `PDF_INVALIDO`.
- **`pasta` é a pasta inteira ou nada**: não entra em subpastas, não tem
  filtro (para escolher arquivos, use `listar` e `mesclar`) e recusa o que não
  é imagem nem PDF, a menos que se use `--ignorar-outros`.
- **PNG entrelaçado** (Adam7) e **JPEG CMYK** não são suportados.
- **Sem preservação de formulários/bookmarks/anexos/assinaturas** na mescla.
- **Saída A4**: sem `--natural` a imagem é encaixada na página, nunca
  ampliada além dela; não há opção de recorte/cover.
