import cors from 'cors';
import type { NextFunction, Request, RequestHandler, Response } from 'express';
import rateLimit from 'express-rate-limit';
import helmet from 'helmet';
import multer from 'multer';
import type { ZodTypeAny } from 'zod';
import type { UserRole } from '../../shared/types.ts';
import {
  ALLOWED_ROLES,
  DEFAULT_ACTOR_BY_ROLE,
  SECURITY_CONSTANTS,
} from '../../src/shared/constants.ts';
import { readCache } from '../utils/cache.ts';
import { AppError, ForbiddenError, ValidationError } from '../utils/errors.ts';
import { logger } from '../utils/logger.ts';
import { isSafeUploadFilename, sanitizeString } from '../utils/sanitize.ts';

export interface ActorContext {
  role: UserRole;
  actor: string;
}

/**
 * Extracts and validates the active user role and sanitized actor display name
 * from request headers, defaulting safely when omitted.
 */
export function getActorContext(req: Request): ActorContext {
  const rawRole = String(req.header('x-demo-role') || 'DMO').toUpperCase() as UserRole;
  const role: UserRole = ALLOWED_ROLES.includes(rawRole) ? rawRole : 'DMO';
  const rawActor = req.header('x-demo-actor');
  const sanitizedActor = rawActor ? sanitizeString(rawActor, 80) : '';
  const actor = sanitizedActor || DEFAULT_ACTOR_BY_ROLE[role];
  return { role, actor };
}

/**
 * Express middleware enforcing role-based access control (RBAC) for protected endpoints.
 * Rejects unauthorized roles with HTTP 403 Forbidden.
 */
export function requireRole(allowedRoles: readonly UserRole[]): RequestHandler {
  return (req: Request, _res: Response, next: NextFunction): void => {
    const { role } = getActorContext(req);
    if (!allowedRoles.includes(role)) {
      next(
        new ForbiddenError(
          `Role '${role}' is not authorized to perform this action. Permitted roles: ${allowedRoles.join(', ')}.`
        )
      );
      return;
    }
    next();
  };
}

/**
 * Configures Helmet HTTP security headers including an explicit Content-Security-Policy
 * permitting OpenStreetMap/CartoDB map tiles, Google Fonts, and AI Studio iframe framing.
 */
export function createHelmetMiddleware(): RequestHandler {
  return helmet({
    contentSecurityPolicy: {
      useDefaults: false,
      directives: {
        defaultSrc: ["'self'"],
        scriptSrc: ["'self'", "'unsafe-inline'"],
        styleSrc: ["'self'", "'unsafe-inline'", 'https://fonts.googleapis.com'],
        fontSrc: ["'self'", 'data:', 'https://fonts.gstatic.com'],
        imgSrc: [
          "'self'",
          'data:',
          'blob:',
          'https://*.tile.openstreetmap.org',
          'https://*.basemaps.cartocdn.com',
        ],
        connectSrc: ["'self'", 'https://api.open-meteo.com'],
        objectSrc: ["'none'"],
        baseUri: ["'self'"],
        formAction: ["'self'"],
        frameAncestors: [
          "'self'",
          'https://aistudio.google.com',
          'https://*.google.com',
          'https://*.run.app',
          'https://*.googleusercontent.com',
        ],
      },
    },
    xContentTypeOptions: true,
    frameguard: { action: 'sameorigin' },
    referrerPolicy: { policy: 'strict-origin-when-cross-origin' },
    crossOriginEmbedderPolicy: false,
    crossOriginResourcePolicy: { policy: 'cross-origin' },
  });
}

function isOriginAllowed(origin: string, explicitAllowlist: string[]): boolean {
  if (explicitAllowlist.includes(origin)) return true;
  try {
    const parsed = new URL(origin);
    if (parsed.protocol !== 'http:' && parsed.protocol !== 'https:') return false;
    const host = parsed.hostname.toLowerCase();
    if (host === 'localhost' || host === '127.0.0.1') return true;
    if (host.endsWith('.onrender.com') || host.endsWith('.run.app')) return true;
    if (host === 'aistudio.google.com' || host.endsWith('.googleusercontent.com')) return true;
    return false;
  } catch {
    return false;
  }
}

