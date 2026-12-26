import assert from 'node:assert/strict';
import { pathToFileURL } from 'node:url';
import { preview } from 'vite';

const driver = process.env.PLAYWRIGHT_CORE_PATH
  ? await import(pathToFileURL(process.env.PLAYWRIGHT_CORE_PATH).href)
  : await import('playwright-core');
const server = await preview({ preview: { host: '127.0.0.1', port: 0, strictPort: false } });
const address = server.httpServer.address();
const url = 'http://127.0.0.1:' + address.port;
let browser;
try {
  browser = await driver.chromium.launch({
    executablePath: process.env.CHROME_EXECUTABLE, headless: true,
  });
  for (const viewport of [{ width: 1280, height: 800 }, { width: 390, height: 844 }]) {
    const context = await browser.newContext({ viewport });
    const page = await context.newPage();
    const errors = [];
    page.on('pageerror', error => errors.push(error.message));
    page.on('requestfailed', request => errors.push(`Request failed: ${request.url()} ${request.failure()?.errorText}`));
    await page.goto(url);
    await page.getByRole('button', { name: /explore demo/i }).click();
    await page.getByText('Total balance', { exact: true }).first().waitFor();
    const mobile = viewport.width < 1024;
    async function navigate(name) {
      if (mobile) await page.getByRole('button', { name: 'Open menu' }).click();
      await page.getByRole('button', { name, exact: true }).first().click();
      if (mobile) await page.getByRole('button', { name: 'Open menu' }).waitFor();
    }
    if (!process.env.OFFLINE_ONLY) {
    await navigate('Money saving challenge');
    await page.getByRole('button', { name: 'New challenge' }).click();
    const create = page.getByRole('dialog', { name: 'Create challenge' });
    await create.getByLabel('Template').selectOption('1000');
    await create.getByRole('button', { name: 'Save challenge' }).click();
    await page.getByRole('button', { name: /Box 1,.*pending/ }).click();
    await page.getByRole('dialog', { name: 'Confirm savings transfer' })
      .getByRole('button', { name: 'Confirm transfer' }).click();
    await page.getByRole('button', { name: /Box 1,.*saved/ }).waitFor();
    await page.getByRole('button', { name: 'View contribution history' }).click();
    await page.getByRole('button', { name: 'Undo' }).click();
    await page.getByRole('dialog', { name: 'Reverse contribution' })
      .getByRole('button', { name: 'Confirm reversal' }).click();
    await page.getByRole('button', { name: /Box 1,.*pending/ }).waitFor();
    console.log('PASS challenge workflow', viewport.width);
    for (const route of ['Transactions', 'Calendar', 'Statistics', 'Wallets', 'Budgets',
      'Goals', 'Net worth', 'Investments', 'Subscriptions', 'Bills & reminders',
      'Reminders & alerts', 'Loans & debts', 'Categories', 'AI financial insights', 'Settings']) {
      await navigate(route);
    }
    await navigate('Transactions');
    const add = page.getByRole('button', { name: /add transaction|add expense/i }).first();
    await add.click();
    await page.getByPlaceholder('0').fill('123.45');
    await page.getByPlaceholder('Description').fill('Browser test expense');
    await page.getByRole('button', { name: /save transaction/i }).click();
    await page.getByText('Browser test expense', { exact: true }).first().waitFor();
    await page.getByRole('button', { name: 'Edit Browser test expense' }).click();
    await page.getByPlaceholder('Description').fill('Edited browser expense');
    await page.getByRole('button', { name: 'Save changes' }).click();
    await page.getByText('Edited browser expense', { exact: true }).first().waitFor();
    for (const [type, description] of [['income', 'Browser income'], ['transfer', 'Browser transfer']]) {
      await page.getByRole('button', { name: /add transaction|add expense/i }).first().click();
      const dialog = page.getByRole('dialog', { name: 'Add transaction' });
      await dialog.getByRole('button', { name: type, exact: true }).click();
      await dialog.getByPlaceholder('0').fill('10');
      await dialog.getByPlaceholder('Description').fill(description);
      await dialog.getByRole('button', { name: 'Save transaction' }).click();
      await page.getByText(description, { exact: true }).first().waitFor();
    }
    await navigate('Bills & reminders');
    await page.getByRole('button', { name: /^Edit / }).first().click();
    await page.getByRole('dialog', { name: 'Edit bill' }).getByLabel('Bill name').fill('Browser bill');
    await page.getByRole('dialog', { name: 'Edit bill' }).getByRole('button', { name: 'Save bill' }).click();
    await page.getByRole('button', { name: 'Mark Browser bill as paid' }).click();
    await navigate('Loans & debts');
    await page.getByRole('button', { name: 'Edit Car loan' }).click();
    await page.getByRole('dialog', { name: 'Edit loan' }).getByLabel('Loan title').fill('Browser loan');
    await page.getByRole('dialog', { name: 'Edit loan' }).getByRole('button', { name: 'Save loan' }).click();
    await page.getByRole('button', { name: 'Record repayment' }).first().click();
    await page.getByRole('dialog', { name: 'Record repayment' }).getByRole('spinbutton').fill('10');
    await page.getByRole('button', { name: 'Confirm repayment' }).click();
    }
    await page.evaluate(() => navigator.serviceWorker.ready);
    await page.waitForFunction(() => Boolean(navigator.serviceWorker.controller));
    const cached = await page.evaluate(async () => {
      const names = await caches.keys();
      return Promise.all(names.map(async name => [name, (await (await caches.open(name)).keys()).map(r => r.url)]));
    });
    console.log('Offline cache entries', cached.map(([name, urls]) => [name, urls.length]));
    await context.setOffline(true);
    await page.reload();
    try {
      await page.getByText('Total balance', { exact: true }).first().waitFor({ timeout: 10000 });
    } catch (error) {
      console.error('Offline page:', (await page.locator('body').innerText()).slice(0, 1200));
      console.error('Page errors:', errors);
      console.error('Offline cache:', cached);
      console.error('Document:', (await page.content()).slice(0, 2000));
      throw error;
    }
    await context.setOffline(false);
    assert.deepEqual(errors, []);
    console.log('PASS browser', viewport.width, 'navigation, expense edit and offline reload');
    await context.close();
  }
} finally {
  if (browser) await browser.close();
  await new Promise(resolve => server.httpServer.close(resolve));
}
