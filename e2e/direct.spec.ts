import { networkInterfaces } from 'node:os';
import { type Browser, expect, type Page, test } from '@playwright/test';
import { expectTexts, newBoard, writeNote } from './helpers.ts';

/** What the connections went through, for a test that fails on a machine nobody can look into. */
const journal: string[] = [];
let visitors = 0;

test.beforeEach(() => {
  journal.length = 0;
});

test.afterEach(({ browserName }, { status, expectedStatus, duration }) => {
  // Slow is worth a look as well, because the next step after slow is failing.
  if (status !== expectedStatus || duration > 15_000)
    console.log([browserName, ...journal].join('\n  '));
});

function ownAddress(): string {
  const all = Object.values(networkInterfaces()).flatMap((addresses) => addresses ?? []);
  const own = all.find(({ family, internal }) => family === 'IPv4' && !internal);
  return own?.address ?? '127.0.0.1';
}

/**
 * Runs in the page. Browsers hide the address of a machine behind a name that others on the network
 * can look up, but a machine for tests has nobody to ask, and going out and back in through its
 * public address only sometimes works. All the browsers here are on one machine, so every such name
 * means that machine.
 */
function watchWebRtc(address: string) {
  const Original = globalThis.RTCPeerConnection;
  if (!Original) return;
  const start = performance.now();
  const tell = (...what: unknown[]) =>
    console.debug('webrtc', Math.round(performance.now() - start), ...what);
  globalThis.RTCPeerConnection = class extends Original {
    constructor(config?: RTCConfiguration) {
      super(config);
      this.addEventListener('icecandidate', ({ candidate }) =>
        tell('found', candidate?.candidate ?? 'everything'),
      );
      this.addEventListener('iceconnectionstatechange', () => tell('ice', this.iceConnectionState));
      this.addEventListener('connectionstatechange', () => tell('is', this.connectionState));
    }
    override addIceCandidate(given?: RTCIceCandidateInit | null): Promise<void> {
      const line = given?.candidate?.replace(/\S+\.local/, address);
      const candidate = given && { ...given, candidate: line };
      const added = super.addIceCandidate(candidate);
      added.then(
        () => tell('tries', candidate?.candidate),
        (error) => tell('refuses', candidate?.candidate, String(error)),
      );
      return added;
    }
  };
}

/** Somebody with a browser of their own, on a copy of the app that has no relay. */
async function visitor(browser: Browser): Promise<Page> {
  const context = await browser.newContext({ serviceWorkers: 'block' });
  await context.route(/\/($|\?|index\.html)/, async (route) => {
    const response = await route.fetch();
    const body = (await response.text()).replace(/<meta name="driftless-relay".*?>/, '');
    await route.fulfill({ response, body });
  });
  await context.addInitScript(watchWebRtc, ownAddress());
  const page = await context.newPage();
  const name = `visitor ${++visitors}`;
  page.on('console', (message) => {
    if (message.text().startsWith('webrtc')) journal.push(`${name}: ${message.text()}`);
  });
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
  const first = await guest.getByLabel('Your reply').inputValue();
  const field = host.getByPlaceholder('Their reply');
  await field.fill(first.slice(0, -5));
  await expect(host.getByRole('alert')).toHaveText(/not a whole code/);
  await field.fill(link);
  await expect(host.getByRole('alert')).toHaveText(/your own invitation/);

  // A reply that fits a different invitation cannot connect, so there has to be a way to start again.
  await host.getByRole('button', { name: 'Start over with a new link' }).click();
  await expect(host.getByLabel('Invitation')).not.toHaveValue(link);
  await guest.goto('about:blank');
  await guest.goto(await host.getByLabel('Invitation').inputValue());
  const reply = await guest.getByLabel('Your reply').inputValue();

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

test('explains itself when a link was cut short on the way', async ({ page }) => {
  await page.goto('./#/meet/AeGk3nQxT5b8LwZr/AQ');
  const dialog = page.getByRole('dialog', { name: 'You are invited to a board' });
  await expect(dialog.getByRole('alert')).toContainText('Part of this link is missing');
  await expect(dialog.getByRole('heading')).toBeFocused();
});
