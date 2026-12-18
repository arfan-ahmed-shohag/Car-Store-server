import { BadRequestException, Body, Controller, Delete, Get, Injectable, Module, NotFoundException, Param, ParseUUIDPipe, Post, Put } from '@nestjs/common';
import { ArrayMaxSize, IsArray, IsUUID } from 'class-validator';
import { CurrentUser, ResponseMessage, type AuthUser } from '../common/decorators';
import { PrismaService } from '../prisma/prisma.service';
import { productCardSelect, toProductCard } from '../products/product.mapper';

/** A wishlist is a short list of cars, not an archive: it is capped so a list call stays small. */
export const MAX_WISHLIST = 100;

export class MergeWishlistDto {
  @IsArray()
  @ArrayMaxSize(MAX_WISHLIST)
  @IsUUID('all', { each: true })
  productIds!: string[];
}

@Injectable()
export class WishlistService {
  constructor(private readonly prisma: PrismaService) {}

  /** Saved cars, newest first. Cars that were unpublished since stay saved but are not shown. */
  async list(userId: string) {
    const rows = await this.prisma.wishlistItem.findMany({
      where: { userId, product: { status: 'PUBLISHED' } },
      orderBy: { createdAt: 'desc' },
      take: MAX_WISHLIST,
      select: { createdAt: true, product: { select: productCardSelect } },
    });
    return rows.map((row) => ({ ...toProductCard(row.product), savedAt: row.createdAt }));
  }

  /** Idempotent: saving a car twice keeps one row. */
  async add(userId: string, productId: string) {
    const product = await this.prisma.product.findFirst({ where: { id: productId, status: 'PUBLISHED' }, select: { id: true } });
    if (!product) throw new NotFoundException('This car is not available');
    const existing = await this.prisma.wishlistItem.findUnique({ where: { userId_productId: { userId, productId } }, select: { userId: true } });
    if (existing) return { productId, saved: true };
    const count = await this.prisma.wishlistItem.count({ where: { userId } });
    if (count >= MAX_WISHLIST) throw new BadRequestException(`Your wishlist is full (${MAX_WISHLIST} cars). Remove one to save another.`);
    await this.prisma.wishlistItem.createMany({ data: [{ userId, productId }], skipDuplicates: true });
    return { productId, saved: true };
  }

  async remove(userId: string, productId: string) {
    await this.prisma.wishlistItem.deleteMany({ where: { userId, productId } });
    return { productId, saved: false };
  }

  /** Adds the cars a visitor saved before signing in. Unknown, unpublished or over-limit ones are skipped. */
  async merge(userId: string, productIds: string[]) {
    const unique = [...new Set(productIds)];
    if (unique.length) {
      const [published, count] = await Promise.all([
        this.prisma.product.findMany({ where: { id: { in: unique }, status: 'PUBLISHED' }, select: { id: true } }),
        this.prisma.wishlistItem.count({ where: { userId } }),
      ]);
      const room = Math.max(0, MAX_WISHLIST - count);
      const allowed = new Set(published.map((row) => row.id));
      const data = unique.filter((id) => allowed.has(id)).slice(0, room).map((productId) => ({ userId, productId }));
      if (data.length) await this.prisma.wishlistItem.createMany({ data, skipDuplicates: true });
    }
    return this.list(userId);
  }
}

@Controller('users/me/wishlist')
export class WishlistController {
  constructor(private readonly wishlist: WishlistService) {}

  @Get()
  list(@CurrentUser() user: AuthUser) {
    return this.wishlist.list(user.id);
  }

  @Put(':productId')
  @ResponseMessage('Saved to your wishlist')
  add(@CurrentUser() user: AuthUser, @Param('productId', ParseUUIDPipe) productId: string) {
    return this.wishlist.add(user.id, productId);
  }

  @Delete(':productId')
  @ResponseMessage('Removed from your wishlist')
  remove(@CurrentUser() user: AuthUser, @Param('productId', ParseUUIDPipe) productId: string) {
    return this.wishlist.remove(user.id, productId);
  }

  @Post('merge')
  merge(@CurrentUser() user: AuthUser, @Body() dto: MergeWishlistDto) {
    return this.wishlist.merge(user.id, dto.productIds);
  }
}

@Module({
  controllers: [WishlistController],
  providers: [WishlistService],
})
export class WishlistModule {}
