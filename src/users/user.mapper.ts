import type { Prisma } from '../generated/prisma/client';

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
  location: true,
  about: true,
  district: true,
  upazila: true,
  postOffice: true,
  postalCode: true,
  avatarUrl: true,
  lastLoginAt: true,
  createdAt: true,
} as const satisfies Prisma.UserSelect;

export type PublicUserRow = Prisma.UserGetPayload<{ select: typeof publicUserSelect }>;

export function toPublicUser(user: PublicUserRow) {
  return {
    ...user,
    role: user.role.toLowerCase() as 'user' | 'admin',
    status: user.status.toLowerCase() as 'active' | 'blocked',
    gender: user.gender?.toLowerCase() ?? null,
    fullName: `${user.firstName} ${user.lastName}`.trim(),
  };
}

export type PublicUser = ReturnType<typeof toPublicUser>;
