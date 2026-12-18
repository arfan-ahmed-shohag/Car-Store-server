import { Controller, Get, Injectable, Logger, Module } from '@nestjs/common';
import { Throttle } from '@nestjs/throttler';
import { Roles } from '../common/decorators';
import { AppConfig } from '../config/app-config.service';

const SOURCE_URL = 'https://open.er-api.com/v6/latest/USD';
const CACHE_MS = 6 * 60 * 60 * 1000;
/** After a failed fetch, wait this long before asking the provider again. */
const RETRY_AFTER_FAILURE_MS = 10 * 60 * 1000;
const FETCH_TIMEOUT_MS = 5000;
/** Anything outside this band is treated as a bad answer rather than a real BDT rate. */
const SANE_MIN = 50;
const SANE_MAX = 500;

export interface ExchangeRate {
  base: 'USD';
  quote: 'BDT';
  /** How many taka one US dollar buys. */
  rate: number;
  /** live: fetched from the provider; fallback: the provider could not be reached and none was cached. */
  source: 'live' | 'fallback';
  /** When the provider last published the rate (ISO), or null for the fallback. */
  updatedAt: string | null;
}

@Injectable()
export class ExchangeRateService {
  private readonly logger = new Logger(ExchangeRateService.name);
  private cached: ExchangeRate | null = null;
  private nextFetchAt = 0;
  private inFlight: Promise<void> | null = null;

  constructor(private readonly config: AppConfig) {}

  async usdToBdt(): Promise<ExchangeRate> {
    if (Date.now() >= this.nextFetchAt) {
      // Single-flight: concurrent callers share one provider request.
      this.inFlight ??= this.refresh().finally(() => (this.inFlight = null));
      await this.inFlight;
    }
    return this.cached ?? this.fallback();
  }

  private async refresh(): Promise<void> {
    try {
      const response = await fetch(SOURCE_URL, { signal: AbortSignal.timeout(FETCH_TIMEOUT_MS) });
      if (!response.ok) throw new Error(`HTTP ${response.status}`);
      const body = (await response.json()) as { result?: string; rates?: Record<string, unknown>; time_last_update_unix?: unknown };
      const rate = Number(body.rates?.BDT);
      if (body.result !== 'success' || !Number.isFinite(rate) || rate < SANE_MIN || rate > SANE_MAX) {
        throw new Error('unexpected response');
      }
      const published = Number(body.time_last_update_unix);
      this.cached = {
        base: 'USD',
        quote: 'BDT',
        rate: Math.round(rate * 10_000) / 10_000,
        source: 'live',
        updatedAt: Number.isFinite(published) ? new Date(published * 1000).toISOString() : new Date().toISOString(),
      };
      this.nextFetchAt = Date.now() + CACHE_MS;
    } catch (error) {
      // Keep serving the last good rate if there is one.
      this.logger.warn(`Could not fetch the USD→BDT rate: ${(error as Error).message}`);
      this.nextFetchAt = Date.now() + RETRY_AFTER_FAILURE_MS;
    }
  }

  private fallback(): ExchangeRate {
    return { base: 'USD', quote: 'BDT', rate: this.config.get('EXCHANGE_RATE_FALLBACK_BDT'), source: 'fallback', updatedAt: null };
  }
}

@Controller('admin/exchange-rate')
@Roles('ADMIN')
export class ExchangeRateController {
  constructor(private readonly rates: ExchangeRateService) {}

  /** The current USD→BDT market rate, used to fill one price from the other in the product editor. */
  @Get()
  @Throttle({ default: { limit: 30, ttl: 60_000 } })
  current() {
    return this.rates.usdToBdt();
  }
}

@Module({
  controllers: [ExchangeRateController],
  providers: [ExchangeRateService],
  exports: [ExchangeRateService],
})
export class ExchangeRateModule {}
