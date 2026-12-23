import { ArgumentsHost, Catch, ExceptionFilter, HttpException, HttpStatus, Logger } from '@nestjs/common';
import type { Request, Response } from 'express';
import { Prisma } from '../generated/prisma/client';
import { fieldLabel } from './validation-errors';

/** A unique constraint failed: say which value is taken, in words a person understands. */
function duplicateMessage(fields: string[]): string {
  if (fields.includes('group')) return 'This option already exists';
  if (fields.includes('colorId')) return 'Each colour can be added only once';
  if (fields.includes('productId') && fields.includes('userId')) return 'You have already reviewed this car';
  if (fields.includes('email')) return 'This email is already registered';
  if (fields.includes('phoneNumber')) return 'This phone number is already registered';
  if (fields.includes('sku')) return 'This SKU is already used by another car';
  if (fields.includes('code')) return 'This coupon code is already in use';
  if (fields.includes('slug')) return 'A car with this name already exists. Change the name or model.';
  const named = fields.filter((field) => field !== 'value');
  return named.length === 1 ? `This ${fieldLabel(named[0]).toLowerCase()} is already in use` : 'This item already exists';
}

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

  /**
   * Express and body-parser errors (bad JSON, a body over the size limit, a broken URL) reach us
   * wrapped in an HttpException with their own developer wording; give people a plain sentence.
   */
  private parserMessage(cause: unknown, status: number): string | null {
    if (cause instanceof SyntaxError) return 'Malformed JSON body';
    if (cause instanceof URIError) return 'This link is not valid';
    const type = (cause as { type?: unknown } | undefined)?.type;
    if (typeof type !== 'string') return null;
    if (status === Number(HttpStatus.PAYLOAD_TOO_LARGE)) return 'The request is too large';
    if (status === Number(HttpStatus.UNSUPPORTED_MEDIA_TYPE)) return 'This content type is not supported';
    return 'The request could not be read';
  }

  private toResponse(exception: unknown): { status: number; body: ErrorBody } {
    if (exception instanceof HttpException) {
      const status = exception.getStatus();
      const fromParser = this.parserMessage(exception.cause, status);
      if (fromParser) return { status, body: { success: false, message: fromParser } };
      const payload = exception.getResponse();
      if (typeof payload === 'string') return { status, body: { success: false, message: payload } };
      const { message } = payload as { message?: string | string[] };
      if (typeof message === 'string') {
        // Built-in pipes and the router word these for developers.
        if (/^Validation failed \(.+ is expected\)$/.test(message)) {
          return { status, body: { success: false, message: 'This link is not valid' } };
        }
        if (status === Number(HttpStatus.NOT_FOUND) && /^Cannot [A-Z]+ \//.test(message)) {
          return { status, body: { success: false, message: 'This page or action does not exist' } };
        }
      }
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
          const fields = (Array.isArray(target) ? target : [target]).map((field) => field.replace(/"/g, ''));
          return { status: HttpStatus.CONFLICT, body: { success: false, message: duplicateMessage(fields) } };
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
