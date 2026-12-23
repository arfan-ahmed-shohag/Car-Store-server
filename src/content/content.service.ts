import { BadRequestException, Injectable, NotFoundException } from '@nestjs/common';
import { plainToInstance } from 'class-transformer';
import { validate } from 'class-validator';
import { formatValidationErrors } from '../common/validation-errors';
import type { Prisma } from '../generated/prisma/client';
import { toOptionResponse } from '../catalog/catalog.service';
import { toNumber } from '../common/money';
import { PrismaService } from '../prisma/prisma.service';
import { productCardSelect, toProductCard } from '../products/product.mapper';
import { UploadsService } from '../uploads/uploads.service';
import { CtaSettingDto, DealDto, HeroSlideDto, NewsletterSettingDto, PromotionDto, SettingKey } from './content.dto';

const SETTING_DTOS = { newsletter: NewsletterSettingDto, cta: CtaSettingDto } as const;

@Injectable()
export class ContentService {
  constructor(
    private readonly prisma: PrismaService,
    private readonly uploads: UploadsService,
  ) {}

  /**
   * Everything the home page renders, in one response. The sections are independent, so
   * they load in parallel; each is a single (batched) query: no N+1 and one round trip
   * for the browser.
   */
  async home() {
    const now = new Date();
    const published = { status: 'PUBLISHED' } as const;
    const [heroSlides, brands, newArrivals, promotions, featured, explore, deal, settings] = await Promise.all([
      this.prisma.heroSlide.findMany({ where: { active: true }, orderBy: { sortOrder: 'asc' }, take: 8 }),
      this.prisma.catalogOption.findMany({ where: { group: 'BRAND', active: true }, orderBy: [{ sortOrder: 'asc' }, { name: 'asc' }], take: 40 }),
      this.prisma.product.findMany({ where: published, orderBy: [{ createdAt: 'desc' }, { id: 'asc' }], take: 8, select: productCardSelect }),
      this.prisma.promotion.findMany({ where: { active: true }, orderBy: { sortOrder: 'asc' }, take: 8 }),
      this.prisma.product.findMany({ where: { ...published, isFeatured: true }, orderBy: [{ ratingAverage: 'desc' }, { id: 'asc' }], take: 8, select: productCardSelect }),
      this.prisma.product.findMany({ where: { ...published, showInExplore: true }, orderBy: [{ createdAt: 'desc' }, { id: 'asc' }], take: 4, select: productCardSelect }),
      this.prisma.deal.findFirst({
        where: { active: true, startsAt: { lte: now }, endsAt: { gt: now }, product: published },
        orderBy: { endsAt: 'asc' },
        select: { id: true, priceUsd: true, priceBdt: true, endsAt: true, product: { select: productCardSelect } },
      }),
      this.prisma.siteSetting.findMany({ where: { key: { in: ['newsletter', 'cta'] } } }),
    ]);
    const setting = (key: SettingKey) => settings.find((row) => row.key === key)?.value ?? null;
    return {
      heroSlides,
      brands: brands.filter((brand) => brand.logoUrl).map(toOptionResponse),
      newArrivals: newArrivals.map(toProductCard),
      promotions,
      featured: featured.map(toProductCard),
      explore: explore.map(toProductCard),
      deal: deal && {
        id: deal.id,
        price: { USD: toNumber(deal.priceUsd)!, BDT: toNumber(deal.priceBdt)! },
        endsAt: deal.endsAt,
        product: toProductCard(deal.product),
      },
      newsletter: setting('newsletter'),
      cta: setting('cta'),
    };
  }

