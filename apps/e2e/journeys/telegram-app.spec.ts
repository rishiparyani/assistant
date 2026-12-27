// The app a Telegram group's page opens as (decision "A page that is an app"): tabs with a
// first view that sums them up, the topic's polls as they stand, two countdowns, moving
// between the group's pages, looking again by itself, a change tried again when the app
// could not take it just then, and a list as a sheet to print.
// Telegram's own script and the page's answers are stood in for here, with made-up data.
import { expect, test, type Page, type Route } from "@playwright/test";
import { expectNoSideways } from "./helpers";

// The page moves a little as things come and go (a sheet, a view). These journeys measure
// places and sizes, so they ask for no motion, as a phone set to "reduce motion" does; the
// last journey of telegram-app.spec.ts looks at the moving itself.
test.use({ contextOptions: { reducedMotion: "reduce" } });

const HOUR = 3_600_000;
const NOW = new Date("2030-01-10T10:00:00Z").getTime();
const at = (ms: number) => new Date(NOW + ms).toISOString();

/** Telegram's script: what the page asked of it is kept on the window to look at. */
async function telegram(page: Page, scheme = "light") {
  await page.route("https://telegram.org/**", (route) =>
    route.fulfill({
      contentType: "text/javascript",
      body: `window.__tg = { links: [], files: [], back: null, shown: false };
        window.Telegram = { WebApp: {
          initData: "test", initDataUnsafe: { user: { first_name: "Test", last_name: "Ada" } }, colorScheme: "${scheme}",
          ready() {}, expand() {}, openLink(u) { __tg.links.push(u); }, openTelegramLink(u) { __tg.links.push(u); },
          downloadFile(f) { __tg.files.push(f); },
          BackButton: { show() { __tg.shown = true; }, hide() { __tg.shown = false; }, onClick(f) { __tg.back = f; } },
        } };`,
    }),
  );
}

interface Tick {
  text: string;
  done: boolean;
  by: string | null;
  at: string | null;
}
const ticks = (done: Set<string>): Tick[] =>
  [
    "Test bread",
    "Test milk",
    "Test a-very-long-word-with-no-spaces-at-all-that-must-still-wrap-inside-its-row",
  ].map((text) => ({
    text,
    done: done.has(text),
    by: done.has(text) ? "Test Bela" : null,
    at: done.has(text) ? at(-2 * HOUR) : null,
  }));
const poll = (id: string, question: string, mine: boolean) => ({
  id,
  question,
  multiple: false,
  pick: false,
  options: [
    { text: "Coming", people: mine ? ["Test Ada", "Test Bela"] : ["Test Bela"], mine },
    { text: "Can't make it", people: ["Test Dia"], mine: false },
  ],
  answered: mine ? 3 : 2,
  waiting: ["Test Esha"],
  waiting_me: !mine,
  link: `https://t.me/c/1/2/${id}`,
});
const big = (done: Set<string>) => ({
  id: "P1",
  title: "Test weekend at the hall",
  group: "Test group",
  others: [{ id: "P2", title: "Test picnic", at: at(240 * HOUR) }],
  sections: [],
  updated_at: at(0),
  blocks: [
    {
      type: "header",
      subtitle: "Bring a dish",
      label: "Not confirmed",
      at: at(99.5 * HOUR),
      place: "Test Hall",
    },
    {
      type: "events",
      heading: "Coming up",
      items: [
        { title: "Test tidy-up", at: at(-30 * HOUR), minutes: 60 },
        {
          title: "Test set-up",
          at: at(26.5 * HOUR),
          minutes: 90,
          place: "Test Room",
          answer: { text: "Coming", n: 1, answered: 2 },
        },
        { title: "Test weekend", at: at(99.5 * HOUR) },
      ],
    },
    { type: "lines", heading: "Plan", items: ["Doors at six"] },
    {
      type: "polls",
      tab: "Who is coming",
      polls: [poll("m2", "Coming to set up?", false), poll("m1", "Coming on the day?", true)],
    },
    { type: "checklist", key: "todo", heading: "To bring", tab: "To do", items: ticks(done) },
    {
      type: "list",
      key: "order",
      heading: "Order",
      tab: "Order",
      spare_heading: "Backup",
      people: [{ name: "Test Bela", role: "host" }],
      can_edit: true,
      undo: null,
      rows: [
        { id: "a", title: "Test soup", tag: "10m" },
        {
          id: "b",
          title: "Test mains",
          parts: [
            {
              title: "Test rice",
              tag: "20m",
              links: [
                { text: "Watch", url: "https://example.com/w" },
                { text: "Listen", url: "https://example.com/l" },
              ],
            },
            { title: "Test dal", tag: "30m" },
          ],
        },
        { id: "c", title: "Test extra", tag: "5m", spare: true },
      ],
    },
  ],
});
const small = () => ({
  id: "P2",
  title: "Test picnic",
  group: "Test group",
  others: [{ id: "P1", title: "Test weekend at the hall", at: at(99 * HOUR) }],
  sections: [],
  updated_at: at(0),
  blocks: [
    {
      type: "checklist",
      key: "todo",
      heading: "For the picnic",
      items: [{ text: "Test rug", done: false, by: null, at: null }],
    },
  ],
});
/** Out of a view, back to the page's tiles. */
const allSections = (page: Page) => page.getByRole("button", { name: "All sections" });
/** Opens one of a page's views from its tile (going back to the tiles first when in a view). */
async function openView(page: Page, name: string | RegExp): Promise<void> {
  if (await allSections(page).isVisible()) await allSections(page).click();
  await page.locator(".tile", { hasText: name }).click();
}
const asked = (route: Route) => route.request().postDataJSON() as Record<string, unknown>;

test("a page with views opens on a tile for each, the pressing ones first, with a countdown to the day and to the next thing", async ({
  page,
}) => {
  const errors: string[] = [];
  page.on("pageerror", (e) => errors.push(e.message));
  await page.clock.install({ time: NOW });
  await telegram(page);
  const done = new Set(["Test bread"]);
  await page.route("**/api/telegram/app/page", (route) => route.fulfill({ json: { page: big(done) } }));
  await page.goto("/api/telegram/app");

  await expect(page.getByRole("heading", { name: "Test weekend at the hall" })).toBeVisible();
  await expect(page.getByText("Not confirmed")).toBeVisible();
  // Two countdowns: the page's own moment, and the next of its dated things still to come.
  const main = page.locator(".when").first();
  await expect(main).toContainText("4");
  await expect(main).toContainText("days");
  await expect(main).toContainText("In 4 days, 3 h");
  const next = page.locator(".when.next");
  await expect(next).toContainText("Next");
  await expect(next).toContainText("Test set-up");
  await expect(next).toContainText("In 1 day, 2 h");
  // The clock moves them along without the page being asked again.
  await page.clock.fastForward(3 * HOUR + 60_000);
  await expect(main.locator(".p")).toHaveText("In 4 days");
  await expect(next).toContainText(/In 23 h 2\d min/);

  // Nothing but the top and the tiles: every part of the page is inside one, the ones that
  // wait on this person first (an answer, then things to do), the rest as the page has them.
  const tiles = page.locator(".tile");
  await expect(tiles.locator(".k")).toHaveText(["Who is coming", "To do", "Coming up", "Plan", "Order"]);
  await expect(page.locator(".pane > *:not(.tiles):not(.foot)")).toHaveCount(0);
  await expect(page.getByText("Doors at six")).toBeVisible();
  await expect(page.locator(".card")).toHaveCount(0);
  // Each says what is in it, and what waits is counted and marked.
  const tile = (name: string) => page.locator(".tile", { hasText: name });
  await expect(tile("Who is coming")).toHaveClass(/due/);
  await expect(tile("Who is coming")).toContainText("Waiting for your answer");
  await expect(tile("Who is coming").locator("i")).toHaveText("1");
  await expect(tile("To do")).toContainText("Next: Test");
  await expect(tile("To do")).toContainText("1 of 3 done");
  await expect(tile("To do").locator("i")).toHaveText("2");
  await expect(tile("Coming up")).toContainText("Next: Test set-up");
  await expect(tile("Coming up")).toContainText("Test Room");
  await expect(tile("Coming up")).not.toHaveClass(/due/);
  await expect(tile("Plan")).toContainText("Doors at six");
  await expect(tile("Order")).toContainText("2 rows");
  await expect(allSections(page)).toBeHidden();
  await expectNoSideways(page);
  // A part with no view named is a view by its heading.
  await openView(page, "Coming up");
  await expect(page.locator(".line.past")).toContainText("Test tidy-up");
  await expect(page.locator(".tile")).toHaveCount(0);
  await openView(page, "To do");
  await expect(page.getByText("2 of 3 to go")).toBeVisible();
  await expect(page.getByText("Test Bela · 5 h ago")).toBeVisible();
  await expect(page.getByText("Doors at six")).toBeHidden();
  // A long word with no spaces stays inside the screen.
  await expectNoSideways(page);
  // Telegram's own back button goes back to the tiles too.
  await page.evaluate(() => (window as unknown as { __tg: { back: () => void } }).__tg.back());
  await expect(tiles).toHaveCount(5);

  // The polls of the topic as they stand; answering is done in the chat, where the poll is.
  await openView(page, "Who is coming");
  const first = page.locator(".card", { hasText: "Coming to set up?" });
  await expect(first).toContainText("2 of 4 answered");
  await expect(first).toContainText("Not answered yet: you, Test Esha");
  const second = page.locator(".card", { hasText: "Coming on the day?" });
  await expect(second.locator(".person.me")).toHaveText(/You/);
  await expect(second.locator(".person")).toHaveCount(3);
  await first.getByRole("button", { name: "Answer in the chat" }).click();
  expect(await page.evaluate(() => (window as unknown as { __tg: { links: string[] } }).__tg.links)).toEqual([
    "https://t.me/c/1/2/m2",
  ]);
  await expect(second.getByRole("button", { name: "Change my answer in the chat" })).toBeVisible();
  await expectNoSideways(page);

  // The list opens large straight from its tile; closed, it is the list as ever: who it is
  // for, the spare rows under their own name and letter, links on a part.
  await openView(page, "Order");
  await expect(page.locator(".bigview .row").first()).toBeVisible();
  await page.getByRole("button", { name: "Close" }).click();
  await expect(page.locator(".bigview")).toHaveCount(0);
  await expect(page.getByRole("button", { name: "Test Bela", exact: true })).toContainText("host");
  await expect(page.locator(".head")).toContainText("Backup");
  await expect(page.locator(".row.sp .num")).toHaveText("B1");
  await expect(page.getByRole("button", { name: "Listen" })).toBeVisible();
  // In the compact view a row made of parts shows their tags on its one line.
  await expect(page.locator(".tags")).toBeHidden();
  await page.getByRole("button", { name: "Compact" }).click();
  await expect(page.locator(".tags")).toHaveText("20m · 30m");
  await page.getByRole("button", { name: "Compact" }).click();
  await expectNoSideways(page);
  // In a view the top is only the name and how long is left.
  await expect(page.locator(".hero.small .eta")).toHaveText(/^\d+d \d+h$/);
  await expect(page.locator(".when")).toHaveCount(0);
  // The large view: a tap says where things have got to and what came before steps back; it
  // is still so when the page is drawn again from a fresh answer, and the same tap takes it off.
  await page.getByRole("button", { name: "Big view" }).click();
  await expect(allSections(page)).toHaveCount(0);
  const rows = page.locator(".bigview .row");
  await rows.nth(1).click();
  await expect(rows.nth(1)).toHaveClass(/now/);
  await expect(rows.nth(0)).toHaveClass(/was/);
  await page.evaluate(() => document.dispatchEvent(new Event("visibilitychange")));
  await expect(rows.nth(1)).toHaveClass(/now/);
  await rows.nth(1).click();
  await expect(page.locator(".row.now, .row.was")).toHaveCount(0);
  await expectNoSideways(page);
  await page.getByRole("button", { name: "Close" }).click();

  // The view stays open when the page is drawn again from a fresh answer.
  await page.evaluate(() => document.dispatchEvent(new Event("visibilitychange")));
  await expect(page.getByRole("button", { name: "Test Bela", exact: true })).toBeVisible();
  await expect(allSections(page)).toBeVisible();
  expect(errors).toEqual([]);
});

test("a page with no tabs is one view, and follows Telegram's dark colours", async ({ page }) => {
  await telegram(page, "dark");
  await page.route("**/api/telegram/app/page", (route) => route.fulfill({ json: { page: small() } }));
  await page.goto("/api/telegram/app");
  await expect(page.getByRole("button", { name: /Test rug/ })).toBeVisible();
  await expect(allSections(page)).toHaveCount(0);
  await expect(page.locator(".tile")).toHaveCount(0);
  await expect(page.locator("html")).toHaveClass("dark");
  await expectNoSideways(page);
});

test("a tick the app could not take just then is tried again by itself, and says Saved", async ({ page }) => {
  await telegram(page);
  const done = new Set<string>();
  await page.route("**/api/telegram/app/page", (route) => route.fulfill({ json: { page: big(done) } }));
  let tries = 0;
  await page.route("**/api/telegram/app/mark", async (route) => {
    // Telegram could not be asked who is in the group: the app's answer for that is 503.
    if (++tries === 1)
      return route.fulfill({ status: 503, json: { error: { code: "unavailable", message: "Try again." } } });
    const { item, on } = asked(route) as { item: string; on: boolean };
    if (on) done.add(item);
    else done.delete(item);
    await route.fulfill({ json: { page: big(done) } });
  });
  await page.goto("/api/telegram/app");
  await openView(page, "To do");
  const bread = page.getByRole("button", { name: /Test bread/ });
  await bread.click();
  await expect(bread).toContainText("Saving");
  await expect(bread).toContainText("Saved");
  await expect(bread).toHaveAttribute("aria-pressed", "true");
  expect(tries).toBe(2);
  await expect(page.getByRole("status")).toHaveCount(0);
  // The word goes after a moment; the tick stays, and so does the view.
  await expect(bread).not.toContainText("Saved");
  await expect(bread).toHaveAttribute("aria-pressed", "true");
  await expect(page.locator(".card", { hasText: "To bring" })).toBeVisible();
  await expect(allSections(page)).toBeVisible();
});

