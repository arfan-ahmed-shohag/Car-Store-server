import { IsBoolean, IsNumber, IsOptional, Max, Min } from 'class-validator';

const money = { maxDecimalPlaces: 2 };

export class CheckoutSettingsDto {
  @IsNumber(money) @Min(0) @Max(10_000_000)
  deliveryFeeUsd: number;

  @IsNumber(money) @Min(0) @Max(1_000_000_000)
  deliveryFeeBdt: number;

  /** Null or left out: delivery is never free. */
  @IsOptional() @IsNumber(money) @Min(1) @Max(100_000_000)
  freeDeliveryOverUsd?: number | null;

  @IsOptional() @IsNumber(money) @Min(1) @Max(10_000_000_000)
  freeDeliveryOverBdt?: number | null;

  @IsBoolean()
  codEnabled: boolean;
}
