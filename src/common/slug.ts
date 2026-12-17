import { randomBytes } from 'node:crypto';

export function slugify(value: string): string {
  return value
    .normalize('NFKD')
    .replace(/[\u0300-\u036f]/g, '')
    .toLowerCase()
    .replace(/[^a-z0-9]+/g, '-')
    .replace(/^-+|-+$/g, '')
    .slice(0, 90);
}

/** Short random suffix used to keep generated slugs and SKUs unique. */
export const shortId = (bytes = 3) => randomBytes(bytes).toString('hex');

export const UUID_RE = /^[0-9a-f]{8}-[0-9a-f]{4}-[1-8][0-9a-f]{3}-[89ab][0-9a-f]{3}-[0-9a-f]{12}$/i;

/** Normalises `?brand=a&brand=b` and `?brand=a,b` to ['a', 'b']. */
export const toStringArray = ({ value }: { value: unknown }): string[] | undefined => {
  if (value === undefined || value === null || value === '') return undefined;
  const list = (Array.isArray(value) ? value : [value]).flatMap((item) => String(item).split(','));
  return list.map((item) => item.trim()).filter(Boolean).slice(0, 30);
};
