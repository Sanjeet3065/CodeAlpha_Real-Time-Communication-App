import crypto from 'node:crypto';
import net from 'node:net';
import type { Request, Response, NextFunction } from 'express';
import { env } from '../config/env.js';
import { logger } from '../utils/logger.js';

/**
 * CONNECTLY — Worker-to-Backend Origin Authentication & Client IP Integrity Middleware
 * Phase 18 Sprint 06R (F-06Q-01)
 *
 * Security Invariants:
 * 1. Prohibits direct unauthorized access to the backend origin when PROXY_SECRET is configured.
 * 2. Compares incoming X-Proxy-Secret against PROXY_SECRET using constant-time crypto.timingSafeEqual.
 * 3. Never discloses credential values in audit logs or HTTP error responses.
 * 4. Extracts X-Verified-Client-IP only after successful origin authentication, validating its format.
 * 5. Overrides req.ip on the verified request so Express rate limiters, auth audits, and error handlers
 *    attribute traffic strictly to the verified client IP rather than arbitrary X-Forwarded-For headers.
 * 6. Exempts public health check probes (/health, /api/v1/health) so PaaS container lifecycle probes succeed.
 */

export function isValidIp(ip: string): boolean {
  return typeof ip === 'string' && net.isIP(ip.trim()) !== 0;
}

export function getVerifiedClientIp(req: Request): string {
  if (typeof (req as any).verifiedClientIp === 'string' && (req as any).verifiedClientIp) {
    return (req as any).verifiedClientIp;
  }
  if (typeof req.ip === 'string' && req.ip) {
    return req.ip;
  }
  if (typeof req.socket?.remoteAddress === 'string' && req.socket.remoteAddress) {
    return req.socket.remoteAddress;
  }
  return '127.0.0.1';
}

/**
 * Checks whether an incoming request path matches an exact legitimate health or readiness probe.
 * Supports exact paths and their trailing-slash variants (F-06S-05).
 * Does NOT permit broad prefix matching or traversal.
 */
export function isHealthRoute(rawPath: string): boolean {
  if (typeof rawPath !== 'string') return false;
  // Normalize trailing slash while preserving single-slash root
  const normalized = rawPath.length > 1 ? rawPath.replace(/\/+$/, '') : rawPath;

  const EXACT_HEALTH_PATHS = new Set([
    '/health',
    '/ready',
    '/health/ready',
    '/health/live',
    '/api/v1/health',
    '/api/v1/ready',
    '/api/v1/health/ready',
    '/api/v1/health/live',
    '/api/health',
    '/api/ready',
    '/api/health/ready',
    '/api/health/live',
  ]);

  return EXACT_HEALTH_PATHS.has(normalized);
}

export interface OriginVerificationResult {
  allowed: boolean;
  statusCode?: 403 | 500;
  code?: string;
  message?: string;
  verifiedClientIp?: string;
}

/**
 * Shared origin verification for Express HTTP, Socket.IO handshake, and LiveKit WebSocket upgrades.
 */
export function verifyHttpOriginHeaders(
  rawPath: string,
  headers: Record<string, string | string[] | undefined>,
  options?: { proxySecretOverride?: string; remoteIp?: string; method?: string }
): OriginVerificationResult {
  const isProduction = env.NODE_ENV === 'production';
  const isDirectMode =
    options?.proxySecretOverride === undefined && env.ORIGIN_AUTH_MODE === 'direct';
  const activeSecret =
    options?.proxySecretOverride !== undefined ? options.proxySecretOverride : env.PROXY_SECRET;

  if (isProduction && !isDirectMode && (!activeSecret || !activeSecret.trim())) {
    logger.error('[OriginAuth] CRITICAL CONFIGURATION ERROR: PROXY_SECRET is missing in production mode.');
    return {
      allowed: false,
      statusCode: 500,
      code: 'ORIGIN_AUTH_MISCONFIGURED',
      message: 'Origin authentication is misconfigured on backend.',
    };
  }

  if (!activeSecret) {
    return { allowed: true };
  }

  if (isHealthRoute(rawPath)) {
    return { allowed: true };
  }

  const rawProvidedSecret = headers['x-proxy-secret'];
  if (typeof rawProvidedSecret !== 'string' || !rawProvidedSecret) {
    logger.warn('[OriginAuth] Blocked direct request to backend origin: missing X-Proxy-Secret', {
      path: rawPath,
      method: options?.method,
      remoteIp: options?.remoteIp,
    });
    return {
      allowed: false,
      statusCode: 403,
      code: 'ORIGIN_AUTHENTICATION_REQUIRED',
      message:
        'Direct access to backend origin is forbidden. Requests must route through authorized reverse proxy.',
    };
  }

  const expectedBuf = Buffer.from(activeSecret, 'utf-8');
  const providedBuf = Buffer.from(rawProvidedSecret, 'utf-8');
  const isSecretValid =
    expectedBuf.length === providedBuf.length &&
    crypto.timingSafeEqual(expectedBuf, providedBuf);

  if (!isSecretValid) {
    logger.warn('[OriginAuth] Blocked request to backend origin: invalid X-Proxy-Secret', {
      path: rawPath,
      method: options?.method,
      remoteIp: options?.remoteIp,
    });
    return {
      allowed: false,
      statusCode: 403,
      code: 'ORIGIN_AUTHENTICATION_FAILED',
      message: 'Invalid reverse proxy origin credential.',
    };
  }

  const rawVerifiedIp = headers['x-verified-client-ip'];
  let verifiedClientIp: string | undefined;
  if (typeof rawVerifiedIp === 'string') {
    const trimmedIp = rawVerifiedIp.trim();
    if (isValidIp(trimmedIp)) {
      verifiedClientIp = trimmedIp;
    }
  }

  return { allowed: true, verifiedClientIp };
}

export function createOriginAuthMiddleware(options?: {
  proxySecretOverride?: string;
  enforceInTest?: boolean;
}) {
  return function originAuthMiddleware(req: Request, res: Response, next: NextFunction): void {
    const result = verifyHttpOriginHeaders(req.path || '', req.headers, {
      proxySecretOverride: options?.proxySecretOverride,
      remoteIp: req.socket?.remoteAddress,
      method: req.method,
    });

    if (!result.allowed) {
      res.status(result.statusCode || 403).json({
        status: result.statusCode || 403,
        code: result.code || 'ORIGIN_AUTHENTICATION_FAILED',
        message: result.message || 'Origin authentication failed.',
        timestamp: new Date().toISOString(),
      });
      return;
    }

    if (result.verifiedClientIp) {
      (req as any).verifiedClientIp = result.verifiedClientIp;
      Object.defineProperty(req, 'ip', {
        value: result.verifiedClientIp,
        configurable: true,
        writable: true,
      });
    }

    return next();
  };
}
