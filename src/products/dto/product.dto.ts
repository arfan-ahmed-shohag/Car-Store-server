import { Transform, Type } from 'class-transformer';
import {
  ArrayMaxSize,
  ArrayMinSize,
  IsArray,
  IsBoolean,
  IsIn,
  IsInt,
  IsNumber,
  IsOptional,
  IsString,
  IsUUID,
  Matches,
  Max,
  MaxLength,
  Min,
  MinLength,
  ValidateNested,
} from 'class-validator';
import { trim } from '../../auth/dto/auth.dto';
import { PaginationQueryDto } from '../../common/pagination';
import { toStringArray } from '../../common/slug';

const MAX_PRICE = 99_999_999;
const SKU_RULE = /^[A-Za-z0-9][A-Za-z0-9_-]{1,39}$/;
const upper = ({ value }: { value: unknown }) => (typeof value === 'string' ? value.toUpperCase() : value);
const bool = ({ value }: { value: unknown }) => (value === 'true' || value === true ? true : value === 'false' || value === false ? false : value);

export class VariantImageDto {
  @IsString() @MaxLength(500)
  url: string;

  @IsOptional() @IsString() @MaxLength(255)
  publicId?: string;

  @IsOptional() @Transform(trim) @IsString() @MaxLength(200)
  alt?: string;
}

export class VariantInputDto {
  /** Present when editing an existing variant; omitted for a new colour. */
  @IsOptional() @IsUUID()
  id?: string;

  @IsUUID()
  colorId: string;

  /** Defaults to the colour's name. */
  @IsOptional() @Transform(trim) @IsString() @MaxLength(80)
  name?: string;

  @IsOptional() @Transform(trim) @Matches(SKU_RULE, { message: 'SKU may contain letters, numbers, - and _' })
  sku?: string;

  @Type(() => Number) @IsInt() @Min(0) @Max(100_000)
  stock: number;

  @IsOptional() @IsBoolean()
  isDefault?: boolean;

  @IsOptional() @IsBoolean()
  active?: boolean;

  /** The first image is the variant's cover. */
  @IsArray() @ArrayMinSize(1, { message: 'Add at least one image for every colour' }) @ArrayMaxSize(8)
  @ValidateNested({ each: true }) @Type(() => VariantImageDto)
  images: VariantImageDto[];
}

export class ProductInputDto {
  @Transform(trim) @IsString() @MinLength(2) @MaxLength(140)
  name: string;

  @Transform(trim) @IsString() @MinLength(1) @MaxLength(100)
  model: string;

  @IsOptional() @Transform(trim) @Matches(SKU_RULE, { message: 'SKU may contain letters, numbers, - and _' })
  sku?: string;

  @IsOptional() @Transform(upper) @IsIn(['DRAFT', 'PUBLISHED', 'ARCHIVED'])
  status?: 'DRAFT' | 'PUBLISHED' | 'ARCHIVED';

  @IsUUID() brandId: string;
  @IsUUID() categoryId: string;
  @IsOptional() @IsUUID() bodyTypeId?: string | null;
  @IsOptional() @IsUUID() fuelTypeId?: string | null;
  @IsOptional() @IsUUID() transmissionId?: string | null;
  @IsOptional() @IsUUID() conditionId?: string | null;
  @IsOptional() @IsUUID() warrantyId?: string | null;
  @IsOptional() @IsUUID() availabilityId?: string | null;

  @IsOptional() @IsArray() @ArrayMaxSize(50) @IsUUID('all', { each: true })
  featureIds?: string[];

  @Type(() => Number) @IsInt() @Min(1886) @Max(new Date().getFullYear() + 2)
  year: number;

  @IsOptional() @Type(() => Number) @IsInt() @Min(0) @Max(5_000_000)
  mileage?: number;

  @IsOptional() @Transform(trim) @IsString() @MaxLength(40)
  engineSize?: string;

  @IsOptional() @Transform(trim) @IsString() @MaxLength(240)
  shortDescription?: string;

  @IsOptional() @Transform(trim) @IsString() @MaxLength(10_000)
  description?: string;

  @IsOptional() @IsArray() @ArrayMaxSize(20) @IsString({ each: true }) @MaxLength(40, { each: true })
  tags?: string[];

  @Type(() => Number) @IsNumber({ maxDecimalPlaces: 2 }) @Min(1) @Max(MAX_PRICE)
  priceUsd: number;

  @IsOptional() @Type(() => Number) @IsNumber({ maxDecimalPlaces: 2 }) @Min(1) @Max(MAX_PRICE)
  compareAtPriceUsd?: number | null;

