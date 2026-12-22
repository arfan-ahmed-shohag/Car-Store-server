import { Injectable, Logger, OnModuleDestroy, OnModuleInit } from '@nestjs/common';
import { PrismaPg } from '@prisma/adapter-pg';
import { PrismaClient } from '../generated/prisma/client';
import { AppConfig } from '../config/app-config.service';

/**
 * The single PrismaClient for the process. One client means one connection pool:
 * creating clients per request is the classic way to leak connections and memory.
 *
 * All queries go through Prisma's parameterised query builder. Never use
 * `$queryRawUnsafe` / `$executeRawUnsafe`; for raw SQL use the `$queryRaw` tagged
 * template, which sends values as bind parameters (SQL-injection safe).
 */
@Injectable()
export class PrismaService extends PrismaClient implements OnModuleInit, OnModuleDestroy {
  private readonly logger = new Logger(PrismaService.name);

  constructor(config: AppConfig) {
    const adapter = new PrismaPg({
      connectionString: config.get('DATABASE_URL'),
      max: config.get('DATABASE_POOL_MAX'),
      // Opening a connection to a remote database costs several round trips (TCP + TLS + auth),
      // so idle connections stay open for a while instead of being rebuilt every 30 seconds.
      idleTimeoutMillis: 300_000,
      connectionTimeoutMillis: 10_000,
    });
    // PRISMA_LOG_QUERIES=true prints every SQL statement: the quickest way to spot an N+1.
    super({ adapter, log: process.env.PRISMA_LOG_QUERIES === 'true' ? ['query', 'warn', 'error'] : ['warn', 'error'] });
  }

  async onModuleInit(): Promise<void> {
    await this.$connect();
    this.logger.log('Database connected');
  }

  async onModuleDestroy(): Promise<void> {
    await this.$disconnect();
  }
}
