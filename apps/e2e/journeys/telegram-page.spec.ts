// A page opened inside Telegram: two things ticked quickly stay ticked, even when the answers
// come back the wrong way round and the first to arrive does not hold the other tick yet.
// And when a tick's answer never comes, the page asks what is so rather than guess.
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

for (const saved of [false, true]) {
  test(`a tick whose answer never came (${saved ? "though it saved" : "it didn't save"}) is asked about, not guessed`, async ({
    page,
  }) => {
    await page.route("https://telegram.org/**", (route) =>
      route.fulfill({
        contentType: "text/javascript",
        body: `window.Telegram = { WebApp: { initData: "test", ready() {}, expand() {}, openLink() {} } };`,
      }),
    );
    let down = false;
    let done = false;
    // The newest number the app holds for this person: far above this phone's clock.
    const HELD = 8e15;
    const answer = () => ({
      page: {
        ...pageOf([{ text: "Test bread", done, by: done ? "Test Ada" : null }]).page,
        seq: HELD,
      },
    });
    await page.route("**/api/telegram/app/page", (route) =>
      down ? route.abort("internetdisconnected") : route.fulfill({ json: answer() }),
    );
    const asked: boolean[] = [];
    await page.route("**/api/telegram/app/mark", (route) => {
      const sent = route.request().postDataJSON() as { on: boolean; seq: number };
      expect(sent.seq).toBeGreaterThan(HELD);
      if (!down || saved) done = sent.on;
      if (down) return route.abort("internetdisconnected");
      asked.push(sent.on);
      return route.fulfill({ json: answer() });
    });

    await page.goto("/api/telegram/app");
    const bread = page.getByRole("button", { name: /Test bread/ });
    await expect(bread).toHaveAttribute("aria-pressed", "false");
    down = true;
    await bread.click();
    await expect(page.getByRole("status")).toContainText("didn't save");
    const again = page.getByRole("button", { name: "Try again" });
    await expect(again).toBeVisible();

    // Back on a connection: the page shows what is so, and the next tap goes from there.
    down = false;
    await again.click();
    await expect(bread).toHaveAttribute("aria-pressed", saved ? "true" : "false");
    await bread.click();
    await expect(bread).toHaveAttribute("aria-pressed", saved ? "false" : "true");
    await expect(page.getByText(saved ? "1 of 1 to go" : "All done")).toBeVisible();
    expect(asked).toEqual([!saved]);
    await expectNoSideways(page);
  });
}

test("of two quick ticks one saved and one didn't: the page asks again rather than guess", async ({
  page,
}) => {
  await page.route("https://telegram.org/**", (route) =>
    route.fulfill({
      contentType: "text/javascript",
      body: `window.Telegram = { WebApp: { initData: "test", ready() {}, expand() {}, openLink() {} } };`,
    }),
  );
  let down = false;
  const done = new Set<string>();
  const answer = () =>
    pageOf(
      ["Test bread", "Test milk"].map((text) => ({
        text,
        done: done.has(text),
        by: done.has(text) ? "Test Ada" : null,
      })),
    );
  await page.route("**/api/telegram/app/page", (route) =>
    down ? route.abort("internetdisconnected") : route.fulfill({ json: answer() }),
  );
  const held: (() => Promise<void>)[] = [];
  const asked: string[] = [];
  await page.route("**/api/telegram/app/mark", async (route) => {
    const { item, on } = route.request().postDataJSON() as { item: string; on: boolean };
    asked.push(`${item}:${on}`);
    if (item === "Test milk" && down) return route.abort("internetdisconnected");
    if (on) done.add(item);
    else done.delete(item);
    await new Promise<void>((go) => {
      held.push(async () => {
        await route.fulfill({ json: answer() });
        go();
      });
    });
  });

  await page.goto("/api/telegram/app");
  const bread = page.getByRole("button", { name: /Test bread/ });
  const milk = page.getByRole("button", { name: /Test milk/ });
  await bread.click();
  await expect.poll(() => held.length).toBe(1);
  down = true;
  await milk.click();
  await held[0]!();
  // The bread is saved, the milk is not, and the page can't be read: nothing is guessed.
  await expect(page.getByRole("button", { name: "Try again" })).toBeVisible();
  down = false;
  await page.getByRole("button", { name: "Try again" }).click();
  await expect(bread).toHaveAttribute("aria-pressed", "true");
  await expect(milk).toHaveAttribute("aria-pressed", "false");
  // A tap on the saved one takes it back; it is not sent as a tick once more.
  await bread.click();
  await expect.poll(() => held.length).toBe(2);
  await held[1]!();
  await expect(bread).toHaveAttribute("aria-pressed", "false");
  expect(asked).toEqual(["Test bread:true", "Test milk:true", "Test bread:false"]);
});
