import { Controller, Get, Injectable, Module, Query } from '@nestjs/common';
import { IsIn, IsOptional } from 'class-validator';
import { CurrentUser, Roles, type AuthUser } from '../common/decorators';
import { toNumber } from '../common/money';
import { adminOrderSelect, formatOrderNumber, toAdminOrderResponse } from '../orders/order.mapper';
import { PrismaService } from '../prisma/prisma.service';
import { productCardSelect, toProductCard } from '../products/product.mapper';

const PERIOD_DAYS = { week: 7, month: 30, quarter: 90 } as const;
type Period = keyof typeof PERIOD_DAYS;
const PAID = ['PAID', 'PARTIALLY_REFUNDED'] as const;

class DashboardQueryDto {
  @IsOptional() @IsIn(Object.keys(PERIOD_DAYS))
  period: Period = 'month';
}

interface SeriesRow { day: Date; usd: string; bdt: string; orders: bigint }
interface BrandRow { brand: string; units: bigint }

@Injectable()
export class DashboardService {
  constructor(private readonly prisma: PrismaService) {}

  /**
   * Every widget on the admin overview in one response. Sections run in parallel and each is
   * one aggregate query (GROUP BY / SUM in SQL, not in JavaScript over all rows).
   */
  async overview(period: Period) {
    const days = PERIOD_DAYS[period];
    const end = new Date();
    const start = new Date(end.getTime() - days * 86_400_000);
    const previousStart = new Date(start.getTime() - days * 86_400_000);
    const paidIn = (from: Date, to: Date) => ({ paymentStatus: { in: [...PAID] }, paidAt: { gte: from, lt: to } });

    const [current, previous, series, customers, newCustomers, inventory, lowStock, byBodyType, recentOrders, bestsellers, salesByBrand, pendingOrders, recentUsers, recentPaid] =
      await Promise.all([
        this.prisma.order.groupBy({ by: ['currency'], where: paidIn(start, end), orderBy: { currency: 'asc' }, _sum: { total: true }, _count: { _all: true } }),
        this.prisma.order.groupBy({ by: ['currency'], where: paidIn(previousStart, start), orderBy: { currency: 'asc' }, _sum: { total: true }, _count: { _all: true } }),
        this.prisma.$queryRaw<SeriesRow[]>`
          SELECT d::date AS day,
                 COALESCE(SUM(o."total") FILTER (WHERE o."currency" = 'USD'), 0)::text AS usd,
                 COALESCE(SUM(o."total") FILTER (WHERE o."currency" = 'BDT'), 0)::text AS bdt,
                 COUNT(o."id") AS orders
          FROM generate_series(${start}::date, ${end}::date, interval '1 day') AS d
          LEFT JOIN "Order" AS o
            ON o."paidAt" >= d AND o."paidAt" < d + interval '1 day'
           AND o."paymentStatus" IN ('PAID', 'PARTIALLY_REFUNDED')
          GROUP BY d ORDER BY d`,
        this.prisma.user.count({ where: { role: 'USER', deletedAt: null } }),
        this.prisma.user.count({ where: { role: 'USER', deletedAt: null, createdAt: { gte: start } } }),
        this.prisma.product.aggregate({ where: { status: { not: 'ARCHIVED' } }, _sum: { totalStock: true }, _count: { _all: true } }),
        this.prisma.productVariant.findMany({
          where: { active: true, stock: { lte: 3 }, product: { status: { not: 'ARCHIVED' } } },
          orderBy: [{ stock: 'asc' }, { id: 'asc' }],
          take: 6,
          select: {
            id: true,
            name: true,
            stock: true,
            product: { select: { id: true, name: true } },
            images: { orderBy: { sortOrder: 'asc' }, take: 1, select: { url: true } },
          },
        }),
        this.prisma.product.groupBy({ by: ['bodyTypeId'], where: { status: { not: 'ARCHIVED' } }, orderBy: { bodyTypeId: 'asc' }, _sum: { totalStock: true } }),
        this.prisma.order.findMany({ orderBy: { createdAt: 'desc' }, take: 5, select: adminOrderSelect }),
        this.prisma.product.findMany({ where: { status: 'PUBLISHED' }, orderBy: [{ soldCount: 'desc' }, { ratingAverage: 'desc' }], take: 4, select: productCardSelect }),
        this.prisma.$queryRaw<BrandRow[]>`
          SELECT b."name" AS brand, SUM(i."quantity")::bigint AS units
          FROM "OrderItem" AS i
          JOIN "Order" AS o ON o."id" = i."orderId"
          JOIN "Product" AS p ON p."id" = i."productId"
          JOIN "CatalogOption" AS b ON b."id" = p."brandId"
          WHERE o."paymentStatus" IN ('PAID', 'PARTIALLY_REFUNDED')
          GROUP BY b."name" ORDER BY units DESC LIMIT 10`,
        this.prisma.order.count({ where: { status: 'PROCESSING' } }),
        this.prisma.user.findMany({ where: { role: 'USER', deletedAt: null }, orderBy: { createdAt: 'desc' }, take: 4, select: { firstName: true, createdAt: true } }),
        this.prisma.order.findMany({
          where: { paymentStatus: 'PAID' },
          orderBy: { paidAt: 'desc' },
          take: 4,
          select: { number: true, paidAt: true, total: true, currency: true },
        }),
      ]);

    const totals = (rows: typeof current) => ({
      revenue: { USD: toNumber(rows.find((row) => row.currency === 'USD')?._sum.total) ?? 0, BDT: toNumber(rows.find((row) => row.currency === 'BDT')?._sum.total) ?? 0 },
      orders: rows.reduce((sum, row) => sum + row._count._all, 0),
    });
    const now = totals(current);
    const before = totals(previous);
    const change = (a: number, b: number) => (b === 0 ? (a > 0 ? 100 : 0) : Math.round(((a - b) / b) * 1000) / 10);

    const bodyTypeIds = byBodyType.map((row) => row.bodyTypeId).filter((id): id is string => !!id);
    const bodyTypes = bodyTypeIds.length
      ? await this.prisma.catalogOption.findMany({ where: { id: { in: bodyTypeIds } }, select: { id: true, name: true } })
      : [];

    const activities = [
      ...recentOrders.map((order) => ({ type: 'order', title: 'A new order was placed', description: `${order.user.firstName} ordered ${order.items[0]?.productName ?? 'a car'}.`, at: order.createdAt })),
      ...recentPaid.map((order) => ({ type: 'payment', title: 'Payment received', description: `Payment confirmed for order #${formatOrderNumber(order.number)}.`, at: order.paidAt! })),
      ...lowStock.slice(0, 2).map((variant) => ({ type: 'stock', title: 'Inventory needs a look', description: `${variant.product.name} (${variant.name}) has ${variant.stock} left.`, at: end })),
      ...recentUsers.map((user) => ({ type: 'customer', title: 'A new customer joined', description: `${user.firstName} created an AutoSphere account.`, at: user.createdAt })),
    ]
      .sort((a, b) => b.at.getTime() - a.at.getTime())
      .slice(0, 8);

    return {
      period,
      range: { start, end },
      revenue: { ...now.revenue, change: { USD: change(now.revenue.USD, before.revenue.USD), BDT: change(now.revenue.BDT, before.revenue.BDT) } },
      orders: { count: now.orders, change: change(now.orders, before.orders), toFulfil: pendingOrders },
      customers: { total: customers, new: newCustomers },
      inventory: { units: inventory._sum.totalStock ?? 0, products: inventory._count._all },
      series: series.map((row) => ({ date: row.day, USD: Number(row.usd), BDT: Number(row.bdt), orders: Number(row.orders) })),
      stockByBodyType: byBodyType.map((row) => ({
        label: bodyTypes.find((type) => type.id === row.bodyTypeId)?.name ?? 'Other',
        units: row._sum.totalStock ?? 0,
      })),
      lowStock: lowStock.map((variant) => ({
        variantId: variant.id,
        productId: variant.product.id,
        name: variant.product.name,
        variantName: variant.name,
        stock: variant.stock,
        image: variant.images[0]?.url ?? null,
      })),
      recentOrders: recentOrders.map(toAdminOrderResponse),
      bestsellers: bestsellers.map(toProductCard),
      salesByBrand: salesByBrand.map((row) => ({ brand: row.brand, units: Number(row.units) })),
      activities,
    };
  }
}

