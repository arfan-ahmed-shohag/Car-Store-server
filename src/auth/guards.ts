import { CanActivate, ExecutionContext, ForbiddenException, Injectable, UnauthorizedException } from '@nestjs/common';
import { Reflector } from '@nestjs/core';
import type { Request } from 'express';
import type { Role } from '../generated/prisma/client';
import { AuthUser, IS_PUBLIC_KEY, ROLES_KEY } from '../common/decorators';
import { PrismaService } from '../prisma/prisma.service';
import { TokenService } from './token.service';

/**
 * Global guard: every route needs a valid Bearer access token unless marked @Public().
 * The user row is re-read on each request (primary-key lookup) so blocking a user,
 * deleting them or changing their password takes effect immediately.
 */
@Injectable()
export class JwtAuthGuard implements CanActivate {
  constructor(
    private readonly reflector: Reflector,
    private readonly tokens: TokenService,
    private readonly prisma: PrismaService,
  ) {}

  async canActivate(context: ExecutionContext): Promise<boolean> {
    const isPublic = this.reflector.getAllAndOverride<boolean>(IS_PUBLIC_KEY, [context.getHandler(), context.getClass()]);
    const request = context.switchToHttp().getRequest<Request & { user?: AuthUser }>();
    const token = extractBearer(request);

    if (!token) {
      if (isPublic) return true;
      throw new UnauthorizedException('Please sign in to continue');
    }

    let payload;
    try {
      payload = this.tokens.verifyAccessToken(token);
    } catch (error) {
      if (isPublic) return true; // public routes still work with a stale token
      throw error;
    }

    const user = await this.prisma.user.findUnique({
      where: { id: payload.sub },
      select: { id: true, email: true, role: true, status: true, tokenVersion: true, deletedAt: true },
    });
    const valid = user && !user.deletedAt && user.status === 'ACTIVE' && user.tokenVersion === payload.tv;
    if (!valid) {
      if (isPublic) return true;
      throw new UnauthorizedException('Your session has expired. Please sign in again.');
    }

    request.user = { id: user.id, email: user.email, role: user.role };
    return true;
  }
}

/** Global guard enforcing @Roles(...). Runs after JwtAuthGuard. */
@Injectable()
export class RolesGuard implements CanActivate {
  constructor(private readonly reflector: Reflector) {}

  canActivate(context: ExecutionContext): boolean {
    const roles = this.reflector.getAllAndOverride<Role[] | undefined>(ROLES_KEY, [context.getHandler(), context.getClass()]);
    if (!roles?.length) return true;
    const user = context.switchToHttp().getRequest<Request & { user?: AuthUser }>().user;
    if (!user) throw new UnauthorizedException('Please sign in to continue');
    if (!roles.includes(user.role)) throw new ForbiddenException('You do not have permission to do this');
    return true;
  }
}

function extractBearer(request: Request): string | undefined {
  const header = request.headers.authorization;
  if (!header) return undefined;
  const [scheme, value] = header.split(' ');
  if (scheme?.toLowerCase() !== 'bearer' || !value || value.length > 2048) return undefined;
  return value;
}
