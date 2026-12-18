import { Transform } from 'class-transformer';
import {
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

  @IsOptional() @Transform(trim) @IsString() @MaxLength(120)
  location?: string;

  @IsOptional() @Transform(trim) @IsString() @MaxLength(500)
  about?: string;

  @IsOptional() @Transform(trim) @IsString() @MaxLength(80)
  district?: string;

  @IsOptional() @Transform(trim) @IsString() @MaxLength(80)
  upazila?: string;

  @IsOptional() @Transform(trim) @IsString() @MaxLength(80)
  postOffice?: string;

  @IsOptional() @Transform(trim) @IsString() @MaxLength(20)
  postalCode?: string;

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
