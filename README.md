# Skills Marketplace

Skills do Claude Code, uma pasta por skill, cada uma autocontida.

## Skills

| Skill | Invocação | O que faz |
|---|---|---|
| [`boleto-x-comprovante`](./boleto-x-comprovante) | `/lucasmm96:boleto-x-comprovante` | Confere deterministicamente pares boleto × comprovante numa pasta: código de barras, dígitos verificadores e valor. O script decide; o modelo só transcreve o que o OCR não deu conta. |

## Como instalar

Cada skill traz no próprio `README.md` o passo a passo. Pelo marketplace, o
plugin se instala com (é o que dá o prefixo `lucasmm96:` na invocação):

```
/plugin install lucasmm96 --marketplace lucasmm96/skills-marketplace
```

Ou, sem prefixo, copiando a pasta para `~/.claude/skills/`:

```bash
cp -r boleto-x-comprovante ~/.claude/skills/
```

No Windows, `~/.claude/skills` é `C:\Users\<você>\.claude\skills`. Para
atualizar, apague a pasta instalada e copie de novo — symlink não funciona
direito no Windows.

## Licença

MIT, como no `LICENSE` da raiz.
