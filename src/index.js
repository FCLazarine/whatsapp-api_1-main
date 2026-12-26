require('dotenv').config();

const express = require('express');
const apiRoutes = require('./routes/api.routes');
const { apiKeyAuth, assertApiKeyConfigured } = require('./middlewares/auth.middleware');
const whatsapp = require('./services/whatsapp.service');
const { notifyWebhook } = require('./utils/webhook');

assertApiKeyConfigured();

const app = express();
const PORT = process.env.PORT || 3000;
// Só aceita conexões locais por padrão; use HOST=0.0.0.0 para expor na rede
const HOST = process.env.HOST || '127.0.0.1';

app.disable('x-powered-by');
app.set('query parser', 'simple');

// ── Middlewares globais ────────────────────────────────────────────────────────
app.use(express.json());
app.use(express.urlencoded({ extended: false }));

// Log básico de requisições
app.use((req, _res, next) => {
  console.log(`[HTTP] ${req.method} ${req.path}`);
  next();
});

// ── Rota de saúde (sem auth) ──────────────────────────────────────────────────
app.get('/health', (_req, res) => {
  res.json({ ok: true, uptime: process.uptime() });
});

// ── Rotas protegidas ──────────────────────────────────────────────────────────
app.use('/api', apiKeyAuth, (_req, res, next) => {
  // QR Code e status são sensíveis: nenhum cache deve guardá-los
  res.set('Cache-Control', 'no-store');
  next();
}, apiRoutes);

// ── Handler de erros ──────────────────────────────────────────────────────────
app.use((err, _req, res, _next) => {
  // Erros do cliente (JSON inválido, corpo grande demais etc.) mantêm o status 4xx
  if (err.status >= 400 && err.status < 500) {
    return res.status(err.status).json({ error: 'Requisição inválida' });
  }

  console.error('[Erro]', err);
  res.status(500).json({ error: 'Erro interno do servidor' });
});

// ── Inicia servidor e WhatsApp ────────────────────────────────────────────────
app.listen(PORT, HOST, () => {
  console.log(`\n🚀 Servidor rodando em http://${HOST}:${PORT}`);
  console.log(`   GET  /health          — verificar saúde da API`);
  console.log(`   GET  /api/status      — status do WhatsApp`);
  console.log(`   GET  /api/qr          — QR Code para login`);
  console.log(`   POST /api/send        — enviar mensagem`);
  console.log(`   POST /api/send-media  — enviar mídia\n`);
});

// Inicializa o cliente WhatsApp e registra o handler de mensagens recebidas
whatsapp.init();
whatsapp.onMessage(notifyWebhook);
