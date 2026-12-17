import { Transform, Type } from 'class-transformer';
import {
  ArrayMaxSize,
  ArrayMinSize,
  IsArray,
  IsIn,
  IsInt,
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
import { PHONE_RULE, trim } from '../../auth/dto/auth.dto';
import { PaginationQueryDto } from '../../common/pagination';

const upper = ({ value }: { value: unknown }) => (typeof value === 'string' ? value.toUpperCase() : value);

export const MAX_QUANTITY_PER_ITEM = 5;

export class OrderItemInputDto {
  @IsUUID()
  variantId: string;

  @Type(() => Number) @IsInt() @Min(1) @Max(MAX_QUANTITY_PER_ITEM)
  quantity: number;
}

export class ShippingAddressDto {
  @Transform(trim) @IsString() @MinLength(2) @MaxLength(120)
  name: string;

  @Transform(trim) @Matches(PHONE_RULE, { message: 'Enter a valid phone number' })
  phone: string;

  @Transform(trim) @IsString() @MinLength(5) @MaxLength(300)
  address: string;

  @Transform(trim) @IsString() @MinLength(2) @MaxLength(80)
  city: string;

  @IsOptional() @Transform(trim) @IsString() @MaxLength(20)
  postalCode?: string;

  @IsOptional() @Transform(upper) @Matches(/^[A-Z]{2}$/, { message: 'country must be a 2-letter code' })
  country?: string;
}

/**
 * Only variant ids and quantities come from the client. Prices, names and totals are
 * always computed on the server from the database.
 */
export class CreateOrderDto {
  @IsArray() @ArrayMinSize(1) @ArrayMaxSize(10)
  @ValidateNested({ each: true }) @Type(() => OrderItemInputDto)
  items: OrderItemInputDto[];

  @Transform(upper) @IsIn(['USD', 'BDT'])
  currency: 'USD' | 'BDT';

  @ValidateNested() @Type(() => ShippingAddressDto)
  shipping: ShippingAddressDto;

  @IsOptional() @Transform(trim) @IsString() @MaxLength(500)
  notes?: string;
}

export class MyOrdersQueryDto extends PaginationQueryDto {
  @IsOptional() @Transform(upper) @IsIn(['PENDING', 'PROCESSING', 'SHIPPED', 'DELIVERED', 'CANCELLED'])
  status?: 'PENDING' | 'PROCESSING' | 'SHIPPED' | 'DELIVERED' | 'CANCELLED';
}

export class AdminOrderQueryDto extends MyOrdersQueryDto {
  @IsOptional() @Transform(trim) @IsString() @MaxLength(100)
  search?: string;

  @IsOptional() @Transform(upper) @IsIn(['UNPAID', 'PAID', 'FAILED', 'EXPIRED', 'REFUNDED', 'PARTIALLY_REFUNDED'])
  paymentStatus?: 'UNPAID' | 'PAID' | 'FAILED' | 'EXPIRED' | 'REFUNDED' | 'PARTIALLY_REFUNDED';
}

export class UpdateOrderStatusDto {
  @Transform(upper) @IsIn(['PROCESSING', 'SHIPPED', 'DELIVERED'])
  status: 'PROCESSING' | 'SHIPPED' | 'DELIVERED';
}

export class CheckoutResultQueryDto {
  @IsString() @Matches(/^cs_(test|live)_[A-Za-z0-9]{10,200}$/, { message: 'Invalid checkout session' })
  session_id: string;
}

export class IdempotencyKeyDto {
  @IsOptional() @IsString() @Matches(/^[A-Za-z0-9_-]{8,100}$/, { message: 'Invalid Idempotency-Key header' })
  key?: string;
}
