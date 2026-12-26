/**
 * Erro cuja mensagem pode ser devolvida ao cliente da API.
 * Qualquer outro erro vira um 500 genérico.
 */
class HttpError extends Error {
  constructor(status, message) {
    super(message);
    this.status = status;
  }
}

module.exports = { HttpError };
