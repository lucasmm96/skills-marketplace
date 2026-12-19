---
name: pdf-manager
description: Converte imagens (JPEG/PNG) em PDF, mescla PDFs e imagens, junta uma pasta inteira (imagens e PDFs em ordem alfabética) num PDF único e lista/ordena arquivos, com scripts determinísticos. Use quando o usuário pedir para transformar imagens em PDF, juntar/mesclar/empilhar PDFs ou imagens, ou listar e ordenar arquivos.
argument-hint: "pasta <pasta> -o saida.pdf | imagem <imagens> -o saida.pdf | mesclar <pdfs e imagens> -o saida.pdf | listar <pasta> [--com-tipo] | ordenar <arquivos>"
disable-model-invocation: true
effort: low
allowed-tools: Read, Bash(node "${CLAUDE_SKILL_DIR}/scripts/pdf.mjs":*), PowerShell(node "${CLAUDE_SKILL_DIR}/scripts/pdf.mjs":*)
---

# pdf-manager

O script decide e faz o trabalho; você só monta o comando e relata o resultado.
**Um PDF final = uma chamada.** Nunca converta imagem por imagem, nem crie
arquivos intermediários: `pasta` e `mesclar` já aceitam imagens junto com PDFs.

```bash
# pasta (imagens e/ou PDFs) → um único PDF em ordem alfabética, sem temporários
node "${CLAUDE_SKILL_DIR}/scripts/pdf.mjs" pasta <pasta> -o saida.pdf

# imagens (JPEG/PNG) → PDF, uma página por imagem, na ordem dada
node "${CLAUDE_SKILL_DIR}/scripts/pdf.mjs" imagem <img1> [img2...] -o saida.pdf

# PDFs e imagens → um PDF, na ordem dada
node "${CLAUDE_SKILL_DIR}/scripts/pdf.mjs" mesclar <a.pdf> <b.jpg> [...] -o saida.pdf

# listar arquivos de pastas: caminhos absolutos em ordem alfabética
# (--com-tipo: cada linha começa com IMG, PDF ou OUTRO)
node "${CLAUDE_SKILL_DIR}/scripts/pdf.mjs" listar <pasta> [outra pasta...] [--tudo | --imagens | --pdfs] [--com-tipo]

# ordenar uma lista de arquivos: um por linha, ordem alfabética
node "${CLAUDE_SKILL_DIR}/scripts/pdf.mjs" ordenar <arq1> [arq2...]
```

## Qual comando usar

| Pedido | Comando |
|---|---|
| "Junte essa pasta num PDF" (imagens e/ou PDFs, ordem alfabética) | `pasta <pasta> -o saida.pdf` — não precisa listar antes |
| Imagens indicadas uma a uma | `imagem <imagens...> -o saida.pdf` — todas na mesma chamada |
| PDFs e imagens indicados, numa ordem específica | `mesclar <arquivos...> -o saida.pdf` — imagens entram direto |
| Saber o que há numa pasta | `listar <pasta> --com-tipo` |
| Ordenar nomes | `ordenar <arquivos...>` |

## Como rodar

1. **`-o ARQ` é obrigatório.** Se o usuário não disse onde salvar, escolha um
   nome ao lado das entradas (por exemplo `<nome>.pdf`) e diga o caminho na
   resposta. Em `pasta`, salve fora da pasta de origem: arquivo que já existe
   ali conta como entrada e é recusado.

2. **Uma chamada por PDF final**, com caminhos absolutos nos argumentos, sem
   `cd`, sem encadear (`&&`, `;`) e sem redirecionar a saída. Comece o comando
   exatamente por `node "<diretório deste skill>/scripts/pdf.mjs"`. No Windows,
   escreva esse diretório com barras normais (`/`), trocando as barras
   invertidas: o Node aceita, e é essa forma que a regra de permissão
   reconhece (ver "Permissões").

3. **Em sequência, não em paralelo.** Chamadas de pastas diferentes rodando ao
   mesmo tempo misturam as saídas e obrigam a repetir. Para várias pastas, uma
   chamada `pasta` por pasta, na ordem.

4. **Apresente a saída do script**: caminho criado, páginas, tamanho e
   `Verificado: OK`. Linhas de aviso (`Aviso: …`) também devem chegar ao
   usuário. Resuma a lista de páginas em vez de copiá-la inteira.

