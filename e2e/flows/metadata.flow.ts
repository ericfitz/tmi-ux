import { Page } from '@playwright/test';
import { MetadataDialog } from '../dialogs/metadata.dialog';

export class MetadataFlow {
  private metadataDialog: MetadataDialog;

  constructor(private page: Page) {
    this.metadataDialog = new MetadataDialog(page);
  }

  async addEntry(key: string, value: string) {
    await this.metadataDialog.addEntry(key, value);
  }

  async editEntry(index: number, key?: string, value?: string) {
    if (key !== undefined) {
      await this.metadataDialog.fillInput(this.metadataDialog.keyInput(index), key);
    }
    if (value !== undefined) {
      await this.metadataDialog.fillInput(this.metadataDialog.valueInput(index), value);
    }
  }

  async deleteEntry(index: number) {
    await this.metadataDialog.deleteButton(index).click();
  }

  /** Waits for the write: it is sent after the dialog closes, so reopening at once reads old data. */
  async saveAndClose() {
    const saved = this.page.waitForResponse(
      resp =>
        resp.request().method() !== 'GET' &&
        /\/metadata(\/bulk)?$|\/(teams|projects)\/[0-9a-f-]{36}$/.test(
          new URL(resp.url()).pathname,
        ),
      { timeout: 10000 },
    );
    await Promise.all([saved, this.metadataDialog.save()]);
    await this.page.locator('mat-dialog-container').waitFor({ state: 'hidden', timeout: 10000 });
  }
}
