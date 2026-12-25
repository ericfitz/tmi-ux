import { Locator, Page } from '@playwright/test';

function escapeRegex(s: string): string {
  return s.replace(/[.*+?^${}()|[\]\\]/g, '\\$&');
}

function capitalize(s: string): string {
  return s.length === 0 ? s : s.charAt(0).toUpperCase() + s.slice(1);
}

export class PermissionsDialog {
  private dialog: Locator;

  constructor(private page: Page) {
    this.dialog = page.locator('mat-dialog-container');
  }

  readonly addButton = () => this.dialog.getByTestId('permissions-add-button');
  readonly saveButton = () => this.dialog.getByTestId('permissions-save-button');
  readonly cancelButton = () => this.dialog.getByTestId('permissions-cancel-button');
  readonly typeSelects = () => this.dialog.getByTestId('permissions-type-select');
  readonly providerSelects = () => this.dialog.getByTestId('permissions-provider-select');
  readonly subjectInputs = () => this.dialog.getByTestId('permissions-subject-input');
  readonly roleSelects = () => this.dialog.getByTestId('permissions-role-select');
  readonly deleteButtons = () => this.dialog.getByTestId('permissions-delete-button');
  readonly setOwnerButtons = () => this.dialog.getByTestId('permissions-set-owner-button');
  readonly ownerValue = () => this.dialog.getByTestId('permissions-owner');
  readonly rows = () => this.dialog.locator('tr.mat-mdc-row');

  typeSelect(index: number): Locator {
    return this.typeSelects().nth(index);
  }

  providerSelect(index: number): Locator {
    return this.providerSelects().nth(index);
  }

  subjectInput(index: number): Locator {
    return this.subjectInputs().nth(index);
  }

  roleSelect(index: number): Locator {
    return this.roleSelects().nth(index);
  }

  deleteButton(index: number): Locator {
    return this.deleteButtons().nth(index);
  }

  async subjectValues(): Promise<string[]> {
    await this.subjectInputs().first().waitFor({ state: 'visible', timeout: 10000 });
    return this.subjectInputs().evaluateAll(inputs =>
      inputs.map(input => (input as HTMLInputElement).value),
    );
  }

  async rowIndexOf(subject: string): Promise<number> {
    return (await this.subjectValues()).indexOf(subject);
  }

  async rowIndexMatching(pattern: RegExp): Promise<number> {
    return (await this.subjectValues()).findIndex(value => pattern.test(value));
  }

  async ownerText(): Promise<string> {
    await this.ownerValue().waitFor({ state: 'visible', timeout: 10000 });
    return (await this.ownerValue().innerText()).trim();
  }

  async roleAt(index: number): Promise<string> {
    return (await this.roleSelect(index).innerText()).trim();
  }

  async addPermission(type: string, provider: string, subject: string, role: string) {
    // mat-dialog-container becomes visible before the table renders its rows, and
    // count() does not auto-wait. Counting too early returns 0, so every field below
    // targets row 0 — the owner's row — silently rewriting it and leaving the row
    // this method appended blank. Every permission list has at least the owner.
    await this.typeSelects().first().waitFor({ state: 'visible', timeout: 10000 });
    const prevCount = await this.typeSelects().count();
    await this.addButton().click();
    // Wait for the new row to appear in the table rather than using a fixed delay
    await this.page.waitForFunction(
      expected =>
        document.querySelectorAll('[data-testid="permissions-type-select"]').length >= expected,
      prevCount + 1,
      { timeout: 5000 },
    );
    const lastIndex = prevCount;

    // Select provider before type — provider selection may auto-constrain principal_type.
    // Match the provider display name case-sensitively at end of option text (icon may precede).
    await this.openSelectAndChoose(
      this.providerSelect(lastIndex),
      new RegExp(`${escapeRegex(provider)}\\s*$`),
    );

    await this.openSelectAndChoose(
      this.typeSelect(lastIndex),
      new RegExp(`\\b${escapeRegex(capitalize(type))}\\s*$`),
    );

    // Type keystrokes one-by-one with pressSequentially and wait for the
    // bound input value to match before moving on. The atomic setter in
    // angularFill() sometimes left ngModel stale in the full-suite run,
    // producing a server validation error about missing provider_id.
    await this.subjectInput(lastIndex).click();
    await this.subjectInput(lastIndex).fill('');
    await this.subjectInput(lastIndex).pressSequentially(subject, { delay: 20 });
    await this.page
      .waitForFunction(
        ({ idx, expected }) => {
          const inputs = document.querySelectorAll<HTMLInputElement>(
            '[data-testid="permissions-subject-input"]',
          );
          return inputs[idx]?.value === expected;
        },
        { idx: lastIndex, expected: subject },
        { timeout: 3000 },
      )
      .catch(() => {
        /* continue; next assertion will catch a truly empty field */
      });

    await this.openSelectAndChoose(
      this.roleSelect(lastIndex),
      new RegExp(`\\b${escapeRegex(capitalize(role))}\\s*$`),
    );
  }

  private async openSelectAndChoose(select: Locator, match: string | RegExp) {
    await select.click();
    // Wait for the overlay panel to render options before filtering by text
    const panel = this.page.locator('.cdk-overlay-pane .mat-mdc-select-panel');
    await panel.first().waitFor({ state: 'visible', timeout: 5000 });
    const option = panel.locator('mat-option').filter({ hasText: match });
    await option.first().waitFor({ state: 'visible', timeout: 5000 });
    await option.first().click();
    // Wait for the overlay to close
    await panel.first().waitFor({ state: 'hidden', timeout: 5000 });
  }

  async save() {
    await this.saveButton().click();
  }

  async cancel() {
    await this.cancelButton().click();
  }
}
