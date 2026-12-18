import { ConflictException } from '@nestjs/common';
import { Prisma } from '../generated/prisma/client';

/**
 * One spelling per phone number, so the unique index catches the same number written
 * differently: separators are dropped and Bangladeshi numbers with the country code
 * (+8801…, 8801…) are stored in the local form (01…).
 */
export function normalisePhone({ value }: { value: unknown }) {
  if (typeof value !== 'string') return value;
  const compact = value.trim().replace(/[\s\-().]/g, '');
  // An empty field clears the number.
  if (compact === '') return null;
  const bangladeshi = /^(?:\+?88)(01\d{9})$/.exec(compact);
  return bangladeshi ? bangladeshi[1] : compact;
}

/** Turns a unique-constraint error on User into a message naming the field that clashed. */
export function userConflict(error: unknown): ConflictException | null {
  if (!(error instanceof Prisma.PrismaClientKnownRequestError) || error.code !== 'P2002') return null;
  // With driver adapters the constraint details live under meta.driverAdapterError.
  const meta = error.meta as
    | { target?: string[] | string; driverAdapterError?: { cause?: { constraint?: { fields?: string[]; index?: string } } } }
    | undefined;
  const constraint = meta?.driverAdapterError?.cause?.constraint;
  const details = [meta?.target, constraint?.fields, constraint?.index, error.message].flat().filter(Boolean).join(' ');
  if (/phone/i.test(details)) return new ConflictException('This phone number is already registered');
  return new ConflictException('An account with this email already exists');
}
