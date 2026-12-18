import { BadRequestException, Injectable, NotFoundException } from '@nestjs/common';
import { Prisma, type OptionGroup } from '../generated/prisma/client';
import { CatalogService } from '../catalog/catalog.service';
import { toNumber } from '../common/money';
import { paginated, skipTake } from '../common/pagination';
import { shortId, slugify, UUID_RE } from '../common/slug';
import { PrismaService } from '../prisma/prisma.service';
import { UploadsService } from '../uploads/uploads.service';
import { AdminProductQueryDto, ProductInputDto, ProductQueryDto, ProductSort, VariantInputDto } from './dto/product.dto';
import {
  adminProductSelect,
  productCardSelect,
  productDetailSelect,
  toAdminProduct,
  toProductCard,
  toProductDetail,
} from './product.mapper';
import { syncProductStock } from './stock';

const LOW_STOCK_THRESHOLD = 3;

@Injectable()
export class ProductsService {
  constructor(
    private readonly prisma: PrismaService,
    private readonly catalog: CatalogService,
    private readonly uploads: UploadsService,
  ) {}

  // ───────────── Storefront ─────────────

  async list(query: ProductQueryDto) {
    const where = this.publicWhere(query);
    const [rows, total] = await this.prisma.$transaction([
      this.prisma.product.findMany({ where, orderBy: this.orderBy(query.sort, query.currency), ...skipTake(query), select: productCardSelect }),
      this.prisma.product.count({ where }),
    ]);
    return paginated(rows.map(toProductCard), total, query);
  }

  async findPublic(idOrSlug: string) {
    const row = await this.prisma.product.findFirst({
      where: { status: 'PUBLISHED', ...(UUID_RE.test(idOrSlug) ? { id: idOrSlug } : { slug: idOrSlug }) },
      select: productDetailSelect,
    });
    if (!row) throw new NotFoundException('This car is not available');
    const deal = await this.activeDeal(row.id);
    return toProductDetail(row, deal);
  }

  async similar(idOrSlug: string) {
    const product = await this.prisma.product.findFirst({
      where: UUID_RE.test(idOrSlug) ? { id: idOrSlug } : { slug: idOrSlug },
      select: { id: true, brandId: true, categoryId: true, bodyTypeId: true, model: true },
    });
    if (!product) throw new NotFoundException('This car is not available');
    const rows = await this.prisma.product.findMany({
      where: {
        status: 'PUBLISHED',
        id: { not: product.id },
        OR: [
          { model: { equals: product.model, mode: 'insensitive' } },
          { brandId: product.brandId },
          { categoryId: product.categoryId },
          ...(product.bodyTypeId ? [{ bodyTypeId: product.bodyTypeId }] : []),
        ],
      },
      orderBy: [{ ratingAverage: 'desc' }, { createdAt: 'desc' }],
      take: 6,
      select: productCardSelect,
    });
    return rows.map(toProductCard);
  }

  /**
   * Details for several cars in two queries (products, then their running deals), returned in
   * the order asked for. Cars that are no longer published are left out.
   */
  async compare(ids: string[]) {
    const unique = [...new Set(ids)];
    const now = new Date();
    const [rows, deals] = await this.prisma.$transaction([
      this.prisma.product.findMany({ where: { id: { in: unique }, status: 'PUBLISHED' }, select: productDetailSelect }),
      this.prisma.deal.findMany({
        where: { productId: { in: unique }, active: true, startsAt: { lte: now }, endsAt: { gt: now } },
        orderBy: { endsAt: 'asc' },
        select: { productId: true, priceUsd: true, priceBdt: true, endsAt: true },
      }),
    ]);
    const dealFor = new Map<string, { USD: number; BDT: number; endsAt: Date }>();
    for (const deal of deals) {
      if (!dealFor.has(deal.productId)) dealFor.set(deal.productId, { USD: toNumber(deal.priceUsd)!, BDT: toNumber(deal.priceBdt)!, endsAt: deal.endsAt });
    }
    const byId = new Map(rows.map((row) => [row.id, row]));
    return unique.flatMap((id) => {
      const row = byId.get(id);
      return row ? [toProductDetail(row, dealFor.get(id) ?? null)] : [];
    });
  }

