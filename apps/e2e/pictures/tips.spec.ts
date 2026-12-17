// One picture for each thing the pages can do (apps/worker/src/core/telegram/features.ts), on
// made-up data only: never a real page, never a real person. The thing to tap is ringed.
import { expect, test, type Locator, type Page } from "@playwright/test";
import { fileURLToPath } from "node:url";

const OUT = fileURLToPath(new URL("../../web/public/tips/", import.meta.url));
const HOUR = 3_600_000;
const NOW = new Date("2030-03-08T10:00:00+05:30").getTime();
const at = (ms: number) => new Date(NOW + ms).toISOString();
const amt = (paise: number, text: string) => ({ paise, text });

async function telegram(page: Page) {
  await page.route("https://telegram.org/**", (route) =>
    route.fulfill({
      contentType: "text/javascript",
      body: `window.Telegram = { WebApp: {
          initData: "test", initDataUnsafe: { user: { first_name: "Anu" } }, colorScheme: "light",
          ready() {}, expand() {}, openLink() {}, openTelegramLink() {}, downloadFile() {},
          BackButton: { show() {}, hide() {}, onClick() {} },
        } };`,
    }),
  );
}

const header = (more: Record<string, unknown> = {}) => ({
  type: "header",
  subtitle: "Everyone brings a dish",
  at: at(100 * HOUR),
  place: "Maple Hall, Garden Road",
  ...more,
});
const todo = (more: Record<string, unknown> = {}) => ({
  type: "checklist",
  key: "todo",
  heading: "To do",
  can_remind: false,
  can_add: false,
  items: [
    { text: "Book the hall", done: true, by: "Biju", at: at(-20 * HOUR) },
    { text: "Order chairs", done: false, by: null, at: null },
    { text: "Print the signs", done: false, by: null, at: null },
  ],
  ...more,
});
const dated = (more: Record<string, unknown> = {}) => ({
  type: "events",
  key: "Coming up",
  heading: "Coming up",
  can_add: false,
  items: [
    { title: "Planning meet", at: at(28 * HOUR), minutes: 60, place: "Corner cafe" },
    { title: "Set-up", at: at(98 * HOUR), minutes: 120, place: "Maple Hall" },
    { title: "Spring fair", at: at(100 * HOUR), place: "Maple Hall" },
  ],
  ...more,
});
const money = (more: Record<string, unknown> = {}) => ({
  type: "money",
  key: "pot",
  heading: "Shared costs",
  can_set: true,
  names: [],
  entries: [
    {
      id: "E1",
      kind: "out",
      what: "Decorations",
      amount: amt(90000, "₹900"),
      who: "Biju",
      to: "",
      by: "Biju",
      at: at(-2 * HOUR),
    },
  ],
  in: amt(0, "₹0"),
  got: amt(0, "₹0"),
  out: amt(90000, "₹900"),
  left: amt(-90000, "-₹900"),
  people: ["Anu", "Biju", "Cara"].map((name) => ({
    name,
    shares: true,
    parts: 1,
    fixed: null,
    share: amt(-30000, "-₹300"),
    owes: amt(0, ""),
  })),
  pay: [
    { from: "Anu", to: "Biju", amount: amt(30000, "₹300"), payable: true },
    { from: "Cara", to: "Biju", amount: amt(30000, "₹300"), payable: true },
  ],
  why: "",
  mine: null,
  ...more,
});
const others = [
  {
    id: "P2",
    title: "Spring fair",
    at: at(100 * HOUR),
    place: "Maple Hall",
    events: [{ title: "Planning meet", at: at(28 * HOUR), minutes: 60, place: "Corner cafe" }],
  },
  { id: "P3", title: "Summer picnic", at: at(900 * HOUR), place: "Lake park" },
  { id: "P4", title: "Notes", at: null },
];

type Shot = { blocks: unknown[]; title?: string; ring: (page: Page) => Locator | Promise<Locator> };

