---
name: conferir-comprovantes
description: Confere deterministicamente pares boleto × comprovante numa pasta (código de barras, dígitos verificadores e valor). Use quando o usuário apontar uma pasta com arquivos "Parcela N - Boleto" e "Parcela N - Comprovante" e pedir para conferir, auditar, checar ou bater os pagamentos.
disable-model-invocation: true
effort: low
allowed-tools: Read, Bash(node "${CLAUDE_SKILL_DIR}/scripts/conferir.mjs":*), PowerShell(node "${CLAUDE_SKILL_DIR}/scripts/conferir.mjs":*)
---

# Conferir comprovantes

Um script decide; você só entra no que o script não conseguiu ler.

!`node "${CLAUDE_SKILL_DIR}/scripts/conferir.mjs" check "$ARGUMENTS" --exit-zero`

## O que fazer

1. **Apresente o resumo que o comando acima já imprimiu.** Não recalcule, não
   rode de novo, não confira por conta própria. As contagens e as exceções que
   estão ali são o resultado.

2. **Para cada item listado em `Pendentes para leitura visual`** (no máximo 5):
   - Use `Read` **no arquivo do comprovante** para ver a imagem. Se o arquivo
     for PDF, não use `Read` nele: o script já extraiu o que dava, e ler o PDF
     despeja texto e imagem e custa caro. Diga que aquele item segue pendente.
   - Transcreva o código de barras **exatamente como está na imagem**, dígito a
     dígito, sem corrigir nada por conta própria. Se um dígito estiver ambíguo,
     escolha o que você vê e siga.
   - Rode:
     `` !`node "${CLAUDE_SKILL_DIR}/scripts/conferir.mjs" validar "<pasta>" <parcela> --codigo "<código>"` ``
     (troque `<pasta>` e `<parcela>` pelos valores reais)
   - Se voltar `TRANSCRIÇÃO_INVÁLIDA`, releia a imagem **uma vez** e repita. Se
     falhar de novo, deixe a parcela como pendente e diga por quê.

3. **Não liste a pasta**, não abra os arquivos por conta própria e não rode
   nenhum outro comando. O script já inventariou tudo.

4. **Feche listando pelo nome** os arquivos com divergência, aviso ou pendência.
   Nomeie o arquivo, não só o número da parcela.

## Como ler o resultado

- `OK` — código e valor conferem.
- `ATENÇÃO` — pagamento agendado (não efetuado), layout não reconhecido, ou
  valor a mais no comprovante (juros, multa, desconto). Vale olhar, mas não é
  erro.
- `PENDENTE` — o script não conseguiu decidir. Os de leitura visual você
  resolve acima; os outros precisam de gente.
- `DIVERGENTE` — o código do comprovante não é o do boleto. **É o achado mais
  grave.** Mostre os dois códigos.

Nunca diga que um par está OK se ele não apareceu como `OK` na saída.

Detalhes de motivo, códigos e layouts conhecidos estão em `reference.md`.
