import { BadRequestException, Logger, ValidationPipe, VersioningType } from '@nestjs/common';
import { NestFactory } from '@nestjs/core';
import type { NestExpressApplication } from '@nestjs/platform-express';
import { DocumentBuilder, SwaggerModule } from '@nestjs/swagger';
import compression from 'compression';
import cookieParser from 'cookie-parser';
import helmet from 'helmet';
import { AppModule } from './app.module';
import { AppConfig } from './config/app-config.service';
import { formatValidationErrors } from './common/validation-errors';

async function bootstrap() {
  // rawBody keeps the exact bytes of each request so the Stripe webhook can verify its signature.
  const app = await NestFactory.create<NestExpressApplication>(AppModule, { rawBody: true, bufferLogs: true });
  const config = app.get(AppConfig);
  const logger = new Logger('Bootstrap');

  const trustProxy = config.get('TRUST_PROXY');
  if (trustProxy > 0) app.set('trust proxy', trustProxy); // correct client IPs for rate limiting
  app.disable('x-powered-by');

  // Small body limit: product images go straight to Cloudinary, never through the API.
  app.useBodyParser('json', { limit: '100kb' });
  app.useBodyParser('urlencoded', { limit: '100kb', extended: false });

  app.use(helmet());
  app.use(compression());
  app.use(cookieParser());

  const allowedOrigins = new Set(config.get('CORS_ORIGINS'));
  app.enableCors({
    origin: (origin, callback) => callback(null, !origin || allowedOrigins.has(origin)),
    credentials: true,
    methods: ['GET', 'POST', 'PUT', 'PATCH', 'DELETE', 'OPTIONS'],
    allowedHeaders: ['Content-Type', 'Authorization', 'Idempotency-Key'],
    maxAge: 600,
  });

  app.setGlobalPrefix('api');
  app.enableVersioning({ type: VersioningType.URI, defaultVersion: '1' });

  app.useGlobalPipes(
    new ValidationPipe({
      whitelist: true, // strip unknown properties (mass-assignment protection)
      forbidNonWhitelisted: true,
      transform: true,
      transformOptions: { enableImplicitConversion: false },
      stopAtFirstError: false,
      // Readable messages, one per field: the first is `message`, all of them are in `errors`.
      exceptionFactory: (errors) => new BadRequestException(formatValidationErrors(errors)),
    }),
  );

  if (!config.isProduction) {
    const document = SwaggerModule.createDocument(
      app,
      new DocumentBuilder().setTitle('AutoSphere API').setVersion('1.0').addBearerAuth().build(),
    );
    SwaggerModule.setup('api/docs', app, document);
  }

  app.enableShutdownHooks(); // closes the DB pool and timers on SIGTERM
  await app.listen(config.get('PORT'));
  logger.log(`API listening on http://localhost:${config.get('PORT')}/api/v1`);
}

void bootstrap();
