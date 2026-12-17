import { ArgumentsHost, Catch, ExceptionFilter, HttpException, HttpStatus, Logger } from '@nestjs/common';
import type { Request, Response } from 'express';
import { Prisma } from '../generated/prisma/client';

interface ErrorBody {
  success: false;
  message: string;
  errors?: string[];
}

/**
 * Turns every thrown error into `{ success: false, message, errors? }`.
 * Database and unexpected errors never leak SQL, stack traces or internals to clients.
 */
@Catch()
export class AllExceptionsFilter implements ExceptionFilter {
  private readonly logger = new Logger('Exceptions');

  catch(exception: unknown, host: ArgumentsHost): void {
    const ctx = host.switchToHttp();
    const response = ctx.getResponse<Response>();
    const request = ctx.getRequest<Request>();
    const { status, body } = this.toResponse(exception);

    if (status >= 500) {
      this.logger.error(
        `${request.method} ${request.originalUrl} -> ${status}`,
        exception instanceof Error ? exception.stack : String(exception),
      );
    }
    if (!response.headersSent) response.status(status).json(body);
  }

  private toResponse(exception: unknown): { status: number; body: ErrorBody } {
    if (exception instanceof HttpException) {
      const status = exception.getStatus();
      const payload = exception.getResponse();
      if (typeof payload === 'string') return { status, body: { success: false, message: payload } };
      const { message } = payload as { message?: string | string[] };
      if (Array.isArray(message)) {
        return { status, body: { success: false, message: message[0] ?? 'Validation failed', errors: message } };
      }
      return { status, body: { success: false, message: message ?? exception.message } };
    }

    if (exception instanceof Prisma.PrismaClientKnownRequestError) {
      switch (exception.code) {
        case 'P2002': {
          // With driver adapters the constraint fields live under meta.driverAdapterError.
          const meta = exception.meta as
            | { target?: string[] | string; driverAdapterError?: { cause?: { constraint?: { fields?: string[] } } } }
            | undefined;
          const target = meta?.target ?? meta?.driverAdapterError?.cause?.constraint?.fields ?? 'value';
          const fields = (Array.isArray(target) ? target.join(', ') : target).replace(/"/g, '');
          return { status: HttpStatus.CONFLICT, body: { success: false, message: `A record with this ${fields} already exists` } };
        }
        case 'P2025':
          return { status: HttpStatus.NOT_FOUND, body: { success: false, message: 'Record not found' } };
        case 'P2003':
          return {
            status: HttpStatus.CONFLICT,
            body: { success: false, message: 'This record is still used by other records' },
          };
        default:
          break;
      }
    }

    if (exception instanceof SyntaxError && 'body' in exception) {
      return { status: HttpStatus.BAD_REQUEST, body: { success: false, message: 'Malformed JSON body' } };
    }

    return {
      status: HttpStatus.INTERNAL_SERVER_ERROR,
      body: { success: false, message: 'Something went wrong. Please try again.' },
    };
  }
}
