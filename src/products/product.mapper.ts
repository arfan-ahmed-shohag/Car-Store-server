import type { Prisma } from '../generated/prisma/client';
import { toNumber } from '../common/money';

const optionName = { select: { id: true, name: true, slug: true } } as const;

/**
 * Everything a product card needs in ONE Prisma call. Prisma loads each relation level with
 * a single batched query (WHERE id IN (...)), so a page of 12 cards costs a fixed handful of
 * queries no matter how many cards, colours or images there are: no N+1.
 */
export const productCardSelect = {
  id: true,
  slug: true,
  name: true,
  model: true,
  year: true,
  mileage: true,
  shortDescription: true,
  priceUsd: true,
  compareAtPriceUsd: true,
  priceBdt: true,
  compareAtPriceBdt: true,
  totalStock: true,
  ratingAverage: true,
  ratingCount: true,
  isFeatured: true,
  createdAt: true,
  brand: optionName,
  category: optionName,
  bodyType: optionName,
  fuelType: optionName,
  transmission: optionName,
  condition: optionName,
  variants: {
    where: { active: true },
    orderBy: [{ isDefault: 'desc' }, { sortOrder: 'asc' }],
    select: {
      id: true,
      name: true,
      stock: true,
      isDefault: true,
      color: { select: { id: true, name: true, slug: true, colorHex: true } },
      images: { orderBy: { sortOrder: 'asc' }, take: 8, select: { url: true, alt: true } },
    },
  },
} as const satisfies Prisma.ProductSelect;

export const productDetailSelect = {
  ...productCardSelect,
  sku: true,
  status: true,
  engineSize: true,
  description: true,
  tags: true,
  soldCount: true,
  warranty: optionName,
  availability: optionName,
  features: { select: { feature: optionName }, orderBy: { feature: { name: 'asc' } } },
} as const satisfies Prisma.ProductSelect;

export const adminProductSelect = {
  ...productDetailSelect,
  showInExplore: true,
  publishedAt: true,
  updatedAt: true,
  brandId: true,
  categoryId: true,
  bodyTypeId: true,
  fuelTypeId: true,
  transmissionId: true,
  conditionId: true,
  warrantyId: true,
  availabilityId: true,
  variants: {
    orderBy: [{ isDefault: 'desc' }, { sortOrder: 'asc' }],
    select: {
      id: true,
      name: true,
      sku: true,
      stock: true,
      isDefault: true,
      active: true,
      colorId: true,
      color: { select: { id: true, name: true, slug: true, colorHex: true } },
      images: { orderBy: { sortOrder: 'asc' }, select: { id: true, url: true, publicId: true, alt: true } },
    },
  },
} as const satisfies Prisma.ProductSelect;

type CardRow = Prisma.ProductGetPayload<{ select: typeof productCardSelect }>;
type DetailRow = Prisma.ProductGetPayload<{ select: typeof productDetailSelect }>;
type AdminRow = Prisma.ProductGetPayload<{ select: typeof adminProductSelect }>;

const money = (usd: Prisma.Decimal | null, bdt: Prisma.Decimal | null) =>
  usd === null || bdt === null ? null : { USD: toNumber(usd)!, BDT: toNumber(bdt)! };

/**
 * Card shape used by the storefront: each variant carries its own colour swatch and its
 * own image list, so picking a colour swaps the images without another request.
 */
export function toProductCard(row: CardRow) {
  const variants = row.variants.map((variant) => ({
    id: variant.id,
    name: variant.name,
    color: variant.color.colorHex ?? '#cccccc',
    colorName: variant.color.name,
    colorSlug: variant.color.slug,
    stock: variant.stock,
    inStock: variant.stock > 0,
    isDefault: variant.isDefault,
    images: variant.images.map((image) => image.url),
  }));
  return {
    id: row.id,
    slug: row.slug,
    name: row.name,
    model: row.model,
    year: row.year,
    mileage: row.mileage,
    description: row.shortDescription ?? '',
    price: money(row.priceUsd, row.priceBdt)!,
    previousPrice: money(row.compareAtPriceUsd, row.compareAtPriceBdt),
    brand: row.brand.name,
    brandSlug: row.brand.slug,
    category: row.category.name,
    bodyType: row.bodyType?.name ?? null,
    fuelType: row.fuelType?.name ?? null,
    transmission: row.transmission?.name ?? null,
    condition: row.condition?.name ?? null,
    rating: toNumber(row.ratingAverage) ?? 0,
    ratingCount: row.ratingCount,
    totalStock: row.totalStock,
    inStock: row.totalStock > 0,
    isFeatured: row.isFeatured,
    createdAt: row.createdAt,
    image: variants[0]?.images[0] ?? null,
    variants,
  };
}

export function toProductDetail(row: DetailRow, deal: { USD: number; BDT: number; endsAt: Date } | null) {
  return {
    ...toProductCard(row),
    sku: row.sku,
    status: row.status,
    engineSize: row.engineSize,
    longDescription: row.description ?? '',
    tags: row.tags,
    soldCount: row.soldCount,
    warranty: row.warranty?.name ?? null,
    availability: row.availability?.name ?? null,
    features: row.features.map((item) => item.feature.name),
    deal,
  };
}

/** Editor shape: option ids instead of names, every variant (including inactive) and image ids. */
export function toAdminProduct(row: AdminRow) {
  return {
    ...toProductDetail(row, null),
    showInExplore: row.showInExplore,
    publishedAt: row.publishedAt,
    updatedAt: row.updatedAt,
    priceUsd: toNumber(row.priceUsd),
    compareAtPriceUsd: toNumber(row.compareAtPriceUsd),
    priceBdt: toNumber(row.priceBdt),
    compareAtPriceBdt: toNumber(row.compareAtPriceBdt),
    brandId: row.brandId,
    categoryId: row.categoryId,
    bodyTypeId: row.bodyTypeId,
    fuelTypeId: row.fuelTypeId,
    transmissionId: row.transmissionId,
    conditionId: row.conditionId,
    warrantyId: row.warrantyId,
    availabilityId: row.availabilityId,
    featureIds: row.features.map((item) => item.feature.id),
    variants: row.variants.map((variant) => ({
      id: variant.id,
      colorId: variant.colorId,
      name: variant.name,
      sku: variant.sku,
      stock: variant.stock,
      isDefault: variant.isDefault,
      active: variant.active,
      color: variant.color.colorHex ?? '#cccccc',
      colorName: variant.color.name,
      images: variant.images.map((image) => ({ id: image.id, url: image.url, publicId: image.publicId, alt: image.alt })),
    })),
  };
}
