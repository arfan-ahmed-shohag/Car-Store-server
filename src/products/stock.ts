import type { Prisma } from '../generated/prisma/client';

type Db = Pick<Prisma.TransactionClient, '$executeRaw'>;

/**
 * Recomputes Product.totalStock from its active variants for many products in ONE statement
 * (no per-product loop). Values are bound parameters, not string-concatenated SQL.
 */
export async function syncProductStock(db: Db, productIds: string[]): Promise<void> {
  const ids = [...new Set(productIds)];
  if (!ids.length) return;
  await db.$executeRaw`
    UPDATE "Product" AS p
    SET "totalStock" = COALESCE(
      (SELECT SUM(v."stock") FROM "ProductVariant" AS v WHERE v."productId" = p."id" AND v."active" = true), 0
    )
    WHERE p."id" = ANY(${ids}::uuid[])`;
}
