import { Injectable } from '@nestjs/common';
import type { Prisma } from '../generated/prisma/client';
import { PrismaService } from '../prisma/prisma.service';
import { STRIPE_MAX_MINOR_AMOUNT } from '../common/money';
import type { CheckoutSettingsDto } from './dto/checkout-settings.dto';
import { DEFAULT_CHECKOUT_SETTINGS, type CheckoutSettings } from './pricing';

const KEY = 'checkout';

/** Delivery fee and payment options, managed by admins and read on every checkout. */
@Injectable()
export class CheckoutSettingsService {
  constructor(private readonly prisma: PrismaService) {}

  async get(): Promise<CheckoutSettings> {
    const row = await this.prisma.siteSetting.findUnique({ where: { key: KEY }, select: { value: true } });
    const stored = (row?.value ?? {}) as Partial<CheckoutSettings>;
    return { ...DEFAULT_CHECKOUT_SETTINGS, ...stored };
  }

  async put(dto: CheckoutSettingsDto): Promise<CheckoutSettings> {
    const value: CheckoutSettings = {
      deliveryFeeUsd: dto.deliveryFeeUsd,
      deliveryFeeBdt: dto.deliveryFeeBdt,
      freeDeliveryOverUsd: dto.freeDeliveryOverUsd ?? null,
      freeDeliveryOverBdt: dto.freeDeliveryOverBdt ?? null,
      codEnabled: dto.codEnabled,
    };
    const json = value as unknown as Prisma.InputJsonValue;
    await this.prisma.siteSetting.upsert({ where: { key: KEY }, create: { key: KEY, value: json }, update: { value: json } });
    return value;
  }

  /** What the checkout page needs to show the options. Amounts are re-checked when the order is placed. */
  async publicOptions() {
    const settings = await this.get();
    return {
      deliveryFee: { USD: settings.deliveryFeeUsd, BDT: settings.deliveryFeeBdt },
      freeDeliveryOver: { USD: settings.freeDeliveryOverUsd, BDT: settings.freeDeliveryOverBdt },
      paymentMethods: { STRIPE: true, COD: settings.codEnabled },
      /** Stripe's per-charge ceiling, in major units; larger orders can only be paid on delivery. */
      onlinePaymentLimit: STRIPE_MAX_MINOR_AMOUNT / 100,
    };
  }
}
