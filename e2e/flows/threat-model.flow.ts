import { expect, Page } from '@playwright/test';
import { DashboardPage } from '../pages/dashboard.page';
import { CreateTmDialog } from '../dialogs/create-tm.dialog';
import { DeleteConfirmDialog } from '../dialogs/delete-confirm.dialog';
import { deleteByNameViaApi } from '../helpers/api-cleanup';

export class ThreatModelFlow {
  private dashboardPage: DashboardPage;
  private createTmDialog: CreateTmDialog;
  private deleteConfirmDialog: DeleteConfirmDialog;

  constructor(private page: Page) {
    this.dashboardPage = new DashboardPage(page);
    this.createTmDialog = new CreateTmDialog(page);
    this.deleteConfirmDialog = new DeleteConfirmDialog(page);
  }

  async createFromDashboard(name: string) {
    await this.page.goto('/dashboard');
    await this.dashboardPage.waitForReady();
    await this.dashboardPage.createTmButton().click();
    await this.createTmDialog.fillName(name);
    await this.createTmDialog.submit();
    await this.page.waitForURL(/\/tm\/[a-f0-9-]+(\?.*)?$/, { timeout: 10000 });
  }

  async openFromDashboard(name: string) {
    await this.dashboardPage.tmCard(name).click();
    await this.page.waitForURL(/\/tm\/[a-f0-9-]+(\?.*)?$/, { timeout: 10000 });
  }

  /** Deletes through the dashboard UI and asserts that the server accepted the DELETE. */
  async deleteFromDashboard(name: string) {
    await this.dashboardPage.tmDeleteButton(name).click();
    const [response] = await Promise.all([
      this.page.waitForResponse(
        resp =>
          resp.request().method() === 'DELETE' &&
          /\/threat_models\/[a-f0-9-]+$/.test(new URL(resp.url()).pathname),
      ),
      this.deleteConfirmDialog.confirmDeletion(),
    ]);
    expect(response.ok(), `DELETE of "${name}" returned ${response.status()}`).toBe(true);
  }

  /**
   * Delete a threat model by name using the API. Does NOT rely on the
   * dashboard showing the TM: a reviewer's default filter excludes a TM they
   * just created but aren't assigned to review.
   *
   * Leaked threat models are not harmless. They accumulate on the dashboard
   * until the seeded TM is pushed off the first page and unrelated specs fail.
   */
  async deleteByNameViaApi(name: string, options: { missingOk?: boolean } = {}): Promise<void> {
    await deleteByNameViaApi(this.page, 'threat_models', name, options);
  }
}
