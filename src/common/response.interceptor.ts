import { CallHandler, ExecutionContext, Injectable, NestInterceptor, StreamableFile } from '@nestjs/common';
import { Reflector } from '@nestjs/core';
import { map, Observable } from 'rxjs';
import { RESPONSE_MESSAGE_KEY } from './decorators';
import { isPaginated, PageMeta } from './pagination';

export interface ApiEnvelope<T> {
  success: true;
  message: string;
  data: T;
  meta?: PageMeta;
}

/** Wraps every successful response as `{ success, message, data, meta? }`. */
@Injectable()
export class ResponseInterceptor implements NestInterceptor {
  constructor(private readonly reflector: Reflector) {}

  intercept(context: ExecutionContext, next: CallHandler): Observable<unknown> {
    const message =
      this.reflector.getAllAndOverride<string>(RESPONSE_MESSAGE_KEY, [context.getHandler(), context.getClass()]) ??
      'OK';

    return next.handle().pipe(
      map((body: unknown) => {
        if (body instanceof StreamableFile) return body;
        if (isPaginated(body)) {
          return { success: true, message, data: body.items, meta: body.meta } satisfies ApiEnvelope<unknown>;
        }
        return { success: true, message, data: body ?? null } satisfies ApiEnvelope<unknown>;
      }),
    );
  }
}
