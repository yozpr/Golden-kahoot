'use strict';

const crypto = require('node:crypto');

const DEFAULT_ADMIN_EMAIL = process.env.ADMIN_EMAIL || 'Geral@goldenclub.pt';
const DEFAULT_ADMIN_PASSWORD = process.env.ADMIN_PASSWORD || '1234';
const TOKEN_TTL_MS = 7 * 24 * 60 * 60 * 1000; // 7 days

function hashPassword(password, salt = crypto.randomBytes(16).toString('hex')) {
  const derived = crypto.scryptSync(String(password), salt, 32).toString('hex');
  return `${salt}:${derived}`;
}

function verifyPassword(password, storedHash) {
  const [salt, expectedHex] = String(storedHash).split(':');
  if (!salt || !expectedHex) return false;
  const derived = crypto.scryptSync(String(password), salt, 32);
  const expected = Buffer.from(expectedHex, 'hex');
  if (derived.length !== expected.length) return false;
  return crypto.timingSafeEqual(derived, expected);
}

class AuthService {
  constructor(options = {}) {
    this.adminEmail = (options.email || DEFAULT_ADMIN_EMAIL).trim();
    this.adminPasswordHash = hashPassword(options.password || DEFAULT_ADMIN_PASSWORD);
    this.secret =
      options.secret ||
      process.env.AUTH_SECRET ||
      crypto.createHash('sha256').update(`golden-kahoot-secret:${this.adminEmail}`).digest('hex');
  }

  authenticate(email, password) {
    const cleanEmail = String(email || '').trim().toLowerCase();
    if (cleanEmail !== this.adminEmail.toLowerCase()) {
      return null;
    }
    if (!verifyPassword(String(password || ''), this.adminPasswordHash)) {
      return null;
    }
    const token = this.issueToken({ email: this.adminEmail, role: 'admin' });
    return {
      token,
      user: { email: this.adminEmail, role: 'admin' },
    };
  }

  issueToken(payload) {
    const body = {
      ...payload,
      iat: Date.now(),
      exp: Date.now() + TOKEN_TTL_MS,
    };
    const encoded = Buffer.from(JSON.stringify(body), 'utf8').toString('base64url');
    const sig = crypto.createHmac('sha256', this.secret).update(encoded).digest('base64url');
    return `${encoded}.${sig}`;
  }

  verifyToken(token) {
    if (!token || typeof token !== 'string') return null;
    const parts = token.split('.');
    if (parts.length !== 2) return null;
    const [encoded, sig] = parts;
    const expectedSig = crypto.createHmac('sha256', this.secret).update(encoded).digest('base64url');
    const a = Buffer.from(sig);
    const b = Buffer.from(expectedSig);
    if (a.length !== b.length || !crypto.timingSafeEqual(a, b)) return null;

    try {
      const payload = JSON.parse(Buffer.from(encoded, 'base64url').toString('utf8'));
      if (!payload.exp || Date.now() > payload.exp) return null;
      return payload;
    } catch {
      return null;
    }
  }

  extractFromRequest(req) {
    const authHeader = req.headers.authorization || '';
    if (authHeader.startsWith('Bearer ')) {
      return this.verifyToken(authHeader.slice(7).trim());
    }
    return null;
  }
}

module.exports = {
  AuthService,
  hashPassword,
  verifyPassword,
};