5. **Se o script falhar**, mostre o `CÓDIGO: mensagem` como veio e siga
   "Erros: o que fazer".

## Receitas

### Pasta mista → PDF único

```bash
# 1 chamada: imagens e PDFs da pasta, em ordem alfabética
node "${CLAUDE_SKILL_DIR}/scripts/pdf.mjs" pasta "<pasta>" -o "<saida.pdf>"
```

- Não rode `listar` antes: `pasta` já lista, ordena e avisa o que não serve.
- Só imagens na pasta? `pasta` resolve do mesmo jeito.
- Se a pasta tiver arquivo que não é imagem nem PDF, o comando falha com
  `ARQUIVO_NAO_SUPORTADO` e lista quais são. Repita uma única vez com
  `--ignorar-outros`, depois de decidir que eles podem ficar de fora (ver
  "Erros: o que fazer").
- Não monte com `imagem` + `mesclar`: use `imagem` apenas quando a entrada for
  só imagem e você já tiver os caminhos.

### Ordem escolhida à mão

O usuário deu uma ordem que não é a alfabética, ou escolheu alguns arquivos:
rode `listar <pasta> --com-tipo` uma vez e passe os caminhos, na ordem pedida,
para `mesclar`. Imagens entram direto.

### Várias pastas → um PDF por pasta

Uma chamada `pasta` por pasta, em sequência, cada uma com a sua saída. Se o
usuário não der nomes, use `<nome da pasta>.pdf`. Se as pastas ainda não forem
conhecidas, `listar <pasta-pai>` mostra os arquivos dela e avisa, em stderr,
quais subpastas existem.

## Erros: o que fazer

| Código | O que fazer |
|---|---|
| `SAIDA_JA_EXISTE` | Escolha outro nome (por exemplo, com um sufixo) e diga o caminho na resposta. Use `--sobrescrever` só se o usuário pediu para substituir. |
| `SAIDA_IGUAL_ENTRADA` | A saída aponta para uma entrada (em `pasta`, para um arquivo que já existe na pasta). Escolha outro caminho de saída. |
| `ARQUIVO_NAO_SUPORTADO` | A pasta tem arquivo que não é imagem nem PDF; a mensagem lista todos. Se forem claramente descartáveis (arquivos de sistema, como `Thumbs.db` e `desktop.ini`) ou o usuário concordar em dispensar, repita com `--ignorar-outros`. Se puder ser um documento em formato não suportado (HEIC, TIFF, PDF sem cabeçalho), pergunte antes de dispensar. |
| `PDF_CRIPTOGRAFADO` | Informe o usuário; não tente senha. |
| `*_INVALIDO`, `*_NAO_SUPORTADO` | O arquivo indicado na mensagem está corrompido ou num formato não suportado. Informe qual e o código; não tente outras ferramentas. |
| `ARQUIVO_NAO_ENCONTRADO`, `DIRETORIO_NAO_ENCONTRADO` | Caminho errado. Confira com `listar`; não invente caminho. |
| `USO` | Comando mal formado: corrija a sintaxe pelo exemplo no início deste arquivo. |
| `ERRO_IO`, `VERIFICACAO_FALHOU` | Repasse a mensagem completa ao usuário. |

Escolher outro nome de saída, acrescentar `--ignorar-outros` e corrigir um
argumento são recuperações legítimas. Não contorne de outro jeito: sem
`--sobrescrever` sem pedido, sem tentar senha, sem qpdf, python, ImageMagick ou
outro utilitário, e sem ler, editar ou apagar os arquivos por conta própria.
Nunca diga que um PDF foi criado se o script não terminou com código 0 e
`Verificado: OK`.

## Permissões

Cada chamada do script passa pelo sistema de permissões do Claude Code. O
`allowed-tools` deste skill vale só enquanto o skill está ativo e, no modo
auto, o classificador ainda pode bloquear um comando listado ali. No Windows,
essa regra traz o caminho do skill com barras invertidas, forma que o modo
auto costuma ignorar. Se o classificador bloquear a chamada ou falhar
(`cannot determine the safety of …`, timeout do modelo do classificador), não
repita o mesmo comando em loop: vai falhar de novo. Informe o usuário e sugira
as saídas abaixo. É ele quem muda as configurações; não altere configurações
globais por conta própria.

