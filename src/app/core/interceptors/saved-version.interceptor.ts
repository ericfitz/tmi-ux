import {
  HttpEvent,
  HttpHandler,
  HttpInterceptor,
  HttpRequest,
  HttpResponse,
} from '@angular/common/http';
import { Injectable } from '@angular/core';
import { Observable } from 'rxjs';
import { map } from 'rxjs/operators';

import { environment } from '../../../environments/environment';

/**
 * Takes the version of a saved object from the ETag. The body of a threat model PATCH still
 * has the version from before the save, and the next save would then conflict with this one.
 *
 * shortcut: only needed until the server returns the new version in every body (tmi#1391)
 */
@Injectable()
export class SavedVersionInterceptor implements HttpInterceptor {
  intercept(request: HttpRequest<unknown>, next: HttpHandler): Observable<HttpEvent<unknown>> {
    if (!['PUT', 'PATCH'].includes(request.method) || !request.url.startsWith(environment.apiUrl)) {
      return next.handle(request);
    }
    return next.handle(request).pipe(
      map(event => {
        if (!(event instanceof HttpResponse)) return event;
        const version = /^(?:W\/)?"(\d+)"$/.exec(event.headers.get('ETag') ?? '')?.[1];
        const body = event.body as { version?: unknown } | null;
        return version && typeof body?.version === 'number'
          ? event.clone({ body: { ...body, version: Number(version) } })
          : event;
      }),
    );
  }
}
