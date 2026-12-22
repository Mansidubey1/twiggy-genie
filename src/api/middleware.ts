import type { NextFunction, Request, Response } from 'express';
import { config } from '../config/env.js';
import { authenticateBearerToken } from '../services/authService.js';
import { AppError } from '../services/errors.js';
import type { AuthUserContext } from '../shared/types.js';

declare global {
  namespace Express {
    interface Request {
      twiggyAuth?: AuthUserContext;
      rawBearerToken?: string;
    }
  }
}

export function extractBearer(req: Request): string | null {
  const header = req.headers.authorization;
  if (!header || !header.startsWith('Bearer ')) return null;
  const token = header.slice('Bearer '.length).trim();
  return token || null;
}

export function requireAuth(req: Request, _res: Response, next: NextFunction): void {
  const rawToken = extractBearer(req);
  if (!rawToken) {
    next(new AppError(401, 'UNAUTHORIZED', 'Authorization: Bearer <token> header is required.'));
    return;
  }
  try {
    req.twiggyAuth = authenticateBearerToken(rawToken);
    req.rawBearerToken = rawToken;
    next();
  } catch (err) {
    next(err);
  }
}

interface Bucket {
  count: number;
  resetAt: number;
}

export function createRateLimiter(maxRequests: number, windowMs: number) {
  const buckets = new Map<string, Bucket>();

  return (req: Request, res: Response, next: NextFunction): void => {
    const key = req.ip || req.socket.remoteAddress || 'unknown';
    const now = Date.now();
    const existing = buckets.get(key);

    if (!existing || existing.resetAt <= now) {
      buckets.set(key, { count: 1, resetAt: now + windowMs });
      next();
      return;
    }

    if (existing.count >= maxRequests) {
      const retrySec = Math.ceil((existing.resetAt - now) / 1000);
      res.setHeader('Retry-After', String(retrySec));
      res.status(429).json({
        error: { code: 'RATE_LIMITED', message: 'Too many requests. Please slow down and try again.' },
      });
      return;
    }

    existing.count++;
    next();
  };
}

export function securityHeaders(_req: Request, res: Response, next: NextFunction): void {
  res.setHeader('X-Content-Type-Options', 'nosniff');
  res.setHeader('X-Frame-Options', 'DENY');
  res.setHeader('Referrer-Policy', 'strict-origin-when-cross-origin');
  next();
}

export function safeErrorHandler(
  err: unknown,
  _req: Request,
  res: Response,
  _next: NextFunction
): void {
  if (err instanceof AppError) {
    res.status(err.statusCode).json({
      error: {
        code: err.code,
        message: err.message,
        ...(err.details ? { details: err.details } : {}),
      },
    });
    return;
  }

  // Never log tokens, authorization headers, or passwords
  if (config.nodeEnv !== 'test') {
    const msg = err instanceof Error ? err.message : 'Unexpected server error';
    console.error(`[API_ERROR] ${msg}`);
  }

  res.status(500).json({
    error: { code: 'INTERNAL_ERROR', message: 'An unexpected error occurred.' },
  });
}
