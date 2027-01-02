import { expect, test, Browser, BrowserContext, Page, Response } from '@playwright/test';
import { testConfig } from '../../config/test.config';
import { AuthFlow } from '../../flows/auth.flow';
import { DiagramFlow } from '../../flows/diagram.flow';
import { PermissionsFlow } from '../../flows/permissions.flow';
import { ThreatModelFlow } from '../../flows/threat-model.flow';
import { DfdEditorPage } from '../../pages/dfd-editor.page';

/** One signed-in user with their own browser context, and what their client sent and got. */
interface User {
  context: BrowserContext;
  page: Page;
  editor: DfdEditorPage;
  /** Status and If-Match of every diagram PATCH and PUT. */
  saves: { status: number; ifMatch: string | null }[];
  /** Refusals the server sent over the WebSocket. */
  refusals: string[];
  /** Type of every WebSocket message received. */
  received: string[];
}

interface StoredDiagram {
  version: number;
  cells: { id: string; attrs?: { text?: { text?: string } } }[];
}

/**
 * Two people on one diagram: saves that carry the version they are based on
 * (#1152), and a live session whose edits all reach the server (#1130).
 */
test.describe.serial('DFD with two users', () => {
  test.setTimeout(120000);

  const tmName = `E2E DFD Two Users TM ${Date.now()}`;
  const diagramName = `E2E DFD Two Users Diagram ${Date.now()}`;
  let owner: User;
  let writer: User;
  let diagramPath = '';

  const signIn = async (browser: Browser, name: string): Promise<User> => {
    const context = await browser.newContext({ baseURL: testConfig.appUrl });
    const page = await context.newPage();
    const user: User = {
      context,
      page,
      editor: new DfdEditorPage(page),
      saves: [],
      refusals: [],
      received: [],
    };
    page.on('response', (response: Response) => {
      const request = response.request();
      if (
        ['PATCH', 'PUT'].includes(request.method()) &&
        /\/diagrams\/[0-9a-f-]{36}$/.test(new URL(request.url()).pathname)
      ) {
        user.saves.push({
          status: response.status(),
          ifMatch: request.headers()['if-match'] ?? null,
        });
      }
    });
    page.on('websocket', ws =>
      ws.on('framereceived', frame => {
        const payload = String(frame.payload);
        const type = /"message_type"\s*:\s*"([^"]+)"/.exec(payload)?.[1] ?? '';
        user.received.push(type);
        if (/reject|error/.test(type)) user.refusals.push(payload);
      }),
    );
    await new AuthFlow(page).loginAs(name);
    return user;
  };

  const stored = (): Promise<StoredDiagram> =>
    owner.page.evaluate(
      async url => (await fetch(url, { credentials: 'include' })).json() as Promise<StoredDiagram>,
      `${testConfig.apiUrl}${diagramPath}`,
    );

  const open = async (user: User): Promise<void> => {
    await user.page.goto(
      diagramPath.replace('/threat_models/', '/tm/').replace('/diagrams/', '/dfd/'),
    );
    await expect(user.editor.addProcessButton()).toBeEnabled({ timeout: 20000 });
  };

  /** Type a new label into the first node and leave its editor open. */
  const typeLabel = async (user: User, text: string): Promise<void> => {
    await user.editor.nodes().first().dblclick();
    await user.page.getByTestId('dfd-label-editor').fill(text);
  };

  const conflictDialog = (user: User) =>
    user.page.locator('mat-dialog-container', { hasText: 'This diagram has changed' });

  const labels = async (): Promise<(string | undefined)[]> =>
    (await stored()).cells.map(cell => cell.attrs?.text?.text);

  test.beforeAll(async ({ browser }, testInfo) => {
    testInfo.setTimeout(120000);
    owner = await signIn(browser, 'test-user');
    writer = await signIn(browser, 'test-reviewer');

    await new ThreatModelFlow(owner.page).createFromDashboard(tmName);
    await owner.page
      .locator('.details-card .action-buttons button')
      .filter({ has: owner.page.locator('mat-icon:text("more_vert")') })
      .click();
    await owner.page.getByTestId('tm-permissions-button').click();
    const permissions = new PermissionsFlow(owner.page);
    await permissions.addPermission('user', 'TMI', 'test-reviewer', 'writer');
    await permissions.saveAndClose();

    const diagrams = new DiagramFlow(owner.page);
    await diagrams.createFromTmEdit(diagramName);
    await diagrams.openFromTmEdit(diagramName);
    const match = /\/tm\/([0-9a-f-]{36})\/dfd\/([0-9a-f-]{36})/.exec(owner.page.url());
    if (!match) throw new Error(`Unexpected diagram URL: ${owner.page.url()}`);
    diagramPath = `/threat_models/${match[1]}/diagrams/${match[2]}`;

    await expect(owner.editor.addProcessButton()).toBeEnabled({ timeout: 20000 });
    await owner.editor.addProcessButton().click();
    await expect.poll(async () => (await stored()).cells.length, { timeout: 20000 }).toBe(1);
  });

  test.afterAll(async () => {
    try {
      if (diagramPath) {
        // The server refuses to delete a threat model whose session is still active
        await owner.page.evaluate(
          url => fetch(url, { method: 'DELETE', credentials: 'include' }),
          `${testConfig.apiUrl}${diagramPath}/collaborate`,
        );
      }
      await new ThreatModelFlow(owner.page).deleteByNameViaApi(tmName);
    } finally {
      await owner?.context.close();
      await writer?.context.close();
    }
  });

  test('saves carry the version, and one user editing alone meets no conflict', async () => {
    owner.saves.length = 0;
    const before = (await stored()).version;

    await owner.editor.addActorButton().click();
    await expect.poll(async () => (await stored()).cells.length, { timeout: 20000 }).toBe(2);
    await owner.editor.addStoreButton().click();
    await expect.poll(async () => (await stored()).cells.length, { timeout: 20000 }).toBe(3);

    expect((await stored()).version).toBeGreaterThan(before);
    expect(owner.saves.length).toBeGreaterThan(0);
    expect(owner.saves.filter(s => s.status >= 300 || s.ifMatch === null)).toEqual([]);
    await expect(conflictDialog(owner)).toHaveCount(0);
  });

  test('a save over a newer version asks, and loading the latest keeps the newer one', async () => {
    await open(owner);
    await open(writer);
    await owner.editor.addActorButton().click();
    await expect.poll(async () => (await stored()).cells.length, { timeout: 20000 }).toBe(4);

    await writer.editor.addTextBoxButton().click();
    await expect(conflictDialog(writer)).toBeVisible({ timeout: 20000 });
    expect(writer.saves.at(-1)?.status).toBe(409);
    expect((await stored()).cells).toHaveLength(4);

    await conflictDialog(writer).getByRole('button', { name: 'Load latest version' }).click();
    await expect(writer.editor.nodes()).toHaveCount(4, { timeout: 20000 });
    await expect(writer.editor.addProcessButton()).toBeEnabled({ timeout: 10000 });
  });

  test('overwriting replaces the newer version', async () => {
    await open(owner);
    await open(writer);
    await owner.editor.addActorButton().click();
    await expect.poll(async () => (await stored()).cells.length, { timeout: 20000 }).toBe(5);

    // Once: the conflict dialog may cover the button before a second click
    await writer.editor.addTextBoxButton().click();
    await expect(conflictDialog(writer)).toBeVisible({ timeout: 20000 });
    await conflictDialog(writer).getByRole('button', { name: 'Overwrite with mine' }).click();

    await expect.poll(labels, { timeout: 20000 }).toContain('Text');
    // The writer's text box instead of the owner's actor
    expect((await stored()).cells).toHaveLength(5);
  });

  test('live edits by both users are accepted, and the last label survives leaving', async () => {
    await open(owner);
    await owner.editor.collaborationButton().click();
    await expect
      .poll(() => owner.received.includes('diagram_state'), { timeout: 20000 })
      .toBe(true);
    await open(writer);
    await writer.editor.collaborationButton().click();
    await expect
      .poll(() => writer.received.includes('diagram_state'), { timeout: 20000 })
      .toBe(true);
    const count = await owner.editor.nodes().count();

    await owner.editor.addProcessButton().click();
    await expect(writer.editor.nodes()).toHaveCount(count + 1, { timeout: 15000 });
    await writer.editor.addStoreButton().click();
    await expect(owner.editor.nodes()).toHaveCount(count + 2, { timeout: 15000 });

    // A tab and a zero-width space, which the server refuses unless the client cleans them
    await typeLabel(owner, 'Pasted\tby\u200B owner');
    await owner.page.keyboard.press('Enter');
    await expect.poll(labels, { timeout: 15000 }).toContain('Pasted by owner');

    // Straight from the open label editor to the button that leaves the session
    await typeLabel(writer, 'Last edit');
    await writer.editor.collaborationButton().click();
    await expect.poll(labels, { timeout: 15000 }).toContain('Last edit');

    expect([...owner.refusals, ...writer.refusals]).toEqual([]);
  });

  test('after the session ends, the owner saves again without a conflict', async () => {
    owner.saves.length = 0;
    const inSession = await owner.editor.collaborationButton().innerText();
    await owner.editor.collaborationButton().click();
    await owner.page.locator('mat-dialog-container button[mat-flat-button]').click();
    await expect(owner.page.locator('mat-dialog-container')).toHaveCount(0);
    await expect
      .poll(async () => owner.editor.collaborationButton().innerText(), { timeout: 10000 })
      .not.toBe(inSession);
    await expect(owner.editor.addProcessButton()).toBeEnabled({ timeout: 20000 });
    const before = (await stored()).cells.length;

    await owner.editor.addProcessButton().click();
    await expect
      .poll(async () => (await stored()).cells.length, { timeout: 20000 })
      .toBe(before + 1);

    expect(owner.saves.filter(s => s.status >= 300 || s.ifMatch === null)).toEqual([]);
    await expect(conflictDialog(owner)).toHaveCount(0);
  });
});
