import { Transform, Type } from 'class-transformer';
import {
  ArrayMaxSize,
  ArrayMinSize,
  IsArray,
  IsBoolean,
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
  ValidateIf,
  ValidateNested,
} from 'class-validator';
import { PHONE_RULE, trim } from '../../auth/dto/auth.dto';
import { LOCATION_CODE } from '../../users/dto/users.dto';
import { normalisePhone } from '../../users/phone';
import { PaginationQueryDto } from '../../common/pagination';

const upper = ({ value }: { value: unknown }) => (typeof value === 'string' ? value.toUpperCase() : value);
/** Codes are stored upper-case; an empty box means no coupon. */
const couponCode = ({ value }: { value: unknown }) => (typeof value === 'string' ? value.trim().toUpperCase() || undefined : value);

export const MAX_QUANTITY_PER_ITEM = 5;

const isNewAddress = (shipping: { addressId?: string }) => !shipping.addressId;

export class OrderItemInputDto {
  @IsUUID()
  variantId: string;

  @Type(() => Number) @IsInt() @Min(1) @Max(MAX_QUANTITY_PER_ITEM)
  quantity: number;
}

/**
 * Where to deliver: one of the customer's saved addresses (addressId), or a new address
 * whose location parts are codes from /locations (checked by LocationsService).
 */
export class ShippingAddressDto {
  @IsOptional() @IsUUID()
  addressId?: string;

  @ValidateIf(isNewAddress) @Transform(trim) @IsString() @MinLength(2) @MaxLength(120)
  name?: string;

  @ValidateIf(isNewAddress) @Transform(normalisePhone) @Matches(PHONE_RULE, { message: 'Enter a valid phone number' })
  phone?: string;

  @ValidateIf(isNewAddress) @Transform(upper) @Matches(/^[A-Z]{2}$/, { message: 'Choose a country' })
  countryCode?: string;

  @IsOptional() @Matches(LOCATION_CODE)
  regionCode?: string;

  @IsOptional() @Matches(LOCATION_CODE)
  cityCode?: string;

  @IsOptional() @Transform(trim) @IsString() @MaxLength(120)
  cityName?: string;

  @IsOptional() @Matches(LOCATION_CODE)
  areaCode?: string;

  @IsOptional() @Transform(trim) @IsString() @MaxLength(20)
  postalCode?: string;

  @ValidateIf(isNewAddress) @Transform(trim) @IsString() @MinLength(3) @MaxLength(200)
  line1?: string;

  @IsOptional() @Transform(trim) @IsString() @MaxLength(200)
  line2?: string;

  /** Also save a new address to the customer's address book. */
  @IsOptional() @IsBoolean()
  saveAddress?: boolean;
}

/**
 * Only variant ids and quantities come from the client. Prices, names and totals are
 * always computed on the server from the database.
 */
export class QuoteOrderDto {
  @IsArray() @ArrayMinSize(1) @ArrayMaxSize(10)
  @ValidateNested({ each: true }) @Type(() => OrderItemInputDto)
  items: OrderItemInputDto[];

  @Transform(upper) @IsIn(['USD', 'BDT'])
  currency: 'USD' | 'BDT';

  /** Optional discount code; checked against every coupon rule on the server. */
  @IsOptional() @Transform(couponCode) @IsString() @MaxLength(40)
  couponCode?: string;

  /** STRIPE (pay online now) or COD (pay in cash on delivery). Defaults to STRIPE. */
  @IsOptional() @Transform(upper) @IsIn(['STRIPE', 'COD'], { message: 'Choose card payment or cash on delivery' })
  paymentMethod?: 'STRIPE' | 'COD';
}

export class CreateOrderDto extends QuoteOrderDto {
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

  /** Delivery location filters (codes from /locations). */
  @IsOptional() @Transform(upper) @Matches(/^[A-Z]{2}$/)
  country?: string;

  @IsOptional() @Matches(LOCATION_CODE)
  region?: string;

  @IsOptional() @Transform(upper) @IsIn(['STRIPE', 'COD'])
  paymentMethod?: 'STRIPE' | 'COD';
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
