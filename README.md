# Skills Marketplace

Skills do Claude Code, uma pasta por skill na raiz do repositório, cada uma
autocontida. A raiz é o plugin `lucasmm96` (o `plugin.json` lista os skills).

## Skills

| Skill | Invocação | O que faz |
|---|---|---|
| [`boleto-x-comprovante`](./boleto-x-comprovante) | `/lucasmm96:boleto-x-comprovante` | Confere deterministicamente pares boleto × comprovante numa pasta: código de barras, dígitos verificadores e valor. O script decide; o modelo só transcreve o que o OCR não deu conta. |
| [`pdf-manager`](./pdf-manager) | `/lucasmm96:pdf-manager` | Junta uma pasta inteira (imagens e PDFs) num único PDF em ordem alfabética, converte imagens (JPEG/PNG) em PDF, mescla PDFs e imagens e lista/ordena arquivos com scripts determinísticos, sem dependências além do Node. O script decide; o modelo só monta o comando e relata. |

## Como instalar

Cada skill traz no próprio `README.md` o passo a passo. Pelo marketplace, o
plugin se instala com (é o que dá o prefixo `lucasmm96:` na invocação):

```
/plugin install lucasmm96 --marketplace lucasmm96/skills-marketplace
```

Ou, sem prefixo, copiando a pasta do skill para `~/.claude/skills/`:

```bash
cp -r boleto-x-comprovante ~/.claude/skills/
cp -r pdf-manager ~/.claude/skills/
```

No Windows, `~/.claude/skills` é `C:\Users\<você>\.claude\skills`. Para
atualizar, apague a pasta instalada e copie de novo — symlink não funciona
direito no Windows.

## Licença

MIT, como no `LICENSE` da raiz.
