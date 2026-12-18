import { BadRequestException, Injectable, NotFoundException } from '@nestjs/common';
import type { Prisma } from '../generated/prisma/client';
import { LocationsService } from '../locations/locations.service';
import { PrismaService } from '../prisma/prisma.service';
import type { AddressDto } from './dto/users.dto';
import { addressSelect, toAddress } from './user.mapper';

export const MAX_ADDRESSES = 10;

/**
 * A customer's address book. Locations are checked against the bundled data and stored as
 * codes plus names. Exactly one address is the default whenever the book is not empty.
 */
@Injectable()
export class AddressesService {
  constructor(
    private readonly prisma: PrismaService,
    private readonly locations: LocationsService,
  ) {}

  async list(userId: string) {
    const rows = await this.prisma.address.findMany({
      where: { userId },
      orderBy: [{ isDefault: 'desc' }, { createdAt: 'desc' }],
      take: MAX_ADDRESSES,
      select: addressSelect,
    });
    return rows.map(toAddress);
  }

  async create(userId: string, dto: AddressDto) {
    const data = this.toData(dto);
    const address = await this.prisma.$transaction(async (tx) => {
      const count = await tx.address.count({ where: { userId } });
      if (count >= MAX_ADDRESSES) throw new BadRequestException(`You can save up to ${MAX_ADDRESSES} addresses`);
      // The first address is always the default.
      const isDefault = count === 0 || dto.isDefault === true;
      if (isDefault) await tx.address.updateMany({ where: { userId, isDefault: true }, data: { isDefault: false } });
      return tx.address.create({ data: { ...data, userId, isDefault }, select: addressSelect });
    });
    return toAddress(address);
  }

  async update(userId: string, id: string, dto: AddressDto) {
    const data = this.toData(dto);
    const address = await this.prisma.$transaction(async (tx) => {
      const current = await tx.address.findFirst({ where: { id, userId }, select: { isDefault: true } });
      if (!current) throw new NotFoundException('Address not found');
      // Unsetting the default is done by choosing another default, never by leaving none.
      const isDefault = current.isDefault || dto.isDefault === true;
      if (isDefault && !current.isDefault) await tx.address.updateMany({ where: { userId, isDefault: true }, data: { isDefault: false } });
      return tx.address.update({ where: { id }, data: { ...data, isDefault }, select: addressSelect });
    });
    return toAddress(address);
  }

  async setDefault(userId: string, id: string) {
    const address = await this.prisma.$transaction(async (tx) => {
      const exists = await tx.address.count({ where: { id, userId } });
      if (!exists) throw new NotFoundException('Address not found');
      await tx.address.updateMany({ where: { userId, isDefault: true, NOT: { id } }, data: { isDefault: false } });
      return tx.address.update({ where: { id }, data: { isDefault: true }, select: addressSelect });
    });
    return toAddress(address);
  }

  async remove(userId: string, id: string) {
    await this.prisma.$transaction(async (tx) => {
      const removed = await tx.address.findFirst({ where: { id, userId }, select: { isDefault: true } });
      if (!removed) throw new NotFoundException('Address not found');
      await tx.address.delete({ where: { id } });
      if (removed.isDefault) {
        // Promote the most recently added address so a default always exists.
        const next = await tx.address.findFirst({ where: { userId }, orderBy: { createdAt: 'desc' }, select: { id: true } });
        if (next) await tx.address.update({ where: { id: next.id }, data: { isDefault: true } });
      }
    });
    return null;
  }

  /** Fetches one of the user's addresses (for checkout); null when it is not theirs. */
  findOwn(userId: string, id: string) {
    return this.prisma.address.findFirst({ where: { id, userId }, select: addressSelect });
  }

  private toData(dto: AddressDto) {
    const location = this.locations.resolve(dto);
    const { countryName: _countryName, ...stored } = location;
    return {
      ...stored,
      label: dto.label ?? 'HOME',
      recipientName: dto.recipientName,
      phone: dto.phone,
      line1: dto.line1,
      line2: dto.line2 || null,
    } satisfies Omit<Prisma.AddressUncheckedCreateInput, 'userId'>;
  }
}
