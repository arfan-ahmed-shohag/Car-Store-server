import { Transform } from 'class-transformer';
import {
  IsBoolean,
  IsDateString,
  IsEmail,
  IsEnum,
  IsIn,
  IsOptional,
  IsString,
  Matches,
  MaxLength,
  MinLength,
} from 'class-validator';
import { normaliseEmail, PASSWORD_MESSAGE, PASSWORD_RULE, PHONE_RULE, trim } from '../../auth/dto/auth.dto';
import { PASSWORD_MAX_LENGTH } from '../../auth/password.service';
import { normalisePhone } from '../phone';
import { PaginationQueryDto } from '../../common/pagination';

/** Location codes: letters, digits, dots and dashes (e.g. US.CA, BD3026, BD3026-T-gulshan). */
export const LOCATION_CODE = /^[A-Za-z0-9.-]{1,40}$/;

const upper = ({ value }: { value: unknown }) => (typeof value === 'string' ? value.toUpperCase() : value);

export class UpdateProfileDto {
  @IsOptional() @Transform(trim) @IsString() @MinLength(2) @MaxLength(50)
  firstName?: string;

  @IsOptional() @Transform(trim) @IsString() @MinLength(1) @MaxLength(50)
  lastName?: string;

  @IsOptional() @Transform(normalisePhone) @Matches(PHONE_RULE, { message: 'Enter a valid phone number' })
  phoneNumber?: string;

  @IsOptional() @Transform(upper) @IsEnum(['MALE', 'FEMALE', 'OTHER'])
  gender?: 'MALE' | 'FEMALE' | 'OTHER';

  @IsOptional() @IsDateString({ strict: true })
  dateOfBirth?: string;

  @IsOptional() @Transform(trim) @IsString() @MaxLength(500)
  about?: string;

  /** null clears the choice. */
  @IsOptional() @Transform(upper) @IsIn(['USD', 'BDT'])
  preferredCurrency?: 'USD' | 'BDT' | null;

  @IsOptional() @IsBoolean()
  marketingOptIn?: boolean;

  /** Must be an image uploaded through /admin/uploads (checked in the service). */
  @IsOptional() @IsString() @MaxLength(500)
  avatarUrl?: string;
}

export class AdminUserQueryDto extends PaginationQueryDto {
  @IsOptional() @Transform(trim) @IsString() @MaxLength(100)
  search?: string;

  @IsOptional() @Transform(upper) @IsEnum(['USER', 'ADMIN'])
  role?: 'USER' | 'ADMIN';

  @IsOptional() @Transform(upper) @IsEnum(['ACTIVE', 'BLOCKED'])
  status?: 'ACTIVE' | 'BLOCKED';

  /** Whitelisted sort keys: user input is never passed to orderBy directly. */
  @IsOptional() @IsIn(['newest', 'oldest', 'name'])
  sort: 'newest' | 'oldest' | 'name' = 'newest';

  /** Location filters match the customer's default address (codes from /locations). */
  @IsOptional() @Transform(upper) @Matches(/^[A-Z]{2}$/)
  country?: string;

  @IsOptional() @Matches(LOCATION_CODE)
  region?: string;

  @IsOptional() @Matches(LOCATION_CODE)
  city?: string;

  @IsOptional() @IsIn(['true', 'false'])
  marketing?: 'true' | 'false';
}

/** Which customer locations to count: countries, or the regions of one country, or the cities of one region. */
export class CustomerLocationQueryDto {
  @IsOptional() @Transform(upper) @Matches(/^[A-Z]{2}$/)
  country?: string;

  @IsOptional() @Matches(LOCATION_CODE)
  region?: string;
}

/** A saved address. Location parts are codes checked against the bundled location data. */
export class AddressDto {
  @IsOptional() @Transform(upper) @IsEnum(['HOME', 'WORK', 'OTHER'])
  label?: 'HOME' | 'WORK' | 'OTHER';

  @Transform(trim) @IsString() @MinLength(2) @MaxLength(120)
  recipientName: string;

  @Transform(normalisePhone) @Matches(PHONE_RULE, { message: 'Enter a valid phone number' })
  phone: string;

  @Transform(upper) @Matches(/^[A-Z]{2}$/, { message: 'Choose a country' })
  countryCode: string;

  @IsOptional() @Matches(LOCATION_CODE)
  regionCode?: string;

  @IsOptional() @Matches(LOCATION_CODE)
  cityCode?: string;

  /** Only when the city is not in the list (outside Bangladesh). */
  @IsOptional() @Transform(trim) @IsString() @MaxLength(120)
  cityName?: string;

  @IsOptional() @Matches(LOCATION_CODE)
  areaCode?: string;

  @IsOptional() @Transform(trim) @IsString() @MaxLength(20)
  postalCode?: string;

  @Transform(trim) @IsString() @MinLength(3) @MaxLength(200)
  line1: string;

  @IsOptional() @Transform(trim) @IsString() @MaxLength(200)
  line2?: string;

  @IsOptional() @IsBoolean()
  isDefault?: boolean;
}

export class UpdateUserStatusDto {
  @Transform(upper) @IsEnum(['ACTIVE', 'BLOCKED'])
  status: 'ACTIVE' | 'BLOCKED';
}

export class CreateAdminDto {
  @Transform(trim) @IsString() @MinLength(2) @MaxLength(50)
  firstName: string;

  @Transform(trim) @IsString() @MinLength(1) @MaxLength(50)
  lastName: string;

  @Transform(normaliseEmail) @IsEmail() @MaxLength(254)
  email: string;

  @IsOptional() @Transform(normalisePhone) @Matches(PHONE_RULE, { message: 'Enter a valid phone number' })
  phoneNumber?: string;

  @IsString() @MaxLength(PASSWORD_MAX_LENGTH) @Matches(PASSWORD_RULE, { message: PASSWORD_MESSAGE })
  password: string;
}
