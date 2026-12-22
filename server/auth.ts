import type { Request, Response, NextFunction } from 'express';
import jwt from 'jsonwebtoken';
import crypto from 'node:crypto';
import { JWT_SECRET } from './config.ts';
import { db } from './db.ts';

export interface AuthedRequest extends Request {
  user?: any;
  token?: string;
  ipHash?: string;
}

export function signToken(userId: number): string {
  return jwt.sign({ sub: String(userId) }, JWT_SECRET, { expiresIn: '30d' });
}

export function verifyToken(token: string): number | null {
  try {
    const payload = jwt.verify(token, JWT_SECRET) as jwt.JwtPayload;
    const id = Number(payload.sub);
    return Number.isFinite(id) ? id : null;
  } catch {
    return null;
  }
}

export function getIpHash(req: Request): string {
  const ip = req.ip || req.socket.remoteAddress || 'unknown';
  return crypto.createHash('sha256').update(`${ip}|${JWT_SECRET}`).digest('hex').slice(0, 32);
}

export function attachUser(req: AuthedRequest, _res: Response, next: NextFunction): void {
  req.ipHash = getIpHash(req);
  const header = req.headers.authorization || '';
  if (header.startsWith('Bearer ')) {
    const token = header.slice(7).trim();
    const userId = verifyToken(token);
    if (userId) {
      req.user = db.prepare('SELECT * FROM users WHERE id = ?').get(userId);
      req.token = token;
    }
  }
  next();
}

export function requireAuth(req: AuthedRequest, res: Response, next: NextFunction): void {
  if (!req.user) {
    res.status(401).json({ error: 'Log in to continue.' });
    return;
  }
  if (req.user.suspended) {
    res.status(403).json({ error: 'Your account is suspended. Contact the stage admin.' });
    return;
  }
  next();
}

export function requireRole(...roles: string[]) {
  return (req: AuthedRequest, res: Response, next: NextFunction): void => {
    if (!req.user) {
      res.status(401).json({ error: 'Log in to continue.' });
      return;
    }
    if (req.user.suspended) {
      res.status(403).json({ error: 'Your account is suspended. Contact the stage admin.' });
      return;
    }
    if (!roles.includes(req.user.role)) {
      res.status(403).json({ error: 'You do not have access to this action.' });
      return;
    }
    next();
  };
}
