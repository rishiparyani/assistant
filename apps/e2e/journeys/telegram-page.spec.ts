// A page opened inside Telegram: two things ticked quickly stay ticked, even when the answers
// come back the wrong way round and the first to arrive does not hold the other tick yet.
// And when a tick's answer never comes, it is sent again before the page is read, never guessed;
// the same holds for a change to a list on the page, and list changes go one at a time.
// Telegram's own script and the page's answers are stood in for here, with made-up data.
import { expect, test } from "@playwright/test";
import { expectNoSideways } from "./helpers";

// The page moves a little as things come and go (a sheet, a view). These journeys measure
// places and sizes, so they ask for no motion, as a phone set to "reduce motion" does; the
// last journey of telegram-app.spec.ts looks at the moving itself.
test.use({ contextOptions: { reducedMotion: "reduce" } });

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
  test(`a tick whose answer never came (${saved ? "though it saved" : "it didn't save"}) is sent again before the page is read`, async ({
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
    const asked: string[] = [];
    await page.route("**/api/telegram/app/mark", (route) => {
      const sent = route.request().postDataJSON() as { on: boolean; seq: number };
      expect(sent.seq).toBeGreaterThan(HELD);
      if (!down || saved) done = sent.on;
      if (down) return route.abort("internetdisconnected");
      asked.push(`${sent.on}:${sent.seq}`);
      return route.fulfill({ json: answer() });
    });

    await page.goto("/api/telegram/app");
    const bread = page.getByRole("button", { name: /Test bread/ });
    await expect(bread).toHaveAttribute("aria-pressed", "false");
    down = true;
    const first = page.waitForRequest("**/api/telegram/app/mark");
    await bread.click();
    const number = ((await first).postDataJSON() as { seq: number }).seq;
    await expect(page.getByRole("status")).toContainText("didn't save");
    const again = page.getByRole("button", { name: "Try again" });
    await expect(again).toBeVisible();

    // Back on a connection: the same tick goes again, with its own number, and is shown.
    down = false;
    await again.click();
    await expect(bread).toHaveAttribute("aria-pressed", "true");
    expect(asked).toEqual([`true:${number}`]);
    await bread.click();
    await expect(bread).toHaveAttribute("aria-pressed", "false");
    await expect(page.getByText("1 of 1 to go")).toBeVisible();
    expect(asked.map((a) => a.split(":")[0])).toEqual(["true", "false"]);
    await expectNoSideways(page);
  });
}

test("a tick that saves only after its answer was given up on is still shown as it is", async ({ page }) => {
  await page.route("https://telegram.org/**", (route) =>
    route.fulfill({
      contentType: "text/javascript",
      body: `window.Telegram = { WebApp: { initData: "test", ready() {}, expand() {}, openLink() {} } };`,
    }),
  );
  let done = false;
  const answer = () => pageOf([{ text: "Test bread", done, by: done ? "Test Ada" : null }]);
  await page.route("**/api/telegram/app/page", (route) => route.fulfill({ json: answer() }));
  // The first try is slow: the page gives up on it, and it saves only later.
  let late: (() => void) | null = null;
  const asked: boolean[] = [];
  await page.route("**/api/telegram/app/mark", (route) => {
    const { on } = route.request().postDataJSON() as { on: boolean };
    asked.push(on);
    if (asked.length === 1) {
      late = () => (done = on);
      return route.abort("timedout");
    }
    done = on;
    return route.fulfill({ json: answer() });
  });

  await page.goto("/api/telegram/app");
  const bread = page.getByRole("button", { name: /Test bread/ });
  await bread.click();
  await expect(page.getByText("All done")).toBeVisible();
  await expect.poll(() => asked).toEqual([true, true]);
  late!();
  await expect(bread).toHaveAttribute("aria-pressed", "true");
  // The next tap takes the tick back; it is not sent as a tick a third time.
  await bread.click();
  await expect(bread).toHaveAttribute("aria-pressed", "false");
  expect(asked).toEqual([true, true, false]);
});

