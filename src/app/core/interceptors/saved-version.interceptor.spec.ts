import '@angular/compiler';

import { HttpHandler, HttpHeaders, HttpRequest, HttpResponse } from '@angular/common/http';
import { firstValueFrom, of } from 'rxjs';
import { describe, expect, it } from 'vitest';

import { environment } from '../../../environments/environment';
import { SavedVersionInterceptor } from './saved-version.interceptor';

describe('SavedVersionInterceptor', () => {
  const versionOf = async (etag?: string): Promise<unknown> => {
    const response = new HttpResponse<unknown>({
      body: { name: 'a', version: 3 },
      headers: new HttpHeaders(etag ? { ETag: etag } : {}),
    });
    const handler: HttpHandler = { handle: () => of(response) };
    const request = new HttpRequest('PATCH', `${environment.apiUrl}/threat_models/1`, []);
    const event = await firstValueFrom(new SavedVersionInterceptor().intercept(request, handler));
    return ((event as HttpResponse<unknown>).body as { version: unknown }).version;
  };

  it('takes the version of a saved object from the ETag, also a weak one', async () => {
    expect(await versionOf('"4"')).toBe(4);
    expect(await versionOf('W/"4"')).toBe(4);
  });

  it('keeps the version of the body without a version in the ETag', async () => {
    expect(await versionOf()).toBe(3);
    expect(await versionOf('"abc"')).toBe(3);
  });
});
