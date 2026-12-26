const crypto = require('crypto');

const MIN_KEY_LENGTH = 32;
const PLACEHOLDER = 'minha-chave-secreta-aqui';

const sha256 = (value) => crypto.createHash('sha256').update(value).digest();

/**
 * Impede que o servidor suba sem chave, com a chave de exemplo ou com chave curta.
 */
function assertApiKeyConfigured() {
  const key = process.env.API_KEY;

  if (!key || key === PLACEHOLDER || key.length < MIN_KEY_LENGTH) {
    throw new Error(
      `API_KEY ausente ou fraca: defina no .env um valor aleatório com ao menos ${MIN_KEY_LENGTH} caracteres. ` +
        `Gere uma com: node -e "console.log(require('crypto').randomBytes(32).toString('hex'))"`
    );
  }
}

/**
 * Middleware de autenticação via API Key.
 * Espera o header:  x-api-key: <valor do .env>
 */
function apiKeyAuth(req, res, next) {
  const key = req.headers['x-api-key'];
  const expected = process.env.API_KEY;

  // Compara os hashes em tempo constante para não vazar a chave por timing
  if (!key || !expected || !crypto.timingSafeEqual(sha256(key), sha256(expected))) {
    return res.status(401).json({ error: 'Não autorizado — API Key inválida' });
  }

  next();
}

module.exports = { apiKeyAuth, assertApiKeyConfigured };
