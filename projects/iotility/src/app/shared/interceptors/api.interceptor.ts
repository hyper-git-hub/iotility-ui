import { HttpErrorResponse, HttpInterceptorFn } from '@angular/common/http';
import { inject } from '@angular/core';
import { Router } from '@angular/router';
import { apiErrorText, secureStorage } from '@iotility/shared-ui';
import { catchError, from, retry, switchMap, throwError, timer } from 'rxjs';
import { environment } from '../../../environments/environment';
import { AuthSessionService } from '../services/auth-session.service';
import { FeedbackDialogService } from '../services/feedback-dialog.service';

let handlingInvalidSession = false;

// Transient statuses that can be retried safely: Cloudflare edge/origin
// timeouts (520–527, notably 522 Connection Timed Out, 524 Origin Timeout),
// gateway faults, rate limiting, and local network failure (status 0).
const TRANSIENT_STATUSES = new Set([
  0, 408, 425, 429, 500, 502, 503, 504, 520, 521, 522, 523, 524, 525, 526, 527,
]);
const RETRY_COUNT = 2;
const RETRY_BASE_DELAY_MS = 800;

/** Requests for a file get their JSON error bodies as a blob too; anything else passes through. */
async function readBlob(body: unknown): Promise<unknown> {
  if (!(body instanceof Blob)) return body;
  const text = await body.text();
  try {
    return JSON.parse(text);
  } catch {
    return text;
  }
}

/**
 * Pages everywhere show `response.error?.message`, so the text to show is put there once, here: the backend's
 * own words when it sent any, whatever shape they came in, else a plain "Something went wrong".
 */
function withMessage(error: HttpErrorResponse, body: unknown): HttpErrorResponse {
  const init = {
    headers: error.headers,
    status: error.status,
    statusText: error.statusText,
    url: error.url ?? undefined,
  };
  const message = apiErrorText(new HttpErrorResponse({ ...init, error: body }));
  const fields = body && typeof body === 'object' && !Array.isArray(body) ? body : {};
  return new HttpErrorResponse({ ...init, error: { ...fields, message } });
}

const rethrowWithMessage = (error: HttpErrorResponse) =>
  error.error instanceof Blob
    ? from(readBlob(error.error)).pipe(switchMap((body) => throwError(() => withMessage(error, body))))
    : throwError(() => withMessage(error, error.error));

export const apiInterceptor: HttpInterceptorFn = (request, next) => {
  const router = inject(Router);
  const authSession = inject(AuthSessionService);
  const feedbackDialog = inject(FeedbackDialogService);
  const isCobApi = request.url.startsWith(environment.cobPackagesBaseUrl);
  const isPlatformApi =
    request.url.startsWith(environment.userMsBaseUrl) ||
    request.url.startsWith(environment.fleetBaseUrl) ||
    request.url.startsWith(environment.apiBaseUrl);

  if (!isPlatformApi) return next(request);

  if (isCobApi) {
    return next(
      request.clone({
        headers: request.headers.set('consumer-app-secret', environment.cobConsumerAppSecret),
      }),
    ).pipe(catchError(rethrowWithMessage));
  }

  const token = secureStorage.get('userMS-token') || secureStorage.get('token');
  let headers = request.headers
    .set('User-Platform', 'WEB')
    .set('OS', 'WEB')
    .set('use-case', String(environment.useCaseId));

  if (token) headers = headers.set('Authorization', `Token ${token}`);

  const response$ = next(request.clone({ headers }));

  // 522/520–527/502–504 etc. are transient edge-origin timeouts: the origin
  // may recover within seconds, so retry idempotent GETs a couple of times
  // with linear backoff before surfacing the error. Non-GETs are never
  // retried (no duplicate side effects), and 4xx business errors fail fast.
  const request$ =
    request.method === 'GET'
      ? response$.pipe(
          retry({
            count: RETRY_COUNT,
            delay: (error: unknown, attempt: number) => {
              const status = (error as HttpErrorResponse | undefined)?.status;
              if (!TRANSIENT_STATUSES.has(status ?? -1)) return throwError(() => error);
              return timer(RETRY_BASE_DELAY_MS * attempt);
            },
          }),
        )
      : response$;

  return request$.pipe(
    catchError((error: HttpErrorResponse) => {
      if ((error.status === 401 || error.status === 403) && token) {
        if (!handlingInvalidSession) {
          handlingInvalidSession = true;
          authSession.clear();
          void router.navigate(['/auth/login']).then(async () => {
            await feedbackDialog.open({
              type: 'warning',
              title: 'You have been logged out',
              message:
                'Your account was signed in on another device. Please sign in again to continue.',
              confirmText: 'Sign in again',
              showCancel: false,
            });
            handlingInvalidSession = false;
          });
        }
      }
      return rethrowWithMessage(error);
    }),
  );
};
