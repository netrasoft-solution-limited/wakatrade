import type { Request } from 'express';
import {
  SessionService,
  tokenFromRequest,
  type AuthUser,
} from './session.service';

/** For routes open to guests: the signed-in user if there is a valid session, otherwise null. */
export async function optionalUser(
  sessions: SessionService,
  req: Request,
): Promise<AuthUser | null> {
  const token = tokenFromRequest(req);
  return token ? sessions.resolve(token) : null;
}

/** Reads a named cookie from the request. */
export function readCookie(req: Request, name: string): string | null {
  for (const part of (req.headers.cookie ?? '').split(';')) {
    const [k, ...v] = part.trim().split('=');
    if (k === name) return decodeURIComponent(v.join('='));
  }
  return null;
}
