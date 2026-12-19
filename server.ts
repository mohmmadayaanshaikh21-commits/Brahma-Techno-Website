import crypto from 'node:crypto';
import fs from 'node:fs';
import path from 'node:path';
import { fileURLToPath } from 'node:url';
import dotenv from 'dotenv';
import express, { type NextFunction, type Request, type Response } from 'express';
import {
  ADMIN_SESSION_COOKIE,
  buildAdminCookieHeader,
  buildClearAdminCookieHeader,
  hashPasswordWithSalt,
  isValidEmailFormat,
  normalizeEmailInput,
  parseCookieHeader,
  readStoredAdminAccount,
  signSessionToken,
  timingSafeStringEqual,
  verifyPasswordWithSalt,
  verifySessionToken,
  writeStoredAdminAccount,
  type SessionTokenPayload,
  type StoredAdminAccount,
} from './server/auth.ts';

dotenv.config();

const __filename = fileURLToPath(import.meta.url);
const __dirname = path.dirname(__filename);

const SESSION_SECRET = process.env.SESSION_SECRET || crypto.randomBytes(32).toString('hex');
const DEFAULT_ADMIN_EMAIL = 'Brahmatechno.co@gmail.com';
const DEFAULT_SESSION_HOURS = 8;

interface RateLimitEntry {
  failures: number;
  resetAt: number;
}

const loginAttempts = new Map<string, RateLimitEntry>();
const RATE_LIMIT_MAX = 8;
const RATE_LIMIT_WINDOW_MS = 5 * 60 * 1000;

let envTokenVersion = 1;
let envProfileOverrides: { name?: string; email?: string; sessionHours?: number } = {};

function getEnvCredentials() {
  const password = process.env.ADMIN_PASSWORD?.trim() ?? '';
  const email = process.env.ADMIN_EMAIL?.trim() || DEFAULT_ADMIN_EMAIL;
  return {
    configured: password.length > 0,
    email,
    password,
  };
}

function getEffectiveAuthContext(): {
  setupRequired: boolean;
  authMode: 'env' | 'account';
  name: string;
  email: string;
  tokenVersion: number;
  sessionHours: number;
  storedAccount: StoredAdminAccount | null;
} {
  const envCreds = getEnvCredentials();
  const stored = readStoredAdminAccount();

  if (envCreds.configured) {
    return {
      setupRequired: false,
      authMode: 'env',
      name: envProfileOverrides.name || stored?.name || 'BRAHMA TECHNO Admin',
      email: envProfileOverrides.email || envCreds.email,
      tokenVersion: envTokenVersion,
      sessionHours: envProfileOverrides.sessionHours || stored?.sessionHours || DEFAULT_SESSION_HOURS,
      storedAccount: stored,
    };
  }

  if (stored && stored.passwordHash && stored.passwordSalt) {
    return {
      setupRequired: false,
      authMode: 'account',
      name: stored.name || 'BRAHMA TECHNO Admin',
      email: stored.email,
      tokenVersion: stored.tokenVersion || 1,
      sessionHours: stored.sessionHours || DEFAULT_SESSION_HOURS,
      storedAccount: stored,
    };
  }

  return {
    setupRequired: true,
    authMode: 'account',
    name: 'BRAHMA TECHNO Admin',
    email: DEFAULT_ADMIN_EMAIL,
    tokenVersion: 1,
    sessionHours: DEFAULT_SESSION_HOURS,
    storedAccount: null,
  };
}

function isOriginSafe(req: Request): boolean {
  const requestedWith = req.headers['x-requested-with'];
  if (requestedWith === 'XMLHttpRequest') {
    return true;
  }
  const hostHeader = (req.headers['x-forwarded-host'] || req.headers.host || '').toString().split(',')[0].trim();
  const origin = req.headers.origin;
  if (origin && hostHeader) {
    try {
      const originUrl = new URL(origin);
      return originUrl.host === hostHeader;
    } catch {
      return false;
    }
  }
  return false;
}

function getClientKey(req: Request): string {
  const forwarded = req.headers['x-forwarded-for'];
  const ip = typeof forwarded === 'string' ? forwarded.split(',')[0].trim() : req.ip || 'unknown';
  return ip;
}

function checkRateLimit(key: string): { allowed: boolean; retryMinutes: number } {
  const now = Date.now();
  const entry = loginAttempts.get(key);
  if (!entry || entry.resetAt <= now) {
    return { allowed: true, retryMinutes: 0 };
  }
  if (entry.failures >= RATE_LIMIT_MAX) {
    const mins = Math.max(1, Math.ceil((entry.resetAt - now) / 60000));
    return { allowed: false, retryMinutes: mins };
  }
  return { allowed: true, retryMinutes: 0 };
}