/** The thing each picture shows, by the feature's id. */
const SHOTS: Record<string, Shot> = {
  place: {
    blocks: [header(), todo()],
    ring: (p) => p.getByRole("button", { name: /^Open in maps: Maple Hall, Garden Road/ }),
  },
  label: {
    blocks: [
      header({ label: "Not confirmed", labels: ["Not confirmed", "Confirmed", "Called off"], can_set: true }),
      todo(),
    ],
    ring: (p) => p.getByRole("button", { name: /Not confirmed/ }).first(),
  },
  time: {
    blocks: [header({ tbc: true, can_time: true }), todo()],
    ring: (p) => p.getByRole("button", { name: /^Set the time:/ }),
  },
  fact: {
    blocks: [
      header({
        facts: [
          { label: "What to wear", text: "Something bright", icon: "shirt" },
          { label: "Parking", text: "Behind the hall" },
        ],
        can_fact: true,
      }),
      todo(),
    ],
    ring: (p) => p.getByRole("button", { name: /Something bright/ }).first(),
  },
  answer: {
    blocks: [
      header(),
      {
        type: "polls",
        polls: [
          {
            id: "q1",
            question: "Coming on the day?",
            multiple: false,
            pick: true,
            options: [
              { text: "I'm in", people: ["Biju", "Cara"], mine: false },
              { text: "Can't make it", people: ["Dev"], mine: false },
            ],
            answered: 3,
            waiting: ["Anu", "Esha"],
            waiting_me: true,
            link: null,
          },
        ],
      },
    ],
    ring: (p) => p.getByRole("button", { name: /I'm in/ }).first(),
  },
  pick: {
    blocks: [
      header(),
      {
        type: "choices",
        key: "stall",
        heading: "Which stall will you run?",
        multiple: false,
        options: [
          { text: "Tea and snacks", people: ["Biju"], mine: false },
          { text: "Games", people: ["Cara"], mine: false },
          { text: "Books", people: [], mine: false },
        ],
      },
    ],
    ring: (p) => p.getByRole("button", { name: /Books/ }).first(),
  },
  todo: { blocks: [header(), todo()], ring: (p) => p.getByRole("button", { name: /Order chairs/ }).first() },
  todo_add: {
    blocks: [header(), todo({ can_add: true, add: true })],
    ring: (p) => p.getByRole("button", { name: /^Add/ }).first(),
  },
  list: {
    blocks: [
      {
        type: "list",
        key: "order",
        heading: "Order of the day",
        people: [],
        can_edit: true,
        undo: null,
        rows: [
          { id: "a", title: "Welcome", tag: "10m" },
          { id: "b", title: "Games for the children", tag: "40m" },
          { id: "c", title: "Lunch", tag: "1h" },
          { id: "d", title: "Prizes", tag: "20m" },
        ],
      },
    ],
    ring: (p) => p.locator(".handle, [aria-label^='Move']").nth(1),
  },
  dates: {
    blocks: [header(), dated()],
    ring: (p) => p.locator(".card").filter({ hasText: "Planning meet" }).first(),
  },
  dates_add: {
    blocks: [header(), dated({ can_add: true, can_edit: true, titles: ["Planning meet"], asks: true })],
    ring: (p) => p.getByRole("button", { name: /^Add/ }).first(),
  },
  media: {
    blocks: [header(), { type: "media", key: "Photos", heading: "Photos", can_add: true, items: [] }],
    ring: (p) => p.getByText("Add photos or videos"),
  },
  own: {
    blocks: [
      {
        type: "own",
        key: "bring",
        heading: "What I'll bring",
        add: "Add what I'll bring",
        role_hint: "Your stall",
        can_add: true,
        people: [
          {
            key: "n:biju",
            name: "Biju",
            role: "Tea stall",
            items: ["Two kettles", "Cups for forty"],
            mine: false,
          },
          { key: "n:cara", name: "Cara", role: "Games", items: ["Skipping ropes"], mine: false },
        ],
      },
    ],
    ring: (p) => p.getByRole("button", { name: /Add what I'll bring/ }).first(),
  },
  money: { blocks: [money()], ring: (p) => p.getByRole("button", { name: /^Add/ }).first() },
  pay: { blocks: [money()], ring: (p) => p.getByRole("button", { name: "Add how to pay me" }) },
  pages: { blocks: [header(), todo()], ring: (p) => p.locator(".crumb") },
  calendar: {
    title: "Our street",
    blocks: [{ type: "pages", heading: "Coming up", pages: others, calendar: true }],
    ring: (p) => p.locator(".cal .day.has").first(),
  },
};

for (const [id, shot] of Object.entries(SHOTS))
  test(`a picture of: ${id}`, async ({ page }) => {
    await page.clock.install({ time: NOW });
    await telegram(page);
    await page.route("**/api/telegram/app/page", (route) =>
      route.fulfill({
        json: {
          page: {
            id: "P1",
            title: shot.title ?? "Spring fair",
            group: "Our street",
            others: others.slice(1),
            sections: [],
            updated_at: at(0),
            blocks: shot.blocks,
          },
        },
      }),
    );
    await page.goto("/api/telegram/app");
    const target = await shot.ring(page);
    await expect(target).toBeVisible();
    await target.evaluate((el) => el.scrollIntoView({ block: "center" }));
    const box = (await target.boundingBox())!;
    // The ring: drawn over the page, so nothing of the page moves for it.
    await page.evaluate(
      ({ x, y, w, h }) => {
        const ring = document.createElement("div");
        ring.style.cssText = `position:fixed;left:${x - 6}px;top:${y - 6}px;width:${w + 12}px;height:${h + 12}px;border:3px solid #e11d48;border-radius:14px;box-shadow:0 0 0 4px rgba(225,29,72,.25);pointer-events:none;z-index:99999;box-sizing:border-box`;
        document.body.appendChild(ring);
      },
      { x: box.x, y: box.y, w: box.width, h: box.height },
    );
    await page.screenshot({ path: `${OUT}${id}.jpg`, type: "jpeg", quality: 72 });
  });
