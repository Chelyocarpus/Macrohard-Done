import { test, expect, BROWSER_ARGS } from '../support/test.ts';
import { addTask, openApp } from '../support/app.ts';

// Playwright hides scrollbars, so nothing they take room from is seen in the other tests. Here they are shown.
test.use({
  launchOptions: { args: BROWSER_ARGS, ignoreDefaultArgs: ['--hide-scrollbars'] },
  viewport: { width: 1300, height: 560 },
});

test('a scrollbar neither makes the tasks scroll sideways nor moves them away from the add bar', async ({ page }) => {
  await openApp(page, '#/tasks');
  for (let i = 1; i <= 12; i++) await addTask(page, `Task ${i}`);
  await page.keyboard.press('Escape'); // back to the closed add bar

  const measure = () => page.evaluate(async () => {
    const column = document.querySelector<HTMLElement>('.page-column')!;
    // The margin glides to its new place. Measured on the way there, a page that ends up too wide would still fit.
    for (let frame = 0; frame < 2; frame++) await new Promise(requestAnimationFrame);
    await Promise.all(document.getAnimations().filter((animation) => animation instanceof CSSTransition).map((animation) => animation.finished.catch(() => undefined)));
    let scroller = column;
    while (!/auto|scroll/.test(getComputedStyle(scroller).overflowY)) scroller = scroller.parentElement!;
    const add = [...document.querySelectorAll('main button')].find((button) => button.textContent?.startsWith('Add a task'))!;
    return {
      scrollbar: scroller.offsetWidth - scroller.clientWidth,
      sideways: scroller.scrollWidth - scroller.clientWidth,
      apart: Math.abs(column.querySelector('[role=listitem]')!.getBoundingClientRect().left - add.parentElement!.getBoundingClientRect().left),
    };
  });
  // Around the width where the page is as wide as the column (the sidebar takes 260px): there the scrollbar's own width counts
  for (const width of [1210, 1222, 1235, 1249, 1300, 1600]) {
    await page.setViewportSize({ width, height: 560 });
    await expect.poll(() => page.evaluate(() => window.innerWidth)).toBe(width);
    const { scrollbar, sideways, apart } = await measure();
    expect(scrollbar, `${width}px: a scrollbar is shown`).toBeGreaterThan(0);
    expect.soft(sideways, `${width}px: sideways scrolling`).toBe(0);
    if (width >= 1300) expect.soft(apart, `${width}px: tasks and add bar`).toBeLessThanOrEqual(1);
  }
});
