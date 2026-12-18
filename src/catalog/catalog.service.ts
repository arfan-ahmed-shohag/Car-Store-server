import { BadRequestException, ConflictException, Injectable, NotFoundException } from '@nestjs/common';
import { Prisma, type CatalogOption, type OptionGroup } from '../generated/prisma/client';
import { toNumber } from '../common/money';
import { slugify } from '../common/slug';
import { PrismaService } from '../prisma/prisma.service';
import { UploadsService } from '../uploads/uploads.service';
import { CreateCatalogOptionDto, UpdateCatalogOptionDto } from './dto/catalog.dto';
import { groupKeyOf, OPTION_GROUP_KEY_LIST, OPTION_GROUP_KEYS, OptionGroupKey, PRODUCT_FK_BY_GROUP } from './option-groups';

export function toOptionResponse(option: CatalogOption) {
  return {
    id: option.id,
    group: groupKeyOf(option.group),
    name: option.name,
    slug: option.slug,
    active: option.active,
    color: option.colorHex,
    logoUrl: option.logoUrl,
    logoScale: toNumber(option.logoScale),
    sortOrder: option.sortOrder,
  };
}

@Injectable()
export class CatalogService {
  constructor(
    private readonly prisma: PrismaService,
    private readonly uploads: UploadsService,
  ) {}

  /** Active options for storefront filters and the product form, plus the models in use. */
  async publicOptions() {
    const [options, models] = await this.prisma.$transaction([
      this.prisma.catalogOption.findMany({
        where: { active: true },
        orderBy: [{ group: 'asc' }, { sortOrder: 'asc' }, { name: 'asc' }],
      }),
      this.prisma.product.findMany({
        where: { status: 'PUBLISHED' },
        distinct: ['model'],
        select: { model: true },
        orderBy: { model: 'asc' },
        take: 200,
      }),
    ]);
    const grouped = Object.fromEntries(OPTION_GROUP_KEY_LIST.map((key) => [key, [] as ReturnType<typeof toOptionResponse>[]]));
    for (const option of options) grouped[groupKeyOf(option.group)].push(toOptionResponse(option));
    return { ...grouped, models: models.map((row) => row.model) };
  }

  /** Every option (active and inactive) of one group, with how many products use each. */
  async adminList(groupKey: OptionGroupKey = 'brands') {
    const group = OPTION_GROUP_KEYS[groupKey];
    const [options, counts] = await Promise.all([
      this.prisma.catalogOption.findMany({ where: { group }, orderBy: [{ sortOrder: 'asc' }, { name: 'asc' }] }),
      this.usageCounts(group),
    ]);
    const groupTotals = await this.prisma.catalogOption.groupBy({ by: ['group'], _count: { _all: true } });
    return {
      group: groupKey,
      totals: Object.fromEntries(
        OPTION_GROUP_KEY_LIST.map((key) => [key, groupTotals.find((row) => row.group === OPTION_GROUP_KEYS[key])?._count._all ?? 0]),
      ),
      items: options.map((option) => ({ ...toOptionResponse(option), usageCount: counts.get(option.id) ?? 0 })),
    };
  }

  async create(dto: CreateCatalogOptionDto) {
    const group = OPTION_GROUP_KEYS[dto.group];
    if (group === 'COLOR' && !dto.color) throw new BadRequestException('Choose a swatch colour for this colour option');
    this.uploads.assertAllowedImageUrls([dto.logoUrl]);
    try {
      const option = await this.prisma.catalogOption.create({
        data: {
          group,
          name: dto.name,
          slug: slugify(dto.name) || dto.name.toLowerCase(),
          active: dto.active ?? true,
          colorHex: group === 'COLOR' ? dto.color?.toLowerCase() : null,
          logoUrl: group === 'BRAND' ? dto.logoUrl : null,
          logoScale: group === 'BRAND' ? dto.logoScale : null,
          sortOrder: dto.sortOrder ?? 0,
        },
      });
      return toOptionResponse(option);
    } catch (error) {
      throw this.duplicateError(error);
    }
  }

