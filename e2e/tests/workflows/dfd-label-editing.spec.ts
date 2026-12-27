import { test, expect, BrowserContext, Page } from '@playwright/test';
import { AuthFlow } from '../../flows/auth.flow';
import { DiagramFlow } from '../../flows/diagram.flow';
import { ThreatModelFlow } from '../../flows/threat-model.flow';
import { DfdEditorPage } from '../../pages/dfd-editor.page';

/** Labels typed in the editor must be stored however the editor is left (#1130). */
test.describe.serial('DFD label editing', () => {
  test.setTimeout(90000);

  const tmName = `E2E DFD Labels TM ${Date.now()}`;
  let context: BrowserContext;
  let page: Page;
  let threatModelFlow: ThreatModelFlow;
  let diagramFlow: DiagramFlow;
  let editor: DfdEditorPage;
  let nodeId: string;
  let thumbnailSaves = 0;

  const waitForLoad = async (): Promise<void> => {
    await expect
      .poll(
        async () => {
          const state = await editor.getState();
          return state?.initialized && !state.loading;
        },
        { timeout: 15000 },
      )
      .toBe(true);
    await page.waitForLoadState('networkidle');
  };

  const portLabel = (): Promise<string | undefined> =>
    page.evaluate(id => {
      const node = window.__e2e?.dfd?.graph?.getCellById(id);
      return node?.isNode() ? node.getPortProp<string>('top', 'label/text') : undefined;
    }, nodeId);

  test.beforeAll(async ({ browser }, testInfo) => {
    testInfo.setTimeout(90000);
    context = await browser.newContext();
    page = await context.newPage();
    page.on('request', request => {
      if (
        request.method() === 'PATCH' &&
        /\/diagrams\/[^/]+$/.test(request.url()) &&
        request.postData()?.includes('"path":"/image')
      ) {
        thumbnailSaves++;
      }
    });
    await new AuthFlow(page).loginAs('test-reviewer');
    threatModelFlow = new ThreatModelFlow(page);
    diagramFlow = new DiagramFlow(page);
    editor = new DfdEditorPage(page);
    await threatModelFlow.createFromDashboard(tmName);
    await diagramFlow.createFromTmEdit('Labels');
    await diagramFlow.openFromTmEdit('Labels');
    await waitForLoad();
    nodeId = await editor.addNodeViaOrchestrator('process');
    await editor.waitForGraphSettled(1);
    await expect.poll(() => editor.hasUnsavedChanges(), { timeout: 15000 }).toBe(false);
  });

  test.afterAll(async () => {
    try {
      await threatModelFlow.deleteByNameViaApi(tmName);
    } finally {
      await context.close();
    }
  });

  test('a port label is limited in length, saved with one thumbnail on closing, and there again', async () => {
    const node = page.locator(`[data-cell-id="${nodeId}"]`);
    await node.locator('.x6-port-body').first().dispatchEvent('mouseenter');
    await node.hover();
    await node.locator('.x6-port-body[port="top"]').click();
    const input = page.locator('app-port-label-popover input[matInput]');
    await expect(input).toHaveAttribute('maxlength', '256');
    await input.pressSequentially('HTTPS');
    await expect.poll(portLabel).toBe('HTTPS');

    thumbnailSaves = 0;
    await diagramFlow.closeDiagram();
    await page.waitForLoadState('networkidle');
    expect(thumbnailSaves).toBe(1);

    await diagramFlow.openFromTmEdit('Labels');
    await waitForLoad();
    expect(await portLabel()).toBe('HTTPS');
  });

  test('Back saves the text in an open label editor', async () => {
    await page.locator(`[data-cell-id="${nodeId}"] text`).first().dblclick();
    const labelEditor = page.getByTestId('dfd-label-editor');
    await labelEditor.fill('Typed before Back');

    await page.goBack();
    await expect(labelEditor).toHaveCount(0);
    await page.waitForLoadState('networkidle');

    await diagramFlow.openFromTmEdit('Labels');
    await waitForLoad();
    expect((await editor.getNodeById(nodeId))?.label).toBe('Typed before Back');
  });
});
