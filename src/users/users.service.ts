import { BadRequestException, Injectable, NotFoundException } from '@nestjs/common';
import { Prisma } from '../generated/prisma/client';
import { userConflict } from './phone';
import { PasswordService } from '../auth/password.service';
import { TokenService } from '../auth/token.service';
import { toNumber } from '../common/money';
import { paginated, skipTake } from '../common/pagination';
import { PrismaService } from '../prisma/prisma.service';
import { UploadsService } from '../uploads/uploads.service';
import { AdminUserQueryDto, CreateAdminDto, CustomerLocationQueryDto, UpdateProfileDto } from './dto/users.dto';
import { LocationsService } from '../locations/locations.service';
import { publicUserSelect, toPublicUser } from './user.mapper';

@Injectable()
export class UsersService {
  constructor(
    private readonly prisma: PrismaService,
    private readonly passwords: PasswordService,
    private readonly tokens: TokenService,
    private readonly uploads: UploadsService,
    private readonly locations: LocationsService,
  ) {}

  async updateProfile(userId: string, dto: UpdateProfileDto) {
    this.uploads.assertAllowedImageUrls([dto.avatarUrl]);
    try {
      const user = await this.prisma.user.update({
        where: { id: userId },
        data: {
          ...dto,
          dateOfBirth: dto.dateOfBirth ? new Date(dto.dateOfBirth) : undefined,
          // Keep when consent was given, as marketing rules (GDPR and others) expect.
          ...(dto.marketingOptIn !== undefined && { marketingOptInAt: dto.marketingOptIn ? new Date() : null }),
        },
        select: publicUserSelect,
      });
      return toPublicUser(user);
    } catch (error) {
      throw userConflict(error) ?? error;
    }
  }

  /**
   * Customer list for the admin. Order counts come from `_count` (a sub-select in the same
   * query) and amounts spent from ONE grouped query for the whole page: no per-row queries.
   */
  async list(query: AdminUserQueryDto) {
    const location: Prisma.AddressWhereInput = {
      isDefault: true,
      countryCode: query.country,
      regionCode: query.region,
      cityCode: query.city,
    };
    const where: Prisma.UserWhereInput = {
      deletedAt: null,
      role: query.role,
      status: query.status,
      ...(query.marketing && { marketingOptIn: query.marketing === 'true' }),
      ...((query.country || query.region || query.city) && { addresses: { some: location } }),
      ...(query.search && {
        OR: [
          { firstName: { contains: query.search, mode: 'insensitive' } },
          { lastName: { contains: query.search, mode: 'insensitive' } },
          { email: { contains: query.search, mode: 'insensitive' } },
          { phoneNumber: { contains: query.search } },
          { addresses: { some: { isDefault: true, cityName: { contains: query.search, mode: 'insensitive' } } } },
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

  /**
   * Where customers live, from their default addresses, for the admin's location filters:
   * countries, or the regions of one country, or the cities of one region, with counts.
   */
  async customerLocations(query: CustomerLocationQueryDto) {
    const where: Prisma.AddressWhereInput = {
      isDefault: true,
      user: { deletedAt: null, role: 'USER' },
      countryCode: query.country,
      regionCode: query.region,
    };
    if (query.region) {
      const rows = await this.prisma.address.groupBy({ by: ['cityCode', 'cityName'], where, _count: { _all: true }, orderBy: { cityName: 'asc' }, take: 500 });
      // Typed ("Other") cities have no code and cannot be filtered on.
      return rows.filter((row) => row.cityCode).map((row) => ({ code: row.cityCode!, name: row.cityName, customers: row._count._all }));
    }
    if (query.country) {
      const rows = await this.prisma.address.groupBy({ by: ['regionCode', 'regionName'], where, _count: { _all: true }, orderBy: { regionName: 'asc' }, take: 500 });
      return rows.filter((row) => row.regionCode).map((row) => ({ code: row.regionCode!, name: row.regionName ?? row.regionCode!, customers: row._count._all }));
    }
    const rows = await this.prisma.address.groupBy({ by: ['countryCode'], where, _count: { _all: true }, orderBy: { countryCode: 'asc' }, take: 300 });
    return rows
      .map((row) => ({ code: row.countryCode, name: this.locations.countryName(row.countryCode), customers: row._count._all }))
      .sort((a, b) => a.name.localeCompare(b.name));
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
      throw userConflict(error) ?? error;
    }
  }

  /** Soft delete: orders and reviews keep their history; the email and phone number are freed for re-use. */
  async remove(actorId: string, id: string) {
    if (actorId === id) throw new BadRequestException('You cannot delete your own account');
    await this.prisma.user.update({
      where: { id, deletedAt: null },
      data: {
        deletedAt: new Date(),
        status: 'BLOCKED',
        email: `deleted+${id}@autosphere.invalid`,
        phoneNumber: null,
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
