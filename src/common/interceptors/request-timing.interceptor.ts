import {
  CallHandler,
  ExecutionContext,
  Injectable,
  Logger,
  NestInterceptor,
} from '@nestjs/common';
import { randomUUID } from 'crypto';
import { Observable, tap } from 'rxjs';
import { requestContext } from '../request-context';

const SLOW_REQUEST_MS = 1000;

/**
 * Assigns a request id (also used by the slow-query logger) and records the
 * total processing time of the endpoint. Only slow or failed requests are
 * logged, and never their body or query values.
 */
@Injectable()
export class RequestTimingInterceptor implements NestInterceptor {
  private readonly logger = new Logger('RequestTiming');

  intercept(context: ExecutionContext, next: CallHandler): Observable<unknown> {
    const http = context.switchToHttp();
    const request = http.getRequest();
    const response = http.getResponse();
    const reqId = randomUUID();
    const startedAt = Date.now();

    return requestContext.run({ reqId }, () =>
      next.handle().pipe(
        tap({
          next: () => this.log(request, response, reqId, startedAt),
          error: () => this.log(request, response, reqId, startedAt, true),
        }),
      ),
    );
  }

  private log(
    request: any,
    response: any,
    reqId: string,
    startedAt: number,
    failed = false,
  ) {
    const durationMs = Date.now() - startedAt;
    if (durationMs < SLOW_REQUEST_MS && !failed) return;
    const path = String(request?.originalUrl ?? request?.url ?? '').split('?')[0];
    const kind = request?.query?.kind ? ` kind=${String(request.query.kind).slice(0, 20)}` : '';
    this.logger.warn(
      `[req]${failed ? ' FAILED' : ''} reqId=${reqId} ${request?.method ?? ''} ${path}${kind} status=${response?.statusCode ?? ''} durationMs=${durationMs}`,
    );
  }
}
