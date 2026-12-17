import {
  Body,
  ConflictException,
  Controller,
  Delete,
  Get,
  Injectable,
  Module,
  NotFoundException,
  Param,
  ParseUUIDPipe,
  Patch,
  Post,
  Query,
} from '@nestjs/common';
import { Throttle } from '@nestjs/throttler';
import { Transform, Type } from 'class-transformer';
import { IsInt, IsOptional, IsString, Max, MaxLength, Min, MinLength } from 'class-validator';
import { Prisma } from '../generated/prisma/client';
import { trim } from '../auth/dto/auth.dto';
import { CurrentUser, Public, ResponseMessage, Roles, type AuthUser } from '../common/decorators';
import { paginated, PaginationQueryDto, skipTake } from '../common/pagination';
import { UUID_RE } from '../common/slug';
import { PrismaService } from '../prisma/prisma.service';

class ReviewInputDto {
  @Type(() => Number) @IsInt() @Min(1) @Max(5)
  rating: number;

  @Transform(trim) @IsString() @MinLength(5) @MaxLength(2000)
  comment: string;
}

class UpdateReviewDto {
  @IsOptional() @Type(() => Number) @IsInt() @Min(1) @Max(5)
  rating?: number;

  @IsOptional() @Transform(trim) @IsString() @MinLength(5) @MaxLength(2000)
  comment?: string;
}

class AdminReviewQueryDto extends PaginationQueryDto {
  @IsOptional() @Transform(trim) @IsString() @MaxLength(100)
  search?: string;

  @IsOptional() @Type(() => Number) @IsInt() @Min(1) @Max(5)
  rating?: number;
}

const reviewSelect = {
  id: true,
  rating: true,
  comment: true,
  isVerifiedPurchase: true,
  createdAt: true,
  updatedAt: true,
  user: { select: { id: true, firstName: true, lastName: true } },
  product: {
    select: {
      id: true,
      slug: true,
      name: true,
      variants: {
        where: { isDefault: true },
        take: 1,
        select: { images: { orderBy: { sortOrder: 'asc' }, take: 1, select: { url: true } } },
      },
    },
  },
} as const satisfies Prisma.ReviewSelect;

type ReviewRow = Prisma.ReviewGetPayload<{ select: typeof reviewSelect }>;

const toReview = (row: ReviewRow) => ({
  id: row.id,
  rating: row.rating,
  comment: row.comment,
  isVerifiedPurchase: row.isVerifiedPurchase,
  createdAt: row.createdAt,
  updatedAt: row.updatedAt,
  author: { id: row.user.id, name: `${row.user.firstName} ${row.user.lastName.charAt(0)}.`.trim() },
  product: { id: row.product.id, slug: row.product.slug, name: row.product.name, image: row.product.variants[0]?.images[0]?.url ?? null },
});

@Injectable()
export class ReviewsService {
  constructor(private readonly prisma: PrismaService) {}

  async forProduct(idOrSlug: string, query: PaginationQueryDto) {
    const product = await this.prisma.product.findFirst({
      where: { status: 'PUBLISHED', ...(UUID_RE.test(idOrSlug) ? { id: idOrSlug } : { slug: idOrSlug }) },
      select: { id: true, ratingAverage: true, ratingCount: true },
    });
    if (!product) throw new NotFoundException('This car is not available');
    const [rows, total, distribution] = await this.prisma.$transaction([
      this.prisma.review.findMany({ where: { productId: product.id }, orderBy: { createdAt: 'desc' }, ...skipTake(query), select: reviewSelect }),
      this.prisma.review.count({ where: { productId: product.id } }),
      this.prisma.review.groupBy({ by: ['rating'], where: { productId: product.id }, orderBy: { rating: 'desc' }, _count: { rating: true } }),
    ]);
    const result = paginated(rows.map(toReview), total, query);
    return Object.assign(result, {
      meta: {
        ...result.meta,
        average: Number(product.ratingAverage),
        count: product.ratingCount,
        distribution: Object.fromEntries([5, 4, 3, 2, 1].map((star) => [star, distribution.find((row) => row.rating === star)?._count.rating ?? 0])),
      },
    });
  }

  async create(user: AuthUser, productId: string, dto: ReviewInputDto) {
    const product = await this.prisma.product.findFirst({ where: { id: productId, status: 'PUBLISHED' }, select: { id: true } });
    if (!product) throw new NotFoundException('This car is not available');
    const purchased = await this.prisma.orderItem.findFirst({
      where: { productId, order: { userId: user.id, paymentStatus: 'PAID' } },
      select: { id: true },
    });
    try {
      const review = await this.prisma.$transaction(async (tx) => {
        const created = await tx.review.create({
          data: { productId, userId: user.id, rating: dto.rating, comment: dto.comment, isVerifiedPurchase: !!purchased },
          select: reviewSelect,
        });
        await this.syncRating(tx, productId);
        return created;
      });
      return toReview(review);
    } catch (error) {
      if (error instanceof Prisma.PrismaClientKnownRequestError && error.code === 'P2002') {
        throw new ConflictException('You have already reviewed this car. Edit your review instead.');
      }
      throw error;
    }
  }

