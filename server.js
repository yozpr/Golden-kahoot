'use strict';

const http = require('node:http');
const fs = require('node:fs');
const path = require('node:path');
const { DataStore } = require('./src/store');
const { GameManager } = require('./src/gameManager');
const { attachWebSocketServer } = require('./src/ws');
const { AuthService } = require('./src/auth');

const MIME_TYPES = {
  '.html': 'text/html; charset=utf-8',
  '.css': 'text/css; charset=utf-8',
  '.js': 'application/javascript; charset=utf-8',
  '.json': 'application/json; charset=utf-8',
  '.svg': 'image/svg+xml',
  '.png': 'image/png',
  '.ico': 'image/x-icon',
};

function readBody(req) {
  return new Promise((resolve, reject) => {
    const chunks = [];
    let size = 0;
    req.on('data', (chunk) => {
      size += chunk.length;
      if (size > 2 * 1024 * 1024) {
        reject(new Error('Payload too large'));
        req.destroy();
        return;
      }
      chunks.push(chunk);
    });
    req.on('end', () => {
      const raw = Buffer.concat(chunks).toString('utf8');
      if (!raw) return resolve({});
      try {
        resolve(JSON.parse(raw));
      } catch {
        reject(new Error('JSON inválido'));
      }
    });
    req.on('error', reject);
  });
}

function sendJson(res, status, data) {
  const body = JSON.stringify(data);
  res.writeHead(status, {
    'Content-Type': 'application/json; charset=utf-8',
    'Content-Length': Buffer.byteLength(body),
    'Cache-Control': 'no-store',
  });
  res.end(body);
}