  /** The deal price currently charged for a product, if a deal is running. */
  async activeDeal(productId: string) {
    const now = new Date();
    const deal = await this.prisma.deal.findFirst({
      where: { productId, active: true, startsAt: { lte: now }, endsAt: { gt: now } },
      orderBy: { endsAt: 'asc' },
      select: { priceUsd: true, priceBdt: true, endsAt: true },
    });
    return deal ? { USD: toNumber(deal.priceUsd)!, BDT: toNumber(deal.priceBdt)!, endsAt: deal.endsAt } : null;
  }

  // ───────────── Admin ─────────────

  async adminList(query: AdminProductQueryDto) {
    const where: Prisma.ProductWhereInput = {
      status: query.status,
      brandId: query.brandId,
      ...(query.stock === 'out' && { totalStock: 0 }),
      ...(query.stock === 'low' && { totalStock: { gt: 0, lte: LOW_STOCK_THRESHOLD } }),
      ...(query.search && {
        OR: [
          { name: { contains: query.search, mode: 'insensitive' } },
          { model: { contains: query.search, mode: 'insensitive' } },
          { sku: { contains: query.search, mode: 'insensitive' } },
        ],
      }),
    };
    const [rows, total] = await this.prisma.$transaction([
      this.prisma.product.findMany({
        where,
        orderBy: [{ updatedAt: 'desc' }, { id: 'asc' }],
        ...skipTake(query),
        select: {
          id: true,
          slug: true,
          name: true,
          sku: true,
          model: true,
          year: true,
          status: true,
          totalStock: true,
          priceUsd: true,
          priceBdt: true,
          isFeatured: true,
          updatedAt: true,
          brand: { select: { name: true } },
          category: { select: { name: true } },
          _count: { select: { variants: true, wishlistedBy: true } },
          variants: {
            where: { active: true },
            orderBy: [{ isDefault: 'desc' }, { sortOrder: 'asc' }],
            take: 1,
            select: { images: { orderBy: { sortOrder: 'asc' }, take: 1, select: { url: true } } },
          },
        },
      }),
      this.prisma.product.count({ where }),
    ]);
    const items = rows.map(({ variants, _count, priceUsd, priceBdt, brand, category, ...row }) => ({
      ...row,
      brand: brand.name,
      category: category.name,
      price: { USD: toNumber(priceUsd)!, BDT: toNumber(priceBdt)! },
      colorCount: _count.variants,
      wishlistCount: _count.wishlistedBy,
      image: variants[0]?.images[0]?.url ?? null,
    }));
    return paginated(items, total, query);
  }

  async adminSummary() {
    const [total, published, drafts, lowStock, outOfStock, units] = await this.prisma.$transaction([
      this.prisma.product.count({ where: { status: { not: 'ARCHIVED' } } }),
      this.prisma.product.count({ where: { status: 'PUBLISHED' } }),
      this.prisma.product.count({ where: { status: 'DRAFT' } }),
      this.prisma.product.count({ where: { status: { not: 'ARCHIVED' }, totalStock: { gt: 0, lte: LOW_STOCK_THRESHOLD } } }),
      this.prisma.product.count({ where: { status: { not: 'ARCHIVED' }, totalStock: 0 } }),
      this.prisma.product.aggregate({ where: { status: { not: 'ARCHIVED' } }, _sum: { totalStock: true } }),
    ]);
    return { total, published, drafts, lowStock, outOfStock, units: units._sum.totalStock ?? 0 };
  }

  async adminGet(id: string) {
    const row = await this.prisma.product.findUnique({ where: { id }, select: adminProductSelect });
    if (!row) throw new NotFoundException('Product not found');
    return toAdminProduct(row);
  }

  async create(dto: ProductInputDto) {
    const { colors, variants } = await this.validateInput(dto);
    const sku = dto.sku ?? (await this.generateSku(dto.name));
    const slug = await this.uniqueSlug(dto.name);
    const status = dto.status ?? 'DRAFT';

    const product = await this.prisma.product.create({
      data: {
        ...this.scalarData(dto),
        slug,
        sku,
        status,
        publishedAt: status === 'PUBLISHED' ? new Date() : null,
        totalStock: variants.filter((variant) => variant.active !== false).reduce((sum, variant) => sum + variant.stock, 0),
        features: { create: (dto.featureIds ?? []).map((featureId) => ({ featureId })) },
        variants: {
          create: variants.map((variant, index) => ({
            colorId: variant.colorId,
            name: variant.name || colors.get(variant.colorId)!.name,
            sku: variant.sku ?? `${sku}-${colors.get(variant.colorId)!.slug}`.slice(0, 60),
            stock: variant.stock,
            isDefault: variant.isDefault ?? false,
            active: variant.active ?? true,
            sortOrder: index,
            images: { create: variant.images.map((image, order) => ({ ...image, sortOrder: order })) },
          })),
        },
      },
      select: { id: true },
    });
    return this.adminGet(product.id);
  }

