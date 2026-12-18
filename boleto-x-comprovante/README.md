# boleto-x-comprovante

Confere, de forma determinística, pares de boleto e comprovante numa pasta.
Para cada `Parcela N - Boleto.<ext>` o script procura o
`Parcela N - Comprovante.<ext>` e responde três perguntas:

1. **O código de barras do comprovante é o mesmo do boleto?**
2. **O valor pago é o valor do boleto?** (e, se houver juros ou multa, quanto)
3. **Foi pagamento efetuado ou agendamento?**

**O script decide; o modelo só entra no que o script não conseguiu ler.** A
igualdade do código e a conferência de valor são aritmética exata — não passam
por um modelo de linguagem. Quando o OCR não dá conta de um comprovante, o item
fica `PENDENTE` e o Claude lê a imagem, transcreve os dígitos e o script decide
de novo.

## Requisitos

Node.js **18 ou mais novo** é o único requisito comum. OCR e leitura de PDF são
código nativo em qualquer sistema, então cada plataforma tem o seu caminho:

| Sistema | PDF | Imagem | Instalar |
|---|---|---|---|
| Windows | `Windows.Data.Pdf` renderiza → `Windows.Media.Ocr` | `Windows.Media.Ocr` | **nada além do Node** |
| Linux / macOS | `pdftotext` (camada de texto, exata); sem texto → `pdftoppm` + `tesseract` | `tesseract` | veja abaixo |

