const dns = require('dns');
const http = require('http');
const https = require('https');
const net = require('net');
const mime = require('mime');
const { HttpError } = require('./http-error');

const MAX_BYTES = (Number(process.env.MAX_MEDIA_MB) || 64) * 1024 * 1024;
const TIMEOUT_MS = 30_000;
const MAX_REDIRECTS = 3;

// ── Proteção contra SSRF ──────────────────────────────────────────────────────
// Só endereços públicos são aceitos; rede interna, loopback e metadados de nuvem não.
const blockedV4 = new net.BlockList();
[
  ['0.0.0.0', 8],
  ['10.0.0.0', 8],
  ['100.64.0.0', 10],
  ['127.0.0.0', 8],
  ['169.254.0.0', 16],
  ['172.16.0.0', 12],
  ['192.0.0.0', 24],
  ['192.0.2.0', 24],
  ['192.88.99.0', 24],
  ['192.168.0.0', 16],
  ['198.18.0.0', 15],
  ['198.51.100.0', 24],
  ['203.0.113.0', 24],
  ['224.0.0.0', 4],
  ['240.0.0.0', 4],
].forEach(([address, prefix]) => blockedV4.addSubnet(address, prefix, 'ipv4'));

// IPv6: somente unicast global (2000::/3), menos faixas especiais e de túnel
const globalV6 = new net.BlockList();
globalV6.addSubnet('2000::', 3, 'ipv6');
const blockedV6 = new net.BlockList();
[
  ['2001::', 23],
  ['2001:db8::', 32],
  ['2002::', 16],
  ['3fff::', 20],
].forEach(([address, prefix]) => blockedV6.addSubnet(address, prefix, 'ipv6'));

function isPublicAddress(address) {
  const family = net.isIP(address);
  if (family === 4) return !blockedV4.check(address, 'ipv4');
  if (family === 6) return globalV6.check(address, 'ipv6') && !blockedV6.check(address, 'ipv6');
  return false;
}

const blockedError = () => new HttpError(400, 'A URL aponta para um endereço não permitido');

// A validação ocorre na resolução usada pela própria conexão, o que evita DNS rebinding
function safeLookup(hostname, options, callback) {
  dns.lookup(hostname, { ...options, all: true }, (err, addresses) => {
    if (err) return callback(err);
    if (!addresses.length || !addresses.every((a) => isPublicAddress(a.address))) {
      return callback(blockedError());
    }
    if (options.all) return callback(null, addresses);
    callback(null, addresses[0].address, addresses[0].family);
  });
}

function parseUrl(value, base) {
  let url;
  try {
    url = new URL(value, base);
  } catch {
    throw new HttpError(400, 'URL inválida');
  }

  if (url.protocol !== 'http:' && url.protocol !== 'https:') {
    throw new HttpError(400, 'A URL deve usar http ou https');
  }

  // Com IP literal o Node não chama o lookup, então a checagem é feita aqui
  const host = url.hostname.replace(/^\[|\]$/g, '');
  if (net.isIP(host) && !isPublicAddress(host)) throw blockedError();

  return url;
}

function request(url, signal) {
  const transport = url.protocol === 'https:' ? https : http;
  return new Promise((resolve, reject) => {
    transport
      .get(url, { agent: false, lookup: safeLookup, signal }, resolve)
      .on('error', reject);
  });
}

async function readBody(res) {
  const tooLarge = () => new HttpError(400, 'A mídia excede o tamanho máximo permitido');
  if (Number(res.headers['content-length']) > MAX_BYTES) {
    res.destroy();
    throw tooLarge();
  }

  const chunks = [];
  let size = 0;
  for await (const chunk of res) {
    size += chunk.length;
    if (size > MAX_BYTES) throw tooLarge(); // sair do loop encerra a conexão
    chunks.push(chunk);
  }
  return Buffer.concat(chunks);
}

/**
 * Baixa uma mídia de uma URL pública, com limite de tempo, tamanho e redirecionamentos.
 * Cada redirecionamento passa pelas mesmas validações da URL original.
 */
async function downloadMedia(mediaUrl) {
  const signal = AbortSignal.timeout(TIMEOUT_MS);

  try {
    let url = parseUrl(mediaUrl);
    let res = await request(url, signal);

    for (let i = 0; res.statusCode >= 300 && res.statusCode < 400 && res.headers.location; i++) {
      res.destroy();
      if (i >= MAX_REDIRECTS) throw new HttpError(400, 'A URL redireciona vezes demais');
      url = parseUrl(res.headers.location, url);
      res = await request(url, signal);
    }

    if (res.statusCode !== 200) {
      res.destroy();
      throw new HttpError(400, 'Não foi possível baixar a mídia da URL informada');
    }

    const mimetype =
      mime.getType(new URL(mediaUrl).pathname) ||
      (res.headers['content-type'] || '').split(';')[0].trim() ||
      'application/octet-stream';
    const named = /filename="([^"]+)"/.exec(res.headers['content-disposition'] || '');
    const filename = named?.[1] || new URL(mediaUrl).pathname.split('/').pop() || 'file';

    const body = await readBody(res);
    return { mimetype, data: body.toString('base64'), filename };
  } catch (err) {
    if (err instanceof HttpError) throw err;
    // Detalhes de rede ficam só no log: na resposta, serviriam para mapear hosts
    console.error('[Mídia] Falha no download:', err.message);
    throw new HttpError(400, 'Não foi possível baixar a mídia da URL informada');
  }
}

module.exports = { downloadMedia, isPublicAddress };