@Controller('admin/dashboard')
@Roles('ADMIN')
export class DashboardController {
  constructor(private readonly dashboard: DashboardService) {}

  @Get()
  overview(@Query() query: DashboardQueryDto) {
    return this.dashboard.overview(query.period);
  }
}

@Controller('users/me/dashboard')
export class UserDashboardController {
  constructor(private readonly prisma: PrismaService) {}

  /** Counters for the customer dashboard, in one round trip. */
  @Get()
  async summary(@CurrentUser() user: AuthUser) {
    const userId = user.id;
    const [orders, byStatus, spent, reviews] = await this.prisma.$transaction([
      this.prisma.order.count({ where: { userId } }),
      this.prisma.order.groupBy({ by: ['status'], where: { userId }, orderBy: { status: 'asc' }, _count: { status: true } }),
      this.prisma.order.groupBy({ by: ['currency'], where: { userId, paymentStatus: { in: [...PAID] } }, orderBy: { currency: 'asc' }, _sum: { total: true } }),
      this.prisma.review.count({ where: { userId } }),
    ]);
    return {
      orders,
      status: Object.fromEntries(byStatus.map((row) => [row.status, row._count.status])),
      spent: { USD: toNumber(spent.find((row) => row.currency === 'USD')?._sum.total) ?? 0, BDT: toNumber(spent.find((row) => row.currency === 'BDT')?._sum.total) ?? 0 },
      reviews,
    };
  }
}

@Module({ controllers: [DashboardController, UserDashboardController], providers: [DashboardService] })
export class DashboardModule {}
