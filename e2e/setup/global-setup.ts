import { testConfig } from '../config/test.config';

async function checkService(url: string, label: string): Promise<void> {
  const controller = new AbortController();
  const timeoutId = setTimeout(() => controller.abort(), testConfig.serviceAvailabilityTimeout);

  try {
    await fetch(url, { method: 'GET', signal: controller.signal, redirect: 'manual' });
    clearTimeout(timeoutId);
    console.log(`  ✓ ${label} available at ${url}`);
  } catch (error) {
    clearTimeout(timeoutId);
    const message = error instanceof Error ? error.message : String(error);
    throw new Error(`${label} not available at ${url}: ${message}`, { cause: error });
  }
}

async function globalSetup(): Promise<void> {
  console.log('\n=== E2E Test Setup ===\n');

  const errors: string[] = [];

  // The frontend is normally started and health-checked by the webServer block
  // in playwright.config.ts; only verify it here when E2E_APP_URL points the
  // tests at an externally managed deployment.
  if (process.env['E2E_APP_URL']) {
    try {
      await checkService(testConfig.appUrl, 'Frontend');
    } catch (e) {
      errors.push((e as Error).message);
    }
  }

  try {
    await checkService(testConfig.apiUrl, 'Backend API');
  } catch (e) {
    errors.push((e as Error).message);
  }

  if (errors.length > 0) {
    console.error('\n✗ Service check failed:\n');
    errors.forEach(e => console.error(`  ${e}`));
    console.error(
      `\nThe backend API must be running at ${testConfig.apiUrl} before running e2e tests` +
        ' (start it from the tmi server repo, e.g. its dev-up target).\n',
    );
    throw new Error('Required services are not available');
  }

  console.log('\n✓ All services available\n');
}

export default globalSetup;
