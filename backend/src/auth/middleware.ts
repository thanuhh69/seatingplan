import type { FastifyReply, FastifyRequest } from 'fastify';
import type { UserRole } from '@prisma/client';
import { verifyAccessToken, type AuthTokenPayload } from './jwt.js';

declare module 'fastify' {
  interface FastifyRequest {
    authUser?: AuthTokenPayload;
  }
}

export async function authenticate(
  request: FastifyRequest,
  reply: FastifyReply
): Promise<void> {
  const header = request.headers.authorization;
  if (!header || !header.startsWith('Bearer ')) {
    await reply.code(401).send({
      error: 'Unauthorized',
      message: 'Missing or invalid Authorization header'
    });
    return;
  }

  const token = header.slice('Bearer '.length).trim();
  if (!token) {
    await reply.code(401).send({
      error: 'Unauthorized',
      message: 'Bearer token is empty'
    });
    return;
  }

  try {
    request.authUser = verifyAccessToken(token);
  } catch {
    await reply.code(401).send({
      error: 'Unauthorized',
      message: 'Invalid or expired authentication token'
    });
    return;
  }
}

export function requireRoles(...allowedRoles: UserRole[]) {
  return async function roleGuard(
    request: FastifyRequest,
    reply: FastifyReply
  ): Promise<void> {
    if (!request.authUser) {
      await authenticate(request, reply);
      if (reply.sent || !request.authUser) {
        return;
      }
    }

    if (!allowedRoles.includes(request.authUser.role)) {
      await reply.code(403).send({
        error: 'Forbidden',
        message: `Requires one of roles: ${allowedRoles.join(', ')}`
      });
      return;
    }
  };
}
