import { test, expect, BrowserContext, Page } from '@playwright/test';
import { AuthFlow } from '../../flows/auth.flow';
import { DiagramFlow } from '../../flows/diagram.flow';
import { ThreatModelFlow } from '../../flows/threat-model.flow';
import { DfdEditorPage } from '../../pages/dfd-editor.page';

/** Bending an edge with the mouse must reach undo history and be saved (#1103). */
test.describe.serial('DFD edge bend', () => {
  test.setTimeout(90000);

  const tmName = `E2E DFD Bend TM ${Date.now()}`;
  let context: BrowserContext;
  let page: Page;
  let threatModelFlow: ThreatModelFlow;
  let editor: DfdEditorPage;

  test.beforeAll(async ({ browser }, testInfo) => {
    testInfo.setTimeout(90000);
    context = await browser.newContext();
    page = await context.newPage();
    await new AuthFlow(page).loginAs('test-reviewer');
    threatModelFlow = new ThreatModelFlow(page);
    editor = new DfdEditorPage(page);
    const diagramFlow = new DiagramFlow(page);
    await threatModelFlow.createFromDashboard(tmName);
    await diagramFlow.createFromTmEdit('Bend');
    await diagramFlow.openFromTmEdit('Bend');
    await expect(editor.graphContainer()).toBeVisible({ timeout: 15000 });
    // Loading the (empty) diagram clears the canvas, so wait for it to finish.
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
  });

  test.afterAll(async () => {
    try {
      await threatModelFlow.deleteByNameViaApi(tmName, { missingOk: true });
    } finally {
      await context.close();
    }
  });

  const vertexCount = (edgeId: string): Promise<number> =>
    page.evaluate(id => {
      const edge = window.__e2e?.dfd?.graph?.getCellById(id);
      return edge?.isEdge() ? edge.getVertices().length : -1;
    }, edgeId);

  test('a mouse bend can be undone, redone and survives a reload', async () => {
    const source = await editor.addNodeViaOrchestrator('actor');
    await editor.waitForGraphSettled(1);
    const target = await editor.addNodeViaOrchestrator('process');
    await editor.waitForGraphSettled(2);
    await editor.moveNodeViaOrchestrator(source, { x: 100, y: 200 });
    await editor.moveNodeViaOrchestrator(target, { x: 600, y: 200 });
    const edgeId = await page.evaluate(
      ({ sourceId, targetId }) => {
        const graph = window.__e2e?.dfd?.graph;
        if (!graph) throw new Error('Graph not available');
        return graph.addEdge({
          shape: 'flow',
          source: { cell: sourceId, port: 'right' },
          target: { cell: targetId, port: 'left' },
        }).id;
      },
      { sourceId: source, targetId: target },
    );

    await page.locator(`[data-cell-id="${edgeId}"] path`).first().waitFor({ state: 'attached' });

    // Select the edge away from its midpoint, then drag a bend out of it.
    const mid = await page.evaluate(id => {
      const path = document.querySelector<SVGPathElement>(`[data-cell-id="${id}"] path`);
      if (!path) throw new Error('Edge path not rendered');
      const point = path.getPointAtLength(path.getTotalLength() * 0.35);
      const matrix = path.getScreenCTM();
      if (!matrix) throw new Error('Edge has no screen matrix');
      const screen = point.matrixTransform(matrix);
      return { x: screen.x, y: screen.y };
    }, edgeId);
    await page.mouse.click(mid.x, mid.y);
    await page.waitForTimeout(500);
    const before = (await editor.getHistoryState()).undoStack.length;
    await page.mouse.move(mid.x, mid.y);
    await page.mouse.down();
    await page.mouse.move(mid.x, mid.y + 40, { steps: 5 });
    await page.mouse.move(mid.x, mid.y + 90, { steps: 5 });
    await page.mouse.up();

    expect(await vertexCount(edgeId)).toBe(1);
    await expect
      .poll(async () => (await editor.getHistoryState()).undoStack.length, { timeout: 5000 })
      .toBe(before + 1);

    await editor.undoButton().click();
    await expect.poll(() => vertexCount(edgeId)).toBe(0);
    await editor.redoButton().click();
    await expect.poll(() => vertexCount(edgeId)).toBe(1);

    await expect.poll(() => editor.hasUnsavedChanges(), { timeout: 15000 }).toBe(false);
    await page.reload();
    await editor.waitForGraphSettled(2, 15000);
    await expect.poll(() => vertexCount(edgeId)).toBe(1);
  });
});
