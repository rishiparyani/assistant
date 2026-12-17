// The bot changes a plain line of a page when someone tells it a fact (decision "The bot
// changes a page's line"). Fake data only: made-up people and words.
import { describe, expect, it, vi } from "vitest";
import { env } from "cloudflare:workers";
import { runDurableObjectAlarm } from "cloudflare:test";
import { call, json, signUp } from "./http.ts";
import { fakeMembers, fakeSent } from "../src/core/telegram/client.ts";
import { ANU, BIJU, type Chat, hook, link, newChat, said } from "./telegram-kit.ts";

const stubOf = (chat: Chat) =>
  (env as unknown as { TELEGRAM: DurableObjectNamespace }).TELEGRAM.getByName(`tg:${chat.id}`);

describe("Telegram groups: the bot changes a page's line", () => {
  it("puts a line in another's place or adds one for someone who may, says what happened, and never guesses the line", async () => {
    const me = await signUp("Test Tele Bot Line");
    const { chat, group } = await link(me, newChat("Test Bot Line Lane"));
    expect(
      (
        await call(`/api/telegram/groups/${group.id}/replies`, {
          method: "PUT",
          cookie: me.cookie,
          body: { on: true },
          idempotencyKey: "tele-botline-on",
        })
      ).status,
    ).toBe(200);
    await hook(said(chat, 900, "I'm here", { from: ANU }));
    await hook(said(chat, 901, "Me too", { from: BIJU }));
    const post = async (key: string, title: string, blocks: unknown[]) =>
      (
        await json<{ page: { id: string } }>(
          await call(`/api/telegram/groups/${group.id}/pages`, {
            cookie: me.cookie,
            body: { title, notify: true, blocks },
            idempotencyKey: key,
          }),
        )
      ).page;
    const page = await post("tele-botline-1", "Street party", [
      { type: "lines", heading: "Plan", items: ["Doors at six", "Entry: 50 a head"] },
      { type: "lines", heading: "Bring", items: ["A chair"] },
    ]);
    const plain = await post("tele-botline-2", "Street fair", [
      { type: "checklist", heading: "To do", items: ["Cups"] },
    ]);
    fakeMembers.add(`${chat.id}:${ANU.id}`);
    fakeMembers.add(`${chat.id}:${BIJU.id}`);
    await call(`/api/telegram/groups/${group.id}/guests`, {
      method: "PUT",
      cookie: me.cookie,
      body: { people: ["Test Biju"] },
      idempotencyKey: "tele-botline-guests",
    });
    let n = 1000;
    const mention = [{ type: "mention", offset: 0, length: 14 }];
    const ask = async (who: { id: number; first_name: string }, words: string) => {
      const before = fakeSent.length;
      await hook(said(chat, ++n, `@fake_test_bot ${words}`, { from: who, entities: mention }));
      expect(await runDurableObjectAlarm(stubOf(chat))).toBe(true);
      await vi.waitFor(() => expect(fakeSent.length).toBeGreaterThan(before));
      return fakeSent
        .slice(before)
        .map((m) => m.text)
        .join(" ");
    };
    const lines = async (id = page.id) =>
      (
        await json<{ page: { blocks: { heading?: string; items: unknown[] }[] } }>(
          await call(`/api/telegram/groups/${group.id}/pages/${id}`, { cookie: me.cookie }),
        )
      ).page.blocks.map((b) => b.items);
    const set = ({ block, ...args }: Record<string, unknown>, id = page.id) =>
      `Test look up change_page ${JSON.stringify({ page: id, do: "was" in args ? "change" : "add", ...(block ? { part: block } : {}), ...args })}`;

    // A line kept with spare spaces inside it is found by its words, as it stands or tidied.
    const spaced = await post("tele-botline-3", "Street stall", [
      { type: "lines", heading: "Hours", items: ["Open  from   noon", "Shut  at  nine"] },
    ]);
    expect(await ask(ANU, set({ was: "Open  from   noon", now: "Open from one" }, spaced.id))).toContain(
      "Done",
    );
    expect(await ask(ANU, set({ was: "shut at nine", now: "Shut at ten" }, spaced.id))).toContain("Done");
    expect(await lines(spaced.id)).toEqual([["Open from one", "Shut at ten"]]);

    // A guest asks: refused by the app, and nothing changes.
    expect(await ask(BIJU, set({ was: "Entry: 50 a head", now: "Entry: free" }))).toContain(
      "only reads this group's pages",
    );
    // A line that is not there as written (only like it), no line given, a page with no plain lines: said so, nothing changed.
    expect(await ask(ANU, set({ was: "Entry: 50", now: "Entry: free" }))).toContain("is exactly");
    expect(await ask(ANU, set({ was: "Entry: 50 a head" }))).toContain("give `now`");
    expect(await ask(ANU, set({ block: "Plan", now: "x".repeat(301) }))).toContain("give `now`");
    expect(await ask(ANU, set({ now: "Cups for forty" }, plain.id))).toContain("say which part");
    // A new line with two parts to choose from and none named: asked which.
    expect(await ask(ANU, set({ now: "Music from seven" }))).toContain("say which part");
    expect(await lines()).toEqual([["Doors at six", "Entry: 50 a head"], ["A chair"]]);

    // Someone who may: the line is found whatever its letters, in the part that holds it, and
    // the answer and the group's own line say what changed.
    expect(await ask(ANU, set({ was: "  entry: 50  A HEAD ", now: "Entry: 20 a head" }))).toContain(
      'Done: in Plan of "Street party", "entry: 50 A HEAD" now reads "Entry: 20 a head".',
    );
    expect(await lines()).toEqual([["Doors at six", "Entry: 20 a head"], ["A chair"]]);
    await vi.waitFor(() =>
      expect(fakeSent.map((m) => m.text)).toContain(
        'Test Anu changed a line in Plan: "entry: 50 A HEAD" is now "Entry: 20 a head"',
      ),
    );
    // Asked again: nothing to change. The old line is no longer there to change.
    expect(await ask(ANU, set({ was: "Entry: 20 a head", now: "Entry: 20 a head" }))).toContain(
      "Nothing to change",
    );
    expect(await ask(ANU, set({ was: "Entry: 50 a head", now: "Entry: 10 a head" }))).toContain("is exactly");
    // A line added to the part named, once.
    expect(await ask(ANU, set({ block: "bring", now: "A  lamp" }))).toContain(
      'Done: Bring of "Street party" has a new line: "A lamp".',
    );
    expect(await ask(ANU, set({ block: "Bring", now: "a lamp" }))).toContain("Nothing to change");
    expect(await ask(ANU, set({ block: "Nowhere", now: "A lamp" }))).toContain("say which part");
    expect(await lines()).toEqual([
      ["Doors at six", "Entry: 20 a head"],
      ["A chair", "A lamp"],
    ]);
    // The same line in two parts: not guessed between; named, it is changed there.
    await ask(ANU, set({ block: "Plan", now: "A chair" }));
    expect(await ask(ANU, set({ was: "A chair", now: "Two chairs" }))).toContain("say which part");
    expect(await ask(ANU, set({ block: "Bring", was: "A chair", now: "Two chairs" }))).toContain("Done");
    expect(await lines()).toEqual([
      ["Doors at six", "Entry: 20 a head", "A chair"],
      ["Two chairs", "A lamp"],
    ]);
    // A page of another part of the chat, or none: no.
    expect(await ask(ANU, set({ now: "A lamp" }, "01HZZZZZZZZZZZZZZZZZZZZZZZ"))).toContain("no such page");
  });
});