  async listMine(user: AuthUser, query: PaginationQueryDto) {
    const [rows, total] = await this.prisma.$transaction([
      this.prisma.review.findMany({ where: { userId: user.id }, orderBy: { createdAt: 'desc' }, ...skipTake(query), select: reviewSelect }),
      this.prisma.review.count({ where: { userId: user.id } }),
    ]);
    return paginated(rows.map(toReview), total, query);
  }

  async adminList(query: AdminReviewQueryDto) {
    const where: Prisma.ReviewWhereInput = {
      rating: query.rating,
      ...(query.search && {
        OR: [
          { comment: { contains: query.search, mode: 'insensitive' } },
          { product: { name: { contains: query.search, mode: 'insensitive' } } },
          { user: { email: { contains: query.search, mode: 'insensitive' } } },
        ],
      }),
    };
    const [rows, total] = await this.prisma.$transaction([
      this.prisma.review.findMany({ where, orderBy: { createdAt: 'desc' }, ...skipTake(query), select: reviewSelect }),
      this.prisma.review.count({ where }),
    ]);
    return paginated(rows.map(toReview), total, query);
  }

  async update(user: AuthUser, id: string, dto: UpdateReviewDto) {
    const review = await this.prisma.review.findUnique({ where: { id }, select: { userId: true, productId: true } });
    if (!review || review.userId !== user.id) throw new NotFoundException('Review not found');
    const updated = await this.prisma.$transaction(async (tx) => {
      const row = await tx.review.update({ where: { id }, data: dto, select: reviewSelect });
      await this.syncRating(tx, review.productId);
      return row;
    });
    return toReview(updated);
  }

  /** Authors delete their own reviews; admins can delete any (moderation). */
  async remove(user: AuthUser, id: string) {
    const review = await this.prisma.review.findUnique({ where: { id }, select: { userId: true, productId: true } });
    if (!review || (review.userId !== user.id && user.role !== 'ADMIN')) throw new NotFoundException('Review not found');
    await this.prisma.$transaction(async (tx) => {
      await tx.review.delete({ where: { id } });
      await this.syncRating(tx, review.productId);
    });
    return null;
  }

  /** Keeps the denormalised rating on Product in step, in one statement. */
  private async syncRating(tx: Prisma.TransactionClient, productId: string) {
    await tx.$executeRaw`
      UPDATE "Product" SET
        "ratingAverage" = COALESCE((SELECT ROUND(AVG("rating")::numeric, 2) FROM "Review" WHERE "productId" = ${productId}::uuid), 0),
        "ratingCount" = (SELECT COUNT(*) FROM "Review" WHERE "productId" = ${productId}::uuid)
      WHERE "id" = ${productId}::uuid`;
  }
}

@Controller()
export class ReviewsController {
  constructor(private readonly reviews: ReviewsService) {}

  @Public()
  @Get('products/:idOrSlug/reviews')
  forProduct(@Param('idOrSlug') idOrSlug: string, @Query() query: PaginationQueryDto) {
    return this.reviews.forProduct(idOrSlug.slice(0, 160), query);
  }

  @Post('products/:id/reviews')
  @Throttle({ default: { limit: 5, ttl: 60_000 } })
  @ResponseMessage('Thanks for your review')
  create(@CurrentUser() user: AuthUser, @Param('id', ParseUUIDPipe) id: string, @Body() dto: ReviewInputDto) {
    return this.reviews.create(user, id, dto);
  }

  @Get('reviews/my')
  mine(@CurrentUser() user: AuthUser, @Query() query: PaginationQueryDto) {
    return this.reviews.listMine(user, query);
  }

  @Patch('reviews/:id')
  @ResponseMessage('Review updated')
  update(@CurrentUser() user: AuthUser, @Param('id', ParseUUIDPipe) id: string, @Body() dto: UpdateReviewDto) {
    return this.reviews.update(user, id, dto);
  }

  @Delete('reviews/:id')
  @ResponseMessage('Review deleted')
  remove(@CurrentUser() user: AuthUser, @Param('id', ParseUUIDPipe) id: string) {
    return this.reviews.remove(user, id);
  }

  @Get('admin/reviews')
  @Roles('ADMIN')
  adminList(@Query() query: AdminReviewQueryDto) {
    return this.reviews.adminList(query);
  }
}

@Module({ controllers: [ReviewsController], providers: [ReviewsService] })
export class ReviewsModule {}
