import { Type } from 'class-transformer';
import { IsInt, IsOptional, Max, Min } from 'class-validator';

export const MAX_PAGE_SIZE = 50;

/**
 * Every list endpoint is paginated and capped. Unbounded `findMany` calls are how an
 * API runs out of memory once the table grows, so there is no "return everything" mode.
 */
export class PaginationQueryDto {
  @IsOptional()
  @Type(() => Number)
  @IsInt()
  @Min(1)
  @Max(10_000)
  page: number = 1;

  @IsOptional()
  @Type(() => Number)
  @IsInt()
  @Min(1)
  @Max(MAX_PAGE_SIZE)
  limit: number = 12;
}

export interface PageMeta {
  page: number;
  limit: number;
  total: number;
  totalPage: number;
}

const PAGINATED = Symbol('paginated');

export interface Paginated<T> {
  [PAGINATED]: true;
  items: T[];
  meta: PageMeta;
}

export function skipTake(query: { page: number; limit: number }) {
  return { skip: (query.page - 1) * query.limit, take: query.limit };
}

export function paginated<T>(items: T[], total: number, query: { page: number; limit: number }): Paginated<T> {
  return {
    [PAGINATED]: true,
    items,
    meta: {
      page: query.page,
      limit: query.limit,
      total,
      totalPage: Math.max(1, Math.ceil(total / query.limit)),
    },
  };
}

export function isPaginated(value: unknown): value is Paginated<unknown> {
  return typeof value === 'object' && value !== null && PAGINATED in value;
}
