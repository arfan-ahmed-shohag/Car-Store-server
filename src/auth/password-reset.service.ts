import { BadRequestException, Injectable, Logger } from '@nestjs/common';
import { Cron, CronExpression } from '@nestjs/schedule';
import { createHash, randomBytes } from 'node:crypto';
import { AppConfig } from '../config/app-config.service';
import { MailService } from '../mail/mail.module';
import { PrismaService } from '../prisma/prisma.service';
import { PasswordService } from './password.service';
import { TokenService } from './token.service';

/** One email per account per minute, whatever IP asks (the route also limits per IP). */
const RESEND_COOLDOWN_MS = 60_000;
const INVALID_LINK = 'This reset link is invalid or has expired. Please request a new one.';

const hashToken = (raw: string) => createHash('sha256').update(raw).digest('hex');

@Injectable()
export class PasswordResetService {
  private readonly logger = new Logger(PasswordResetService.name);

  constructor(
    private readonly prisma: PrismaService,
    private readonly passwords: PasswordService,
    private readonly tokens: TokenService,
    private readonly mail: MailService,
    private readonly config: AppConfig,
  ) {}

  /**
   * Always resolves the same way, so the response never reveals whether an email is
   * registered. The email itself is sent in the background for the same reason (timing).
   */
  async requestReset(email: string, ip: string | undefined): Promise<void> {
    const user = await this.prisma.user.findUnique({
      where: { email },
      select: { id: true, firstName: true, email: true, status: true, deletedAt: true },
    });
    if (!user || user.deletedAt || user.status !== 'ACTIVE') return;

    const recent = await this.prisma.passwordResetToken.findFirst({
      where: { userId: user.id, createdAt: { gt: new Date(Date.now() - RESEND_COOLDOWN_MS) } },
      select: { id: true },
    });
    if (recent) return;

    const raw = randomBytes(32).toString('base64url');
    const minutes = this.config.get('PASSWORD_RESET_TTL_MINUTES');
    // Only the newest link works: older unused ones are removed.
    await this.prisma.$transaction([
      this.prisma.passwordResetToken.deleteMany({ where: { userId: user.id, usedAt: null } }),
      this.prisma.passwordResetToken.create({
        data: { userId: user.id, tokenHash: hashToken(raw), expiresAt: new Date(Date.now() + minutes * 60_000), ip: ip?.slice(0, 64) },
      }),
    ]);

    const link = `${this.config.get('CLIENT_URL')}/reset-password?token=${raw}`;
    this.mail
      .send(this.mail.passwordResetMessage(user.email, user.firstName, link, minutes))
      .catch((error: Error) => this.logger.error(`Password reset email failed: ${error.message}`));
  }

  /** Lets the reset page tell the user early that a link is dead, before they type a password. */
  async isValid(raw: string): Promise<boolean> {
    const token = await this.prisma.passwordResetToken.findUnique({
      where: { tokenHash: hashToken(raw) },
      select: { usedAt: true, expiresAt: true, user: { select: { status: true, deletedAt: true } } },
    });
    return !!token && !token.usedAt && token.expiresAt > new Date() && token.user.status === 'ACTIVE' && !token.user.deletedAt;
  }

  /** Sets the new password, unlocks the account and signs the user out of every session. */
  async reset(raw: string, password: string): Promise<void> {
    const tokenHash = hashToken(raw);
    const token = await this.prisma.passwordResetToken.findUnique({
      where: { tokenHash },
      select: { id: true, userId: true, usedAt: true, expiresAt: true, user: { select: { status: true, deletedAt: true } } },
    });
    if (!token || token.usedAt || token.expiresAt <= new Date() || token.user.status !== 'ACTIVE' || token.user.deletedAt) {
      throw new BadRequestException(INVALID_LINK);
    }

    const passwordHash = await this.passwords.hash(password);
    await this.prisma.$transaction(async (tx) => {
      // Conditional claim: two concurrent submissions of the same link cannot both succeed.
      const { count } = await tx.passwordResetToken.updateMany({
        where: { id: token.id, usedAt: null, expiresAt: { gt: new Date() } },
        data: { usedAt: new Date() },
      });
      if (count === 0) throw new BadRequestException(INVALID_LINK);
      await tx.user.update({
        where: { id: token.userId },
        data: { passwordHash, tokenVersion: { increment: 1 }, failedLoginAttempts: 0, lockedUntil: null },
      });
      await tx.passwordResetToken.deleteMany({ where: { userId: token.userId, usedAt: null } });
    });
    await this.tokens.revokeAllForUser(token.userId);
  }

  @Cron(CronExpression.EVERY_DAY_AT_3AM)
  async purgeExpired(): Promise<void> {
    const { count } = await this.prisma.passwordResetToken.deleteMany({
      where: { OR: [{ expiresAt: { lt: new Date() } }, { usedAt: { not: null } }] },
    });
    if (count) this.logger.log(`Removed ${count} used or expired password reset tokens`);
  }
}
