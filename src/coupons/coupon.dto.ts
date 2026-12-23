import { Transform } from 'class-transformer';
import { IsBoolean, IsDateString, IsIn, IsInt, IsNumber, IsOptional, IsString, IsUUID, Matches, Max, MaxLength, Min, ValidateIf } from 'class-validator';
import { trim } from '../auth/dto/auth.dto';
import { PaginationQueryDto } from '../common/pagination';

const upperCode = ({ value }: { value: unknown }) => (typeof value === 'string' ? value.trim().toUpperCase() : value);
const money = { maxDecimalPlaces: 2 };
export const COUPON_CODE_RULE = /^[A-Z0-9_-]{3,40}$/;

export class CouponDto {
  @Transform(upperCode) @IsString() @Matches(COUPON_CODE_RULE, { message: 'Use 3 to 40 letters, numbers, dashes or underscores for the code' })
  code: string;

  @IsOptional() @Transform(trim) @IsString() @MaxLength(200)
  description?: string;

  @IsIn(['PERCENT', 'FIXED'], { message: 'Choose a percentage or a fixed amount' })
  type: 'PERCENT' | 'FIXED';

  @ValidateIf((dto: CouponDto) => dto.type === 'PERCENT') @IsInt() @Min(1) @Max(100)
  percentOff?: number;

  @ValidateIf((dto: CouponDto) => dto.type === 'FIXED') @IsNumber(money) @Min(1) @Max(100_000_000)
  amountOffUsd?: number;

  @ValidateIf((dto: CouponDto) => dto.type === 'FIXED') @IsNumber(money) @Min(1) @Max(10_000_000_000)
  amountOffBdt?: number;

  @IsOptional() @IsNumber(money) @Min(1) @Max(100_000_000)
  maxDiscountUsd?: number | null;

  @IsOptional() @IsNumber(money) @Min(1) @Max(10_000_000_000)
  maxDiscountBdt?: number | null;

  @IsOptional() @IsNumber(money) @Min(1) @Max(100_000_000)
  minOrderUsd?: number | null;

  @IsOptional() @IsNumber(money) @Min(1) @Max(10_000_000_000)
  minOrderBdt?: number | null;

  /** Only this car is discounted. Left out: the whole order. */
  @IsOptional() @IsUUID()
  productId?: string | null;

  @IsOptional() @IsDateString()
  startsAt?: string;

  @IsDateString()
  endsAt: string;

  /** Left out: unlimited. */
  @IsOptional() @IsInt() @Min(1) @Max(1_000_000)
  usageLimit?: number | null;

  /** Left out: unlimited. */
  @IsOptional() @IsInt() @Min(1) @Max(1000)
  perUserLimit?: number | null;

  @IsOptional() @IsBoolean()
  active?: boolean;
}

export class CouponQueryDto extends PaginationQueryDto {
  @IsOptional() @Transform(trim) @IsString() @MaxLength(40)
  search?: string;

  @IsOptional() @IsIn(['ACTIVE', 'SCHEDULED', 'EXPIRED', 'INACTIVE'])
  state?: 'ACTIVE' | 'SCHEDULED' | 'EXPIRED' | 'INACTIVE';
}
