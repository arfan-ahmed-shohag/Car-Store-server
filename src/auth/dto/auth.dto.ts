import { Transform } from 'class-transformer';
import { IsEmail, IsNotEmpty, IsOptional, IsString, Matches, MaxLength, MinLength } from 'class-validator';
import { PASSWORD_MAX_LENGTH } from '../password.service';
import { normalisePhone } from '../../users/phone';

export const normaliseEmail = ({ value }: { value: unknown }) =>
  typeof value === 'string' ? value.trim().toLowerCase() : value;
export const trim = ({ value }: { value: unknown }) => (typeof value === 'string' ? value.trim() : value);

/** At least 8 characters with a letter and a number; capped so hashing cost stays bounded. */
export const PASSWORD_RULE = /^(?=.*[A-Za-z])(?=.*\d).{8,}$/;
export const PASSWORD_MESSAGE = 'Password must be at least 8 characters and include a letter and a number';
/** Bangladeshi mobile (01XXXXXXXXX) or international E.164-style numbers. */
export const PHONE_RULE = /^(\+?\d{7,15}|01[3-9]\d{8})$/;

export class RegisterDto {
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

  /** Accepted for convenience; checked against password. */
  @IsOptional() @IsString() @MaxLength(PASSWORD_MAX_LENGTH)
  confirmPassword?: string;
}

export class LoginDto {
  @Transform(normaliseEmail) @IsEmail() @MaxLength(254)
  email: string;

  @IsString() @IsNotEmpty() @MaxLength(PASSWORD_MAX_LENGTH)
  password: string;
}

export class ChangePasswordDto {
  @IsString() @IsNotEmpty() @MaxLength(PASSWORD_MAX_LENGTH)
  currentPassword: string;

  @IsString() @MaxLength(PASSWORD_MAX_LENGTH) @Matches(PASSWORD_RULE, { message: PASSWORD_MESSAGE })
  newPassword: string;
}

/** Reset tokens are 32 random bytes in base64url (43 characters). */
const RESET_TOKEN_RULE = /^[A-Za-z0-9_-]{43}$/;

export class ForgotPasswordDto {
  @Transform(normaliseEmail) @IsEmail() @MaxLength(254)
  email: string;
}

export class ResetTokenDto {
  @IsString() @Matches(RESET_TOKEN_RULE, { message: 'This reset link is invalid' })
  token: string;
}

export class ResetPasswordDto extends ResetTokenDto {
  @IsString() @MaxLength(PASSWORD_MAX_LENGTH) @Matches(PASSWORD_RULE, { message: PASSWORD_MESSAGE })
  password: string;

  @IsOptional() @IsString() @MaxLength(PASSWORD_MAX_LENGTH)
  confirmPassword?: string;
}