  async update(id: string, dto: UpdateCatalogOptionDto) {
    const existing = await this.prisma.catalogOption.findUnique({ where: { id } });
    if (!existing) throw new NotFoundException('Option not found');
    this.uploads.assertAllowedImageUrls([dto.logoUrl]);
    try {
      const option = await this.prisma.catalogOption.update({
        where: { id },
        data: {
          name: dto.name,
          slug: dto.name ? slugify(dto.name) || dto.name.toLowerCase() : undefined,
          active: dto.active,
          colorHex: existing.group === 'COLOR' ? dto.color?.toLowerCase() : undefined,
          logoUrl: existing.group === 'BRAND' ? dto.logoUrl : undefined,
          logoScale: existing.group === 'BRAND' ? dto.logoScale : undefined,
          sortOrder: dto.sortOrder,
        },
      });
      return toOptionResponse(option);
    } catch (error) {
      throw this.duplicateError(error);
    }
  }

  /** Options in use cannot be deleted (deactivate them instead); the FK is ON DELETE RESTRICT. */
  async remove(id: string) {
    const option = await this.prisma.catalogOption.findUnique({ where: { id } });
    if (!option) throw new NotFoundException('Option not found');
    const usage = (await this.usageCounts(option.group, [id])).get(id) ?? 0;
    if (usage > 0) {
      throw new ConflictException(`This ${groupKeyOf(option.group).replace(/s$/, '')} is used by ${usage} product(s). Deactivate it instead.`);
    }
    await this.prisma.catalogOption.delete({ where: { id } });
    return null;
  }

  /**
   * Validates, in one query, that every referenced option exists and belongs to the expected
   * group (a colour id cannot be used as a brand). Returns the options by id.
   */
  async assertOptions(expected: { id: string | null | undefined; group: OptionGroup; label: string }[]) {
    const wanted = expected.filter((item): item is { id: string; group: OptionGroup; label: string } => !!item.id);
    const found = wanted.length
      ? await this.prisma.catalogOption.findMany({
          where: { id: { in: [...new Set(wanted.map((item) => item.id))] } },
          select: { id: true, group: true, name: true, slug: true },
        })
      : [];
    const byId = new Map(found.map((option) => [option.id, option]));
    for (const item of wanted) {
      if (byId.get(item.id)?.group !== item.group) throw new BadRequestException(`Choose a valid ${item.label}`);
    }
    return byId;
  }

  /** One grouped query per group, never one query per option. */
  private async usageCounts(group: OptionGroup, ids?: string[]): Promise<Map<string, number>> {
    const counts = new Map<string, number>();
    if (group === 'COLOR') {
      const rows = await this.prisma.productVariant.groupBy({
        by: ['colorId'],
        where: ids ? { colorId: { in: ids } } : undefined,
        _count: { _all: true },
      });
      rows.forEach((row) => counts.set(row.colorId, row._count._all));
      return counts;
    }
    if (group === 'FEATURE') {
      const rows = await this.prisma.productFeature.groupBy({
        by: ['featureId'],
        where: ids ? { featureId: { in: ids } } : undefined,
        _count: { _all: true },
      });
      rows.forEach((row) => counts.set(row.featureId, row._count._all));
      return counts;
    }
    const column = PRODUCT_FK_BY_GROUP[group];
    const rows = (await this.prisma.product.groupBy({
      by: [column],
      // No null filter: brandId/categoryId are required columns and Prisma rejects `not: null` on them.
      // Rows with a null key (optional columns) are skipped below.
      where: ids ? { [column]: { in: ids } } : undefined,
      _count: { _all: true },
    })) as unknown as (Record<string, string | null> & { _count: { _all: number } })[];
    rows.forEach((row) => row[column] && counts.set(row[column], row._count._all));
    return counts;
  }

  private duplicateError(error: unknown) {
    if (error instanceof Prisma.PrismaClientKnownRequestError && error.code === 'P2002') {
      return new ConflictException('This option already exists');
    }
    return error;
  }
}
