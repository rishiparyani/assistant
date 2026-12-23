// A post says what its page's status says (decision of that name). Made-up words only.
import { describe, expect, it } from "vitest";
import { env } from "cloudflare:workers";
import { runDurableObjectAlarm, runInDurableObject } from "cloudflare:test";
import { call, json, signUp } from "./http.ts";
import { fakeLastMessageId, fakeMembers, fakeRewrites, initDataHash } from "../src/core/telegram/client.ts";
import { statusWords } from "../src/core/telegram/pages.ts";
import { ANU, BIJU, type Chat, hook, link, newChat, said, tap } from "./telegram-kit.ts";

const APP = "/api/telegram/app";
const stubOf = (chat: Chat) =>
  (env as unknown as { TELEGRAM: DurableObjectNamespace }).TELEGRAM.getByName(`tg:${chat.id}`);
async function initData(userId: number, startParam: string, name: string) {
  const fields: [string, string][] = [
    ["auth_date", String(Math.floor(Date.now() / 1000))],
    ["user", JSON.stringify({ id: userId, first_name: name })],
    ["start_param", startParam],
  ];
  const hash = (await initDataHash({ TELEGRAM_FAKE: "1" }, fields))!;
  return new URLSearchParams([...fields, ["hash", hash]]).toString();
}

const L = ["Tentative", "Confirmed", "Cancelled"];

describe("Telegram groups: a question post's status follows its page", () => {
  it("changes the status only where it stands alone, in the same case", () => {
    expect(statusWords("New Year's Eve party (tentative)", L, "Confirmed")).toBe(
      "New Year's Eve party (confirmed)",
    );
    expect(statusWords("Public party on Thu 31 Dec, Evening. Test Hall. Tentative.", L, "Confirmed")).toBe(
      "Public party on Thu 31 Dec, Evening. Test Hall. Confirmed.",
    );
    expect(
      statusWords(
        "Party on Sat 9 Jan (time to be confirmed). Test Lane (exact place to be confirmed). Confirmed.",
        L,
        "Cancelled",
      ),
    ).toBe("Party on Sat 9 Jan (time to be confirmed). Test Lane (exact place to be confirmed). Cancelled.");
    expect(statusWords("TENTATIVE\nBring a chair", L, "Confirmed")).toBe("CONFIRMED\nBring a chair");
    // Not standing alone: left as written.
    expect(statusWords("Tentative plan for the party, to be confirmed", L, "Cancelled")).toBeNull();
    expect(statusWords("Doors at six, time to be confirmed.", L, "Tentative")).toBeNull();
    expect(statusWords("Already (Confirmed)", L, "Confirmed")).toBeNull();
    expect(statusWords("Anything", [], "Confirmed")).toBeNull();
  });

  it("edits the app's own question post when the page's status changes, keeping everyone's answers, and puts right one already out of step", async () => {
    const me = await signUp("Test Tele Status");
    const { chat, group } = await link(me, newChat("Test Status Lane"));
    for (const [n, p] of [ANU, BIJU].entries()) {
      await hook(said(chat, 900 + n, "Here", { from: p }));
      fakeMembers.add(`${chat.id}:${p.id}`);
    }
    const made = await call(`/api/telegram/groups/${group.id}/pages`, {
      cookie: me.cookie,
      body: {
        title: "Street party",
        blocks: [
          { type: "header", at: "2030-01-31T19:00:00+05:30", label: "Tentative", labels: L },
          { type: "polls", heading: "Who's in" },
        ],
      },
      idempotencyKey: "tele-status-page",
    });
    const { page } = await json<{ page: { id: string; link: string } }>(made);
    const param = new URL(page.link).searchParams.get("startapp")!;
    const ask = await call(`/api/telegram/groups/${group.id}/messages`, {
      cookie: me.cookie,
      body: {
        text: "Street party (tentative)\nDoors at six, time to be confirmed.",
        buttons: [{ text: "I'm in" }, { text: "Can't make it" }],
      },
      idempotencyKey: "tele-status-ask",
    });
    expect(ask.status).toBe(201);
    const post = fakeLastMessageId();
    await tap(chat, post, ANU, "c:0");
    const question = async () =>
      (
        await json<{
          page: {
            blocks: { type: string; polls?: { question: string; options: { people: string[] }[] }[] }[];
          };
        }>(
          await call(`${APP}/page`, { body: { init_data: await initData(BIJU.id, param, BIJU.first_name) } }),
        )
      ).page.blocks.find((b) => b.type === "polls")!.polls![0]!;
    expect((await question()).question).toBe("Street party (tentative)");
    // Confirmed on the page: the post says so, in the chat too, and Anu's answer stays.
    const before = fakeRewrites.length;
    const set = await call(`${APP}/mark`, {
      body: {
        init_data: await initData(BIJU.id, param, BIJU.first_name),
        block: "#label",
        item: "Confirmed",
        on: true,
        seq: 1,
      },
    });
    expect(set.status).toBe(200);
    await runDurableObjectAlarm(stubOf(chat));
    const edited = fakeRewrites.slice(before).filter((r) => r.messageId === post);
    expect(edited.at(-1)).toMatchObject({
      text: "Street party (confirmed)\nDoors at six, time to be confirmed.",
    });
    expect(JSON.stringify(edited.at(-1)!.keyboard)).toContain("I'm in · 1");
    const q = await question();
    expect(q.question).toBe("Street party (confirmed)");
    expect(q.options[0]!.people).toEqual(["Test Anu"]);
    // A page already out of step before this existed is put right once, at the next look.
    await runInDurableObject(stubOf(chat), (_o, state) => {
      state.storage.sql.exec(`update messages set text = 'Street party (tentative)' where tg_id = ?`, post);
      state.storage.sql.exec(`delete from _meta where key = 'status_scan'`);
      state.storage.setAlarm(Date.now() + 1000);
    });
    await runDurableObjectAlarm(stubOf(chat));
    expect((await question()).question).toBe("Street party (confirmed)");
  });
});
