import { Transform, Type } from 'class-transformer';
import { IsBoolean, IsDateString, IsIn, IsInt, IsNumber, IsOptional, IsString, IsUUID, Matches, Max, MaxLength, Min, MinLength } from 'class-validator';
import { trim } from '../auth/dto/auth.dto';

/** Internal storefront links only ("/products?brand=bmw"): no javascript: or external URLs. */
const INTERNAL_HREF = /^\/[A-Za-z0-9\-._~/?=&%]*$/;

export class HeroSlideDto {
  @Transform(trim) @IsString() @MinLength(2) @MaxLength(120) title: string;
  @IsOptional() @Transform(trim) @IsString() @MaxLength(120) subtitle?: string;
  @IsOptional() @Transform(trim) @IsString() @MaxLength(240) description?: string;
  @IsOptional() @Transform(trim) @IsString() @MaxLength(240) detail?: string;
  @IsString() @MaxLength(500) imageUrl: string;
  @IsOptional() @Transform(trim) @IsString() @MaxLength(200) imageAlt?: string;
  @IsOptional() @Transform(trim) @IsString() @MaxLength(40) buttonLabel?: string;
  @IsOptional() @Matches(INTERNAL_HREF, { message: 'The link must be a storefront path such as /products' }) @MaxLength(300) href?: string;
  @IsOptional() @Type(() => Number) @IsInt() @Min(0) @Max(1000) sortOrder?: number;
  @IsOptional() @IsBoolean() active?: boolean;
}

export class PromotionDto {
  @IsOptional() @Transform(trim) @IsString() @MaxLength(80) eyebrow?: string;
  @Transform(trim) @IsString() @MinLength(2) @MaxLength(120) title: string;
  @IsOptional() @Transform(trim) @IsString() @MaxLength(240) description?: string;
  @IsString() @MaxLength(500) imageUrl: string;
  @IsOptional() @Transform(trim) @IsString() @MaxLength(200) imageAlt?: string;
  @IsOptional() @Transform(trim) @IsString() @MaxLength(40) buttonLabel?: string;
  @IsOptional() @Matches(INTERNAL_HREF, { message: 'The link must be a storefront path such as /products' }) @MaxLength(300) href?: string;
  @IsOptional() @Type(() => Number) @IsInt() @Min(0) @Max(1000) sortOrder?: number;
  @IsOptional() @IsBoolean() active?: boolean;
}

export class DealDto {
  @IsUUID() productId: string;
  @Type(() => Number) @IsNumber({ maxDecimalPlaces: 2 }) @Min(1) @Max(99_999_999) priceUsd: number;
  @Type(() => Number) @IsNumber({ maxDecimalPlaces: 2 }) @Min(1) @Max(99_999_999) priceBdt: number;
  @IsOptional() @IsDateString() startsAt?: string;
  @IsDateString() endsAt: string;
  @IsOptional() @IsBoolean() active?: boolean;
}

export class NewsletterSettingDto {
  @Transform(trim) @IsString() @MinLength(2) @MaxLength(120) title: string;
  @Transform(trim) @IsString() @MaxLength(400) description: string;
  @IsString() @MaxLength(500) backgroundImage: string;
  @Transform(trim) @IsString() @MaxLength(40) buttonLabel: string;
}

export class CtaSettingDto {
  @Transform(trim) @IsString() @MinLength(2) @MaxLength(120) title: string;
  @Transform(trim) @IsString() @MaxLength(600) description: string;
  @IsString() @MaxLength(500) image: string;
  @Transform(trim) @IsString() @MaxLength(40) buttonLabel: string;
  @Matches(INTERNAL_HREF, { message: 'The link must be a storefront path such as /contact' }) @MaxLength(300) href: string;
}

export const SETTING_KEYS = ['newsletter', 'cta'] as const;
export type SettingKey = (typeof SETTING_KEYS)[number];

export class SettingKeyParam {
  @IsIn(SETTING_KEYS) key: SettingKey;
}