  /**
   * Full update from the admin editor. Variants are matched by id (or by colour), so a
   * colour that already has orders is kept (deactivated) instead of deleted, preserving
   * order history. Images that disappear are removed from Cloudinary after the commit.
   */
  async update(id: string, dto: ProductInputDto) {
    const existing = await this.prisma.product.findUnique({
      where: { id },
      select: {
        id: true,
        sku: true,
        status: true,
        publishedAt: true,
        variants: {
          select: { id: true, colorId: true, images: { select: { url: true, publicId: true } }, _count: { select: { orderItems: true } } },
        },
      },
    });
    if (!existing) throw new NotFoundException('Product not found');
    const { colors, variants } = await this.validateInput(dto);

    const byId = new Map(existing.variants.map((variant) => [variant.id, variant]));
    const byColor = new Map(existing.variants.map((variant) => [variant.colorId, variant]));
    const resolved = variants.map((variant) => {
      const match = variant.id ? byId.get(variant.id) : byColor.get(variant.colorId);
      if (variant.id && !match) throw new BadRequestException('A colour in this form no longer exists. Reload and try again.');
      return { input: variant, existingId: match?.id };
    });
    const keptIds = new Set(resolved.map((item) => item.existingId).filter(Boolean) as string[]);
    const dropped = existing.variants.filter((variant) => !keptIds.has(variant.id));
    const toDeactivate = dropped.filter((variant) => variant._count.orderItems > 0).map((variant) => variant.id);
    const toDelete = dropped.filter((variant) => variant._count.orderItems === 0).map((variant) => variant.id);

    const newUrls = new Set(variants.flatMap((variant) => variant.images.map((image) => image.url)));
    const orphanedPublicIds = existing.variants
      .filter((variant) => !toDeactivate.includes(variant.id))
      .flatMap((variant) => variant.images)
      .filter((image) => !newUrls.has(image.url))
      .map((image) => image.publicId);

    const status = dto.status ?? existing.status;
    const sku = dto.sku ?? existing.sku;

    await this.prisma.$transaction(
      async (tx) => {
        if (toDelete.length) await tx.productVariant.deleteMany({ where: { id: { in: toDelete } } });
        if (toDeactivate.length) {
          await tx.productVariant.updateMany({ where: { id: { in: toDeactivate } }, data: { active: false, isDefault: false } });
        }
        // Images of kept variants are rewritten in order: one delete + one insert for all of them.
        if (keptIds.size) await tx.variantImage.deleteMany({ where: { variantId: { in: [...keptIds] } } });

        const variantIds: string[] = [];
        for (const [index, { input, existingId }] of resolved.entries()) {
          const data = {
            colorId: input.colorId,
            name: input.name || colors.get(input.colorId)!.name,
            stock: input.stock,
            isDefault: input.isDefault ?? false,
            active: input.active ?? true,
            sortOrder: index,
            ...(input.sku && { sku: input.sku }),
          };
          const saved = existingId
            ? await tx.productVariant.update({ where: { id: existingId }, data, select: { id: true } })
            : await tx.productVariant.create({
                data: { ...data, productId: id, sku: input.sku ?? `${sku}-${colors.get(input.colorId)!.slug}-${shortId(2)}`.slice(0, 60) },
                select: { id: true },
              });
          variantIds.push(saved.id);
        }
        await tx.variantImage.createMany({
          data: resolved.flatMap(({ input }, index) =>
            input.images.map((image, order) => ({ ...image, variantId: variantIds[index], sortOrder: order })),
          ),
        });

        await tx.productFeature.deleteMany({ where: { productId: id } });
        if (dto.featureIds?.length) {
          await tx.productFeature.createMany({ data: dto.featureIds.map((featureId) => ({ productId: id, featureId })) });
        }
        await tx.product.update({
          where: { id },
          data: {
            ...this.scalarData(dto),
            sku,
            status,
            publishedAt: status === 'PUBLISHED' ? (existing.publishedAt ?? new Date()) : existing.publishedAt,
          },
        });
        await syncProductStock(tx, [id]);
      },
      { timeout: 15_000 },
    );

    void this.uploads.destroy(orphanedPublicIds);
    return this.adminGet(id);
  }

