import { BadRequestException, ConflictException, Injectable, NotFoundException } from '@nestjs/common';
import type { Prisma } from '../generated/prisma/client';
import { toNumber } from '../common/money';
import { paginated, skipTake } from '../common/pagination';
import { PrismaService } from '../prisma/prisma.service';
import type { CouponDto, CouponQueryDto } from './coupon.dto';

const couponSelect = {
  id: true,
  code: true,
  description: true,
  type: true,
  percentOff: true,
  amountOffUsd: true,
  amountOffBdt: true,
  maxDiscountUsd: true,
  maxDiscountBdt: true,
  minOrderUsd: true,
  minOrderBdt: true,
  startsAt: true,
  endsAt: true,
  usageLimit: true,
  usedCount: true,
  perUserLimit: true,
  active: true,
  createdAt: true,
  product: { select: { id: true, name: true, slug: true } },
} as const satisfies Prisma.CouponSelect;

type CouponRow = Prisma.CouponGetPayload<{ select: typeof couponSelect }>;

/** Where a coupon stands right now, for the admin list. */
function couponState(coupon: CouponRow, now = new Date()) {
  if (!coupon.active) return 'INACTIVE';
  if (coupon.endsAt <= now) return 'EXPIRED';
  if (coupon.startsAt > now) return 'SCHEDULED';
  if (coupon.usageLimit !== null && coupon.usedCount >= coupon.usageLimit) return 'USED_UP';
  return 'ACTIVE';
}

const pair = (usd: Prisma.Decimal | null, bdt: Prisma.Decimal | null) => (usd === null && bdt === null ? null : { USD: toNumber(usd), BDT: toNumber(bdt) });

function toCouponResponse(coupon: CouponRow) {
  return {
    id: coupon.id,
    code: coupon.code,
    description: coupon.description,
    type: coupon.type,
    percentOff: coupon.percentOff,
    amountOff: pair(coupon.amountOffUsd, coupon.amountOffBdt),
    maxDiscount: pair(coupon.maxDiscountUsd, coupon.maxDiscountBdt),
    minOrder: pair(coupon.minOrderUsd, coupon.minOrderBdt),
    product: coupon.product,
    startsAt: coupon.startsAt,
    endsAt: coupon.endsAt,
    usageLimit: coupon.usageLimit,
    usedCount: coupon.usedCount,
    perUserLimit: coupon.perUserLimit,
    active: coupon.active,
    state: couponState(coupon),
    createdAt: coupon.createdAt,
  };
}

@Injectable()
export class CouponsService {
  constructor(private readonly prisma: PrismaService) {}

  async list(query: CouponQueryDto) {
    const now = new Date();
    const states: Record<NonNullable<CouponQueryDto['state']>, Prisma.CouponWhereInput> = {
      ACTIVE: { active: true, startsAt: { lte: now }, endsAt: { gt: now } },
      SCHEDULED: { active: true, startsAt: { gt: now } },
      EXPIRED: { active: true, endsAt: { lte: now } },
      INACTIVE: { active: false },
    };
    const where: Prisma.CouponWhereInput = {
      ...(query.search && { code: { contains: query.search, mode: 'insensitive' } }),
      ...(query.state && states[query.state]),
    };
    const [rows, total] = await Promise.all([
      this.prisma.coupon.findMany({ where, orderBy: { createdAt: 'desc' }, ...skipTake(query), select: couponSelect }),
      this.prisma.coupon.count({ where }),
    ]);
    return paginated(rows.map((row) => toCouponResponse(row)), total, query);
  }

  async create(dto: CouponDto) {
    const row = await this.prisma.coupon.create({ data: await this.data(dto), select: couponSelect });
    return toCouponResponse(row);
  }

  async update(id: string, dto: CouponDto) {
    await this.findOrThrow(id);
    const row = await this.prisma.coupon.update({ where: { id }, data: await this.data(dto, id), select: couponSelect });
    return toCouponResponse(row);
  }

  /** Orders that used it keep their discount and code; they just lose the link. */
  async remove(id: string) {
    await this.findOrThrow(id);
    await this.prisma.coupon.delete({ where: { id } });
    return null;
  }

  private async findOrThrow(id: string) {
    const coupon = await this.prisma.coupon.findUnique({ where: { id }, select: { id: true } });
    if (!coupon) throw new NotFoundException('Coupon not found');
  }

  /** Checks the rules that span fields, and keeps only the fields that belong to the coupon's type. */
  private async data(dto: CouponDto, id?: string): Promise<Prisma.CouponUncheckedCreateInput> {
    // Checked here for a clear message; the unique index still guards a race.
    const taken = await this.prisma.coupon.findFirst({
      where: { code: dto.code, ...(id ? { id: { not: id } } : {}) },
      select: { id: true },
    });
    if (taken) throw new ConflictException('This coupon code is already in use');
    const startsAt = dto.startsAt ? new Date(dto.startsAt) : new Date();
    const endsAt = new Date(dto.endsAt);
    if (endsAt <= startsAt) throw new BadRequestException('The coupon must end after it starts');
    if (dto.productId) {
      const product = await this.prisma.product.findUnique({ where: { id: dto.productId }, select: { id: true } });
      if (!product) throw new BadRequestException('Choose a valid car for this coupon');
    }
    const percent = dto.type === 'PERCENT';
    if (!percent && dto.minOrderUsd != null && dto.amountOffUsd! > dto.minOrderUsd) {
      throw new BadRequestException('The USD amount off cannot be more than the USD minimum order');
    }
    if (!percent && dto.minOrderBdt != null && dto.amountOffBdt! > dto.minOrderBdt) {
      throw new BadRequestException('The BDT amount off cannot be more than the BDT minimum order');
    }
    return {
      code: dto.code,
      description: dto.description || null,
      type: dto.type,
      percentOff: percent ? dto.percentOff! : null,
      amountOffUsd: percent ? null : dto.amountOffUsd!,
      amountOffBdt: percent ? null : dto.amountOffBdt!,
      maxDiscountUsd: percent ? (dto.maxDiscountUsd ?? null) : null,
      maxDiscountBdt: percent ? (dto.maxDiscountBdt ?? null) : null,
      minOrderUsd: dto.minOrderUsd ?? null,
      minOrderBdt: dto.minOrderBdt ?? null,
      productId: dto.productId ?? null,
      startsAt,
      endsAt,
      usageLimit: dto.usageLimit ?? null,
      perUserLimit: dto.perUserLimit ?? null,
      active: dto.active ?? true,
    };
  }
}
