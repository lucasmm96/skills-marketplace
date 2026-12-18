# Skills Marketplace

Skills do Claude Code, uma pasta por skill, cada uma autocontida.

## Skills

| Skill | O que faz |
|---|---|
| [`conferir-comprovantes`](./conferir-comprovantes) | Confere deterministicamente pares boleto × comprovante numa pasta: código de barras, dígitos verificadores e valor. O script decide; o modelo só transcreve o que o OCR não deu conta. |

## Como instalar

Cada skill traz no próprio `README.md` o passo a passo. O caminho curto é
copiar a pasta para `~/.claude/skills/`:

```bash
cp -r conferir-comprovantes ~/.claude/skills/
```

No Windows, `~/.claude/skills` é `C:\Users\<você>\.claude\skills`. Para
atualizar, apague a pasta instalada e copie de novo — symlink não funciona
direito no Windows.

## Licença

MIT, como no `LICENSE` da raiz.
