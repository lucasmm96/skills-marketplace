/**
 * Erro com código estável. O CLI imprime `CÓDIGO: mensagem` e escolhe o
 * código de saída pelo tipo (ver scripts/pdf.mjs).
 */

export class ErroPdf extends Error {
  /**
   * @param {string} codigo
   * @param {string} mensagem
   */
  constructor(codigo, mensagem) {
    super(mensagem);
    this.name = 'ErroPdf';
    this.codigo = codigo;
  }
}

/** Erro de uso/ambiente (código de saída 3), separado de entrada inválida (1). */
export class ErroUso extends Error {
  /**
   * @param {string} mensagem
   * @param {string} [codigo]
   */
  constructor(mensagem, codigo = 'USO') {
    super(mensagem);
    this.name = 'ErroUso';
    this.codigo = codigo;
  }
}