1. **Regra de permissão para o script**, em `~/.claude/settings.json` (vale
   para todos os projetos). Regras de permissão são avaliadas antes do
   classificador; no modo auto, porém, as regras amplas, que liberam execução
   arbitrária de código, são ignoradas. Troque `<pasta-do-skill>` pelo
   diretório onde este skill está instalado, **com barras normais (`/`) mesmo
   no Windows**: escrito com barras invertidas, o caminho faz a regra ser
   tratada como ampla e ser ignorada no modo auto.

   ```json
   {
     "permissions": {
       "allow": [
         "Bash(node \"<pasta-do-skill>/scripts/pdf.mjs\" *)",
         "PowerShell(node \"<pasta-do-skill>/scripts/pdf.mjs\" *)"
       ]
     }
   }
   ```

   A regra compara o texto do comando, então ele precisa trazer o caminho
   exatamente nessa forma. Esse comportamento foi conferido no Claude Code
   2.1.332; depois de adicionar a regra, rode uma chamada em modo auto para
   confirmar que o classificador não aparece mais.

2. **Se o classificador continuar sendo chamado** (regra ignorada no modo
   auto, ou modelo do classificador instável, como um roteador gratuito que dá
   timeout), o usuário pode sair do modo auto com `Shift+Tab`, trocar o modelo
   do classificador (`CLAUDE_CODE_AUTO_MODE_MODEL`) ou aprovar a chamada em
   `/permissions`, na aba **Recently blocked**.

## Opções úteis

| Opção | Comando | Para que serve |
|---|---|---|
| `--tudo` / `--imagens` / `--pdfs` | listar | Filtro por conteúdo: tudo (padrão), imagens (JPEG/PNG) ou PDF |
| `--com-tipo` | listar | Põe `IMG`, `PDF` ou `OUTRO` antes de cada caminho |
| `--ignorar-outros` | pasta | Deixa de fora o que não é imagem nem PDF e lista o que ficou de fora |
| `--natural` | imagem, mesclar, pasta | Página do tamanho da imagem (1 px = 1 pt) em vez de A4 |
| `--dpi N` | com `--natural` | Escala do modo natural (padrão 72) |
| `--margem MM` | imagem, mesclar, pasta | Margem da página A4 (padrão 10 mm) |
| `--sobrescrever` | imagem, mesclar, pasta | Substitui uma saída existente (só com pedido do usuário) |
| `--exit-zero` | imagem, mesclar, pasta | Sai com 0 mesmo em erro de entrada |
| `doctor` | — | Diagnóstico e auto-teste |

Em `mesclar` e `pasta`, `--natural`, `--dpi` e `--margem` valem só para as
páginas criadas a partir de imagens.

## Limites que importam na resposta

- PDF criptografado é recusado (`PDF_CRIPTOGRAFADO`); não tente abrir senha.
- No modo A4 a página é retrato ou paisagem conforme a imagem exibida.
- `mesclar` e `pasta` preservam o conteúdo e os recursos das páginas, mas não
  sumário, anexos, formulários, assinaturas nem ações de links; anotações
  visuais ficam sem interatividade. Diga isso se o usuário esperar bookmarks ou
  formulários.
- `listar` e `pasta` olham só a pasta indicada (não entram em subpastas) e
  avisam em stderr quando há subpastas. `listar` não escreve nada; `ordenar`
  só reordena os argumentos, não renomeia arquivos. O tipo vem do conteúdo, não
  da extensão: um `.txt` com JPEG é `IMG` e um `.png` de texto é `OUTRO`.
- A ordem alfabética é pt-BR: caixa e acento não mudam a comparação e números
  ficam em ordem natural (`Parcela 2` antes de `Parcela 10`). A chave é o nome do
  arquivo original, com a extensão: com o mesmo nome-base, a extensão decide
  (`nota.jpg` antes de `nota.pdf`).
- `pasta` e `mesclar` não criam arquivos intermediários. Se ainda assim precisar
  de um, dê a ele um nome derivado da origem, crie-o fora das pastas de entrada
  e informe o usuário: o script não apaga arquivos.

Leia `reference.md` só quando houver dúvida sobre uma opção ou um erro que a
tabela acima não resolva.
