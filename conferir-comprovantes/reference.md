# Referência — conferir-comprovantes

Carregado sob demanda. O `README.md` explica como instalar; aqui ficam os
detalhes que só interessam quando algo precisa ser investigado.

## Os dois números do boleto

| Forma | Dígitos | Onde aparece |
|---|---|---|
| Linha digitável | 47 | É o que está impresso no boleto e no comprovante |
| Código de barras | 44 | É o que o banco lê; não aparece impresso |

A linha de 47 é a fonte de verdade. O script só procura a forma de 44 quando
não encontra nenhuma linha de 47 — procurar as duas ao mesmo tempo gera falso
positivo, porque quatro dígitos verificadores de 44 dígitos fecham por acaso
com facilidade num documento cheio de números.

### Layout da linha (47)

```
1-3    banco
4      moeda (9 = Real)
5-9    campo livre 1-5
10     DV do campo 1        mod 10 sobre 1-9
11-20  campo livre 6-15
21     DV do campo 2        mod 10 sobre 11-20
22-31  campo livre 16-25
32     DV do campo 3        mod 10 sobre 22-31
33     DV geral             mod 11 sobre os outros 43 dígitos do código
34-37  fator de vencimento
38-47  valor, em centavos
```

### Layout do código de barras (44)

```
1-3    banco
4      moeda
5      DV geral             mod 11 sobre os outros 43
6-9    fator de vencimento
10-19  valor, em centavos
20-44  campo livre          25 dígitos
```

Conversão: o código de barras é `linha[0:4] + linha[32] + linha[33:47] +
linha[4:9] + linha[10:20] + linha[21:31]`.

### Fator de vencimento

Quatro dígitos, contados em dias. A FEBRABAN reiniciou o contador em
**2025-02-22**: um fator como `9392` tanto pode ser 2023-06-25 (ciclo antigo,
base 1997-10-07) quanto uma data distante no ciclo novo. O código não carrega a
data de emissão, então as duas leituras ficam disponíveis e a data impressa no
documento desempata. **O vencimento nunca decide o veredito** — no máximo ele
aparece no relatório.

## Motivos

### CÓDIGO

| Situação | Motivo | O que significa |
|---|---|---|
| `OK` | `CODIGO_IGUAL` | O código do comprovante é o mesmo do boleto |
| `DIVERGENTE` | `CODIGO_DIFERENTE` | Os dois têm DV válido e são diferentes |
| `SUSPEITO` | `COMPROVANTE_AMBIGUO` | Achei mais de um código válido no comprovante |
| `SUSPEITO` | `VALOR_DO_CODIGO_NAO_CONFERE` | O valor dentro do código não é nenhum dos valores impressos |
| `SUSPEITO` | `DV_INVALIDO` | Um código com forma certa mas DV errado |
| `SUSPEITO` | `BOLETO_SEM_CODIGO_PARA_COMPARAR` | O comprovante tem código, o boleto não — não dá para comparar |
| `ILEGIVEL` | `ERRO_LEITURA_COMPROVANTE` | O backend não conseguiu ler o arquivo |
| `ILEGIVEL` | `TEXTO_INSUFICIENTE` | Texto curto demais para dizer qualquer coisa |
| `ILEGIVEL` | `DIGITOS_CORROMPIDOS` | O OCR embaralhou os números (`9999L112C3`) |
| `SEM_CODIGO` | `SEM_CODIGO_NO_COMPROVANTE` | Texto bom e o comprovante realmente não tem código |
| `BOLETO_INVALIDO` | `SEM_CODIGO_NO_BOLETO` | Não achei código válido no boleto |
| `BOLETO_INVALIDO` | `BOLETO_AMBIGUO` | Achei mais de um código válido no boleto |
| `BOLETO_INVALIDO` | `ERRO_LEITURA_BOLETO` | O backend não conseguiu ler o boleto |

### VALOR

| Situação | Motivo | O que significa |
|---|---|---|
| `OK` | `VALOR_CONFERE` | Todos os valores do comprovante são o do boleto ou zero |
| `AVISO` | `VALORES_EXTRAS` | Além do valor do boleto há outros maiores que zero (juros, multa) |
| `DIVERGENTE` | `VALOR_DO_BOLETO_AUSENTE` | O valor do boleto não aparece em lugar nenhum do comprovante |
| `NÃO_VERIFICADO` | `SEM_VALOR_NO_BOLETO` / `SEM_VALOR_NO_COMPROVANTE` | Faltou um dos dois lados para comparar |

