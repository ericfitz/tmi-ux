import { Page } from '@playwright/test';

export class DashboardPage {
  constructor(private page: Page) {}

  /**
   * Waits for the dashboard to be interactive. Prefer this over
   * waitForLoadState('networkidle') — the TMI app has persistent polling
   * (SessionManager, token guard, WebSocket) that keeps the network active,
   * so networkidle often doesn't resolve before the Playwright internal
   * timeout.
   */
  async waitForReady(timeout = 10000): Promise<void> {
    await this.createTmButton().waitFor({ state: 'visible', timeout });
  }

  readonly createTmButton = () => this.page.getByTestId('create-threat-model-button');

  readonly tmCards = () => this.page.getByTestId('threat-model-card');

  tmCard(name: string) {
    return this.tmCards().filter({ hasText: name });
  }

  tmDeleteButton(name: string) {
    return this.tmCard(name).getByTestId('threat-model-delete-button');
  }

  /**
   * Open a threat model by name without depending on it being on the first
   * page of the dashboard.
   *
   * The dashboard paginates, so `tmCard(name).click()` only works while the
   * target happens to be on page 1. Specs that rely on a seeded threat model
   * were silently dependent on how many other threat models existed: once
   * leaked test data accumulated, the seeded TM slid onto a later page and
   * unrelated specs began failing as if the app were broken.
   *
   * Applies the server-side name filter first so the match is found
   * regardless of how many threat models exist.
   */
  async openByName(name: string, timeout = 10000): Promise<void> {
    await this.waitForReady(timeout);
    await this.moreFiltersButton().click();
    // The card may already be listed before the filter applies. Clicking it then
    // is lost when the filtered list replaces it, so wait for that response.
    await Promise.all([
      this.page.waitForResponse(
        resp => {
          const url = new URL(resp.url());
          return url.pathname.endsWith('/threat_models') && url.searchParams.get('name') === name;
        },
        { timeout },
      ),
      this.nameFilter().fill(name),
    ]);

    const card = this.tmCard(name).first();
    await card.waitFor({ state: 'visible', timeout });
    await card.click();
  }

  // Filter locators
  readonly searchInput = () => this.page.getByTestId('dashboard-search-input');
  readonly searchClear = () => this.page.getByTestId('dashboard-search-clear');
  readonly nameFilter = () => this.page.getByTestId('dashboard-name-filter');
  readonly statusFilter = () => this.page.getByTestId('dashboard-status-filter');
  readonly moreFiltersButton = () => this.page.getByTestId('dashboard-more-filters-button');
  readonly clearFiltersButton = () => this.page.getByTestId('dashboard-clear-filters-button');
  readonly descriptionFilter = () => this.page.getByTestId('dashboard-description-filter');
  readonly ownerFilter = () => this.page.getByTestId('dashboard-owner-filter');
  readonly securityReviewerFilter = () =>
    this.page.getByTestId('dashboard-security-reviewer-filter');
  readonly issueUriFilter = () => this.page.getByTestId('dashboard-issue-uri-filter');
  readonly createdAfter = () => this.page.getByTestId('dashboard-created-after');
  readonly createdBefore = () => this.page.getByTestId('dashboard-created-before');
  readonly modifiedAfter = () => this.page.getByTestId('dashboard-modified-after');
  readonly modifiedBefore = () => this.page.getByTestId('dashboard-modified-before');

  // View toggle and table locators
  readonly viewToggle = () => this.page.getByTestId('dashboard-view-toggle');
  readonly table = () => this.page.getByTestId('dashboard-table');
  readonly tableRows = () => this.page.getByTestId('dashboard-table-row');
  readonly paginator = () => this.page.getByTestId('dashboard-paginator');

  tableRow(name: string) {
    return this.tableRows().filter({ hasText: name });
  }
}
