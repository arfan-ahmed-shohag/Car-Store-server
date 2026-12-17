import { Injectable, Logger, UnauthorizedException } from '@nestjs/common';
import { JwtService } from '@nestjs/jwt';
import { Cron, CronExpression } from '@nestjs/schedule';
import { createHash, randomBytes, randomUUID } from 'node:crypto';
import type { Role } from '../generated/prisma/client';
import { AppConfig } from '../config/app-config.service';
import { PrismaService } from '../prisma/prisma.service';

export interface AccessTokenPayload {
  sub: string;
  email: string;
  role: Role;
  /** User.tokenVersion at issue time; a mismatch means the token was revoked. */
  tv: number;
}

export interface SessionContext {
  userAgent?: string;
  ip?: string;
}

/** Two tabs refreshing at the same moment is normal, not theft: allow a short grace window. */
const ROTATION_GRACE_MS = 10_000;

@Injectable()
export class TokenService {
  private readonly logger = new Logger(TokenService.name);

  constructor(
    private readonly jwt: JwtService,
    private readonly prisma: PrismaService,
    private readonly config: AppConfig,
  ) {}

  signAccessToken(user: { id: string; email: string; role: Role; tokenVersion: number }): string {
    const payload: AccessTokenPayload = { sub: user.id, email: user.email, role: user.role, tv: user.tokenVersion };
    return this.jwt.sign(payload);
  }

  verifyAccessToken(token: string): AccessTokenPayload {
    try {
      return this.jwt.verify<AccessTokenPayload>(token);
    } catch {
      throw new UnauthorizedException('Your session has expired. Please sign in again.');
    }
  }

  get refreshTtlMs(): number {
    return this.config.get('REFRESH_TOKEN_TTL_DAYS') * 24 * 60 * 60 * 1000;
  }

  /** Creates an opaque refresh token. Only its SHA-256 hash is stored. */
  async issueRefreshToken(userId: string, context: SessionContext, familyId: string = randomUUID()): Promise<string> {
    const raw = randomBytes(32).toString('base64url');
    await this.prisma.refreshToken.create({
      data: {
        userId,
        familyId,
        tokenHash: this.hash(raw),
        expiresAt: new Date(Date.now() + this.refreshTtlMs),
        userAgent: context.userAgent?.slice(0, 255),
        ip: context.ip?.slice(0, 64),
      },
    });
    return raw;
  }

  /**
   * Exchanges a refresh token for a new one (rotation). Presenting a token that was
   * already rotated or revoked means it leaked, so the whole family is revoked.
   */
  async rotateRefreshToken(raw: string, context: SessionContext): Promise<{ userId: string; refreshToken: string }> {
    const invalid = new UnauthorizedException('Your session has expired. Please sign in again.');
    if (!raw || raw.length > 100) throw invalid;

    const stored = await this.prisma.refreshToken.findUnique({ where: { tokenHash: this.hash(raw) } });
    if (!stored || stored.expiresAt <= new Date() || stored.revokedAt) {
      if (stored?.revokedAt) await this.revokeFamily(stored.familyId);
      throw invalid;
    }

    if (stored.rotatedAt) {
      if (Date.now() - stored.rotatedAt.getTime() > ROTATION_GRACE_MS) {
        this.logger.warn(`Refresh token reuse detected for user ${stored.userId}; revoking session family`);
        await this.revokeFamily(stored.familyId);
        throw invalid;
      }
    } else {
      // Conditional update: only one concurrent request can win the rotation.
      await this.prisma.refreshToken.updateMany({
        where: { id: stored.id, rotatedAt: null },
        data: { rotatedAt: new Date() },
      });
    }

    const refreshToken = await this.issueRefreshToken(stored.userId, context, stored.familyId);
    return { userId: stored.userId, refreshToken };
  }

  async revokeByRawToken(raw: string | undefined): Promise<void> {
    if (!raw || raw.length > 100) return;
    const stored = await this.prisma.refreshToken.findUnique({ where: { tokenHash: this.hash(raw) }, select: { familyId: true } });
    if (stored) await this.revokeFamily(stored.familyId);
  }

  async revokeAllForUser(userId: string): Promise<void> {
    await this.prisma.refreshToken.updateMany({ where: { userId, revokedAt: null }, data: { revokedAt: new Date() } });
  }

  private async revokeFamily(familyId: string): Promise<void> {
    await this.prisma.refreshToken.updateMany({ where: { familyId, revokedAt: null }, data: { revokedAt: new Date() } });
  }

  private hash(raw: string): string {
    return createHash('sha256').update(raw).digest('hex');
  }

  /**
   * Keeps the table small: expired and long-revoked tokens are deleted nightly.
   * Rotated tokens are kept until they expire so later reuse is still detected.
   */
  @Cron(CronExpression.EVERY_DAY_AT_3AM)
  async purgeExpiredTokens(): Promise<void> {
    const cutoff = new Date(Date.now() - 24 * 60 * 60 * 1000);
    const { count } = await this.prisma.refreshToken.deleteMany({
      where: { OR: [{ expiresAt: { lt: new Date() } }, { revokedAt: { lt: cutoff } }] },
    });
    if (count) this.logger.log(`Purged ${count} refresh tokens`);
  }
}