/**
 * Configures CORS using the `ALLOWED_ORIGINS` allowlist environment variable
 * with safe localhost / Render / Cloud Run fallbacks (never wildcard `*`).
 */
export function createCorsMiddleware(): RequestHandler {
  const explicitOrigins = (process.env.ALLOWED_ORIGINS || '')
    .split(',')
    .map((o) => o.trim())
    .filter(Boolean);

  return cors({
    origin: (origin, callback) => {
      if (!origin) {
        callback(null, true);
        return;
      }
      if (isOriginAllowed(origin, explicitOrigins)) {
        callback(null, true);
        return;
      }
      callback(new ForbiddenError(`Origin '${origin}' is not allowed by CORS policy.`));
    },
    methods: ['GET', 'POST', 'PUT', 'PATCH', 'DELETE', 'OPTIONS'],
    allowedHeaders: ['Content-Type', 'Authorization', 'x-demo-role', 'x-demo-actor'],
    credentials: false,
    maxAge: 600,
  });
}

/** Standard API rate limiter: 120 requests per minute per client IP. */
export function createStandardApiLimiter(): RequestHandler {
  return rateLimit({
    windowMs: SECURITY_CONSTANTS.RATE_LIMIT_WINDOW_MS,
    limit: SECURITY_CONSTANTS.RATE_LIMIT_STANDARD_MAX,
    standardHeaders: 'draft-7',
    legacyHeaders: false,
    message: {
      error: 'Too many API requests. Please wait a minute before retrying.',
      code: 'RATE_LIMITED',
    },
  });
}

/** Strict rate limiter for AI ingestion and heavy simulation endpoints: 30 requests per minute. */
export function createStrictApiLimiter(): RequestHandler {
  return rateLimit({
    windowMs: SECURITY_CONSTANTS.RATE_LIMIT_WINDOW_MS,
    limit: SECURITY_CONSTANTS.RATE_LIMIT_STRICT_MAX,
    standardHeaders: 'draft-7',
    legacyHeaders: false,
    message: {
      error: 'Rate limit exceeded for ingestion/simulation endpoint. Please wait before retrying.',
      code: 'RATE_LIMITED',
    },
  });
}

/** Strict Multer upload handler enforcing 5MB max size, MIME allowlist, and safe filenames. */
export const secureMediaUpload = multer({
  storage: multer.memoryStorage(),
  limits: {
    fileSize: SECURITY_CONSTANTS.MAX_UPLOAD_BYTES,
    files: 1,
  },
  fileFilter: (_req, file, cb) => {
    if (!isSafeUploadFilename(file.originalname)) {
      cb(
        new ValidationError(
          'Uploaded filename contains invalid or path-traversal characters. Rename the file and try again.'
        )
      );
      return;
    }
    if (!SECURITY_CONSTANTS.ALLOWED_UPLOAD_MIMES.includes(file.mimetype)) {
      cb(
        new ValidationError(
          'Unsupported media type. Permitted formats: JPEG, PNG, MP3, WAV, or WebM audio.'
        )
      );
      return;
    }
    cb(null, true);
  },
});

/** Validates `req.body` against a Zod schema and replaces it with parsed output. */
export function validateBody<T extends ZodTypeAny>(schema: T): RequestHandler {
  return (req: Request, res: Response, next: NextFunction): void => {
    const parsed = schema.safeParse(req.body);
    if (!parsed.success) {
      next(
        new ValidationError(
          'Request body validation failed.',
          parsed.error.issues.map((i) => ({
            path: i.path.join('.') || 'body',
            message: i.message,
          }))
        )
      );
      return;
    }
    req.body = parsed.data;
    res.locals.validatedBody = parsed.data;
    next();
  };
}

