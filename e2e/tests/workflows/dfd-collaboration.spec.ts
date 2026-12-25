import { expect, test, BrowserContext, Page } from '@playwright/test';
import { AuthFlow } from '../../flows/auth.flow';
import { ThreatModelFlow } from '../../flows/threat-model.flow';
import { DiagramFlow } from '../../flows/diagram.flow';
import { DfdEditorPage } from '../../pages/dfd-editor.page';
import { testConfig } from '../../config/test.config';

interface StoredCell {
  id: string;
  shape: string;
  x?: number;
  y?: number;
  position?: { x: number; y: number };
  attrs?: { text?: { text?: string } };
  data?: Record<string, unknown>;
}

const GEOMETRY_KEYS = new Set(['x', 'y', 'width', 'height', 'position', 'size']);

/**
 * A stored cell with its geometry keys removed, and a null parent removed too:
 * the REST save writes `parent: null` for a top-level node, the WebSocket
 * update omits it, and both mean "no parent".
 */
function withoutGeometry(cell: StoredCell): Record<string, unknown> {
  return Object.fromEntries(
    Object.entries(cell).filter(
      ([key, value]) => !GEOMETRY_KEYS.has(key) && !(key === 'parent' && value === null),
    ),
  );
}

/**
 * DFD collaboration persistence.
 *
 * In a collaboration session, edits reach the server as WebSocket cell
 * operations, and the server stores an `update` operation's data as the whole
 * cell. A drag must therefore send the whole cell, or the stored node loses
 * its label, attrs and data (#1091).
 */
test.describe.serial('DFD Collaboration', () => {
  test.setTimeout(120000);

  let context: BrowserContext;
  let page: Page;
  let threatModelFlow: ThreatModelFlow;
  let dfdEditorPage: DfdEditorPage;
  let threatModelId = '';
  let diagramId = '';
  let collaborationStateReceived = false;

  const testTmName = `E2E DFD Collaboration TM ${Date.now()}`;
  const testDiagramName = `E2E DFD Collaboration Diagram ${Date.now()}`;

  const fetchStoredCells = async (): Promise<StoredCell[]> =>
    page.evaluate(
      async ({ apiUrl, tmId, dId }) => {
        const response = await fetch(`${apiUrl}/threat_models/${tmId}/diagrams/${dId}`, {
          credentials: 'include',
        });
        const diagram = (await response.json()) as { cells?: StoredCell[] };
        return diagram.cells ?? [];
      },
      { apiUrl: testConfig.apiUrl, tmId: threatModelId, dId: diagramId },
    );

  test.beforeAll(async ({ browser }, testInfo) => {
    testInfo.setTimeout(90000);
    context = await browser.newContext();
    page = await context.newPage();
    page.on('websocket', ws => {
      ws.on('framereceived', frame => {
        if (String(frame.payload).includes('"diagram_state"')) {
          collaborationStateReceived = true;
        }
      });
    });

    await new AuthFlow(page).loginAs('test-reviewer');
    threatModelFlow = new ThreatModelFlow(page);
    const diagramFlow = new DiagramFlow(page);
    dfdEditorPage = new DfdEditorPage(page);

    await threatModelFlow.createFromDashboard(testTmName);
    await diagramFlow.createFromTmEdit(testDiagramName);
    await diagramFlow.openFromTmEdit(testDiagramName);
    await expect(dfdEditorPage.addProcessButton()).toBeEnabled({ timeout: 15000 });

    const match = page.url().match(/\/tm\/([0-9a-f-]{36})\/dfd\/([0-9a-f-]{36})/);
    if (!match) {
      throw new Error(`Unexpected diagram URL: ${page.url()}`);
    }
    [, threatModelId, diagramId] = match;
  });

  test.afterAll(async () => {
    try {
      // The server refuses (409) to delete a model whose session is still active.
      if (diagramId) {
        await page.evaluate(
          ({ apiUrl, tmId, dId }) =>
            fetch(`${apiUrl}/threat_models/${tmId}/diagrams/${dId}/collaborate`, {
              method: 'DELETE',
              credentials: 'include',
            }),
          { apiUrl: testConfig.apiUrl, tmId: threatModelId, dId: diagramId },
        );
      }
      await threatModelFlow.deleteByNameViaApi(testTmName, { missingOk: true });
    } finally {
      await context.close();
    }
  });

  test('a collaborative node drag keeps the stored label and data', async () => {
    await dfdEditorPage.addProcessButton().click();
    await expect(dfdEditorPage.nodes()).toHaveCount(1, { timeout: 5000 });
    await dfdEditorPage.saveButton().click();

    await expect.poll(async () => (await fetchStoredCells()).length, { timeout: 15000 }).toBe(1);
    const [before] = await fetchStoredCells();
    expect(before.attrs?.text?.text).toBeTruthy();
    expect(before.data).toBeTruthy();

    await dfdEditorPage.collaborationButton().click();
    await expect.poll(() => collaborationStateReceived, { timeout: 15000 }).toBe(true);

    const box = await dfdEditorPage.nodes().first().boundingBox();
    if (!box) {
      throw new Error('Node has no bounding box');
    }
    const startX = box.x + box.width / 2;
    const startY = box.y + box.height / 2;
    await page.mouse.move(startX, startY);
    await page.mouse.down();
    await page.mouse.move(startX + 60, startY + 30, { steps: 5 });
    await page.mouse.move(startX + 160, startY + 90, { steps: 10 });
    await page.mouse.up();

    const beforeX = before.position?.x ?? before.x;
    await expect
      .poll(
        async () => {
          const [cell] = await fetchStoredCells();
          return cell ? (cell.position?.x ?? cell.x) !== beforeX : false;
        },
        { timeout: 15000 },
      )
      .toBe(true);

    // Everything but the geometry must survive. The REST save stores flat
    // x/y/width/height and the WebSocket update nested position/size, so the
    // geometry keys are dropped from both before comparing.
    const [after] = await fetchStoredCells();
    expect(withoutGeometry(after)).toEqual(withoutGeometry(before));
  });
});
