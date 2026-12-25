import { Page } from '@playwright/test';
import { testConfig } from '../config/test.config';

/** Collections whose list endpoint filters by `name` and nests results under its own name. */
export type NamedCollection = 'threat_models' | 'teams' | 'projects';

/**
 * Deletes every entity with this exact name through the API, using the page's
 * session. Unlike the UI, this does not depend on list filters or pagination.
 *
 * Throws when the list or a DELETE fails, so a leak is visible. Finding nothing
 * is success: the test may have failed before creating the entity.
 */
export async function deleteByNameViaApi(
  page: Page,
  collection: NamedCollection,
  name: string,
): Promise<void> {
  const reason = await page.evaluate(
    async ({ api, collection, name }) => {
      const list = await fetch(`${api}/${collection}?limit=100&name=${encodeURIComponent(name)}`, {
        credentials: 'include',
      });
      if (!list.ok) return `list returned ${list.status}`;
      const body = (await list.json()) as Record<
        string,
        { id: string; name: string }[] | undefined
      >;
      const matches = (body[collection] ?? []).filter(item => item.name === name);
      for (const { id } of matches) {
        const res = await fetch(`${api}/${collection}/${id}`, {
          method: 'DELETE',
          credentials: 'include',
        });
        if (!res.ok && res.status !== 404) return `DELETE ${id} returned ${res.status}`;
      }
      return '';
    },
    { api: testConfig.apiUrl, collection, name },
  );
  if (reason) {
    throw new Error(`Failed to clean up ${collection} "${name}": ${reason}`);
  }
}
