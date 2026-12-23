import { AsyncLocalStorage } from 'async_hooks';

type RequestContext = { reqId: string };

/**
 * Carries a per-request id through async calls so slow SQL queries can be
 * grouped with the HTTP request that caused them. Diagnostics only.
 */
export const requestContext = new AsyncLocalStorage<RequestContext>();

export const getRequestId = (): string | undefined =>
  requestContext.getStore()?.reqId;
