import { expect, test, type Page } from '@playwright/test';
import { demoQuiz, joinPlayer, openQuestion, setHidden, startGame, type Player } from './helpers';

const SHOTS = process.env.SHOTS;
const shot = async (page: Page, name: string) => {
  if (SHOTS) await page.screenshot({ path: `${SHOTS}/${name}.png` });
};

/** True when two elements' boxes overlap. */
async function overlaps(page: Page, a: string, b: string) {
  return page.evaluate(
    ([sa, sb]) => {
      const ra = document.querySelector(sa!)!.getBoundingClientRect();
      return [...document.querySelectorAll(sb!)].some((el) => {
        const rb = el.getBoundingClientRect();
        return ra.left < rb.right && rb.left < ra.right && ra.top < rb.bottom && rb.top < ra.bottom;
      });
    },
    [a, b],
  );
}

test('lobby roast: the host and players can roast a random player; it shows on the big screen and phones', async ({
  browser,
}) => {
  const game = await startGame(browser);
  await game.page.setViewportSize({ width: 1920, height: 1080 });
  const asha = await joinPlayer(browser, game.pin, 'Asha');
  const bilal = await joinPlayer(browser, game.pin, 'Bilal');

  // A player roasts: the target is someone else, and everyone sees it.
  await asha.page.getByRole('button', { name: /Roast someone/ }).click();
  const stage = game.page.getByTestId('stage-roast');
  await expect(stage).toContainText('Bilal');
  await expect(stage).toContainText('Asha pressed roast');
  await game.page.waitForTimeout(700);
  await expect(bilal.page.getByTestId('phone-roast')).toContainText('Bilal');
  await shot(game.page, 'lobby-roast-stage');
  await shot(bilal.page, 'lobby-roast-phone');
  // The asker has to wait before roasting again.
  await asha.page.getByRole('button', { name: /Roast someone/ }).click();
  await expect(asha.page.getByRole('button', { name: /Roast again in \d+s/ })).toBeDisabled();

  // The host can roast with R once the room-wide gap has passed.
  await game.page.waitForTimeout(4200);
  await game.page.keyboard.press('r');
  await expect(game.page.getByTestId('stage-roast')).not.toContainText('pressed roast');
  await Promise.all([game.context, asha.context, bilal.context].map((c) => c.close()));
});

test('a typed-answer question shows a hint at half time on the big screen and the phone', async ({ browser }) => {
  const game = await startGame(browser, [
    {
      type: 'text',
      text: 'What is the capital of Maharashtra?',
      acceptedAnswers: ['Mumbai', 'Bombay'],
      correctIndex: null,
      timeLimitS: 10,
    },
  ]);
  await game.page.setViewportSize({ width: 1920, height: 1080 });
  const asha = await joinPlayer(browser, game.pin, 'Asha');
  await openQuestion(game.page, [asha]);
  await expect(asha.page.getByTestId('phone-hint')).toHaveCount(0); // nothing up front
  await expect(game.page.getByTestId('stage-hint')).toHaveCount(0);
  // Half-typed answers survive the hint arriving (it comes as a re-sent question).
  const box = asha.page.getByLabel('Type your answer');
  await box.fill('Mum');
  await expect(asha.page.getByTestId('phone-hint')).toContainText('M _ _ _ _ _', { timeout: 8000 });
  await expect(asha.page.getByTestId('phone-hint')).toHaveAttribute('aria-label', 'Hint: 6 letters, starts with M');
  await expect(box).toHaveValue('Mum');
  await expect(box).toBeFocused();
  await expect(game.page.getByTestId('stage-hint')).toContainText('M _ _ _ _ _');
  await shot(game.page, 'hint-stage');
  await shot(asha.page, 'hint-phone');
  await Promise.all([game.context, asha.context].map((c) => c.close()));
});

test('a flag card sits in the empty band on the big screen and never covers the tiles or the timer', async ({
  browser,
}) => {
  const game = await startGame(browser, demoQuiz());
  await game.page.setViewportSize({ width: 1920, height: 1080 });
  const players: Player[] = [];
  for (const n of ['Asha', 'Bilal', 'Chitra']) players.push(await joinPlayer(browser, game.pin, n));
  await openQuestion(game.page, players);
  const [asha, bilal] = players as [Player, Player];
  const tileTop = async (p: Page) => (await p.getByRole('button', { name: 'Option A' }).boundingBox())!.y;
  const before = await tileTop(bilal.page);

  await setHidden(asha.page, true);
  await asha.page.waitForTimeout(2300);
  await setHidden(asha.page, false);

  await expect(game.page.getByTestId('suspects')).toContainText('Asha');
  await expect(game.page.locator('[data-testid=suspects] svg.meme')).toBeVisible(); // the animated meme scene
  expect(await overlaps(game.page, '[data-testid=suspects]', '.tile')).toBe(false);
  await game.page.waitForTimeout(900); // let the card finish popping in
  await shot(game.page, 'flag-stage');

  await expect(bilal.page.getByText('👀 Asha was flagged')).toBeVisible();
  await expect(bilal.page.locator('.notice-card svg.meme')).toBeVisible(); // a thumbnail of the same scene
  expect(await overlaps(bilal.page, '.notice-card', 'button[aria-label^="Option"], [role=timer]')).toBe(false);
  expect(await tileTop(bilal.page)).toBe(before); // the tiles did not move under a finger
  const fits = await bilal.page.evaluate(() => {
    const card = document.querySelector('.notice-card')!.getBoundingClientRect();
    const strip = document.querySelector('.notice-strip')!.getBoundingClientRect();
    return card.bottom <= strip.bottom + 1;
  });
  expect(fits).toBe(true); // the notice is not clipped by its strip
  await shot(bilal.page, 'flag-phone');
  await Promise.all([game.context, ...players.map((p) => p.context)].map((c) => c.close()));
});
