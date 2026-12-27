import crypto from 'node:crypto';
import fs from 'node:fs';
import path from 'node:path';
import { Router, type NextFunction, type Request, type Response } from 'express';

const SESSION_TTL_MS = 24 * 60 * 60_000;
const MAX_ACTIVE_SESSIONS = 50;
const MAX_RATE_BUCKETS = 5_000;

interface StoredAdminCredential {
  saltHex: string;
  hashHex: string;
  claimedAtMs: number;
}

interface SessionEntry {
  tokenHash: string;
  createdAtMs: number;
  expiresAtMs: number;
}

function sha256Hex(value: string): string {
  return crypto.createHash('sha256').update(value, 'utf8').digest('hex');
}

function safeEqualStrings(a: string, b: string): boolean {
  const ha = crypto.createHash('sha256').update(a, 'utf8').digest();
  const hb = crypto.createHash('sha256').update(b, 'utf8').digest();
  return crypto.timingSafeEqual(ha, hb);
}

function hashPassword(password: string, saltHex: string): string {
  return crypto.scryptSync(password, Buffer.from(saltHex, 'hex'), 64).toString('hex');
}

function extractBearerToken(req: Request): string | null {
  const authHeader = req.headers.authorization;
  if (typeof authHeader !== 'string') return null;
  const match = /^Bearer\s+(.+)$/i.exec(authHeader.trim());
  return match ? match[1].trim() : null;
}

/**
 * Adds standard API security headers without blocking iframe preview rendering.
 */
export function securityHeadersMiddleware(_req: Request, res: Response, next: NextFunction): void {
  res.setHeader('X-Content-Type-Options', 'nosniff');
  res.setHeader('Referrer-Policy', 'same-origin');
  res.setHeader('X-DNS-Prefetch-Control', 'off');
  res.setHeader('Permissions-Policy', 'camera=(), microphone=(), geolocation=()');
  next();
}

/**
 * Bounded per-IP fixed-window rate limiter.
 */
export function createRateLimiter(options: {
  windowMs: number;
  max: number;
  keyPrefix?: string;
}) {
  const buckets = new Map<string, { count: number; resetAtMs: number }>();
  const prefix = options.keyPrefix ?? 'global';

  return (req: Request, res: Response, next: NextFunction): void => {
    const now = Date.now();
    const rawIp =
      (typeof req.headers['x-forwarded-for'] === 'string'
        ? req.headers['x-forwarded-for'].split(',')[0].trim()
        : '') ||
      req.ip ||
      req.socket?.remoteAddress ||
      'unknown';
    const key = `${prefix}:${rawIp}`;

    let bucket = buckets.get(key);
    if (!bucket || now >= bucket.resetAtMs) {
      if (buckets.size >= MAX_RATE_BUCKETS) {
        for (const [k, v] of buckets.entries()) {
          if (now >= v.resetAtMs) buckets.delete(k);
        }
        if (buckets.size >= MAX_RATE_BUCKETS) {
          const oldestKey = buckets.keys().next().value;
          if (oldestKey) buckets.delete(oldestKey);
        }
      }
      bucket = { count: 0, resetAtMs: now + options.windowMs };
      buckets.set(key, bucket);
    }

    bucket.count += 1;
    const remaining = Math.max(0, options.max - bucket.count);
    res.setHeader('X-RateLimit-Limit', String(options.max));
    res.setHeader('X-RateLimit-Remaining', String(remaining));

    if (bucket.count > options.max) {
      const retryAfterSec = Math.max(1, Math.ceil((bucket.resetAtMs - now) / 1000));
      res.setHeader('Retry-After', String(retryAfterSec));
      res.status(429).json({
        error: 'Too many requests. Please slow down and try again shortly.',
        retryAfterSeconds: retryAfterSec,
      });
      return;
    }

    next();
  };
}

/**
 * Server-side admin authentication supporting env secrets and one-time first-run claim.
 * Never logs or exposes plaintext passwords, hashes, or API tokens.
 */
export class AdminAuthService {
  private readonly authFilePath: string | null;
  private storedCred: StoredAdminCredential | null = null;
  private readonly sessions = new Map<string, SessionEntry>();

