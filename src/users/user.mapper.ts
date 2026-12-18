import type { Prisma } from '../generated/prisma/client';

/** The columns of a saved address that are returned to its owner and to admins. */
export const addressSelect = {
  id: true,
  label: true,
  recipientName: true,
  phone: true,
  countryCode: true,
  regionCode: true,
  regionName: true,
  cityCode: true,
  cityName: true,
  areaCode: true,
  areaName: true,
  postalCode: true,
  line1: true,
  line2: true,
  isDefault: true,
  createdAt: true,
  updatedAt: true,
} as const satisfies Prisma.AddressSelect;

export type AddressRow = Prisma.AddressGetPayload<{ select: typeof addressSelect }>;

export function toAddress(address: AddressRow) {
  return { ...address, label: address.label.toLowerCase() as 'home' | 'work' | 'other' };
}

/** Columns that are safe to return. passwordHash, lockout and token fields are never selected. */
export const publicUserSelect = {
  id: true,
  firstName: true,
  lastName: true,
  email: true,
  phoneNumber: true,
  role: true,
  status: true,
  gender: true,
  dateOfBirth: true,
  about: true,
  preferredCurrency: true,
  marketingOptIn: true,
  avatarUrl: true,
  lastLoginAt: true,
  createdAt: true,
  // The default delivery address, in the same query.
  addresses: { where: { isDefault: true }, take: 1, select: addressSelect },
} as const satisfies Prisma.UserSelect;

export type PublicUserRow = Prisma.UserGetPayload<{ select: typeof publicUserSelect }>;

export function toPublicUser({ addresses, ...user }: PublicUserRow) {
  const address = addresses[0];
  return {
    ...user,
    role: user.role.toLowerCase() as 'user' | 'admin',
    status: user.status.toLowerCase() as 'active' | 'blocked',
    gender: user.gender?.toLowerCase() ?? null,
    fullName: `${user.firstName} ${user.lastName}`.trim(),
    defaultAddress: address ? toAddress(address) : null,
  };
}

export type PublicUser = ReturnType<typeof toPublicUser>;
