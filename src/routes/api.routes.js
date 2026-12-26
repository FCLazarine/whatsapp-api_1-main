const router = require('express').Router();
const { rateLimit } = require('express-rate-limit');
const whatsapp = require('../services/whatsapp.service');
const { HttpError } = require('../utils/http-error');

// Há uma única API Key, então o limite de envios é global (não depende do IP)
const sendLimiter = rateLimit({
  windowMs: 60 * 1000,
  limit: Number(process.env.RATE_LIMIT_PER_MINUTE) || 60,
  keyGenerator: () => 'global',
  standardHeaders: true,
  legacyHeaders: false,
  message: { error: 'Limite de envios por minuto excedido' },
});

const isText = (value) => typeof value === 'string' && value.length > 0;
// Só números individuais: impede envio para status@broadcast, canais etc.
const isPhone = (value) => typeof value === 'string' && /^\d{8,15}(@c\.us)?$/.test(value);

const INVALID_TO = 'Campo "to" inválido: use apenas dígitos, com DDI (ex: "5511999999999")';

function sendError(res, err) {
  if (err instanceof HttpError) {
    return res.status(err.status).json({ error: err.message });
  }
  console.error('[API] Falha no envio:', err);
  res.status(500).json({ error: 'Falha ao enviar a mensagem' });
}

// GET /api/status — estado da conexão
router.get('/status', (req, res) => {
  res.json(whatsapp.getStatus());
});

// GET /api/qr — retorna o QR Code como imagem PNG
router.get('/qr', (req, res) => {
  const qr = whatsapp.getQr();

  if (!qr) {
    return res.status(404).json({
      error: 'QR Code não disponível. O cliente pode já estar conectado.',
    });
  }

  // Converte data URL (base64) em buffer e serve como PNG
  const base64Data = qr.replace(/^data:image\/png;base64,/, '');
  const buffer = Buffer.from(base64Data, 'base64');
  res.set('Content-Type', 'image/png');
  res.send(buffer);
});

// POST /api/send — envia mensagem de texto
// Body: { "to": "5511999999999", "message": "Olá!" }
router.post('/send', sendLimiter, async (req, res) => {
  const { to, message } = req.body;

  if (!to || !isText(message)) {
    return res.status(400).json({ error: 'Campos obrigatórios: "to" e "message" (texto)' });
  }
  if (!isPhone(to)) {
    return res.status(400).json({ error: INVALID_TO });
  }

  try {
    const result = await whatsapp.sendMessage(to, message);
    res.json({ success: true, messageId: result.id._serialized });
  } catch (err) {
    sendError(res, err);
  }
});

// POST /api/send-media — envia mídia (imagem, vídeo, documento)
// Body: { "to": "5511999999999", "url": "https://...", "caption": "..." }
router.post('/send-media', sendLimiter, async (req, res) => {
  const { to, url, caption } = req.body;

  if (!to || !isText(url)) {
    return res.status(400).json({ error: 'Campos obrigatórios: "to" e "url" (texto)' });
  }
  if (!isPhone(to)) {
    return res.status(400).json({ error: INVALID_TO });
  }
  if (caption != null && typeof caption !== 'string') {
    return res.status(400).json({ error: 'Campo "caption" deve ser texto' });
  }

  try {
    const result = await whatsapp.sendMedia(to, url, caption);
    res.json({ success: true, messageId: result.id._serialized });
  } catch (err) {
    sendError(res, err);
  }
});

module.exports = router;
