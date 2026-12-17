import { BadRequestException, ConflictException, Injectable, NotFoundException } from '@nestjs/common';
import { Prisma } from '../generated/prisma/client';
import { PasswordService } from '../auth/password.service';
import { TokenService } from '../auth/token.service';
import { toNumber } from '../common/money';
import { paginated, skipTake } from '../common/pagination';
import { PrismaService } from '../prisma/prisma.service';
import { UploadsService } from '../uploads/uploads.service';
import { AdminUserQueryDto, CreateAdminDto, UpdateProfileDto } from './dto/users.dto';
import { publicUserSelect, toPublicUser } from './user.mapper';

@Injectable()
export class UsersService {
  constructor(
    private readonly prisma: PrismaService,
    private readonly passwords: PasswordService,
    private readonly tokens: TokenService,
    private readonly uploads: UploadsService,
  ) {}

  async updateProfile(userId: string, dto: UpdateProfileDto) {
    this.uploads.assertAllowedImageUrls([dto.avatarUrl]);
    const user = await this.prisma.user.update({
      where: { id: userId },
      data: { ...dto, dateOfBirth: dto.dateOfBirth ? new Date(dto.dateOfBirth) : undefined },
      select: publicUserSelect,
    });
    return toPublicUser(user);
  }

  /**
   * Customer list for the admin. Order counts come from `_count` (a sub-select in the same
   * query) and amounts spent from ONE grouped query for the whole page: no per-row queries.
   */
  async list(query: AdminUserQueryDto) {
    const where: Prisma.UserWhereInput = {
      deletedAt: null,
      role: query.role,
      status: query.status,
      ...(query.search && {
        OR: [
          { firstName: { contains: query.search, mode: 'insensitive' } },
          { lastName: { contains: query.search, mode: 'insensitive' } },
          { email: { contains: query.search, mode: 'insensitive' } },
          { location: { contains: query.search, mode: 'insensitive' } },
        ],
      }),
    };
    const orderBy: Prisma.UserOrderByWithRelationInput[] =
      query.sort === 'name'
        ? [{ firstName: 'asc' }, { lastName: 'asc' }]
        : [{ createdAt: query.sort === 'oldest' ? 'asc' : 'desc' }];

    const [users, total] = await this.prisma.$transaction([
      this.prisma.user.findMany({
        where,
        orderBy,
        ...skipTake(query),
        select: { ...publicUserSelect, _count: { select: { orders: true } } },
      }),
      this.prisma.user.count({ where }),
    ]);

    const spent = await this.spentByUser(users.map((user) => user.id));
    const items = users.map(({ _count, ...user }) => ({
      ...toPublicUser(user),
      orderCount: _count.orders,
      totalSpent: spent.get(user.id) ?? { USD: 0, BDT: 0 },
    }));
    return paginated(items, total, query);
  }

  async summary() {
    const [total, active, blocked, admins, returning] = await this.prisma.$transaction([
      this.prisma.user.count({ where: { deletedAt: null, role: 'USER' } }),
      this.prisma.user.count({ where: { deletedAt: null, role: 'USER', status: 'ACTIVE' } }),
      this.prisma.user.count({ where: { deletedAt: null, role: 'USER', status: 'BLOCKED' } }),
      this.prisma.user.count({ where: { deletedAt: null, role: 'ADMIN' } }),
      this.prisma.$queryRaw<{ count: bigint }[]>`
        SELECT COUNT(*)::bigint AS count FROM (
          SELECT "userId" FROM "Order" WHERE "paymentStatus" = 'PAID' GROUP BY "userId" HAVING COUNT(*) > 1
        ) AS returning_customers`,
    ]);
    return { total, active, blocked, admins, returning: Number(returning[0]?.count ?? 0) };
  }

  async findOne(id: string) {
    const user = await this.prisma.user.findFirst({
      where: { id, deletedAt: null },
      select: { ...publicUserSelect, _count: { select: { orders: true, reviews: true } } },
    });
    if (!user) throw new NotFoundException('User not found');
    const spent = await this.spentByUser([id]);
    const { _count, ...rest } = user;
    return {
      ...toPublicUser(rest),
      orderCount: _count.orders,
      reviewCount: _count.reviews,
      totalSpent: spent.get(id) ?? { USD: 0, BDT: 0 },
    };
  }

  async setStatus(actorId: string, id: string, status: 'ACTIVE' | 'BLOCKED') {
    if (actorId === id) throw new BadRequestException('You cannot change the status of your own account');
    const user = await this.prisma.user.update({
      where: { id, deletedAt: null },
      // Blocking bumps tokenVersion: the user's access tokens stop working immediately.
      data: { status, ...(status === 'BLOCKED' && { tokenVersion: { increment: 1 } }) },
      select: publicUserSelect,
    });
    if (status === 'BLOCKED') await this.tokens.revokeAllForUser(id);
    return toPublicUser(user);
  }

  async createAdmin(dto: CreateAdminDto) {
    const passwordHash = await this.passwords.hash(dto.password);
    try {
      const user = await this.prisma.user.create({
        data: {
          firstName: dto.firstName,
          lastName: dto.lastName,
          email: dto.email,
          phoneNumber: dto.phoneNumber,
          passwordHash,
          role: 'ADMIN',
        },
        select: publicUserSelect,
      });
      return toPublicUser(user);
    } catch (error) {
      if (error instanceof Prisma.PrismaClientKnownRequestError && error.code === 'P2002') {
        throw new ConflictException('An account with this email already exists');
      }
      throw error;
    }
  }

  /** Soft delete: orders and reviews keep their history; the email is freed for re-use. */
  async remove(actorId: string, id: string) {
    if (actorId === id) throw new BadRequestException('You cannot delete your own account');
    await this.prisma.user.update({
      where: { id, deletedAt: null },
      data: {
        deletedAt: new Date(),
        status: 'BLOCKED',
        email: `deleted+${id}@autosphere.invalid`,
        tokenVersion: { increment: 1 },
      },
    });
    await this.tokens.revokeAllForUser(id);
    return null;
  }

  private async spentByUser(userIds: string[]) {
    const result = new Map<string, { USD: number; BDT: number }>();
    if (!userIds.length) return result;
    const rows = await this.prisma.order.groupBy({
      by: ['userId', 'currency'],
      where: { userId: { in: userIds }, paymentStatus: 'PAID' },
      _sum: { total: true },
    });
    for (const row of rows) {
      const entry = result.get(row.userId) ?? { USD: 0, BDT: 0 };
      entry[row.currency] = toNumber(row._sum.total) ?? 0;
      result.set(row.userId, entry);
    }
    return result;
  }
}