function recordFailure(key: string): void {
  const now = Date.now();
  const entry = loginAttempts.get(key);
  if (!entry || entry.resetAt <= now) {
    loginAttempts.set(key, { failures: 1, resetAt: now + RATE_LIMIT_WINDOW_MS });
  } else {
    entry.failures += 1;
  }
}

function clearFailures(key: string): void {
  loginAttempts.delete(key);
}

function issueSessionCookie(
  res: Response,
  ctx: ReturnType<typeof getEffectiveAuthContext>,
  rememberMe: boolean
): SessionTokenPayload {
  const now = Date.now();
  const ttlHours = rememberMe ? 24 * 7 : ctx.sessionHours;
  const payload: SessionTokenPayload = {
    email: ctx.email,
    name: ctx.name,
    role: 'admin',
    tokenVersion: ctx.tokenVersion,
    rememberMe,
    authMode: ctx.authMode,
    iat: now,
    exp: now + ttlHours * 60 * 60 * 1000,
  };
  const token = signSessionToken(payload, SESSION_SECRET);
  res.setHeader('Set-Cookie', buildAdminCookieHeader(token, rememberMe));
  return payload;
}

function getAuthenticatedSession(req: Request): SessionTokenPayload | null {
  const ctx = getEffectiveAuthContext();
  if (ctx.setupRequired) return null;
  const cookies = parseCookieHeader(req.headers.cookie);
  const rawToken = cookies[ADMIN_SESSION_COOKIE];
  return verifySessionToken(rawToken, SESSION_SECRET, ctx.tokenVersion);
}

function requireAdminAuth(req: Request, res: Response, next: NextFunction): void {
  const session = getAuthenticatedSession(req);
  if (!session) {
    res.status(401).json({ ok: false, error: 'Authentication required. Please sign in again.' });
    return;
  }
  const method = req.method.toUpperCase();
  if (method !== 'GET' && method !== 'HEAD' && method !== 'OPTIONS' && !isOriginSafe(req)) {
    res.status(403).json({ ok: false, error: 'Cross-origin request blocked.' });
    return;
  }
  (req as Request & { adminSession?: SessionTokenPayload }).adminSession = session;
  next();
}