test("of two quick ticks one saved and one didn't: the one that didn't goes again, nothing is guessed", async ({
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
    if (item === "Test milk" && down) return route.abort("internetdisconnected");
    asked.push(`${item}:${on}`);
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
  // The one that never got through goes again first; then both show as they are.
  await expect.poll(() => held.length).toBe(2);
  await held[1]!();
  await expect(bread).toHaveAttribute("aria-pressed", "true");
  await expect(milk).toHaveAttribute("aria-pressed", "true");
  // A tap on a saved one takes it back; it is not sent as a tick once more.
  await bread.click();
  await expect.poll(() => held.length).toBe(3);
  await held[2]!();
  await expect(bread).toHaveAttribute("aria-pressed", "false");
  expect(asked).toEqual(["Test bread:true", "Test milk:true", "Test bread:false"]);
});

test("a list row removed without a connection goes once the change is sent again", async ({ page }) => {
  await page.route("https://telegram.org/**", (route) =>
    route.fulfill({
      contentType: "text/javascript",
      body: `window.Telegram = { WebApp: { initData: "test", ready() {}, expand() {}, openLink() {} } };`,
    }),
  );
  let down = false;
  let rows = [
    { id: "a", title: "Test soup", tag: "", people: [] },
    { id: "b", title: "Test salad", tag: "", people: [] },
  ];
  const answer = () => ({
    page: {
      title: "Test dinner",
      group: "Test group",
      updated_at: "2026-01-05T10:00:00.000Z",
      blocks: [{ type: "list", key: "menu", heading: "Menu", rows, can_edit: true, people: [], undo: null }],
    },
  });
  await page.route("**/api/telegram/app/page", (route) =>
    down ? route.abort("internetdisconnected") : route.fulfill({ json: answer() }),
  );
  const asked: string[] = [];
  await page.route("**/api/telegram/app/edit", (route) => {
    if (down) return route.abort("internetdisconnected");
    const { edit } = route.request().postDataJSON() as { edit: { kind: string; id?: string } };
    asked.push(edit.kind);
    if (edit.kind === "remove") rows = rows.filter((r) => r.id !== edit.id);
    return route.fulfill({ json: answer() });
  });

  await page.goto("/api/telegram/app");
  await expect(page.getByText("Test soup")).toBeVisible();
  const remove = async () => {
    await page.getByRole("button", { name: "Edit" }).first().click();
    await page.getByRole("button", { name: "Remove", exact: true }).click();
    await page.getByRole("button", { name: "Yes, remove it" }).click();
  };
  down = true;
  await remove();
  await expect(page.getByRole("status")).toContainText("didn't save");
  const again = page.getByRole("button", { name: "Try again" });
  await expect(again).toBeVisible();

  // Back on a connection: the same change goes again, and the row is gone.
  down = false;
  await again.click();
  await expect(page.getByText("Test salad")).toBeVisible();
  await expect(page.getByText("Test soup")).toHaveCount(0);
  expect(asked).toEqual(["remove"]);
  await expectNoSideways(page);
});

test("list changes made quickly are sent one at a time, in the order they were made", async ({ page }) => {
  await page.route("https://telegram.org/**", (route) =>
    route.fulfill({
      contentType: "text/javascript",
      body: `window.Telegram = { WebApp: { initData: "test", ready() {}, expand() {}, openLink() {} } };`,
    }),
  );
  let rows = [
    { id: "a", title: "Test soup", tag: "", people: [] },
    { id: "b", title: "Test salad", tag: "", people: [] },
    { id: "c", title: "Test bread", tag: "", people: [] },
  ];
  const answer = () => ({
    page: {
      title: "Test dinner",
      group: "Test group",
      updated_at: "2026-01-05T10:00:00.000Z",
      blocks: [{ type: "list", key: "menu", heading: "Menu", rows, can_edit: true, people: [], undo: null }],
    },
  });
  await page.route("**/api/telegram/app/page", (route) => route.fulfill({ json: answer() }));
  const arrived: string[] = [];
  const held: (() => Promise<void>)[] = [];
  await page.route("**/api/telegram/app/edit", async (route) => {
    const { edit } = route.request().postDataJSON() as { edit: { id: string } };
    arrived.push(edit.id);
    await new Promise<void>((go) => {
      held.push(async () => {
        rows = rows.filter((r) => r.id !== edit.id);
        await route.fulfill({ json: answer() });
        go();
      });
    });
  });

  await page.goto("/api/telegram/app");
  const remove = async () => {
    await page.getByRole("button", { name: "Edit" }).first().click();
    await page.getByRole("button", { name: "Remove", exact: true }).click();
    await page.getByRole("button", { name: "Yes, remove it" }).click();
  };
  await remove();
  await remove();
  await expect(page.getByText("Test soup")).toHaveCount(0);
  await expect(page.getByText("Test salad")).toHaveCount(0);
  // The second waits for the first to be answered.
  await page.waitForTimeout(400);
  expect(arrived).toEqual(["a"]);
  await held[0]!();
  await expect.poll(() => arrived).toEqual(["a", "b"]);
  await held[1]!();
  await expect(page.getByText("Test bread")).toBeVisible();
  await expect(page.getByText("Test salad")).toHaveCount(0);
  await expectNoSideways(page);
});

test("a list shows only one person's rows when their name is picked, and keeps what is being typed when an answer comes", async ({
  page,
}) => {
  await page.route("https://telegram.org/**", (route) =>
    route.fulfill({
      contentType: "text/javascript",
      body: `window.Telegram = { WebApp: { initData: "test", ready() {}, expand() {}, openLink() {} } };`,
    }),
  );
  let rows = [
    {
      id: "a",
      title: "Test soup",
      people: [
        { role: "Cook", name: "Test Ada" },
        { role: "Host", name: "Test Cy" },
      ],
    },
    { id: "b", title: "Test salad", people: [{ role: "Cook", name: "Test Ben" }] },
    { id: "c", title: "Test bread", people: [{ role: "Cook", name: "Test Ben" }] },
  ];
  const answer = () => ({
    page: {
      title: "Test dinner",
      group: "Test group",
      updated_at: "2026-01-05T10:00:00.000Z",
      blocks: [
        {
          type: "list",
          key: "menu",
          heading: "Menu",
          rows,
          can_edit: true,
          people: [{ name: "Test Ada" }, { name: "Test Ben" }, { name: "Test Cy", every: true }],
          undo: null,
        },
      ],
    },
  });
  await page.route("**/api/telegram/app/page", (route) => route.fulfill({ json: answer() }));
  let release: (() => Promise<void>) | null = null;
  await page.route("**/api/telegram/app/edit", async (route) => {
    const { edit } = route.request().postDataJSON() as { edit: { id: string } };
    await new Promise<void>((go) => {
      release = async () => {
        rows = rows.filter((r) => r.id !== edit.id);
        await route.fulfill({ json: answer() });
        go();
      };
    });
  });

  await page.goto("/api/telegram/app");
  await expect(page.getByText("Test soup")).toBeVisible();
  await page.getByRole("button", { name: "Test Ben", exact: true }).click();
  await expect(page.getByText("Test soup")).toBeHidden();
  await expect(page.getByText("Test salad")).toBeVisible();
  // Someone marked as on every row sees every row, though one row also names them.
  await page.getByRole("button", { name: "Test Cy", exact: true }).click();
  await expect(page.getByText("on every row")).toBeVisible();
  await expect(page.getByText("Test soup")).toBeVisible();
  await expect(page.getByText("Test salad")).toBeVisible();
  await page.getByRole("button", { name: "All", exact: true }).click();
  await expect(page.getByText("Test soup")).toBeVisible();

  // The soup is removed; while that is on its way, the salad's form is opened and typed in.
  await page.getByRole("button", { name: "Edit" }).first().click();
  await page.getByRole("button", { name: "Remove", exact: true }).click();
  await page.getByRole("button", { name: "Yes, remove it" }).click();
  await expect.poll(() => release !== null).toBe(true);
  await page.getByRole("button", { name: "Edit" }).first().click();
  const title = page.getByLabel("Title", { exact: true });
  await expect(title).toHaveValue("Test salad");
  await title.fill("Test salad with herbs");
  await release!();
  await page.waitForTimeout(400);
  await expect(page.getByLabel("Title", { exact: true })).toHaveValue("Test salad with herbs");
  await page.getByRole("button", { name: "Cancel" }).click();
  await expect(page.getByText("Test salad")).toBeVisible();
  await expect(page.getByText("Test soup")).toHaveCount(0);
  await expectNoSideways(page);
});

test("a part of a list row keeps its note and link when it is given another name", async ({ page }) => {
  await page.route("https://telegram.org/**", (route) =>
    route.fulfill({
      contentType: "text/javascript",
      body: `window.Telegram = { WebApp: { initData: "test", ready() {}, expand() {}, openLink() {} } };`,
    }),
  );
  let rows: Record<string, unknown>[] = [
    {
      id: "a",
      title: "Test starters",
      song_id: "testentry01",
      parts: [
        {
          title: "Test soup",
          tag: "5m",
          note: "Test note",
          url: "https://example.test/soup",
          song_id: "testentry02",
        },
        { title: "Test salad", sub: "Test line", song_id: "testentry03" },
        { title: "Test salad", url: "https://example.test/second" },
        { title: "Test bread | butter", tag: "2m" },
      ],
    },
  ];
  const answer = () => ({
    page: {
      title: "Test dinner",
      group: "Test group",
      updated_at: "2026-01-05T10:00:00.000Z",
      blocks: [{ type: "list", key: "menu", heading: "Menu", rows, can_edit: true, people: [], undo: null }],
    },
  });
  await page.route("**/api/telegram/app/page", (route) => route.fulfill({ json: answer() }));
  await page.route("**/api/telegram/app/edit", (route) => {
    const { edit } = route.request().postDataJSON() as { edit: { row: Record<string, unknown> } };
    rows = [edit.row];
    return route.fulfill({ json: answer() });
  });

  await page.goto("/api/telegram/app");
  // Two parts with one title each keep their own details when nothing is changed.
  await page.getByRole("button", { name: "Edit" }).first().click();
  await page.getByRole("button", { name: "Save" }).click();
  await expect.poll(() => (rows[0]!.parts as { url?: string }[])[2]?.url).toBe("https://example.test/second");
  expect((rows[0]!.parts as { sub?: string }[])[1]).toEqual({
    title: "Test salad",
    sub: "Test line",
    song_id: "testentry03",
  });
  // Which entry of the shared list a row and a part are is not shown, and is kept.
  expect(rows[0]!.song_id).toBe("testentry01");
  expect((rows[0]!.parts as { song_id?: string }[])[0]!.song_id).toBe("testentry02");
  // A bar in a part's title stays in the title.
  expect((rows[0]!.parts as unknown[])[3]).toEqual({ title: "Test bread | butter", tag: "2m" });
  await page.getByRole("button", { name: "Edit" }).first().click();
  await page.getByLabel(/^Parts/).fill("Test broth | 5m\nTest salad | ");
  await page.getByRole("button", { name: "Save" }).click();
  await expect(page.getByText("Test broth")).toBeVisible();
  // The page shows a change at once; what was sent is looked at once it has arrived.
  await expect
    .poll(() => rows[0]!.parts)
    .toEqual([
      // Under another name it is another thing: no longer that entry.
      { title: "Test broth", tag: "5m", note: "Test note", url: "https://example.test/soup" },
      { title: "Test salad", sub: "Test line", song_id: "testentry03" },
    ]);
  expect(rows[0]!.song_id).toBe("testentry01");
  await page.getByRole("button", { name: "Edit" }).first().click();
  await page.getByLabel(/^Title/).fill("Test mains");
  await page.getByRole("button", { name: "Save" }).click();
  await expect(page.getByText("Test mains")).toBeVisible();
  await expect.poll(() => rows[0]!.title).toBe("Test mains");
  expect(rows[0]!.song_id).toBeUndefined();
  await expectNoSideways(page);
});

test("two people with the same part on a list row are both still there after the row is saved", async ({
  page,
}) => {
  await page.route("https://telegram.org/**", (route) =>
    route.fulfill({
      contentType: "text/javascript",
      body: `window.Telegram = { WebApp: { initData: "test", ready() {}, expand() {}, openLink() {} } };`,
    }),
  );
  let rows: Record<string, unknown>[] = [
    {
      id: "a",
      title: "Test washing up",
      sub: "Test first\nTest second",
      tag_mark: "Test late",
      note: "Test soak the pans\nTest dry by hand",
      people: [
        { role: "Helper", name: "Test Anu" },
        { role: "Helper", name: "Test Biju" },
        { role: "Cook", name: "Test Cy" },
      ],
    },
  ];
  const answer = () => ({
    page: {
      title: "Test dinner",
      group: "Test group",
      updated_at: "2026-01-05T10:00:00.000Z",
      blocks: [{ type: "list", key: "jobs", heading: "Jobs", rows, can_edit: true, people: [], undo: null }],
    },
  });
  await page.route("**/api/telegram/app/page", (route) => route.fulfill({ json: answer() }));
  await page.route("**/api/telegram/app/edit", (route) => {
    const { edit } = route.request().postDataJSON() as { edit: { row: Record<string, unknown> } };
    rows = [edit.row];
    return route.fulfill({ json: answer() });
  });

  await page.goto("/api/telegram/app");
  await page.getByRole("button", { name: "Edit" }).first().click();
  await page.getByRole("button", { name: "Save" }).click();
  await expect.poll(() => (rows[0]!.people as unknown[]).length).toBe(3);
  expect(rows[0]!.people).toEqual([
    { role: "Helper", name: "Test Anu" },
    { role: "Helper", name: "Test Biju" },
    { role: "Cook", name: "Test Cy" },
  ]);
  // Lines in the note and in the line under the title are kept as they were.
  expect(rows[0]!.note).toBe("Test soak the pans\nTest dry by hand");
  expect(rows[0]!.sub).toBe("Test first\nTest second");
  // So is the word beside the tag, on a row that has no tag.
  expect(rows[0]!.tag_mark).toBe("Test late");
  // The second helper has a box of their own, and can be changed.
  await expect(page.getByRole("button", { name: "Save" })).toBeHidden();
  await page.getByRole("button", { name: "Edit" }).first().click();
  await page.getByLabel("Helper", { exact: true }).nth(1).fill("Test Dev");
  await page.locator("#f-note").fill("Test soak the pans\nTest dry them\nTest put away");
  // What is typed stays when the list is drawn again under the open form.
  await page.getByRole("button", { name: "Compact" }).click();
  await page.getByRole("button", { name: "Remove" }).click();
  await expect(page.getByRole("button", { name: "Yes, remove it" })).toBeVisible();
  await expect(page.locator("#f-note")).toHaveValue("Test soak the pans\nTest dry them\nTest put away");
  await page.getByRole("button", { name: "Save" }).click();
  await expect.poll(() => (rows[0]!.people as { name: string }[])[1]!.name).toBe("Test Dev");
  expect(rows[0]!.note).toBe("Test soak the pans\nTest dry them\nTest put away");
  await expectNoSideways(page);
});

test("a list row's tag opened and left as it was changes nothing, and a new one is saved", async ({
  page,
}) => {
  await page.route("https://telegram.org/**", (route) =>
    route.fulfill({
      contentType: "text/javascript",
      body: `window.Telegram = { WebApp: { initData: "test", ready() {}, expand() {}, openLink() {} } };`,
    }),
  );
  let rows: Record<string, unknown>[] = [
    { id: "a", title: "Test washing up", tag: "A\nB", tag_mark: "Test late" },
  ];
  const sent: Record<string, unknown>[] = [];
  const answer = () => ({
    page: {
      title: "Test dinner",
      group: "Test group",
      updated_at: "2026-01-05T10:00:00.000Z",
      blocks: [{ type: "list", key: "jobs", heading: "Jobs", rows, can_edit: true, people: [], undo: null }],
    },
  });
  await page.route("**/api/telegram/app/page", (route) => route.fulfill({ json: answer() }));
  await page.route("**/api/telegram/app/edit", (route) => {
    const { edit } = route.request().postDataJSON() as { edit: { row: Record<string, unknown> } };
    sent.push(edit.row);
    rows = [edit.row];
    return route.fulfill({ json: answer() });
  });

  await page.goto("/api/telegram/app");
  // Opened and left: its lines and the word beside it are what they were, and nothing is sent.
  await page.locator("button.tag").click();
  await page.getByLabel("Tag", { exact: true }).press("Enter");
  await expect(page.locator("button.tag")).toBeVisible();
  await page.locator("button.tag").click();
  await page.getByLabel("Tag", { exact: true }).fill("9m");
  await page.getByLabel("Tag", { exact: true }).press("Enter");
  await expect.poll(() => sent.length).toBe(1);
  expect(sent[0]).toEqual({ id: "a", title: "Test washing up", tag: "9m" });
  await expectNoSideways(page);
});

test("everything to tap on a list takes 44 px, in the full view and the compact one", async ({ page }) => {
  await page.route("https://telegram.org/**", (route) =>
    route.fulfill({
      contentType: "text/javascript",
      body: `window.Telegram = { WebApp: { initData: "test", ready() {}, expand() {}, openLink() {} } };`,
    }),
  );
  await page.route("**/api/telegram/app/page", (route) =>
    route.fulfill({
      json: {
        page: {
          title: "Test dinner",
          group: "Test group",
          updated_at: "2026-01-05T10:00:00.000Z",
          blocks: [
            {
              type: "list",
              key: "jobs",
              heading: "Jobs",
              rows: [
                {
                  id: "a",
                  title: "Test washing up",
                  tag: "5m",
                  people: [{ role: "Helper", name: "Test Anu" }],
                },
              ],
              can_edit: true,
              people: [{ name: "Test Anu", role: "Helper" }],
              undo: null,
            },
          ],
        },
      },
    }),
  );
  await page.goto("/api/telegram/app");
  // The point 21 px from a thing's middle, up, down and to each side, is still that thing.
  const taken = (sel: string) =>
    page.evaluate((q) => {
      const out: string[] = [];
      for (const el of document.querySelectorAll(q)) {
        const b = el.getBoundingClientRect();
        const x = b.left + b.width / 2;
        const y = b.top + b.height / 2;
        for (const [dx, dy] of [
          [0, -21],
          [0, 21],
          [-21, 0],
          [21, 0],
        ] as const)
          if (document.elementFromPoint(x + dx, y + dy) !== el)
            out.push(`${q} "${el.textContent}" ${dx},${dy}`);
      }
      return out;
    }, sel);
  for (const view of ["full", "compact"]) {
    expect(await page.locator(".chip").count()).toBeGreaterThan(3);
    expect(await taken(".chip"), view).toEqual([]);
    expect(await taken(".grip"), view).toEqual([]);
    expect(await taken("button.tag"), view).toEqual([]);
    if (view === "full") {
      expect(await taken(".lnk"), view).toEqual([]);
      await page.getByRole("button", { name: "Compact" }).click();
    }
  }
  await expectNoSideways(page);
});

test("a view's plain lines are saved as a sheet from its PDF button, and a failed try says so", async ({
  page,
}) => {
  const errors: string[] = [];
  page.on("pageerror", (e) => errors.push(e.message));
  await page.route("https://telegram.org/**", (route) =>
    route.fulfill({
      contentType: "text/javascript",
      body: `window.saved = []; window.Telegram = { WebApp: { initData: "test", ready() {}, expand() {}, openLink() {}, downloadFile(f) { window.saved.push(f); } } };`,
    }),
  );
  await page.route("**/api/telegram/app/page", (route) =>
    route.fulfill({
      json: {
        page: {
          title: "Test weekend",
          group: "Test group",
          updated_at: "2026-01-05T10:00:00.000Z",
          blocks: [
            { type: "lines", heading: "Plan", items: ["Doors at six"] },
            {
              type: "lines",
              heading: "What the hall should have ready",
              tab: "Needs",
              pdf: true,
              items: ["Tables: two"],
            },
            { type: "lines", heading: "Helpers", tab: "Needs", items: ["Test Ada"] },
          ],
        },
      },
    }),
  );
  const asked: unknown[] = [];
  let fail = true;
  await page.route("**/api/telegram/app/pdf", async (route) => {
    asked.push((route.request().postDataJSON() as { block: unknown }).block);
    if (fail) return route.fulfill({ status: 503, json: { error: { code: "unavailable", message: "x" } } });
    await route.fulfill({ json: { url: "https://example.com/sheet", name: "Test weekend.pdf" } });
  });

  await page.goto("/api/telegram/app");
  // The first view (the tiles) has no such button.
  await expect(page.getByText("Doors at six")).toBeVisible();
  await expect(page.getByRole("button", { name: "PDF" })).toHaveCount(0);
  await page.locator(".tile", { hasText: "Needs" }).click();
  const save = page.getByRole("button", { name: "PDF" });
  // One button for the view, on the block that asks for it; big enough to tap, beside a long heading.
  await expect(save).toHaveCount(1);
  const box = (await save.boundingBox())!;
  expect(box.height).toBeGreaterThanOrEqual(44);
  expect(box.width).toBeGreaterThanOrEqual(44);
  await expectNoSideways(page);
  await save.click();
  await expect(page.getByText("Couldn't make the PDF. Try again.")).toBeVisible();
  expect(await page.evaluate(() => (window as unknown as { saved: unknown[] }).saved.length)).toBe(0);
  fail = false;
  await save.click();
  await expect
    .poll(() => page.evaluate(() => (window as unknown as { saved: unknown[] }).saved))
    .toEqual([{ url: "https://example.com/sheet", file_name: "Test weekend.pdf" }]);
  expect(asked).toEqual(["#lines:Needs", "#lines:Needs"]);
  expect(errors).toEqual([]);
});