function createApp(options = {}) {
  const dataDir = options.dataDir || process.env.DATA_DIR || path.join(__dirname, 'data');
  const publicDir = options.publicDir || path.join(__dirname, 'public');
  const store = new DataStore(dataDir);
  const auth = new AuthService(options.auth);
  const gameManager = new GameManager(store, {
    introDurationMs: options.introDurationMs ?? 2500,
  });

  const server = http.createServer(async (req, res) => {
    const url = new URL(req.url || '/', `http://${req.headers.host || 'localhost'}`);
    const pathname = url.pathname;
    const method = req.method || 'GET';

    // API Routes
    if (pathname.startsWith('/api/')) {
      try {
        if (method === 'GET' && pathname === '/api/health') {
          return sendJson(res, 200, {
            status: 'ok',
            app: 'GOLDEN-Kahoot',
            uptime: Math.round(process.uptime()),
            activeGames: gameManager.games.size,
          });
        }

        // Auth Routes (Public)
        if (method === 'POST' && pathname === '/api/auth/login') {
          const body = await readBody(req);
          const result = auth.authenticate(body.email, body.password);
          if (!result) {
            return sendJson(res, 401, { error: 'Email ou password incorretos.' });
          }
          return sendJson(res, 200, result);
        }
        if (method === 'GET' && pathname === '/api/auth/me') {
          const user = auth.extractFromRequest(req);
          if (!user) {
            return sendJson(res, 401, { error: 'Sessão inválida ou expirada.' });
          }
          return sendJson(res, 200, { user: { email: user.email, role: user.role } });
        }

        // Public Game PIN lookup for players
        const gameMatch = pathname.match(/^\/api\/games\/([^/]+)$/);
        if (gameMatch && method === 'GET') {
          const info = gameManager.getGameInfo(decodeURIComponent(gameMatch[1]));
          return info ? sendJson(res, 200, { game: info }) : sendJson(res, 404, { error: 'PIN inválido ou jogo não encontrado' });
        }

        // Admin-protected routes
        const adminUser = auth.extractFromRequest(req);
        if (!adminUser) {
          return sendJson(res, 401, { error: 'Autenticação de administrador necessária.' });
        }

        // Kahoots CRUD
        if (method === 'GET' && pathname === '/api/kahoots') {
          return sendJson(res, 200, { kahoots: store.listKahoots() });
        }
        if (method === 'POST' && pathname === '/api/kahoots') {
          const body = await readBody(req);
          const saved = store.saveKahoot(body);
          return sendJson(res, 201, { kahoot: saved });
        }
        if (method === 'POST' && pathname === '/api/kahoots/sync') {
          const body = await readBody(req);
          const merged = store.syncKahoots(body.kahoots || []);
          return sendJson(res, 200, { kahoots: merged });
        }
        if (method === 'GET' && pathname === '/api/library/export') {
          const kahoots = store.listKahoots();
          const body = JSON.stringify({ exportedAt: new Date().toISOString(), kahoots }, null, 2);
          res.writeHead(200, {
            'Content-Type': 'application/json; charset=utf-8',
            'Content-Disposition': 'attachment; filename="golden-kahoot-biblioteca.json"',
          });
          return res.end(body);
        }
        const kahootMatch = pathname.match(/^\/api\/kahoots\/([^/]+)$/);
        if (kahootMatch) {
          const id = decodeURIComponent(kahootMatch[1]);
          if (method === 'GET') {
            const k = store.getKahoot(id);
            return k ? sendJson(res, 200, { kahoot: k }) : sendJson(res, 404, { error: 'Kahoot não encontrado' });
          }
          if (method === 'PUT') {
            const body = await readBody(req);
            body.id = id;
            const saved = store.saveKahoot(body);
            return sendJson(res, 200, { kahoot: saved });
          }
          if (method === 'DELETE') {
            const ok = store.deleteKahoot(id);
            return ok ? sendJson(res, 200, { deleted: true }) : sendJson(res, 404, { error: 'Kahoot não encontrado' });
          }
        }
        const dupMatch = pathname.match(/^\/api\/kahoots\/([^/]+)\/duplicate$/);
        if (dupMatch && method === 'POST') {
          const copy = store.duplicateKahoot(decodeURIComponent(dupMatch[1]));
          return copy ? sendJson(res, 201, { kahoot: copy }) : sendJson(res, 404, { error: 'Kahoot não encontrado' });
        }

        // Games API (Admin host creation)
        if (method === 'POST' && pathname === '/api/games') {
          const body = await readBody(req);
          const created = gameManager.createGame(body.kahootId, body.options || {});
          return sendJson(res, 201, created);
        }

        // Reports API
        if (method === 'GET' && pathname === '/api/reports') {
          return sendJson(res, 200, { reports: store.listReports() });
        }
        const reportMatch = pathname.match(/^\/api\/reports\/([^/]+)$/);
        if (reportMatch) {
          const id = decodeURIComponent(reportMatch[1]);
          if (method === 'GET') {
            const r = store.getReport(id);
            return r ? sendJson(res, 200, { report: r }) : sendJson(res, 404, { error: 'Relatório não encontrado' });
          }
          if (method === 'DELETE') {
            const ok = store.deleteReport(id);
            return ok ? sendJson(res, 200, { deleted: true }) : sendJson(res, 404, { error: 'Relatório não encontrado' });
          }
        }

        return sendJson(res, 404, { error: 'Endpoint não encontrado' });
      } catch (err) {
        return sendJson(res, 400, { error: err.message || 'Erro no pedido' });
      }
    }

    // Static file serving with SPA fallback
    const safePath = path.normalize(pathname).replace(/^(\.\.[/\\])+/, '');
    let filePath = path.join(publicDir, safePath === '/' ? 'index.html' : safePath);
    if (!filePath.startsWith(publicDir) || !fs.existsSync(filePath) || fs.statSync(filePath).isDirectory()) {
      filePath = path.join(publicDir, 'index.html');
    }

    const ext = path.extname(filePath).toLowerCase();
    const contentType = MIME_TYPES[ext] || 'application/octet-stream';
    res.writeHead(200, {
      'Content-Type': contentType,
      'Cache-Control': 'no-cache, must-revalidate',
    });
    fs.createReadStream(filePath).pipe(res);
  });

  const wss = attachWebSocketServer(server, {
    path: '/ws',
    heartbeatMs: options.heartbeatMs ?? 25000,
  });

  wss.on('connection', (wsClient) => {
    wsClient.on('message', (data) => gameManager.handleMessage(wsClient, data));
    wsClient.on('close', () => gameManager.handleDisconnect(wsClient));
  });

  return {
    server,
    wss,
    store,
    gameManager,
    close: () =>
      new Promise((resolve) => {
        gameManager.shutdown();
        wss.close();
        server.close(() => resolve());
      }),
  };
}

if (require.main === module) {
  const PORT = Number(process.env.PORT) || 3000;
  const HOST = process.env.HOST || '0.0.0.0';
  const app = createApp();
  app.store
    .initFromCloud()
    .catch(() => {})
    .finally(() => {
      app.server.listen(PORT, HOST, () => {
        console.log(`GOLDEN-Kahoot server running at http://${HOST}:${PORT}`);
      });
    });
}

module.exports = { createApp };