  constructor(options?: { persistToDisk?: boolean; storageDir?: string }) {
    if (options?.persistToDisk !== false) {
      const baseDir = options?.storageDir
        ? path.resolve(options.storageDir)
        : path.resolve(process.cwd(), 'data');
      const resolved = path.resolve(baseDir, 'admin-auth.json');
      if (resolved.startsWith(baseDir + path.sep)) {
        this.authFilePath = resolved;
        this.loadFromDisk();
      } else {
        this.authFilePath = null;
      }
    } else {
      this.authFilePath = null;
    }
  }

  private getEnvToken(): string {
    return (process.env.ADMIN_API_TOKEN ?? '').trim();
  }

  private getEnvPassword(): string {
    return (process.env.ADMIN_PASSWORD ?? '').trim();
  }

  private loadFromDisk(): void {
    if (!this.authFilePath) return;
    try {
      if (!fs.existsSync(this.authFilePath)) return;
      const raw = JSON.parse(fs.readFileSync(this.authFilePath, 'utf-8')) as Partial<StoredAdminCredential>;
      if (
        typeof raw.saltHex === 'string' &&
        raw.saltHex.length >= 32 &&
        typeof raw.hashHex === 'string' &&
        raw.hashHex.length >= 64
      ) {
        this.storedCred = {
          saltHex: raw.saltHex,
          hashHex: raw.hashHex,
          claimedAtMs: typeof raw.claimedAtMs === 'number' ? raw.claimedAtMs : 0,
        };
      }
    } catch {
      this.storedCred = null;
    }
  }

  private saveToDiskAtomic(cred: StoredAdminCredential): void {
    if (!this.authFilePath) return;
    const baseDir = path.dirname(this.authFilePath);
    const tmpPath = `${this.authFilePath}.tmp.${process.pid}.${Date.now()}`;
    try {
      if (!fs.existsSync(baseDir)) fs.mkdirSync(baseDir, { recursive: true });
      const fd = fs.openSync(tmpPath, 'w', 0o600);
      try {
        fs.writeFileSync(fd, JSON.stringify(cred, null, 2), 'utf-8');
        fs.fsyncSync(fd);
      } finally {
        fs.closeSync(fd);
      }
      fs.renameSync(tmpPath, this.authFilePath);
    } catch {
      try {
        if (fs.existsSync(tmpPath)) fs.unlinkSync(tmpPath);
      } catch {
        // Ignore cleanup failure
      }
    }
  }

  private pruneExpiredSessions(now = Date.now()): void {
    for (const [k, s] of this.sessions.entries()) {
      if (now >= s.expiresAtMs) this.sessions.delete(k);
    }
  }

  private issueSessionToken(now = Date.now()): { token: string; expiresAtMs: number } {
    this.pruneExpiredSessions(now);
    if (this.sessions.size >= MAX_ACTIVE_SESSIONS) {
      const oldestKey = this.sessions.keys().next().value;
      if (oldestKey) this.sessions.delete(oldestKey);
    }
    const token = crypto.randomBytes(32).toString('base64url');
    const tokenHash = sha256Hex(token);
    const expiresAtMs = now + SESSION_TTL_MS;
    this.sessions.set(tokenHash, { tokenHash, createdAtMs: now, expiresAtMs });
    return { token, expiresAtMs };
  }

  isConfigured(): boolean {
    return Boolean(this.getEnvToken() || this.getEnvPassword() || this.storedCred);
  }

  needsSetup(): boolean {
    return !this.getEnvToken() && !this.getEnvPassword() && !this.storedCred;
  }

  getStatus(req: Request): {
    configured: boolean;
    envManaged: boolean;
    needsSetup: boolean;
    authenticated: boolean;
  } {
    return {
      configured: this.isConfigured(),
      envManaged: Boolean(this.getEnvToken() || this.getEnvPassword()),
      needsSetup: this.needsSetup(),
      authenticated: this.verifyRequest(req),
    };
  }

