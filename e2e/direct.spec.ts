import { type Browser, expect, type Page, test } from '@playwright/test';
import { expectTexts, newBoard, writeNote } from './helpers.ts';

/** Somebody with a browser of their own, on a copy of the app that has no relay. */
async function visitor(browser: Browser): Promise<Page> {
  const context = await browser.newContext({ serviceWorkers: 'block' });
  await context.route(/\/($|\?|index\.html)/, async (route) => {
    const response = await route.fetch();
    const body = (await response.text()).replace(/<meta name="driftless-relay".*?>/, '');
    await route.fulfill({ response, body });
  });
  const page = await context.newPage();
  await page.goto('/');
  test.skip(
    !(await page.evaluate(() => 'RTCPeerConnection' in window)),
    'This build of the browser has no WebRTC',
  );
  return page;
}

async function invite(host: Page): Promise<string> {
  await host.getByRole('button', { name: 'Share' }).click();
  await host.getByRole('button', { name: 'Invite somebody' }).click();
  return host.getByLabel('Invitation').inputValue();
}

test('two browsers connect directly, by a link and a reply', async ({ browser }) => {
  test.setTimeout(90_000);
  const [host, guest] = [await visitor(browser), await visitor(browser)];
  await newBoard(host);
  await writeNote(host, [300, 200], 'from the host');
  const link = await invite(host);
  expect(link.length).toBeLessThan(400);

  await guest.goto(link);
  const reply = await guest.getByLabel('Your reply').inputValue();
  const field = host.getByPlaceholder('Their reply');
  await field.fill(reply.slice(0, -5));
  await expect(host.getByRole('alert')).toHaveText(/not a whole code/);
  await field.fill(link);
  await expect(host.getByRole('alert')).toHaveText(/your own invitation/);

  // Closing the dialog by accident does not spoil the invitation. And people take their time.
  await host.keyboard.press('Escape');
  await host.waitForTimeout(Number(process.env.SLOW_REPLY ?? 1) * 1000);
  await host.getByRole('button', { name: 'Share' }).click();
  await field.fill(`Here it is: ${reply}`);

  await expect(host.getByText('You are connected.')).toBeVisible({ timeout: 30_000 });
  await host.keyboard.press('Escape');
  await expectTexts(guest, ['from the host']);
  await writeNote(guest, [600, 500], 'from the guest');
  await expectTexts(host, ['from the guest', 'from the host']);
  await expect(host.getByText('Live')).toBeVisible();
  await expect(host.getByRole('list', { name: 'People here' }).getByRole('button')).toHaveCount(1);

  await guest.context().close();
  await expect(host.getByText('Working offline')).toBeVisible({ timeout: 40_000 });
  await expect(host.getByRole('list', { name: 'People here' })).toHaveCount(0);
  await host.context().close();
});

test('a guest can bring somebody else, who reaches everyone through them', async ({ browser }) => {
  test.setTimeout(90_000);
  const people = [await visitor(browser), await visitor(browser), await visitor(browser)] as const;
  await newBoard(people[0]);
  await writeNote(people[0], [300, 200], 'one');
  for (const [host, guest] of [
    [people[0], people[1]],
    [people[1], people[2]],
  ] as const) {
    await guest.goto(await invite(host));
    await host
      .getByPlaceholder('Their reply')
      .fill(await guest.getByLabel('Your reply').inputValue());
    await expect(host.getByText('You are connected.')).toBeVisible({ timeout: 30_000 });
    await host.keyboard.press('Escape');
  }
  await expectTexts(people[2], ['one']);
  await writeNote(people[2], [500, 500], 'three');
  await expectTexts(people[0], ['one', 'three']);
  await expect(
    people[0].getByRole('list', { name: 'People here' }).getByRole('button'),
  ).toHaveCount(2);
  for (const page of people) await page.context().close();
});