/** Validates `req.query` against a Zod schema and stores parsed output on `res.locals.validatedQuery`. */
export function validateQuery<T extends ZodTypeAny>(schema: T): RequestHandler {
  return (req: Request, res: Response, next: NextFunction): void => {
    const parsed = schema.safeParse(req.query);
    if (!parsed.success) {
      next(
        new ValidationError(
          'Query parameter validation failed.',
          parsed.error.issues.map((i) => ({
            path: i.path.join('.') || 'query',
            message: i.message,
          }))
        )
      );
      return;
    }
    res.locals.validatedQuery = parsed.data;
    next();
  };
}

/** Validates `req.params` against a Zod schema and stores parsed output on `res.locals.validatedParams`. */
export function validateParams<T extends ZodTypeAny>(schema: T): RequestHandler {
  return (req: Request, res: Response, next: NextFunction): void => {
    const parsed = schema.safeParse(req.params);
    if (!parsed.success) {
      next(
        new ValidationError(
          'Path parameter validation failed.',
          parsed.error.issues.map((i) => ({
            path: i.path.join('.') || 'params',
            message: i.message,
          }))
        )
      );
      return;
    }
    res.locals.validatedParams = parsed.data;
    next();
  };
}

/** Automatically invalidates the in-memory read cache whenever any mutating HTTP verb executes. */
export function invalidateCacheOnMutation(
  req: Request,
  res: Response,
  next: NextFunction
): void {
  if (
    req.method === 'POST' ||
    req.method === 'PUT' ||
    req.method === 'PATCH' ||
    req.method === 'DELETE'
  ) {
    res.on('finish', () => {
      if (res.statusCode < 400) {
        readCache.invalidate();
      }
    });
  }
  next();
}

/**
 * Centralized Express API error handler. Logs structured error diagnostics server-side
 * while ensuring zero stack traces, SQL fragments, or internal paths leak to clients.
 */
export function centralErrorHandler(
  err: unknown,
  req: Request,
  res: Response,
  _next: NextFunction
): void {
  if (err instanceof AppError) {
    if (err.statusCode >= 500) {
      logger.error('Operational server error', {
        path: req.path,
        method: req.method,
        code: err.code,
        message: err.message,
      });
    } else {
      logger.warn('Rejected API request', {
        path: req.path,
        method: req.method,
        status: err.statusCode,
        code: err.code,
        message: err.message,
      });
    }

    const body: Record<string, unknown> = {
      error: err.message,
      code: err.code,
    };
    if (err.details !== undefined) {
      body.details = err.details;
    }
    res.status(err.statusCode).json(body);
    return;
  }

  if (err instanceof multer.MulterError) {
    const status = err.code === 'LIMIT_FILE_SIZE' ? 413 : 400;
    const message =
      err.code === 'LIMIT_FILE_SIZE'
        ? 'Uploaded file exceeds the 5 MB maximum size limit.'
        : 'Invalid file upload request.';
    logger.warn('Upload rejected by Multer', {
      path: req.path,
      code: err.code,
    });
    res.status(status).json({ error: message, code: 'UPLOAD_ERROR' });
    return;
  }

  if (
    err instanceof SyntaxError &&
    typeof (err as unknown as Record<string, unknown>).status === 'number' &&
    (err as unknown as Record<string, unknown>).status === 400
  ) {
    res.status(400).json({
      error: 'Malformed JSON payload.',
      code: 'INVALID_JSON',
    });
    return;
  }

  logger.error('Unhandled API exception', {
    path: req.path,
    method: req.method,
    errorName: err instanceof Error ? err.name : typeof err,
    errorMessage: err instanceof Error ? err.message : String(err),
    stack: err instanceof Error ? err.stack : undefined,
  });

  res.status(500).json({
    error: 'Internal server error',
    code: 'INTERNAL_ERROR',
  });
}