  /**
   * One-time first-run password claim. Locked permanently once configured via env or claimed.
   */
  claimInitialPassword(password: string): { token: string; expiresAtMs: number } {
    if (!this.needsSetup()) {
      throw new Error('Admin authentication is already configured.');
    }
    const trimmed = password.trim();
    if (trimmed.length < 8 || trimmed.length > 128) {
      throw new Error('Admin password must be between 8 and 128 characters.');
    }
    const saltHex = crypto.randomBytes(16).toString('hex');
    const hashHex = hashPassword(trimmed, saltHex);
    const cred: StoredAdminCredential = {
      saltHex,
      hashHex,
      claimedAtMs: Date.now(),
    };
    this.storedCred = cred;
    this.saveToDiskAtomic(cred);
    return this.issueSessionToken(cred.claimedAtMs);
  }

  login(password: string): { token: string; expiresAtMs: number } | null {
    const candidate = password.trim();
    if (!candidate) return null;

    // 1. Environment password always overrides any claimed fallback hash
    const envPass = this.getEnvPassword();
    if (envPass) {
      if (!safeEqualStrings(candidate, envPass)) return null;
      return this.issueSessionToken();
    }

    // 2. Environment API token also accepted for login convenience
    const envToken = this.getEnvToken();
    if (envToken && safeEqualStrings(candidate, envToken)) {
      return this.issueSessionToken();
    }

    // 3. Claimed scrypt hash fallback
    if (this.storedCred) {
      const derived = hashPassword(candidate, this.storedCred.saltHex);
      const a = Buffer.from(derived, 'hex');
      const b = Buffer.from(this.storedCred.hashHex, 'hex');
      if (a.length === b.length && crypto.timingSafeEqual(a, b)) {
        return this.issueSessionToken();
      }
    }

    return null;
  }

  logout(req: Request): void {
    const token = extractBearerToken(req);
    if (!token) return;
    this.sessions.delete(sha256Hex(token));
  }

  verifyRequest(req: Request): boolean {
    const token = extractBearerToken(req);
    if (!token) return false;

    const envToken = this.getEnvToken();
    if (envToken && safeEqualStrings(token, envToken)) {
      return true;
    }

    const tokenHash = sha256Hex(token);
    const entry = this.sessions.get(tokenHash);
    if (!entry) return false;
    if (Date.now() >= entry.expiresAtMs) {
      this.sessions.delete(tokenHash);
      return false;
    }
    return true;
  }

  requireAdmin = (req: Request, res: Response, next: NextFunction): void => {
    if (!this.verifyRequest(req)) {
      res.status(401).json({
        error: 'Authentication required for protected action.',
        needsSetup: this.needsSetup(),
      });
      return;
    }
    next();
  };
}

export function createAuthRouter(authService: AdminAuthService): Router {
  const router = Router();
  const authLimiter = createRateLimiter({ windowMs: 60_000, max: 20, keyPrefix: 'auth' });

  router.get('/status', (req, res) => {
    res.json(authService.getStatus(req));
  });

  router.post('/setup', authLimiter, (req, res) => {
    const body = (req.body && typeof req.body === 'object' ? req.body : {}) as Record<string, unknown>;
    const password = typeof body.password === 'string' ? body.password : '';
    try {
      const session = authService.claimInitialPassword(password);
      res.status(201).json({
        authenticated: true,
        token: session.token,
        expiresAtMs: session.expiresAtMs,
      });
    } catch (err) {
      const msg = err instanceof Error ? err.message : 'Unable to complete initial setup.';
      const status = msg.includes('already configured') ? 409 : 400;
      res.status(status).json({ error: msg });
    }
  });

  router.post('/login', authLimiter, (req, res) => {
    const body = (req.body && typeof req.body === 'object' ? req.body : {}) as Record<string, unknown>;
    const password = typeof body.password === 'string' ? body.password : '';
    const session = authService.login(password);
    if (!session) {
      res.status(401).json({
        error: 'Invalid credentials.',
        needsSetup: authService.needsSetup(),
      });
      return;
    }
    res.json({
      authenticated: true,
      token: session.token,
      expiresAtMs: session.expiresAtMs,
    });
  });

  router.post('/logout', (req, res) => {
    authService.logout(req);
    res.json({ authenticated: false });
  });

  return router;
}
