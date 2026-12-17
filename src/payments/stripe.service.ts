import { BadRequestException, Injectable } from '@nestjs/common';
import Stripe from 'stripe';
import { AppConfig } from '../config/app-config.service';

/** One Stripe client for the process (it keeps an HTTP agent; never create one per request). */
@Injectable()
export class StripeService {
  readonly client: Stripe;
  private readonly webhookSecret: string;

  constructor(config: AppConfig) {
    this.client = new Stripe(config.get('STRIPE_SECRET_KEY'), {
      maxNetworkRetries: 2, // retries reuse the same idempotency key, so they are safe
      timeout: 20_000,
      appInfo: { name: 'AutoSphere API' },
    });
    this.webhookSecret = config.get('STRIPE_WEBHOOK_SECRET');
  }

  /** Verifies the Stripe-Signature header against the exact raw request bytes. */
  constructWebhookEvent(rawBody: Buffer | undefined, signature: string | undefined): Stripe.Event {
    if (!rawBody || !signature) throw new BadRequestException('Missing Stripe signature');
    try {
      return this.client.webhooks.constructEvent(rawBody, signature, this.webhookSecret);
    } catch {
      throw new BadRequestException('Invalid Stripe signature');
    }
  }
}