  async setStatus(id: string, status: 'DRAFT' | 'PUBLISHED' | 'ARCHIVED') {
    const product = await this.prisma.product.findUnique({ where: { id }, select: { publishedAt: true } });
    if (!product) throw new NotFoundException('Product not found');
    await this.prisma.product.update({
      where: { id },
      data: { status, publishedAt: status === 'PUBLISHED' ? (product.publishedAt ?? new Date()) : undefined },
    });
    return this.adminGet(id);
  }

  async updateVariantStock(variantId: string, stock: number) {
    const variant = await this.prisma.$transaction(async (tx) => {
      const updated = await tx.productVariant.update({ where: { id: variantId }, data: { stock }, select: { productId: true } });
      await syncProductStock(tx, [updated.productId]);
      return updated;
    });
    return this.adminGet(variant.productId);
  }

  /** Products with orders are archived (history must keep pointing at them); others are deleted. */
  async remove(id: string) {
    const product = await this.prisma.product.findUnique({
      where: { id },
      select: { _count: { select: { orderItems: true } }, variants: { select: { images: { select: { publicId: true } } } } },
    });
    if (!product) throw new NotFoundException('Product not found');
    if (product._count.orderItems > 0) {
      await this.prisma.product.update({ where: { id }, data: { status: 'ARCHIVED', isFeatured: false, showInExplore: false } });
      return { archived: true };
    }
    await this.prisma.product.delete({ where: { id } });
    void this.uploads.destroy(product.variants.flatMap((variant) => variant.images.map((image) => image.publicId)));
    return { archived: false };
  }

  // ───────────── Helpers ─────────────

  private publicWhere(query: ProductQueryDto): Prisma.ProductWhereInput {
    const slugIn = (values?: string[]) => (values?.length ? { slug: { in: values.map((value) => value.toLowerCase()) } } : undefined);
    const priceField = query.currency === 'BDT' ? 'priceBdt' : 'priceUsd';
    const price =
      query.minPrice !== undefined || query.maxPrice !== undefined ? { gte: query.minPrice, lte: query.maxPrice } : undefined;
    return {
      status: 'PUBLISHED',
      brand: slugIn(query.brand),
      category: slugIn(query.category),
      bodyType: slugIn(query.bodyType),
      fuelType: slugIn(query.fuelType),
      warranty: slugIn(query.warranty),
      condition: slugIn(query.condition),
      ...(query.model?.length && { model: { in: query.model, mode: 'insensitive' } }),
      ...(query.color?.length && { variants: { some: { active: true, color: { slug: { in: query.color } } } } }),
      ...(query.availability === 'in-stock' && { totalStock: { gt: 0 } }),
      ...(query.availability === 'out-of-stock' && { totalStock: 0 }),
      ...(price && { [priceField]: price }),
      ...(query.featured !== undefined && { isFeatured: query.featured }),
      ...(query.explore !== undefined && { showInExplore: query.explore }),
      ...(query.search && {
        OR: [
          { name: { contains: query.search, mode: 'insensitive' } },
          { model: { contains: query.search, mode: 'insensitive' } },
          { brand: { name: { contains: query.search, mode: 'insensitive' } } },
          { tags: { has: query.search.toLowerCase() } },
        ],
      }),
    };
  }

  /** Sort keys map to fixed orderBy clauses; `id` makes page boundaries stable. */
  private orderBy(sort: ProductSort, currency: 'USD' | 'BDT'): Prisma.ProductOrderByWithRelationInput[] {
    const price = currency === 'BDT' ? 'priceBdt' : 'priceUsd';
    const map: Record<ProductSort, Prisma.ProductOrderByWithRelationInput[]> = {
      newest: [{ createdAt: 'desc' }],
      'price-asc': [{ [price]: 'asc' }],
      'price-desc': [{ [price]: 'desc' }],
      'year-desc': [{ year: 'desc' }],
      'mileage-asc': [{ mileage: 'asc' }],
      'rating-desc': [{ ratingAverage: 'desc' }, { ratingCount: 'desc' }],
      'name-asc': [{ name: 'asc' }],
      popular: [{ soldCount: 'desc' }],
    };
    return [...map[sort], { id: 'asc' }];
  }