test("an answer under a post in the chat is given on the page: one tap, saved, and a late answer changes nothing", async ({
  page,
}) => {
  await telegram(page);
  // The post's choices as the app holds them: who picked which (Test Ada is the person looking).
  const picked: Record<string, number> = { "Test Bela": 0 };
  const question = () => {
    const mine = picked["Test Ada"];
    return {
      id: "01ARZ3NDEKTSV4RRFFQ69G5FAV",
      question: "Test weekend at the hall, Saturday",
      multiple: false,
      pick: true,
      options: ["I'm in", "Can't make it"].map((text, k) => ({
        text,
        people: Object.keys(picked).filter((who) => picked[who] === k),
        mine: mine === k,
      })),
      answered: Object.keys(picked).length,
      waiting: ["Test Esha"],
      waiting_me: mine === undefined,
      link: null,
    };
  };
  const shown = () => {
    const p = big(new Set());
    (p.blocks as unknown[])[3] = { type: "polls", tab: "Who is coming", polls: [question()] };
    return p;
  };
  await page.route("**/api/telegram/app/page", (route) => route.fulfill({ json: { page: shown() } }));
  const sent: Record<string, unknown>[] = [];
  let hold: (() => void) | null = null;
  let newest = 0;
  await page.route("**/api/telegram/app/pick", async (route) => {
    const body = asked(route);
    sent.push(body);
    if (sent.length === 2) await new Promise<void>((go) => (hold = go));
    // As the app does: an answer older than the newest one taken changes nothing.
    if ((body.seq as number) > newest) {
      newest = body.seq as number;
      if (body.choice === null) delete picked["Test Ada"];
      else picked["Test Ada"] = body.choice as number;
    }
    await route.fulfill({ json: { page: shown() } });
  });
  await page.goto("/api/telegram/app");
  // Not answered yet: the tile says one thing waits.
  await expect(page.locator(".tile", { hasText: "Who is coming" }).locator("i")).toHaveText("1");
  await openView(page, "Who is coming");
  await expect(page.getByText("1 of 3 answered")).toBeVisible();
  await expect(page.getByText("Not answered yet: you, Test Esha")).toBeVisible();
  const yes = page.getByRole("button", { name: /I'm in/ });
  const no = page.getByRole("button", { name: /Can't make it/ });
  await yes.click();
  await expect(yes).toHaveAttribute("aria-pressed", "true");
  await expect(yes).toContainText("Saved");
  await expect(yes).toContainText("You, Test Bela");
  await expect(page.getByText("2 of 3 answered")).toBeVisible();
  expect(sent[0]).toMatchObject({ message: "01ARZ3NDEKTSV4RRFFQ69G5FAV", choice: 0 });
  await expectNoSideways(page);

  // A change of mind, twice quickly: the first answer comes back late and is not drawn over the second.
  await no.click();
  await yes.click();
  await expect(yes).toHaveAttribute("aria-pressed", "true");
  await expect.poll(() => sent.length).toBe(3);
  expect(sent[1]).toMatchObject({ choice: 1 });
  expect(sent[2]).toMatchObject({ choice: 0 });
  expect(sent[2]!.seq as number).toBeGreaterThan(sent[1]!.seq as number);
  hold!();
  await expect(yes).toContainText("Saved");
  await expect(yes).toHaveAttribute("aria-pressed", "true");
  await expect(no).toHaveAttribute("aria-pressed", "false");
  // The same tap again takes the answer back.
  await expect(yes).not.toContainText("Saved");
  await yes.click();
  await expect(yes).toHaveAttribute("aria-pressed", "false");
  await expect(page.getByText("Not answered yet: you, Test Esha")).toBeVisible();
  expect(sent[3]).toMatchObject({ choice: null });
});

test("moving to another of the group's pages: not while a tick is still saving, and nothing of one page lands on the other", async ({
  page,
}) => {
  await telegram(page);
  const done = new Set<string>();
  const pages: unknown[] = [];
  await page.route("**/api/telegram/app/page", (route) => {
    const { page: id } = asked(route);
    pages.push(id ?? null);
    return route.fulfill({ json: { page: id === "P2" ? small() : big(done) } });
  });
  const marks: Record<string, unknown>[] = [];
  let release: (() => Promise<void>) | null = null;
  await page.route("**/api/telegram/app/mark", async (route) => {
    const body = asked(route);
    marks.push(body);
    if (body.page === "P2") return route.fulfill({ json: { page: small() } });
    await new Promise<void>((go) => {
      release = async () => {
        done.add(body.item as string);
        await route.fulfill({ json: { page: big(done) } });
        go();
      };
    });
  });
  await page.goto("/api/telegram/app");
  await openView(page, "To do");
  await page.getByRole("button", { name: /Test bread/ }).click();
  await expect.poll(() => release !== null).toBe(true);

  // The tick is still on its way: the move waits, and says so.
  const picker = page.getByRole("button", { name: /Test group · 2 pages/ });
  await picker.click();
  const sheet = page.getByRole("dialog");
  await expect(sheet.getByText("Open now")).toBeVisible();
  await sheet.getByRole("button", { name: /Test picnic/ }).click();
  await expect(page.getByRole("status")).toContainText("Still saving");
  await expect(page.getByRole("heading", { name: "Test weekend at the hall" })).toBeVisible();
  await release!();
  await expect(page.getByRole("button", { name: /Test bread/ })).toHaveAttribute("aria-pressed", "true");

  // Saved: the move goes through, and Telegram's back button is offered to come back.
  await picker.click();
  await page
    .getByRole("dialog")
    .getByRole("button", { name: /Test picnic/ })
    .click();
  await expect(page.getByRole("heading", { name: "Test picnic" })).toBeVisible();
  await expect(allSections(page)).toHaveCount(0);
  expect(pages.at(-1)).toBe("P2");
  expect(await page.evaluate(() => (window as unknown as { __tg: { shown: boolean } }).__tg.shown)).toBe(
    true,
  );
  // A tick here names this page; a look in the background asks for this page too.
  await page.getByRole("button", { name: /Test rug/ }).click();
  await expect.poll(() => marks.at(-1)?.page).toBe("P2");
  await page.evaluate(() => document.dispatchEvent(new Event("visibilitychange")));
  await expect.poll(() => pages.filter((p) => p === "P2").length).toBeGreaterThan(1);
  await expect(page.getByRole("heading", { name: "Test picnic" })).toBeVisible();
  // Back, by Telegram's button: the first page again, on the view it was left on.
  await page.evaluate(() => (window as unknown as { __tg: { back: () => void } }).__tg.back());
  await expect(page.getByRole("heading", { name: "Test weekend at the hall" })).toBeVisible();
  await expect(page.locator(".card", { hasText: "To bring" })).toBeVisible();
  await expect(allSections(page)).toBeVisible();
  expect(pages.at(-1)).toBeNull();
});

test("a row being changed on one page is not carried to another page with a list of the same name", async ({
  page,
}) => {
  await telegram(page);
  // Both pages have a list called the same, with a row of the same id.
  const other = () => ({
    ...small(),
    blocks: [
      {
        type: "list",
        key: "order",
        heading: "Order",
        can_edit: true,
        undo: null,
        rows: [{ id: "a", title: "Test picnic rug", tag: "1" }],
      },
    ],
  });
  await page.route("**/api/telegram/app/page", (route) =>
    route.fulfill({ json: { page: asked(route).page === "P2" ? other() : big(new Set()) } }),
  );
  const edits: Record<string, unknown>[] = [];
  await page.route("**/api/telegram/app/edit", (route) => {
    edits.push(asked(route));
    return route.fulfill({ json: { page: other() } });
  });
  await page.goto("/api/telegram/app");
  await openView(page, "Order");
  await page.getByRole("button", { name: "Close" }).click();
  await page.getByRole("button", { name: "Edit" }).first().click();
  await page.getByLabel("Title", { exact: true }).fill("Test soup, typed on the first page");

  await page.getByRole("button", { name: /Test group · 2 pages/ }).click();
  await page
    .getByRole("dialog")
    .getByRole("button", { name: /Test picnic/ })
    .click();
  await expect(page.getByRole("heading", { name: "Test picnic", exact: true })).toBeVisible();
  // The other page's row as it is: no form open on it, nothing typed elsewhere in it.
  await expect(page.getByText("Test picnic rug")).toBeVisible();
  await expect(page.getByLabel("Title", { exact: true })).toHaveCount(0);
  await expect(page.getByRole("button", { name: "Save" })).toHaveCount(0);
  // Opened here, the form holds this page's row.
  await page.getByRole("button", { name: "Edit" }).first().click();
  await expect(page.getByLabel("Title", { exact: true })).toHaveValue("Test picnic rug");
  expect(edits).toHaveLength(0);
});

test("the page looks again by itself; when that fails it keeps what it has and says so", async ({ page }) => {
  await page.clock.install({ time: NOW });
  await telegram(page);
  const done = new Set<string>();
  let fail = false;
  let asks = 0;
  await page.route("**/api/telegram/app/page", (route) => {
    asks++;
    return fail ? route.abort() : route.fulfill({ json: { page: big(done) } });
  });
  await page.goto("/api/telegram/app");
  await openView(page, "To do");
  await expect(page.getByText("3 of 3 to go")).toBeVisible();
  await expect(page.getByText("Up to date")).toBeVisible();
  // Someone else ticks a thing: within half a minute it shows here, untouched.
  done.add("Test milk");
  const before = asks;
  await page.clock.fastForward(31_000);
  await expect(page.getByText("2 of 3 to go")).toBeVisible();
  expect(asks).toBe(before + 1);
  // No connection for the next look: the page stays, and says it could not look.
  fail = true;
  await page.clock.fastForward(31_000);
  await expect(page.getByText("Couldn't look for changes")).toBeVisible();
  await expect(page.getByText("2 of 3 to go")).toBeVisible();
  await expect(page.getByRole("button", { name: "Try again" })).toHaveCount(0);
  // Back on it: up to date again.
  fail = false;
  done.add("Test bread");
  await page.clock.fastForward(31_000);
  await expect(page.getByText("1 of 3 to go")).toBeVisible();
  await expect(page.getByText("Up to date")).toBeVisible();
});

test("a list goes out as a sheet to print through a link the app makes", async ({ page }) => {
  await telegram(page);
  await page.route("**/api/telegram/app/page", (route) => route.fulfill({ json: { page: big(new Set()) } }));
  let wanted: Record<string, unknown> | null = null;
  let ok = false;
  await page.route("**/api/telegram/app/pdf", (route) => {
    wanted = asked(route);
    return ok
      ? route.fulfill({ json: { url: "https://example.com/file/x", name: "Test weekend.pdf" } })
      : route.fulfill({ status: 503, json: { error: { code: "unavailable", message: "Try again." } } });
  });
  await page.goto("/api/telegram/app");
  await openView(page, "Order");
  await page.getByRole("button", { name: "Close" }).click();
  await page.getByRole("button", { name: "PDF" }).click();
  await expect(page.getByRole("status")).toContainText("Couldn't make the PDF");
  ok = true;
  await page.getByRole("button", { name: "PDF" }).click();
  await expect
    .poll(() => page.evaluate(() => (window as unknown as { __tg: { files: unknown[] } }).__tg.files))
    .toEqual([{ url: "https://example.com/file/x", file_name: "Test weekend.pdf" }]);
  expect(wanted).toMatchObject({ block: "order", init_data: "test" });
});

test("the label at the top is changed with a tap by those who may, and a long group name shows whole", async ({
  page,
}) => {
  await telegram(page);
  const name = "Test Residents of the Long Winding Lane and Friends";
  let label = "Not confirmed";
  const withLabels = (can: boolean) => {
    const p = big(new Set());
    Object.assign(p.blocks[0]!, {
      label,
      labels: ["Not confirmed", "Confirmed", "Called off"],
      can_set: can,
    });
    return { ...p, group: name };
  };
  let can = true;
  await page.route("**/api/telegram/app/page", (route) => route.fulfill({ json: { page: withLabels(can) } }));
  const sent: Record<string, unknown>[] = [];
  let hold: (() => void) | null = null;
  await page.route("**/api/telegram/app/mark", async (route) => {
    sent.push(asked(route));
    await new Promise<void>((go) => (hold = go));
    label = asked(route).item as string;
    await route.fulfill({ json: { page: withLabels(can) } });
  });
  await page.goto("/api/telegram/app");
  // The whole name, on as many lines as it takes, and nothing pushed off the side.
  const crumb = page.locator(".crumb > span");
  await expect(crumb).toContainText(name);
  expect(await crumb.evaluate((e) => e.scrollWidth <= e.clientWidth + 1)).toBe(true);
  await expectNoSideways(page);
  const pill = page.getByRole("button", { name: "Change: Not confirmed" });
  expect((await pill.boundingBox())!.height).toBeGreaterThanOrEqual(44);
  await pill.click();
  const sheet = page.getByRole("dialog", { name: "Change" });
  await expect(sheet.getByRole("button", { name: /Not confirmed/ })).toContainText("Now");
  // The one it already is changes nothing.
  await sheet.getByRole("button", { name: /Not confirmed/ }).click();
  await expect(sheet).toHaveCount(0);
  expect(sent).toHaveLength(0);
  await pill.click();
  await sheet.getByRole("button", { name: "Confirmed", exact: true }).click();
  // Shown at once, before the app has answered.
  await expect(page.getByRole("button", { name: "Change: Confirmed" })).toBeVisible();
  expect(sent).toMatchObject([{ block: "#label", item: "Confirmed", on: true }]);
  hold!();
  await expect(page.getByRole("button", { name: "Change: Confirmed" })).toBeVisible();
  await expect(page.getByRole("status")).toHaveCount(0);
  // Someone who only reads sees the label, and nothing to tap.
  can = false;
  await page.reload();
  await expect(page.locator(".topbar .pill")).toHaveText("Confirmed");
  await expect(page.getByRole("button", { name: /Change:/ })).toHaveCount(0);
});

test("short things at the top show as badges, and those who may change one's words with a tap", async ({
  page,
}) => {
  await telegram(page);
  const long = "Smart: a jacket and proper shoes and Pneumonoultramicroscopic cufflinks if any";
  let wear = "Anything comfortable";
  let can = true;
  const withFacts = () => {
    const p = big(new Set());
    Object.assign(p.blocks[0]!, {
      facts: [
        { label: "What to wear", text: wear, usual: "Anything comfortable", icon: "shirt" },
        { label: "Parking", text: "Behind the hall" },
      ],
      can_fact: can,
    });
    return p;
  };
  await page.route("**/api/telegram/app/page", (route) => route.fulfill({ json: { page: withFacts() } }));
  const sent: Record<string, unknown>[] = [];
  let hold: (() => void) | null = null;
  await page.route("**/api/telegram/app/mark", async (route) => {
    sent.push(asked(route));
    await new Promise<void>((go) => (hold = go));
    wear = asked(route).item as string;
    await route.fulfill({ json: { page: withFacts() } });
  });
  await page.goto("/api/telegram/app");
  const badge = page.getByRole("button", { name: "Change What to wear: Anything comfortable" });
  await expect(badge).toBeVisible();
  expect((await badge.boundingBox())!.height).toBeGreaterThanOrEqual(44);
  // One with no picture of its own says what it is.
  await expect(page.getByRole("button", { name: "Change Parking: Behind the hall" })).toContainText(
    "Parking",
  );
  await badge.click();
  const sheet = page.getByRole("dialog", { name: "What to wear" });
  const box = sheet.getByRole("textbox", { name: "What to wear" });
  await expect(box).toHaveValue("Anything comfortable");
  // The same words, or none: nothing is sent.
  await sheet.getByRole("button", { name: "Save" }).click();
  await expect(sheet).toHaveCount(0);
  await badge.click();
  await box.fill("   ");
  await sheet.getByRole("button", { name: "Save" }).click();
  expect(sent).toHaveLength(0);
  await box.fill(long);
  await sheet.getByRole("button", { name: "Save" }).click();
  // Shown at once, before the app has answered; long words wrap and nothing runs off the side.
  const changed = page.getByRole("button", { name: "Change What to wear: " + long });
  await expect(changed).toBeVisible();
  expect(sent).toMatchObject([{ block: "#fact:what to wear", item: long, on: true }]);
  hold!();
  await expect(changed).toBeVisible();
  await expect(page.getByRole("status")).toHaveCount(0);
  await expectNoSideways(page);
  // Back to what it usually reads, in one tap.
  await changed.click();
  await sheet.getByRole("button", { name: "Back to Anything comfortable" }).click();
  await expect(badge).toBeVisible();
  expect(sent[1]).toMatchObject({ block: "#fact:what to wear", item: "Anything comfortable", on: true });
  hold!();
  // Someone who only reads sees the badges, and nothing to tap.
  can = false;
  await page.reload();
  await expect(page.locator(".badges .badge")).toHaveText(["Anything comfortable", "ParkingBehind the hall"]);
  await expect(page.getByRole("button", { name: /Change What to wear/ })).toHaveCount(0);
});

test("waiting on: who hasn't answered and whose things to do are open, at the top, gone once nothing waits", async ({
  page,
}) => {
  await telegram(page, "dark");
  let p = big(new Set(["Test milk"]));
  const todo = p.blocks.find((b) => b.type === "checklist") as { items: (Tick & { for?: string })[] };
  todo.items[0]!.for = "Test Bela";
  await page.route("**/api/telegram/app/page", (route) => route.fulfill({ json: { page: p } }));
  await page.goto("/api/telegram/app");
  const line = page.locator(".hero .waiting");
  await expect(line).toBeVisible();
  // The person looking, who hasn't answered one, is among them as "you".
  await expect(line.locator("b")).toHaveText("Waiting on you, Test Esha and Test Bela");
  await expect(line.locator("small")).toHaveText(
    "Coming to set up?: you and Test Esha · Coming on the day?: Test Esha · To bring: Test Bela, 1 for nobody yet",
  );
  await expectNoSideways(page);
  // Everyone answered and everything done: no line.
  p = big(new Set(ticks(new Set()).map((t) => t.text)));
  for (const b of p.blocks)
    if (b.type === "polls")
      for (const q of b.polls!) {
        q.waiting = [];
        q.waiting_me = false;
      }
  await page.reload();
  await expect(page.locator(".hero h1")).toBeVisible();
  await expect(line).toHaveCount(0);
});

test("needs work: each person marks a row on a list for people, sees who else did, and the list shows only those, most marked first", async ({
  page,
}) => {
  await telegram(page);
  const p = big(new Set());
  const order = p.blocks.find((b) => b.type === "list") as Record<string, unknown>;
  order.can_work = true;
  order.work = [{ id: "b", people: ["Test Bela", "Test Dia"], mine: false }];
  // A row may be called anything, a name every object has too.
  (order.rows as { id: string }[])[0]!.id = "constructor";
  await page.route("**/api/telegram/app/page", (route) => route.fulfill({ json: { page: p } }));
  const sent: Record<string, unknown>[] = [];
  await page.route("**/api/telegram/app/mark", async (route) => {
    sent.push(asked(route));
    // The app keeps it, and answers with the list as it now stands.
    order.work = [{ id: "b", people: ["Test Bela", "Test Dia", "Test Ada"], mine: true }];
    await route.fulfill({ json: { page: p } });
  });
  await page.goto("/api/telegram/app");
  await openView(page, "Order");
  // (It opens large; closed, it is the list where marks are made.)
  await page.getByRole("button", { name: "Close" }).click();
  const mains = page.locator(".row", { hasText: "Test mains" });
  await expect(mains.locator(".worked")).toHaveText("Needs work: Test Bela, Test Dia");
  // Theirs to add: "Me too" on a row others marked, "Needs work?" on one nobody did.
  await mains.getByRole("button", { name: "Mark as needing work: Test mains" }).click();
  await expect(mains.getByRole("button", { name: "Needs work (yours): Test mains" })).toHaveAttribute(
    "aria-pressed",
    "true",
  );
  await expect(mains.locator(".worked")).toHaveText("Also Test Bela, Test Dia");
  expect(sent[0]).toMatchObject({ block: "#work:order", item: "b", on: true });
  const soup = page.locator(".row", { hasText: "Test soup" });
  await expect(soup.getByRole("button", { name: "Mark as needing work: Test soup" })).toHaveText(
    "Needs work?",
  );
  // Only those rows, the most marked named first.
  await page.getByRole("button", { name: "Needs work: 1" }).click();
  await expect(soup).toBeHidden();
  await expect(mains).toBeVisible();
  await expect(page.locator(".list .hint")).toHaveText("Needs work, most marked first: Test mains (3)");
  await expectNoSideways(page);
});

test("adding a dated thing: every box keeps inside the sheet at iPhone widths, the day and times too", async ({
  page,
}) => {
  await telegram(page);
  const p = {
    id: "P1",
    title: "Test weekend at the hall",
    group: "Test group",
    others: [],
    sections: [],
    updated_at: at(0),
    blocks: [
      { type: "header", at: at(99 * HOUR), label: "Confirmed" },
      {
        type: "events",
        key: "Itinerary",
        heading: "Itinerary",
        add: true,
        can_add: true,
        titles: ["Test practice"],
        asks: true,
        items: [{ title: "Test practice", at: at(26 * HOUR), minutes: 180, place: "Test Room" }],
      },
    ],
  };
  await page.route("**/api/telegram/app/page", (route) => route.fulfill({ json: { page: p } }));
  for (const width of [320, 375, 390, 430]) {
    await page.setViewportSize({ width, height: 800 });
    await page.goto("/api/telegram/app");
    await page.getByRole("button", { name: "Add to Itinerary" }).click();
    const sheet = page.getByRole("dialog", { name: "Add to Itinerary" });
    await expect(sheet).toBeVisible();
    await sheet.getByRole("button", { name: "Test practice" }).click();
    const out = await sheet.evaluate((d) => {
      const edge = d.getBoundingClientRect().right;
      return [...d.querySelectorAll("input, button")]
        .filter((e) => (e as HTMLElement).offsetParent)
        .map((e) => ({
          name: e.getAttribute("aria-label") || (e as HTMLElement).innerText,
          over: e.getBoundingClientRect().right - edge,
        }))
        .filter((e) => e.over > 0);
    });
    expect(out, `at ${width} px`).toEqual([]);
    // iPhone's Safari draws a day or time box at a width of its own unless its native look is
    // put off; then it keeps to the box it is given (this browser never shows the fault itself).
    for (const name of ["Day", "Starts", "Ends"])
      expect(await sheet.getByLabel(name).evaluate((e) => getComputedStyle(e).appearance)).toBe("none");
    await expectNoSideways(page);
  }
});

test("the stage view on a phone with Telegram's insets: nothing from the list shows above its header while scrolling", async ({
  page,
}) => {
  await telegram(page);
  await page.setViewportSize({ width: 390, height: 844 });
  const p = big(new Set());
  const order = p.blocks.find((b) => b.type === "list") as {
    rows: { id: string; title: string; tag?: string }[];
  };
  order.rows = Array.from({ length: 30 }, (_, i) => ({ id: `r${i}`, title: `Test song ${i + 1}`, tag: "D" }));
  await page.route("**/api/telegram/app/page", (route) => route.fulfill({ json: { page: p } }));
  await page.goto("/api/telegram/app");
  // Telegram full screen on an iPhone: the status bar, and its own Back and menu buttons under it.
  await page.evaluate(() => {
    document.documentElement.style.setProperty("--tg-safe-area-inset-top", "47px");
    document.documentElement.style.setProperty("--tg-content-safe-area-inset-top", "46px");
  });
  await openView(page, "Order");
  await expect(page.locator(".bigview .row").first()).toBeVisible();
  await page.mouse.wheel(0, 900);
  await page.waitForTimeout(300);
  // Down the top strip, every point is the header (black), never a row.
  const hits = await page.evaluate(() =>
    [4, 30, 60, 90, 110].map((y) => {
      const at = document.elementFromPoint(195, y);
      return { y, top: !!at?.closest(".bigtop"), row: !!at?.closest(".row") };
    }),
  );
  for (const h of hits) expect(h, `at ${h.y} px`).toEqual({ y: h.y, top: true, row: false });
  // The header's words sit below Telegram's buttons.
  const name = await page.locator(".bigtop h2").boundingBox();
  expect(name!.y).toBeGreaterThanOrEqual(93);
  await expectNoSideways(page);
});

test("a time still to be confirmed says so, and is set from the page by those who may", async ({ page }) => {
  await telegram(page);
  let at = "2031-03-08T18:00:00+05:30";
  let tbc = true;
  let can = true;
  const withTime = () => {
    const p = big(new Set());
    Object.assign(p.blocks[0]!, {
      at,
      place: "Ground floor hall, Test Towers",
      can_time: can,
      facts: [{ label: "Bring", text: "Your own mug" }],
      ...(tbc ? { tbc: true } : { time_open: true }),
    });
    return p;
  };
  await page.route("**/api/telegram/app/page", (route) => route.fulfill({ json: { page: withTime() } }));
  const sent: Record<string, unknown>[] = [];
  let hold: (() => void) | null = null;
  await page.route("**/api/telegram/app/mark", async (route) => {
    sent.push(asked(route));
    await new Promise<void>((go) => (hold = go));
    at = `2031-03-08T${asked(route).item as string}:00+05:30`;
    tbc = false;
    await route.fulfill({ json: { page: withTime() } });
  });
  await page.goto("/api/telegram/app");
  const set = page.getByRole("button", { name: /^Set the time:/ });
  await expect(set).toContainText("To be confirmed");
  expect((await set.boundingBox())!.height).toBeGreaterThanOrEqual(44);
  await expectNoSideways(page);
  // The things to press under the title sit apart from each other and start where the title
  // starts (they overlapped by a few pixels and stuck out to the left).
  const rows = await page.evaluate(() =>
    [...document.querySelectorAll(".hero h1, .hero .fact, .hero .badge")].map((e) => {
      const r = e.getBoundingClientRect();
      return { left: Math.round(r.left), top: r.top, bottom: r.bottom };
    }),
  );
  expect(rows.length).toBe(4);
  for (const [i, r] of rows.entries()) {
    expect(r.left).toBe(rows[0]!.left);
    if (i) expect(r.top - rows[i - 1]!.bottom).toBeGreaterThanOrEqual(6);
  }
  await set.click();
  const sheet = page.getByRole("dialog", { name: "Set the time" });
  // The time as the page has it, on the page's own clock.
  await expect(sheet.getByLabel("Time")).toHaveValue("18:00");
  await sheet.getByLabel("Time").fill("19:30");
  await sheet.getByRole("button", { name: "Save" }).click();
  await expect(sheet).toHaveCount(0);
  // Set at once, before the app has answered: no longer "to be confirmed".
  await expect(page.locator(".tbc")).toHaveCount(0);
  expect(sent).toMatchObject([{ block: "#time", item: "19:30", on: true }]);
  hold!();
  await expect(page.getByRole("status")).toHaveCount(0);
  await expect(page.locator(".tbc")).toHaveCount(0);
  await set.click();
  await expect(sheet.getByLabel("Time")).toHaveValue("19:30");
  // Someone who only reads sees the time and that it is a guess, and nothing to tap.
  await page.keyboard.press("Escape");
  can = false;
  tbc = true;
  await page.reload();
  await expect(page.locator(".fact .tbc")).toHaveText("To be confirmed");
  await expect(page.getByRole("button", { name: /^Set the time:/ })).toHaveCount(0);
});

const PNG = Buffer.from(
  "iVBORw0KGgoAAAANSUhEUgAAAAEAAAABCAYAAAAfFcSJAAAADUlEQVR42mNkYPhfDwAChwGA60e6kgAAAABJRU5ErkJggg==",
  "base64",
);
const shot = (id: string, kind: string, by: string, mine: boolean) => ({
  id,
  kind,
  name: `Test ${id}`,
  by,
  at: at(-2 * HOUR),
  size: 1200,
  can_remove: mine,
});
const withMedia = (items: ReturnType<typeof shot>[], can = true) => ({
  id: "P1",
  title: "Test street party",
  group: "Test group",
  others: [{ id: "P2", title: "Test picnic", at: null }],
  sections: [],
  updated_at: at(0),
  blocks: [
    { type: "lines", heading: "Plan", items: ["Bring a chair"] },
    { type: "media", key: "Photos", heading: "Photos", can_add: can, items },
  ],
});

test("photos and videos: added from the page through a dropped line, looked at large, and taken off by their owner", async ({
  page,
}) => {
  await telegram(page);
  let items = [shot("A1", "photo", "Test Bela", false), shot("A2", "video", "Test Ada", true)];
  let can = true;
  await page.route("**/api/telegram/app/page", (route) =>
    route.fulfill({ json: { page: asked(route).page === "P2" ? small() : withMedia(items, can) } }),
  );
  await page.route("**/api/telegram/app/media/key", (route) =>
    route.fulfill({ json: { key: "K1", for_s: 3600 } }),
  );
  const fetched: string[] = [];
  await page.route("**/api/telegram/app/media/file/**", (route) => {
    fetched.push(new URL(route.request().url()).pathname + new URL(route.request().url()).search);
    return route.fulfill({ contentType: "image/png", body: PNG });
  });
  let start: "ok" | "off" = "ok";
  const started: Record<string, unknown>[] = [];
  await page.route("**/api/telegram/app/media/start", (route) => {
    started.push(asked(route));
    return start === "ok"
      ? route.fulfill({ json: { id: `N${started.length}`, url: "https://www.googleapis.com/upload/test/1" } })
      : route.fulfill({
          status: 409,
          json: {
            error: { code: "conflict", message: "Photos and videos aren't set up for this group yet." },
          },
        });
  });
  // The place the file is sent: the line drops once, part of it is there, the rest is sent.
  const cors = { "access-control-allow-origin": "*", "access-control-expose-headers": "Range" };
  const puts: (string | undefined)[] = [];
  let holdPut: (() => void) | null = null;
  await page.route("https://www.googleapis.com/**", async (route) => {
    const req = route.request();
    if (req.method() === "OPTIONS")
      return route.fulfill({
        status: 204,
        headers: { ...cors, "access-control-allow-methods": "PUT", "access-control-allow-headers": "*" },
      });
    const range = req.headers()["content-range"];
    puts.push(range);
    if (puts.length === 1) {
      await new Promise<void>((go) => (holdPut = go));
      return route.abort("connectionreset");
    }
    if (range?.startsWith("bytes */"))
      return route.fulfill({ status: 308, headers: { ...cors, range: "bytes=0-1" } });
    return route.fulfill({ status: 200, headers: cors, json: { id: "DRIVE-1" } });
  });
  const done: Record<string, unknown>[] = [];
  let holdDone: (() => void) | null = null;
  await page.route("**/api/telegram/app/media/done", async (route) => {
    done.push(asked(route));
    await new Promise<void>((go) => (holdDone = go));
    items = [shot("A3", "photo", "Test Ada", true), ...items];
    await route.fulfill({ json: { page: withMedia(items, can) } });
  });
  await page.goto("/api/telegram/app");
  const tiles = page.locator(".shot");
  await expect(tiles).toHaveCount(2);
  await expect(page.getByRole("button", { name: /^Video from Test Ada/ })).toBeVisible();
  expect((await tiles.first().boundingBox())!.width).toBeGreaterThanOrEqual(44);
  await expectNoSideways(page);
  // The small pictures come through the key; a film's is never the film itself.
  await expect.poll(() => fetched).toContain("/api/telegram/app/media/file/K1/A1?small=1");

  // Something that is neither is not sent anywhere.
  const pick = page.getByLabel("Photos or videos to add to Photos");
  await pick.setInputFiles({ name: "Test notes.txt", mimeType: "text/plain", buffer: Buffer.from("x") });
  await expect(page.getByRole("status")).toHaveText("Only photos and videos can be added here.");
  expect(started).toHaveLength(0);

  await pick.setInputFiles({ name: "Test door.png", mimeType: "image/png", buffer: Buffer.from("123456") });
  const line = page.locator(".up");
  await expect(line).toContainText("Test door.png");
  await expect.poll(() => puts.length).toBe(1);
  expect(started).toMatchObject([{ page: "P1", block: "Photos", name: "Test door.png", mime: "image/png" }]);
  holdPut!();
  // The part that arrived is asked for, and only the rest is sent.
  await expect.poll(() => puts, { timeout: 20_000 }).toEqual([undefined, "bytes */6", "bytes 2-5/6"]);
  await expect(line).toContainText("Finishing");
  expect(done).toMatchObject([{ page: "P1", id: "N1", file: "DRIVE-1" }]);
  // Moved to another page while the app is still checking: nothing of it lands there.
  await page.getByRole("button", { name: /Test group/ }).click();
  await page.getByRole("button", { name: /Test picnic/ }).click();
  await expect(page.getByRole("heading", { name: "Test picnic" })).toBeVisible();
  holdDone!();
  await expect(page.locator(".shot")).toHaveCount(0);
  await expect(page.getByText("Photos")).toHaveCount(0);
  // Back where it was added, it is there, and nothing is still being sent.
  await page.getByRole("button", { name: /Test group/ }).click();
  await page.getByRole("button", { name: /Test weekend at the hall/ }).click();
  await expect(tiles).toHaveCount(3);
  await expect(line).toHaveCount(0);

  // When it can't be taken, the line says why and offers another try, or to leave it.
  start = "off";
  // (A long name with no spaces, as phones give: on one line, cut short, never a letter a row.)
  await pick.setInputFiles({
    name: "aaf045b7-d543-4423-8d0c-5f6e7a8b9c0d-test-0123456789.png",
    mimeType: "image/png",
    buffer: Buffer.from("12"),
  });
  await expect(line).toContainText("Photos and videos aren't set up for this group yet.");
  expect((await line.locator(".tx span").first().boundingBox())!.height).toBeLessThan(30);
  expect((await line.locator(".tx span").first().boundingBox())!.width).toBeGreaterThan(200);
  await expectNoSideways(page);
  expect(
    (await line.getByRole("button", { name: "Try again" }).boundingBox())!.height,
  ).toBeGreaterThanOrEqual(44);
  await line.getByRole("button", { name: "Leave it" }).click();
  await expect(line).toHaveCount(0);

  // Large: the photo, then the film; taken off only by whoever may, asked twice.
  const removed: Record<string, unknown>[] = [];
  await page.route("**/api/telegram/app/media/remove", (route) => {
    removed.push(asked(route));
    items = items.filter((i) => i.id !== asked(route).id);
    return route.fulfill({ json: { page: withMedia(items, can) } });
  });
  await tiles.nth(1).click();
  const photo = page.getByRole("dialog", { name: "Photo" });
  await expect(photo).toContainText("2 of 3");
  await expect(photo).toContainText("Test Bela");
  await expect(photo.getByRole("button", { name: "Remove" })).toHaveCount(0);
  await photo.getByRole("button", { name: "Next" }).click();
  const film = page.getByRole("dialog", { name: "Video" });
  await expect(film.locator("video")).toHaveAttribute("src", "/api/telegram/app/media/file/K1/A2");
  await expect(film.getByRole("button", { name: "Next" })).toBeDisabled();
  await film.getByRole("button", { name: "Remove" }).click();
  expect(removed).toHaveLength(0);
  await film.getByRole("button", { name: "Remove" }).click();
  await expect(film).toHaveCount(0);
  await expect(tiles).toHaveCount(2);
  expect(removed).toMatchObject([{ id: "A2" }]);

  // Someone who only looks: the pictures, and no way to add.
  can = false;
  await page.reload();
  await expect(tiles).toHaveCount(2);
  await expect(page.getByRole("button", { name: "Add photos or videos" })).toHaveCount(0);
});

test("photos looked through: by kind, by person and the best of them; several picked at once, marked, and taken off", async ({
  page,
}) => {
  const errors: string[] = [];
  page.on("pageerror", (e) => errors.push(e.message));
  await telegram(page);
  await page.clock.install({ time: NOW });
  type Shot = ReturnType<typeof shot> & { best?: boolean };
  const long = "Test Chandra-with-a-very-long-name-and-no-spaces-at-all";
  let items: Shot[] = [
    { ...shot("A1", "photo", "Test Bela", false), at: at(-2 * HOUR) },
    { ...shot("A2", "video", "Test Ada", true), at: at(-3 * HOUR) },
    { ...shot("A3", "photo", "Test Ada", true), at: at(-30 * HOUR) },
    { ...shot("A4", "photo", long, false), at: at(-31 * HOUR), best: true },
  ];
  const body = () => ({
    ...withMedia(items),
    blocks: [
      { type: "media", key: "Photos", heading: "Photos", can_add: true, items },
      {
        type: "events",
        key: "days",
        heading: "The day",
        tab: "The day",
        items: [{ id: "e1", title: "Test set-up", at: at(-5 * HOUR) }],
      },
    ],
  });
  await page.route("**/api/telegram/app/page", (route) => route.fulfill({ json: { page: body() } }));
  await page.route("**/api/telegram/app/media/key", (route) =>
    route.fulfill({ json: { key: "K1", for_s: 3600 } }),
  );
  await page.route("**/api/telegram/app/media/file/**", (route) =>
    route.fulfill({ contentType: "image/png", body: PNG }),
  );
  const marked: { ids: string[]; on: boolean }[] = [];
  let lose = 1;
  await page.route("**/api/telegram/app/media/best", (route) => {
    // The first try is lost: the mark comes off again and it is said.
    if (lose-- > 0) return route.abort();
    const m = route.request().postDataJSON() as { ids: string[]; on: boolean };
    marked.push({ ids: m.ids, on: m.on });
    items = items.map((i) => (m.ids.includes(i.id) ? { ...i, best: m.on } : i));
    return route.fulfill({ json: { page: body() } });
  });
  const removed: string[] = [];
  await page.route("**/api/telegram/app/media/remove", (route) => {
    const id = (route.request().postDataJSON() as { id: string }).id;
    removed.push(id);
    items = items.filter((i) => i.id !== id);
    return route.fulfill({ json: { page: body() } });
  });
  await page.goto("/api/telegram/app");
  await page.locator(".tile", { hasText: "Photos" }).click();
  const card = page.locator(".card.media");
  const shots = card.locator(".shot");
  // Together by the day they were added; what was on then, where the page's dated things say.
  await expect(card.locator(".libg b")).toHaveCount(2);
  await expect(card.locator(".libg b").first()).toContainText("Test set-up · ");
  await expect(card.locator(".libg b").nth(1)).not.toContainText("Test set-up");
  await expect(shots).toHaveCount(4);
  await expect(card.locator(".shot .bestm")).toHaveCount(1);
  // Which of them.
  const chip = (name: string) => card.getByRole("button", { name, exact: true });
  for (const n of ["All", "Best of", "Photos", "Videos", "By person"])
    expect((await chip(n).boundingBox())!.height).toBeGreaterThanOrEqual(44);
  await chip("Videos").click();
  await expect(shots).toHaveCount(1);
  await chip("Photos").click();
  await expect(shots).toHaveCount(3);
  await chip("Best of").click();
  await expect(shots).toHaveCount(1);
  await chip("By person").click();
  await expect(shots).toHaveCount(1);
  await chip("Test Ada").click();
  await expect(shots).toHaveCount(2);
  await chip(long).scrollIntoViewIfNeeded();
  await expectNoSideways(page);
  // One of them large moves among the ones shown, not all of them.
  await shots.first().click();
  await expect(page.getByRole("dialog")).toContainText("1 of 2");
  await page.getByRole("button", { name: "Close" }).click();
  await chip("All").click();

  // Picking: a tap picks instead of opening; a whole group at once; the way out of the views is put away.
  await card.getByRole("button", { name: "Select", exact: true }).click();
  const bar = page.getByRole("toolbar", { name: "With the ones selected" });
  await expect(bar).toContainText("Tap to select");
  await expect(bar.getByRole("button", { name: "Best of" })).toBeDisabled();
  await expect(allSections(page)).toBeHidden();
  await shots.nth(0).click();
  await expect(page.getByRole("dialog")).toHaveCount(0);
  await expect(shots.nth(0)).toHaveAttribute("aria-pressed", "true");
  await expect(bar).toContainText("1 selected");
  for (const b of await bar.getByRole("button").all()) {
    const box = (await b.boundingBox())!;
    expect(Math.min(box.width, box.height)).toBeGreaterThanOrEqual(44);
  }
  // Someone else's among them: marking is for anyone, taking off is not.
  await expect(bar.getByRole("button", { name: "Remove" })).toBeDisabled();
  await bar.getByRole("button", { name: "Best of" }).click();
  await expect(page.getByRole("status")).toContainText("That didn't save.");
  await expect(card.locator(".shot .bestm")).toHaveCount(1);
  expect(marked).toEqual([]);
  // Again, and it stays; picking is over once something was done.
  await card.getByRole("button", { name: "Select", exact: true }).click();
  await shots.nth(0).click();
  await bar.getByRole("button", { name: "Best of" }).click();
  await expect(card.locator(".shot .bestm")).toHaveCount(2);
  await expect.poll(() => marked).toEqual([{ ids: ["A1"], on: true }]);
  await expect(bar).toHaveCount(0);
  await expect(allSections(page)).toBeVisible();
  // The best ones picked together read "Not best", and that takes the mark off.
  await chip("Best of").click();
  await card.getByRole("button", { name: "Select", exact: true }).click();
  await card.getByRole("button", { name: "Select these" }).first().click();
  await bar.getByRole("button", { name: "Not best" }).click();
  await expect.poll(() => marked.at(-1)).toEqual({ ids: ["A1"], on: false });
  await chip("All").click();

  // Their own, two at once: asked once more, then both go, one request each.
  await chip("By person").click();
  await chip("Test Ada").click();
  await card.getByRole("button", { name: "Select", exact: true }).click();
  await shots.nth(0).click();
  await shots.nth(1).click();
  await bar.getByRole("button", { name: "Remove" }).click();
  expect(removed).toEqual([]);
  await bar.getByRole("button", { name: "Remove 2?" }).click();
  await expect.poll(() => removed.slice().sort()).toEqual(["A2", "A3"]);
  await chip("All").click();
  await expect(shots).toHaveCount(2);
  await expectNoSideways(page);
  expect(errors).toEqual([]);
});

test("a photo whose sending goes silent is not waited on for ever: it is picked up again, and the next one follows", async ({
  page,
}) => {
  await telegram(page);
  await page.clock.install({ time: new Date(NOW) });
  let items: ReturnType<typeof shot>[] = [];
  await page.route("**/api/telegram/app/page", (route) =>
    route.fulfill({ json: { page: withMedia(items) } }),
  );
  await page.route("**/api/telegram/app/media/key", (route) =>
    route.fulfill({ json: { key: "K1", for_s: 3600 } }),
  );
  await page.route("**/api/telegram/app/media/file/**", (route) =>
    route.fulfill({ contentType: "image/png", body: PNG }),
  );
  let n = 0;
  await page.route("**/api/telegram/app/media/start", (route) =>
    route.fulfill({ json: { id: `N${++n}`, url: `https://www.googleapis.com/upload/test/${n}` } }),
  );
  const cors = { "access-control-allow-origin": "*", "access-control-expose-headers": "Range" };
  const puts: string[] = [];
  await page.route("https://www.googleapis.com/**", (route) => {
    const req = route.request();
    if (req.method() === "OPTIONS")
      return route.fulfill({
        status: 204,
        headers: { ...cors, "access-control-allow-methods": "PUT", "access-control-allow-headers": "*" },
      });
    const range = req.headers()["content-range"] ?? "whole";
    puts.push(`${new URL(req.url()).pathname.slice(-1)}:${range}`);
    // The first sending of the first file is never answered, and never closed.
    if (puts.length === 1) return;
    if (range.startsWith("bytes */")) return route.fulfill({ status: 308, headers: cors });
    return route.fulfill({ status: 200, headers: cors, json: { id: `DRIVE-${puts.length}` } });
  });
  await page.route("**/api/telegram/app/media/done", (route) => {
    items = [shot(asked(route).id as string, "photo", "Test Ada", true), ...items];
    return route.fulfill({ json: { page: withMedia(items) } });
  });
  await page.goto("/api/telegram/app");
  await page.getByLabel("Photos or videos to add to Photos").setInputFiles([
    { name: "Test one.png", mimeType: "image/png", buffer: Buffer.from("1234") },
    { name: "Test two.png", mimeType: "image/png", buffer: Buffer.from("5678") },
  ]);
  await expect.poll(() => puts).toEqual(["1:whole"]);
  await expect(page.locator(".up")).toHaveCount(2);
  // Half a minute of nothing: let go, asked how far it got (nowhere), sent again; then the second.
  await page.clock.runFor(31_000);
  await expect.poll(() => puts.slice(0, 2)).toEqual(["1:whole", "1:bytes */4"]);
  await page.clock.runFor(5_000);
  await expect
    .poll(() => puts, { timeout: 20_000 })
    .toEqual(["1:whole", "1:bytes */4", "1:whole", "2:whole"]);
  await expect(page.locator(".shot")).toHaveCount(2);
  await expect(page.locator(".up")).toHaveCount(0);
});

test("the tiles: two across, every name whole, a link out in the top, a list near its day moved up and opened large", async ({
  page,
}) => {
  const errors: string[] = [];
  page.on("pageerror", (e) => errors.push(e.message));
  await page.clock.install({ time: NOW });
  await telegram(page);
  let shots: { id: string; kind: string; name: string; by: string; at: string; mine: boolean }[] = [];
  const blocks = (names: string[], rows: { id: string; title: string }[]) => [
    { type: "header", at: at(99.5 * HOUR), place: "Test Hall" },
    { type: "lines", heading: "Plan", items: ["Doors at six", "Bring a dish", "Lights off by ten"] },
    { type: "button", text: "Book a seat", url: "https://example.com/seat" },
    { type: "polls", heading: "Who is coming", tab: names[0], polls: [] },
    { type: "checklist", key: "todo", heading: "To do", tab: names[1], items: [] },
    { type: "list", key: "order", heading: "Order", tab: names[2], rows },
    {
      type: "own",
      key: "needs",
      heading: "Needs",
      tab: names[3],
      add: "Add mine",
      can_add: false,
      people: [],
    },
    { type: "media", key: "shots", heading: "Photos", tab: names[4], can_add: false, items: shots },
    {
      type: "own",
      key: "guests",
      heading: "Who I am bringing",
      add: "Add mine",
      count: true,
      can_add: false,
      people: [
        { name: "Test Ada", items: ["Test Uma", "Test Vik"] },
        { name: "Test Bela", items: ["Test Wim"] },
      ],
    },
  ];
  let names = ["Who's in", "To do", "Order", "Needs", "Photos"];
  let rows = [
    { id: "a", title: "Test soup" },
    { id: "b", title: "Test rice" },
  ];
  let reminders: unknown = undefined;
  await page.route("**/api/telegram/app/page", (route) =>
    route.fulfill({
      json: {
        page: {
          id: "p1",
          title: "Test weekend",
          group: "Test group",
          updated_at: at(0),
          reminders,
          blocks: blocks(names, rows),
        },
      },
    }),
  );
  await page.goto("/api/telegram/app");
  const tiles = page.locator(".tile");
  // More views than the five that may be named: a part with a heading is one by itself.
  // The ones with nothing in them yet come last.
  const filled = ["Plan", "Order", "Who I am bringing"];
  await expect(tiles.locator(".k")).toHaveText([...filled, ...names.filter((n) => !filled.includes(n))]);
  const look = () =>
    tiles.evaluateAll((all) =>
      all.map((t) => {
        const words = t.querySelector(".k")!;
        const box = t.getBoundingClientRect();
        return {
          name: words.textContent,
          cut: words.scrollWidth > words.clientWidth + 1 || words.getBoundingClientRect().width < 4,
          w: box.width,
          h: box.height,
          left: box.left,
          right: box.right,
          top: box.top,
        };
      }),
    );
  let seen = await look();
  for (const t of seen) {
    expect(t.cut, t.name!).toBe(false);
    expect(t.w).toBeGreaterThanOrEqual(150);
    expect(t.h).toBeGreaterThanOrEqual(44);
    expect(t.left).toBeGreaterThanOrEqual(0);
    expect(t.right).toBeLessThanOrEqual(390);
  }
  // Two across; three with something in them leave an odd one out, so the first takes the whole width.
  expect(seen[0]!.w).toBeGreaterThan(300);
  expect(seen[1]!.top).toBe(seen[2]!.top);
  expect(seen[1]!.top).toBeGreaterThan(seen[0]!.top);
  expect(seen[3]!.top).toBe(seen[4]!.top);
  // What each holds, in a few words; an empty one says so.
  const tile = (name: string) => page.locator(".tile", { hasText: name });
  await expect(tile("Plan")).toContainText("Doors at six");
  await expect(tile("Plan")).toContainText("+1 more");
  await expect(tile("Order")).toContainText("2 rows");
  await expect(tile("Order")).toContainText("From Test soup to Test rice");
  await expect(tile("Who I am bringing")).toContainText("3 in all");
  await expect(tile("Who I am bringing")).toContainText("From Test Ada, Test Bela");
  await expect(tile("Needs")).toContainText("Empty");
  await expect(tile("Photos")).toContainText("Empty");
  await expect(page.locator(".tile.due")).toHaveCount(0);
  // The link out is pressed, not read: it is in the top, not a tile and not under them.
  const seat = page.locator(".hero").getByRole("button", { name: "Book a seat" });
  await expect(seat).toBeVisible();
  await seat.click();
  expect(await page.evaluate(() => (window as unknown as { __tg: { links: string[] } }).__tg.links)).toEqual([
    "https://example.com/seat",
  ]);
  await expect(page.locator(".pane").getByRole("button", { name: "Book a seat" })).toHaveCount(0);
  await expectNoSideways(page);

  // A list with rows opens large straight from its tile; closed, it is its view.
  await tile("Order").click();
  await expect(page.locator(".bigview .row")).toHaveCount(2);
  await page.getByRole("button", { name: "Close" }).click();
  await expect(page.locator(".bigview")).toHaveCount(0);
  await expect(page.getByText("Test soup")).toBeVisible();
  // While something is being typed the way back is put away, and comes back after.
  await page.evaluate(() => document.querySelector("main")!.classList.add("typing"));
  await expect(allSections(page)).toBeHidden();
  await page.evaluate(() => document.querySelector("main")!.classList.remove("typing"));
  const home = await allSections(page).boundingBox();
  expect(home!.height).toBeGreaterThanOrEqual(44);
  await allSections(page).click();
  await expect(tiles).toHaveCount(7);

  // Within three days of the page's day the list comes first; with settings to open, the
  // link shares the top with the way to them.
  reminders = { items: ["m60"], can_set: true };
  await page.clock.fastForward(40 * HOUR);
  await page.evaluate(() => document.dispatchEvent(new Event("visibilitychange")));
  await expect(tiles.locator(".k").first()).toHaveText("Order");
  await expect(page.locator(".hero .acts").getByRole("button", { name: "Settings" })).toBeVisible();
  await expect(page.locator(".hero .acts").getByRole("button", { name: "Book a seat" })).toBeVisible();
  await expectNoSideways(page);

  // What was added, by its kind.
  const shot = (id: string, kind: string) => ({ id, kind, name: id, by: "Test Ada", at: at(0), mine: false });
  shots = [shot("s1", "photo"), shot("s2", "photo"), shot("s3", "video")];
  await page.evaluate(() => document.dispatchEvent(new Event("visibilitychange")));
  await expect(tile("Photos")).toContainText("2 photos · 1 video");
  shots = [];

  // A view that is open when its part is taken off the page: the tiles again, nothing broken.
  await openView(page, "Needs");
  await expect(allSections(page)).toBeVisible();
  names = ["Who's in", "To do", "Order", "Gone by another name", "Photos"];
  await page.evaluate(() => document.dispatchEvent(new Event("visibilitychange")));
  await expect(tiles.locator(".k")).toContainText(["Gone by another name"]);
  await expect(allSections(page)).toHaveCount(0);
  expect(await page.evaluate(() => (window as unknown as { __tg: { shown: boolean } }).__tg.shown)).toBe(
    false,
  );

  // Long names stay whole (on more lines), and an empty list opens as its view, not large.
  names = [
    "Everyone who is coming",
    "Things to do before",
    "The order of the day",
    "What the hall needs",
    "Averyveryverylongwordwithnospacesatall",
  ];
  rows = [];
  await page.reload();
  await expect(tiles).toHaveCount(7);
  seen = await look();
  for (const t of seen) {
    expect(t.cut, t.name!).toBe(false);
    expect(t.left).toBeGreaterThanOrEqual(0);
    expect(t.right).toBeLessThanOrEqual(390);
  }
  await expectNoSideways(page);
  await tile("The order of the day").click();
  await expect(page.locator(".bigview")).toHaveCount(0);
  await expect(allSections(page)).toBeVisible();
  await expectNoSideways(page);
  expect(errors).toEqual([]);
});

test("a row's steps: a line of marks, one to a line when opened, typed in the row's form, and followed on the large view", async ({
  page,
}) => {
  const errors: string[] = [];
  page.on("pageerror", (e) => errors.push(e.message));
  await telegram(page);
  type Step = { name: string; note?: string };
  let steps: Step[] = [
    { name: "Start" },
    { name: "Middle" },
    { name: "Middle" },
    { name: "Close", note: "everyone joins in" },
    { name: "Averyveryverylongstepname" },
  ];
  const body = () => ({
    page: {
      id: "p1",
      title: "Test fair",
      group: "Test group",
      updated_at: at(0),
      blocks: [
        {
          type: "list",
          key: "order",
          heading: "Order",
          can_edit: true,
          undo: null,
          rows: [
            { id: "a", title: "Test welcome", tag: "10m", steps },
            {
              id: "b",
              title: "Test games",
              parts: [{ title: "Test race", steps: [{ name: "Line up" }, { name: "Line up" }] }],
            },
            { id: "c", title: "Test lunch" },
          ],
        },
      ],
    },
  });
  await page.route("**/api/telegram/app/page", (route) => route.fulfill({ json: body() }));
  const sent: { edit: { kind: string; row: { id: string; steps?: Step[]; tag?: string } } }[] = [];
  await page.route("**/api/telegram/app/edit", async (route) => {
    const got = route.request().postDataJSON() as (typeof sent)[number];
    sent.push(got);
    steps = got.edit.row.steps ?? [];
    await route.fulfill({ json: body() });
  });
  await page.goto("/api/telegram/app");
  const row = page.locator(".row", { hasText: "Test welcome" });
  // In order, the same one twice running as one mark with how many; a row with none has no line.
  const marks = row.locator(".steps .step");
  await expect(marks).toHaveText([
    "Start",
    "Middle×2",
    "Closeeveryone joins in",
    "Averyveryverylongstepname",
  ]);
  await expect(page.locator(".row", { hasText: "Test lunch" }).locator(".steps")).toHaveCount(0);
  await expect(page.locator(".row", { hasText: "Test games" }).locator(".part .step")).toHaveText([
    "Line up×2",
  ]);
  // The same name has the same colour wherever it is.
  const cls = await marks.nth(1).getAttribute("class");
  expect(cls).toMatch(/k\d/);
  await expectNoSideways(page);
  // Opened: every step on a line of its own; closed again.
  await row.getByRole("button", { name: /^Steps: Start, Middle, Middle, Close/ }).click();
  await expect(row.locator(".steps.open .step")).toHaveCount(5);
  await expectNoSideways(page);
  await row.getByRole("button", { name: "Close the steps" }).click();
  await expect(row.locator(".steps.open")).toHaveCount(0);
  // The line is a button big enough for a thumb, even when its marks are one short line.
  const games = page.locator(".row", { hasText: "Test games" });
  const opener = games.getByRole("button", { name: /^Steps: Line up/ });
  expect((await opener.boundingBox())!.height).toBeGreaterThanOrEqual(44);
  // A part's steps open on their own: the part's, not the row's.
  await opener.click();
  await expect(games.locator(".part .steps.open .step")).toHaveCount(2);
  await expect(row.locator(".steps.open")).toHaveCount(0);
  await games.getByRole("button", { name: "Close the steps" }).click();
  await expect(games.locator(".steps.open")).toHaveCount(0);
  // In the compact view they are put away.
  await page.getByRole("button", { name: "Compact" }).click();
  await expect(row.locator(".steps")).toBeHidden();
  await page.getByRole("button", { name: "Compact" }).click();

  // The row's form shows them a line each, and what is typed is what is sent: the note after
  // " - ", empty lines dropped, the row's other words as they were.
  await row.getByRole("button", { name: "Edit" }).click();
  const box = page.getByLabel(/^Steps, one per line/);
  await expect(box).toHaveValue(
    "Start\nMiddle\nMiddle\nClose - everyone joins in\nAveryveryverylongstepname",
  );
  await box.fill("Start\n\n  Middle - twice as fast  \nClose - with - dashes\n");
  await page.getByRole("button", { name: "Save" }).click();
  await expect.poll(() => sent.length).toBe(1);
  expect(sent[0]!.edit.kind).toBe("set");
  expect(sent[0]!.edit.row.tag).toBe("10m");
  expect(sent[0]!.edit.row.steps).toEqual([
    { name: "Start" },
    { name: "Middle", note: "twice as fast" },
    { name: "Close", note: "with - dashes" },
  ]);
  await expect(marks).toHaveText(["Start", "Middletwice as fast", "Closewith - dashes"]);
  // Emptied: the row goes back to having none.
  await row.getByRole("button", { name: "Edit" }).click();
  await page.getByLabel(/^Steps, one per line/).fill("");
  await page.getByRole("button", { name: "Save" }).click();
  await expect.poll(() => sent.length).toBe(2);
  expect(sent[1]!.edit.row.steps).toBeUndefined();
  await expect(row.locator(".steps")).toHaveCount(0);

  // The large view: a line of marks on each row; the row that is on has them one to a line,
  // and a tap on one says where it has got to (the ones before it step back). A tap on a
  // step is not a tap on the row.
  steps = [{ name: "Start" }, { name: "Middle" }, { name: "Close" }];
  await page.evaluate(() => document.dispatchEvent(new Event("visibilitychange")));
  await expect(marks).toHaveCount(3);
  await page.getByRole("button", { name: "Big view" }).click();
  const bigRow = page.locator(".bigview .row", { hasText: "Test welcome" });
  await expect(bigRow.locator(".steps.open")).toHaveCount(0);
  await bigRow.locator(".steps").click();
  await expect(bigRow).toHaveClass(/now/);
  const play = bigRow.locator(".steps.open .step");
  await expect(play).toHaveCount(3);
  const size = (await play.nth(1).boundingBox())!;
  expect(size.height).toBeGreaterThanOrEqual(44);
  await play.nth(1).click();
  await expect(bigRow).toHaveClass(/now/);
  await expect(play.nth(1)).toHaveAttribute("aria-pressed", "true");
  await expect(play.nth(0)).toHaveClass(/gone/);
  // Still so after the page is read again; another row tapped starts afresh.
  await page.evaluate(() => document.dispatchEvent(new Event("visibilitychange")));
  await expect(play.nth(1)).toHaveAttribute("aria-pressed", "true");
  await page.locator(".bigview .row", { hasText: "Test lunch" }).click();
  await bigRow.click();
  await expect(play.nth(1)).toHaveAttribute("aria-pressed", "false");
  await expectNoSideways(page);
  expect(errors).toEqual([]);
});

test("reminders: shown on the first view, taken off and added by those who may, as many as they like", async ({
  page,
}) => {
  const errors: string[] = [];
  page.on("pageerror", (e) => errors.push(e.message));
  await page.clock.install({ time: NOW });
  await telegram(page);
  let items = ["m60", "d1@23:00"];
  let canSet = true;
  const sent: { item: string; on: boolean }[] = [];
  const body = () => ({
    page: {
      id: "p1",
      title: "Test weekend at the hall",
      group: "Test group",
      updated_at: at(sent.length),
      reminders: { items, can_set: canSet },
      blocks: [
        { type: "header", at: at(100 * HOUR), place: "Test Hall" },
        { type: "lines", heading: "Plan", items: ["Doors at six"] },
      ],
    },
  });
  await page.route("**/api/telegram/app/page", (route) => route.fulfill({ json: body() }));
  let fail = 1;
  await page.route("**/api/telegram/app/mark", async (route) => {
    const m = route.request().postDataJSON() as { block: string; item: string; on: boolean };
    expect(m.block).toBe("#remind");
    // The first try is lost on the way: it is sent again by itself, the same change.
    if (fail-- > 0) return route.abort();
    sent.push({ item: m.item, on: m.on });
    items = m.on ? [...items.filter((r) => r !== m.item), m.item] : items.filter((r) => r !== m.item);
    await route.fulfill({ json: body() });
  });
  await page.goto("/api/telegram/app");

  // They are kept away from what is read and ticked: in the page's settings.
  const settings = page.getByRole("button", { name: "Settings" });
  await expect(page.getByText("Doors at six")).toBeVisible();
  await expect(page.getByText("Reminders")).toHaveCount(0);
  await settings.click();
  await expect(page.getByText("Doors at six")).toHaveCount(0);
  // Soonest last: the one furthest from the moment is first.
  const rows = page.locator(".rem .line");
  await expect(rows).toHaveText(["The day before at 11:00 PM", "1 hour before"]);
  const off = page.getByRole("button", { name: "Take off: 1 hour before" });
  const box = (await off.boundingBox())!;
  expect(box.width).toBeGreaterThanOrEqual(44);
  expect(box.height).toBeGreaterThanOrEqual(44);
  // Taking one off is asked once more; a tap made twice by mistake lands on "Keep".
  await off.click();
  const yes = page.getByRole("button", { name: "Yes, take off: 1 hour before" });
  const keep = page.getByRole("button", { name: "Keep" });
  const kb = (await keep.boundingBox())!;
  expect(kb.x + kb.width).toBeGreaterThan(box.x + box.width / 2);
  expect((await yes.boundingBox())!.height).toBeGreaterThanOrEqual(44);
  await keep.click();
  await expect(rows).toHaveText(["The day before at 11:00 PM", "1 hour before"]);
  expect(sent).toEqual([]);
  await off.dblclick();
  await expect(rows).toHaveText(["The day before at 11:00 PM", "1 hour before"]);
  expect(sent).toEqual([]);
  await off.click();
  await yes.click();
  await expect(rows).toHaveText(["The day before at 11:00 PM"]);
  await expect.poll(() => sent).toEqual([{ item: "m60", on: false }]);

  // Another one, so long before the start.
  await page.getByRole("button", { name: "Add a reminder" }).click();
  const sheet = page.getByRole("dialog", { name: "Add a reminder" });
  await sheet.getByLabel("How long before").fill("3");
  await sheet.getByRole("button", { name: "Add", exact: true }).click();
  await expect(rows).toHaveText(["The day before at 11:00 PM", "3 hours before"]);
  // And one at a time of day; the same one again is not added twice.
  for (const again of [false, true]) {
    await page.getByRole("button", { name: "Add a reminder" }).click();
    await sheet.getByRole("button", { name: "At a time of day" }).click();
    await sheet.getByLabel("Which day").selectOption("2");
    await sheet.getByLabel("Time").fill("09:30");
    await sheet.getByRole("button", { name: "Add", exact: true }).click();
    if (again) await expect(page.getByText("That reminder is already there.")).toBeVisible();
  }
  await expect(rows).toHaveText(["2 days before at 9:30 AM", "The day before at 11:00 PM", "3 hours before"]);
  expect(sent.slice(1)).toEqual([
    { item: "m180", on: true },
    { item: "d2@09:30", on: true },
  ]);
  // Many: every one is there, and nothing runs off the side.
  items = [...items, ...Array.from({ length: 20 }, (_, i) => `m${200 + i}`)];
  await page.reload();
  await settings.click();
  await expect(rows).toHaveCount(23);
  await expectNoSideways(page);
  await page.getByRole("button", { name: "Done" }).click();
  await expect(page.getByText("Doors at six")).toBeVisible();

  // Someone who only reads sees them, with nothing to tap; with none, nothing is shown at all.
  canSet = false;
  items = ["m60"];
  await page.reload();
  await settings.click();
  await expect(rows).toHaveText(["1 hour before"]);
  await expect(page.getByRole("button", { name: /Take off|Add a reminder/ })).toHaveCount(0);
  items = [];
  await page.reload();
  await expect(page.getByText("Doors at six")).toBeVisible();
  await expect(settings).toHaveCount(0);
  expect(errors).toEqual([]);
});

test("each person's own lines: theirs and anyone else's added, changed and taken off from the page, a guest only reads", async ({
  page,
}) => {
  const errors: string[] = [];
  page.on("pageerror", (e) => errors.push(e.message));
  await page.clock.install({ time: NOW });
  await telegram(page);
  type Person = { key?: string; name: string; role: string; items: string[]; mine: boolean };
  let people: Person[] = [
    {
      key: "n:test bela",
      name: "Test Bela",
      role: "Tea stall",
      items: ["Two kettles", "Cups for forty"],
      mine: false,
    },
    {
      name: "Test Chandra-with-a-very-long-name-and-no-spaces-at-all",
      role: "",
      items: ["Test a-very-long-word-with-no-spaces-at-all-that-must-still-wrap-inside-its-row"],
      mine: false,
    },
  ];
  let can = true;
  const sent: { block: string; role: string; items: string[]; to?: { key?: string; name: string } }[] = [];
  const body = () => ({
    page: {
      id: "p1",
      title: "Test weekend at the hall",
      group: "Test group",
      updated_at: at(sent.length),
      blocks: [
        {
          type: "own",
          key: "bring",
          heading: "What I'll bring",
          add: "Add what I'll bring",
          role_hint: "Your stall",
          can_add: can,
          pdf: true,
          ...(can ? { names: ["Test Dipa", "Test Esha"] } : {}),
          people,
        },
      ],
    },
  });
  await page.route("**/api/telegram/app/page", (route) => route.fulfill({ json: body() }));
  let fail = 1;
  await page.route("**/api/telegram/app/own", async (route) => {
    const m = route.request().postDataJSON() as (typeof sent)[number];
    // The first try is lost on the way: it is sent again by itself, the same change.
    if (fail-- > 0) return route.abort();
    sent.push({ block: m.block, role: m.role, items: m.items, ...(m.to ? { to: m.to } : {}) });
    const to = m.to;
    const whose = (p: Person) =>
      to ? (!!to.key && p.key === to.key) || p.name.toLowerCase() === to.name.toLowerCase() : p.mine;
    const was = people.find(whose);
    people = people.filter((p) => !whose(p));
    if (m.items.length)
      people.push(
        to
          ? {
              key: was?.key ?? `n:${to.name.toLowerCase()}`,
              name: was?.name ?? to.name,
              role: m.role,
              items: m.items,
              mine: false,
            }
          : { key: "701", name: "Test Asha", role: m.role, items: m.items, mine: true },
      );
    await route.fulfill({ json: body() });
  });
  await page.goto("/api/telegram/app");

  // A part a person, under their name, each with its own button to change it; nothing off the side.
  const parts = page.locator(".own .ownp");
  await expect(parts).toHaveCount(2);
  await expect(parts.nth(0)).toContainText("Test Bela");
  await expect(parts.nth(0)).toContainText("Tea stall");
  await expect(parts.nth(0).locator("li")).toHaveText(["Two kettles", "Cups for forty"]);
  await expect(page.getByRole("button", { name: /^Edit / })).toHaveCount(2);
  await expectNoSideways(page);

  // Theirs: the block's own words on the button, a word beside the name, one thing on each line.
  await page.getByRole("button", { name: "Add what I'll bring" }).click();
  const sheet = page.getByRole("dialog", { name: "What I'll bring" });
  await sheet.getByRole("button", { name: "Save" }).click();
  await expect(page.getByText("Write at least one line.")).toBeVisible();
  await sheet.getByLabel("Your stall").fill("Cake stall");
  await sheet.getByLabel("Yours, one on each line").fill("Two cakes\n\n  A knife  ");
  await sheet.getByRole("button", { name: "Save" }).click();
  await expect(parts).toHaveCount(3);
  await expect(parts.nth(2).locator("li")).toHaveText(["Two cakes", "A knife"]);
  await expect
    .poll(() => sent)
    .toEqual([{ block: "bring", role: "Cake stall", items: ["Two cakes", "A knife"] }]);
  // Once theirs is there, the button to add is gone and theirs can be changed, with a target to tap.
  await expect(page.getByRole("button", { name: "Add what I'll bring" })).toHaveCount(0);
  const edit = page.getByRole("button", { name: "Edit mine in What I'll bring" });
  const box = (await edit.boundingBox())!;
  expect(box.height).toBeGreaterThanOrEqual(44);
  await edit.click();
  await expect(sheet.getByLabel("Your stall")).toHaveValue("Cake stall");
  await expect(sheet.getByLabel("Yours, one on each line")).toHaveValue("Two cakes\nA knife");
  await sheet.getByLabel("Yours, one on each line").fill("Three cakes");
  await sheet.getByRole("button", { name: "Save" }).click();
  await expect(parts.nth(2).locator("li")).toHaveText(["Three cakes"]);
  // Taken off: back to the button.
  await edit.click();
  // Asked once more before it goes; kept, then taken off.
  await sheet.getByRole("button", { name: "Take mine off" }).click();
  await sheet.getByRole("button", { name: "Keep" }).click();
  await expect(parts).toHaveCount(3);
  await sheet.getByRole("button", { name: "Take mine off" }).click();
  await sheet.getByRole("button", { name: "Take off", exact: true }).click();
  await expect(parts).toHaveCount(2);
  await expect(page.getByRole("button", { name: "Add what I'll bring" })).toBeVisible();
  expect(sent.at(-1)).toEqual({ block: "bring", role: "Cake stall", items: [] });

  // Someone else's: one button on the page, and the sheet says whose (what was written stays);
  // a name picked from the people of the chat or typed, then theirs.
  await expect(page.locator(".own").getByRole("button", { name: /^Add/ })).toHaveCount(1);
  await page.getByRole("button", { name: "Add what I'll bring" }).click();
  await expect(sheet.getByRole("button", { name: "Mine", exact: true })).toHaveAttribute(
    "aria-pressed",
    "true",
  );
  await sheet.getByLabel("Yours, one on each line").fill("A tent");
  await sheet.getByRole("button", { name: "Someone else's" }).click();
  await expect(sheet.getByLabel("Theirs, one on each line")).toHaveValue("A tent");
  await sheet.getByRole("button", { name: "Save" }).click();
  await expect(page.getByText("Write whose it is.")).toBeVisible();
  await sheet.getByLabel("Whose it is").fill("test bela");
  await sheet.getByRole("button", { name: "Save" }).click();
  await expect(page.getByText("Test Bela already has a part here.")).toBeVisible();
  const chip = sheet.getByRole("button", { name: "Test Dipa" });
  expect((await chip.boundingBox())!.height).toBeGreaterThanOrEqual(44);
  await chip.click();
  await expect(sheet.getByLabel("Whose it is")).toHaveValue("Test Dipa");
  await sheet.getByLabel("Your stall").fill("Shade");
  await sheet.getByRole("button", { name: "Save" }).click();
  await expect(parts).toHaveCount(3);
  await expect(parts.nth(2)).toContainText("Test Dipa");
  await expect(parts.nth(2)).toContainText("Shade");
  await expect
    .poll(() => sent.at(-1))
    .toEqual({ block: "bring", role: "Shade", items: ["A tent"], to: { name: "Test Dipa" } });
  // Still no part of their own: their button stays.
  await expect(page.getByRole("button", { name: "Add what I'll bring" })).toBeVisible();
  // Anyone's that is there: opened with what it holds, changed, and taken off after asking.
  await page.getByRole("button", { name: "Edit Test Bela's in What I'll bring" }).click();
  await expect(sheet.getByText("For Test Bela")).toBeVisible();
  await expect(sheet.getByLabel("Theirs, one on each line")).toHaveValue("Two kettles\nCups for forty");
  await sheet.getByLabel("Theirs, one on each line").fill("Three kettles");
  await sheet.getByRole("button", { name: "Save" }).click();
  await expect(page.locator(".own .ownp", { hasText: "Test Bela" }).locator("li")).toHaveText([
    "Three kettles",
  ]);
  await expect
    .poll(() => sent.at(-1))
    .toEqual({
      block: "bring",
      role: "Tea stall",
      items: ["Three kettles"],
      to: { key: "n:test bela", name: "Test Bela" },
    });
  await page.getByRole("button", { name: "Edit Test Dipa's in What I'll bring" }).click();
  await sheet.getByRole("button", { name: "Take it off" }).click();
  await sheet.getByRole("button", { name: "Take off", exact: true }).click();
  await expect(parts).toHaveCount(2);
  await expect.poll(() => sent.at(-1)!.items).toEqual([]);
  expect(sent.at(-1)!.to).toMatchObject({ name: "Test Dipa" });
  await expectNoSideways(page);

  // Everyone's parts together go out as one sheet.
  let asked: unknown = null;
  await page.route("**/api/telegram/app/pdf", (route) => {
    asked = (route.request().postDataJSON() as { block: string }).block;
    return route.fulfill({ json: { url: "https://example.com/file/x", name: "Test weekend.pdf" } });
  });
  await page.getByRole("button", { name: "Everyone's in one PDF" }).click();
  await expect.poll(() => asked).toBe("#lines:");

  // Someone who only reads: the parts, and no button to change them. With nobody's there, it says so.
  can = false;
  await page.reload();
  await expect(parts).toHaveCount(2);
  await expect(page.getByRole("button", { name: /Add what|Add someone|Edit/ })).toHaveCount(0);
  people = [];
  await page.reload();
  await expect(page.getByText("Nothing here yet.")).toBeVisible();
  expect(errors).toEqual([]);
});

test("a picture behind the top of the page is only for looks: the words stay on top, and one that can't be had is left out", async ({
  page,
}) => {
  const errors: string[] = [];
  page.on("pageerror", (e) => errors.push(e.message));
  await page.clock.install({ time: NOW });
  await telegram(page);
  let there = true;
  await page.route("https://pictures.test/**", (route) =>
    there
      ? route.fulfill({
          contentType: "image/svg+xml",
          body: '<svg xmlns="http://www.w3.org/2000/svg" width="80" height="60"><rect width="80" height="60" fill="#ffe14a"/></svg>',
        })
      : route.abort(),
  );
  await page.route("**/api/telegram/app/page", (route) =>
    route.fulfill({
      json: {
        page: {
          id: "p1",
          title: "Test weekend at the hall",
          group: "Test group",
          updated_at: at(0),
          blocks: [
            {
              type: "header",
              at: at(100 * HOUR),
              place: "Test Hall",
              backdrop_url: "https://pictures.test/a.svg",
            },
            { type: "lines", heading: "Plan", items: ["Doors at six"] },
          ],
        },
      },
    }),
  );
  await page.goto("/api/telegram/app");
  const back = page.locator(".hero img.back");
  await expect(back).toHaveCount(1);
  // It fills the top and no more, under a shade, and the title is drawn over both.
  const hero = (await page.locator(".hero").boundingBox())!;
  const pic = (await page.locator(".hero .shade").boundingBox())!;
  expect(Math.round(pic.width)).toBe(Math.round(hero.width));
  expect(Math.round(pic.height)).toBe(Math.round(hero.height));
  const onTop = await page.evaluate(() => {
    const h = document.querySelector(".hero h1")!.getBoundingClientRect();
    const el = document.elementFromPoint(h.left + 10, h.top + h.height / 2);
    return !!el && !!el.closest("h1");
  });
  expect(onTop).toBe(true);
  await expect(page.getByRole("heading", { name: "Test weekend at the hall" })).toBeVisible();
  await expectNoSideways(page);
  // The picture gone from where it was kept: the top is as it is without one.
  there = false;
  await page.reload();
  await expect(page.getByRole("heading", { name: "Test weekend at the hall" })).toBeVisible();
  await expect(back).toHaveCount(0);
  await expect(page.locator(".hero .shade")).toHaveCount(0);
  expect(errors).toEqual([]);
});

test("a picture behind the top chosen from the phone: the linker's alone to set and take off, never landing on another page", async ({
  page,
}) => {
  const errors: string[] = [];
  page.on("pageerror", (e) => errors.push(e.message));
  await page.clock.install({ time: NOW });
  await telegram(page);
  const PNG = Buffer.from(
    "iVBORw0KGgoAAAANSUhEUgAAAAEAAAABCAYAAAAfFcSJAAAADUlEQVR42mP8z8BQDwAEhQGAhKmMIQAAAABJRU5ErkJggg==",
    "base64",
  );
  let kept: string | null = null;
  let can = true;
  let fail = false;
  // An answer held back until the journey lets it go: it says how things stood when it was made.
  let gate: Promise<void> | null = null;
  let open_ = () => {};
  const holdNext = () => (gate = new Promise<void>((r) => (open_ = r)));
  let held = 0;
  const ticked = new Set<string>();
  const sent: (string | null)[] = [];
  const asked: string[] = [];
  const body = (id: string) => ({
    page: {
      id,
      title: id === "p1" ? "Test weekend at the hall" : "Test other day",
      group: "Test group",
      updated_at: at(sent.length),
      others: [
        { id: id === "p1" ? "p2" : "p1", title: id === "p1" ? "Test other day" : "Test weekend", at: null },
      ],
      ...(id === "p1" && kept ? { backdrop: kept } : {}),
      ...(can ? { can_backdrop: true } : {}),
      blocks: [
        { type: "header", at: at(100 * HOUR), place: "Test Hall" },
        { type: "lines", heading: "Plan", items: ["Doors at six"] },
        {
          type: "checklist",
          key: "todo",
          heading: "To do",
          items: ["Test bread"].map((text) => ({
            text,
            done: ticked.has(text),
            by: ticked.has(text) ? "Test Ada" : null,
            at: ticked.has(text) ? at(0) : null,
          })),
        },
      ],
    },
  });
  await page.route("**/api/telegram/app/page", (route) =>
    route.fulfill({ json: body((route.request().postDataJSON() as { page?: string }).page ?? "p1") }),
  );
  await page.route("**/api/telegram/app/mark", (route) => {
    const b = route.request().postDataJSON() as { page?: string; item: string; on: boolean };
    if (b.on) ticked.add(b.item);
    else ticked.delete(b.item);
    return route.fulfill({ json: body(b.page ?? "p1") });
  });
  await page.route("**/api/telegram/app/backdrop/file", (route) => {
    asked.push((route.request().postDataJSON() as { page: string }).page);
    return kept
      ? route.fulfill({
          contentType: "image/svg+xml",
          body: '<svg xmlns="http://www.w3.org/2000/svg" width="80" height="60"><rect width="80" height="60" fill="#ffe14a"/></svg>',
        })
      : route.fulfill({ status: 404, body: "" });
  });
  await page.route("**/api/telegram/app/backdrop", async (route) => {
    const b = route.request().postDataJSON() as { page: string; data: string | null };
    if (fail) return route.abort();
    sent.push(b.data);
    kept = b.data === null ? null : `v${sent.length}`;
    const answer = body(b.page);
    if (gate) {
      const wait = gate;
      gate = null;
      held++;
      await wait;
    }
    await route.fulfill({ json: answer });
  });
  await page.goto("/api/telegram/app");
  const back = page.locator(".hero img.back");
  // It is in the page's settings, opened from the top.
  const settings = page.getByRole("button", { name: "Settings" });
  const done = page.getByRole("button", { name: "Done" });
  const open = {
    click: async () => {
      if (await settings.count()) await settings.click();
      await page.getByRole("button", { name: "Picture behind the top" }).click();
    },
  };
  const sheet = page.getByRole("dialog", { name: "Picture behind the top" });
  const file = sheet.locator('input[type="file"]');
  await expect(back).toHaveCount(0);
  // Its button is a full tap target and sits clear of the title.
  const box = (await settings.boundingBox())!;
  expect(box.width).toBeGreaterThanOrEqual(44);
  expect(box.height).toBeGreaterThanOrEqual(44);
  const h1 = (await page.locator(".hero h1").boundingBox())!;
  expect(box.y).toBeGreaterThanOrEqual(h1.y + h1.height);

  // Something that isn't a picture: said, nothing sent.
  await open.click();
  await expect(sheet.getByRole("button", { name: "Take it off" })).toHaveCount(0);
  await file.setInputFiles({
    name: "notes.png",
    mimeType: "image/png",
    buffer: Buffer.from("not a picture"),
  });
  await expect(page.getByText("That picture couldn't be read.")).toBeVisible();
  expect(sent).toEqual([]);

  // The connection drops while it is sent: said, the sheet stays, the top as it was.
  fail = true;
  await file.setInputFiles({ name: "poster.png", mimeType: "image/png", buffer: PNG });
  await expect(page.getByText("That didn't save. Check your connection.")).toBeVisible();
  await expect(sheet).toBeVisible();
  await expect(back).toHaveCount(0);

  // Chosen again: made a small JPEG on the phone, kept, and drawn behind the top.
  fail = false;
  await file.setInputFiles({ name: "poster.png", mimeType: "image/png", buffer: PNG });
  await expect(sheet).toHaveCount(0);
  await expect(back).toHaveCount(1);
  expect(sent).toHaveLength(1);
  expect(sent[0]!.startsWith("/9j/")).toBe(true);
  await expect(page.locator(".hero .shade")).toBeVisible();
  await expect(page.getByRole("heading", { name: "Test weekend at the hall" })).toBeVisible();
  await expectNoSideways(page);

  // Another is chosen and, while it is still on its way, another page opened: nothing of it lands there.
  await open.click();
  await expect(sheet.getByRole("button", { name: "Choose another picture" })).toBeVisible();
  holdNext();
  await file.setInputFiles({ name: "poster.png", mimeType: "image/png", buffer: PNG });
  await expect(sheet.getByRole("button", { name: "Saving…" })).toBeVisible();
  // A second choice while the first is being sent does nothing.
  await file.setInputFiles({ name: "poster.png", mimeType: "image/png", buffer: PNG });
  await expect.poll(() => held).toBe(1);
  await page.evaluate(() => (window as unknown as { __tg: { back: () => void } }).__tg.back());
  await page.getByRole("button", { name: /Test group/ }).click();
  await page.getByRole("button", { name: /Test other day/ }).click();
  await expect(page.getByRole("heading", { name: "Test other day" })).toBeVisible();
  expect(sent).toHaveLength(2);
  open_();
  await page.clock.runFor(1000);
  await expect(page.getByRole("heading", { name: "Test other day" })).toBeVisible();
  await expect(back).toHaveCount(0);
  expect(asked.every((p) => p === "p1")).toBe(true);

  // Back on its own page it is there.
  await page.getByRole("button", { name: /Test group/ }).click();
  await page.getByRole("button", { name: /Test weekend/ }).click();
  await expect(back).toHaveCount(1);

  // Another is chosen, and while its answer is still on its way something is ticked on the same
  // page and saved: the late answer, made before the tick, is not drawn over it.
  await open.click();
  holdNext();
  await file.setInputFiles({ name: "poster.png", mimeType: "image/png", buffer: PNG });
  await expect.poll(() => held).toBe(2);
  await page.evaluate(() => (window as unknown as { __tg: { back: () => void } }).__tg.back());
  await expect(sheet).toHaveCount(0);
  await done.click();
  const bread = page.getByRole("button", { name: /Test bread/ });
  await bread.click();
  await expect(bread).toHaveAttribute("aria-pressed", "true");
  await expect(bread).toContainText("Test Ada");
  open_();
  await page.clock.runFor(4000);
  await expect(bread).toHaveAttribute("aria-pressed", "true");
  await expect(bread).toContainText("Test Ada");
  await expect(back).toHaveCount(1);

  // Taken off, the top is plain again.
  await open.click();
  await sheet.getByRole("button", { name: "Take it off" }).click();
  await expect(sheet).toHaveCount(0);
  await expect(back).toHaveCount(0);
  expect(sent).toHaveLength(4);
  expect(sent[3]).toBeNull();

  // Someone else in the group: the picture, and no way to change it.
  kept = "v9";
  can = false;
  await page.reload();
  await expect(back).toHaveCount(1);
  await expect(settings).toHaveCount(0);
  expect(errors).toEqual([]);
});

test("things to do: a thing added from the page, not twice, taken off by who added it, and no Add for a reader", async ({
  page,
}) => {
  const errors: string[] = [];
  page.on("pageerror", (e) => errors.push(e.message));
  await page.clock.install({ time: NOW });
  await telegram(page);
  const long = "Test a-very-long-word-with-no-spaces-at-all-that-must-still-wrap-inside-its-row-and-sheet";
  const written = ["Test bread"];
  let added: { text: string; mine: boolean }[] = [{ text: "Test chairs", mine: false }];
  const done = new Set<string>();
  let can = true;
  let fail = false;
  const sent: { text: string; on: boolean }[] = [];
  const body = () => ({
    page: {
      id: "p1",
      title: "Test weekend at the hall",
      group: "Test group",
      updated_at: at(sent.length),
      blocks: [
        {
          type: "checklist",
          key: "todo",
          heading: "To do",
          can_remind: false,
          can_add: can,
          items: [
            ...written.map((text) => ({ text })),
            ...added.map((a) => ({
              text: a.text,
              added_by: a.mine ? "Test Ada" : "Test Bela",
              can_remove: a.mine && can,
            })),
          ].map((i) => ({
            ...i,
            done: done.has(i.text),
            by: done.has(i.text) ? "Test Ada" : null,
            at: done.has(i.text) ? at(0) : null,
            reminders: [],
          })),
        },
      ],
    },
  });
  await page.route("**/api/telegram/app/page", (route) => route.fulfill({ json: body() }));
  await page.route("**/api/telegram/app/mark", (route) => {
    const b = route.request().postDataJSON() as { item: string; on: boolean };
    if (b.on) done.add(b.item);
    else done.delete(b.item);
    return route.fulfill({ json: body() });
  });
  await page.route("**/api/telegram/app/todo", (route) => {
    const b = route.request().postDataJSON() as { block: string; text: string; on: boolean };
    if (fail) return route.abort();
    sent.push({ text: b.text, on: b.on });
    if (b.on) added.push({ text: b.text, mine: true });
    else added = added.filter((a) => a.text !== b.text);
    return route.fulfill({ json: body() });
  });
  await page.goto("/api/telegram/app");
  const open = page.getByRole("button", { name: "Add to To do" });
  const sheet = page.getByRole("dialog", { name: "Add to To do" });
  const what = sheet.getByRole("textbox", { name: "What needs doing" });
  const row = (text: string | RegExp) => page.locator("main li").filter({ hasText: text });
  await expect(row("Test chairs")).toHaveCount(1);
  expect((await open.boundingBox())!.height).toBeGreaterThanOrEqual(44);

  // Nothing written, and something already on the list in other letters: said, nothing sent.
  await open.click();
  await expect(sheet.getByRole("button", { name: /Take off/ })).toHaveCount(0);
  await sheet.getByRole("button", { name: "Add", exact: true }).click();
  await expect(page.getByText("Write what needs doing.")).toBeVisible();
  await what.fill("test BREAD");
  await sheet.getByRole("button", { name: "Add", exact: true }).click();
  await expect(page.getByText("That is already on the list.")).toBeVisible();
  expect(sent).toEqual([]);

  // Added with Enter: on the list at once, after what was there, and ticked like any other.
  await what.fill("  Test   lamps ");
  await what.press("Enter");
  await expect(sheet).toHaveCount(0);
  await expect(row("Test lamps")).toHaveCount(1);
  expect(sent).toEqual([{ text: "Test lamps", on: true }]);
  await expect(page.locator("main li").last()).toContainText("Test lamps");
  await page.getByRole("button", { name: /^(?!Change).*Test lamps/ }).click();
  await expect(page.getByRole("button", { name: /^(?!Change).*Test lamps/ })).toHaveAttribute(
    "aria-pressed",
    "true",
  );

  // A very long word: it wraps in its row and in the sheet, nothing runs off the side.
  await open.click();
  await what.fill(long.slice(0, 100));
  await sheet.getByRole("button", { name: "Add", exact: true }).click();
  await expect(row(/a-very-long-word/)).toHaveCount(1);
  await expectNoSideways(page);
  await open.click();
  await expectNoSideways(page);
  const shut = () => page.evaluate(() => (window as unknown as { __tg: { back: () => void } }).__tg.back());
  await shut();
  // Each thing has its own sheet; only what they added themselves is theirs to take off.
  const item = page.getByRole("dialog", { name: "Thing to do" });
  await page.getByRole("button", { name: "Change: Test chairs" }).click();
  await expect(item.getByRole("textbox", { name: "What needs doing" })).toHaveValue("Test chairs");
  await expect(item.getByRole("button", { name: "Take it off the list" })).toHaveCount(0);
  await shut();

  // The connection drops while one is taken off: said, with a way to try again; tried again
  // once it is back, the change is sent once more and the thing is off.
  fail = true;
  await page.getByRole("button", { name: "Change: Test lamps" }).click();
  // Asked once more; kept, it stays.
  await item.getByRole("button", { name: "Take it off the list" }).click();
  await item.getByRole("button", { name: "Keep" }).click();
  await expect(item.getByRole("button", { name: /Yes, take off/ })).toHaveCount(0);
  await item.getByRole("button", { name: "Take it off the list" }).click();
  await item.getByRole("button", { name: "Yes, take off: Test lamps" }).click();
  await expect(page.getByText("That didn't save. Check your connection.")).toBeVisible();
  await expect(page.getByRole("button", { name: "Try again" })).toBeVisible();
  fail = false;
  await page.getByRole("button", { name: "Try again" }).click();
  await expect(row(/a-very-long-word/)).toHaveCount(1);
  await expect(row("Test lamps")).toHaveCount(0);
  expect(sent.filter((x) => !x.on)).toEqual([{ text: "Test lamps", on: false }]);
  await expect(row("Test chairs")).toHaveCount(1);

  // Someone who only reads: the things, and no way to add or take off.
  can = false;
  await page.reload();
  await expect(row("Test chairs")).toHaveCount(1);
  await expect(page.getByRole("button", { name: /Add to To do|Added to To do|Change: / })).toHaveCount(0);
  expect(errors).toEqual([]);
});

test("things to do: a thing's words, who it is for, its day and its place changed from the page, in the order they were made", async ({
  page,
}) => {
  const errors: string[] = [];
  page.on("pageerror", (e) => errors.push(e.message));
  await page.clock.install({ time: NOW });
  await telegram(page);
  const people = [
    { id: "7", name: "Test Ada" },
    { id: "8", name: "Test Bela with a very long name that goes on and on" },
  ];
  type Thing = { text: string; for_id?: string; due?: string };
  let things: Thing[] = [
    { text: "Test bread" },
    { text: "Test milk", due: "2030-01-08" },
    { text: "Test cups" },
  ];
  const sent: Record<string, unknown>[] = [];
  const order: string[] = [];
  const ticked = new Set<string>();
  let gate: Promise<void> | null = null;
  let open_ = () => {};
  const body = () => ({
    page: {
      id: "p1",
      title: "Test weekend at the hall",
      group: "Test group",
      updated_at: at(sent.length),
      blocks: [
        {
          type: "checklist",
          key: "todo",
          heading: "To do",
          can_remind: true,
          can_add: true,
          people,
          items: things.map((t) => ({
            text: t.text,
            done: ticked.has(t.text),
            by: null,
            at: null,
            reminders: [],
            can_remove: false,
            ...(t.for_id ? { for_id: t.for_id, for: people.find((p) => p.id === t.for_id)!.name } : {}),
            ...(t.due ? { due: t.due } : {}),
          })),
        },
      ],
    },
  });
  await page.route("**/api/telegram/app/page", (route) => route.fulfill({ json: body() }));
  await page.route("**/api/telegram/app/mark", (route) => {
    const b = route.request().postDataJSON() as { item: string; on: boolean };
    order.push(`mark:${b.item}`);
    // A thing the app does not have under those words is refused, as the real one does.
    if (!things.some((t) => t.text === b.item)) return route.fulfill({ status: 404, json: {} });
    if (b.on) ticked.add(b.item);
    else ticked.delete(b.item);
    return route.fulfill({ json: body() });
  });
  await page.route("**/api/telegram/app/todo/set", async (route) => {
    const b = route.request().postDataJSON() as {
      text: string;
      to?: string;
      for?: string | null;
      due?: string | null;
      move?: number;
    };
    order.push("set");
    sent.push({ text: b.text, to: b.to, for: b.for, due: b.due, move: b.move });
    const k = things.findIndex((t) => t.text === b.text);
    const t = things[k];
    if (t) {
      if (b.to) t.text = b.to;
      if (b.for !== undefined) t.for_id = b.for ?? undefined;
      if (b.due !== undefined) t.due = b.due ?? undefined;
      const o = b.move ? things[k + b.move] : undefined;
      if (o) {
        things = [...things];
        things[k + b.move!] = t;
        things[k] = o;
      }
    }
    const answer = body();
    if (gate) {
      const wait = gate;
      gate = null;
      await wait;
    }
    await route.fulfill({ json: answer });
  });
  await page.goto("/api/telegram/app");
  const rows = page.locator("main li");
  const item = page.getByRole("dialog", { name: "Thing to do" });
  const what = item.getByRole("textbox", { name: "What needs doing" });
  const save = item.getByRole("button", { name: "Save" });
  // A day that has passed stands out; its button is a full tap target.
  await expect(rows.nth(1)).toContainText("Due Tue, Jan 8");
  await expect(rows.nth(1)).toHaveClass(/late/);
  await expect(rows.nth(0)).not.toHaveClass(/late/);
  const more = page.getByRole("button", { name: "Change: Test bread" });
  const box = (await more.boundingBox())!;
  expect(box.width).toBeGreaterThanOrEqual(44);
  expect(box.height).toBeGreaterThanOrEqual(44);

  // No words, or another thing's words in any letters: said, nothing sent.
  await more.click();
  await what.fill("  ");
  await save.click();
  await expect(page.getByText("Write what needs doing.")).toBeVisible();
  await what.fill("test MILK");
  await save.click();
  await expect(page.getByText("That is already on the list.")).toBeVisible();
  expect(sent).toEqual([]);
  // Saved with nothing changed: nothing sent.
  await what.fill("Test bread");
  await save.click();
  await expect(item).toHaveCount(0);
  expect(sent).toEqual([]);

  // Its words, who it is for and its day, in one change; shown at once under it.
  await more.click();
  await what.fill("Test brown   bread");
  await item.getByLabel("Who it is for").selectOption("8");
  await item.getByLabel("Due").fill("2030-01-12");
  await expectNoSideways(page);
  await save.click();
  await expect(item).toHaveCount(0);
  await expect(rows.nth(0)).toContainText("Test brown bread");
  await expect(rows.nth(0)).toContainText("For Test Bela with a very long name");
  await expect(rows.nth(0)).toContainText("Due Sat, Jan 12");
  await expectNoSideways(page);
  expect(sent).toEqual([{ text: "Test bread", to: "Test brown bread", for: "8", due: "2030-01-12" }]);
  // Nobody again, and no day.
  await page.getByRole("button", { name: "Change: Test brown bread" }).click();
  await expect(item.getByLabel("Who it is for")).toHaveValue("8");
  await item.getByLabel("Who it is for").selectOption("");
  await item.getByLabel("Due").fill("");
  await save.click();
  await expect(rows.nth(0)).not.toContainText("For Test");
  expect(sent[1]).toEqual({ text: "Test brown bread", for: null, due: null });

  // Its place: at the top there is no further up. Moved down twice while the first answer is
  // still on its way: the second goes only after the first is answered, and the sheet stays.
  await page.getByRole("button", { name: "Change: Test brown bread" }).click();
  const up = item.getByRole("button", { name: "Move up" });
  const down = item.getByRole("button", { name: "Move down" });
  await expect(up).toBeDisabled();
  gate = new Promise<void>((r) => (open_ = r));
  await down.click();
  await down.click();
  await expect(down).toBeDisabled();
  await expect(rows).toContainText(["Test milk", "Test cups", "Test brown bread"]);
  expect(sent.slice(2)).toEqual([{ text: "Test brown bread", move: 1 }]);
  open_();
  await expect
    .poll(() => sent.slice(2))
    .toEqual([
      { text: "Test brown bread", move: 1 },
      { text: "Test brown bread", move: 1 },
    ]);
  await expect(rows).toContainText(["Test milk", "Test cups", "Test brown bread"]);
  await expect(item).toBeVisible();
  // And up again from the same sheet, after the page was drawn afresh under it.
  await up.click();
  await expect(rows).toContainText(["Test milk", "Test brown bread", "Test cups"]);
  await expect.poll(() => sent.length).toBe(5);
  expect(things.map((t) => t.text)).toEqual(["Test milk", "Test brown bread", "Test cups"]);
  // New words, and a tick before they are kept: the tick waits its turn behind them, so the
  // app knows the thing by its new words when the tick comes.
  await page.evaluate(() => (window as unknown as { __tg: { back: () => void } }).__tg.back());
  await page.getByRole("button", { name: "Change: Test cups" }).click();
  await what.fill("Test paper cups");
  order.length = 0;
  gate = new Promise<void>((r) => (open_ = r));
  await save.click();
  const cups = page.getByRole("button", { name: /^(?!Change).*Test paper cups/ });
  await cups.click();
  await expect(cups).toHaveAttribute("aria-pressed", "true");
  await expect.poll(() => order).toEqual(["set"]);
  open_();
  await expect.poll(() => order).toEqual(["set", "mark:Test paper cups"]);
  await expect(cups).toHaveAttribute("aria-pressed", "true");
  expect(ticked.has("Test paper cups")).toBe(true);
  // The reminders of a thing are reached from its sheet.
  await page.getByRole("button", { name: "Change: Test brown bread" }).click();
  await item.getByRole("button", { name: "Remind the chat" }).click();
  await expect(page.getByRole("dialog", { name: "Remind the chat" })).toBeVisible();
  expect(errors).toEqual([]);
});

test("dated things: a line through time with the next one counted down, one added from the page with the chat asked, not twice; any of them changed or taken off, each kind with its own look", async ({
  page,
}) => {
  const errors: string[] = [];
  page.on("pageerror", (e) => errors.push(e.message));
  await page.clock.install({ time: NOW });
  await telegram(page);
  type Thing = {
    place_url?: string;
    title: string;
    at: string;
    minutes?: number;
    place?: string;
    id?: string;
    mine?: boolean;
    asked?: boolean;
  };
  let things: Thing[] = [
    { title: "Test tidy-up", at: at(-30 * HOUR), minutes: 60 },
    { title: "Test practice", at: at(26.5 * HOUR), minutes: 120, place: "Test Room" },
    { title: "Test set-up", at: at(98 * HOUR), place: "Test Hall", place_url: "https://maps.test/spot" },
    { title: "Test weekend", at: at(100 * HOUR), place: "Test Hall" },
  ];
  let can = true;
  let fail = false;
  type Sent = { id: string; add?: Record<string, unknown>; set?: Thing; was?: { title: string; at: string } };
  const sent: Sent[] = [];
  const body = () => ({
    page: {
      id: "p1",
      title: "Test weekend at the hall",
      group: "Test group",
      updated_at: at(sent.length),
      blocks: [
        { type: "header", at: at(100 * HOUR), place: "Test Hall & Yard, Test Town" },
        {
          type: "events",
          key: "Coming up",
          heading: "Coming up",
          can_add: can,
          ...(can ? { can_edit: true, titles: ["Test practice", "Test travel"], asks: true } : {}),
          items: [...things]
            .sort((x, y) => Date.parse(x.at) - Date.parse(y.at))
            .map(({ mine, asked, ...t }) => ({
              ...t,
              ...(t.id ? { added_by: "Test Ada", can_remove: !!mine && can } : {}),
              ...(asked ? { answer: { text: "Coming", n: 0, answered: 0 } } : {}),
            })),
        },
      ],
    },
  });
  await page.route("**/api/telegram/app/page", (route) => route.fulfill({ json: body() }));
  await page.route("**/api/telegram/app/event", (route) => {
    const b = route.request().postDataJSON() as Sent & { add?: Thing & { ask?: boolean } };
    if (fail) return route.abort();
    sent.push({
      id: b.id,
      ...(b.add ? { add: b.add } : {}),
      ...(b.set ? { set: b.set } : {}),
      ...(b.was ? { was: b.was } : {}),
    });
    // A thing by its id; one the page was written with, by how it stood.
    const had =
      things.find((t) => t.id === b.id) ??
      (b.was ? things.find((t) => !t.id && t.title === b.was!.title && t.at === b.was!.at) : undefined);
    if (b.add) {
      const { ask, ...rest } = b.add;
      if (!had) things.push({ ...rest, id: b.id, mine: true, asked: !!ask });
    } else if (b.set) {
      if (had) {
        const { mine, asked } = had;
        Object.keys(had).forEach((k) => delete (had as Record<string, unknown>)[k]);
        Object.assign(had, b.set, { id: b.id, mine, asked });
      }
    } else things = things.filter((t) => t !== had);
    return route.fulfill({ json: body() });
  });
  await page.goto("/api/telegram/app");

  // In order of time, each day named once; what is over is dimmed, the next one lit and counted down.
  const rows = page.locator(".plan .line");
  await expect(rows).toHaveCount(4);
  await expect(page.locator(".plan .day")).toHaveCount(3);
  await expect(page.locator(".plan .line.past")).toContainText("Test tidy-up");
  await expect(page.locator(".plan .line.next")).toContainText("Test practice");
  await expect(page.locator(".plan .line.next")).toContainText("In 1 day, 2 h");
  // From when to when, where it has a length; only the start where it has none.
  await expect(page.locator(".plan .line.next small").first()).toHaveText(
    /^\d{1,2}:\d{2}\s?[AP]M – \d{1,2}:\d{2}\s?[AP]M$/i,
  );
  await expect(rows.nth(2).locator("small").first()).toHaveText(/^\d{1,2}:\d{2}\s?[AP]M$/i);
  // Things of one name look alike, and unlike the rest.
  const kind = (n: number) => rows.nth(n).evaluate((r) => /\bk\d\b/.exec(r.className)![0]);
  expect(new Set([await kind(0), await kind(1), await kind(2), await kind(3)]).size).toBe(4);
  await expect(page.locator(".plan .line.next")).toContainText("Test Room");
  await expectNoSideways(page);

  // A place is tapped to open the map: searching for its words, or at the link given for it.
  const links = () => page.evaluate(() => (window as unknown as { __tg: { links: string[] } }).__tg.links);
  const room = page.getByRole("button", { name: "Open in maps: Test Room" });
  expect((await room.boundingBox())!.height).toBeGreaterThanOrEqual(44);
  await room.click();
  await page.getByRole("button", { name: "Open in maps: Test Hall", exact: true }).first().click();
  await page.getByRole("button", { name: "Open in maps: Test Hall & Yard, Test Town" }).click();
  expect(await links()).toEqual([
    "https://www.google.com/maps/search/?api=1&query=Test%20Room",
    "https://maps.test/spot",
    "https://www.google.com/maps/search/?api=1&query=Test%20Hall%20%26%20Yard%2C%20Test%20Town",
  ]);

  // Nothing written, and a moment that has passed: said, nothing sent.
  const open = page.getByRole("button", { name: "Add to Coming up" });
  const sheet = page.getByRole("dialog", { name: "Add to Coming up" });
  expect((await open.boundingBox())!.height).toBeGreaterThanOrEqual(44);
  await open.click();
  await sheet.getByRole("button", { name: "Add", exact: true }).click();
  await expect(page.getByText("Write what it is.")).toBeVisible();
  // A name offered brings the time, the length and the place of the last thing of that name.
  const chip = sheet.getByRole("button", { name: "Test practice" });
  expect((await chip.boundingBox())!.height).toBeGreaterThanOrEqual(44);
  await chip.click();
  await expect(sheet.getByLabel("What it is")).toHaveValue("Test practice");
  const starts = await sheet.getByLabel("Starts").inputValue();
  const plus2 = (v: string) => `${String((Number(v.slice(0, 2)) + 2) % 24).padStart(2, "0")}${v.slice(2)}`;
  await expect(sheet.getByLabel("Ends")).toHaveValue(plus2(starts));
  await expect(sheet.getByLabel("Where", { exact: true })).toHaveValue("Test Room");
  await sheet.getByLabel("Day").fill("2030-01-09");
  await sheet.getByRole("button", { name: "Add", exact: true }).click();
  await expect(page.getByText("That time has passed.")).toBeVisible();
  expect(sent).toEqual([]);
  await expectNoSideways(page);

  // Added, with the chat asked (as it is unless they say not): on the line at once, in its place.
  await sheet.getByLabel("Day").fill("2030-01-13");
  await expect(sheet.getByLabel("Ask in the chat who is coming")).toBeChecked();
  await sheet.getByRole("button", { name: "Add", exact: true }).click();
  await expect(sheet).toHaveCount(0);
  await expect(rows).toHaveCount(5);
  await expect(rows.nth(2)).toContainText("Test practice");
  await expect(rows.nth(2)).toContainText("No answers");
  expect(await kind(2)).toBe(await kind(1));
  expect(sent).toHaveLength(1);
  expect(sent[0]!.add).toMatchObject({ title: "Test practice", minutes: 120, place: "Test Room", ask: true });
  expect(String(sent[0]!.add!.at)).toMatch(/^2030-01-13T\d{2}:\d{2}:00[+-]\d{2}:\d{2}$/);
  // The same thing at the same moment again: said, not sent. (A tap in the same spot right
  // after the one that closed the sheet is a double tap and is dropped: a person takes longer.)
  await page.waitForTimeout(450);
  await open.click();
  await chip.click();
  await sheet.getByLabel("Day").fill("2030-01-13");
  await sheet.getByRole("button", { name: "Add", exact: true }).click();
  await expect(page.getByText("That is already there.")).toBeVisible();
  expect(sent).toHaveLength(1);

  // One with a very long name and the chat not asked; the connection drops as it is sent:
  // said, and sent once more with the same id when tried again.
  const long = "Test a-very-long-word-with-no-spaces-at-all-that-must-still-wrap-in-its-row";
  await sheet.getByLabel("What it is").fill(long);
  await sheet.getByLabel("Ask in the chat who is coming").uncheck();
  fail = true;
  await sheet.getByRole("button", { name: "Add", exact: true }).click();
  await expect(page.getByText("That didn't save. Check your connection.")).toBeVisible();
  // The page tries once more by itself, and that fails too, before the connection is back.
  await expect(page.getByRole("button", { name: "Try again" })).toBeVisible();
  fail = false;
  await page.getByRole("button", { name: "Try again" }).click();
  await expect(rows).toHaveCount(6);
  expect(sent).toHaveLength(2);
  expect(sent[1]!.add).not.toHaveProperty("ask");
  await expectNoSideways(page);

  // Changing them is put away until asked for: "Edit" brings a way to change each.
  await expect(page.getByRole("button", { name: /^Change: / })).toHaveCount(0);
  await page.getByRole("button", { name: "Change Coming up" }).click();
  await expect(page.getByRole("button", { name: /^Change: / })).toHaveCount(6);
  const pen = page.getByRole("button", { name: /^Change: Test set-up/ });
  expect((await pen.boundingBox())!.height).toBeGreaterThanOrEqual(44);
  // One the page was written with: a new name, an end and another place. Named by how it stood.
  const was = things.find((t) => t.title === "Test set-up")!.at;
  await pen.click();
  const edit = page.getByRole("dialog", { name: "Change Test set-up" });
  await expect(edit.getByLabel("What it is")).toHaveValue("Test set-up");
  await expect(edit.getByLabel("Ends")).toHaveValue("");
  await expect(edit.getByRole("button", { name: "No end time" })).toBeHidden();
  await expect(edit.getByLabel("Ask in the chat who is coming")).toHaveCount(0);
  await expectNoSideways(page);
  // Nothing changed: nothing sent.
  await edit.getByRole("button", { name: "Save" }).click();
  await expect(edit).toHaveCount(0);
  expect(sent).toHaveLength(2);
  await pen.click();
  await edit.getByLabel("What it is").fill("Test setting up");
  const from = await edit.getByLabel("Starts").inputValue();
  await edit.getByLabel("Ends").fill(plus2(from));
  await edit.getByLabel("Where", { exact: true }).fill("Test Yard");
  await edit.getByRole("button", { name: "Save" }).click();
  await expect(edit).toHaveCount(0);
  expect(sent[2]).toMatchObject({
    was: { title: "Test set-up", at: was },
    set: { title: "Test setting up", at: was, minutes: 120, place: "Test Yard" },
  });
  await expect(rows.filter({ hasText: "Test setting up" })).toContainText(" – ");
  // The place it had a link for is another place now: the map is searched for the new words.
  await page.getByRole("button", { name: "Open in maps: Test Yard" }).click();
  expect((await links()).at(-1)).toBe("https://www.google.com/maps/search/?api=1&query=Test%20Yard");
  // Changed again: it has its id now. The end taken away, the start moved to another day.
  await page.getByRole("button", { name: /^Change: Test setting up/ }).click();
  const again = page.getByRole("dialog", { name: "Change Test setting up" });
  await again.getByRole("button", { name: "No end time" }).click();
  await expect(again.getByLabel("Ends")).toHaveValue("");
  await again.getByLabel("Day").fill("2030-01-20");
  await again.getByRole("button", { name: "Save" }).click();
  expect(sent[3]!.id).toBe(sent[2]!.id);
  expect(sent[3]).not.toHaveProperty("was");
  expect(sent[3]!.set).not.toHaveProperty("minutes");
  await expect(rows.last()).toContainText("Test setting up");

  // Taken off, asked once more: one added from the page, and one the page was written with.
  await page.getByRole("button", { name: new RegExp(`^Change: ${long}`) }).click();
  const gone = page.getByRole("dialog", { name: `Change ${long}` });
  await expectNoSideways(page);
  await gone.getByRole("button", { name: "Take off", exact: true }).click();
  await gone.getByRole("button", { name: "Keep" }).click();
  await expect(rows).toHaveCount(6);
  await gone.getByRole("button", { name: "Take off", exact: true }).click();
  await gone.getByRole("button", { name: "Take off", exact: true }).click();
  await expect(rows).toHaveCount(5);
  expect(sent[4]).toEqual({ id: sent[1]!.id });
  const tidy = things.find((t) => t.title === "Test tidy-up")!.at;
  await page.getByRole("button", { name: /^Change: Test tidy-up/ }).click();
  const old = page.getByRole("dialog", { name: "Change Test tidy-up" });
  await old.getByRole("button", { name: "Take off", exact: true }).click();
  await old.getByRole("button", { name: "Take off", exact: true }).click();
  await expect(rows).toHaveCount(4);
  expect(sent[5]).toMatchObject({ was: { title: "Test tidy-up", at: tidy } });
  expect(sent[5]).not.toHaveProperty("set");
  await page.getByRole("button", { name: "Done changing Coming up" }).click();
  await expect(page.getByRole("button", { name: /^Change: / })).toHaveCount(0);

  // Someone who only reads: the line, and no way to add or take off.
  can = false;
  await page.reload();
  await expect(rows).toHaveCount(4);
  await expect(page.getByRole("button", { name: /Add to Coming up|Take off|Change/ })).toHaveCount(0);
  expect(errors).toEqual([]);
});

test("plain lines: changed, added and taken off from the page, not twice, kept through a dropped connection, and only read by a reader", async ({
  page,
}) => {
  const errors: string[] = [];
  page.on("pageerror", (e) => errors.push(e.message));
  await telegram(page);
  const long = "Test a-very-long-word-with-no-spaces-at-all-that-must-still-wrap-in-its-row-of-the-card";
  let lines = ["Test bring a jacket", "Test doors open at six", long];
  let can = true;
  let fail = false;
  const sent: { block: string; was?: string; now?: string }[] = [];
  // Each change names its part by its place too, and carries a key of its own.
  const named: { n?: number; key?: string }[] = [];
  const body = () => ({
    page: {
      id: "p1",
      title: "Test weekend at the hall",
      group: "Test group",
      updated_at: new Date(Date.UTC(2030, 0, 1) + sent.length * 1000).toISOString(),
      blocks: [
        {
          type: "lines",
          heading: "Notes",
          items: [...lines],
          pdf: true,
          ...(can ? { can_edit: true, n: 0 } : {}),
        },
        { type: "lines", items: ["Test a line with no heading"], ...(can ? { can_edit: true, n: 1 } : {}) },
      ],
    },
  });
  await page.route("**/api/telegram/app/page", (route) => route.fulfill({ json: body() }));
  await page.route("**/api/telegram/app/line", (route) => {
    const b = route.request().postDataJSON() as {
      block: string;
      was?: string;
      now?: string;
      n?: number;
      key?: string;
    };
    if (fail) return route.abort();
    named.push({ n: b.n, key: b.key });
    sent.push({
      block: b.block,
      ...(b.was !== undefined ? { was: b.was } : {}),
      ...(b.now !== undefined ? { now: b.now } : {}),
    });
    if (b.block === "Notes") {
      if (b.was !== undefined && b.now !== undefined) lines = lines.map((l) => (l === b.was ? b.now! : l));
      else if (b.now !== undefined) lines.push(b.now);
      else lines = lines.filter((l) => l !== b.was);
    }
    return route.fulfill({ json: body() });
  });
  await page.goto("/api/telegram/app");

  const card = page.locator(".card").filter({ hasText: "Notes" });
  const rows = card.locator(".line");
  await expect(rows).toHaveCount(3);
  // Put away until asked for; the card keeps its other button.
  await expect(page.getByRole("button", { name: /^Change: |Add a line/ })).toHaveCount(0);
  await expect(card.getByRole("button", { name: "PDF" })).toBeVisible();
  const edit = card.getByRole("button", { name: "Change Notes" });
  expect((await edit.boundingBox())!.height).toBeGreaterThanOrEqual(44);
  await edit.click();
  await expect(card.getByRole("button", { name: /^Change: / })).toHaveCount(3);
  await expectNoSideways(page);

  // A line changed: shown at once, sent as it stood and as it now reads.
  await card.getByRole("button", { name: "Change: Test doors open at six" }).click();
  const sheet = page.getByRole("dialog", { name: "Change the line" });
  await expect(sheet.getByLabel("The line")).toHaveValue("Test doors open at six");
  // Nothing written, the same words, and words another line already has: said or left, nothing sent.
  await sheet.getByLabel("The line").fill("   ");
  await sheet.getByRole("button", { name: "Save" }).click();
  await expect(page.getByText("Write the line.")).toBeVisible();
  await sheet.getByLabel("The line").fill("Test bring a jacket");
  await sheet.getByRole("button", { name: "Save" }).click();
  await expect(page.getByText("That line is already there.")).toBeVisible();
  expect(sent).toEqual([]);
  await sheet.getByLabel("The line").fill("  Test doors   open at seven ");
  await sheet.getByRole("button", { name: "Save" }).click();
  await expect(sheet).toHaveCount(0);
  await expect(rows.nth(1)).toContainText("Test doors open at seven");
  expect(sent).toEqual([{ block: "Notes", was: "Test doors open at six", now: "Test doors open at seven" }]);

  // One added; the connection drops as it is sent: said, kept, and sent once when tried again.
  await card.getByRole("button", { name: "Add a line" }).click();
  const add = page.getByRole("dialog", { name: "Add a line" });
  await expect(add.getByRole("button", { name: "Take off" })).toHaveCount(0);
  await add.getByLabel("The line").fill("Test parking is at the back");
  fail = true;
  await add.getByRole("button", { name: "Save" }).click();
  await expect(page.getByText("That didn't save. Check your connection.")).toBeVisible();
  // The page tries once more by itself, and that fails too, before the connection is back.
  await expect(page.getByRole("button", { name: "Try again" })).toBeVisible();
  fail = false;
  await page.getByRole("button", { name: "Try again" }).click();
  await expect.poll(() => sent.length).toBe(2);
  expect(sent[1]).toEqual({ block: "Notes", now: "Test parking is at the back" });
  await expect(rows).toHaveCount(4);

  // One taken off, asked once more; the long one keeps to its card.
  await card.getByRole("button", { name: `Change: ${long}` }).click();
  await expectNoSideways(page);
  await sheet.getByRole("button", { name: "Take off", exact: true }).click();
  await sheet.getByRole("button", { name: "Keep" }).click();
  expect(sent).toHaveLength(2);
  await sheet.getByRole("button", { name: "Take off", exact: true }).click();
  await sheet.getByRole("button", { name: "Take off", exact: true }).click();
  await expect(rows).toHaveCount(3);
  expect(sent[2]).toEqual({ block: "Notes", was: long });

  // The lines with no heading have their own way in, and are sent as such.
  await page.getByRole("button", { name: "Change these lines" }).click();
  await page.getByRole("button", { name: "Change: Test a line with no heading" }).click();
  await sheet.getByLabel("The line").fill("Test another line");
  await sheet.getByRole("button", { name: "Save" }).click();
  await expect.poll(() => sent.length).toBe(4);
  expect(sent[3]).toEqual({ block: "", was: "Test a line with no heading", now: "Test another line" });
  expect(named.map((x) => x.n)).toEqual([0, 0, 0, 1]);
  expect(new Set(named.map((x) => x.key)).size).toBe(4);
  expect(named.every((x) => /^[0-9A-Z]{20}$/.test(x.key ?? ""))).toBe(true);

  // Someone who only reads: the lines, and no way to change them.
  can = false;
  await page.reload();
  await expect(rows).toHaveCount(3);
  await expect(page.getByRole("button", { name: /Change|Add a line/ })).toHaveCount(0);
  expect(errors).toEqual([]);
});

test("things to do: a reminder for the chat set on each, as many as they like, taken off again, and none for a reader", async ({
  page,
}) => {
  const errors: string[] = [];
  page.on("pageerror", (e) => errors.push(e.message));
  await page.clock.install({ time: NOW });
  await telegram(page);
  const long = "Test a-very-long-word-with-no-spaces-at-all-that-must-still-wrap-inside-its-row";
  const set: Record<string, string[]> = {
    "Test bread": [],
    "Test milk": [at(30 * HOUR)],
    [long]: [at(50 * HOUR)],
  };
  const done = new Set<string>();
  let can = true;
  const sent: { block: string; item: string; on: boolean }[] = [];
  const body = () => ({
    page: {
      id: "p1",
      title: "Test weekend at the hall",
      group: "Test group",
      updated_at: at(sent.length),
      blocks: [
        {
          type: "checklist",
          key: "todo",
          heading: "To do",
          can_remind: can,
          items: Object.keys(set).map((text) => ({
            text,
            done: done.has(text),
            by: done.has(text) ? "Test Bela" : null,
            at: done.has(text) ? at(0) : null,
            reminders: [...set[text]!].sort((x, y) => Date.parse(x) - Date.parse(y)),
          })),
        },
      ],
    },
  });
  await page.route("**/api/telegram/app/page", (route) => route.fulfill({ json: body() }));
  let fail = 1;
  await page.route("**/api/telegram/app/mark", async (route) => {
    const m = route.request().postDataJSON() as { block: string; item: string; on: boolean };
    // The first try is lost on the way: it is sent again by itself, the same change.
    if (fail-- > 0) return route.abort();
    sent.push({ block: m.block, item: m.item, on: m.on });
    if (m.block === "todo") {
      if (m.on) done.add(m.item);
      else done.delete(m.item);
    } else {
      const bar = m.item.indexOf("|");
      const when = m.item.slice(0, bar);
      const text = m.item.slice(bar + 1);
      set[text] = set[text]!.filter((x) => Date.parse(x) !== Date.parse(when));
      if (m.on) set[text]!.push(when);
    }
    await route.fulfill({ json: body() });
  });
  await page.goto("/api/telegram/app");

  // Each thing still to do has a bell, big enough to tap, beside its tick; what is set shows under it.
  const bread = page.getByRole("button", { name: "Remind the chat of: Test bread" });
  const box = (await bread.boundingBox())!;
  expect(box.width).toBeGreaterThanOrEqual(44);
  expect(box.height).toBeGreaterThanOrEqual(44);
  const rows = page.locator("li.todo");
  await expect(rows).toHaveCount(3);
  await expect(rows.nth(0).locator(".by")).toHaveCount(0);
  await expect(rows.nth(1).locator(".by")).toHaveText(/Jan 11/);
  await expectNoSideways(page);

  // A day and a time of their choosing; the first try is lost and goes again by itself.
  await bread.click();
  const sheet = page.getByRole("dialog", { name: "Remind the chat" });
  await expect(sheet.getByText("Test bread")).toBeVisible();
  await sheet.getByLabel("Day").fill("2030-01-12");
  await sheet.getByLabel("Time").fill("18:30");
  await sheet.getByRole("button", { name: "Add a reminder" }).click();
  await expect(rows.nth(0).locator(".by")).toHaveText(/Jan 12/);
  await expect.poll(() => sent.length).toBe(1);
  expect(sent[0]!.block).toBe("#todo:todo");
  expect(sent[0]!.item).toMatch(/^2030-01-12T18:30[+-]\d{2}:\d{2}\|Test bread$/);
  expect(sent[0]!.on).toBe(true);
  // One more for the same thing; the same one again is not added twice; one gone by is refused.
  const more = page.getByRole("button", { name: "Reminders of: Test bread" });
  for (const [day, time, says] of [
    ["2030-01-11", "09:00", ""],
    ["2030-01-11", "09:00", "That reminder is already there."],
    ["2030-01-09", "09:00", "That time has passed."],
  ] as const) {
    await more.click();
    await sheet.getByLabel("Day").fill(day);
    await sheet.getByLabel("Time").fill(time);
    await sheet.getByRole("button", { name: "Add a reminder" }).click();
    if (says) await expect(page.getByText(says)).toBeVisible();
    if (says === "That time has passed.") await page.mouse.click(195, 20);
    await expect(sheet).toHaveCount(0);
  }
  await expect.poll(() => set["Test bread"]!.length).toBe(2);
  await expect(rows.nth(0).locator(".by")).toHaveText(/Jan 11.*·.*Jan 12/);
  // Taken off from the same sheet.
  await more.click();
  await expect(sheet.locator(".line")).toHaveCount(2);
  await sheet.getByRole("button", { name: /^Take off: .*Jan 11/ }).click();
  await sheet.getByRole("button", { name: /^Yes, take off: .*Jan 11/ }).click();
  await expect(rows.nth(0).locator(".by")).toHaveText(/^[^·]*Jan 12[^·]*$/);
  expect(sent.at(-1)!.on).toBe(false);
  // The long one keeps its bell on the page, and nothing runs off the side.
  await expect(page.getByRole("button", { name: `Reminders of: ${long}` })).toBeInViewport();
  await expectNoSideways(page);

  // Ticked: no bell, and who ticked it shows instead of the reminder.
  await rows
    .nth(1)
    .getByRole("button", { name: /Test milk/ })
    .first()
    .click();
  await expect(page.getByRole("button", { name: /Test milk/ })).toHaveCount(1);
  await expect(page.getByRole("button", { name: /Remind.*Test milk/ })).toHaveCount(0);

  // Someone who only reads sees what is set, with no bell to tap.
  can = false;
  await page.reload();
  await expect(page.getByText(/Jan 12/).first()).toBeVisible();
  await expect(page.getByRole("button", { name: /Remind/ })).toHaveCount(0);
  expect(errors).toEqual([]);
});

test("places the group knows: a name of the group's opens the map where it really is; one added and taken off in Settings, none for a reader", async ({
  page,
}) => {
  const errors: string[] = [];
  page.on("pageerror", (e) => errors.push(e.message));
  await page.clock.install({ time: NOW });
  await telegram(page);
  type Place = { id: string; names: string[]; name: string; address: string; url: string };
  let places: Place[] = [
    { id: "P1", names: ["Asha's"], name: "Test Studio", address: "1 Test Road, Test Town", url: "" },
    {
      id: "P2",
      names: ["Test a-very-long-name-with-no-spaces-at-all-that-must-still-wrap"],
      name: "",
      address: "",
      url: "https://maps.test/long",
    },
  ];
  let can = true;
  let fail = 1;
  const sent: { id: string; set?: Record<string, unknown> }[] = [];
  const find = (words: string) => {
    const p = places.find((x) => x.names.some((n) => n.toLowerCase() === words.toLowerCase()));
    if (!p) return {};
    const full = [p.name, p.address].filter(Boolean).join(", ");
    return { ...(p.url ? { place_url: p.url } : {}), ...(full ? { place_find: full } : {}) };
  };
  const body = () => ({
    page: {
      id: "p1",
      title: "Test weekend at the hall",
      group: "Test group",
      updated_at: at(sent.length),
      places: { items: places, can_set: can },
      blocks: [
        { type: "header", at: at(100 * HOUR), place: "Asha's", ...find("Asha's") },
        {
          type: "events",
          key: "Coming up",
          heading: "Coming up",
          can_add: false,
          items: [{ title: "Test practice", at: at(26 * HOUR), place: "The yard", ...find("The yard") }],
        },
      ],
    },
  });
  await page.route("**/api/telegram/app/page", (route) => route.fulfill({ json: body() }));
  await page.route("**/api/telegram/app/place", (route) => {
    const b = route.request().postDataJSON() as { id: string; set?: Omit<Place, "id"> };
    // The first try is lost on the way: it is sent again by itself, the same change.
    if (fail-- > 0) return route.abort();
    sent.push({ id: b.id, ...(b.set ? { set: b.set } : {}) });
    if (b.set) {
      if (!places.some((p) => p.id === b.id)) places.push({ id: b.id, ...b.set });
    } else places = places.filter((p) => p.id !== b.id);
    return route.fulfill({ json: body() });
  });
  await page.goto("/api/telegram/app");
  const links = () => page.evaluate(() => (window as unknown as { __tg: { links: string[] } }).__tg.links);

  // Written by the group's name for it: the map is asked for what it is really called. A
  // place the group has no name for: its own words.
  await page.getByRole("button", { name: "Open in maps: Asha's" }).click();
  await page.getByRole("button", { name: "Open in maps: The yard" }).click();
  expect(await links()).toEqual([
    "https://www.google.com/maps/search/?api=1&query=Test%20Studio%2C%201%20Test%20Road%2C%20Test%20Town",
    "https://www.google.com/maps/search/?api=1&query=The%20yard",
  ]);

  // In Settings: the places, each with what it stands for; nothing off the side.
  await page.getByRole("button", { name: "Settings" }).click();
  const card = page.locator(".card", { hasText: "Places" });
  await expect(card.locator(".line")).toHaveCount(2);
  await expect(card).toContainText("Test Studio, 1 Test Road, Test Town");
  await expect(card).toContainText("A link to a map");
  await expectNoSideways(page);

  // One added: what it is called is needed, a name taken is said, a link must be https.
  await card.getByRole("button", { name: "Add a place" }).click();
  const sheet = page.getByRole("dialog", { name: "Add a place" });
  await sheet.getByRole("button", { name: "Add", exact: true }).click();
  await expect(page.getByText("Write what you call it.")).toBeVisible();
  await sheet.getByLabel("What you call it").fill("asha's");
  await sheet.getByRole("button", { name: "Add", exact: true }).click();
  await expect(page.getByText("Write what it is really called, its address or a link to it.")).toBeVisible();
  await sheet.getByLabel("What it is really called").fill("Other");
  await sheet.getByRole("button", { name: "Add", exact: true }).click();
  await expect(page.getByText("There is already a place by that name.")).toBeVisible();
  await sheet.getByLabel("What you call it").fill("  The   yard ");
  await sheet.getByLabel("What it is really called").fill("Test Yard");
  await sheet.getByLabel("Link to it on a map (if you have one)").fill("maps.test/yard");
  await sheet.getByRole("button", { name: "Add", exact: true }).click();
  await expect(page.getByText("The link must start with https://")).toBeVisible();
  await sheet.getByLabel("Link to it on a map (if you have one)").fill("https://maps.test/yard");
  // Tapped twice: added once.
  await sheet.getByRole("button", { name: "Add", exact: true }).dblclick();
  await expect(card.locator(".line")).toHaveCount(3);
  await expect.poll(() => sent.length).toBe(1);
  expect(sent[0]!.set).toEqual({
    names: ["The yard"],
    name: "Test Yard",
    address: "",
    url: "https://maps.test/yard",
  });
  await page.clock.fastForward(5_000);
  expect(sent).toHaveLength(1);
  // The page now opens the map at its link.
  await page.getByRole("button", { name: "Done" }).click();
  await page.getByRole("button", { name: "Open in maps: The yard" }).click();
  expect((await links()).at(-1)).toBe("https://maps.test/yard");

  // Taken off after asking: kept, then gone.
  await page.getByRole("button", { name: "Settings" }).click();
  await card.getByRole("button", { name: "Take off: The yard" }).click();
  await card.getByRole("button", { name: "Keep" }).click();
  await expect(card.locator(".line")).toHaveCount(3);
  await card.getByRole("button", { name: "Take off: The yard" }).click();
  await card.getByRole("button", { name: "Yes, take off: The yard" }).click();
  await expect(card.locator(".line")).toHaveCount(2);
  await expect.poll(() => sent.length).toBe(2);
  expect(sent[1]).toEqual({ id: sent[0]!.id });

  // Someone who only reads: the places, and nothing to add or take off.
  can = false;
  await page.reload();
  await page.getByRole("button", { name: "Settings" }).click();
  await expect(card.locator(".line")).toHaveCount(2);
  await expect(page.getByRole("button", { name: /Add a place|Take off/ })).toHaveCount(0);
  expect(errors).toEqual([]);
});

test("a page that lists the group's other pages: the coming ones first, the gone ones folded away, each a tap away, and long names whole", async ({
  page,
}) => {
  await telegram(page);
  await page.clock.install({ time: NOW });
  const long = "Test neighbourhood summer fair with the longest of names and Pneumonoultramicroscopic stalls";
  const home = (pages: Record<string, unknown>[]) => ({
    id: "H",
    title: "Test street",
    group: "Test group",
    others: pages,
    sections: [],
    updated_at: at(0),
    blocks: [
      { type: "lines", heading: "About", items: ["Everyone on the street"] },
      { type: "pages", heading: "Coming up", pages },
    ],
  });
  const all = [
    { id: "P4", title: "Test notes", at: null },
    { id: "P3", title: "Test old clean-up", at: at(-240 * HOUR), place: "Test Yard" },
    { id: "P5", title: long, at: at(480 * HOUR), place: "Test Square", label: "Maybe" },
    { id: "P2", title: "Test picnic", at: at(72 * HOUR), place: "Test Park", label: "On" },
  ];
  let list = all;
  const seen: unknown[] = [];
  await page.route("**/api/telegram/app/page", (route) => {
    const { page: id } = asked(route);
    seen.push(id ?? null);
    return route.fulfill({ json: { page: id === "P2" ? small() : home(list) } });
  });
  await page.goto("/api/telegram/app");
  const card = page.locator(".pgs");
  await expect(card.getByRole("heading", { name: "Coming up" })).toBeVisible();
  // Soonest first, then the one with no day; the one gone by is not shown until asked for.
  await expect(card.locator("button.line b")).toHaveText(["13", "Test picnic", "30", long, "Test notes"]);
  await expect(card.getByRole("button", { name: /Test picnic/ })).toContainText(
    /In 2 days, 23 h · Test Park|In 3 days · Test Park/,
  );
  await expect(card.getByRole("button", { name: /Test picnic/ })).toContainText("On");
  await expect(card.getByText("Test old clean-up")).toHaveCount(0);
  // Nothing runs off the side at a phone's width, however long a name is.
  expect(await page.evaluate(() => document.documentElement.scrollWidth <= window.innerWidth)).toBe(true);
  const fold = card.getByRole("button", { name: "Earlier (1)" });
  await expect(fold).toHaveAttribute("aria-expanded", "false");
  await fold.click();
  await expect(card.getByRole("button", { name: /Test old clean-up/ })).toContainText("Over · Test Yard");
  await expect(card.getByRole("button", { name: "Earlier (1)" })).toHaveAttribute("aria-expanded", "true");

  // A tap moves there; Telegram's back button comes back to the list.
  await card.getByRole("button", { name: /Test picnic/ }).click();
  await expect(page.getByRole("heading", { name: "Test picnic" })).toBeVisible();
  expect(seen.at(-1)).toBe("P2");
  await page.evaluate(() => (window as unknown as { __tg: { back: () => void } }).__tg.back());
  await expect(page.getByRole("heading", { name: "Test street" })).toBeVisible();
  await expect(page.locator(".pgs").getByRole("button", { name: /Test picnic/ })).toBeVisible();

  // A page taken down meanwhile is gone at the next look; with none left, the card says so.
  list = [];
  await page.evaluate(() => document.dispatchEvent(new Event("visibilitychange")));
  await expect(page.locator(".pgs")).toContainText("No other pages yet");
  await expect(page.locator(".pgs button.line")).toHaveCount(0);
});

test("the pages sheet lists the coming pages soonest first, the ones with no day after, and folds away the ones gone by", async ({
  page,
}) => {
  await telegram(page);
  await page.clock.install({ time: NOW });
  const withOthers = () => ({
    ...big(new Set()),
    others: [
      { id: "P5", title: "Test notes", at: null },
      { id: "P4", title: "Test old clean-up", at: at(-240 * HOUR) },
      { id: "P3", title: "Test far fair", at: at(480 * HOUR) },
      { id: "P2", title: "Test picnic", at: at(24 * HOUR) },
    ],
  });
  await page.route("**/api/telegram/app/page", (route) =>
    route.fulfill({ json: { page: asked(route).page === "P4" ? small() : withOthers() } }),
  );
  await page.goto("/api/telegram/app");
  await page.getByRole("button", { name: /Test group · 5 pages/ }).click();
  const sheet = page.getByRole("dialog", { name: "Pages" });
  // (The page open now takes its own place by its day.)
  await expect(sheet.locator("button.line .tx b")).toHaveText([
    "Test picnic",
    "Test weekend at the hall",
    "Test far fair",
    "Test notes",
  ]);
  await expect(sheet.getByRole("button", { name: /Test weekend at the hall/ })).toContainText("Open now");
  const fold = sheet.getByRole("button", { name: "Earlier (1)" });
  await expect(fold).toHaveAttribute("aria-expanded", "false");
  expect((await fold.boundingBox())!.height).toBeGreaterThanOrEqual(44);
  await fold.click();
  await expect(fold).toHaveAttribute("aria-expanded", "true");
  await expect(sheet.locator("button.line .tx b")).toHaveCount(5);
  await expectNoSideways(page);
  // One gone by still opens.
  await sheet.getByRole("button", { name: /Test old clean-up/ }).click();
  await expect(sheet).toHaveCount(0);
  await expect(page.getByRole("heading", { level: 1 })).not.toHaveText("Test weekend at the hall");
});

test("a long list says once that rows move more easily in Compact, to those who may move them", async ({
  page,
}) => {
  await telegram(page);
  let can = true;
  const long = () => ({
    id: "P1",
    title: "Test supper",
    group: "Test group",
    others: [],
    sections: [],
    updated_at: at(0),
    blocks: [
      {
        type: "list",
        key: "order",
        heading: "Order",
        ...(can ? { can_edit: true } : {}),
        undo: null,
        rows: ["soup", "bread", "mains", "salad", "cheese", "pudding", "coffee"].map((t, i) => ({
          id: "r" + i,
          title: "Test " + t,
        })),
      },
    ],
  });
  await page.route("**/api/telegram/app/page", (route) => route.fulfill({ json: { page: long() } }));
  await page.goto("/api/telegram/app");
  const tip = page.getByRole("note");
  await expect(tip).toContainText("Moving rows is easier in Compact.");
  const hide = tip.getByRole("button", { name: "Hide this tip" });
  expect((await hide.boundingBox())!.height).toBeGreaterThanOrEqual(44);
  await expectNoSideways(page);
  // Tried: the list is compact, and the hint never comes back.
  await tip.getByRole("button", { name: "Try it" }).click();
  await expect(page.getByRole("button", { name: "Compact" })).toHaveAttribute("aria-pressed", "true");
  await expect(tip).toHaveCount(0);
  await page.getByRole("button", { name: "Compact" }).click();
  await expect(tip).toHaveCount(0);
  await page.reload();
  await expect(page.getByRole("heading", { name: "Order" })).toBeVisible();
  await expect(tip).toHaveCount(0);
  // Put away without trying: gone too, and the list stays as it was.
  await page.evaluate(() => localStorage.removeItem("list-tip-off"));
  await page.reload();
  await hide.click();
  await expect(tip).toHaveCount(0);
  await expect(page.getByRole("button", { name: "Compact" })).toHaveAttribute("aria-pressed", "false");
  // Someone who only reads is not told how to move rows.
  await page.evaluate(() => localStorage.removeItem("list-tip-off"));
  can = false;
  await page.reload();
  await expect(page.getByRole("heading", { name: "Order" })).toBeVisible();
  await expect(tip).toHaveCount(0);
});

test("own lines that are counted: how many in all and each person's, and the whole list copied as words", async ({
  page,
}) => {
  await telegram(page);
  // What the page hands to be copied is kept here, whatever the browser lets a page copy.
  await page.addInitScript(() => {
    (window as unknown as { copied: string[] }).copied = [];
    Object.defineProperty(navigator, "clipboard", {
      value: {
        writeText: (t: string) => {
          (window as unknown as { copied: string[] }).copied.push(t);
          return Promise.resolve();
        },
      },
    });
  });
  const long = "Test a-very-long-name-with-no-spaces-at-all-that-must-still-wrap-inside-its-row";
  const body = (people: { name: string; role: string; items: string[]; mine: boolean }[]) => ({
    page: {
      id: "p1",
      title: "Test weekend at the hall",
      group: "Test group",
      updated_at: at(0),
      blocks: [
        {
          type: "own",
          key: "bringing",
          heading: "Who I'm bringing",
          add: "Add mine",
          can_add: true,
          count: true,
          people,
        },
      ],
    },
  });
  let people = [
    { key: "n:test bela", name: "Test Bela", role: "", items: ["Test Dev", long], mine: false },
    { key: "n:test chandra", name: "Test Chandra", role: "Next door", items: ["Test Farid"], mine: false },
  ];
  await page.route("**/api/telegram/app/page", (route) => route.fulfill({ json: body(people) }));
  await page.goto("/api/telegram/app");
  const card = page.locator(".own");
  await expect(card).toContainText("3 in all · 2 people");
  await expect(card.locator(".ownh .here")).toHaveText(["2", "1"]);
  await expectNoSideways(page);
  const copy = page.getByRole("button", { name: "Copy the list" });
  expect((await copy.boundingBox())!.height).toBeGreaterThanOrEqual(44);
  await copy.click();
  await expect(page.getByRole("status")).toContainText("Copied.");
  expect(await page.evaluate(() => (window as unknown as { copied: string[] }).copied)).toEqual([
    `Who I'm bringing (3)\n\nTest Bela (2)\n- Test Dev\n- ${long}\n\nTest Chandra, Next door (1)\n- Test Farid`,
  ]);
  // Nobody yet: nothing to count and nothing to copy.
  people = [];
  await page.reload();
  await expect(card).toContainText("Nobody has added theirs yet.");
  await expect(card).not.toContainText("in all");
  await expect(copy).toHaveCount(0);
});

test("a counted list: a row for each name with how many come with them, counted in every total, and one button to add", async ({
  page,
}) => {
  const errors: string[] = [];
  page.on("pageerror", (e) => errors.push(e.message));
  await telegram(page);
  type Person = { key?: string; name: string; role: string; items: string[]; mine: boolean };
  let people: Person[] = [
    { key: "n:test bela", name: "Test Bela", role: "", items: ["Test Dev +2", "Test Esha"], mine: false },
  ];
  const sent: { items: string[]; to?: unknown }[] = [];
  await page.route("**/api/telegram/app/page", (route) =>
    route.fulfill({
      json: {
        page: {
          id: "p1",
          title: "Test weekend at the hall",
          group: "Test group",
          updated_at: at(sent.length),
          blocks: [
            {
              type: "own",
              key: "bringing",
              heading: "Who I'm bringing",
              add: "Add who I'm bringing",
              can_add: true,
              count: true,
              people,
            },
          ],
        },
      },
    }),
  );
  await page.route("**/api/telegram/app/own", async (route) => {
    const m = route.request().postDataJSON() as { items: string[]; role: string; to?: unknown };
    sent.push({ items: m.items, ...(m.to ? { to: m.to } : {}) });
    if (!m.to) {
      people = people.filter((p) => !p.mine);
      if (m.items.length)
        people.push({ key: "701", name: "Test Asha", role: m.role, items: m.items, mine: true });
    }
    await route.fulfill({ json: { ok: true } });
  });
  await page.goto("/api/telegram/app");
  const card = page.locator(".own");
  // One with two more is three: four in all with the one alone.
  await expect(card).toContainText("4 in all · 1 person");
  await expect(card.locator(".ownh .here")).toHaveText(["4"]);
  await expect(card.locator("li").first()).toHaveText("Test Dev+2");
  await expect(card.locator("li .plus")).toHaveText(["+2"]);
  // One button to add, not two.
  await expect(card.getByRole("button", { name: /^Add/ })).toHaveCount(1);
  await card.getByRole("button", { name: "Add who I'm bringing" }).click();
  const sheet = page.getByRole("dialog");
  await sheet.getByLabel("Name 1", { exact: true }).fill("Test Farid");
  const more = sheet.getByRole("button", { name: "One more with name 1" });
  const less = sheet.getByRole("button", { name: "One fewer with name 1" });
  await expect(less).toBeDisabled();
  for (const b of [more, less]) expect((await b.boundingBox())!.height).toBeGreaterThanOrEqual(44);
  // Tapped twice quickly is two, never more; one back is one.
  await more.dblclick();
  await expect(sheet.getByLabel("With name 1", { exact: true })).toHaveText("+2");
  await less.click();
  await expect(sheet.getByLabel("With name 1", { exact: true })).toHaveText("+1");
  await expect(sheet.locator(".sum")).toHaveText("2 in all");
  await sheet.getByRole("button", { name: "Another name" }).click();
  await sheet
    .getByLabel("Name 2", { exact: true })
    .fill("Test a-very-long-name-with-no-spaces-at-all-that-must-still-fit-inside-its-row");
  await expect(sheet.locator(".sum")).toHaveText("3 in all");
  await expectNoSideways(page);
  // A row left empty is not a name, whatever its number says.
  await sheet.getByRole("button", { name: "Another name" }).click();
  await sheet.getByRole("button", { name: "One more with name 3" }).click();
  await expect(sheet.locator(".sum")).toHaveText("3 in all");
  await sheet.getByRole("button", { name: "Save" }).click();
  await expect
    .poll(() => sent.at(-1))
    .toEqual({
      items: [
        "Test Farid +1",
        "Test a-very-long-name-with-no-spaces-at-all-that-must-still-fit-inside-its-row",
      ],
    });
  await expect(card).toContainText("7 in all · 2 people");
  await expect(card.locator(".ownh .here")).toHaveText(["4", "3"]);
  // Opened again: each name with its number, as it was saved. Theirs is there, so the one
  // button is now for somebody else.
  await card.getByRole("button", { name: "Edit mine in Who I'm bringing" }).click();
  await expect(sheet.getByLabel("Name 1", { exact: true })).toHaveValue("Test Farid");
  await expect(sheet.getByLabel("With name 1", { exact: true })).toHaveText("+1");
  await expect(sheet.getByRole("button", { name: "Mine", exact: true })).toHaveCount(0);
  await page.keyboard.press("Escape");
  await sheet.getByRole("button", { name: "Save" }).click();
  await expect(card.getByRole("button", { name: /^Add/ })).toHaveText(["Add for someone else"]);
  expect(errors).toEqual([]);
});

test("money on a page: what was spent and by whom, each one's part, who sends what to whom, and nothing for a guest", async ({
  page,
}) => {
  await telegram(page, "dark");
  const long = "Test a-very-long-name-with-no-spaces-at-all-that-must-still-wrap-inside-its-row";
  const amt = (paise: number, text: string) => ({ paise, text });
  const person = (name: string, share: [number, string], owes: number, shares = true) => ({
    name,
    shares,
    parts: shares ? 1 : 0,
    fixed: null,
    share: amt(...share),
    owes: amt(owes, ""),
  });
  const block = (more: Record<string, unknown> = {}) => ({
    type: "money",
    key: "pot",
    heading: "Test trip money",
    can_set: true,
    names: ["Test Chandra"],
    entries: [
      {
        id: "E1",
        kind: "out",
        what: long,
        amount: amt(12345678900, "₹12,34,56,789"),
        who: "Test Ada",
        to: "",
        by: "Test Ada",
        at: at(-2),
      },
      {
        id: "E2",
        kind: "in",
        what: "Test deposit back",
        amount: amt(600000, "₹6,000"),
        who: "",
        to: "",
        by: "Test Bela",
        at: at(-1),
      },
    ],
    in: amt(600000, "₹6,000"),
    got: amt(0, "₹0"),
    out: amt(12345678900, "₹12,34,56,789"),
    left: amt(-12345078900, "-₹12,34,50,789"),
    people: [
      person("Test Ada", [-6172539450, "-₹6,17,25,394.50"], 0),
      person(long, [-6172539450, "-₹6,17,25,394.50"], 0),
    ],
    pay: [],
    why: "waiting",
    ...more,
  });
  let now = block();
  const sent: Record<string, unknown>[] = [];
  await page.route("**/api/telegram/app/page", (route) =>
    route.fulfill({
      json: {
        page: { id: "p1", title: "Test hill trip", group: "Test group", updated_at: at(0), blocks: [now] },
      },
    }),
  );
  await page.route("**/api/telegram/app/money", async (route) => {
    sent.push(route.request().postDataJSON() as Record<string, unknown>);
    await route.fulfill({
      json: {
        page: { id: "p1", title: "Test hill trip", group: "Test group", updated_at: at(0), blocks: [now] },
      },
    });
  });
  await page.goto("/api/telegram/app");
  const card = page.locator(".money");
  await expect(card.locator(".msum")).toContainText("Short by₹12,34,50,789");
  await expect(card).toContainText("Still to come");
  await expect(card).toContainText(
    "Who sends what to whom shows once all the money coming in is with someone.",
  );
  await expectNoSideways(page);

  // Something spent: what, the rupees, who paid (the person looking, to start with). Sent once.
  await card.getByRole("button", { name: "Add something spent" }).click();
  const sheet = page.getByRole("dialog", { name: "Something spent" });
  await sheet.getByRole("button", { name: "Save" }).click();
  await expect(page.getByRole("status")).toContainText("Write what it is for.");
  await sheet.getByLabel("What it was for").fill("  Test   tea ");
  await sheet.getByLabel("Rupees").fill("12.5.0");
  await sheet.getByRole("button", { name: "Save" }).click();
  await expect(page.getByRole("status")).toContainText("Write the amount in rupees");
  await sheet.getByLabel("Rupees").fill("₹1,250.5");
  await expect(sheet.getByRole("button", { name: "Test Ada", exact: true })).toHaveAttribute(
    "aria-pressed",
    "true",
  );
  for (const b of await sheet.getByRole("button").all())
    expect((await b.boundingBox())!.height).toBeGreaterThanOrEqual(44);
  await expectNoSideways(page);
  now = block({
    why: "",
    pay: [{ from: long, to: "Test Ada", amount: amt(6172539450, "₹6,17,25,394.50") }],
    entries: [block().entries[0]],
  });
  await sheet.getByRole("button", { name: "Save" }).dblclick();
  await expect(sheet).toHaveCount(0);
  await expect.poll(() => sent.length).toBe(1);
  expect(sent[0]).toMatchObject({
    block: "pot",
    add: { kind: "out", what: "Test tea", paise: 125050, who: "Test Ada" },
  });
  expect(String(sent[0]!.id)).toMatch(/^[0-9A-Z]{20}$/);

  // Who sends what to whom, with a payment marked as an entry of its own.
  const owe = card.locator(".mrow", { hasText: "sends Test Ada" });
  await expect(owe).toContainText("₹6,17,25,394.50");
  await expectNoSideways(page);
  // On a slow connection a second tap is not a second payment: the button waits for the first.
  let slow = true;
  await page.route("**/api/telegram/app/money", async (route) => {
    sent.push(route.request().postDataJSON() as Record<string, unknown>);
    if (slow) await new Promise((r) => setTimeout(r, 600));
    await route.fulfill({
      json: {
        page: { id: "p1", title: "Test hill trip", group: "Test group", updated_at: at(0), blocks: [now] },
      },
    });
  });
  const mark = owe.getByRole("button", { name: /^Mark .* as sent$/ });
  await mark.click();
  await expect(mark).toBeDisabled();
  await mark.click({ force: true });
  await expect(mark).toBeEnabled();
  slow = false;
  await expect.poll(() => sent.length).toBe(2);
  expect(sent[1]).toMatchObject({ add: { kind: "pay", paise: 6172539450, who: long, to: "Test Ada" } });
  expect(sent[1]!.id).not.toBe(sent[0]!.id);

  // An entry changed keeps the id of the one it stands in place of; taken off is asked once more.
  await card.getByRole("button", { name: /^Change Test a-very-long/ }).click();
  const change = page.getByRole("dialog");
  await expect(change.getByLabel("Rupees")).toHaveValue("123456789");
  await change.getByRole("button", { name: "Take it off" }).click();
  await change.getByRole("button", { name: "Take off" }).click();
  await expect.poll(() => sent.length).toBe(3);
  expect(sent[2]).toMatchObject({ undo: "E1" });

  // Who shares it: parts, a set amount, someone of the group added.
  await card.getByRole("button", { name: "Change who shares it" }).click();
  const who = page.getByRole("dialog", { name: "Who shares Test trip money" });
  await who.getByRole("button", { name: "More parts for Test Ada" }).click();
  await who.getByLabel(`A set amount for ${long}, in rupees`).fill("500");
  await who.getByRole("button", { name: "+ Test Chandra" }).click();
  await expectNoSideways(page);
  await who.getByRole("button", { name: "Save" }).click();
  await expect.poll(() => sent.length).toBe(4);
  expect(sent[3]!.people).toEqual([
    { name: "Test Ada", parts: 2 },
    { name: long, fixed_paise: 50000 },
    { name: "Test Chandra", parts: 1 },
  ]);

  // The connection drops while one is saving: said, and the page is read again.
  await page.route("**/api/telegram/app/money", (route) => route.abort());
  await card.getByRole("button", { name: "Add money coming in" }).click();
  const coming = page.getByRole("dialog", { name: "Money coming in" });
  await coming.getByLabel("What it is for").fill("Test refund");
  await coming.getByLabel("Rupees").fill("300");
  await coming.getByRole("button", { name: "Save" }).click();
  await expect(page.getByRole("status")).toContainText("That didn't save");

  // A guest's page has no money on it at all.
  now = { type: "money", key: "pot", heading: "Test trip money", closed: true } as never;
  await page.reload();
  await expect(page.locator("h1")).toContainText("Test hill trip");
  await expect(card).toHaveCount(0);
  await expect(page.locator("body")).not.toContainText("Test trip money");
});

test("a link that names a view opens the page on it, once; another page opens as ever", async ({ page }) => {
  await telegram(page);
  const start = async (param: string) =>
    page.addInitScript((p) => {
      const set = () => {
        const tg = (
          window as unknown as { Telegram?: { WebApp: { initDataUnsafe: Record<string, unknown> } } }
        ).Telegram;
        if (tg) tg.WebApp.initDataUnsafe.start_param = p;
        else setTimeout(set, 0);
      };
      set();
    }, param);
  const body = (id: string, title: string) => ({
    page: {
      id,
      title,
      group: "Test group",
      updated_at: at(0),
      others: [{ id: id === "p1" ? "p2" : "p1", title: "Test other page", at: null }],
      blocks: [
        { type: "lines", heading: "Test notes", items: ["Test first words"] },
        { type: "lines", heading: "Test plan", items: ["Test plan words"], tab: "Plan" },
        { type: "lines", heading: "Test costs", items: ["Test cost words"], tab: "Costs" },
      ],
    },
  });
  await page.route("**/api/telegram/app/page", async (route) => {
    const asked = (route.request().postDataJSON() as { page?: string }).page;
    await route.fulfill({ json: asked === "p2" ? body("p2", "Test second") : body("p1", "Test first") });
  });
  await start("n100_01M9XT6RZGJNJ52MBDYBV61V7K_t2");
  await page.goto("/api/telegram/app");
  await expect(allSections(page)).toBeVisible();
  await expect(page.locator(".card")).toHaveCount(1);
  await expect(page.locator("main")).toContainText("Test cost words");
  // Another view picked stays picked when the page is read again: the link speaks once.
  await openView(page, "Plan");
  await expect(page.locator("main")).toContainText("Test plan words");
  // Another page of the group opens on its first view: the link named a view of the first only.
  await page.getByRole("button", { name: /Test group/ }).click();
  await page
    .getByRole("dialog", { name: "Pages" })
    .getByRole("button", { name: /Test other page/ })
    .click();
  await expect(page.locator("h1")).toContainText("Test second");
  await expect(page.locator(".tile")).toHaveCount(3);
  await expect(allSections(page)).toHaveCount(0);
});

test("a link to a part that has only a heading opens the page on that part, lit for a moment", async ({
  page,
}) => {
  // (The owner, 2026-12-18: "Show me" took him to the top of the page, not to the question.)
  await telegram(page);
  await page.addInitScript(() => {
    const set = () => {
      const tg = (window as unknown as { Telegram?: { WebApp: { initDataUnsafe: Record<string, unknown> } } })
        .Telegram;
      if (tg) tg.WebApp.initDataUnsafe.start_param = "n100_01M9XT6RZGJNJ52MBDYBV61V7K_v2";
      else setTimeout(set, 0);
    };
    set();
  });
  await page.route("**/api/telegram/app/page", (route) =>
    route.fulfill({
      json: {
        page: {
          id: "p1",
          title: "Test first",
          group: "Test group",
          updated_at: at(1),
          blocks: [
            { type: "header", at: at(50 * HOUR) },
            { type: "lines", heading: "Test plan", items: ["Test plan words"], tab: "Plan" },
            {
              type: "choices",
              key: "coming",
              heading: "Test coming?",
              options: [
                { text: "Test yes", people: [], mine: false },
                { text: "Test no", people: [], mine: false },
              ],
            },
          ],
        },
      },
    }),
  );
  await page.goto("/api/telegram/app");
  // Straight on the question, not on the tiles; and it is the thing lit.
  await expect(page.locator(".tile")).toHaveCount(0);
  await expect(page.locator(".card")).toHaveCount(1);
  await expect(page.locator(".card.lit")).toContainText("Test coming?");
  await expect(page.getByRole("button", { name: /Test yes/ })).toBeVisible();
  // Looked at again (the page reads itself anew): it is not lit a second time.
  await page.evaluate(() => document.dispatchEvent(new Event("visibilitychange")));
  await allSections(page).click();
  await expect(page.locator(".tile")).toHaveCount(2);
  await page.locator(".tile", { hasText: "Test coming?" }).click();
  await expect(page.locator(".card")).toHaveCount(1);
  await expect(page.locator(".card.lit")).toHaveCount(0);
});

test("a link that names a view the page does not have opens its first view", async ({ page }) => {
  await telegram(page);
  await page.addInitScript(() => {
    const set = () => {
      const tg = (window as unknown as { Telegram?: { WebApp: { initDataUnsafe: Record<string, unknown> } } })
        .Telegram;
      if (tg) tg.WebApp.initDataUnsafe.start_param = "n100_01M9XT6RZGJNJ52MBDYBV61V7K_t9";
      else setTimeout(set, 0);
    };
    set();
  });
  await page.route("**/api/telegram/app/page", (route) =>
    route.fulfill({
      json: {
        page: {
          id: "p1",
          title: "Test first",
          group: "Test group",
          updated_at: at(0),
          blocks: [
            { type: "lines", heading: "Test notes", items: ["Test first words"] },
            { type: "lines", heading: "Test plan", items: ["Test plan words"], tab: "Plan" },
          ],
        },
      },
    }),
  );
  await page.goto("/api/telegram/app");
  await expect(page.locator("main")).toContainText("Test first words");
  await expect(allSections(page)).toHaveCount(0);
  await expect(page.locator(".tile")).toHaveCount(2);
});

test("amounts not confirmed yet: shown as an estimate, nobody told to pay, confirmed with the final amount", async ({
  page,
}) => {
  await telegram(page, "light");
  const amt = (paise: number, text: string) => ({ paise, text });
  const share = amt(950000, "₹9,500 to ₹11,700");
  const block = {
    type: "money",
    key: "pot",
    heading: "Test trip money",
    can_set: true,
    names: [],
    entries: [
      {
        id: "E1",
        kind: "in",
        what: "Test prize for the quiz that has a very long name indeed",
        amount: amt(1000000, "₹10,000"),
        max: amt(1200000, "₹12,000"),
        rough: true,
        each: true,
        who: "",
        to: "",
        by: "Test Ada",
        at: at(-2),
      },
      {
        id: "E2",
        kind: "out",
        what: "Test cab",
        amount: amt(50000, "₹500"),
        rough: true,
        who: "Test Ada",
        to: "",
        by: "Test Ada",
        at: at(-1),
      },
    ],
    in: amt(2000000, "₹20,000 to ₹24,000"),
    got: amt(0, "₹0"),
    out: amt(50000, "₹500"),
    left: amt(1950000, "₹19,500 to ₹23,500"),
    rough: true,
    people: ["Test Ada", "Test Bela"].map((name) => ({
      name,
      shares: true,
      parts: 1,
      fixed: null,
      share,
      owes: amt(0, ""),
    })),
    pay: [],
    why: "rough",
  };
  const sent: Record<string, unknown>[] = [];
  const answer = {
    json: {
      page: { id: "p1", title: "Test hill trip", group: "Test group", updated_at: at(0), blocks: [block] },
    },
  };
  await page.route("**/api/telegram/app/page", (route) => route.fulfill(answer));
  await page.route("**/api/telegram/app/money", async (route) => {
    sent.push(route.request().postDataJSON() as Record<string, unknown>);
    await route.fulfill(answer);
  });
  await page.goto("/api/telegram/app");
  const card = page.locator(".money");
  await expect(card.locator(".msum")).toContainText("Coming in₹20,000 to ₹24,000");
  await expect(card.locator(".msum")).toContainText("To share₹19,500 to ₹23,500");
  await expect(card).toContainText("Some amounts are not confirmed yet, so this is an estimate.");
  await expect(card).toContainText("₹10,000 to ₹12,000 each");
  await expect(card).toContainText("Still to come · Not confirmed, tap to confirm");
  await expect(card).toContainText("Who sends what to whom shows once every amount is confirmed.");
  await expect(card.getByRole("button", { name: /as sent$/ })).toHaveCount(0);
  await expectNoSideways(page);

  // A range is confirmed by writing the final amount: one entry in place of the guess, no longer a guess.
  await card.getByRole("button", { name: /^Change Test prize/ }).click();
  const sheet = page.getByRole("dialog");
  await expect(sheet.getByRole("button", { name: "Not confirmed yet" })).toHaveAttribute(
    "aria-pressed",
    "true",
  );
  await expect(sheet.getByRole("button", { name: "For each person" })).toHaveAttribute(
    "aria-pressed",
    "true",
  );
  await expect(sheet.getByLabel("Up to")).toHaveValue("12000");
  for (const b of await sheet.getByRole("button").all())
    expect((await b.boundingBox())!.height).toBeGreaterThanOrEqual(44);
  await expectNoSideways(page);
  await sheet.getByLabel("Rupees").fill("11000");
  await sheet.getByRole("button", { name: "Confirm the amount above" }).dblclick();
  await expect(sheet).toHaveCount(0);
  await expect.poll(() => sent.length).toBe(1);
  expect(sent[0]).toEqual({
    init_data: expect.any(String),
    block: "pot",
    id: expect.stringMatching(/^[0-9A-Z]{20}$/),
    was: "E1",
    add: { kind: "in", what: block.entries[0]!.what, paise: 1100000, who: "", each: true },
  });

  // A single amount that was a guess is confirmed as it stands with one tap.
  await card.getByRole("button", { name: /^Change Test cab/ }).click();
  await page.getByRole("dialog").getByRole("button", { name: "Confirm ₹500" }).click();
  await expect.poll(() => sent.length).toBe(2);
  expect(sent[1]).toMatchObject({ was: "E2", add: { kind: "out", paise: 50000, who: "Test Ada" } });
  expect((sent[1]!.add as Record<string, unknown>).rough).toBeUndefined();

  // A new guess: the far end must be more than the near one; money someone holds is never a guess.
  await card.getByRole("button", { name: "Add something spent" }).click();
  const add = page.getByRole("dialog", { name: "Something spent" });
  await expect(add.getByLabel("Up to")).toBeHidden();
  await add.getByLabel("What it was for").fill("Test food");
  await add.getByLabel("Rupees").fill("500");
  await add.getByRole("button", { name: "Not confirmed yet" }).click();
  await add.getByLabel("Up to").fill("400");
  await add.getByRole("button", { name: "Save" }).click();
  await expect(page.getByRole("status")).toContainText("The second amount must be more than the first.");
  await add.getByLabel("Up to").fill("800");
  await add.getByRole("button", { name: "Save" }).dblclick();
  await expect.poll(() => sent.length).toBe(3);
  expect(sent[2]!.add).toEqual({
    kind: "out",
    what: "Test food",
    paise: 50000,
    who: "Test Ada",
    rough: true,
    max_paise: 80000,
  });
  // (A person takes longer than a double tap to tap the same spot again.)
  await page.waitForTimeout(450);
  await card.getByRole("button", { name: "Add money coming in" }).click();
  const coming = page.getByRole("dialog", { name: "Money coming in" });
  await coming.getByLabel("What it is for").fill("Test refund");
  await coming.getByLabel("Rupees").fill("300");
  await coming.getByRole("button", { name: "Not confirmed yet" }).click();
  await coming.getByRole("button", { name: "Test Bela", exact: true }).click();
  await coming.getByRole("button", { name: "Save" }).click();
  await expect(page.getByRole("status")).toContainText("Money someone already has is confirmed.");
  expect(sent).toHaveLength(3);
});

test("paying from the page: how to pay me, written once; Pay only for the one who owes, with the id and a button", async ({
  page,
}) => {
  await telegram(page);
  const amt = (paise: number, text: string) => ({ paise, text });
  const block = (mine: { upi: string; bank: string } | null) => ({
    type: "money",
    key: "pot",
    heading: "Test trip money",
    can_set: true,
    names: [],
    entries: [
      {
        id: "E1",
        kind: "out",
        what: "Test cab",
        amount: amt(90000, "₹900"),
        who: "Test Bela",
        to: "",
        by: "Test Bela",
        at: at(-2),
      },
    ],
    in: amt(0, "₹0"),
    got: amt(0, "₹0"),
    out: amt(90000, "₹900"),
    left: amt(-90000, "-₹900"),
    people: ["Test Ada", "Test Bela", "Test Chandra"].map((name) => ({
      name,
      shares: true,
      parts: 1,
      fixed: null,
      share: amt(-30000, "-₹300"),
      owes: amt(0, ""),
    })),
    pay: [
      { from: "Test Ada", to: "Test Bela", amount: amt(30000, "₹300"), payable: true },
      { from: "Test Chandra", to: "Test Bela", amount: amt(30000, "₹300"), payable: true },
    ],
    why: "",
    mine,
  });
  let mine: { upi: string; bank: string } | null = null;
  const whole = () => ({
    page: {
      id: "p1",
      title: "Test hill trip",
      group: "Test group",
      updated_at: at(0),
      blocks: [block(mine)],
    },
  });
  const sent: Record<string, unknown>[] = [];
  await page.route("**/api/telegram/app/page", (route) => route.fulfill({ json: whole() }));
  await page.route("**/api/telegram/app/money", async (route) => {
    const body = route.request().postDataJSON() as { details?: { upi: string; bank: string } };
    sent.push(body);
    if (body.details) mine = body.details.upi || body.details.bank ? body.details : null;
    await route.fulfill({ json: whole() });
  });
  const long = "test.a-very-long-id-with-no-spaces-at-all-that-must-still-wrap@testbank";
  let asked = 0;
  await page.route("**/api/telegram/app/money/pay", async (route) => {
    asked++;
    await route.fulfill({
      json: {
        pay: {
          name: "Test Bela",
          upi: long,
          bank: "Test Bank\nAcct 000111",
          paise: 30050,
          text: "₹300.50",
          note: "Test hill trip",
        },
      },
    });
  });
  await page.goto("/api/telegram/app");
  const card = page.locator(".money");

  // How to pay me: a UPI id that reads like one, kept; then offered to change.
  await card.getByRole("button", { name: "Add how to pay me" }).click();
  const how = page.getByRole("dialog", { name: "How to pay me" });
  await how.getByLabel("UPI ID").fill("not an id");
  await how.getByRole("button", { name: "Save" }).click();
  await expect(page.getByRole("status")).toContainText("That doesn't look like a UPI ID");
  await how.getByLabel("UPI ID").fill(" test.ada@testbank ");
  await how.getByRole("button", { name: "Save" }).click();
  await expect.poll(() => sent.length).toBe(1);
  expect(sent[0]).toMatchObject({ block: "pot", details: { upi: "test.ada@testbank", bank: "" } });
  await expect(card.getByRole("button", { name: "How to pay me: change" })).toBeVisible();

  // Pay is offered only on what the person looking owes, never on someone else's.
  await expect(card.getByRole("button", { name: /^Pay / })).toHaveCount(1);
  const pay = card.getByRole("button", { name: "Pay Test Bela ₹300" });
  expect((await pay.boundingBox())!.height).toBeGreaterThanOrEqual(44);
  await pay.click();
  const sheet = page.getByRole("dialog", { name: "Pay Test Bela" });
  await expect(sheet).toContainText("₹300.50");
  await expect(sheet).toContainText(long);
  await expect(sheet).toContainText("Acct 000111");
  await expectNoSideways(page);
  expect(asked).toBe(1);
  // The button opens the paying page in the phone's browser, with who, the id and how much after the #.
  await sheet.getByRole("button", { name: "Open a UPI app" }).click();
  const links = await page.evaluate(() => (window as unknown as { __tg: { links: string[] } }).__tg.links);
  expect(links).toHaveLength(1);
  const url = new URL(links[0]!);
  expect(url.pathname).toBe("/api/telegram/app/pay");
  expect(url.search).toBe("");
  expect(Object.fromEntries(new URLSearchParams(url.hash.slice(1)))).toEqual({
    pa: long,
    pn: "Test Bela",
    am: "300.50",
    tn: "Test hill trip",
  });
  // Marked as sent from there: a payment entry for what was owed.
  await sheet.getByRole("button", { name: "I've sent it" }).click();
  await expect.poll(() => sent.length).toBe(2);
  expect(sent[1]).toMatchObject({ add: { kind: "pay", paise: 30050, who: "Test Ada", to: "Test Bela" } });

  // The paying page itself: the amount, the id, a link a payment app answers; and nothing from a broken address.
  await page.goto(links[0]!);
  await expect(page.locator("h1")).toHaveText("Pay Test Bela");
  await expect(page.locator("#amt")).toHaveText("₹300.50");
  await expect(page.locator("#id")).toHaveText(long);
  const href = await page.getByRole("link", { name: "Open a UPI app" }).getAttribute("href");
  expect(href).toBe(
    `upi://pay?pa=${encodeURIComponent(long)}&pn=Test+Bela&am=300.50&cu=INR&tn=Test+hill+trip`,
  );
  await expectNoSideways(page);
  await page.goto("/api/telegram/app/pay#pa=javascript:alert(1)&am=5");
  await page.reload();
  await expect(page.locator("main")).toContainText("This link isn't complete.");
  await expect(page.getByRole("link", { name: "Open a UPI app" })).toHaveCount(0);
});

test("the way around: the next page opened from the one that lists them, and one tap back from it", async ({
  page,
}) => {
  const errors: string[] = [];
  page.on("pageerror", (e) => errors.push(e.message));
  await telegram(page);
  await page.clock.install({ time: NOW });
  const home = {
    page: {
      id: "H",
      title: "Test street",
      group: "Test group",
      others: [{ id: "P1", title: "Test fair", at: at(50 * HOUR) }],
      sections: [],
      updated_at: at(0),
      blocks: [
        { type: "pages", next: true, pages: [{ id: "P1", title: "Test fair", at: at(50 * HOUR) }] },
        { type: "lines", heading: "Test notes", tab: "Notes", items: ["Test line"] },
      ],
    },
  };
  const fair = {
    page: {
      id: "P1",
      title: "Test fair",
      group: "Test group",
      others: [{ id: "H", title: "Test street", at: null }],
      home: { id: "H", title: "Test street" },
      sections: [],
      updated_at: at(0),
      blocks: [{ type: "header", at: at(50 * HOUR) }],
    },
  };
  await page.route("**/api/telegram/app/page", async (route) => {
    const id = (route.request().postDataJSON() as { page?: string }).page;
    await route.fulfill({ json: id === "P1" ? fair : home });
  });
  await page.goto("/api/telegram/app");
  // The page that lists them: its name alone at the top (nothing to open there), what is
  // next first, and its own tiles under that.
  const crumb = page.locator(".crumb");
  await expect(crumb).toHaveText("TGTest group");
  expect(await crumb.evaluate((e) => e.tagName)).toBe("DIV");
  const big = page.locator(".nextup");
  await expect(big.locator("b")).toHaveText("Test fair");
  expect((await big.boundingBox())!.y).toBeLessThan((await page.locator(".tile").first().boundingBox())!.y);
  await big.click();
  await expect(page.locator(".hero h1")).toHaveText("Test fair");
  // From any other page: one tap back, no list in between.
  const back = page.getByRole("button", { name: "Back to Test group" });
  expect((await back.boundingBox())!.height).toBeGreaterThanOrEqual(44);
  await back.click();
  await expect(page.getByRole("dialog")).toHaveCount(0);
  await expect(page.locator(".hero h1")).toHaveText("Test street");
  // Tapped twice quickly: it opens once, and the way back still works.
  await big.dblclick();
  await expect(page.locator(".hero h1")).toHaveText("Test fair");
  await back.click();
  await expect(page.locator(".hero h1")).toHaveText("Test street");
  await expectNoSideways(page);
  expect(errors).toEqual([]);
});

test("the page that lists the others: what comes next, a month to look through, and the numbers", async ({
  page,
}) => {
  await telegram(page, "dark");
  await page.clock.install({ time: NOW });
  const long = "Test neighbourhood summer fair with the longest of names and Pneumonoultramicroscopic stalls";
  const pages = [
    {
      id: "P1",
      title: long,
      at: at(200 * HOUR),
      place: "Test Square",
      label: "Maybe",
      events: [
        { title: "Test set-up", at: at(30 * HOUR), minutes: 120, place: "Test Hall" },
        { title: "Test run-through", at: at(-2 * HOUR), minutes: 60 },
      ],
      money: { in: 123456700, got: 100000000, out: 20000000, left: 103456700 },
      needs: { todo: 2, ask: 1, waiting: 3 },
    },
    {
      id: "P2",
      title: "Test clean-up",
      at: at(-240 * HOUR),
      money: { in: 500000, got: 500000, out: 120050, left: 379950 },
    },
    {
      id: "P3",
      title: "Test old thing",
      at: at(-24 * 400 * HOUR),
      money: { in: 900000, got: 900000, out: 0, left: 900000 },
    },
    { id: "P4", title: "Test notes", at: null },
  ];
  const home = (more: Record<string, unknown>) => ({
    page: {
      id: "H",
      title: "Test street",
      group: "Test group",
      others: [],
      sections: [],
      updated_at: at(0),
      blocks: [{ type: "pages", heading: "Coming up", pages, ...more }],
    },
  });
  let now = home({ next: true, calendar: true, numbers: true });
  const asked: unknown[] = [];
  await page.route("**/api/telegram/app/page", async (route) => {
    asked.push((route.request().postDataJSON() as { page?: string }).page);
    await route.fulfill({ json: now });
  });
  await page.goto("/api/telegram/app");

  // Up next: the three soonest of the pages' moments and the things on them; one over is not there.
  // The next page with a day of its own stands large, with what waits on it for this person;
  // the things before and after it are listed under it.
  const big = page.locator(".nextup");
  await expect(big.locator("b")).toHaveText(long);
  await expect(big).toContainText("Maybe");
  await expect(big).toContainText("Test Square");
  await expect(big).toContainText("In 8 days, 7 h");
  await expect(big.locator(".need")).toHaveText([
    "Your answer is awaited",
    "2 things to do",
    "3 people haven't answered",
  ]);
  const next = page.locator(".upnext");
  await expect(next.locator(".line .tx b")).toHaveText(["Test set-up"]);
  await expect(next.locator(".line").first()).toContainText("In 1 day, 5 h");
  await expect(next.locator(".line").first()).toContainText("Test Hall");
  await expectNoSideways(page);

  // The month: a mark on each day with something; a tap on one lists it, a tap on that opens its page.
  const cal = page.locator(".cal");
  await expect(cal.locator("h2")).toHaveText("January 2030");
  await expect(cal.locator(".day.has")).toHaveText(["10", "11", "18"]);
  await expect(cal.locator(".day.today")).toHaveText("10");
  for (const d of await cal.locator("button.day").all())
    expect((await d.boundingBox())!.height).toBeGreaterThanOrEqual(44);
  await cal.getByRole("button", { name: /^(11 January|January 11)/ }).click();
  await expect(cal.locator(".line")).toContainText("Test set-up");
  await cal.getByRole("button", { name: "The month before" }).click();
  await expect(cal.locator("h2")).toHaveText("December 2029");
  await expect(cal.locator(".day.has")).toHaveText(["31"]);
  await cal.getByRole("button", { name: "The month after" }).click();
  await cal.getByRole("button", { name: "The month after" }).click();
  await expect(cal).toContainText("Nothing this month.");
  await expectNoSideways(page);

  // The numbers: the last twelve months' and the coming ones; one older than that is not counted.
  const nums = page.locator(".nums");
  await expect(nums.locator(".mc")).toHaveText([
    "Coming up1",
    "Done, last 12 months1",
    "Left, last 12 months₹3,799.50",
    "Coming in ahead₹12,34,567",
    "Still to come in₹2,34,567",
  ]);
  await expect(nums.locator(".mrow")).toHaveText([
    "December 20291 page₹3,799.50",
    "January 20301 page₹10,34,567",
  ]);
  await expectNoSideways(page);

  // A tap on what is next opens that page.
  await next.locator(".line").first().click();
  await expect.poll(() => asked.at(-1)).toBe("P1");

  // One gone by whose amounts were never confirmed: its sums stay an estimate, from one end to the other.
  (pages[1] as { money: Record<string, unknown> }).money = {
    in: 10000,
    got: 10000,
    out: 15000,
    left: -5000,
    in_to: 10000,
    left_to: 5000,
    rough: true,
  };
  now = home({ numbers: true });
  await page.goto("/api/telegram/app");
  await expect(nums.locator(".mc").nth(2)).toHaveText("Left, last 12 months, estimate-₹50 to ₹50");
  await expect(nums.locator(".mrow").first()).toHaveText("December 20291 page · estimate-₹50 to ₹50");
  await expectNoSideways(page);

  // Asked for none of it: only the list, as before. A guest's pages carry no money: no amounts.
  now = home({});
  await page.goto("/api/telegram/app");
  await expect(page.locator(".pgs")).toBeVisible();
  await expect(page.locator(".upnext, .cal, .nums")).toHaveCount(0);
  for (const p of pages) delete (p as { money?: unknown }).money;
  now = home({ numbers: true });
  await page.reload();
  await expect(nums.locator(".mc")).toHaveText(["Coming up1", "Done, last 12 months1"]);
  await expect(nums).not.toContainText("₹");
});

test("tips on the page that lists the others: each thing with its picture and steps, and Show me opens a page that has it on the right view", async ({
  page,
}) => {
  await telegram(page);
  const long = "Test change the very long order of a Pneumonoultramicroscopic list of things";
  const tips = [
    {
      id: "todo",
      name: "Tick things off",
      how: "Tap a thing on the list when it is done; it shows who ticked it.",
      picture: "/tips/todo.jpg",
      page: "P2",
      view: "Costs",
    },
    {
      id: "list",
      name: long,
      how: "Hold a row and drag it.",
      picture: "/tips/list.jpg",
      page: "P2",
      view: "",
    },
    {
      id: "pages",
      name: "Move between pages",
      how: "Tap the group's name.",
      picture: "/tips/pages.jpg",
      page: "H",
      view: "",
    },
    {
      id: "fact",
      name: "Read the notes",
      how: "They are on another view.",
      picture: "/tips/fact.jpg",
      page: "H",
      view: "Notes",
    },
  ];
  let withTips = true;
  const home = () => ({
    page: {
      id: "H",
      title: "Test street",
      group: "Test group",
      others: [{ id: "P2", title: "Test fair", at: null }],
      sections: [],
      updated_at: at(0),
      blocks: [
        {
          type: "pages",
          heading: "Coming up",
          pages: [{ id: "P2", title: "Test fair", at: null }],
          ...(withTips ? { tips } : {}),
        },
        { type: "lines", heading: "Test notes", items: ["Test home note"], tab: "Notes" },
      ],
    },
  });
  const fair = {
    page: {
      id: "P2",
      title: "Test fair",
      group: "Test group",
      others: [{ id: "H", title: "Test street", at: null }],
      updated_at: at(0),
      blocks: [
        { type: "lines", heading: "Test notes", items: ["Test first words"] },
        { type: "lines", heading: "Test plan", items: ["Test plan words"], tab: "Plan" },
        { type: "lines", heading: "Test costs", items: ["Test cost words"], tab: "Costs" },
      ],
    },
  };
  await page.route("**/api/telegram/app/page", async (route) => {
    const asked = (route.request().postDataJSON() as { page?: string }).page;
    await route.fulfill({ json: asked === "P2" ? fair : home() });
  });
  let pictures = true;
  await page.route("**/tips/*.jpg", (route) =>
    pictures ? route.fulfill({ contentType: "image/png", body: PNG }) : route.abort(),
  );
  await page.goto("/api/telegram/app");
  const card = page.locator(".tips");
  await expect(card.locator("h2")).toContainText("Tips");
  await expect(card.locator(".line .tx b")).toHaveText([
    "Tick things off",
    long,
    "Move between pages",
    "Read the notes",
  ]);
  for (const row of await card.locator(".line").all())
    expect((await row.boundingBox())!.height).toBeGreaterThanOrEqual(44);
  await expectNoSideways(page);

  // A tip opens with its steps and its picture; Close puts it away.
  await card.getByRole("button", { name: "Tick things off" }).click();
  const sheet = page.getByRole("dialog", { name: "Tick things off" });
  await expect(sheet).toContainText("Tap a thing on the list when it is done");
  await expect(sheet.locator("img")).toHaveAttribute("src", "/tips/todo.jpg");
  await expectNoSideways(page);
  await sheet.getByRole("button", { name: "Close" }).click();
  await expect(sheet).toHaveCount(0);

  // A tip about the page being looked at has nothing to open.
  await page.waitForTimeout(450);
  await card.getByRole("button", { name: "Move between pages" }).click();
  const here = page.getByRole("dialog", { name: "Move between pages" });
  await expect(here.getByRole("button", { name: "Show me" })).toHaveCount(0);
  await here.getByRole("button", { name: "Close" }).click();

  // A tip about another view of this very page opens that view.
  await page.waitForTimeout(450);
  await card.getByRole("button", { name: "Read the notes" }).click();
  await page.getByRole("dialog", { name: "Read the notes" }).getByRole("button", { name: "Show me" }).click();
  await expect(allSections(page)).toBeVisible();
  await expect(page.locator("main")).toContainText("Test home note");
  await expect(page.getByRole("dialog")).toHaveCount(0);
  await allSections(page).click();
  await expect(card).toBeVisible();

  // The picture can't be had: the words stay, and nothing broken is drawn.
  pictures = false;
  await page.waitForTimeout(450);
  await card.getByRole("button", { name: long }).click();
  const wordy = page.getByRole("dialog", { name: long });
  await expect(wordy).toContainText("Hold a row and drag it.");
  await expect(wordy.locator("img")).toHaveCount(0);
  await expectNoSideways(page);
  await wordy.getByRole("button", { name: "Close" }).click();

  // Show me: the page that has it, on the view it is on.
  pictures = true;
  await page.waitForTimeout(450);
  await card.getByRole("button", { name: "Tick things off" }).click();
  await sheet.getByRole("button", { name: "Show me" }).click();
  await expect(page.locator("h1")).toContainText("Test fair");
  await expect(allSections(page)).toBeVisible();
  await expect(page.locator(".card")).toHaveCount(1);
  await expect(page.locator("main")).toContainText("Test cost words");
  await expect(page.getByRole("dialog")).toHaveCount(0);

  // A page that tells no tips draws no such part.
  withTips = false;
  await page.goto("/api/telegram/app");
  await expect(page.locator(".pgs").first()).toBeVisible();
  await expect(page.locator(".tips")).toHaveCount(0);
});

test.describe("with motion", () => {
  test.use({ contextOptions: { reducedMotion: "no-preference" }, viewport: { width: 390, height: 640 } });

  test("a sheet fits what it holds with no scroll of its own, comes and goes, and a view comes in once", async ({
    page,
  }) => {
    await telegram(page);
    const tips = [
      {
        id: "todo",
        name: "Tick things off",
        how: "Tap a thing on the list when it is done; it shows who ticked it.",
        picture: "/tips/todo.jpg",
        page: "H",
        view: "Notes",
      },
    ];
    const home = {
      page: {
        id: "H",
        title: "Test street",
        group: "Test group",
        others: [{ id: "P2", title: "Test fair", at: null }],
        sections: [],
        updated_at: at(0),
        blocks: [
          { type: "pages", heading: "Coming up", pages: [{ id: "P2", title: "Test fair", at: null }], tips },
          { type: "lines", heading: "Test notes", items: ["Test home note"], tab: "Notes" },
        ],
      },
    };
    let asked = 0;
    await page.route("**/api/telegram/app/page", (route) => {
      asked++;
      return route.fulfill({ json: home });
    });
    // A picture as tall as a phone's screen, as the real ones are.
    const tall = `<svg xmlns="http://www.w3.org/2000/svg" width="780" height="1280"><rect width="780" height="1280" fill="#ccc"/></svg>`;
    await page.route("**/tips/*.jpg", (route) => route.fulfill({ contentType: "image/svg+xml", body: tall }));
    await page.goto("/api/telegram/app");

    // The page comes in once.
    await expect(page.locator("#main")).toHaveClass(/enter/);
    const card = page.locator(".tips");
    await card.getByRole("button", { name: "Tick things off" }).click();
    const sheet = page.getByRole("dialog", { name: "Tick things off" });
    await expect(sheet.locator("img")).toBeVisible();
    // It comes up from the foot, and once it is up it holds everything with no scroll of its
    // own, though the screen is short: there is room above it.
    await expect(page.locator(".veil")).toHaveCSS("animation-name", "veilin");
    await expect
      .poll(() => sheet.evaluate((s) => s.getAnimations().length === 0 && s.scrollHeight - s.clientHeight))
      .toBe(0);
    const box = (await sheet.boundingBox())!;
    expect(box.y).toBeGreaterThan(20);
    expect(Math.round(box.y + box.height)).toBe(640);
    await expectNoSideways(page);

    // Close: it goes down and is then gone; opened again at once there is one sheet, not two.
    await sheet.getByRole("button", { name: "Close" }).click();
    await expect(page.locator(".veil.out")).toHaveCount(1);
    await expect(page.locator(".veil")).toHaveCount(0);
    await page.waitForTimeout(450);
    await card.getByRole("button", { name: "Tick things off" }).click();
    await sheet.getByRole("button", { name: "Close" }).click();
    await page.waitForTimeout(420);
    await card.getByRole("button", { name: "Tick things off" }).click();
    await expect(page.locator(".veil")).toHaveCount(1);
    await expect(page.getByRole("dialog")).toHaveCount(1);

    // "Show me" opens the view, which comes in once; a look for changes moves nothing.
    await sheet.getByRole("button", { name: "Show me" }).click();
    await expect(page.getByText("Test home note")).toBeVisible();
    await expect(page.locator("#main")).toHaveClass(/enter/);
    const before = asked;
    await page.evaluate(() => document.dispatchEvent(new Event("visibilitychange")));
    await expect.poll(() => asked).toBeGreaterThan(before);
    await expect(page.locator("#main")).not.toHaveClass(/enter/);
    await expect(page.getByText("Test home note")).toBeVisible();
  });

  test("a phone set to reduce motion gets none", async ({ browser }) => {
    const context = await browser.newContext({
      reducedMotion: "reduce",
      viewport: { width: 390, height: 640 },
    });
    const page = await context.newPage();
    await telegram(page);
    await page.route("**/api/telegram/app/page", (route) =>
      route.fulfill({
        json: {
          page: {
            id: "H",
            title: "Test street",
            group: "Test group",
            others: [{ id: "P2", title: "Test fair", at: null }],
            updated_at: at(0),
            blocks: [{ type: "lines", heading: "Test notes", items: ["Test home note"] }],
          },
        },
      }),
    );
    await page.goto("/api/telegram/app");
    await expect(page.getByText("Test home note")).toBeVisible();
    expect(await page.evaluate(() => document.getAnimations().length)).toBe(0);
    await page.getByRole("button", { name: /Test group/ }).click();
    await expect(page.getByRole("dialog", { name: "Pages" })).toBeVisible();
    expect(await page.evaluate(() => document.getAnimations().length)).toBe(0);
    await page.locator(".veil").click({ position: { x: 5, y: 5 } });
    await expect(page.locator(".veil")).toHaveCount(0);
    await context.close();
  });
});