Os dois caminhos foram medidos na mesma pasta — veja [Status](#status).

```bash
# Debian / Ubuntu
sudo apt install poppler-utils tesseract-ocr tesseract-ocr-por

# macOS
brew install poppler tesseract tesseract-lang
```

Rode o diagnóstico para ver o que falta:

```bash
node scripts/conferir.mjs doctor
```

Ele mostra o sistema, a versão do Node, qual backend foi escolhido, o comando
exato de instalação do que estiver faltando e faz um auto-teste de OCR com uma
imagem sintética que vem no repositório.

**Windows:** a ponte usa `powershell.exe` 5.1, porque o WinRT (usado para ler
PDF e OCR) não existe no PowerShell 7. Também não funciona em *Constrained
Language Mode*. Dentro do WSL, use o backend de Linux.

**Node não vem junto** do Claude Code quando ele foi instalado pelo instalador
nativo, pelo Homebrew, pelo WinGet ou por `apt`. Se você instalou o Claude por
`npm`, o Node já está aí.

## Como instalar

Copie a pasta inteira para o diretório de skills:

```bash
cp -r boleto-x-comprovante ~/.claude/skills/
```

No Windows, `~/.claude/skills` é `C:\Users\<você>\.claude\skills`.

Para atualizar, **apague a pasta instalada e copie de novo**. Symlink nativo
falha no Windows.

Ou, direto do marketplace deste repositório:

```
/plugin install lucasmm96 --marketplace lucasmm96/skills-marketplace
```

Instalado pelo marketplace, a invocação leva o prefixo do plugin:

```
/lucasmm96:boleto-x-comprovante C:\caminho\da\pasta
```

## Uso

```bash
# conferência da pasta inteira
node scripts/conferir.mjs check <pasta>

# ver todos os pares, não só as exceções
node scripts/conferir.mjs check <pasta> --all

# relatório em arquivo (nunca dentro da pasta de dados)
node scripts/conferir.mjs check <pasta> --json fora/relatorio.json --csv fora/relatorio.csv

# validar a transcrição de um comprovante que o OCR não leu
node scripts/conferir.mjs validar <pasta> 012 --codigo "99991.23459 67890.123457 67890.123457 5 10000000012345"

# diagnóstico do ambiente
node scripts/conferir.mjs doctor
```

Opções de `check`:

| Opção | Para que serve |
|---|---|
| `--all` | Mostra todos os pares, não só as exceções |
| `--json ARQ` / `--csv ARQ` | Grava o relatório (recusa caminho dentro da pasta de dados) |
| `--backend auto\|windows\|unix` | Força um backend |
| `--limite-visual N` | Quantos pendentes visuais listar (padrão 5) |
| `--pattern REGEX` | Troca o padrão de nome dos arquivos (precisa de 2 grupos) |
| `--exit-zero` | Sempre sai com código 0 |

### Códigos de saída

| Código | Significado |
|---|---|
| 0 | tudo OK |
| 1 | há `DIVERGENTE` |
| 2 | há `PENDENTE` ou `ATENÇÃO` |
| 3 | erro de ambiente ou de uso |

### Saída

Poucas linhas: as contagens, **uma linha por exceção** e a lista do que precisa
de leitura visual. O código completo só aparece nas exceções.

```
Conferência de 52 pares em C:\...\financeiro
Backend: windows — Windows.Data.Pdf + Windows.Media.Ocr via PowerShell 5.1 (nada a instalar)
Resultado: DIVERGENTE 0 · PENDENTE 2 · ATENÇÃO 1 · OK 49
Inventário: 0 órfãos · 0 fora do padrão · 0 duplicados · lacunas 045-172

Exceções (3)
 012  PENDENTE   código ILEGIVEL
      o OCR embaralhou os números; a imagem precisa de leitura visual
 031  ATENÇÃO    valor com R$ 12,34 · agendamento
 033  PENDENTE   código SEM_CODIGO

Pendentes para leitura visual (1)
 012  C:\...\financeiro\Parcela 012 - Comprovante.jpeg

Tempo: 10,6 s · 52 pares · escalonamentos: 4
```

Os códigos de motivo, os layouts de comprovante conhecidos e o formato do
código de barras estão em [`reference.md`](./reference.md).

## Status

Os dois backends foram medidos contra a **mesma pasta de 52 pares**, em
`node:20-bookworm` (poppler 22.12, tesseract 5.3, idiomas `por` e `eng`), com
pool de 4:

| Backend | OK | ATENÇÃO | PENDENTE | DIVERGENTE | Tempo |
|---|---|---|---|---|---|
| `windows` | 49 | 1 | 2 | 0 | ~11 s |
| `unix` | 48 | 2 | 2 | 0 | ~60 s |

**O que importa bateu:** zero `DIVERGENTE` nos dois, e os 48 pares que o
Windows dá como `OK` o Linux também dá. As diferenças ficaram todas no conjunto
que não é `OK`:

- **021** — o tesseract quebrou `R$ 1.234,56` em duas linhas e o script viu
  `R$ 1,00` e `R$ 234,56` como valores avulsos. Vira `ATENÇÃO`, não `DIVERGENTE`:
  o veredito é conservador, só mais barulhento.
- **033** — o tesseract embaralhou dígitos de um comprovante que realmente não
  tem código de barras, e o script mandou para leitura visual. Um pedido de
  leitura a mais, sem prejuízo ao veredito.
- **012** — nos dois backends o item vai para leitura visual, que é o caminho
  previsto para uma captura pequena demais para o OCR.

Ou seja: **os vereditos de código e valor são confiáveis nos dois backends** —
eles saem de igualdade exata, não de OCR. O que muda é quantos itens pedem
leitura visual. Ainda assim, o Linux fica marcado como **experimental** até
rodar em mais de uma pasta: as capturas pequenas (421–480 px) continuam sendo o
ponto frágil, e o tempo é cerca de 5× o do Windows.

O spike está reproduzível em `tests/_spike_linux.sh`.

## Limites conhecidos

- **Nunca devolve `OK` na dúvida.** Um item que o script não conseguiu decidir
  fica `PENDENTE`, mesmo parecendo certo.
- **Vencimento não é critério.** O fator de vencimento é ambíguo desde o
  reinício de 2025 e o banco às vezes aponta o dia anterior por causa de
  feriado. Ele aparece no relatório como informação, nunca como veredito.
- **Comprovante sem código de barras** (alguns apps não imprimem) fica
  `SEM_CODIGO` e não vai para leitura visual: não há o que transcrever. Só o
  valor é conferido, e o par segue `PENDENTE`.
- **Layout novo de comprovante** vira `DESCONHECIDO` (`ATENÇÃO`) — não passa em
  silêncio.
- **Fora do escopo desta versão:** convênio de 48 dígitos (contas de consumo),
  beneficiário/pagador como critério, cache de OCR.

## Privacidade

O script **só lê** a pasta de dados:

- Recusa escrever `--json` ou `--csv` dentro da pasta conferida.
- Não acessa a rede.
- Não guarda cache: o texto do OCR existe só em memória e some no fim.
- No Windows, a ponte roda com `-ExecutionPolicy Bypass` apenas no processo
  filho; nada é alterado na máquina.
- No backend `unix`, um PDF sem camada de texto é renderizado num diretório
  temporário do sistema, fora da pasta de dados, e apagado em seguida.

Este repositório é possivelmente público, então **nenhum dado real mora aqui**.
As fixtures dos testes são sintéticas: banco `999`, nomes inventados. O teste
`sem_pii` é a guarda: falha se qualquer arquivo passar a conter CPF, CNPJ,
código de barras de banco real (44 ou 47 dígitos, pontuado ou não), e-mail ou
caminho de máquina de alguém (`C:\Users\...`, `/home/...`). Rodado na raiz do
repositório, ele cobre também o `README.md` da raiz e os manifestos.

## Testes

```bash
node --test
```

Cobrem: dígitos verificadores módulo 10 e 11, conversão 47↔44, decodificação do
fator, extração de código (com e sem pontuação, com agência e conta no meio,
com o código repetido duas vezes), valores com quatro casas decimais e com
ponto no lugar da vírgula, classificação de tipo, a tabela de decisão inteira,
o inventário de arquivos, a formatação do relatório e a guarda anti-PII.

Nenhum teste depende de arquivo real nem de rede.

Para investigar uma pasta de verdade sem repetir o OCR a cada ajuste:

```bash
node tests/_dump_textos.mjs <pasta> saida.json
```