  private scalarData(dto: ProductInputDto) {
    return {
      name: dto.name,
      model: dto.model,
      year: dto.year,
      mileage: dto.mileage ?? 0,
      engineSize: dto.engineSize ?? null,
      shortDescription: dto.shortDescription ?? null,
      description: dto.description ?? null,
      tags: [...new Set((dto.tags ?? []).map((tag) => tag.trim().toLowerCase()).filter(Boolean))],
      priceUsd: dto.priceUsd,
      compareAtPriceUsd: dto.compareAtPriceUsd ?? null,
      priceBdt: dto.priceBdt,
      compareAtPriceBdt: dto.compareAtPriceBdt ?? null,
      isFeatured: dto.isFeatured ?? false,
      showInExplore: dto.showInExplore ?? false,
      brandId: dto.brandId,
      categoryId: dto.categoryId,
      bodyTypeId: dto.bodyTypeId ?? null,
      fuelTypeId: dto.fuelTypeId ?? null,
      transmissionId: dto.transmissionId ?? null,
      conditionId: dto.conditionId ?? null,
      warrantyId: dto.warrantyId ?? null,
      availabilityId: dto.availabilityId ?? null,
    };
  }

  private async validateInput(dto: ProductInputDto) {
    for (const [price, compare, label] of [
      [dto.priceUsd, dto.compareAtPriceUsd, 'USD'],
      [dto.priceBdt, dto.compareAtPriceBdt, 'BDT'],
    ] as const) {
      if (compare != null && compare <= price) {
        throw new BadRequestException(`The previous ${label} price must be higher than the current price`);
      }
    }

    const colorIds = dto.variants.map((variant) => variant.colorId);
    if (new Set(colorIds).size !== colorIds.length) throw new BadRequestException('Each colour can be added only once');
    const variantSkus = dto.variants.map((variant) => variant.sku).filter(Boolean);
    if (new Set(variantSkus).size !== variantSkus.length) throw new BadRequestException('Each colour needs its own SKU');
    this.uploads.assertAllowedImageUrls(dto.variants.flatMap((variant) => variant.images.map((image) => image.url)));

    const single = (id: string | null | undefined, group: OptionGroup, label: string) => ({ id, group, label });
    const options = await this.catalog.assertOptions([
      single(dto.brandId, 'BRAND', 'brand'),
      single(dto.categoryId, 'CATEGORY', 'category'),
      single(dto.bodyTypeId, 'BODY_TYPE', 'body type'),
      single(dto.fuelTypeId, 'FUEL_TYPE', 'fuel type'),
      single(dto.transmissionId, 'TRANSMISSION', 'transmission'),
      single(dto.conditionId, 'CONDITION', 'condition'),
      single(dto.warrantyId, 'WARRANTY', 'warranty'),
      single(dto.availabilityId, 'AVAILABILITY', 'availability'),
      ...(dto.featureIds ?? []).map((id) => single(id, 'FEATURE', 'feature')),
      ...colorIds.map((id) => single(id, 'COLOR', 'colour')),
    ]);

    // Exactly one active default colour: the first one marked, otherwise the first active one.
    const activeVariants = dto.variants.filter((variant) => variant.active !== false);
    if (!activeVariants.length) throw new BadRequestException('At least one colour must be active');
    const defaultVariant = activeVariants.find((variant) => variant.isDefault) ?? activeVariants[0];
    const variants: VariantInputDto[] = dto.variants.map((variant) => ({ ...variant, isDefault: variant === defaultVariant }));

    return { colors: options, variants };
  }

  private async uniqueSlug(name: string): Promise<string> {
    const base = slugify(name) || 'car';
    const taken = await this.prisma.product.findUnique({ where: { slug: base }, select: { id: true } });
    return taken ? `${base}-${shortId()}` : base;
  }

  private async generateSku(name: string): Promise<string> {
    const prefix = slugify(name).replace(/-/g, '').slice(0, 6).toUpperCase() || 'CAR';
    return `AS-${prefix}-${shortId().toUpperCase()}`;
  }
}