async function startServer() {
  const app = express();
  app.set('trust proxy', 1);
  app.use(express.json({ limit: '1mb' }));

  // --- Admin Auth & Security API ---
  app.use('/api/admin', (_req, res, next) => {
    res.setHeader('Cache-Control', 'no-store, no-cache, must-revalidate, private');
    res.setHeader('Pragma', 'no-cache');
    next();
  });

  app.get('/api/admin/auth/session', (req, res) => {
    const ctx = getEffectiveAuthContext();
    const session = getAuthenticatedSession(req);

    if (!session) {
      res.json({
        authenticated: false,
        setupRequired: ctx.setupRequired,
        authMode: ctx.authMode,
        defaultEmailHint: ctx.setupRequired ? DEFAULT_ADMIN_EMAIL : undefined,
        user: null,
        session: null,
      });
      return;
    }

    res.json({
      authenticated: true,
      setupRequired: false,
      authMode: ctx.authMode,
      user: {
        name: ctx.name,
        email: ctx.email,
        role: 'admin',
      },
      session: {
        expiresAt: new Date(session.exp).toISOString(),
        issuedAt: new Date(session.iat).toISOString(),
        rememberMe: session.rememberMe,
        sessionHours: ctx.sessionHours,
        tokenVersion: ctx.tokenVersion,
      },
    });
  });

  app.post('/api/admin/auth/setup', (req, res) => {
    if (!isOriginSafe(req)) {
      res.status(403).json({ ok: false, error: 'Cross-origin request blocked.' });
      return;
    }
    const ctx = getEffectiveAuthContext();
    if (!ctx.setupRequired) {
      res.status(409).json({
        ok: false,
        error: 'Admin credentials are already configured. Please sign in instead.',
      });
      return;
    }

    const name = String(req.body?.name ?? '').trim();
    const email = String(req.body?.email ?? '').trim();
    const password = String(req.body?.password ?? '');
    const rememberMe = Boolean(req.body?.rememberMe);

    if (name.length < 2) {
      res.status(400).json({ ok: false, error: 'Admin name must be at least 2 characters.' });
      return;
    }
    if (!isValidEmailFormat(email)) {
      res.status(400).json({ ok: false, error: 'Enter a valid admin email address.' });
      return;
    }
    if (password.length < 8) {
      res.status(400).json({ ok: false, error: 'Password must be at least 8 characters long.' });
      return;
    }

    const { salt, hash } = hashPasswordWithSalt(password);
    const nowIso = new Date().toISOString();
    const account: StoredAdminAccount = {
      name,
      email,
      passwordSalt: salt,
      passwordHash: hash,
      tokenVersion: 1,
      sessionHours: DEFAULT_SESSION_HOURS,
      createdAt: nowIso,
      updatedAt: nowIso,
    };
    writeStoredAdminAccount(account);

    const updatedCtx = getEffectiveAuthContext();
    const session = issueSessionCookie(res, updatedCtx, rememberMe);

    res.status(201).json({
      ok: true,
      user: { name: updatedCtx.name, email: updatedCtx.email, role: 'admin' },
      authMode: updatedCtx.authMode,
      session: {
        expiresAt: new Date(session.exp).toISOString(),
        issuedAt: new Date(session.iat).toISOString(),
        rememberMe: session.rememberMe,
        sessionHours: updatedCtx.sessionHours,
        tokenVersion: updatedCtx.tokenVersion,
      },
    });
  });

  app.post('/api/admin/auth/login', (req, res) => {
    if (!isOriginSafe(req)) {
      res.status(403).json({ ok: false, error: 'Cross-origin request blocked.' });
      return;
    }

    const clientKey = getClientKey(req);
    const limit = checkRateLimit(clientKey);
    if (!limit.allowed) {
      res.status(429).json({
        ok: false,
        error: `Too many failed login attempts. Try again in ${limit.retryMinutes} minute(s).`,
      });
      return;
    }

    const ctx = getEffectiveAuthContext();
    if (ctx.setupRequired) {
      res.status(400).json({
        ok: false,
        error: 'Initial admin setup is required before logging in.',
      });
      return;
    }

    const email = String(req.body?.email ?? '').trim();
    const password = String(req.body?.password ?? '');
    const rememberMe = Boolean(req.body?.rememberMe);

    if (!email || !password) {
      res.status(400).json({ ok: false, error: 'Enter both your admin email and password.' });
      return;
    }

    let valid = false;
    if (ctx.authMode === 'env') {
      const envCreds = getEnvCredentials();
      const emailMatches = normalizeEmailInput(email) === normalizeEmailInput(ctx.email);
      const passMatches = timingSafeStringEqual(password, envCreds.password);
      valid = emailMatches && passMatches;
    } else if (ctx.storedAccount) {
      const emailMatches = normalizeEmailInput(email) === normalizeEmailInput(ctx.storedAccount.email);
      const passMatches = verifyPasswordWithSalt(
        password,
        ctx.storedAccount.passwordSalt,
        ctx.storedAccount.passwordHash
      );
      valid = emailMatches && passMatches;
    }

    if (!valid) {
      recordFailure(clientKey);
      res.status(401).json({ ok: false, error: 'Invalid admin email or password.' });
      return;
    }

    clearFailures(clientKey);
    const session = issueSessionCookie(res, ctx, rememberMe);

    res.json({
      ok: true,
      user: { name: ctx.name, email: ctx.email, role: 'admin' },
      authMode: ctx.authMode,
      session: {
        expiresAt: new Date(session.exp).toISOString(),
        issuedAt: new Date(session.iat).toISOString(),
        rememberMe: session.rememberMe,
        sessionHours: ctx.sessionHours,
        tokenVersion: ctx.tokenVersion,
      },
    });
  });

  app.post('/api/admin/auth/logout', (req, res) => {
    if (!isOriginSafe(req)) {
      res.status(403).json({ ok: false, error: 'Cross-origin request blocked.' });
      return;
    }
    res.setHeader('Set-Cookie', buildClearAdminCookieHeader());
    res.json({ ok: true });
  });

  // Fail-closed guard: every /api/admin/* route below requires an authenticated admin session.
  app.use('/api/admin', requireAdminAuth);

  app.post('/api/admin/auth/change-password', requireAdminAuth, (req, res) => {
    const ctx = getEffectiveAuthContext();
    if (ctx.authMode === 'env') {
      res.status(400).json({
        ok: false,
        error:
          'Password is currently managed by the server ADMIN_PASSWORD environment secret. Update ADMIN_PASSWORD in your environment configuration to change it.',
      });
      return;
    }
    if (!ctx.storedAccount) {
      res.status(404).json({ ok: false, error: 'Admin account record not found.' });
      return;
    }

    const currentPassword = String(req.body?.currentPassword ?? '');
    const newPassword = String(req.body?.newPassword ?? '');

    if (!currentPassword || !newPassword) {
      res.status(400).json({ ok: false, error: 'Current password and new password are required.' });
      return;
    }
    if (newPassword.length < 8) {
      res.status(400).json({ ok: false, error: 'New password must be at least 8 characters long.' });
      return;
    }
    if (
      !verifyPasswordWithSalt(
        currentPassword,
        ctx.storedAccount.passwordSalt,
        ctx.storedAccount.passwordHash
      )
    ) {
      res.status(401).json({ ok: false, error: 'Current password is incorrect.' });
      return;
    }

    const { salt, hash } = hashPasswordWithSalt(newPassword);
    const updatedAccount: StoredAdminAccount = {
      ...ctx.storedAccount,
      passwordSalt: salt,
      passwordHash: hash,
      tokenVersion: (ctx.storedAccount.tokenVersion || 1) + 1,
      updatedAt: new Date().toISOString(),
    };
    writeStoredAdminAccount(updatedAccount);

    const activeSession = (req as Request & { adminSession?: SessionTokenPayload }).adminSession;
    const nextCtx = getEffectiveAuthContext();
    const session = issueSessionCookie(res, nextCtx, Boolean(activeSession?.rememberMe));

    res.json({
      ok: true,
      session: {
        expiresAt: new Date(session.exp).toISOString(),
        issuedAt: new Date(session.iat).toISOString(),
        rememberMe: session.rememberMe,
        sessionHours: nextCtx.sessionHours,
        tokenVersion: nextCtx.tokenVersion,
      },
    });
  });

  app.patch('/api/admin/auth/profile', requireAdminAuth, (req, res) => {
    const ctx = getEffectiveAuthContext();
    const name = typeof req.body?.name === 'string' ? req.body.name.trim() : ctx.name;
    const email = typeof req.body?.email === 'string' ? req.body.email.trim() : ctx.email;
    const requestedHours = req.body?.sessionHours;
    const allowedHours = [1, 8, 24, 168];
    const sessionHours =
      typeof requestedHours === 'number' && allowedHours.includes(requestedHours)
        ? requestedHours
        : ctx.sessionHours;

    if (name.length < 2) {
      res.status(400).json({ ok: false, error: 'Admin name must be at least 2 characters.' });
      return;
    }
    if (!isValidEmailFormat(email)) {
      res.status(400).json({ ok: false, error: 'Enter a valid email address.' });
      return;
    }

    if (ctx.authMode === 'env') {
      envProfileOverrides = { name, email, sessionHours };
    } else if (ctx.storedAccount) {
      const updatedAccount: StoredAdminAccount = {
        ...ctx.storedAccount,
        name,
        email,
        sessionHours,
        updatedAt: new Date().toISOString(),
      };
      writeStoredAdminAccount(updatedAccount);
    }

    const activeSession = (req as Request & { adminSession?: SessionTokenPayload }).adminSession;
    const nextCtx = getEffectiveAuthContext();
    const session = issueSessionCookie(res, nextCtx, Boolean(activeSession?.rememberMe));

    res.json({
      ok: true,
      user: { name: nextCtx.name, email: nextCtx.email, role: 'admin' },
      session: {
        expiresAt: new Date(session.exp).toISOString(),
        issuedAt: new Date(session.iat).toISOString(),
        rememberMe: session.rememberMe,
        sessionHours: nextCtx.sessionHours,
        tokenVersion: nextCtx.tokenVersion,
      },
    });
  });

  app.post('/api/admin/auth/revoke-sessions', requireAdminAuth, (_req, res) => {
    const ctx = getEffectiveAuthContext();
    if (ctx.authMode === 'env') {
      envTokenVersion += 1;
    } else if (ctx.storedAccount) {
      writeStoredAdminAccount({
        ...ctx.storedAccount,
        tokenVersion: (ctx.storedAccount.tokenVersion || 1) + 1,
        updatedAt: new Date().toISOString(),
      });
    }
    res.setHeader('Set-Cookie', buildClearAdminCookieHeader());
    res.json({ ok: true });
  });

  app.use('/api/admin', (_req, res) => {
    res.status(404).json({ ok: false, error: 'Admin API endpoint not found.' });
  });

  app.use('/api', (_req, res) => {
    res.status(404).json({ ok: false, error: 'API endpoint not found.' });
  });

  // --- Vite Dev Middleware / Production Static Serving ---
  const isProduction = process.env.NODE_ENV === 'production';

  if (!isProduction) {
    const { createServer: createViteServer } = await import('vite');
    const vite = await createViteServer({
      server: { middlewareMode: true },
      appType: 'spa',
    });
    app.use(vite.middlewares);
  } else {
    const distDir = path.resolve(__dirname, 'dist');
    app.use(express.static(distDir));
    app.get('*', (_req, res) => {
      const indexFile = path.join(distDir, 'index.html');
      if (fs.existsSync(indexFile)) {
        res.sendFile(indexFile);
      } else {
        res.status(404).send('Build output not found. Run npm run build first.');
      }
    });
  }

  const port = Number(process.env.PORT) || 3000;
  app.listen(port, '0.0.0.0', () => {
    console.log(`BRAHMA TECHNO server running on http://0.0.0.0:${port}`);
  });
}

startServer().catch((err) => {
  console.error('Failed to start server:', err);
  process.exit(1);
});