O valor do boleto sai do próprio código de barras, não do OCR. Valores com
quatro casas (`1.234,5600`) são comparados em unidades de 10⁻⁴, então `1.234,5600`
e `1.234,56` são o mesmo valor.

### Status final

```
DIVERGENTE  >  PENDENTE  >  ATENÇÃO  >  OK
```

- `DIVERGENTE` — algum eixo deu divergência.
- `PENDENTE` — `ILEGIVEL`, `SUSPEITO`, `SEM_CODIGO`, `NÃO_VERIFICADO` ou
  `BOLETO_INVALIDO`.
- `ATENÇÃO` — `AVISO`, `AGENDAMENTO` ou `DESCONHECIDO`.
- `OK` — código igual e valor conferido.

**Nunca devolve `OK` na dúvida.** Um par que o script não conseguiu decidir
aparece como `PENDENTE`, mesmo que tudo pareça certo.

## Como o código é procurado

O texto vira um fluxo único de dígitos, e a busca tenta janelas de 47 (e, em
último caso, 44) dígitos divididas em **cabeça** (33 dígitos) e **cauda** (14 —
fator mais valor). Entre as duas pode haver até 12 dígitos estranhos, desde que
formem blocos inteiros: é assim que o app do Itaú enfia "agência 0001 / conta
12345-6" no meio da linha digitável.

Três filtros derrubam candidato falso:

1. **Os quatro DVs** têm que fechar.
2. **Extensão** — o código tem que caber em 160 caracteres do texto original. Um
   código impresso ocupa uma região compacta; sem esse limite, CPF, datas e
   valores espalhados pela página viram candidatos.
3. **Valor** — o valor decodificado do código tem que ser um dos valores
   impressos no documento. É o filtro mais forte: trocar só a cauda do código
   deixa os três DVs de campo intactos e ainda sobra 1 chance em 11 de o DV
   geral fechar por acaso.

## Layouts de comprovante conhecidos

| Layout | Arquivo típico | Onde está o código | Tipo |
|---|---|---|---|
| Itaú, app (captura de tela) | `.jpeg` / `.png` | Grupos soltos, às vezes com agência e conta no meio | `PAGAMENTO` |
| Itaú, PDF | `.pdf` | Uma linha, grupos separados por espaço | `PAGAMENTO` |
| Bradesco, PDF | `.pdf` | Pontuada (`999-9 99991.23459 ...`), valores sem `R$` | `PAGAMENTO` |
| Bradesco, comprovante de agendamento | `.png` | Igual ao anterior | `AGENDAMENTO` |
| XP, app | `.png` | **Não tem código de barras** | `PAGAMENTO` |

Marcadores de tipo: `agendad`, `agendamento`, `programado para`, `será pago em`
→ `AGENDAMENTO`. `pagamento efetuado`, `pago em`, `valor do pagamento`,
`data do pagamento`, `comprovante de pagamento` → `PAGAMENTO`. Nenhum dos dois →
`DESCONHECIDO` (vira `ATENÇÃO`, nunca passa em silêncio).

## Códigos de saída

| Código | `check` | `validar` |
|---|---|---|
| 0 | tudo OK | código confere |
| 1 | há `DIVERGENTE` | `DIVERGENTE` |
| 2 | há `PENDENTE` ou `ATENÇÃO` | `TRANSCRIÇÃO_INVÁLIDA` |
| 3 | erro de ambiente ou de uso | erro de ambiente ou de uso |

`--exit-zero` força 0. Existe porque `|| true` não funciona no PowerShell 5.1,
que é o shell padrão do Windows.

## Arquivos de apoio

- `scripts/conferir.mjs` — o CLI (`check`, `validar`, `doctor`).
- `scripts/ocr_windows.ps1` — ponte WinRT: PDF → imagem → OCR e OCR de imagem.
- `scripts/lib/boleto.mjs` — DVs, conversão 47↔44, decodificação.
- `scripts/lib/campos.mjs` — extração tolerante de código, valores e tipo.
- `scripts/lib/decisao.mjs` — a decisão, pura e sem I/O.
- `scripts/lib/inventario.mjs` — casamento dos arquivos da pasta.
- `scripts/lib/relatorio.mjs` — saída de texto, JSON e CSV.
- `scripts/lib/backends/` — `windows`, `unix` e a auto-detecção.
- `tests/_dump_textos.mjs` — ferramenta de apoio: roda o backend uma vez e
  guarda os textos em JSON, para iterar nas regras sem repetir o OCR.
