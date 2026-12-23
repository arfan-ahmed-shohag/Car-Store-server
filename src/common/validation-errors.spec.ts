import 'reflect-metadata';
import { plainToInstance, Type } from 'class-transformer';
import { ArrayMinSize, IsArray, IsEmail, IsIn, IsInt, IsString, IsUUID, Matches, MaxLength, Min, MinLength, ValidateNested, validateSync } from 'class-validator';
import { fieldLabel, formatValidationErrors } from './validation-errors';

// Small stand-ins for the real DTOs (which pull in Nest, which Jest can't load as ESM).
class SignUp {
  @IsString() @MinLength(2) @MaxLength(50) firstName: string;
  @IsString() @MinLength(1) lastName: string;
  @IsEmail() email: string;
  @Matches(/^01\d{9}$/, { message: 'Enter a valid phone number' }) phoneNumber: string;
  @IsString() @MinLength(8) password: string;
}
class Line {
  @IsUUID() variantId: string;
  @IsInt() @Min(1) quantity: number;
}
class Order {
  @IsArray() @ArrayMinSize(1) @ValidateNested({ each: true }) @Type(() => Line) items: Line[];
  @IsIn(['USD', 'BDT']) currency: string;
}

const messagesFor = <T extends object>(cls: new () => T, body: object) =>
  formatValidationErrors(validateSync(plainToInstance(cls, body), { whitelist: true, forbidNonWhitelisted: true }));

describe('formatValidationErrors', () => {
  it('names fields in plain English', () => {
    expect(fieldLabel('firstName')).toBe('First name');
    expect(fieldLabel('brandId')).toBe('Brand');
    expect(fieldLabel('featureIds')).toBe('Features');
    expect(fieldLabel('priceUsd')).toBe('USD price');
    expect(fieldLabel('colorId')).toBe('Colour');
  });

  it('rewords default messages and keeps the ones written in the DTO', () => {
    const messages = messagesFor(SignUp, { firstName: 'A', lastName: '', email: 'nope', phoneNumber: '12', password: 'short', role: 'admin' });
    expect(messages).toEqual(
      expect.arrayContaining([
        'First name must be at least 2 characters',
        'Last name is required',
        'Enter a valid email address',
        'Enter a valid phone number',
        'Password must be at least 8 characters',
        '"role" is not an accepted field',
      ]),
    );
    expect(messages.some((m) => /firstName|longer than/.test(m))).toBe(false);
  });

  it('gives one message per field', () => {
    expect(messagesFor(SignUp, { firstName: 'Arfan', lastName: 'Ahmed', email: 'a@b.co', phoneNumber: '01712345678', password: 12345678 })).toEqual([
      'Password must be text',
    ]);
  });

  it('names items in nested lists', () => {
    const messages = messagesFor(Order, { items: [{ variantId: 'x', quantity: 1 }, { variantId: '7d1c3c1e-6b0e-4a59-9a2b-3f4d5e6a7b8c', quantity: 0 }], currency: 'EUR' });
    expect(messages).toEqual(['Item 1: Variant is not valid', 'Item 2: Quantity must be at least 1', 'Currency must be one of: USD, BDT']);
  });
});

describe('formatValidationErrors ordering', () => {
  it('puts unknown fields after the ones a person can fix, even inside lists', () => {
    const messages = messagesFor(Order, { items: [{ variantId: '7d1c3c1e-6b0e-4a59-9a2b-3f4d5e6a7b8c', quantity: 1, price: 1 }], currency: 'EUR' });
    expect(messages).toEqual(['Currency must be one of: USD, BDT', 'Item 1: "price" is not an accepted field']);
  });
});
