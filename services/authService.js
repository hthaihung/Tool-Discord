const crypto = require('crypto');
const storage = require('./storage');

const COOKIE_NAME = 'mc_session';
const SESSION_TTL_MS = 30 * 24 * 60 * 60 * 1000; // 30 ngày

class AuthService {
  // Mã PIN 6 số lấy từ biến môi trường APP_PIN ('' nếu chưa đặt hoặc sai định dạng)
  getPin() {
    const pin = String(process.env.APP_PIN || '').trim();
    return /^\d{6}$/.test(pin) ? pin : '';
  }

  // Gắn vào phiên đăng nhập để đổi PIN là mọi phiên cũ hết hiệu lực
  _pinFingerprint() {
    return crypto.createHmac('sha256', storage.signingSecret).update(`pin:${this.getPin()}`).digest('base64url');
  }

  signSessionToken(user) {
    const payload = {
      uid: user.id,
      pf: this._pinFingerprint(),
      exp: Date.now() + SESSION_TTL_MS
    };
    const payloadB64 = Buffer.from(JSON.stringify(payload), 'utf8').toString('base64url');
    const sig = crypto
      .createHmac('sha256', storage.signingSecret)
      .update(payloadB64)
      .digest('base64url');
    return `${payloadB64}.${sig}`;
  }

  verifySessionToken(token) {
    if (!token || typeof token !== 'string' || !token.includes('.')) return null;
    const [payloadB64, sigB64] = token.split('.');
    if (!payloadB64 || !sigB64) return null;

    try {
      const expectedSig = crypto
        .createHmac('sha256', storage.signingSecret)
        .update(payloadB64)
        .digest('base64url');

      const a = Buffer.from(sigB64);
      const b = Buffer.from(expectedSig);
      if (a.length !== b.length || !crypto.timingSafeEqual(a, b)) {
        return null;
      }

      const payload = JSON.parse(Buffer.from(payloadB64, 'base64url').toString('utf8'));
      if (!payload || !payload.uid || !payload.exp || Date.now() > payload.exp) {
        return null;
      }
      return payload;
    } catch (e) {
      return null;
    }
  }

  parseCookies(req) {
    const header = req.headers?.cookie;
    const out = {};
    if (!header) return out;
    header.split(';').forEach(part => {
      const idx = part.indexOf('=');
      if (idx > 0) {
        const k = part.slice(0, idx).trim();
        const v = part.slice(idx + 1).trim();
        try {
          out[k] = decodeURIComponent(v);
        } catch (e) {
          out[k] = v;
        }
      }
    });
    return out;
  }

  extractTokenFromRequest(req) {
    const cookies = this.parseCookies(req);
    if (cookies[COOKIE_NAME]) return cookies[COOKIE_NAME];

    const customHeader = req.headers['x-web-session'];
    if (customHeader) return String(customHeader).trim();

    return null;
  }

  _sessionCookieOptions(req, includeMaxAge = true) {
    const isHttps = req.secure || req.headers?.['x-forwarded-proto'] === 'https';
    const isHfSpace = Boolean(process.env.SPACE_ID);
    const sameSite = isHttps && isHfSpace ? 'none' : 'lax';
    const opts = {
      httpOnly: true,
      sameSite,
      secure: Boolean(isHttps),
      path: '/'
    };
    if (includeMaxAge) {
      opts.maxAge = SESSION_TTL_MS;
    }
    return opts;
  }

  setSessionCookie(req, res, token) {
    res.cookie(COOKIE_NAME, token, this._sessionCookieOptions(req, true));
  }

  clearSessionCookie(req, res) {
    res.clearCookie(COOKIE_NAME, this._sessionCookieOptions(req, false));
  }

  async resolveAuthenticatedUser(req) {
    const rawToken = this.extractTokenFromRequest(req);
    if (!rawToken) return null;
    const payload = this.verifySessionToken(rawToken);
    if (!payload || !this.getPin() || payload.pf !== this._pinFingerprint()) return null;

    return storage.getUserById(payload.uid);
  }

  sanitizeUser(user) {
    if (!user) return null;
    const activeAcc = (user.discordAccounts || []).find(a => a.id === user.activeDiscordAccountId || a.isActive) || null;
    return {
      id: user.id,
      username: user.username,
      displayName: user.displayName || user.username,
      role: user.role || 'user',
      disabled: Boolean(user.disabled),
      discordCount: (user.discordAccounts || []).length,
      activeDiscordUsername: activeAcc ? activeAcc.username : null,
      steamCount: (user.steamAccounts || []).length,
      createdAt: user.createdAt,
      lastLoginAt: user.lastLoginAt
    };
  }

  // Chống dò PIN: sai 5 lần/IP thì khóa 15 phút, toàn hệ thống tối đa 30 lần sai/giờ
  _retryAfterMs(ip, now) {
    this._fails = (this._fails || []).filter(f => now - f.at < 60 * 60 * 1000);
    const mine = this._fails.filter(f => f.ip === ip && now - f.at < 15 * 60 * 1000);
    if (mine.length >= 5) return mine[0].at + 15 * 60 * 1000 - now;
    if (this._fails.length >= 30) return this._fails[0].at + 60 * 60 * 1000 - now;
    return 0;
  }

  async loginWithPin(pin, ip) {
    const fail = (status, message) => Object.assign(new Error(message), { status });
    const expected = this.getPin();
    if (!expected) {
      throw fail(503, 'Chưa đặt mã PIN. Hãy thêm biến môi trường APP_PIN (đúng 6 chữ số) rồi khởi động lại.');
    }

    const now = Date.now();
    const wait = this._retryAfterMs(ip, now);
    if (wait > 0) {
      throw fail(429, `Nhập sai quá nhiều lần. Thử lại sau ${Math.ceil(wait / 60000)} phút.`);
    }

    const digest = v => crypto.createHash('sha256').update(String(v || '')).digest();
    if (!crypto.timingSafeEqual(digest(pin), digest(expected))) {
      this._fails.push({ ip, at: now });
      throw fail(401, 'Sai mã PIN.');
    }
    this._fails = this._fails.filter(f => f.ip !== ip);

    const user = await storage.getOrCreateOwner();
    return { user, sessionToken: this.signSessionToken(user) };
  }
}

module.exports = new AuthService();
