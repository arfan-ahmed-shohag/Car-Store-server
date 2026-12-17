import {
  BadRequestException,
  ConflictException,
  ForbiddenException,
  HttpException,
  HttpStatus,
  Injectable,
  UnauthorizedException,
} from '@nestjs/common';
import { Prisma } from '../generated/prisma/client';
import { AppConfig } from '../config/app-config.service';
import { PrismaService } from '../prisma/prisma.service';
import { publicUserSelect, toPublicUser, type PublicUser } from '../users/user.mapper';
import { ChangePasswordDto, LoginDto, RegisterDto } from './dto/auth.dto';
import { PasswordService } from './password.service';
import { SessionContext, TokenService } from './token.service';

export interface AuthResult {
  accessToken: string;
  refreshToken: string;
  user: PublicUser;
}

const INVALID_CREDENTIALS = 'Invalid email or password';

@Injectable()
export class AuthService {
  constructor(
    private readonly prisma: PrismaService,
    private readonly passwords: PasswordService,
    private readonly tokens: TokenService,
    private readonly config: AppConfig,
  ) {}

  async register(dto: RegisterDto, context: SessionContext): Promise<AuthResult> {
    if (dto.confirmPassword !== undefined && dto.confirmPassword !== dto.password) {
      throw new BadRequestException('Password and confirm password must match');
    }
    const passwordHash = await this.passwords.hash(dto.password);
    try {
      const user = await this.prisma.user.create({
        data: {
          firstName: dto.firstName,
          lastName: dto.lastName,
          email: dto.email,
          phoneNumber: dto.phoneNumber,
          passwordHash,
        },
        select: { ...publicUserSelect, tokenVersion: true },
      });
      return this.startSession(user, context);
    } catch (error) {
      if (error instanceof Prisma.PrismaClientKnownRequestError && error.code === 'P2002') {
        throw new ConflictException('An account with this email already exists');
      }
      throw error;
    }
  }

  /**
   * Brute-force protection, layer 2 (layer 1 is the per-IP rate limit on the route):
   * after LOGIN_MAX_ATTEMPTS consecutive failures the account is locked for
   * LOGIN_LOCK_MINUTES, whatever IP the attempts come from.
   */
  async login(dto: LoginDto, context: SessionContext): Promise<AuthResult> {
    const user = await this.prisma.user.findUnique({
      where: { email: dto.email },
      select: { ...publicUserSelect, passwordHash: true, tokenVersion: true, lockedUntil: true, deletedAt: true },
    });

    if (user?.lockedUntil && user.lockedUntil > new Date()) {
      const minutes = Math.ceil((user.lockedUntil.getTime() - Date.now()) / 60_000);
      throw new HttpException(
        `Too many failed sign-in attempts. Try again in ${minutes} minute${minutes === 1 ? '' : 's'}.`,
        HttpStatus.TOO_MANY_REQUESTS,
      );
    }

    // Always run a hash verification so unknown emails take as long as wrong passwords.
    const valid = await this.passwords.verify(user?.passwordHash, dto.password);
    if (!user || user.deletedAt || !valid) {
      if (user && !user.deletedAt) await this.recordFailedLogin(user.id);
      throw new UnauthorizedException(INVALID_CREDENTIALS);
    }

    if (user.status === 'BLOCKED') {
      throw new ForbiddenException('This account has been blocked. Please contact support.');
    }

    await this.prisma.user.update({
      where: { id: user.id },
      data: { failedLoginAttempts: 0, lockedUntil: null, lastLoginAt: new Date() },
    });
    return this.startSession(user, context);
  }

  async refresh(rawRefreshToken: string, context: SessionContext): Promise<AuthResult> {
    const { userId, refreshToken } = await this.tokens.rotateRefreshToken(rawRefreshToken, context);
    const user = await this.prisma.user.findUnique({
      where: { id: userId },
      select: { ...publicUserSelect, tokenVersion: true, deletedAt: true },
    });
    if (!user || user.deletedAt || user.status !== 'ACTIVE') {
      await this.tokens.revokeAllForUser(userId);
      throw new UnauthorizedException('Your session has expired. Please sign in again.');
    }
    return { accessToken: this.tokens.signAccessToken(user), refreshToken, user: toPublicUser(user) };
  }

  logout(rawRefreshToken: string | undefined): Promise<void> {
    return this.tokens.revokeByRawToken(rawRefreshToken);
  }

  async me(userId: string): Promise<PublicUser> {
    const user = await this.prisma.user.findUniqueOrThrow({ where: { id: userId }, select: publicUserSelect });
    return toPublicUser(user);
  }

  /** Changing the password signs out every other session (tokenVersion bump + refresh revocation). */
  async changePassword(userId: string, dto: ChangePasswordDto, context: SessionContext): Promise<AuthResult> {
    const user = await this.prisma.user.findUniqueOrThrow({ where: { id: userId }, select: { passwordHash: true } });
    if (!(await this.passwords.verify(user.passwordHash, dto.currentPassword))) {
      throw new BadRequestException('Your current password is incorrect');
    }
    if (dto.currentPassword === dto.newPassword) {
      throw new BadRequestException('Choose a password different from your current one');
    }
    const passwordHash = await this.passwords.hash(dto.newPassword);
    const updated = await this.prisma.user.update({
      where: { id: userId },
      data: { passwordHash, tokenVersion: { increment: 1 } },
      select: { ...publicUserSelect, tokenVersion: true },
    });
    await this.tokens.revokeAllForUser(userId);
    return this.startSession(updated, context);
  }

  private async recordFailedLogin(userId: string): Promise<void> {
    const { failedLoginAttempts } = await this.prisma.user.update({
      where: { id: userId },
      data: { failedLoginAttempts: { increment: 1 } },
      select: { failedLoginAttempts: true },
    });
    if (failedLoginAttempts >= this.config.get('LOGIN_MAX_ATTEMPTS')) {
      await this.prisma.user.update({
        where: { id: userId },
        data: {
          failedLoginAttempts: 0,
          lockedUntil: new Date(Date.now() + this.config.get('LOGIN_LOCK_MINUTES') * 60_000),
        },
      });
    }
  }

  private async startSession(
    user: Parameters<typeof toPublicUser>[0] & { tokenVersion: number },
    context: SessionContext,
  ): Promise<AuthResult> {
    const refreshToken = await this.tokens.issueRefreshToken(user.id, context);
    return { accessToken: this.tokens.signAccessToken(user), refreshToken, user: toPublicUser(user) };
  }
}
