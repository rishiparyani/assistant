// A page opened inside Telegram: two things ticked quickly stay ticked, even when the answers
// come back the wrong way round and the first to arrive does not hold the other tick yet.
// Telegram's own script and the page's answers are stood in for here, with made-up data.
import { expect, test } from "@playwright/test";
import { expectNoSideways } from "./helpers";

interface Item {
  text: string;
  done: boolean;
  by: string | null;
}

const pageOf = (items: Item[]) => ({
  page: {
    title: "Test weekend",
    group: "Test group",
    updated_at: "2026-01-05T10:00:00.000Z",
    blocks: [{ type: "checklist", key: "todo", heading: "To do", items }],
  },
});

test("two quick ticks stay ticked when their answers come back the wrong way round", async ({ page }) => {
  const errors: string[] = [];
  page.on("pageerror", (e) => errors.push(e.message));
  await page.route("https://telegram.org/**", (route) =>
    route.fulfill({
      contentType: "text/javascript",
      body: `window.Telegram = { WebApp: { initData: "test", ready() {}, expand() {}, openLink() {} } };`,
    }),
  );
  // What the stand-in server holds, and the answers it has not let go of yet.
  const done = new Set<string>();
  const items = (): Item[] =>
    ["Test bread", "Test milk"].map((text) => ({
      text,
      done: done.has(text),
      by: done.has(text) ? "Test Ada" : null,
    }));
  await page.route("**/api/telegram/app/page", (route) => route.fulfill({ json: pageOf(items()) }));
  const held: Record<string, () => Promise<void>> = {};
  await page.route("**/api/telegram/app/mark", async (route) => {
    const { item, on } = route.request().postDataJSON() as { item: string; on: boolean };
    await new Promise<void>((go) => {
      held[item] = async () => {
        delete held[item];
        if (on) done.add(item);
        else done.delete(item);
        await route.fulfill({ json: pageOf(items()) });
        go();
      };
    });
  });

  await page.goto("/api/telegram/app");
  const bread = page.getByRole("button", { name: /Test bread/ });
  const milk = page.getByRole("button", { name: /Test milk/ });
  await expect(bread).toHaveAttribute("aria-pressed", "false");
  await bread.click();
  await milk.click();
  await expect.poll(() => Object.keys(held).length).toBe(2);

  // The second tick is dealt with first: its answer knows nothing of the first tick.
  await held["Test milk"]!();
  await page.waitForTimeout(300);
  await expect(bread).toHaveAttribute("aria-pressed", "true");
  await expect(milk).toHaveAttribute("aria-pressed", "true");
  await held["Test bread"]!();
  await expect(page.getByText("All done")).toBeVisible();
  await page.waitForTimeout(300);
  await expect(bread).toHaveAttribute("aria-pressed", "true");
  await expect(milk).toHaveAttribute("aria-pressed", "true");
  // Tapping the first one again takes the tick back, rather than sending it once more.
  await bread.click();
  await expect.poll(() => Object.keys(held).length).toBe(1);
  await held["Test bread"]!();
  await expect(page.getByText("1 of 2 to go")).toBeVisible();
  await expect(bread).toHaveAttribute("aria-pressed", "false");
  await expectNoSideways(page);
  expect(errors).toEqual([]);
});