  @Type(() => Number) @IsNumber({ maxDecimalPlaces: 2 }) @Min(1) @Max(MAX_PRICE)
  priceBdt: number;

  @IsOptional() @Type(() => Number) @IsNumber({ maxDecimalPlaces: 2 }) @Min(1) @Max(MAX_PRICE)
  compareAtPriceBdt?: number | null;

  @IsOptional() @IsBoolean()
  isFeatured?: boolean;

  @IsOptional() @IsBoolean()
  showInExplore?: boolean;

  @IsArray() @ArrayMinSize(1, { message: 'Add at least one colour' }) @ArrayMaxSize(20)
  @ValidateNested({ each: true }) @Type(() => VariantInputDto)
  variants: VariantInputDto[];
}

export class UpdateStockDto {
  @Type(() => Number) @IsInt() @Min(0) @Max(100_000)
  stock: number;
}

export class UpdateProductStatusDto {
  @Transform(upper) @IsIn(['DRAFT', 'PUBLISHED', 'ARCHIVED'])
  status: 'DRAFT' | 'PUBLISHED' | 'ARCHIVED';
}

export const PRODUCT_SORTS = ['newest', 'price-asc', 'price-desc', 'year-desc', 'mileage-asc', 'rating-desc', 'name-asc', 'popular'] as const;
export type ProductSort = (typeof PRODUCT_SORTS)[number];

export class ProductQueryDto extends PaginationQueryDto {
  @IsOptional() @Transform(trim) @IsString() @MaxLength(100)
  search?: string;

  /** Option slugs, e.g. ?brand=toyota&brand=bmw or ?brand=toyota,bmw */
  @IsOptional() @Transform(toStringArray) @IsArray() @IsString({ each: true }) @MaxLength(100, { each: true })
  brand?: string[];

  @IsOptional() @Transform(toStringArray) @IsArray() @IsString({ each: true }) @MaxLength(100, { each: true })
  model?: string[];

  @IsOptional() @Transform(toStringArray) @IsArray() @IsString({ each: true }) @MaxLength(100, { each: true })
  bodyType?: string[];

  @IsOptional() @Transform(toStringArray) @IsArray() @IsString({ each: true }) @MaxLength(100, { each: true })
  fuelType?: string[];

  @IsOptional() @Transform(toStringArray) @IsArray() @IsString({ each: true }) @MaxLength(100, { each: true })
  category?: string[];

  @IsOptional() @Transform(toStringArray) @IsArray() @IsString({ each: true }) @MaxLength(100, { each: true })
  warranty?: string[];

  @IsOptional() @Transform(toStringArray) @IsArray() @IsString({ each: true }) @MaxLength(100, { each: true })
  color?: string[];

  @IsOptional() @Transform(toStringArray) @IsArray() @IsString({ each: true }) @MaxLength(100, { each: true })
  condition?: string[];

  @IsOptional() @IsIn(['in-stock', 'out-of-stock'])
  availability?: 'in-stock' | 'out-of-stock';

  @IsOptional() @Transform(upper) @IsIn(['USD', 'BDT'])
  currency: 'USD' | 'BDT' = 'USD';

  @IsOptional() @Type(() => Number) @IsNumber() @Min(0) @Max(MAX_PRICE)
  minPrice?: number;

  @IsOptional() @Type(() => Number) @IsNumber() @Min(0) @Max(MAX_PRICE)
  maxPrice?: number;

  @IsOptional() @Transform(bool) @IsBoolean()
  featured?: boolean;

  @IsOptional() @Transform(bool) @IsBoolean()
  explore?: boolean;

  @IsOptional() @IsIn(PRODUCT_SORTS)
  sort: ProductSort = 'newest';
}

export class AdminProductQueryDto extends PaginationQueryDto {
  @IsOptional() @Transform(trim) @IsString() @MaxLength(100)
  search?: string;

  @IsOptional() @IsUUID()
  brandId?: string;

  @IsOptional() @Transform(upper) @IsIn(['DRAFT', 'PUBLISHED', 'ARCHIVED'])
  status?: 'DRAFT' | 'PUBLISHED' | 'ARCHIVED';

  @IsOptional() @IsIn(['low', 'out'])
  stock?: 'low' | 'out';
}

/** Side-by-side comparison: 2 to 4 cars, by id, in the order they should be shown. */
export const MAX_COMPARE = 4;

export class CompareQueryDto {
  @Transform(toStringArray)
  @IsArray()
  @ArrayMinSize(2, { message: 'Choose at least 2 cars to compare' })
  @ArrayMaxSize(MAX_COMPARE, { message: `You can compare up to ${MAX_COMPARE} cars at a time` })
  @IsUUID('all', { each: true })
  ids!: string[];
}