  // Hero slides
  listSlides() {
    return this.prisma.heroSlide.findMany({ orderBy: { sortOrder: 'asc' }, take: 100 });
  }
  createSlide(dto: HeroSlideDto) {
    this.uploads.assertAllowedImageUrls([dto.imageUrl]);
    return this.prisma.heroSlide.create({ data: dto });
  }
  updateSlide(id: string, dto: HeroSlideDto) {
    this.uploads.assertAllowedImageUrls([dto.imageUrl]);
    return this.prisma.heroSlide.update({ where: { id }, data: dto });
  }
  async removeSlide(id: string) {
    await this.prisma.heroSlide.delete({ where: { id } });
    return null;
  }

  // Promotions
  listPromotions() {
    return this.prisma.promotion.findMany({ orderBy: { sortOrder: 'asc' }, take: 100 });
  }
  createPromotion(dto: PromotionDto) {
    this.uploads.assertAllowedImageUrls([dto.imageUrl]);
    return this.prisma.promotion.create({ data: dto });
  }
  updatePromotion(id: string, dto: PromotionDto) {
    this.uploads.assertAllowedImageUrls([dto.imageUrl]);
    return this.prisma.promotion.update({ where: { id }, data: dto });
  }
  async removePromotion(id: string) {
    await this.prisma.promotion.delete({ where: { id } });
    return null;
  }

  // Deals
  async listDeals() {
    const rows = await this.prisma.deal.findMany({
      orderBy: { endsAt: 'desc' },
      take: 100,
      include: { product: { select: { id: true, name: true, slug: true, priceUsd: true, priceBdt: true } } },
    });
    return rows.map((row) => ({
      ...row,
      priceUsd: toNumber(row.priceUsd),
      priceBdt: toNumber(row.priceBdt),
      product: { ...row.product, priceUsd: toNumber(row.product.priceUsd), priceBdt: toNumber(row.product.priceBdt) },
    }));
  }
  async createDeal(dto: DealDto) {
    return this.prisma.deal.create({ data: await this.dealData(dto) });
  }
  async updateDeal(id: string, dto: DealDto) {
    return this.prisma.deal.update({ where: { id }, data: await this.dealData(dto) });
  }
  async removeDeal(id: string) {
    await this.prisma.deal.delete({ where: { id } });
    return null;
  }

  // Settings
  async getSetting(key: SettingKey) {
    const row = await this.prisma.siteSetting.findUnique({ where: { key } });
    if (!row) throw new NotFoundException('Setting not found');
    return row.value;
  }

  /** Settings are JSON, so they are validated against the DTO for their key before saving. */
  async putSetting(key: SettingKey, body: unknown) {
    const dto: NewsletterSettingDto | CtaSettingDto = plainToInstance(
      SETTING_DTOS[key] as new () => NewsletterSettingDto | CtaSettingDto,
      body as object,
    );
    const errors = await validate(dto, { whitelist: true, forbidNonWhitelisted: true });
    if (errors.length) {
      throw new BadRequestException(formatValidationErrors(errors));
    }
    const image = dto instanceof CtaSettingDto ? dto.image : dto.backgroundImage;
    this.uploads.assertAllowedImageUrls([image]);
    const value = { ...dto } as unknown as Prisma.InputJsonValue;
    const row = await this.prisma.siteSetting.upsert({ where: { key }, update: { value }, create: { key, value } });
    return row.value;
  }

  private async dealData(dto: DealDto) {
    const product = await this.prisma.product.findUnique({ where: { id: dto.productId }, select: { priceUsd: true, priceBdt: true } });
    if (!product) throw new BadRequestException('Choose a valid product');
    if (dto.priceUsd >= toNumber(product.priceUsd)! || dto.priceBdt >= toNumber(product.priceBdt)!) {
      throw new BadRequestException('A deal price must be lower than the regular price');
    }
    const startsAt = dto.startsAt ? new Date(dto.startsAt) : new Date();
    const endsAt = new Date(dto.endsAt);
    if (endsAt <= startsAt) throw new BadRequestException('The deal must end after it starts');
    return { productId: dto.productId, priceUsd: dto.priceUsd, priceBdt: dto.priceBdt, startsAt, endsAt, active: dto.active ?? true };
  }
}
