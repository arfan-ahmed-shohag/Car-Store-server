import { Transform, Type } from 'class-transformer';
import {
  IsBoolean,
  IsIn,
  IsInt,
  IsNumber,
  IsOptional,
  IsString,
  Matches,
  Max,
  MaxLength,
  Min,
  MinLength,
} from 'class-validator';
import { trim } from '../../auth/dto/auth.dto';
import { OPTION_GROUP_KEY_LIST, type OptionGroupKey } from '../option-groups';

export class CreateCatalogOptionDto {
  @IsIn(OPTION_GROUP_KEY_LIST)
  group: OptionGroupKey;

  @Transform(trim) @IsString() @MinLength(1) @MaxLength(80)
  name: string;

  @IsOptional() @IsBoolean()
  active?: boolean;

  /** Required for colours. */
  @IsOptional() @Matches(/^#[0-9a-fA-F]{6}$/, { message: 'color must be a hex colour such as #bd2638' })
  color?: string;

  @IsOptional() @IsString() @MaxLength(500)
  logoUrl?: string;

  @IsOptional() @Type(() => Number) @IsNumber({ maxDecimalPlaces: 2 }) @Min(0.2) @Max(3)
  logoScale?: number;

  @IsOptional() @Type(() => Number) @IsInt() @Min(0) @Max(10_000)
  sortOrder?: number;
}

export class UpdateCatalogOptionDto {
  @IsOptional() @Transform(trim) @IsString() @MinLength(1) @MaxLength(80)
  name?: string;

  @IsOptional() @IsBoolean()
  active?: boolean;

  @IsOptional() @Matches(/^#[0-9a-fA-F]{6}$/, { message: 'color must be a hex colour such as #bd2638' })
  color?: string;

  @IsOptional() @IsString() @MaxLength(500)
  logoUrl?: string;

  @IsOptional() @Type(() => Number) @IsNumber({ maxDecimalPlaces: 2 }) @Min(0.2) @Max(3)
  logoScale?: number;

  @IsOptional() @Type(() => Number) @IsInt() @Min(0) @Max(10_000)
  sortOrder?: number;
}

export class AdminOptionQueryDto {
  @IsOptional() @IsIn(OPTION_GROUP_KEY_LIST)
  group?: OptionGroupKey;
}
