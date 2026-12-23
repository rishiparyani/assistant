// One Telegram group ("tg:<chat id>"; decision 2026-12-14 "Telegram groups for outside
// assistants"): the messages the bot has seen there since someone linked the group to their
// account, and who linked it. Telegram's Bot API can't fetch older messages later, so they
// are kept here as they arrive. Only the people who linked the group can read it or post
// through it; anything else is 404. Before anyone links it, nothing is kept.
import { DurableObject } from "cloudflare:workers";
import { formatINR, ulid } from "@assistant/shared";
import {
  BASE_TABLES,
  audit,
  getMeta,
  hashOf,
  idempotent,
  migrate,
  nowIso,
  setMeta,
  wipeStorage,
  type Actor,
  type Migrations,
} from "../objects/storage.ts";
import { ObjectError, toAppError } from "../objects/errors.ts";
import { FEATURES, type FeatureSeen, featurePicture, featuresOf, featureWords, tipsOf } from "./features.ts";
import { isAdmin } from "../admin/service.ts";
import { notify } from "../push/notify.ts";
import { MEDIA_ROOT, type MediaEnv, type MediaStore, mediaKind, mediaName, openMedia } from "./media.ts";
import {
  TelegramError,
  botInfo,
  botIsAdmin,
  createTopic,
  deleteOne,
  deleteTopic,
  setCommands,
  editKeyboard,
  editMessage,
  fetchFile,
  fileToken,
  isMember,
  pinMessage,
  setPinned,
  sendMessage,
  sendPhoto,
  sendPoll,
  sendTyping,
  type Keyboard,
  type Mention,
  isFake,
} from "./client.ts";
import {
  ANSWER_MAX,
  amountOf,
  TOPIC_OPTIONS,
  answerIs,
  nextStep,
  shownAnswers,
  stepShown,
  calendarDay,
  calendarMonth,
  clockAnswer,
  dayStep,
  hourPicked,
  pastTime,
  timeFloor,
  todayIn,
  createdText,
  createdQuestion,
  createdTopic,
  drawRun,
  optionsOf,
  readFormTap,
  typedOnly,
  type FormRun,
  type FormSpec,
  type FormStep,
} from "./forms.ts";
import {
  PERSONAS_MAX,
  fakeReply,
  NOTES_MAX,
  NOTES_A_DAY,
  splitNote,
  wholeAnswer,
  personaCalled,
  personaKeys,
  voiced,
  LOOKUPS_MAX,
  REPLY_MAX_OUTPUT,
  REPLY_MODEL,
  followVerdict,
  REPLY_TOOLS,
  SAID_MAX,
  lookedUp,
  personaKey,
  replyMessages,
  type Persona,
  type ReplyContext,
} from "./replies.ts";
import { systemAsk } from "../assistant/system-call.ts";
import {
  MONEY_ENTRIES_MAX,
  MONEY_NAME_MAX,
  MONEY_PAISE_MAX,
  MONEY_PARTS_MAX,
  MONEY_PEOPLE_MAX,
  MONEY_WHAT_MAX,
  type MoneyPerson,
  type MoneyRow,
  PAY_BANK_MAX,
  type PayDetails,
  UPI_ID,
  entryWords,
  isRough,
  moneyKey,
  moneySum,
  moneyWords,
  standing,
} from "./money.ts";
import { formPage } from "./form-page.ts";
import {
  blockItems,
  blockKey,
  applyListEdit,
  stepsFrom,
  STEPS_MAX,
  listDiff,
  diffWords,
  LABEL_SLOT,
  FACT_SLOT,
  FACT_TEXT_MAX,
  factKey,
  TIME_SLOT,
  atTime,
  clock,
  timeOf,
  timeOpen,
  dayOf,
  dayOn,
  readReminder,
  readTodoReminder,
  momentWords,
  stretchWords,
  TODO_SLOT,
  WORK_SLOT,
  statusWords,
  workWords,
  OWN_SLOT,
  ADD_SLOT,
  EVENTS_MAX,
  eventsKey,
  daySheetAt,
  wrapAt,
  endClock,
  ASK_DEFAULT,
  ADDED_ITEM_MAX,
  ADDED_MAX,
  type AddedRow,
  OWN_ITEMS_MAX,
  OWN_ITEM_MAX,
  OWN_ROLE_MAX,
  OWN_NAME_MAX,
  ownKey,
  templateOf,
  fromTemplate,
  blocksProblem,
  type OwnBlock,
  type TemplateView,
  type OwnTo,
  type PlaceRow,
  PLACES_MAX,
  PLACE_NAMES_MAX,
  LINE_MAX,
  LINES_MAX,
  type OwnRow,
  remindDue,
  remindersOf,
  remindTargets,
  reminderWords,
  spanWords,
  REMIND_SLOT,
  type ListDiff,
  blocksView,
  plainSections,
  type BlockView,
  type ListEdit,
  type ListRights,
  type ListRow,
  type MarkRow,
  type PageBody,
  type PageLive,
  type OtherPage,
  type MediaRow,
  NO_LIVE,
  type PollSeen,
} from "./pages.ts";

const MIGRATIONS: Migrations = [
  BASE_TABLES,
  `alter table _audit add column change_id text;
   create index _audit_change_idx on _audit (change_id);`,
  `
  create table owners (
    user_id text primary key,
    linked_at text not null
  ) without rowid;
  create table messages (
    id text primary key,
    tg_id integer not null,
    at text not null,
    from_id text,
    from_name text not null,
    kind text not null,
    text text not null,
    reply_to integer,
    edited_at text,
    by_user_id text
  ) without rowid;
  create unique index messages_tg_idx on messages (tg_id);
  create table sends (
    key text primary key,
    request_hash text not null,
    state text not null,
    response_json text,
    created_at text not null
  ) without rowid;
  create index sends_created_idx on sends (created_at);
  `,
  // Topics (a group with topics turned on): which topic a message is in, and the topics seen.
  `
  alter table messages add column topic integer;
  create index messages_topic_idx on messages (topic, tg_id);
  create table topics (
    tg_id integer primary key,
    id text not null,
    name text not null,
    closed integer not null default 0,
    created_at text not null
  );
  create unique index topics_id_idx on topics (id);
  `,
  // Telegram's notices about a topic can arrive late or twice: each kind of news remembers
  // the number of the notice it came from, and only a later one replaces it. And the look
  // for an open topic's name has its own index.
  `
  alter table topics add column name_seq integer not null default 0;
  alter table topics add column closed_seq integer not null default 0;
  create index topics_open_name_idx on topics (lower(name)) where closed = 0;
  `,
  // Buttons under the bot's messages (links, and choices people tap) and Telegram's polls.
  `
  alter table messages add column buttons text;
  create table answers (
    tg_id integer not null,
    from_id text not null,
    from_name text not null,
    -- Null: they took their choice back (the row stays, so the same tap delivered again is known).
    choice integer,
    tap_id text not null,
    at text not null,
    primary key (tg_id, from_id)
  ) without rowid;
  create table polls (
    tg_id integer primary key,
    poll_id text not null,
    options text not null,
    multiple integer not null
  );
  create unique index polls_poll_idx on polls (poll_id);
  create table poll_votes (
    poll_id text not null,
    from_id text not null,
    from_name text not null,
    options text not null,
    at text not null,
    primary key (poll_id, from_id)
  ) without rowid;
  `,
  // Taps and votes can arrive twice and out of order: every tap counted is remembered for a
  // day, and a vote carries the number of the delivery it came in. And a new poll is noted as
  // not yet findable by its votes until the small object that points here has been told.
  `
  create table taps (
    tap_id text primary key,
    -- What the tap came to: 1 noted, 0 taken back.
    noted integer not null,
    at text not null
  ) without rowid;
  create index taps_at_idx on taps (at);
  alter table poll_votes add column seq integer not null default 0;
  alter table polls add column pointed integer not null default 1;
  create index polls_unpointed_idx on polls (tg_id) where pointed = 0;
  `,
  // Two taps by one person can also arrive the wrong way round: each tap is kept (for a day)
  // with the number of its delivery, and the person's choice is those taps played in that
  // order on top of what stood before them (`base`). And a message whose buttons need
  // drawing again says so, until Telegram has taken the drawing.
  `
  drop table taps;
  create table taps (
    tap_id text primary key,
    tg_id integer not null,
    from_id text not null,
    choice integer not null,
    seq integer not null,
    at text not null
  ) without rowid;
  create index taps_at_idx on taps (at);
  create index taps_person_idx on taps (tg_id, from_id, seq);
  alter table answers add column base integer;
  alter table messages add column redraw integer not null default 0;
  create index messages_redraw_idx on messages (tg_id) where redraw > 0;
  `,
  // Pages: something to read, opened inside Telegram by the people in the group.
  `
  create table pages (
    id text primary key,
    title text not null,
    body text not null,
    tg_id integer,
    topic integer,
    by_user_id text not null,
    created_at text not null,
    updated_at text not null,
    deleted_at text
  ) without rowid;
  create index pages_live_idx on pages (id) where deleted_at is null;
  `,
  // Guided forms (forms.ts): the forms set up for this group, and each time one was run.
  `
  create table forms (
    id text primary key,
    command text not null,
    spec text not null,
    by_user_id text not null,
    created_at text not null,
    updated_at text not null,
    deleted_at text
  ) without rowid;
  create unique index forms_command_idx on forms (command) where deleted_at is null;
  create table form_runs (
    id text primary key,
    form_id text not null,
    command text not null,
    -- The form as it was when this run started.
    spec text not null,
    from_id text not null,
    from_name text not null,
    -- The message that started it, the bot's one message for it, and the topic both are in.
    start_tg_id integer,
    tg_id integer,
    topic integer,
    step integer not null,
    menu integer not null default 0,
    back integer not null default 0,
    awaiting integer not null default 0,
    last_msg integer not null default 0,
    options text not null,
    answers text not null,
    state text not null default 'open',
    -- What is being asked of Telegram right now ('topic', 'post'), so it is never asked twice.
    stage text not null default '',
    note text not null default '',
    made_topic integer,
    made_tg_id integer,
    draw integer not null default 0,
    rev integer not null default 0,
    created_at text not null,
    updated_at text not null
  ) without rowid;
  create unique index form_runs_start_idx on form_runs (start_tg_id);
  create index form_runs_person_idx on form_runs (from_id, state);
  create index form_runs_form_idx on form_runs (form_id, id);
  create index form_runs_state_idx on form_runs (state, updated_at);
  create index form_runs_work_idx on form_runs (id) where draw > 0 or state = 'creating';
  `,
  // Each showing of a question has its own number, so a tap on an earlier showing of the
  // same question (it can be asked again from the summary) is told apart from one on this.
  `
  alter table form_runs add column visit integer not null default 0;
  `,
  // A date step can show a calendar: the month it is showing.
  `
  alter table form_runs add column cal text not null default '';
  `,
  // What people in the group marked on a page's blocks: a pick is a person's (`who` is them),
  // a tick is the group's (`who` is ''; `by` is who last changed it). `seq` is the number the
  // person's own phone gave the change, so one arriving late or again changes nothing.
  `
  create table page_marks (
    page_id text not null,
    block text not null,
    item text not null,
    who text not null,
    name text not null,
    "on" integer not null,
    by text not null,
    seq integer not null,
    at text not null,
    primary key (page_id, block, item, who)
  ) without rowid;
  `,
  // The newest change each person's phone has made to a thing on a page (`item` is '' for a
  // block where a person has one pick: their picks there are one thing). Kept apart from the
  // marks, so a change arriving late or again is known as such even when no mark is there
  // yet, or someone else changed it since.
  `
  create table page_mark_seen (
    page_id text not null,
    block text not null,
    item text not null,
    who text not null,
    seq integer not null,
    primary key (page_id, block, item, who)
  ) without rowid;
  `,
  // The group's guests (`who` is a Telegram account): people in the group who only read its
  // pages. Everyone else in the group may change a page's lists. And the changes made: each
  // with the rows as they were before it, so the newest can be taken back. `key` is the
  // page's own name for the change (sent again, it is the same change).
  `
  create table guests (
    who text primary key,
    name text not null
  ) without rowid;
  create table page_changes (
    id text primary key,
    page_id text not null,
    block text not null,
    key text not null,
    by text not null,
    name text not null,
    kind text not null,
    before text not null,
    undone integer not null default 0,
    at text not null
  ) without rowid;
  create unique index page_changes_key_idx on page_changes (page_id, key);
  create index page_changes_page_idx on page_changes (page_id, id);
  `,
  // Changes in the order they were made (`n` only grows; two ids made in one millisecond
  // say nothing of their order), and the names of the changes already dealt with, kept a
  // day apart from the record of changes, which holds only the newest few.
  `
  alter table page_changes add column n integer not null default 0;
  create index page_changes_n_idx on page_changes (page_id, n);
  create table page_edit_keys (
    page_id text not null,
    key text not null,
    at text not null,
    primary key (page_id, key)
  ) without rowid;
  create index page_edit_keys_at_idx on page_edit_keys (at);
  `,
  // The short notes kept for the group, which the bot's own answers are handed (replies.ts).
  // `by` is 'bot' (it kept one while answering; `name` is who it was answering) or a user id
  // (someone who has the group linked added it). At most NOTES_MAX: the oldest goes first.
  `
  create table notes (
    id text primary key,
    text text not null,
    by text not null,
    name text not null,
    at text not null
  ) without rowid;
  `,
  // A topic step offers topics as buttons: the topic behind each button shown, and the one
  // picked, which is where what the run makes is posted (no new topic is made then).
  `
  alter table form_runs add column option_topics text not null default '[]';
  alter table form_runs add column into_topic integer;
  `,
  // Deleting waits for the person's own tap in Telegram: what was asked for, how it stands,
  // and the private message that carries the buttons.
  `
  create table delete_requests (
    id text primary key,
    user_id text not null,
    source text not null,
    what text not null,
    topic_id text,
    summary text not null,
    state text not null,
    reason text,
    key text,
    dm_chat text,
    dm_tg_id integer,
    created_at text not null,
    expires_at text not null,
    decided_at text
  ) without rowid;
  create index delete_requests_user_idx on delete_requests (user_id, state);
  create index delete_requests_key_idx on delete_requests (user_id, key);
  create index delete_requests_created_idx on delete_requests (created_at);
  `,
  // Every key a request to delete was asked with, also one that found a request already
  // waiting for the same thing: its repeat is answered with that request for a day.
  `
  create table delete_request_keys (
    user_id text not null,
    key text not null,
    request_id text not null,
    created_at text not null,
    primary key (user_id, key)
  ) without rowid;
  create index delete_request_keys_created_idx on delete_request_keys (created_at);
  `,
  // A request can be for messages: which ones (Telegram's numbers), fixed when it was asked.
  // And the messages deleted in Telegram, so one told again by Telegram is not kept again.
  `
  alter table delete_requests add column targets text;
  create table gone_messages (
    tg_id integer primary key,
    at text not null
  ) without rowid;
  create index gone_messages_at_idx on gone_messages (at);
  `,
  // A form that posts a poll makes two messages: its words, then the poll. The first is noted
  // so that Create tapped again after the poll failed doesn't post the words twice.
  `
  alter table form_runs add column made_text_tg_id integer;
  `,
  // A page shows the choices under the posts of its topic: those posts are found by an index.
  `
  create index messages_buttons_idx on messages (topic, tg_id) where buttons is not null;
  `,
  // How far an approved delete of messages got, and how each went (Telegram's call for many
  // says nothing about which it deleted). And the numbers (never the words) of messages
  // under 48 hours old whose kept copy was erased, so a delete asked later can still reach
  // them in Telegram.
  `
  alter table delete_requests add column progress text;
  create table erased_ids (
    tg_id integer primary key,
    topic integer,
    at text not null
  ) without rowid;
  create index erased_ids_topic_idx on erased_ids (topic, at);
  create index erased_ids_at_idx on erased_ids (at);
  create index messages_at_idx on messages (at);
  create index delete_requests_state_idx on delete_requests (state, what);
  `,
  // Everything people in the group do that changes something (decision "Everything is kept"):
  // a row of a list put in, changed, moved or taken out, a tick, a pick, an answer under a
  // post, a vote. Who, what (as it was and as it is, in `what`), when. Never cut short: it
  // goes only when the thing itself is deleted (a post, a topic) or the group is unlinked.
  // `n` only grows, and is the order.
  `
  create table activity (
    id text primary key,
    n integer not null,
    at text not null,
    who text not null,
    name text not null,
    kind text not null,
    page_id text,
    tg_id integer,
    what text not null
  ) without rowid;
  create unique index activity_n_idx on activity (n);
  create index activity_page_idx on activity (page_id, n);
  create index activity_tg_idx on activity (tg_id);
  `,
  // What the bot still has to say in a page's topic about what people changed on it (decision
  // "The group is told"). A line (`kind` 'line') is said at once and then let go. A list's
  // changes by one person (`kind` 'list') are one line: `before` is the rows before their
  // first change, `due_at` when it is next said (ten minutes after their last change), `tg_id`
  // the line once posted, rewritten while they carry on before `until`.
  `
  create table page_tells (
    id text primary key,
    page_id text not null,
    kind text not null,
    block text not null default '',
    who text not null,
    name text not null,
    text text not null default '',
    before text,
    due_at text,
    tg_id integer,
    until text,
    tries integer not null default 0,
    at text not null
  ) without rowid;
  create index page_tells_due_idx on page_tells (due_at);
  create index page_tells_list_idx on page_tells (page_id, block, who);
  `,
  // The topic an answer or a vote was given in, kept with it: the group's older messages are
  // let go in time, and a topic that is deleted must still take all of its own with it.
  `
  alter table activity add column topic integer;
  create index activity_topic_idx on activity (topic);
  `,
  // The photos and videos of a page's media block (decision "Photos and videos on a page, kept
  // in Drive"): who added which file and when, never its bytes. `drive_id` is null until the
  // phone has sent the file and Drive has it (`state` 'pending' → 'ready').
  `
  create table page_media (
    id text primary key,
    page_id text not null,
    block text not null,
    who text not null,
    name text not null,
    file_name text not null,
    mime text not null,
    size integer not null default 0,
    drive_id text,
    state text not null default 'pending',
    at text not null,
    deleted_at text
  ) without rowid;
  create index page_media_page_idx on page_media (page_id, block, state, id);
  create unique index page_media_drive_idx on page_media (drive_id) where drive_id is not null;
  create index page_media_state_idx on page_media (state, at);
  `,
  // What each person wrote for themselves in a page's `own` block (decision "Each person's own
  // lines"): one row a person a block, theirs alone to change. `items` is a JSON list of lines.
  `
  create table page_own (
    page_id text not null,
    block text not null,
    who text not null,
    name text not null,
    role text not null default '',
    items text not null,
    at text not null,
    primary key (page_id, block, who)
  ) without rowid;
  `,
  // A picture the group's linker chose from their phone to go behind the top of a page
  // (decision "A picture behind the top, from a phone"): its bytes, made small on the phone.
  // `v` changes with each new picture, so a phone knows the one it holds is old.
  `
  create table page_backdrop (
    page_id text primary key,
    mime text not null,
    body blob not null,
    v text not null,
    at text not null
  );
  `,
  // Telegram's id for a picture a message carried (never the picture): the bot, asked by the
  // group's linker, can put it behind the top of a page.
  `alter table messages add column picture text;`,
  // Things people added from a page to one of its lists of things to do (decision "Things to do
  // added from the page"): kept apart from the page's words, so they stay when it is written afresh.
  `
  create table page_added (
    page_id text not null,
    block text not null,
    text text not null,
    who text not null,
    name text not null,
    at text not null,
    primary key (page_id, block, text)
  ) without rowid;
  `,
  // A list of things to do that takes things from the page is kept for the page (decision
  // "Things to do kept for the page"): every thing on it is a row here, in its place, with
  // who it is for and the day it is due. `page_kept` says which lists have been taken over.
  `
  alter table page_added add column pos integer not null default 0;
  alter table page_added add column for_id text;
  alter table page_added add column for_name text;
  alter table page_added add column due text;
  create table page_kept (
    page_id text not null,
    block text not null,
    primary key (page_id, block)
  ) without rowid;
  `,
  // The places the group knows by a name of its own (decision "Places the group knows"):
  // the names people write one by (a JSON list), what it is really called, and where it is.
  `
  create table places (
    id text primary key,
    names text not null,
    name text not null,
    address text not null,
    url text not null,
    by text not null,
    at text not null,
    deleted_at text
  ) without rowid;
  create index places_live on places (deleted_at);
  `,
  // A question the bot posted that asks whether a thing is taken off a page (decision "The bot
  // changes what a page says"): whose it is to answer, what goes (`off`, JSON), and what came of it.
  `
  create table bot_asks (
    tg_id integer primary key,
    page_id text not null,
    who text not null,
    name text not null,
    heading text not null,
    words text not null,
    off text not null,
    at text not null,
    state text not null
  );
  create index bot_asks_at_idx on bot_asks (at);
  `,
  // Photos and videos saved from the chat (decision "The bot saves photos and videos from the
  // chat"): of a message, Telegram's id for the file it carries and what it is, never the file;
  // of a saved one, the message it came from, so it is saved to a page once.
  `
  alter table messages add column media text;
  alter table page_media add column tg_id integer;
  create index page_media_tg_idx on page_media (page_id, tg_id);
  `,
  // Pages kept as patterns for new ones (decision "Pages from a pattern"): a name, and a page's
  // parts without what belonged to its one occasion.
  `
  create table page_templates (
    id text primary key,
    name_key text not null,
    name text not null,
    body text not null,
    by text not null,
    at text not null,
    deleted_at text
  ) without rowid;
  create unique index page_templates_live on page_templates (name_key) where deleted_at is null;
  `,
  // Money on a page (decision "Money on a page"): entries that are only ever added. `in`,
  // `out` and `pay` are amounts in paise; `undo` takes the entry named in `to_who` back; `who`
  // holds, in `what`, the people who share it from then on (a JSON list); `said` only records
  // that the whole was posted in the chat, and `how` that someone wrote how they like to be
  // paid (never what they wrote). The id is the one the phone gave, so one sent again
  // is the same entry.
  `
  create table page_money (
    id text primary key,
    page_id text not null,
    block text not null,
    kind text not null,
    what text not null default '',
    paise integer not null default 0,
    who text not null default '',
    to_who text not null default '',
    by text not null,
    by_name text not null,
    at text not null
  ) without rowid;
  create index page_money_block_idx on page_money (page_id, block, at);
  `,
  // How a person of the group likes to be paid (decision "Paying from the page"): theirs alone
  // to write, handed only to someone the page says owes them.
  `
  create table pay_details (
    who text primary key,
    name text not null,
    name_key text not null,
    upi text not null default '',
    bank text not null default '',
    at text not null
  ) without rowid;
  create index pay_details_name_idx on pay_details (name_key);
  `,
  // Amounts not confirmed yet (decision "Amounts not confirmed yet"): an entry may be a guess
  // (`rough`), lie somewhere up to `max_paise`, and be for each one who shares (`each`).
  `
  alter table page_money add column rough integer not null default 0;
  alter table page_money add column max_paise integer not null default 0;
  alter table page_money add column each integer not null default 0;
  `,
  // Each list on a page counts its own changes, and the group counts them all (decision
  // "A list counts its changes"): another app can ask what changed since a number.
  `
  create table list_revs (
    page_id text not null,
    block text not null,
    rev integer not null,
    seq integer not null,
    digest text not null,
    updated_at text not null,
    updated_by text,
    removed_at text,
    primary key (page_id, block)
  ) without rowid;
  create unique index list_revs_seq_idx on list_revs (seq);
  `,
  // The best of a page's photos and videos (decision "A page's photos, looked through"): a
  // mark anyone of the group sets or takes off, for everyone.
  `alter table page_media add column best integer not null default 0;`,
  // "Was that for me?" (decision "The bot hears what follows its answer"): the question the
  // bot posted (`tg_id`), the message it asks about, whose it is to answer, and what came of it.
  `
  create table reply_checks (
    tg_id integer primary key,
    msg_tg integer not null,
    topic integer,
    who text not null,
    name text not null,
    at text not null,
    state text not null
  );
  create index reply_checks_at_idx on reply_checks (at);
  `,
  // What the bot could not do, handed over to the person who linked the group (decision
  // "What the bot can't do goes to the main assistant"): who asked, where, in a line, and what
  // came of it.
  `
  create table handovers (
    id text primary key,
    msg_tg integer,
    topic integer,
    who text not null,
    name text not null,
    what text not null,
    at text not null,
    state text not null,
    note text not null default '',
    done_at text,
    said_at text
  ) without rowid;
  create index handovers_state_idx on handovers (state, at);
  `,
  // All of what the person said that "Was that for me?" asks about (a JSON list of message
  // numbers), so a Yes answers the whole of it.
  `alter table reply_checks add column msgs text;`,
];

/** A list of a page as another app reads it (decision "A list counts its changes"). */
export interface ListSeen {
  /** `<page>:<the list's key>`, the same for the list's life. */
  id: string;
  heading: string;
  /** The page it is on: its id, its title, and its moment and place when its top has them. */
  page: { id: string; title: string; at?: string; place?: string };
  /** Goes up by one with every change to this list. */
  rev: number;
  rows: ListRow[];
  updated_at: string;
  updated_by?: string;
}
export interface ListsSeen {
  role: "member" | "guest";
  title: string;
  /** Ask with this next time for what changed after it. */
  cursor: number;
  lists: ListSeen[];
  /** Lists that are gone (with their page, or taken off it), when asked what changed. */
  removed: string[];
}

/** A short mark of some words: the same words give the same mark (not a secret, not a lock). */
function digestOf(text: string): string {
  let a = 0x811c9dc5;
  let b = 0x1b873593;
  for (let i = 0; i < text.length; i++) {
    const c = text.charCodeAt(i);
    a = Math.imul(a ^ c, 0x01000193);
    b = Math.imul(b ^ c, 0x85ebca6b) ^ (b >>> 13);
  }
  return `${text.length}.${(a >>> 0).toString(36)}.${(b >>> 0).toString(36)}`;
}

/** One change to a page's money (`moneyPage`). */
export type MoneyAsk = {
  block: string;
  id: string;
  add?: {
    kind: "in" | "out" | "pay";
    what: string;
    paise: number;
    who: string;
    to?: string;
    /** Not confirmed yet; with `max_paise`, somewhere from `paise` up to it; `each`: for each one who shares. */
    rough?: boolean;
    max_paise?: number;
    each?: boolean;
  };
  was?: string;
  undo?: string;
  people?: MoneyPerson[];
  say?: boolean;
  /** How they themselves like to be paid, for the whole group; both empty takes it away. */
  details?: PayDetails;
};

/** How many of the things the pages offer "/help" tells (a message has a length). */
const HELP_FEATURES_MAX = 12;
/** A message's length limit is 4,096; the help stays under it. */
const HELP_MAX = 4000;
/** How long a request to delete waits for its Approve before it runs out. */
export const DELETE_REQUEST_MS = 30 * 60_000;
/** How long a request that is over is still told. */
const DELETE_REQUEST_KEPT_MS = 7 * 24 * 3600_000;
/** How many requests one person may have waiting in a group. */
const DELETE_REQUESTS_WAITING = 10;
/** How many messages one request may be for, and how many Telegram takes in one call. */
export const DELETE_MESSAGES_MAX = 1000;
/** How many messages one go deletes (one Telegram call each, within a run's limit of calls). */
const DELETE_MESSAGES_PER_RUN = 40;
/** How many goes in a row may fail to reach Telegram before the request is told as failed. */
const DELETE_MESSAGES_TRIES = 5;
/** Telegram deletes only messages younger than this. */
const DELETABLE_MS = 48 * 3600_000;
/** How long a message deleted in Telegram stays known as deleted. */
const GONE_MESSAGES_MS = 30 * 24 * 3600_000;

type DeleteRequestRow = {
  id: string;
  user_id: string;
  source: string;
  what: string;
  topic_id: string | null;
  summary: string;
  state: string;
  reason: string | null;
  key: string | null;
  dm_chat: string | null;
  dm_tg_id: number | null;
  created_at: string;
  expires_at: string;
  decided_at: string | null;
  targets: string | null;
  progress: string | null;
};

/** How an approved delete of messages is getting on: how far through its list, and how each went. */
type DeleteProgress = { next: number; deleted: number; missing: number; refused: number; tries: number };
/** How a finished delete of messages went, in the words of the private message. */
function deletedText(p: DeleteProgress, of: number): string {
  const left = p.refused
    ? ` ${p.refused} Telegram wouldn't delete (older than 48 hours, or the bot may not delete them) and they are still in the group.`
    : "";
  const missing = p.missing ? ` Telegram found ${p.missing} of them already gone.` : "";
  if (p.deleted === 0)
    return `Approved, but Telegram deleted none of the ${of}.${left}${missing} The bot must be an admin in the group who may delete messages, and Telegram deletes only messages under 48 hours old.`;
  return `Approved: Telegram deleted ${p.deleted} of ${of}.${left}${missing}`;
}

const progressOf = (r: { progress: string | null }): DeleteProgress =>
  r.progress === null
    ? { next: 0, deleted: 0, missing: 0, refused: 0, tries: 0 }
    : (JSON.parse(r.progress) as DeleteProgress);

/** What a request for messages is for: Telegram's numbers, the chat they count in, and the ids named. */
type DeleteTargets = { chat: string; ids: number[]; asked: string[] | null };
const targetsOf = (r: { targets: string | null }): DeleteTargets | null =>
  r.targets === null ? null : (JSON.parse(r.targets) as DeleteTargets);

/** A request to delete, as told to who asked: nothing of it happens before "done". */
export interface TelegramDeleteRequestView {
  id: string;
  what: "topic" | "kept" | "messages";
  topic_id: string | null;
  /** For messages: how many the request is for. */
  messages: number | null;
  /** For messages, once approved: how many Telegram deleted, found already gone (or never
   *  there), and would not delete (older than 48 hours, or the bot may not delete them). */
  deleted: number | null;
  not_found: number | null;
  refused: number | null;
  /** waiting | approved | done | declined | expired | failed | unsent */
  state: string;
  reason: string | null;
  created_at: string;
  expires_at: string;
  decided_at: string | null;
}

/** The newest messages kept per group; older ones are dropped as new ones arrive. */
export const KEEP_MESSAGES = 5000;
const TEXT_MAX = 4096;
/** How long a counted tap is remembered, so the same one delivered again changes nothing. */
const TAP_MEMORY_MS = 24 * 60 * 60 * 1000;
/**
 * A choice made on a page is kept among the taps as "it becomes this" rather than "tap this"
 * (a tap on what is already picked takes it back; a page says what it wants): below zero,
 * -1 for none and -2, -3… for the first choice, the second…
 */
const asSet = (choice: number | null) => (choice === null ? -1 : -choice - 2);
const setTo = (kept: number) => (kept === -1 ? null : -kept - 2);
/** How many times a failed drawing of a message's buttons is tried again before it is left. */
const REDRAW_TRIES = 8;
/** Votes held for a poll whose group isn't known yet: at most this many people. */
const HELD_VOTES = 500;
type HeldVote = { name: string; options: number[]; seq: number };
const SEND_TTL_MS = 24 * 3600_000;
/** Forms per group, kept runs, how long a run waits for its person, and how much one day may make. */
const FORMS_MAX = 20;
const RUNS_KEPT = 500;
const RUN_TTL_MS = 2 * 3600_000;
const CREATES_A_DAY = 30;
const MENTIONS_MAX = 20;
/** Answering when addressed: how long messages are gathered before one answer, and how many answers an hour. */
const REPLY_WAIT_MS = 4000;
/** How often "typing…" is shown again while an answer is written (Telegram keeps it ~5 s). */
const TYPING_EVERY_MS = 4000;
/** How many topics can have an answer waiting at once; more are not answered. */
const REPLY_TOPICS_WAITING = 5;
const REPLIES_PER_HOUR = 20;
/** A page asked for from a pattern: its name, the moment and place for its top, and settings that go before the pattern's. */
export type PatternAsk = {
  name: string;
  at?: string;
  place?: string;
  notify?: boolean;
  remind?: boolean;
  reminders?: string[];
  remind_skip?: string[];
};
/** How many patterns for pages a group keeps at most. */
const TEMPLATES_MAX = 50;
/** How many other pages a page that lists them reads at most. */
/** How many photos and videos one request may mark as the best, or unmark. */
export const MEDIA_BEST_MOST = 200;
const PAGES_LISTED = 1000;
/** Of the pages listed, how many of the soonest say what waits on them. */
const NEEDS_LISTED = 4;
const HELP_GAP_MS = 10_000;
const REPLY_DOWN = "I can't answer just now. Please try again in a while.";
const REPLY_OFF = `delete from _meta where key in ('reply_user', 'reply_pending', 'reply_sent', 'reply_last', 'reply_follow')`;
/** `maybe`: none of them named the bot or replied to it (they came after its answer). */
type ReplyPending = { tgIds: number[]; topic: number | null; maybe?: boolean };
/** A part of the chat where the bot just answered: the next few messages there may be for it. */
type ReplyFollow = { topic: number | null; until: number; left: number };
/** How many messages after an answer, and for how long, may be for the bot without naming it. */
export const FOLLOW_MESSAGES = 5;
const FOLLOW_MS = 15 * 60_000;
/** How many of those the model is asked about in an hour (each is a call), apart from answers. */
const FOLLOW_CHECKS_PER_HOUR = 30;
/** How long "Was that for me?" can be answered. */
const REPLY_CHECK_MS = 10 * 60_000;
type RunRow = {
  id: string;
  form_id: string;
  command: string;
  spec: string;
  from_id: string;
  from_name: string;
  start_tg_id: number | null;
  tg_id: number | null;
  topic: number | null;
  step: number;
  menu: number;
  back: number;
  awaiting: number;
  last_msg: number;
  options: string;
  answers: string;
  state: string;
  stage: string;
  note: string;
  made_topic: number | null;
  made_tg_id: number | null;
  made_text_tg_id: number | null;
  draw: number;
  rev: number;
  visit: number;
  cal: string;
  option_topics: string;
  into_topic: number | null;
  created_at: string;
  updated_at: string;
};

/** Something the bot could not do, handed over to whoever linked the group. */
export interface TelegramHandoverView {
  id: string;
  from: string;
  what: string;
  at: string;
  state: "open" | "done" | "dropped";
  /** The topic's name where it was asked ("" when not known yet); null outside topics. */
  topic: string | null;
  note?: string;
  done_at?: string;
}
const HANDOVER_MAX = 300;
const HANDOVERS_A_DAY = 20;

/** Whether the bot answers when addressed, in which voice, and the voices set up. */
export interface TelegramRepliesView {
  replies: boolean;
  /**
   * How the last time the bot was addressed went (never a word of it): answered | no_model
   * (`why` says which limit or failure) | nothing_said | nothing_asked | not_posted | turned_off.
   */
  last: {
    at: string;
    outcome: string;
    why?: string;
    /** The model that answered. */
    model?: string;
    /** The model asked first (Sonnet), when it did not answer, and why. */
    first_model?: { id: string; why: string };
  } | null;
  persona: string | null;
  personas: Persona[];
}

/** A note kept for the group. `from` is who the bot was answering when it kept it. */
export interface TelegramNoteView {
  id: string;
  text: string;
  from: string;
  by_bot: boolean;
  at: string;
}

/** A form as the people who linked the group see it. */
export type TelegramFormView = { id: string; command: string; updated_at: string } & FormSpec;
export interface TelegramFormEntryView {
  id: string;
  form_id: string;
  command: string;
  by: string;
  started_at: string;
  status: "created" | "in_progress" | "stopped" | "failed";
  answers: { label: string; value: string | null }[];
  topic_id: string | null;
  message_id: string | null;
}

export interface TelegramChat {
  id: string;
  title: string;
  type: string;
  /** The group has topics turned on. */
  forum?: boolean;
}

const TOPIC_NAME_MAX = 128;

/** Where the page that Telegram opens lives in this app (the address to give BotFather). */
export const TELEGRAM_APP_PATH = "/api/telegram/app";

/**
 * What a page's link carries after "startapp=": the group's key and the page's id (Telegram
 * allows letters, digits, "_" and "-"; a chat id's minus sign is written "n"). Neither is a
 * secret: the page is shown only to people Telegram says are in the group.
 */
export const pageParam = (key: string, pageId: string) => `${key.replace("-", "n")}_${pageId}`;
export function readPageParam(param: string | null): { key: string; pageId: string } | null {
  // "_v" and a number after the page's id names one of its views to open on (features.ts);
  // "_t" is how links posted before 2026-12-18 name one (its place among the named views only).
  // The page itself reads that, and here it is only let through.
  const m = /^(n?)(\d{1,20})_([0-9A-HJKMNP-TV-Z]{26})(?:_[tv]\d{1,2})?$/.exec(param ?? "");
  return m ? { key: `${m[1] ? "-" : ""}${m[2]}`, pageId: m[3]! } : null;
}

/** The start of every page link for a group; a page's id is added to it. */
export const pageLinkBase = (bot: string, key: string) =>
  `https://t.me/${bot}?startapp=${pageParam(key, "")}`;

export type { PageBody } from "./pages.ts";

/** A page as it is shown: its words, and its blocks with what people marked on them. */
export interface PageSeen {
  id: string;
  title: string;
  group: string;
  /** The group's other pages that are up (newest first), to move between them: the moment each counts down to, if any. */
  others: OtherPage[];
  /** The group's page that lists the others, where this is not it: the way back from any page. */
  home?: { id: string; title: string };
  sections: PageBody["sections"];
  blocks: BlockView[];
  /** Its reminders as they stand (pages.ts), where it has a moment; `can_set`: this person may add and take off. */
  reminders?: { items: string[]; can_set: boolean };
  /** The picture kept here to go behind its top (its `v`, to ask for it by), if there is one. */
  backdrop?: string;
  /** This person may choose that picture, or take it away: the group's linker alone. */
  can_backdrop?: boolean;
  /** The places the group knows by a name of its own; `can_set`: this person may add one and take one off. */
  places?: { items: PlaceRow[]; can_set: boolean };
  updated_at: string;
  /** For the person looking: the newest number any of their changes here carried. */
  seq?: number;
}

/** Changes kept per page (each holds the rows before it), for the record and for Undo. */
const CHANGES_KEPT = 20;
/** Changes to lists a group may make from its pages in a day (each leaves an audit line). */
const EDITS_A_DAY = 500;
/** What the bot is told when the steps it gave for a row cannot be kept. */
const STEPS_NO = `\`steps\` is at most ${STEPS_MAX} short names apart by commas (24 letters each), a few words about one in brackets after it (40).`;
/** The kinds of thing people do that are kept (decision "Everything is kept"). */
export type ActivityKind =
  | "list"
  | "tick"
  | "untick"
  | "pick"
  | "answer"
  | "vote"
  | "label"
  | "fact"
  | "time"
  | "media"
  | "remind"
  | "own"
  | "money"
  | "backdrop"
  | "event"
  | "line"
  | "place"
  | "todo";
/** The most a picture behind the top of a page may weigh (the phone makes it small first). */
export const BACKDROP_MAX = 600_000;
/** The heaviest file Telegram hands over to a bot. */
const MEDIA_SAVE_MAX = 20_000_000;
/** How many photos and videos one ask saves: each is several requests, and one ask has few to spend. */
const MEDIA_SAVE_AT_ONCE = 8;
/** How long photos sent in the chat wait before they are saved (the rest of an album comes meanwhile). */
const MEDIA_AUTO_WAIT_MS = 20_000;
/** How often one that could not be saved is tried again. */
const MEDIA_AUTO_TRIES = 3;
/** How far back "the ones they sent" reaches when no message was pointed at. */
const MEDIA_SAVE_BACK_MS = 6 * 3600_000;
/** What a link that takes a picture's bytes is signed for (never a block's name), and how long it lasts. */
export const BACKDROP_PUT = "#backdrop-put";
const BACKDROP_PUT_S = 600;
/** The slot a person's numbers for changes of that picture are kept under. */
const BACKDROP_SLOT = "#backdrop";
/** What kind of picture some bytes are, by how they start; null for anything else. */
function pictureKind(b: Uint8Array): string | null {
  if (b.length > 3 && b[0] === 0xff && b[1] === 0xd8 && b[2] === 0xff) return "image/jpeg";
  if (b.length > 8 && b[0] === 0x89 && b[1] === 0x50 && b[2] === 0x4e && b[3] === 0x47) return "image/png";
  if (
    b.length > 12 &&
    String.fromCharCode(b[0]!, b[1]!, b[2]!, b[3]!) === "RIFF" &&
    String.fromCharCode(b[8]!, b[9]!, b[10]!, b[11]!) === "WEBP"
  )
    return "image/webp";
  return null;
}
/** How long after someone's last change to a list the group is told of it, in one line. */
export const TELL_QUIET_MS = 10 * 60_000;
/** How long that line is rewritten, rather than a new one posted, when they carry on. */
export const TELL_SAME_MS = 30 * 60_000;
const TELL_TRIES = 5;
/** Photos and videos added in a run are told as one line, this long after the last one. */
export const TELL_MEDIA_MS = 2 * 60_000;
/** One thing someone in the group did: who, what, when. `what` holds how it was and how it is. */
export interface ActivityView {
  id: string;
  at: string;
  by: string;
  kind: ActivityKind;
  page_id?: string;
  /** The post it was done under (null once the group's older messages have been let go). */
  message_id?: string | null;
  what: ActivityWhat;
}
/** A list: its rows put in, taken out, changed, moved. A tick: the `item`. A pick, an answer, a vote: `from` and `to`. */
export type ActivityWhat = Partial<ListDiff> & {
  block?: string;
  change?: string;
  item?: string;
  from?: string | null | string[];
  to?: string | null | string[];
  in?: "chat" | "page";
};
/** Who may change a page's lists, and what was changed lately (never the words: who, what kind, when). */
export interface PageChangeView {
  by: string;
  kind: string;
  at: string;
  undone: boolean;
}

export interface TelegramPageView {
  id: string;
  title: string;
  /** The link that opens it inside Telegram (for people in the group). */
  link: string;
  /** The topic its post is in; null outside topics. */
  topic_id: string | null;
  updated_at: string;
}

/** A button under a message: with a `url` it opens that link; without, it is a choice to tap. */
export type ButtonInput = { text: string; url?: string };

/**
 * The buttons as Telegram draws them: each link on its own row, the choices side by side
 * (up to three; more go one per row), each choice with how many people picked it.
 */
export function keyboardOf(buttons: ButtonInput[], counts: Map<number, number>): Keyboard {
  const links: Keyboard = [];
  const choices: Keyboard[number] = [];
  buttons.forEach((b, i) => {
    if (b.url) return void links.push([{ text: b.text, url: b.url }]);
    const n = counts.get(i) ?? 0;
    choices.push({ text: n ? `${b.text} · ${n}` : b.text, callback_data: `c:${i}` });
  });
  const rows = choices.length <= 3 ? (choices.length ? [choices] : []) : choices.map((c) => [c]);
  return [...rows, ...links];
}

/** How long a question that asks whether a thing is taken off a page can be answered. */
export const BOT_ASK_MS = 10 * 60_000;
/** What such a question takes off when its asker says yes: enough to name the thing to the page's own method. */
type BotOff =
  | { type: "lines"; block: string; n?: number; was: string }
  | {
      type: "events";
      block: string;
      id: string;
      was?: { title: string; at: string };
      /** As it stood when asked about: one changed since is not taken off. */
      stood?: { title: string; at: string };
    }
  | { type: "checklist"; block: string; text: string }
  | { type: "list"; block: string; id: string; stood?: string };

/** A message as Telegram delivered it, already reduced to what is kept. */
export interface IncomingMessage {
  tgId: number;
  at: string;
  fromId: string | null;
  fromName: string;
  kind: string;
  text: string;
  replyTo: number | null;
  editedAt: string | null;
  /** Telegram's number for the topic it is in; null outside topics. */
  topic?: number | null;
  /** That topic's name as this message carried it (the name it was made with), if it did. */
  topicName?: string | null;
  /** Telegram's id for a picture it carries that could go behind the top of a page, if any. */
  picture?: string | null;
  /** The photo or video it carries, as kept (`mediaOf` in routes.ts): Telegram's id for it, never the file. */
  media?: string | null;
  /** A command it is ("/name", nothing after it), without the slash. */
  command?: string | null;
  /** It names the bot, or replies to something the bot said (Telegram's own marks for both). */
  addressed?: boolean;
  /** It is the "/persona" command: the name after it ("" when none was given). */
  persona?: string;
}

export type Incoming =
  | { type: "message"; message: IncomingMessage }
  | { type: "title"; title: string }
  /**
   * A topic was made, renamed, closed or opened again (only what is given changes). `seq` is
   * Telegram's number for the notice, which orders them however they arrive.
   */
  | { type: "topic"; topic: number; seq: number; name?: string; closed?: boolean }
  | { type: "left" }
  | { type: "joined" };

export interface TelegramMessageView {
  id: string;
  at: string;
  from: string;
  /** Posted through this app (by one of the people who linked the group). */
  from_bot: boolean;
  kind: string;
  text: string;
  reply_to: string | null;
  edited: boolean;
  /** The topic it is in (an id from the topics list); null outside topics. */
  topic_id: string | null;
  /** Link buttons under it. */
  links?: { text: string; url: string }[];
  /** Choice buttons under it, each with the people who picked it (one choice per person). */
  choices?: { text: string; people: string[] }[];
  /** A poll posted through here: its options, each with the people who voted for it. */
  poll?: { question: string; multiple: boolean; options: { text: string; people: string[] }[] };
}

export interface TelegramTopicView {
  id: string;
  name: string;
  closed: boolean;
  messages: number;
  last_message_at: string | null;
}

export interface TelegramGroupSummary {
  /** What the bot passed on to whoever linked the group and is still open (telegram_handovers). */
  handovers_open: number;
  title: string;
  type: string;
  /** The group has topics turned on. */
  topics: boolean;
  /** The bot is no longer in the group: nothing new arrives and nothing can be posted. */
  left: boolean;
  messages: number;
  last_message_at: string | null;
  /** The bot answers when it is addressed in the group, and in which voice (none: plainly). */
  replies: boolean;
  persona: string | null;
}

type Row = {
  id: string;
  tg_id: number;
  at: string;
  from_name: string;
  kind: string;
  text: string;
  reply_to: number | null;
  edited_at: string | null;
  by_user_id: string | null;
  topic: number | null;
  buttons: string | null;
};

type SendReceipt = {
  key: string;
  request_hash: string;
  state: string;
  response_json: string | null;
  created_at: string;
};

type WriteReceipt = { key: string; request_hash: string; response_json: string; created_at: string };
type Receipts = { sends: SendReceipt[]; writes: WriteReceipt[] };

/** How long a used link code is remembered here (codes last ten minutes; re-deliveries, hours). */
const CODE_MEMORY_MS = 3 * 24 * 60 * 60 * 1000;

/** A group's setup as it is copied into another group: its forms, voices, and whether the bot answers. */
export interface TelegramSetup {
  forms: { command: string; spec: FormSpec }[];
  personas: Persona[];
  persona: string | null;
  replies: boolean;
}

export class TelegramGroupObject extends DurableObject<Env> {
  /** The test-phase reset: erases everything this object holds (core/objects/storage.ts). */
  async wipe(): Promise<boolean> {
    return wipeStorage(this.ctx);
  }

  private sql: SqlStorage;
  /**
   * Names of topics on their way to Telegram right now (lower case). Held in memory: it only
   * matters while this object is waiting on Telegram, and the object stays up for that long.
   */
  private topicsBeingMade = new Set<string>();

  constructor(ctx: DurableObjectState, env: Env) {
    super(ctx, env);
    this.sql = ctx.storage.sql;
    ctx.blockConcurrencyWhile(async () => {
      migrate(this.sql, MIGRATIONS);
      // Once: pages put up before reminders were the usual thing get theirs to wait.
      // (An object with no page writes nothing here: one never used must hold nothing.)
      if (getMeta(this.sql, "reminders_set") === null) {
        const pages = this.sql
          .exec<{ id: string }>(`select id from pages where deleted_at is null`)
          .toArray();
        for (const p of pages) this.remindSet(p.id);
        if (pages.length) setMeta(this.sql, "reminders_set", "1");
      }
    });
  }

  private owners(): string[] {
    return this.sql
      .exec<{ user_id: string }>(`select user_id from owners`)
      .toArray()
      .map((r) => r.user_id);
  }

  /** Authorization lives here (architecture rule 3): only someone who linked this group. */
  private need(userId: string) {
    const row = this.sql.exec(`select 1 from owners where user_id = ?`, userId).toArray()[0];
    if (!row) throw new ObjectError("not_found", "No such Telegram group");
  }

  /**
   * Counts every change to who has this group linked. The list of groups (D1) is written with
   * this number and keeps only the newest, so a late or repeated write never undoes a newer one.
   */
  private linkSeq(): number {
    return Number(getMeta(this.sql, "link_seq") ?? "0");
  }

  private bumpLinkSeq() {
    setMeta(this.sql, "link_seq", String(this.linkSeq() + 1));
  }

  private setChat(chat: TelegramChat) {
    // A late word from the id the group had before it moved never puts that id back.
    if (getMeta(this.sql, "moved_from") === chat.id) return;
    if (getMeta(this.sql, "chat_id") !== chat.id) setMeta(this.sql, "chat_id", chat.id);
    if (chat.title && getMeta(this.sql, "title") !== chat.title) setMeta(this.sql, "title", chat.title);
    if (chat.type && getMeta(this.sql, "type") !== chat.type) setMeta(this.sql, "type", chat.type);
    if (chat.forum !== undefined && (getMeta(this.sql, "forum") === "1") !== chat.forum)
      setMeta(this.sql, "forum", chat.forum ? "1" : "0");
  }

  /**
   * Links the group to a person's account (they sent a link code in the group). `code` names
   * the redemption: the same one is applied here once, so a delivery of it that comes again
   * later (after the person took the group off) never puts the link back.
   */
  async link(
    userId: string,
    chat: TelegramChat,
    code?: string,
    /** For someone brought over in a move: whether the group has yet to be told about them. */
    untold?: boolean,
  ): Promise<{ title: string; already: boolean; key: string | null; seq: number; linked: boolean }> {
    const home = this.home();
    if (home) {
      // A code applied here before this became another name for the group stays applied: the
      // person was brought over then, so its repeat only asks how things stand.
      if (code && getMeta(this.sql, `code:${code}`) !== null)
        return { ...(await home.stub.linkState(userId)), key: home.key };
      return { ...(await home.stub.link(userId, chat, code, untold)), key: home.key };
    }
    return this.ctx.storage.transactionSync(() => {
      const state = (already: boolean) => ({
        title: getMeta(this.sql, "title") ?? "",
        already,
        key: null,
        seq: this.linkSeq(),
        linked: this.owners().includes(userId),
      });
      if (code) {
        this.sql.exec(
          `delete from _meta where key like 'code:%' and value < ?`,
          new Date(Date.now() - CODE_MEMORY_MS).toISOString(),
        );
        if (getMeta(this.sql, `code:${code}`) !== null) return state(this.owners().includes(userId));
        setMeta(this.sql, `code:${code}`, nowIso());
      }
      this.setChat(chat);
      // The bot is plainly in the group again if a code was read there.
      this.sql.exec(`delete from _meta where key = 'left_at'`);
      const already = this.owners().includes(userId);
      if (!already) {
        this.sql.exec(`insert into owners (user_id, linked_at) values (?, ?)`, userId, nowIso());
        this.bumpLinkSeq();
        // The group is told before anything said there is kept (a move brings people who
        // were already told, unless it says otherwise).
        if (code && (untold ?? !code.startsWith("move:"))) this.setUntold([...this.untold(), userId]);
        audit(
          this.sql,
          { userId, source: "system" },
          {
            action: "telegram.link",
            entityType: "telegram_group",
            entityId: chat.id,
            after: { user_id: userId },
          },
        );
      }
      return state(already);
    });
  }

  /**
   * People whose linking the group has not been told about yet (the bot's message there could
   * not be sent). Until it is, nothing said in the group is kept.
   */
  private untold(): string[] {
    return JSON.parse(getMeta(this.sql, "untold") ?? "[]") as string[];
  }

  private setUntold(ids: string[]) {
    const still = [...new Set(ids)].filter((id) => this.owners().includes(id));
    if (still.length) setMeta(this.sql, "untold", JSON.stringify(still));
    else this.sql.exec(`delete from _meta where key = 'untold'`);
  }

  async unannounced(): Promise<string[]> {
    const home = this.home();
    if (home) return home.stub.unannounced();
    return this.untold().filter((id) => this.owners().includes(id));
  }

  async announced(userId: string): Promise<void> {
    const home = this.home();
    if (home) return home.stub.announced(userId);
    this.setUntold(this.untold().filter((id) => id !== userId));
  }

  /** How things stand for this person, changing nothing. */
  async linkState(
    userId: string,
  ): Promise<{ title: string; already: boolean; key: string | null; seq: number; linked: boolean }> {
    const linked = this.owners().includes(userId);
    return {
      title: getMeta(this.sql, "title") ?? "",
      already: linked,
      key: null,
      seq: this.linkSeq(),
      linked,
    };
  }

  /**
   * Telegram gives a group a new chat id when it becomes a "supergroup". The group stays in
   * the object it was linked in (its people, its posting keys and its audit stay in one place,
   * so nothing has to be copied and no late request can undo another); the object under the
   * new id only points here and passes on what Telegram sends it.
   */
  private home(): { key: string; stub: DurableObjectStub<TelegramGroupObject> } | null {
    const key = getMeta(this.sql, "alias_of");
    return key ? { key, stub: this.env.TELEGRAM.getByName(`tg:${key}`) } : null;
  }

  /**
   * Something happened in the group. Kept only while someone has it linked; a repeat or an
   * out-of-order delivery is harmless (a message is one row by Telegram's id, and an older
   * copy never replaces a newer edit).
   */
  async receive(chat: TelegramChat, ev: Incoming): Promise<"kept" | "ignored" | "untold"> {
    const home = this.home();
    if (home) return home.stub.receive(chat, ev);
    if (!this.owners().length) return "ignored";
    // Nothing said is kept until the group has been told its messages are (the caller tries
    // to tell it again, then sends this once more).
    if (ev.type === "message" && this.untold().some((id) => this.owners().includes(id))) return "untold";
    // A late word from the id the group had before it moved changes nothing.
    if (getMeta(this.sql, "moved_from") === chat.id) return "ignored";
    // Telegram telling again what was since erased here (a deleted topic, or anything from
    // before the group was cleared) brings nothing back.
    const cleared = Number(getMeta(this.sql, "cleared_upto") ?? "0");
    if (ev.type === "topic" && (this.goneTopics().includes(ev.topic) || ev.seq <= cleared)) return "ignored";
    if (ev.type === "message") {
      const m = ev.message;
      if (m.topic != null && this.goneTopics().includes(m.topic)) return "ignored";
      if (m.tgId <= cleared) return "ignored";
      if (this.sql.exec(`select 1 from gone_messages where tg_id = ?`, m.tgId).toArray().length)
        return "ignored";
    }
    let forms: { start: string | null; draw: string[] } = { start: null, draw: [] };
    const m0 = ev.type === "message" ? ev.message : null;
    /** The topics where the bot was addressed and will answer. */
    const told = new Set<number | null>();
    let maybe = false;
    let media = false;
    let voice: string | null = null;
    let menu = false;
    let app: { text: string; links: ButtonInput[] } | null = null;
    this.ctx.storage.transactionSync(() => {
      this.setChat(chat);
      if (ev.type === "left") return setMeta(this.sql, "left_at", nowIso());
      if (ev.type === "joined") return void this.sql.exec(`delete from _meta where key = 'left_at'`);
      if (ev.type === "title") return setMeta(this.sql, "title", ev.title);
      if (ev.type === "topic") return this.seeTopic(ev.topic, ev);
      const m = ev.message;
      // Something said after the bot was last known to have left: it is plainly there again
      // (a bot put in its place, whose own notice of joining never reached here).
      const left = getMeta(this.sql, "left_at");
      if (left !== null && m.at > left) this.sql.exec(`delete from _meta where key = 'left_at'`);
      const seen = this.sql.exec(`select 1 from messages where tg_id = ?`, m.tgId).toArray().length > 0;
      // A topic is known from the first thing said in it (its name may come later).
      if (m.topic != null) this.seeTopic(m.topic, { found: m.topicName ?? "" });
      this.sql.exec(
        `insert into messages (id, tg_id, at, from_id, from_name, kind, text, reply_to, edited_at, topic, picture, media)
         values (?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?)
         on conflict (tg_id) do update set
           text = excluded.text, kind = excluded.kind, edited_at = excluded.edited_at,
           picture = excluded.picture, media = excluded.media
         where excluded.edited_at is not null
           and (messages.edited_at is null or excluded.edited_at > messages.edited_at)`,
        ulid(),
        m.tgId,
        m.at,
        m.fromId,
        m.fromName.slice(0, 200),
        m.kind,
        m.text.slice(0, TEXT_MAX),
        m.replyTo,
        m.editedAt,
        m.topic ?? null,
        m.picture ?? null,
        m.media ?? null,
      );
      this.prune();
      // A photo or video sent where a page keeps them is saved there by itself, a little
      // later (an album arrives as several messages) (decision "Photos sent in the chat go to the page").
      if (!seen && !m.editedAt && m.media && m.fromId && this.autoMediaPage(m.topic ?? null)) {
        const q = JSON.parse(getMeta(this.sql, "media_auto") ?? "[]") as number[];
        if (q.length < 200) setMeta(this.sql, "media_auto", JSON.stringify([...q, m.tgId]));
        setMeta(this.sql, "media_auto_at", String(Date.now()));
        media = true;
      }
      // A form's command starts a run; a line from someone whose run waits for one answers it.
      // Only a message arriving for the first time: one delivered again was dealt with then.
      if (!seen && !m.editedAt && m.fromId) {
        if (m.command) forms = this.formStart(m);
        else {
          const run = this.formTyped(m);
          if (run) forms = { start: null, draw: [run] };
        }
      }
      // The bot was addressed (once per message, however often it is delivered). A line a
      // form took as its answer was for the form, even when sent as a reply to the bot.
      // A command the bot acts on (its own, or a form's) is not a question to it as well, even
      // when it names the bot or replies to it.
      const forForm = forms.start !== null || forms.draw.length > 0;
      const ownCommand = m.persona !== undefined || m.command === "help" || m.command === "app";
      if (
        m.addressed &&
        !seen &&
        !m.editedAt &&
        !forForm &&
        !ownCommand &&
        this.noteAddressed(m.tgId, m.topic ?? null)
      )
        told.add(m.topic ?? null);
      // Not addressed, but said in a part of the chat where the bot just answered: one of the
      // next few there may be for it (decision "The bot hears what follows its answer"). A
      // reply to someone else's message is theirs, and a command or a form's line is not a word to it.
      else if (
        !m.addressed &&
        !seen &&
        !m.editedAt &&
        !forForm &&
        !m.command &&
        m.persona === undefined &&
        m.fromId &&
        m.text.trim() &&
        m.replyTo === null &&
        this.followTake(m.topic ?? null) &&
        this.noteAddressed(m.tgId, m.topic ?? null, true)
      )
        maybe = true;
      if (m.persona !== undefined && !m.editedAt && !seen) {
        const said = this.personaCommand(m);
        voice = said?.text ?? null;
        menu = said?.menu ?? false;
      }
      // "/help", unless a form made before it was the bot's own goes by that name.
      if (m.command === "help" && !seen && !m.editedAt && m.fromId && forms.start === null)
        voice = this.helpCommand(m.at);
      // "/app", the same way.
      if (m.command === "app" && !seen && !m.editedAt && m.fromId && forms.start === null)
        app = this.appCommand(m);
    });
    // Should the drawing be cut short (the object stopping mid-way), the alarm draws it.
    if (forms.draw.length && (await this.ctx.storage.getAlarm()) === null)
      await this.ctx.storage.setAlarm(Date.now() + 20_000);
    // The message is kept whatever becomes of the form's own message.
    await this.formAfter(forms).catch(() => undefined);
    if (media) await this.wakeBy(Date.now() + MEDIA_AUTO_WAIT_MS);
    // Pages put up before the day's sheet existed get theirs scheduled now, not at the next reminder.
    this.dayScan();
    this.statusScan();
    // Whether one that may be for the bot is is the model's to say: no "typing…" before then.
    if (maybe && !told.size) await this.wakeBy(Date.now() + REPLY_WAIT_MS);
    if (told.size) {
      await this.wakeBy(Date.now() + REPLY_WAIT_MS);
      // "typing…" from the first moment, so the group sees an answer is coming (the answer
      // waits a few seconds for more messages, then shows it again while the model writes).
      const chatId = getMeta(this.sql, "chat_id");
      if (chatId && this.replyRoom()) for (const topic of told) await sendTyping(this.env, chatId, topic);
    }
    // Every reply of the bot's shows "typing…" first (the owner, 2026-12-21: "typing indicator
    // on every reply"), also the ones to its own commands.
    if (voice || app) {
      const chatId = getMeta(this.sql, "chat_id");
      if (chatId) await sendTyping(this.env, chatId, m0?.topic ?? null);
    }
    if (voice && menu) await this.sayVoices(voice, m0?.topic ?? null).catch(() => undefined);
    else if (voice) await this.sayPlain(voice, m0?.topic ?? null).catch(() => undefined);
    const opened = app as { text: string; links: ButtonInput[] } | null;
    if (opened) await this.sayLinks(opened.text, opened.links, m0?.topic ?? null).catch(() => undefined);
    return "kept";
  }

  /**
   * Notes a topic. `name` and `closed` are news from Telegram, numbered by `seq` (the notice's
   * own number): each replaces what is known only when it is later than the news already
   * taken, so a notice that arrives late or again changes nothing. `found` is the name a
   * message carried (the one the topic was made with), used only while no news of a name has
   * come. Returns the topic's id here.
   */
  private seeTopic(
    topic: number,
    o: { seq?: number; name?: string; closed?: boolean; found?: string },
  ): string {
    this.sql.exec(
      `insert into topics (tg_id, id, name, created_at) values (?, ?, '', ?) on conflict (tg_id) do nothing`,
      topic,
      ulid(),
      nowIso(),
    );
    const seq = o.seq ?? 0;
    if (o.name !== undefined)
      this.sql.exec(
        `update topics set name = ?, name_seq = ? where tg_id = ? and name_seq < ?`,
        o.name.slice(0, TOPIC_NAME_MAX),
        seq,
        topic,
        seq,
      );
    else if (o.found)
      this.sql.exec(
        `update topics set name = ? where tg_id = ? and name = '' and name_seq = 0`,
        o.found.slice(0, TOPIC_NAME_MAX),
        topic,
      );
    if (o.closed !== undefined)
      this.sql.exec(
        `update topics set closed = ?, closed_seq = ? where tg_id = ? and closed_seq < ?`,
        o.closed ? 1 : 0,
        seq,
        topic,
        seq,
      );
    return this.sql.exec<{ id: string }>(`select id from topics where tg_id = ?`, topic).one().id;
  }

  /**
   * The group has a new chat id (and its message numbers start again there, so what was kept
   * under the old numbers is let go). A repeat changes nothing. False when nobody linked it.
   */
  async movedTo(to: TelegramChat): Promise<boolean> {
    return this.ctx.storage.transactionSync(() => {
      const was = getMeta(this.sql, "chat_id");
      // Already moved: a repeat goes on (someone may still be waiting to be brought over),
      // even if everyone here has since taken the group off.
      if (was === to.id && getMeta(this.sql, "moved_from") !== null) return true;
      if (!this.owners().length) return false;
      this.forgetMessages();
      if (was) setMeta(this.sql, "moved_from", was);
      this.setChat(to);
      return true;
    });
  }

  /**
   * This id becomes only another name for a group kept elsewhere. Anyone who linked the group
   * under this id in the meantime is handed over (returned here, and again on a repeat until
   * `handedOver`), so the group is one object: what this one kept is let go.
   */
  async aliasTo(key: string): Promise<{ userId: string; untold: boolean }[]> {
    return this.ctx.storage.transactionSync(() => {
      if (getMeta(this.sql, "alias_of") !== null)
        return JSON.parse(getMeta(this.sql, "handover") ?? "[]") as { userId: string; untold: boolean }[];
      const waiting = this.untold();
      const owners = this.owners().map((userId) => ({ userId, untold: waiting.includes(userId) }));
      if (owners.length) {
        this.sql.exec(`delete from owners`);
        this.forgetMessages();
        this.sql.exec(`delete from pages`);
        this.sql.exec(`delete from page_marks`);
        this.sql.exec(`delete from page_own`);
        this.sql.exec(`delete from page_money`);
        this.sql.exec(`delete from pay_details`);
        this.sql.exec(`delete from page_added`);
        this.sql.exec(`delete from page_kept`);
        this.sql.exec(`delete from places`);
        this.sql.exec(`delete from bot_asks`);
        this.sql.exec(`delete from reply_checks`);
        this.sql.exec(`delete from handovers`);
        this.sql.exec(`delete from page_backdrop`);
        this.sql.exec(`delete from page_mark_seen`);
        this.sql.exec(`delete from guests`);
        this.sql.exec(`delete from notes`);
        this.sql.exec(`delete from page_changes`);
        this.forgetLists();
        this.sql.exec(`delete from page_edit_keys`);
        this.sql.exec(`delete from activity`);
        this.sql.exec(`delete from page_tells`);
        this.sql.exec(`delete from page_media`);
        this.sql.exec(`delete from forms`);
        this.sql.exec(`delete from form_runs`);
        this.bumpLinkSeq();
        setMeta(this.sql, "linked_gen", String(Number(getMeta(this.sql, "linked_gen") ?? "0") + 1));
        setMeta(this.sql, "handover", JSON.stringify(owners));
        this.sql.exec(`delete from _meta where key = 'untold'`);
      }
      setMeta(this.sql, "alias_of", key);
      return owners;
    });
  }

  async handedOver(): Promise<void> {
    this.ctx.storage.transactionSync(() => {
      this.sql.exec(`delete from _meta where key = 'handover'`);
      this.sql.exec(`delete from sends`);
    });
  }

  /**
   * What was posted through this id before it became another name for the group: the keys go
   * with the people, so the same request sent again is answered, not posted again.
   */
  async receipts(): Promise<Receipts> {
    return {
      sends: this.sql
        .exec<SendReceipt>(`select key, request_hash, state, response_json, created_at from sends`)
        .toArray(),
      // Finished writes too (taking the group off): the same request sent again after the
      // group is brought together must be answered, not applied to a newer link.
      writes: this.sql
        .exec<WriteReceipt>(`select key, request_hash, response_json, created_at from _idempotency`)
        .toArray(),
    };
  }

  async adoptReceipts(rows: Receipts): Promise<void> {
    this.ctx.storage.transactionSync(() => {
      for (const r of rows.sends)
        this.sql.exec(
          `insert into sends (key, request_hash, state, response_json, created_at)
           values (?, ?, ?, ?, ?) on conflict (key) do nothing`,
          r.key,
          r.request_hash,
          r.state,
          r.response_json,
          r.created_at,
        );
      for (const r of rows.writes)
        this.sql.exec(
          `insert into _idempotency (key, request_hash, response_json, created_at)
           values (?, ?, ?, ?) on conflict (key) do nothing`,
          r.key,
          r.request_hash,
          r.response_json,
          r.created_at,
        );
    });
  }

  /** Topics deleted from here (Telegram's numbers, never given out again): the newest two hundred. */
  private goneTopics(): number[] {
    return JSON.parse(getMeta(this.sql, "gone_topics") ?? "[]") as number[];
  }

  /** Everything kept of what was said and done in the group (not who linked it). */
  private forgetMessages() {
    for (const table of [
      "messages",
      "topics",
      "answers",
      "taps",
      "polls",
      "poll_votes",
      "gone_messages",
      "erased_ids",
    ])
      this.sql.exec(`delete from ${table}`);
    // The marks of what was erased go with the numbers they were about (a group that moved
    // counts its messages from one again), and so does the voices list "/persona" posted: its
    // buttons do nothing from here on.
    this.sql.exec(
      `delete from _meta where key in ('reply_pending', 'cleared_upto', 'gone_topics', 'voices_menu', 'voice_taps', 'voices_redraw')`,
    );
    // What forms made is still told, without the messages it pointed at; runs under way stop.
    this.sql.exec(
      `update form_runs set state = case when state = 'done' then 'done' else 'cancelled' end,
         stage = '', draw = 0, awaiting = 0, tg_id = null, made_tg_id = null, made_text_tg_id = null, made_topic = null, into_topic = null,
         start_tg_id = null`,
    );
  }

  private prune() {
    const cut = this.sql
      .exec<{ tg_id: number }>(
        `select tg_id from messages order by tg_id desc limit 1 offset ?`,
        KEEP_MESSAGES,
      )
      .toArray()[0];
    if (!cut) return;
    this.sql.exec(
      `delete from poll_votes where poll_id in (select poll_id from polls where tg_id <= ?)`,
      cut.tg_id,
    );
    for (const table of ["messages", "answers", "taps", "polls"])
      this.sql.exec(`delete from ${table} where tg_id <= ?`, cut.tg_id);
  }

  async summary(userId: string): Promise<TelegramGroupSummary> {
    this.need(userId);
    const stats = this.sql
      .exec<{ n: number; last: string | null }>(`select count(*) as n, max(at) as last from messages`)
      .one();
    return {
      title: getMeta(this.sql, "title") ?? "",
      type: getMeta(this.sql, "type") ?? "group",
      topics: getMeta(this.sql, "forum") === "1",
      left: getMeta(this.sql, "left_at") !== null,
      messages: stats.n,
      last_message_at: stats.last,
      replies: getMeta(this.sql, "reply_user") !== null,
      persona: this.personaNow()?.name ?? null,
      handovers_open: this.sql
        .exec<{ n: number }>(`select count(*) as n from handovers where state = 'open'`)
        .one().n,
    };
  }

  private view(rows: Row[]): TelegramMessageView[] {
    const wanted = [...new Set(rows.map((r) => r.reply_to).filter((x): x is number => x !== null))];
    const ids = new Map<number, string>();
    for (const tg of wanted) {
      const hit = this.sql.exec<{ id: string }>(`select id from messages where tg_id = ?`, tg).toArray()[0];
      if (hit) ids.set(tg, hit.id);
    }
    const topics = new Map<number, string>();
    for (const tg of new Set(rows.map((r) => r.topic).filter((x): x is number => x !== null))) {
      const hit = this.sql.exec<{ id: string }>(`select id from topics where tg_id = ?`, tg).toArray()[0];
      if (hit) topics.set(tg, hit.id);
    }
    return rows.map((r) => ({
      id: r.id,
      at: r.at,
      from: r.from_name,
      from_bot: r.by_user_id !== null,
      kind: r.kind,
      text: r.text,
      reply_to: r.reply_to === null ? null : (ids.get(r.reply_to) ?? null),
      edited: r.edited_at !== null,
      topic_id: r.topic === null ? null : (topics.get(r.topic) ?? null),
      ...(r.buttons ? this.buttonsView(r.tg_id, JSON.parse(r.buttons) as ButtonInput[]) : {}),
      ...(r.kind === "poll" ? this.pollView(r.tg_id, r.text) : {}),
    }));
  }

  /** Who picked what under a message: choice index → names, in the order they tapped. */
  private answersOf(tgId: number): Map<number, string[]> {
    const picked = new Map<number, string[]>();
    for (const a of this.sql
      .exec<{
        choice: number;
        from_name: string;
      }>(
        `select choice, from_name from answers where tg_id = ? and choice is not null order by at, from_id`,
        tgId,
      )
      .toArray())
      picked.set(a.choice, [...(picked.get(a.choice) ?? []), a.from_name]);
    return picked;
  }

  private buttonsView(tgId: number, buttons: ButtonInput[]): Pick<TelegramMessageView, "links" | "choices"> {
    const picked = this.answersOf(tgId);
    const links = buttons.flatMap((b) => (b.url ? [{ text: b.text, url: b.url }] : []));
    const choices = buttons.flatMap((b, i) => (b.url ? [] : [{ text: b.text, people: picked.get(i) ?? [] }]));
    return { ...(links.length ? { links } : {}), ...(choices.length ? { choices } : {}) };
  }

  private pollView(tgId: number, question: string): Pick<TelegramMessageView, "poll"> {
    const poll = this.sql
      .exec<{
        poll_id: string;
        options: string;
        multiple: number;
      }>(`select poll_id, options, multiple from polls where tg_id = ?`, tgId)
      .toArray()[0];
    // A poll someone else posted in the group: only that it was one (its question is the text).
    if (!poll) return {};
    const people = (JSON.parse(poll.options) as string[]).map(() => [] as string[]);
    for (const v of this.sql
      .exec<{
        from_name: string;
        options: string;
      }>(`select from_name, options from poll_votes where poll_id = ? order by at, from_id`, poll.poll_id)
      .toArray())
      for (const i of JSON.parse(v.options) as number[]) people[i]?.push(v.from_name);
    return {
      poll: {
        question,
        multiple: poll.multiple === 1,
        options: (JSON.parse(poll.options) as string[]).map((text, i) => ({ text, people: people[i]! })),
      },
    };
  }

  /** The buttons under a message as they should be drawn now; null when it has none. */
  private keyboardNow(tgId: number): { chatId: string; keyboard: Keyboard } | null {
    const row = this.sql
      .exec<{ buttons: string | null }>(`select buttons from messages where tg_id = ?`, tgId)
      .toArray()[0];
    const chatId = getMeta(this.sql, "chat_id");
    if (!row?.buttons || !chatId) return null;
    const counts = new Map([...this.answersOf(tgId)].map(([i, names]) => [i, names.length]));
    return { chatId, keyboard: keyboardOf(JSON.parse(row.buttons) as ButtonInput[], counts) };
  }

  /**
   * Draws the buttons under a message again if they are waiting for it (a tap changed the
   * counts). Two people tapping at once each draw; the look at the counts after a drawing
   * decides whether it was the last word, so a slower one never leaves an older count
   * showing. A drawing that didn't reach Telegram stays waiting, and the alarm tries again.
   */
  async redraw(tgId: number): Promise<void> {
    const home = this.home();
    if (home) return home.stub.redraw(tgId);
    // One drawing of a message at a time: the next waits, then draws what stands then.
    const mine = (this.drawing.get(tgId) ?? Promise.resolve()).then(() => this.redrawNow(tgId));
    this.drawing.set(tgId, mine);
    try {
      await mine;
    } finally {
      if (this.drawing.get(tgId) === mine) this.drawing.delete(tgId);
    }
  }

  private drawing = new Map<number, Promise<void>>();

  private async redrawNow(tgId: number): Promise<void> {
    const waiting = () =>
      this.sql.exec<{ redraw: number }>(`select redraw from messages where tg_id = ?`, tgId).toArray()[0]
        ?.redraw ?? 0;
    try {
      for (let i = 0; i < 3 && waiting() > 0; i++) {
        const now = this.keyboardNow(tgId);
        if (!now) return void this.sql.exec(`update messages set redraw = 0 where tg_id = ?`, tgId);
        const drawn = JSON.stringify(now.keyboard);
        await editKeyboard(this.env, now.chatId, tgId, now.keyboard);
        const after = this.keyboardNow(tgId);
        if (!after || JSON.stringify(after.keyboard) === drawn)
          return void this.sql.exec(`update messages set redraw = 0 where tg_id = ?`, tgId);
      }
    } catch {
      // Left after a number of tries: the next tap draws it anyway.
      this.sql.exec(
        `update messages set redraw = case when redraw >= ? then 0 else redraw + 1 end where tg_id = ?`,
        REDRAW_TRIES,
        tgId,
      );
    }
    if (waiting() > 0) await this.ctx.storage.setAlarm(Date.now() + 30_000);
  }

  /** A person's choice under a message: their kept taps, played in Telegram's order. */
  private played(tgId: number, fromId: string, base: number | null) {
    let choice = base;
    const noted = new Map<string, boolean>();
    for (const t of this.sql
      .exec<{
        tap_id: string;
        choice: number;
      }>(`select tap_id, choice from taps where tg_id = ? and from_id = ? order by seq`, tgId, fromId)
      .toArray()) {
      choice = t.choice < 0 ? setTo(t.choice) : choice === t.choice ? null : t.choice;
      noted.set(t.tap_id, choice !== null);
    }
    return { choice, noted };
  }

  /**
   * Taps older than a day are let go; what they came to becomes what stood before the rest.
   * Only from the front of a person's taps in Telegram's order: an old tap that comes after
   * a newer-kept one in that order stays until that one goes too, so the order still holds.
   */
  private settleOldTaps() {
    const cut = new Date(Date.now() - TAP_MEMORY_MS).toISOString();
    for (const t of this.sql
      .exec<{
        tap_id: string;
        tg_id: number;
        from_id: string;
        choice: number;
      }>(
        `select tap_id, tg_id, from_id, choice from taps as t where at < ?1 and not exists (
           select 1 from taps as n
           where n.tg_id = t.tg_id and n.from_id = t.from_id and n.seq < t.seq and n.at >= ?1
         ) order by seq`,
        cut,
      )
      .toArray()) {
      this.sql.exec(
        `update answers set base = case when ?1 < 0 then ?2 when base is ?1 then null else ?1 end
         where tg_id = ?3 and from_id = ?4`,
        t.choice,
        t.choice < 0 ? setTo(t.choice) : null,
        t.tg_id,
        t.from_id,
      );
      this.sql.exec(`delete from taps where tap_id = ?`, t.tap_id);
    }
  }

  /**
   * Someone in the group tapped a choice under one of the bot's messages. One choice per
   * person per message: another tap moves it, the same one again takes it back. Returns the
   * few words they see. Telegram can deliver a tap twice, and two taps the wrong way round:
   * each is counted once (by Telegram's id for it), in Telegram's order (`seq`, the number
   * of the delivery), whenever it arrives.
   */
  async tap(
    chat: TelegramChat,
    tgId: number,
    from: { id: string; name: string },
    data: string,
    tapId: string,
    seq: number,
  ): Promise<{ toast: string; changed: boolean }> {
    const home = this.home();
    if (home) return home.stub.tap(chat, tgId, from, data, tapId, seq);
    const gone = { toast: "These buttons are no longer in use.", changed: false };
    if (!this.owners().length || getMeta(this.sql, "moved_from") === chat.id) return gone;
    const asked = (await this.replyCheckTap(tgId, from, data)) ?? (await this.botAskTap(tgId, from, data));
    if (asked) return asked;
    const done = this.ctx.storage.transactionSync(() => {
      const row = this.sql
        .exec<{ buttons: string | null }>(`select buttons from messages where tg_id = ?`, tgId)
        .toArray()[0];
      const index = /^c:(\d{1,2})$/.exec(data)?.[1];
      const buttons = row?.buttons ? (JSON.parse(row.buttons) as ButtonInput[]) : [];
      const button = index === undefined ? undefined : buttons[Number(index)];
      if (!button || button.url) return gone;
      const words = (noted: boolean) =>
        (noted ? `Noted: ${button.text}` : `Taken back: ${button.text}`).slice(0, 190);
      this.settleOldTaps();
      const had = this.sql
        .exec<{
          choice: number | null;
          base: number | null;
        }>(`select choice, base from answers where tg_id = ? and from_id = ?`, tgId, from.id)
        .toArray()[0];
      const base = had?.base ?? null;
      // The same tap delivered again, however many taps came since: already counted.
      const before = this.played(tgId, from.id, base);
      if (before.noted.has(tapId)) return { toast: words(before.noted.get(tapId)!), changed: false };
      const at = nowIso();
      this.sql.exec(
        `insert into taps (tap_id, tg_id, from_id, choice, seq, at) values (?, ?, ?, ?, ?, ?)
         on conflict (tap_id) do nothing`,
        tapId,
        tgId,
        from.id,
        Number(index),
        seq,
        at,
      );
      const now = this.played(tgId, from.id, base);
      this.sql.exec(
        `insert into answers (tg_id, from_id, from_name, choice, tap_id, at) values (?, ?, ?, ?, ?, ?)
         on conflict (tg_id, from_id) do update set
           choice = excluded.choice, from_name = excluded.from_name, tap_id = excluded.tap_id, at = excluded.at`,
        tgId,
        from.id,
        from.name.slice(0, 200),
        now.choice,
        tapId,
        at,
      );
      const changed = now.choice !== (had?.choice ?? null);
      if (changed) {
        this.sql.exec(`update messages set redraw = max(redraw, 1) where tg_id = ?`, tgId);
        const words = this.choiceWords(tgId);
        this.note(
          from,
          "answer",
          { tgId },
          { from: words(had?.choice ?? null), to: words(now.choice), in: "chat" },
        );
      }
      return { toast: words(now.noted.get(tapId) ?? false), changed };
    });
    // Should the drawing that follows never be asked for, the alarm does it.
    if (done.changed && (await this.ctx.storage.getAlarm()) === null)
      await this.ctx.storage.setAlarm(Date.now() + 20_000);
    return done;
  }

  /**
   * Someone voted in a poll posted through here (or took their vote back: no options).
   * Telegram sends the whole vote each time, with a number that grows with each delivery:
   * the vote with the highest number stands, whatever order they arrive in. A vote taken
   * back keeps its row (with nothing picked), so an older one arriving late stays out.
   */
  async vote(
    pollId: string,
    from: { id: string; name: string },
    options: number[],
    seq: number,
  ): Promise<void> {
    const home = this.home();
    if (home) return home.stub.vote(pollId, from, options, seq);
    if (!this.owners().length) return;
    this.ctx.storage.transactionSync(() => {
      const poll = this.sql
        .exec<{ options: string; tg_id: number }>(
          `select options, tg_id from polls where poll_id = ?`,
          pollId,
        )
        .toArray()[0];
      if (!poll) return;
      const all = JSON.parse(poll.options) as string[];
      const count = all.length;
      const picked = [...new Set(options)].filter((i) => Number.isInteger(i) && i >= 0 && i < count);
      const had = this.sql
        .exec<{
          options: string;
          seq: number;
        }>(`select options, seq from poll_votes where poll_id = ? and from_id = ?`, pollId, from.id)
        .toArray()[0];
      const was = had ? (JSON.parse(had.options) as number[]) : [];
      // The vote that stands changes only with a newer delivery, and only then is it kept.
      if ((!had || seq > had.seq) && [...was].sort().join() !== [...picked].sort().join()) {
        const words = (o: number[]) => o.map((i) => all[i] ?? "");
        this.note(from, "vote", { tgId: poll.tg_id }, { from: words(was), to: words(picked) });
      }
      this.sql.exec(
        `insert into poll_votes (poll_id, from_id, from_name, options, at, seq) values (?, ?, ?, ?, ?, ?)
         on conflict (poll_id, from_id) do update set
           options = excluded.options, from_name = excluded.from_name, seq = excluded.seq
         where excluded.seq > poll_votes.seq`,
        pollId,
        from.id,
        from.name.slice(0, 200),
        JSON.stringify(picked),
        nowIso(),
        seq,
      );
    });
  }

  /**
   * A small object named for a poll ("poll:<Telegram's poll id>") only remembers which group
   * the poll is in: Telegram's word of a vote names the poll, never the group. Votes that
   * arrived before it knew are kept here, and handed to the group now.
   */
  async pointPoll(key: string, pollId: string): Promise<void> {
    if (getMeta(this.sql, "poll_of") !== key) setMeta(this.sql, "poll_of", key);
    const held = JSON.parse(getMeta(this.sql, "held") ?? "{}") as Record<string, HeldVote>;
    const group = this.env.TELEGRAM.getByName(`tg:${key}`);
    // Handing one over twice is harmless (the group goes by each vote's number), so they are
    // let go only once all are there.
    for (const [id, v] of Object.entries(held))
      await group.vote(pollId, { id, name: v.name }, v.options, v.seq);
    this.ctx.storage.transactionSync(() => {
      const now = JSON.parse(getMeta(this.sql, "held") ?? "{}") as Record<string, HeldVote>;
      for (const [id, v] of Object.entries(held)) if (now[id]?.seq === v.seq) delete now[id];
      if (Object.keys(now).length) setMeta(this.sql, "held", JSON.stringify(now));
      else this.sql.exec(`delete from _meta where key = 'held'`);
    });
  }

  /**
   * Asked of the small object for a poll when a vote arrives: the group to give it to, or,
   * while that isn't known yet, the vote is kept here (the latest per person) and null comes
   * back.
   */
  async pollHomeOrHold(
    from: { id: string; name: string },
    options: number[],
    seq: number,
  ): Promise<string | null> {
    const key = getMeta(this.sql, "poll_of");
    if (key) return key;
    const held = JSON.parse(getMeta(this.sql, "held") ?? "{}") as Record<string, HeldVote>;
    const had = held[from.id];
    if (had ? had.seq >= seq : Object.keys(held).length >= HELD_VOTES) return null;
    held[from.id] = { name: from.name.slice(0, 200), options: options.slice(0, 12), seq };
    setMeta(this.sql, "held", JSON.stringify(held));
    return null;
  }

  /**
   * Tells the small object of each poll not yet findable where the poll is. Called right
   * after a poll is posted, and again by the alarm until it has worked.
   */
  private async pointPolls(): Promise<void> {
    const key = getMeta(this.sql, "chat_id");
    if (!key) return;
    try {
      for (;;) {
        const rows = this.sql
          .exec<{ poll_id: string }>(`select poll_id from polls where pointed = 0 order by tg_id limit 20`)
          .toArray();
        if (!rows.length) return;
        for (const { poll_id } of rows) {
          await this.env.TELEGRAM.getByName(`poll:${poll_id}`).pointPoll(key, poll_id);
          this.sql.exec(`update polls set pointed = 1 where poll_id = ?`, poll_id);
        }
      }
    } catch {
      await this.ctx.storage.setAlarm(Date.now() + 30_000);
    }
  }

  override async alarm(): Promise<void> {
    await this.pointPolls();
    for (const { tg_id } of this.sql
      .exec<{ tg_id: number }>(`select tg_id from messages where redraw > 0 order by tg_id limit 20`)
      .toArray())
      await this.redraw(tg_id);
    // Forms: a run left mid-way is carried on, and a run's message not yet drawn is drawn.
    for (const { id } of this.sql
      .exec<{ id: string }>(`select id from form_runs where draw > 0 or state = 'creating' limit 20`)
      .toArray())
      await this.formContinue(id).catch(() => undefined);
    await this.replyNow().catch(() => undefined);
    await this.mediaAutoNow().catch(() => undefined);
    // Pages put up before the day's sheet and the wrap existed get theirs, once.
    this.dayScan();
    // Once: the question posts of pages whose status changed before this existed are put right.
    this.statusScan();
    await this.statusEditsNow().catch(() => undefined);
    await this.tellNow().catch(() => undefined);
    // The voices list owed a drawing after a pick that Telegram didn't take.
    if (getMeta(this.sql, "voices_redraw") !== null) {
      const shown = JSON.parse(getMeta(this.sql, "voices_menu") ?? "null") as { tg: number } | null;
      if (shown) await this.redrawVoices(shown.tg).catch(() => undefined);
      else this.sql.exec(`delete from _meta where key = 'voices_redraw'`);
    }
    // An approved delete of messages with more left to delete carries on.
    for (const row of this.sql
      .exec<DeleteRequestRow>(`select * from delete_requests where state = 'approved' and what = 'messages'`)
      .toArray())
      if (!this.deleteWork.has(row.id)) await this.runApproved(row).catch(() => undefined);
    // More than one lot was waiting (or one came in meanwhile): the next lot soon.
    const more =
      this.sql.exec(`select 1 from messages where redraw > 0 limit 1`).toArray().length > 0 ||
      this.sql.exec(`select 1 from form_runs where draw > 0 or state = 'creating' limit 1`).toArray().length >
        0;
    if (more && (await this.ctx.storage.getAlarm()) === null)
      await this.ctx.storage.setAlarm(Date.now() + 1000);
    await this.tellWake();
  }

  /** The topic with this id; 404 when there is none. */
  private topicOf(id: string): { tg_id: number; name: string; closed: number } {
    const row = this.sql
      .exec<{ tg_id: number; name: string; closed: number }>(
        `select tg_id, name, closed from topics where id = ?`,
        id,
      )
      .toArray()[0];
    if (!row) throw new ObjectError("not_found", "No such topic in this group");
    return row;
  }

  /** The topics seen in this group (made here, or with something said in them since linking). */
  async topics(userId: string): Promise<{ topics: TelegramTopicView[] }> {
    this.need(userId);
    const rows = this.sql
      .exec<{ id: string; name: string; closed: number; n: number; last: string | null }>(
        `select t.id, t.name, t.closed,
           (select count(*) from messages m where m.topic = t.tg_id) as n,
           (select max(at) from messages m where m.topic = t.tg_id) as last
         from topics t order by t.tg_id`,
      )
      .toArray();
    return {
      topics: rows.map((r) => ({
        id: r.id,
        name: r.name,
        closed: r.closed === 1,
        messages: r.n,
        last_message_at: r.last,
      })),
    };
  }

  /**
   * Messages, oldest first. With nothing else, the newest `limit`; `before` pages back from a
   * message, `after` gives what came since one (for "anything new?").
   */
  async read(
    userId: string,
    o: { limit: number; before?: string; after?: string; topic?: string },
  ): Promise<{ messages: TelegramMessageView[]; more: boolean }> {
    this.need(userId);
    // Only one topic's messages ("general": the ones outside every topic).
    const where =
      o.topic === undefined
        ? { sql: "", args: [] as number[] }
        : o.topic === "general"
          ? { sql: " and topic is null", args: [] as number[] }
          : { sql: " and topic = ?", args: [this.topicOf(o.topic).tg_id] };
    const tgOf = (id: string) => {
      const row = this.sql
        .exec<{ tg_id: number }>(`select tg_id from messages where id = ?`, id)
        .toArray()[0];
      if (!row) throw new ObjectError("not_found", "No such message in this group (it may be too old)");
      return row.tg_id;
    };
    const cols = `id, tg_id, at, from_name, kind, text, reply_to, edited_at, by_user_id, topic, buttons`;
    let rows: Row[];
    if (o.after) {
      rows = this.sql
        .exec<Row>(
          `select ${cols} from messages where tg_id > ?${where.sql} order by tg_id asc limit ?`,
          tgOf(o.after),
          ...where.args,
          o.limit + 1,
        )
        .toArray();
      const more = rows.length > o.limit;
      return { messages: this.view(rows.slice(0, o.limit)), more };
    }
    rows = this.sql
      .exec<Row>(
        `select ${cols} from messages where tg_id < ?${where.sql} order by tg_id desc limit ?`,
        o.before ? tgOf(o.before) : Number.MAX_SAFE_INTEGER,
        ...where.args,
        o.limit + 1,
      )
      .toArray();
    const more = rows.length > o.limit;
    return { messages: this.view(rows.slice(0, o.limit).reverse()), more };
  }

  /**
   * Something done in Telegram as the bot, once per key (architecture rule 8): the key is
   * taken before Telegram is called, so a second request with it never does it again, and the
   * result is kept with it. It waits on Telegram, so this can't be one SQLite transaction.
   * `prepare` checks what a new request needs (a request already answered stays answered
   * without it); `keep` writes what Telegram did, and is told whether the group still has the
   * chat id it was done under.
   */
  private async outward<P, S, T>(o: {
    userId: string;
    key: string | null;
    hash: string;
    /** What it was, for the words of a failure: "message" / "posted", "topic" / "made". */
    thing: string;
    done: string;
    prepare: () => P;
    call: (chatId: string, p: P) => Promise<S>;
    keep: (s: S, p: P, sameChat: boolean) => T;
  }): Promise<T> {
    const { userId, key, hash, thing, done } = o;
    this.need(userId);
    if (key) {
      const taken = this.ctx.storage.transactionSync(() => {
        this.sql.exec(
          `delete from sends where created_at < ?`,
          new Date(Date.now() - SEND_TTL_MS).toISOString(),
        );
        const row = this.sql
          .exec<{
            request_hash: string;
            state: string;
            response_json: string | null;
          }>(`select request_hash, state, response_json from sends where key = ?`, key)
          .toArray()[0];
        return row ?? null;
      });
      if (taken) {
        if (taken.request_hash !== hash)
          throw new ObjectError("conflict", "This Idempotency-Key was already used for a different request", {
            reason: "idempotency_key_reused",
          });
        if (taken.state === "sent" && taken.response_json) return JSON.parse(taken.response_json) as T;
        // Done, and what was kept of it was since erased: its words are not told again, and it
        // is never done a second time for this key.
        if (taken.state === "erased")
          throw new ObjectError(
            "conflict",
            `This ${thing} was ${done}, and what was kept of it has since been erased. To do it again, send it as a new request.`,
            { reason: "erased" },
          );
        // Still "sending": on its way right now, or its outcome was never learnt (Telegram's
        // answer was lost, or this object stopped mid-way). Either way it is never sent again
        // for this key: a second copy in front of the whole group is worse than a missing one.
        throw new ObjectError(
          "conflict",
          `This ${thing} may already have been ${done} (Telegram's answer didn't arrive). Read the group to check; to do it again, send it as a new request.`,
          { reason: "send_outcome_unknown" },
        );
      }
    }
    // Only a new request needs the bot in the group; one already answered above stays answered.
    if (getMeta(this.sql, "left_at") !== null)
      throw new ObjectError("conflict", "The bot is no longer in this group. Add it again to post.");
    const chatId = getMeta(this.sql, "chat_id");
    if (!chatId) throw new ObjectError("not_found", "No such Telegram group");
    // Only now what the request names (a message replied to, a topic): a request already
    // answered above must stay answered even when that has since gone.
    const prepared = o.prepare();
    // The key is taken before Telegram is called (nothing waits between here and the look above).
    if (key)
      this.sql.exec(
        `insert into sends (key, request_hash, state, created_at) values (?, ?, 'sending', ?)`,
        key,
        hash,
        nowIso(),
      );
    // What a finished call must still find true (an unlink meanwhile erases and bumps this).
    const linked = getMeta(this.sql, "linked_gen") ?? "0";
    let result: S;
    try {
      result = await o.call(chatId, prepared);
    } catch (err) {
      // Refused before Telegram was asked to do anything: nothing was done, the key is free.
      if (err instanceof ObjectError) {
        if (key) this.sql.exec(`delete from sends where key = ? and state = 'sending'`, key);
        throw err;
      }
      const kind = err instanceof TelegramError ? err.kind : "unreachable";
      // No answer (a timeout, a dropped connection): Telegram may have done it. The key
      // stays taken, so the same request is never sent a second time.
      if (kind === "unreachable")
        throw new ObjectError(
          "conflict",
          `Telegram didn't answer, so the ${thing} may or may not have been ${done}. Read the group to check before doing it again.`,
          { reason: "send_outcome_unknown" },
        );
      // Telegram said no: nothing was done, so the same request can be tried again.
      if (key) this.sql.exec(`delete from sends where key = ? and state = 'sending'`, key);
      if (kind === "gone") {
        setMeta(this.sql, "left_at", nowIso());
        throw new ObjectError("conflict", "The bot is no longer in this group. Add it again to post.");
      }
      if (kind === "busy")
        throw new ObjectError(
          "rate_limited",
          "Telegram is limiting the bot right now. Try again in a minute.",
        );
      if (kind === "not_set_up") throw new ObjectError("conflict", "Telegram isn't set up for this app yet.");
      throw err;
    }
    return this.ctx.storage.transactionSync(() => {
      // The group was taken off while Telegram was answering: what was erased stays erased.
      if ((getMeta(this.sql, "linked_gen") ?? "0") !== linked || !this.owners().includes(userId))
        throw new ObjectError(
          "conflict",
          `Something kept of the group was erased, or the group was taken off your account, while this was being done. The ${thing} was ${done} in Telegram, and nothing of it is kept here.`,
        );
      const view = o.keep(result, prepared, getMeta(this.sql, "chat_id") === chatId);
      if (key)
        this.sql.exec(
          `update sends set state = 'sent', response_json = ? where key = ?`,
          JSON.stringify(view),
          key,
        );
      return view;
    });
  }

  /**
   * Words from the bot, under a picture when one is given. A picture Telegram would not take
   * (it could not fetch it just then) never costs the words: they go out alone.
   */
  private async post(
    chatId: string,
    text: string,
    replyTo: number | null,
    topic: number | null,
    keyboard: Keyboard | null,
    photo?: string,
  ): Promise<{ messageId: number; at: string }> {
    if (photo)
      try {
        return await sendPhoto(this.env, chatId, photo, text, replyTo, topic, keyboard);
      } catch (err) {
        if (!(err instanceof TelegramError) || err.kind !== "refused") throw err;
      }
    return sendMessage(this.env, chatId, text, replyTo, topic, keyboard);
  }

  /** A thing the pages can do, as it is shown in the chat: its words, its picture, and a button to a page that has it. */
  private featureShown(id: string): { text: string; photo: string; buttons: ButtonInput[] } | null {
    const f = this.featuresNow().find((x) => x.id === id);
    if (!f) return null;
    const bot = getMeta(this.sql, "bot");
    const chatId = getMeta(this.sql, "chat_id");
    const page = f.pages[0]!;
    return {
      text: featureWords(f),
      photo: featurePicture(this.env.BASE_URL, f.id),
      buttons:
        bot && chatId
          ? [
              {
                text: "Show me",
                url: `${pageLinkBase(bot, chatId)}${page.id}${page.tab ? `_v${page.tab}` : ""}`,
              },
            ]
          : [],
    };
  }

  /**
   * Shows the group how one thing is done on its pages (features.ts): the picture with the
   * thing to tap ringed, the steps under it, and a button that opens a page that has it. Only
   * what a page of the group offers as it stands.
   */
  async showFeature(
    actor: Actor,
    input: { feature: string; topic?: string; replyTo?: string },
    key: string | null,
  ): Promise<TelegramMessageView> {
    this.need(actor.userId ?? "");
    // The request is the thing asked for, not the words made from it: a retry stays the same
    // request when a newer page has the part by then, or the part moved to another view.
    const asked = {
      feature: input.feature,
      topic: input.topic ?? null,
      replyTo: input.replyTo ?? null,
    };
    const shown = this.featureShown(input.feature);
    if (!shown) {
      // Already posted for this key, and the page that had the part has since gone: a retry
      // still gets the answer it had.
      const was = key
        ? this.sql
            .exec<{
              request_hash: string;
              response_json: string | null;
            }>(`select request_hash, response_json from sends where key = ? and state = 'sent'`, key)
            .toArray()[0]
        : undefined;
      if (was?.response_json && was.request_hash === (await hashOf({ showFeature: asked })))
        return JSON.parse(was.response_json) as TelegramMessageView;
      throw new ObjectError(
        "not_found",
        FEATURES.some((f) => f.id === input.feature)
          ? "None of this group's pages has a part for that, so there is nothing to show. telegram_features lists what there is."
          : "No such thing. telegram_features lists what this group's pages can do.",
      );
    }
    return this.send(
      actor,
      {
        ...shown,
        asked: { showFeature: asked },
        ...(input.topic ? { topic: input.topic } : {}),
        ...(input.replyTo ? { replyTo: input.replyTo } : {}),
      },
      key,
    );
  }

  /** Posts in the group as the bot, in one of its topics when given. */
  async send(
    actor: Actor,
    /**
     * `photo`: the address of a picture the words go under (the app's own how-to pictures).
     * `asked`: what was asked for, when the words were made from it here: a retry is then the
     * same request whatever the words would read by now.
     */
    input: {
      text: string;
      replyTo?: string;
      topic?: string;
      buttons?: ButtonInput[];
      photo?: string;
      asked?: Record<string, unknown>;
    },
    key: string | null,
  ): Promise<TelegramMessageView> {
    const userId = actor.userId ?? "";
    try {
      return await this.outward({
        userId,
        key,
        hash: await hashOf(
          input.asked ?? {
            text: input.text,
            replyTo: input.replyTo ?? null,
            ...(input.topic ? { topic: input.topic } : {}),
            ...(input.buttons?.length ? { buttons: input.buttons } : {}),
            ...(input.photo ? { photo: input.photo } : {}),
          },
        ),
        thing: "message",
        done: "posted",
        prepare: () => {
          let replyTg: number | null = null;
          let topicTg: number | null = null;
          if (input.replyTo) {
            const row = this.sql
              .exec<{
                tg_id: number;
                topic: number | null;
              }>(`select tg_id, topic from messages where id = ?`, input.replyTo)
              .toArray()[0];
            if (!row) throw new ObjectError("not_found", "No such message to reply to in this group");
            replyTg = row.tg_id;
            // A reply goes where the message replied to is.
            topicTg = row.topic;
          }
          if (input.topic) {
            const topic = this.openTopic(input.topic);
            if (input.replyTo && topic !== topicTg)
              throw new ObjectError("conflict", "The message replied to is not in that topic");
            topicTg = topic;
          }
          return { replyTg, topicTg };
        },
        call: (chatId, p) =>
          this.post(
            chatId,
            input.text,
            p.replyTg,
            p.topicTg,
            input.buttons?.length ? keyboardOf(input.buttons, new Map()) : null,
            input.photo,
          ),
        keep: (sent, p, sameChat) => {
          const id = ulid();
          // The group got a new id while Telegram was answering: this was posted under the old
          // numbers, which are no longer kept (the request is still answered and remembered).
          if (sameChat) {
            this.sql.exec(
              `insert into messages (id, tg_id, at, from_id, from_name, kind, text, reply_to, by_user_id, topic, buttons)
               values (?, ?, ?, null, 'Bot', 'text', ?, ?, ?, ?, ?)
               on conflict (tg_id) do nothing`,
              id,
              sent.messageId,
              sent.at,
              input.text,
              p.replyTg,
              userId,
              p.topicTg,
              input.buttons?.length ? JSON.stringify(input.buttons) : null,
            );
            this.prune();
          }
          audit(this.sql, actor, {
            action: "telegram.send",
            entityType: "telegram_message",
            entityId: id,
            // Never the words: the audit says that a message was posted, not what it said.
            after: {
              tg_id: sent.messageId,
              chars: input.text.length,
              ...(input.buttons?.length ? { buttons: input.buttons.length } : {}),
            },
          });
          const view: TelegramMessageView = {
            id,
            at: sent.at,
            from: "Bot",
            from_bot: true,
            kind: "text",
            text: input.text,
            reply_to: input.replyTo ?? null,
            edited: false,
            topic_id:
              p.topicTg === null
                ? null
                : (this.sql
                    .exec<{ id: string }>(`select id from topics where tg_id = ?`, p.topicTg)
                    .toArray()[0]?.id ?? null),
            ...(input.buttons?.length ? this.buttonsView(sent.messageId, input.buttons) : {}),
          };
          return view;
        },
      });
    } catch (err) {
      if (err instanceof TelegramError)
        throw new ObjectError("internal", "Telegram didn't take the message. Nothing was posted.");
      throw err;
    }
  }

  /** The topic a new post is for: Telegram's number, or null; refuses a closed or unknown one. */
  private openTopic(id: string | undefined): number | null {
    if (!id) return null;
    const topic = this.topicOf(id);
    if (topic.closed)
      throw new ObjectError("conflict", "This topic is closed. Open it again in Telegram to post.");
    return topic.tg_id;
  }

  /**
   * Posts one of Telegram's own polls in the group, never anonymous (so the votes can be read
   * back here). Also returns Telegram's id for the poll, which the caller uses to find this
   * group when a vote arrives.
   */
  async poll(
    actor: Actor,
    input: { question: string; options: string[]; multiple: boolean; topic?: string },
    key: string | null,
  ): Promise<{ message: TelegramMessageView; poll_id: string }> {
    const userId = actor.userId ?? "";
    try {
      // Set before anything is posted: should this stop right after the poll is kept, the
      // alarm still makes it findable by its votes.
      if ((await this.ctx.storage.getAlarm()) === null) await this.ctx.storage.setAlarm(Date.now() + 20_000);
      const made = await this.outward({
        userId,
        key,
        hash: await hashOf({
          poll: input.question,
          options: input.options,
          multiple: input.multiple,
          topic: input.topic ?? null,
        }),
        thing: "poll",
        done: "posted",
        prepare: () => this.openTopic(input.topic),
        call: (chatId, topicTg) => sendPoll(this.env, chatId, input, topicTg),
        keep: (sent, topicTg, sameChat) => {
          const id = ulid();
          if (sameChat) {
            this.sql.exec(
              `insert into messages (id, tg_id, at, from_id, from_name, kind, text, by_user_id, topic)
               values (?, ?, ?, null, 'Bot', 'poll', ?, ?, ?)
               on conflict (tg_id) do nothing`,
              id,
              sent.messageId,
              sent.at,
              input.question,
              userId,
              topicTg,
            );
            this.sql.exec(
              `insert into polls (tg_id, poll_id, options, multiple, pointed) values (?, ?, ?, ?, 0)
               on conflict (tg_id) do nothing`,
              sent.messageId,
              sent.pollId,
              JSON.stringify(input.options),
              input.multiple ? 1 : 0,
            );
            this.prune();
          }
          audit(this.sql, actor, {
            action: "telegram.poll",
            entityType: "telegram_message",
            entityId: id,
            // Never the words: only that a poll was posted, and its size.
            after: { tg_id: sent.messageId, options: input.options.length },
          });
          const message: TelegramMessageView = {
            id,
            at: sent.at,
            from: "Bot",
            from_bot: true,
            kind: "poll",
            text: input.question,
            reply_to: null,
            edited: false,
            topic_id:
              topicTg === null
                ? null
                : (this.sql
                    .exec<{ id: string }>(`select id from topics where tg_id = ?`, topicTg)
                    .toArray()[0]?.id ?? null),
            poll: {
              question: input.question,
              multiple: input.multiple,
              options: input.options.map((text) => ({ text, people: [] })),
            },
          };
          return { message, poll_id: sent.pollId };
        },
      });
      await this.pointPolls();
      return made;
    } catch (err) {
      if (err instanceof TelegramError)
        throw new ObjectError("internal", "Telegram didn't take the poll. Nothing was posted.");
      throw err;
    }
  }

  /**
   * Makes a topic in the group (it must have topics turned on, and the bot must be an admin
   * there who may manage topics). A name already in use by an open topic is refused, with
   * that topic's id, so nothing is posted to a look-alike by mistake.
   */
  async createTopic(actor: Actor, input: { name: string }, key: string | null): Promise<TelegramTopicView> {
    const userId = actor.userId ?? "";
    const name = input.name.trim().slice(0, TOPIC_NAME_MAX);
    let reserved = false;
    try {
      return await this.outward({
        userId,
        key,
        hash: await hashOf({ topic: name }),
        thing: "topic",
        done: "made",
        prepare: () => {
          // Two requests for one name at the same moment: the second finds the first on its
          // way (Telegram is still answering, so there is no topic to point at yet).
          if (this.topicsBeingMade.has(name.toLowerCase()))
            throw new ObjectError("conflict", "A topic with this name is being made right now", {
              reason: "name_taken",
            });
          const same = this.sql
            .exec<{
              id: string;
            }>(`select id from topics where lower(name) = lower(?) and closed = 0 limit 1`, name)
            .toArray()[0];
          if (same)
            throw new ObjectError("conflict", "A topic with this name already exists in the group", {
              reason: "name_taken",
              topic_id: same.id,
            });
          this.topicsBeingMade.add(name.toLowerCase());
          reserved = true;
          return null;
        },
        call: (chatId) => createTopic(this.env, chatId, name),
        keep: (made, _p, sameChat) => {
          // Telegram's own notice of the new topic may have arrived first: one row either way
          // (the notice that a topic was made carries the topic's own number).
          const id = sameChat ? this.seeTopic(made.topic, { seq: made.topic, name }) : ulid();
          audit(this.sql, actor, {
            action: "telegram.topic_create",
            entityType: "telegram_topic",
            entityId: id,
            // Never the name: only that a topic was made.
            after: { tg_id: made.topic, chars: name.length },
          });
          return { id, name, closed: false, messages: 0, last_message_at: null };
        },
      });
    } catch (err) {
      if (err instanceof TelegramError)
        throw new ObjectError(
          "conflict",
          "Telegram didn't make the topic. The group needs topics turned on (group settings in Telegram), and the bot must be an admin there who may manage topics.",
          { reason: "topics_unavailable" },
        );
      throw err;
    } finally {
      if (reserved) this.topicsBeingMade.delete(name.toLowerCase());
    }
  }

  /**
   * Deletes a topic in Telegram, with everything said in it, and lets go of what was kept of
   * it here. The bot must be an admin who may delete messages.
   */
  async deleteTopic(
    actor: Actor,
    input: { topicId: string },
    key: string | null,
  ): Promise<{ topic_id: string; deleted: true }> {
    try {
      return await this.outward({
        userId: actor.userId ?? "",
        key,
        hash: await hashOf({ topic_delete: input }),
        thing: "topic",
        done: "deleted",
        prepare: () => this.topicOf(input.topicId).tg_id,
        call: (chatId, topic) => deleteTopic(this.env, chatId, topic),
        keep: (_s, topic, sameChat) => {
          if (sameChat) {
            const mine = `select tg_id from messages where topic = ?`;
            this.sql.exec(
              `delete from poll_votes where poll_id in (select poll_id from polls where tg_id in (${mine}))`,
              topic,
            );
            for (const table of ["answers", "taps", "polls", "activity"])
              this.sql.exec(`delete from ${table} where tg_id in (${mine})`, topic);
            // Answers and votes given there, however old (their messages may be long let go).
            this.sql.exec(`delete from activity where topic = ? and tg_id is not null`, topic);
            this.sql.exec(`delete from messages where topic = ?`, topic);
            setMeta(this.sql, "gone_topics", JSON.stringify([...this.goneTopics(), topic].slice(-200)));
            // A post on its way into the topic right now finds this changed when Telegram
            // answers, and keeps nothing (so does any other post in the group at that moment:
            // it is in Telegram, and told as not kept).
            setMeta(this.sql, "linked_gen", String(Number(getMeta(this.sql, "linked_gen") ?? "0") + 1));
            // The answers remembered for keyed posts hold those messages' words too.
            this.sql.exec(
              `update sends set state = 'erased', response_json = null
               where state = 'sent' and instr(response_json, ?) > 0`,
              `"topic_id":${JSON.stringify(input.topicId)}`,
            );
            this.sql.exec(`delete from topics where tg_id = ?`, topic);
            // A run whose words were posted there, its poll still to come, starts over: Create
            // then posts the words again where it makes the poll, never a poll on its own.
            this.sql.exec(
              `update form_runs set made_text_tg_id = null where made_topic = ? or into_topic = ?`,
              topic,
              topic,
            );
            // What forms made there is still told, without the topic it pointed at.
            this.sql.exec(`update form_runs set made_topic = null where made_topic = ?`, topic);
            // A form still being filled in keeps its pick: Create then says the topic is gone,
            // rather than posting somewhere the person didn't choose.
            this.sql.exec(
              `update form_runs set into_topic = null where into_topic = ? and state = 'done'`,
              topic,
            );
          }
          audit(this.sql, actor, {
            action: "telegram.topic_delete",
            entityType: "telegram_topic",
            entityId: input.topicId,
            after: { tg_id: topic },
          });
          return { topic_id: input.topicId, deleted: true as const };
        },
      });
    } catch (err) {
      if (err instanceof TelegramError)
        throw new ObjectError(
          "conflict",
          "Telegram didn't delete the topic. The bot must be an admin in the group who may delete messages, and the topic must still be there.",
          { reason: "topic_delete_unavailable" },
        );
      throw err;
    }
  }

  /**
   * Erases what is kept of the group here: its messages (with who tapped and voted), the
   * topics known, and what people filled in through its forms. The link, the forms, the
   * voices, the notes and the pages stay; nothing changes in Telegram.
   */
  async clearKept(
    actor: Actor,
    key: string | null,
  ): Promise<{ cleared: true; messages: number; entries: number }> {
    const userId = actor.userId ?? "";
    return idempotent(this.ctx.storage, key, await hashOf({ clear_kept: true }), () => {
      this.need(userId);
      const count = (table: string) =>
        this.sql.exec<{ n: number }>(`select count(*) as n from ${table}`).one().n;
      const [messages, entries] = [count("messages"), count("form_runs")];
      // Never lower than the mark of a clearing before it (nothing may have been said since).
      // Topic notices are numbered in the same row as messages, so they count too.
      const notices = this.sql
        .exec<{ n: number }>(`select coalesce(max(max(name_seq, closed_seq)), 0) as n from topics`)
        .one().n;
      const newest = Math.max(this.newestSeen(), notices, Number(getMeta(this.sql, "cleared_upto") ?? "0"));
      // Deleted topics stay known as deleted: one may have held a newer message than any left.
      const gone = this.goneTopics();
      const goneMessages = this.sql
        .exec<{ tg_id: number; at: string }>(`select tg_id, at from gone_messages`)
        .toArray();
      // Telegram can still delete what is under 48 hours old: those numbers stay (no words,
      // no names), so "delete everything outside topics" asked after this still reaches them.
      const since = new Date(Date.now() - DELETABLE_MS).toISOString();
      const deletable = this.sql
        .exec<{ tg_id: number; topic: number | null; at: string }>(
          `select tg_id, topic, at from messages where at > ?
           union select tg_id, topic, at from erased_ids where at > ?`,
          since,
          since,
        )
        .toArray();
      this.forgetMessages();
      for (const g of goneMessages)
        this.sql.exec(`insert into gone_messages (tg_id, at) values (?, ?)`, g.tg_id, g.at);
      for (const d of deletable)
        this.sql.exec(
          `insert into erased_ids (tg_id, topic, at) values (?, ?, ?) on conflict (tg_id) do nothing`,
          d.tg_id,
          d.topic,
          d.at,
        );
      setMeta(this.sql, "cleared_upto", String(newest));
      if (gone.length) setMeta(this.sql, "gone_topics", JSON.stringify(gone));
      this.sql.exec(`delete from form_runs`);
      // The answers remembered for keyed posts hold the messages' words too: those go, and
      // each key stays taken, so a repeat neither tells them again nor posts again.
      this.sql.exec(`update sends set state = 'erased', response_json = null where state = 'sent'`);
      // Whatever is on its way to Telegram right now (a post, a form's Create, a reply) finds
      // this changed when it comes back, and keeps nothing: what was erased stays erased.
      setMeta(this.sql, "linked_gen", String(Number(getMeta(this.sql, "linked_gen") ?? "0") + 1));
      audit(this.sql, actor, {
        action: "telegram.clear_kept",
        entityType: "telegram_group",
        entityId: getMeta(this.sql, "chat_id") ?? "",
        after: { messages, entries },
      });
      return { cleared: true as const, messages, entries };
    });
  }

  /**
   * Telegram's numbers of the messages a request is for: the ones named (each must be kept
   * here), or everything kept that is in no topic, newest first.
   */
  private messageTargets(ids: string[] | undefined): number[] {
    if (ids?.length) {
      const found = [...new Set(ids)].map((id) => {
        const row = this.sql
          .exec<{ tg_id: number }>(`select tg_id from messages where id = ?`, id)
          .toArray()[0];
        if (!row) throw new ObjectError("not_found", "No such message in this group");
        return row.tg_id;
      });
      return found.sort((a, b) => a - b);
    }
    // What is kept, and the numbers of what was erased here but Telegram can still delete.
    const all = this.sql
      .exec<{ tg_id: number }>(
        `select tg_id from messages where topic is null
         union select tg_id from erased_ids where topic is null and at > ?
         order by tg_id desc limit ?`,
        new Date(Date.now() - DELETABLE_MS).toISOString(),
        DELETE_MESSAGES_MAX,
      )
      .toArray()
      .map((r) => r.tg_id);
    if (!all.length)
      throw new ObjectError(
        "conflict",
        "Nothing is kept of this group outside its topics, so there is nothing to delete.",
        {
          reason: "nothing_to_delete",
        },
      );
    return all.sort((a, b) => a - b);
  }

  /**
   * Deletes messages in Telegram (for everyone), one at a time so Telegram says how each went,
   * at most DELETE_MESSAGES_PER_RUN in one go; the alarm carries on with the rest. What it
   * deleted, or found already gone, is let go of here; what it would not delete stays kept.
   * Each message's outcome is saved as it comes, so a go cut short carries on where it was.
   * Returns how the request now stands; `next` short of the list means more is to come.
   */
  private async deleteMessages(actor: Actor, t: DeleteTargets, requestId: string): Promise<DeleteProgress> {
    this.need(actor.userId ?? "");
    const chatId = getMeta(this.sql, "chat_id") ?? "";
    // The group got a new id from Telegram since this was asked: its messages are numbered
    // afresh, and the numbers approved would name other messages there.
    if (!t.chat || t.chat !== chatId)
      throw new ObjectError("conflict", "The group changed in Telegram since this was asked. Ask again.", {
        reason: "group_moved",
      });
    const read = () =>
      progressOf(
        this.sql
          .exec<{ progress: string | null }>(`select progress from delete_requests where id = ?`, requestId)
          .toArray()[0] ?? { progress: null },
      );
    const save = (p: DeleteProgress) =>
      this.sql.exec(`update delete_requests set progress = ? where id = ?`, JSON.stringify(p), requestId);
    for (let n = 0; n < DELETE_MESSAGES_PER_RUN; n++) {
      const p = read();
      const tg = t.ids[p.next];
      if (tg === undefined) break;
      let how: "deleted" | "missing" | "refused";
      try {
        how = await deleteOne(this.env, chatId, tg);
      } catch (err) {
        if (!(err instanceof TelegramError)) throw err;
        // The bot is no longer in the group: nothing more can be deleted.
        if (err.kind === "gone" || err.kind === "not_set_up")
          throw new ObjectError("conflict", "The bot is no longer in the group, so it can't delete there.", {
            reason: "messages_delete_unavailable",
          });
        // Telegram not reached, or busy: this go stops, and the next tries again.
        save({ ...p, tries: p.tries + 1 });
        if (p.tries + 1 >= DELETE_MESSAGES_TRIES)
          throw new ObjectError("conflict", "Telegram couldn't be reached to delete the messages.", {
            reason: "telegram_unreachable",
          });
        break;
      }
      // The group taken off, or moved, while Telegram was answering: nothing here is theirs now.
      if (getMeta(this.sql, "chat_id") !== chatId || !this.owners().includes(actor.userId ?? ""))
        return read();
      this.ctx.storage.transactionSync(() => {
        if (how !== "refused") {
          this.letGoOf(tg);
          // An answer the bot is working on right now was handed this message: when it comes
          // back it finds this changed, and neither says nor keeps anything (so does a post on
          // its way to Telegram at this moment: it is in Telegram, and told as not kept). Done
          // with each message, so the fence holds while the rest are still being deleted.
          setMeta(this.sql, "linked_gen", String(Number(getMeta(this.sql, "linked_gen") ?? "0") + 1));
          // Logged with the change itself, so whatever stops the run later leaves no change
          // unlogged. How it went, never a word of the message.
          audit(this.sql, actor, {
            action: "telegram.messages_delete",
            entityType: "telegram_group",
            entityId: chatId,
            after: { message: how === "deleted" ? "deleted" : "not_found" },
          });
        }
        save({
          next: p.next + 1,
          deleted: p.deleted + (how === "deleted" ? 1 : 0),
          missing: p.missing + (how === "missing" ? 1 : 0),
          refused: p.refused + (how === "refused" ? 1 : 0),
          tries: 0,
        });
      });
    }
    return read();
  }

  /** Lets go of everything kept of one message Telegram no longer has. In a transaction. */
  private letGoOf(tg: number) {
    this.sql.exec(
      `delete from gone_messages where at < ?`,
      new Date(Date.now() - GONE_MESSAGES_MS).toISOString(),
    );
    // The answer remembered for a keyed post holds that message's words too: it goes, and its
    // key stays taken, so a repeat neither tells them again nor posts again. Other keyed
    // posts keep their answers. So does a form's run whose words these were, its poll still to come.
    this.sql.exec(`update form_runs set made_text_tg_id = null where made_text_tg_id = ?`, tg);
    const kept = this.sql.exec<{ id: string }>(`select id from messages where tg_id = ?`, tg).toArray()[0];
    if (kept)
      this.sql.exec(
        `update sends set state = 'erased', response_json = null
         where state = 'sent' and instr(response_json, ?) > 0`,
        `"id":${JSON.stringify(kept.id)}`,
      );
    this.sql.exec(`delete from poll_votes where poll_id in (select poll_id from polls where tg_id = ?)`, tg);
    for (const table of ["answers", "taps", "polls", "messages", "erased_ids", "activity"])
      this.sql.exec(`delete from ${table} where tg_id = ?`, tg);
    this.sql.exec(
      `insert into gone_messages (tg_id, at) values (?, ?) on conflict (tg_id) do nothing`,
      tg,
      nowIso(),
    );
  }

  private linkerOf(userId: string): string | null {
    return (JSON.parse(getMeta(this.sql, "linker_tg") ?? "{}") as Record<string, string>)[userId] ?? null;
  }

  private deleteRequestView(r: DeleteRequestRow): TelegramDeleteRequestView {
    const waiting = r.state === "waiting";
    return {
      id: r.id,
      what: r.what as "topic" | "kept" | "messages",
      topic_id: r.topic_id,
      messages: targetsOf(r)?.ids.length ?? null,
      ...(r.what === "messages" && r.progress !== null
        ? { deleted: progressOf(r).deleted, not_found: progressOf(r).missing, refused: progressOf(r).refused }
        : { deleted: null, not_found: null, refused: null }),
      state: waiting && r.expires_at <= nowIso() ? "expired" : r.state,
      reason: r.reason,
      created_at: r.created_at,
      expires_at: r.expires_at,
      decided_at: r.decided_at,
    };
  }

  /**
   * Asks to delete a topic, or to erase what is kept of the group. Nothing is deleted here:
   * the bot writes to the person privately in Telegram (the account that sent their link
   * code) with Approve and Decline, and only their tap on Approve there deletes. Whoever
   * holds the person's token can ask, and can never approve.
   */
  async askDelete(
    actor: Actor,
    input:
      { what: "topic"; topicId: string } | { what: "kept" } | { what: "messages"; messageIds?: string[] },
    key: string | null,
  ): Promise<TelegramDeleteRequestView> {
    const userId = actor.userId ?? "";
    this.need(userId);
    const topicId = input.what === "topic" ? input.topicId : null;
    /** The messages named, as asked (none: everything outside topics). */
    const named =
      input.what === "messages" && input.messageIds?.length ? [...new Set(input.messageIds)].sort() : null;
    const rows = (where: string, ...args: (string | null)[]) =>
      this.sql
        .exec<DeleteRequestRow>(
          `select * from delete_requests where user_id = ? and ${where}`,
          userId,
          ...args,
        )
        .toArray();
    const remember = (requestId: string) => {
      if (key)
        this.sql.exec(
          `insert into delete_request_keys (user_id, key, request_id, created_at) values (?, ?, ?, ?)`,
          userId,
          key,
          requestId,
          nowIso(),
        );
    };
    if (key) {
      this.sql.exec(
        `delete from delete_request_keys where created_at < ?`,
        new Date(Date.now() - SEND_TTL_MS).toISOString(),
      );
      const taken = rows(
        `id = (select request_id from delete_request_keys where user_id = ? and key = ?)`,
        userId,
        key,
      )[0];
      if (taken) {
        // Looked up before the messages are: a request that is over (its messages gone) is
        // still told to a repeat. The same key must name the same messages, or none again.
        if (
          taken.what !== input.what ||
          taken.topic_id !== topicId ||
          (input.what === "messages" &&
            JSON.stringify(targetsOf(taken)?.asked ?? null) !== JSON.stringify(named))
        )
          throw new ObjectError("conflict", "This Idempotency-Key was already used for a different request", {
            reason: "idempotency_key_reused",
          });
        return this.deleteRequestView(taken);
      }
    }
    const linker = this.linkerOf(userId);
    if (!linker)
      throw new ObjectError(
        "conflict",
        "It isn't known which Telegram account is yours in this group, so the bot can't ask you to approve. Get a new link code and send /link with it in the group from your own Telegram account, then ask again.",
        { reason: "approver_unknown" },
      );
    const title = getMeta(this.sql, "title") ?? "";
    // Which messages, fixed now, and the chat they are numbered in: the tap approves these
    // there and no others.
    const fixed: DeleteTargets | null =
      input.what === "messages"
        ? {
            chat: getMeta(this.sql, "chat_id") ?? "",
            ids: this.messageTargets(named ?? undefined),
            asked: named,
          }
        : null;
    const targets = fixed ? JSON.stringify(fixed) : null;
    const count = (sql: string) => this.sql.exec<{ n: number }>(sql).one().n;
    const summary =
      input.what === "messages"
        ? `A request from your account asks to delete ${fixed!.ids.length} ${named ? "messages" : "messages that are not in any topic"} in "${title}": in Telegram itself, for everyone, and what was kept of them here. Telegram may leave some (ones older than 48 hours, for example). It can't be brought back.`
        : input.what === "topic"
          ? `A request from your account asks to delete the topic "${this.topicOf(input.topicId).name}" in "${title}": in Telegram itself, for everyone, with everything said in it. It can't be brought back.`
          : `A request from your account asks to erase what is kept here of "${title}": ${count(`select count(*) as n from messages`)} messages, ${count(`select count(*) as n from topics`)} topics and ${count(`select count(*) as n from form_runs`)} form entries. Nothing changes in Telegram itself. It can't be brought back.`;
    const now = nowIso();
    // The same thing asked again while its request still waits is that request: one message.
    const same = rows(
      `state = 'waiting' and expires_at > ? and what = ? and topic_id is ? and targets is ?`,
      now,
      input.what,
      topicId,
      targets,
    )[0];
    if (same) {
      remember(same.id);
      return this.deleteRequestView(same);
    }
    if (rows(`state = 'waiting' and expires_at > ?`, now).length >= DELETE_REQUESTS_WAITING)
      throw new ObjectError(
        "conflict",
        "Too many requests to delete are waiting for an answer in Telegram. Approve or decline those first.",
        { reason: "too_many_waiting" },
      );
    this.sql.exec(
      `delete from delete_requests where created_at < ?`,
      new Date(Date.now() - DELETE_REQUEST_KEPT_MS).toISOString(),
    );
    const id = ulid();
    const chatId = getMeta(this.sql, "chat_id") ?? "";
    this.sql.exec(
      `insert into delete_requests (id, user_id, source, what, topic_id, targets, summary, state, key, created_at, expires_at)
       values (?, ?, ?, ?, ?, ?, ?, 'waiting', ?, ?, ?)`,
      id,
      userId,
      actor.source,
      input.what,
      topicId,
      targets,
      summary,
      key,
      now,
      new Date(Date.now() + DELETE_REQUEST_MS).toISOString(),
    );
    remember(id);
    audit(this.sql, actor, {
      action: "telegram.delete_ask",
      entityType: "telegram_delete_request",
      entityId: id,
      after: {
        what: input.what,
        topic_id: topicId,
        ...(fixed ? { messages: fixed.ids.length } : {}),
      },
    });
    try {
      const sent = await sendMessage(
        this.env,
        linker,
        `${summary}\n\nApprove only if you asked for this. It runs out in 30 minutes.`,
        null,
        null,
        [
          [
            { text: "Approve", callback_data: `a:${chatId}:${id}:y` },
            { text: "Decline", callback_data: `a:${chatId}:${id}:n` },
          ],
        ],
      );
      this.sql.exec(
        `update delete_requests set dm_chat = ?, dm_tg_id = ? where id = ?`,
        linker,
        sent.messageId,
        id,
      );
    } catch (err) {
      if (!(err instanceof TelegramError)) throw err;
      // Never left waiting: a message that did arrive after all finds its request over.
      this.sql.exec(`update delete_requests set state = 'unsent', decided_at = ? where id = ?`, nowIso(), id);
      throw new ObjectError(
        "conflict",
        "The bot couldn't write to you in Telegram, so nothing was asked and nothing is deleted. Open the bot's own chat in Telegram and press Start, then ask again.",
        { reason: "approver_unreachable" },
      );
    }
    return this.deleteRequestView(rows(`id = ?`, id)[0]!);
  }

  /** How a request to delete stands, for the person who asked. */
  async deleteRequest(userId: string, id: string): Promise<TelegramDeleteRequestView> {
    this.need(userId);
    const row = this.sql
      .exec<DeleteRequestRow>(`select * from delete_requests where id = ? and user_id = ?`, id, userId)
      .toArray()[0];
    if (!row) throw new ObjectError("not_found", "No such request");
    return this.deleteRequestView(row);
  }

  /**
   * The person tapped Approve or Decline under the bot's private message. Only the Telegram
   * account the request was sent to counts, once, and only while the request still waits.
   * A tap delivered again after the deleting stopped half-way carries on under the same key,
   * so nothing is deleted twice.
   */
  async deleteTap(fromTgId: string, id: string, yes: boolean): Promise<{ toast: string }> {
    const home = this.home();
    if (home) return home.stub.deleteTap(fromTgId, id, yes);
    const gone = { toast: "This request isn't here any more." };
    const step = this.ctx.storage.transactionSync(
      (): { toast: string; row?: DeleteRequestRow; end?: string } => {
        const row = this.sql
          .exec<DeleteRequestRow>(`select * from delete_requests where id = ?`, id)
          .toArray()[0];
        if (!row || this.linkerOf(row.user_id) !== fromTgId || row.dm_chat !== fromTgId) return gone;
        const now = nowIso();
        const set = (state: string) =>
          this.sql.exec(`update delete_requests set state = ?, decided_at = ? where id = ?`, state, now, id);
        if (row.state === "approved")
          return yes ? { toast: "Approved", row } : { toast: "Already approved." };
        if (row.state !== "waiting")
          return { toast: row.state === "declined" ? "Already declined." : "This request is over." };
        if (row.expires_at <= now) {
          set("expired");
          return {
            toast: "This request ran out. Nothing was deleted.",
            row,
            end: "Ran out: nothing was deleted.",
          };
        }
        set(yes ? "approved" : "declined");
        audit(
          this.sql,
          { userId: row.user_id, source: "system" },
          {
            action: yes ? "telegram.delete_approve" : "telegram.delete_decline",
            entityType: "telegram_delete_request",
            entityId: id,
            after: { what: row.what },
          },
        );
        return yes
          ? { toast: "Approved", row }
          : { toast: "Declined. Nothing was deleted.", row, end: "Declined: nothing was deleted." };
      },
    );
    const row = step.row;
    if (!row) return { toast: step.toast };
    if (step.end) return this.endDeleteTap(row, step.end, step.toast);
    // Approve tapped again while the deleting is under way waits for that one: two of them
    // would each read the other's unfinished work as a failure.
    const under = this.deleteWork.get(id);
    if (under) return under.then(() => ({ toast: "Approved" }));
    return this.runApproved(row);
  }

  /** Runs an approved request: one at a time in a group, and never the same one twice at once. */
  private async runApproved(row: DeleteRequestRow): Promise<{ toast: string }> {
    const id = row.id;
    // One approved deleting at a time in a group: each fences what is on its way, and two at
    // once would fence each other out with their topics already gone from Telegram.
    const work = this.deleteChain.then(() => this.deleteNow(row));
    this.deleteChain = work.catch(() => undefined);
    this.deleteWork.set(id, work);
    try {
      return await work;
    } finally {
      this.deleteWork.delete(id);
    }
  }

  private deleteWork = new Map<string, Promise<{ toast: string }>>();
  private deleteChain: Promise<unknown> = Promise.resolve();

  /** The buttons go, and the private message says how it ended. Not reaching Telegram changes nothing. */
  private async endDeleteTap(row: DeleteRequestRow, end: string, toast: string): Promise<{ toast: string }> {
    if (row.dm_chat && row.dm_tg_id !== null)
      await editMessage(this.env, row.dm_chat, row.dm_tg_id, `${row.summary}\n\n${end}`, []).catch(
        () => false,
      );
    return { toast };
  }

  private async deleteNow(row: DeleteRequestRow): Promise<{ toast: string }> {
    const id = row.id;
    let end: string;
    let toast: string;
    {
      const actor: Actor = { userId: row.user_id, source: row.source as Actor["source"] };
      let reason: string | null = null;
      let done: DeleteProgress | null = null;
      const targets = targetsOf(row) ?? { chat: "", ids: [], asked: null };
      try {
        if (row.what === "topic")
          await this.deleteTopic(actor, { topicId: row.topic_id ?? "" }, `approve:${id}`);
        else if (row.what === "messages") {
          done = await this.deleteMessages(actor, targets, id);
          // More to come: the alarm carries on, and the private message says how far it got.
          if (done.next < targets.ids.length) {
            await this.wakeBy(Date.now() + (done.tries ? 30_000 : 1000));
            return this.endDeleteTap(
              row,
              `Approved: deleting. ${done.next} of ${targets.ids.length} done so far.`,
              "Deleting",
            );
          }
          // Telegram deleted none of them: that is told, never "done".
          if (done.deleted === 0) reason = "nothing_deleted";
        } else await this.clearKept(actor, `approve:${id}`);
      } catch (err) {
        const known = toAppError(err);
        if (!known) throw err;
        const details = known.details as { reason?: string } | undefined;
        reason = details?.reason ?? known.code;
      }
      this.sql.exec(
        `update delete_requests set state = ?, reason = ? where id = ? and state = 'approved'`,
        reason ? "failed" : "done",
        reason,
        id,
      );
      end =
        done && (reason === null || reason === "nothing_deleted")
          ? deletedText(done, targets.ids.length)
          : reason
            ? reason === "topic_delete_unavailable" || reason === "messages_delete_unavailable"
              ? "Approved, but Telegram didn't delete it. The bot must be an admin in the group who may delete messages."
              : "Approved, but it couldn't be done. Nothing more will be tried; ask again if it is still wanted."
            : row.what === "messages"
              ? deletedText(progressOf(row), targets.ids.length)
              : row.what === "topic"
                ? "Approved: the topic is deleted."
                : "Approved: what was kept is erased.";
      toast = reason ? "It couldn't be done." : "Done";
    }
    return this.endDeleteTap(row, end, toast);
  }

  /** Pins a kept message in the group, or takes its pin off. The bot must be an admin who may pin. */
  async setPin(
    actor: Actor,
    input: { messageId: string; pinned: boolean },
    key: string | null,
  ): Promise<{ message_id: string; pinned: boolean }> {
    try {
      return await this.outward({
        userId: actor.userId ?? "",
        key,
        hash: await hashOf({ pin: input }),
        thing: "pin",
        done: "changed",
        prepare: () => {
          const row = this.sql
            .exec<{ tg_id: number }>(`select tg_id from messages where id = ?`, input.messageId)
            .toArray()[0];
          if (!row) throw new ObjectError("not_found", "No such message in this group");
          return row.tg_id;
        },
        call: (chatId, tgId) => setPinned(this.env, chatId, tgId, input.pinned),
        keep: (_s, tgId) => {
          audit(this.sql, actor, {
            action: input.pinned ? "telegram.pin" : "telegram.unpin",
            entityType: "telegram_message",
            entityId: input.messageId,
            after: { tg_id: tgId },
          });
          return { message_id: input.messageId, pinned: input.pinned };
        },
      });
    } catch (err) {
      if (err instanceof TelegramError)
        throw new ObjectError(
          "conflict",
          "Telegram didn't change the pin. The bot must be an admin in the group who may pin messages, and the message must still be there.",
          { reason: "pin_unavailable" },
        );
      throw err;
    }
  }

  private pageView(
    r: { id: string; title: string; topic: number | null; updated_at: string },
    linkBase: string,
  ): TelegramPageView {
    return {
      id: r.id,
      title: r.title,
      link: `${linkBase}${r.id}`,
      topic_id:
        r.topic === null
          ? null
          : (this.sql.exec<{ id: string }>(`select id from topics where tg_id = ?`, r.topic).toArray()[0]
              ?.id ?? null),
      updated_at: r.updated_at,
    };
  }

  /** The start of this group's page links (the bot's name is noted when a page is posted). */
  private linkBase(groupKey: string): string {
    return pageLinkBase(getMeta(this.sql, "bot") ?? "", groupKey);
  }

  /** The pages posted in this group that are still up. */
  async pages(userId: string, groupKey: string): Promise<{ pages: TelegramPageView[] }> {
    this.need(userId);
    const linkBase = this.linkBase(groupKey);
    const rows = this.sql
      .exec<{
        id: string;
        title: string;
        topic: number | null;
        updated_at: string;
      }>(`select id, title, topic, updated_at from pages where deleted_at is null order by id`)
      .toArray();
    return { pages: rows.map((r) => this.pageView(r, linkBase)) };
  }

  /**
   * Puts a page up and posts it in the group: a message with one button that opens the page
   * inside Telegram. Once per key, like any post. Pinning is asked of Telegram after the post
   * and may be refused (the bot must be an admin who may pin); the post stands either way.
   */
  async postPage(
    actor: Actor,
    input: {
      title: string;
      body: PageBody;
      text?: string;
      topic?: string;
      pin: boolean;
      /** The page is made from a pattern: `body` is not read, and the pattern is looked up only for a new request. */
      from?: PatternAsk;
    },
    key: string | null,
    /** The name this group's object goes by (the page's link carries it). */
    groupKey: string,
  ): Promise<{ page: TelegramPageView; message: TelegramMessageView; pinned: boolean }> {
    const userId = actor.userId ?? "";
    const text = input.text ?? input.title;
    try {
      return await this.outward({
        userId,
        key,
        hash: await hashOf({
          page: input.title,
          // What was asked, where the words come from a pattern: the same request sent again is
          // the same request, whatever the pattern or the group's own lines have become since.
          body: input.from ?? input.body,
          text,
          topic: input.topic ?? null,
          pin: input.pin,
        }),
        thing: "page",
        done: "posted",
        // The page's id is made before the post: the button under the post carries its link.
        prepare: () => ({
          pageId: ulid(),
          topicTg: this.openTopic(input.topic),
          body: input.from ? this.patternPage(input.from) : input.body,
        }),
        call: async (chatId, p) => {
          // Asked of Telegram for each new post (a request already answered never gets here):
          // the page can't open until the bot's page inside Telegram is turned on in
          // BotFather, and a post whose button does nothing helps nobody.
          const bot = await botInfo(this.env).catch(() => {
            throw new ObjectError("conflict", "Telegram can't be reached right now. Nothing was posted.");
          });
          if (!bot.miniApp)
            throw new ObjectError(
              "conflict",
              `The bot's page inside Telegram isn't turned on yet. In Telegram, open @BotFather: /mybots, choose @${bot.username}, Bot Settings, Configure Mini App, Enable Mini App, and give it this address: ${this.env.BASE_URL}${TELEGRAM_APP_PATH}`,
              { reason: "mini_app_off" },
            );
          // Only the group's people may read a page, and Telegram only promises to say who
          // they are to a bot that is an admin there.
          const admin = await botIsAdmin(this.env, chatId).catch(() => {
            throw new ObjectError("conflict", "Telegram can't be reached right now. Nothing was posted.");
          });
          if (!admin)
            throw new ObjectError(
              "conflict",
              `The bot must be an admin in this group before a page can be posted: only then can it check that whoever opens the page is in the group. In the group's settings in Telegram, open Administrators and add @${bot.username}.`,
              { reason: "bot_not_admin" },
            );
          const linkBase = pageLinkBase(bot.username, groupKey);
          const button = { text: "Open", url: `${linkBase}${p.pageId}` };
          const sent = await sendMessage(
            this.env,
            chatId,
            text,
            null,
            p.topicTg,
            keyboardOf([button], new Map()),
          );
          const pinned = input.pin ? await pinMessage(this.env, chatId, sent.messageId) : false;
          return { ...sent, pinned, button, linkBase, bot: bot.username };
        },
        keep: (sent, p, sameChat) => {
          const id = ulid();
          const now = nowIso();
          if (getMeta(this.sql, "bot") !== sent.bot) setMeta(this.sql, "bot", sent.bot);
          this.sql.exec(
            `insert into pages (id, title, body, tg_id, topic, by_user_id, created_at, updated_at)
             values (?, ?, ?, ?, ?, ?, ?, ?)`,
            p.pageId,
            input.title,
            JSON.stringify(p.body),
            sameChat ? sent.messageId : null,
            p.topicTg,
            userId,
            now,
            now,
          );
          this.remindSet(p.pageId);
          if (sameChat) {
            this.sql.exec(
              `insert into messages (id, tg_id, at, from_id, from_name, kind, text, by_user_id, topic, buttons)
               values (?, ?, ?, null, 'Bot', 'text', ?, ?, ?, ?)
               on conflict (tg_id) do nothing`,
              id,
              sent.messageId,
              sent.at,
              text,
              userId,
              p.topicTg,
              JSON.stringify([sent.button]),
            );
            this.prune();
          }
          audit(this.sql, actor, {
            action: "telegram.page_post",
            entityType: "telegram_page",
            entityId: p.pageId,
            // Never the words: only that a page went up, and its size.
            after: {
              tg_id: sent.messageId,
              sections: p.body.sections.length,
              blocks: p.body.blocks?.length ?? 0,
              pinned: sent.pinned,
            },
          });
          const page = this.pageView(
            { id: p.pageId, title: input.title, topic: p.topicTg, updated_at: now },
            sent.linkBase,
          );
          const message: TelegramMessageView = {
            id,
            at: sent.at,
            from: "Bot",
            from_bot: true,
            kind: "text",
            text,
            reply_to: null,
            edited: false,
            topic_id: page.topic_id,
            links: [sent.button],
          };
          return { page, message, pinned: sent.pinned };
        },
      });
    } catch (err) {
      if (err instanceof TelegramError)
        throw new ObjectError("internal", "Telegram didn't take the post. Nothing was posted.");
      throw err;
    }
  }

  /** Replaces what a page says; its link and its post in the group stay as they are. */
  async updatePage(
    actor: Actor,
    input: { pageId: string; title: string; body: PageBody },
    key: string | null,
    groupKey: string,
  ): Promise<{ page: TelegramPageView }> {
    const userId = actor.userId ?? "";
    return idempotent(this.ctx.storage, key, await hashOf({ page_update: input }), () => {
      this.need(userId);
      const row = this.sql
        .exec<{ topic: number | null; body: string }>(
          `select topic, body from pages where id = ? and deleted_at is null`,
          input.pageId,
        )
        .toArray()[0];
      if (!row) throw new ObjectError("not_found", "No such page in this group");
      // The reminders the group set on the page stay when the new words say nothing of them.
      const was = JSON.parse(row.body) as PageBody;
      if (input.body.reminders === undefined && input.body.remind === undefined) {
        if (was.reminders) input.body.reminders = was.reminders;
        else if (was.remind === false) input.body.remind = false;
      }
      // Dated things people added from the page stay when it is written afresh (as they stand,
      // with the post that asks about each), unless the new words are sent to take their place.
      for (const b of input.body.blocks ?? []) {
        if (b.type !== "events") continue;
        const swap = b.items_replace === true;
        delete b.items_replace;
        const old = (was.blocks ?? []).find((o) => o.type === "events" && eventsKey(o) === eventsKey(b));
        if (swap || old?.type !== "events") continue;
        for (const o of old.items) {
          if (!o.who) continue;
          const at = b.items.findIndex((i) => i.title === o.title && i.at === o.at);
          if (at >= 0) b.items[at] = o;
          else b.items.push(o);
        }
      }
      // A list kept for the page keeps its things whatever the new words say of them, unless
      // they are sent to take their place (`items_replace`); one that no longer takes things
      // from the page is the page's words' again.
      this.bodied(input.pageId, was);
      for (const b of input.body.blocks ?? []) {
        if (b.type !== "checklist") continue;
        const swap = b.items_replace === true;
        delete b.items_replace;
        const name = blockKey(b)!;
        if (!this.keptLists(input.pageId).has(name)) continue;
        if (b.add !== true) {
          this.sql.exec(`delete from page_kept where page_id = ? and block = ?`, input.pageId, name);
          this.sql.exec(
            `delete from page_added where page_id = ? and block = ? and who = ''`,
            input.pageId,
            name,
          );
        } else if (swap) {
          const had = this.addedRows(input.pageId).filter((r) => r.block === name);
          for (const r of had)
            if (!b.items.includes(r.text))
              this.sql.exec(
                `delete from page_added where page_id = ? and block = ? and text = ?`,
                input.pageId,
                name,
                r.text,
              );
          b.items.forEach((text, i) =>
            this.sql.exec(
              `insert into page_added (page_id, block, text, who, name, at, pos) values (?1, ?2, ?3, '', '', ?4, ?5)
               on conflict (page_id, block, text) do update set pos = ?5`,
              input.pageId,
              name,
              text,
              nowIso(),
              i,
            ),
          );
        }
      }
      const now = nowIso();
      this.sql.exec(
        `update pages set title = ?, body = ?, updated_at = ? where id = ?`,
        input.title,
        JSON.stringify(input.body),
        now,
        input.pageId,
      );
      this.remindSet(input.pageId);
      this.statusSync(input.pageId);
      audit(this.sql, actor, {
        action: "telegram.page_update",
        entityType: "telegram_page",
        entityId: input.pageId,
        after: { sections: input.body.sections.length, blocks: input.body.blocks?.length ?? 0 },
      });
      // Written afresh: what was changed on the page before can no longer be taken back.
      this.sql.exec(`update page_changes set undone = 1 where page_id = ?`, input.pageId);
      // Marks on what the page no longer has go with it.
      // (Things people added from the page to a list of things to do stay while the list does.)
      for (const o of this.sql
        .exec<{ block: string }>(`select distinct block from page_added where page_id = ?`, input.pageId)
        .toArray())
        if (!(input.body.blocks ?? []).some((b) => b.type === "checklist" && blockKey(b) === o.block))
          this.sql.exec(`delete from page_added where page_id = ? and block = ?`, input.pageId, o.block);
      for (const o of this.sql
        .exec<{ block: string }>(`select block from page_kept where page_id = ?`, input.pageId)
        .toArray())
        if (!(input.body.blocks ?? []).some((b) => b.type === "checklist" && blockKey(b) === o.block))
          this.sql.exec(`delete from page_kept where page_id = ? and block = ?`, input.pageId, o.block);
      const kept = new Map(
        (this.bodied(input.pageId, input.body).blocks ?? []).map((b) => [
          blockKey(b),
          new Set(blockItems(b)),
        ]),
      );
      // The people who share a page's money, written anew with the page, are who shares it from
      // then on (a list set on the page meanwhile stays when the page's own did not change).
      for (const b of input.body.blocks ?? []) {
        if (b.type !== "money") continue;
        const old = (was.blocks ?? []).find((o) => o.type === "money" && blockKey(o) === blockKey(b));
        if (!old || old.type !== "money") continue;
        if (JSON.stringify(b.people ?? []) !== JSON.stringify(old.people ?? []))
          this.sql.exec(
            `insert into page_money (id, page_id, block, kind, what, by, by_name, at) values (?, ?, ?, 'who', ?, '', '', ?)`,
            ulid(),
            input.pageId,
            blockKey(b)!,
            JSON.stringify(b.people ?? []),
            nowIso(),
          );
      }
      // And what people wrote for themselves in a block the page no longer has.
      for (const o of this.sql
        .exec<{ block: string }>(`select distinct block from page_own where page_id = ?`, input.pageId)
        .toArray())
        if (!(input.body.blocks ?? []).some((b) => b.type === "own" && blockKey(b) === o.block))
          this.sql.exec(`delete from page_own where page_id = ? and block = ?`, input.pageId, o.block);
      // A part the page was written with and someone took off stays off, until the page is
      // written with something else for that name.
      for (const b of input.body.blocks ?? []) {
        if (b.type !== "own") continue;
        const old = (was.blocks ?? []).find((o) => o.type === "own" && blockKey(o) === blockKey(b));
        const before = old?.type === "own" ? (old.people ?? []) : [];
        for (const r of this.ownRows(input.pageId, blockKey(b)!)) {
          if (r.items.length) continue;
          const lower = r.name.trim().toLowerCase();
          const of = (all: typeof before) =>
            JSON.stringify(all.find((p) => p.name.trim().toLowerCase() === lower) ?? null);
          if (of(b.people ?? []) !== of(before))
            this.sql.exec(
              `delete from page_own where page_id = ? and block = ? and who = ?`,
              input.pageId,
              blockKey(b)!,
              r.who,
            );
        }
      }
      // So do the reminders of things to do that are no longer there.
      for (const t of this.sql
        .exec<{
          id: string;
          block: string;
          text: string;
        }>(`select id, block, text from page_tells where page_id = ? and kind = 'todo'`, input.pageId)
        .toArray())
        if (!kept.get(t.block)?.has(t.text)) this.sql.exec(`delete from page_tells where id = ?`, t.id);
      for (const m of this.pageMarks(input.pageId))
        if (!kept.get(m.block)?.has(m.item))
          this.sql.exec(
            `delete from page_marks where page_id = ? and block = ? and item = ?`,
            input.pageId,
            m.block,
            m.item,
          );
      for (const m of this.sql
        .exec<{
          block: string;
          item: string;
        }>(`select distinct block, item from page_mark_seen where page_id = ?`, input.pageId)
        .toArray())
        // (What they answered under a post from here, "pick:…", is not a block's: it stays.)
        if (
          !m.block.startsWith("pick:") &&
          m.block !== LABEL_SLOT &&
          !m.block.startsWith(FACT_SLOT) &&
          m.block !== TIME_SLOT &&
          m.block !== REMIND_SLOT &&
          !m.block.startsWith(TODO_SLOT) &&
          !m.block.startsWith(OWN_SLOT) &&
          !m.block.startsWith(ADD_SLOT) &&
          m.block !== BACKDROP_SLOT &&
          (!kept.has(m.block) || (m.item !== "" && !kept.get(m.block)!.has(m.item)))
        )
          this.sql.exec(
            `delete from page_mark_seen where page_id = ? and block = ? and item = ?`,
            input.pageId,
            m.block,
            m.item,
          );
      // A block that now takes one pick each: of several picks a person had there, their
      // newest stays. Their changes there count as one thing from now on, so the newest
      // number their phone gave any of them is the one a late change is held against.
      for (const b of input.body.blocks ?? []) {
        if (b.type !== "choices" || b.multiple) continue;
        const block = blockKey(b);
        this.sql.exec(
          `update page_marks set "on" = 0
           where page_id = ?1 and block = ?2 and "on" = 1 and exists (
             select 1 from page_marks n
             where n.page_id = ?1 and n.block = ?2 and n.who = page_marks.who and n."on" = 1
               and (n.seq > page_marks.seq or (n.seq = page_marks.seq and n.item > page_marks.item)))`,
          input.pageId,
          block,
        );
        this.sql.exec(
          `insert into page_mark_seen (page_id, block, item, who, seq)
           select page_id, block, '', who, max(seq) from page_mark_seen
           where page_id = ?1 and block = ?2 and item <> '' group by who
           on conflict (page_id, block, item, who) do update set
             seq = max(seq, excluded.seq)`,
          input.pageId,
          block,
        );
        this.sql.exec(
          `delete from page_mark_seen where page_id = ? and block = ? and item <> ''`,
          input.pageId,
          block,
        );
      }
      return {
        page: this.pageView(
          { id: input.pageId, title: input.title, topic: row.topic, updated_at: now },
          this.linkBase(groupKey),
        ),
      };
    });
  }

  /** Takes a page down: its link then says it is no longer there. The post in the group stays. */
  async removePage(actor: Actor, pageId: string, key: string | null): Promise<{ removed: true }> {
    const userId = actor.userId ?? "";
    return idempotent(this.ctx.storage, key, await hashOf({ page_remove: pageId }), () => {
      this.need(userId);
      const row = this.sql
        .exec(`select 1 from pages where id = ? and deleted_at is null`, pageId)
        .toArray()[0];
      if (!row) throw new ObjectError("not_found", "No such page in this group");
      this.sql.exec(`update pages set deleted_at = ? where id = ?`, nowIso(), pageId);
      this.sql.exec(`delete from page_marks where page_id = ?`, pageId);
      this.sql.exec(`delete from page_own where page_id = ?`, pageId);
      this.sql.exec(`delete from page_money where page_id = ?`, pageId);
      this.sql.exec(`delete from page_added where page_id = ?`, pageId);
      this.sql.exec(`delete from page_kept where page_id = ?`, pageId);
      this.sql.exec(`delete from page_backdrop where page_id = ?`, pageId);
      this.sql.exec(`delete from page_mark_seen where page_id = ?`, pageId);
      this.sql.exec(`delete from page_changes where page_id = ?`, pageId);
      this.sql.exec(`delete from page_edit_keys where page_id = ?`, pageId);
      this.sql.exec(`delete from page_tells where page_id = ?`, pageId);
      // The files stay in Drive, the owner's to keep or bin; the page's record of them goes.
      this.sql.exec(`delete from page_media where page_id = ?`, pageId);
      audit(this.sql, actor, {
        action: "telegram.page_remove",
        entityType: "telegram_page",
        entityId: pageId,
      });
      return { removed: true as const };
    });
  }

  /**
   * A page as someone who opened it inside Telegram sees it. Authorization lives here
   * (architecture rule 3): the page must be up, the group still linked, and Telegram must say
   * this person is in the group right now. Anything else is null (the caller answers 404).
   */
  async viewPage(pageId: string, viewerTgId: string): Promise<PageSeen | null> {
    const home = this.home();
    if (home) return home.stub.viewPage(pageId, viewerTgId);
    return (await this.pageFor(pageId, viewerTgId)) ? this.pageSeen(pageId, viewerTgId) : null;
  }

  private pageRow(pageId: string) {
    return this.owners().length
      ? (this.sql
          .exec<{
            title: string;
            body: string;
            topic: number | null;
            updated_at: string;
          }>(`select title, body, topic, updated_at from pages where id = ? and deleted_at is null`, pageId)
          .toArray()[0] ?? null)
      : null;
  }

  /** Whether this person may have this page: it is up, the group linked, and they are in it now. */
  private async pageFor(pageId: string, viewerTgId: string): Promise<boolean> {
    const chatId = getMeta(this.sql, "chat_id");
    if (!this.pageRow(pageId) || !chatId || getMeta(this.sql, "left_at") !== null) return false;
    if (!(await isMember(this.env, chatId, viewerTgId))) return false;
    // Looked at again after waiting on Telegram: it may have been taken down meanwhile.
    return this.pageRow(pageId) !== null && getMeta(this.sql, "left_at") === null;
  }

  private pageMarks(pageId: string): MarkRow[] {
    return this.sql
      .exec<MarkRow>(
        `select block, item, who, name, "on", at from page_marks where page_id = ? order by at, who`,
        pageId,
      )
      .toArray();
  }

  private pageSeen(pageId: string, viewer: string | null, moneyOpen = false): PageSeen | null {
    const page = this.pageRow(pageId);
    if (!page) return null;
    const body = this.bodied(pageId, JSON.parse(page.body) as PageBody);
    const blocks = body.blocks ?? [];
    const added = this.addedRows(pageId);
    const lister = blocks.find((b) => b.type === "pages");
    const wants = lister?.type === "pages" ? lister : null;
    // What their money adds up to: only where the page shows numbers, and never for a guest.
    const sums = !!wants?.numbers && (moneyOpen || (viewer !== null && this.mayEdit(viewer)));
    const dated = !!wants && (wants.next === true || wants.calendar === true);
    const listed: OtherPage[] = [];
    const listers = new Set<string>();
    const others: OtherPage[] = this.sql
      .exec<{
        id: string;
        title: string;
        body: string;
      }>(
        // A page that lists the others lists them all, soonest first on the screen; any other
        // page only offers the newest to move to.
        `select id, title, body from pages where deleted_at is null and id <> ? order by id desc limit ?`,
        pageId,
        wants ? PAGES_LISTED : 30,
      )
      .toArray()
      .map((r) => {
        const all = (JSON.parse(r.body) as PageBody).blocks ?? [];
        const head = all.find((b) => b.type === "header");
        const top = head?.type === "header" ? head : null;
        const plain = {
          id: r.id,
          title: r.title,
          at: top?.at || null,
          ...(top?.place ? { place: top.place } : {}),
          ...(top?.label ? { label: top.label } : {}),
        };
        if (!wants) return plain;
        const events = dated
          ? all
              // Every one of them: which are next, and which days they fall on, is worked out on the phone.
              .flatMap((b) => (b.type === "events" ? b.items : []))
              .map((i) => ({
                title: i.title,
                at: i.at,
                ...(i.minutes ? { minutes: i.minutes } : {}),
                ...(i.place ? { place: i.place } : {}),
              }))
          : [];
        let money: OtherPage["money"];
        if (sums)
          for (const b of all) {
            if (b.type !== "money") continue;
            const kept = this.moneyKept(r.id, blockKey(b)!, b.people ?? []);
            const sum = moneySum(kept.people, kept.rows);
            money ??= { in: 0, got: 0, out: 0, left: 0, in_to: 0, left_to: 0 };
            money.in += sum.in_paise;
            money.got += sum.got_paise;
            money.out += sum.out_paise;
            money.left += sum.left_paise;
            money.in_to += sum.upto.in_paise;
            money.left_to += sum.upto.left_paise;
            if (sum.rough) money.rough = true;
          }
        // (Another page that lists the others says nothing of what waits on it: see below.)
        if (all.some((b) => b.type === "pages")) listers.add(r.id);
        listed.push({ ...plain, ...(events.length ? { events } : {}), ...(money ? { money } : {}) });
        return plain;
      });
    // What waits on the pages still to come, for the person looking: the soonest few only,
    // each read as the page itself would show it to them.
    if (wants && viewer !== null) {
      const from = Date.now() - 12 * 3600_000;
      const soon = listed
        // Never one that lists the others itself: two such pages would read each other without end.
        .filter((p) => p.at && Date.parse(p.at) > from && !listers.has(p.id))
        .sort((a, b) => Date.parse(a.at!) - Date.parse(b.at!))
        .slice(0, NEEDS_LISTED);
      for (const p of soon) {
        const seen = this.pageSeen(p.id, viewer);
        if (!seen) continue;
        const needs = { todo: 0, ask: 0, waiting: 0 };
        for (const b of seen.blocks) {
          if (b.type === "checklist") needs.todo += b.items.filter((i) => !i.done).length;
          if (b.type === "polls")
            for (const q of b.polls) {
              if (q.waiting_me) needs.ask += 1;
              needs.waiting += q.waiting.length;
            }
        }
        if (needs.todo || needs.ask || needs.waiting) p.needs = needs;
      }
    }
    const lists = wants
      ? null
      : this.sql
          .exec<{ id: string; title: string }>(
            `select id, title from pages where deleted_at is null and id <> ? and body like '%"type":"pages"%' order by id desc limit 1`,
            pageId,
          )
          .toArray()[0];
    return {
      id: pageId,
      title: page.title,
      group: getMeta(this.sql, "title") ?? "",
      others,
      ...(lists ? { home: { id: lists.id, title: lists.title } } : {}),
      sections: body.sections,
      // Where the page has a moment to remind of: its reminders, and whether this person may change them.
      ...(remindTargets(body).length
        ? { reminders: { items: remindersOf(body), can_set: viewer !== null && this.mayEdit(viewer) } }
        : {}),
      blocks: blocksView(blocks, this.pageMarks(pageId), viewer, this.listRights(pageId, viewer), {
        // Read only when the page shows them.
        ...(blocks.some((b) => b.type === "polls" || (b.type === "events" && b.items.some((i) => i.poll)))
          ? this.pageLive(page.topic, viewer)
          : NO_LIVE),
        media: (block) => this.mediaOf(pageId, block),
        todo: (block) => this.todoReminders(pageId, block),
        own: (block) => this.ownRows(pageId, block),
        money: (block, seeds) => ({
          ...this.moneyKept(pageId, block, seeds),
          // Only for someone of the group who is looking: never through the tools.
          ...(viewer === null
            ? {}
            : { mine: this.payOf(viewer), payable: (name: string) => this.payNamed(name) !== null }),
        }),
        moneyOpen,
        added: (block) => added.filter((r) => r.block === block),
        people: () => this.people(),
        places: () => this.placeRows(),
        pages: () => listed,
        tips: () => tipsOf(this.featuresNow(), viewer === null || !this.mayEdit(viewer)),
      }),
      ...this.backdropSeen(pageId, viewer),
      ...(viewer === null ? {} : { places: { items: this.placeRows(), can_set: this.mayEdit(viewer) } }),
      updated_at: page.updated_at,
      ...(viewer === null
        ? {}
        : {
            seq:
              this.sql
                .exec<{
                  seq: number | null;
                }>(`select max(seq) as seq from page_mark_seen where page_id = ? and who = ?`, pageId, viewer)
                .one().seq ?? 0,
          }),
    };
  }

  /**
   * What people answer beside a page, in its topic: the posts made through here with choices
   * to tap under them (the same record a tap in the chat changes, and one a page may change:
   * `pagePick`), and Telegram's own polls (read only: Telegram lets nobody vote for someone).
   * Newest first, at most twelve, and any one by its message's id. Each as it stands now,
   * with the people known here who have not answered: whoever wrote in the group or answered
   * one of these (no list of members is kept, and Telegram gives a bot none).
   */
  private pageLive(topic: number | null, viewer: string | null): PageLive {
    const known = new Map<string, string>();
    for (const w of this.sql
      .exec<{ from_id: string; from_name: string }>(
        `select from_id, from_name, max(tg_id) as last from messages
         where from_id is not null and by_user_id is null group by from_id order by last desc limit 60`,
      )
      .toArray())
      known.set(w.from_id, w.from_name);
    const chatId = getMeta(this.sql, "chat_id") ?? "";
    type Row = { id: string; tg_id: number; text: string; topic: number | null; buttons: string | null };
    type Option = { text: string; people: string[]; mine: boolean };
    const read = (r: Row) => {
      const voted = new Set<string>();
      const note = (o: Option | undefined, who: string, name: string) => {
        // Someone who answered is someone in the group, whether or not they ever wrote there.
        if (!known.has(who)) known.set(who, name);
        if (!o) return;
        voted.add(who);
        o.people.push(name);
        if (who === viewer) o.mine = true;
      };
      const choices = r.buttons
        ? (JSON.parse(r.buttons) as ButtonInput[]).map((b, i) => ({ b, i })).filter((c) => !c.b.url)
        : [];
      if (choices.length) {
        const options: Option[] = choices.map((c) => ({ text: c.b.text, people: [], mine: false }));
        for (const a of this.sql
          .exec<{
            from_id: string;
            from_name: string;
            choice: number | null;
          }>(`select from_id, from_name, choice from answers where tg_id = ? order by at, from_id`, r.tg_id)
          .toArray())
          note(options[choices.findIndex((c) => c.i === a.choice)], a.from_id, a.from_name);
        // What is asked is the post's first line.
        const question = (r.text.split("\n").find((l) => l.trim()) ?? "").trim().slice(0, 140);
        return { r, question, multiple: false, pick: true, options, voted };
      }
      const poll = this.sql
        .exec<{
          poll_id: string;
          options: string;
          multiple: number;
        }>(`select poll_id, options, multiple from polls where tg_id = ?`, r.tg_id)
        .toArray()[0];
      if (!poll) return null;
      const options: Option[] = (JSON.parse(poll.options) as string[]).map((text) => ({
        text,
        people: [],
        mine: false,
      }));
      for (const v of this.sql
        .exec<{
          from_id: string;
          from_name: string;
          options: string;
        }>(
          `select from_id, from_name, options from poll_votes where poll_id = ? order by at, from_id`,
          poll.poll_id,
        )
        .toArray()) {
        const picked = (JSON.parse(v.options) as number[]).filter((i) => options[i]);
        if (!picked.length) note(undefined, v.from_id, v.from_name);
        for (const i of picked) note(options[i], v.from_id, v.from_name);
      }
      return { r, question: r.text, multiple: poll.multiple === 1, pick: false, options, voted };
    };
    const seen = (p: NonNullable<ReturnType<typeof read>>): PollSeen => ({
      id: p.r.id,
      question: p.question,
      multiple: p.multiple,
      pick: p.pick,
      options: p.options,
      answered: p.voted.size,
      waiting: [...known]
        .filter(([who]) => !p.voted.has(who) && who !== viewer)
        .map(([, name]) => name)
        .slice(0, 30),
      waiting_me: viewer !== null && !p.voted.has(viewer),
      // Telegram has links to messages only for the larger kind of group ("-100…").
      link: chatId.startsWith("-100")
        ? `https://t.me/c/${chatId.slice(4)}/${p.r.topic === null ? "" : `${p.r.topic}/`}${p.r.tg_id}`
        : null,
    });
    // All of them are read before any is shown, so everyone who answered one is known for the others.
    const rows = [
      ...this.sql
        .exec<Row>(
          `select id, tg_id, text, topic, buttons from messages
           where topic is ?1 and buttons is not null order by tg_id desc limit 30`,
          topic,
        )
        .toArray(),
      ...this.sql
        .exec<Row>(
          `select m.id, m.tg_id, m.text, m.topic, null as buttons from messages m join polls p on p.tg_id = m.tg_id
           where m.topic is ?1 order by m.tg_id desc limit 12`,
          topic,
        )
        .toArray(),
    ].sort((x, y) => y.tg_id - x.tg_id);
    const polls = rows
      .map(read)
      .filter((p) => p !== null)
      .slice(0, 12);
    return {
      polls: polls.map(seen),
      unanswered: (id) => {
        const r =
          id === undefined
            ? null
            : this.sql
                .exec<Row>(`select id, tg_id, text, topic, buttons from messages where id = ?`, id)
                .toArray()[0];
        const p = id === undefined ? polls[0] : r ? read(r) : null;
        return p
          ? {
              question: p.question,
              people: [...known]
                .filter(([who]) => !p.voted.has(who) && /^\d+$/.test(who))
                .map(([id, name]) => ({ id, name }))
                .slice(0, 30),
            }
          : null;
      },
      poll: (id) => {
        const r = this.sql
          .exec<Row>(`select id, tg_id, text, topic, buttons from messages where id = ?`, id)
          .toArray()[0];
        const p = r ? read(r) : null;
        return p ? seen(p) : null;
      },
    };
  }

  /**
   * Whether this person may change pages' lists. Called only after `pageFor` has asked
   * Telegram that they are in the group right now: everyone in it may, except its guests.
   */
  /**
   * A line for the page's topic about what someone changed on it, when the page asks for the
   * group to be told (decision "The group is told"). Inside the change's own transaction;
   * said right after (`tellSoon`).
   */
  private tell(pageId: string, body: PageBody, by: { id: string; name: string }, text: string) {
    if (!body.notify) return;
    const now = nowIso();
    this.sql.exec(
      `insert into page_tells (id, page_id, kind, who, name, text, due_at, at) values (?, ?, 'line', ?, ?, ?, ?, ?)`,
      ulid(),
      pageId,
      by.id,
      by.name.slice(0, 200),
      text.slice(0, 1000),
      now,
      now,
    );
  }

  /**
   * A list changed: the person's changes are told as one line, ten minutes after their last
   * one. `before` is the rows before this change, kept only for the first of a run.
   */
  private tellList(
    pageId: string,
    body: PageBody,
    block: string,
    by: { id: string; name: string },
    before: ListRow[],
  ) {
    if (!body.notify) return;
    const now = nowIso();
    const due = new Date(Date.now() + TELL_QUIET_MS).toISOString();
    const open = this.sql
      .exec<{ id: string }>(
        `select id from page_tells where page_id = ? and block = ? and who = ? and kind = 'list'
           and (tg_id is null or until > ?) order by at desc limit 1`,
        pageId,
        block,
        by.id,
        now,
      )
      .toArray()[0];
    if (open)
      this.sql.exec(
        `update page_tells set due_at = ?, name = ?, tries = 0 where id = ?`,
        due,
        by.name.slice(0, 200),
        open.id,
      );
    else
      this.sql.exec(
        `insert into page_tells (id, page_id, kind, block, who, name, before, due_at, at)
         values (?, ?, 'list', ?, ?, ?, ?, ?, ?)`,
        ulid(),
        pageId,
        block,
        by.id,
        by.name.slice(0, 200),
        JSON.stringify(before),
        due,
        now,
      );
  }

  /**
   * One of them taken off again while its line is still waiting, or still being rewritten:
   * the line counts one fewer, and with none left it is not said (or is taken back out of
   * the chat). An older line is left as it was said.
   */
  private untellMedia(pageId: string, block: string, who: string, kind: "photo" | "video", addedAt: string) {
    const open = this.sql
      .exec<{ id: string; before: string | null; tg_id: number | null; due_at: string | null; at: string }>(
        `select id, before, tg_id, due_at, at from page_tells where page_id = ? and block = ? and who = ? and kind = 'media'
           and (tg_id is null or until > ?) order by at desc limit 1`,
        pageId,
        block,
        who,
        nowIso(),
      )
      .toArray()[0];
    // Only a line that counted this very one: something added before the line was begun was
    // told of in an older line, which is left as it was said.
    if (!open || Date.parse(addedAt) < Date.parse(open.at) - 5000) return;
    const n = JSON.parse(open.before ?? "{}") as { photo?: number; video?: number };
    if (!n[kind]) return;
    n[kind] -= 1;
    this.sql.exec(
      `update page_tells set before = ?, due_at = ?, tries = 0 where id = ?`,
      JSON.stringify(n),
      // One already said is put right now. One still waiting keeps its time, but for a
      // moment's difference: if it is being said this instant, the sender sees it changed
      // meanwhile and leaves it due, so the line is put right straight after.
      open.tg_id === null && open.due_at ? new Date(Date.parse(open.due_at) + 1).toISOString() : nowIso(),
      open.id,
    );
  }

  /**
   * Photos or videos added: one line per person for a run of them, two minutes after their
   * last one, rewritten if they add more soon after (as a list's changes are).
   */
  private tellMedia(
    pageId: string,
    body: PageBody,
    block: string,
    by: { id: string; name: string },
    kind: "photo" | "video",
  ) {
    if (!body.notify) return;
    const now = nowIso();
    const due = new Date(Date.now() + TELL_MEDIA_MS).toISOString();
    const open = this.sql
      .exec<{ id: string; before: string | null }>(
        `select id, before from page_tells where page_id = ? and block = ? and who = ? and kind = 'media'
           and (tg_id is null or until > ?) order by at desc limit 1`,
        pageId,
        block,
        by.id,
        now,
      )
      .toArray()[0];
    const n = JSON.parse(open?.before ?? "{}") as { photo?: number; video?: number };
    n[kind] = (n[kind] ?? 0) + 1;
    if (open)
      this.sql.exec(
        `update page_tells set due_at = ?, name = ?, before = ?, tries = 0 where id = ?`,
        due,
        by.name.slice(0, 200),
        JSON.stringify(n),
        open.id,
      );
    else
      this.sql.exec(
        `insert into page_tells (id, page_id, kind, block, who, name, before, due_at, at)
         values (?, ?, 'media', ?, ?, ?, ?, ?, ?)`,
        ulid(),
        pageId,
        block,
        by.id,
        by.name.slice(0, 200),
        JSON.stringify(n),
        due,
        now,
      );
  }

  /** What was added to a page's media block and is in Drive, newest first. */
  private mediaOf(pageId: string, block: string): MediaRow[] {
    return this.sql
      .exec<MediaRow>(
        `select id, block, who, name, file_name, mime, size, at, best from page_media
         where page_id = ? and block = ? and state = 'ready' and deleted_at is null order by id desc`,
        pageId,
        block,
      )
      .toArray();
  }

  /**
   * Someone in the group (not a guest) is about to send a photo or a video for a page's media
   * block: it is noted as on its way, and the route is told where in Drive it goes. Null for
   * every "no". `folder` is the page's Drive folder once one was made (`mediaFolder`).
   */
  async mediaStart(
    pageId: string,
    viewer: { tgId: string; name: string },
    file: { block: string; name: string; mime: string },
  ): Promise<{ id: string; group: string; page: string; folder: string | null; users: string[] } | null> {
    const home = this.home();
    if (home) return home.stub.mediaStart(pageId, viewer, file);
    if (!(await this.pageFor(pageId, viewer.tgId)) || !this.mayEdit(viewer.tgId)) return null;
    const page = this.pageRow(pageId)!;
    const body = JSON.parse(page.body) as PageBody;
    if (!(body.blocks ?? []).some((b) => b.type === "media" && blockKey(b) === file.block)) return null;
    // What was started and never arrived is let go after a day.
    this.sql.exec(
      `delete from page_media where state = 'pending' and at < ?`,
      new Date(Date.now() - 86_400_000).toISOString(),
    );
    const id = ulid();
    this.sql.exec(
      `insert into page_media (id, page_id, block, who, name, file_name, mime, at) values (?, ?, ?, ?, ?, ?, ?, ?)`,
      id,
      pageId,
      file.block,
      viewer.tgId,
      viewer.name.slice(0, 200),
      file.name,
      file.mime,
      nowIso(),
    );
    return {
      id,
      group: getMeta(this.sql, "title") ?? "",
      page: page.title,
      folder: getMeta(this.sql, `media_folder:${pageId}`),
      users: this.owners(),
    };
  }

  /**
   * The Drive folder a page's photos and videos go in: the first one made for it stays, and
   * is the answer whichever was offered (two people adding at once may each have made one).
   */
  async mediaFolder(pageId: string, folder: string): Promise<string | null> {
    const home = this.home();
    if (home) return home.stub.mediaFolder(pageId, folder);
    if (!this.pageRow(pageId)) return null;
    const kept = getMeta(this.sql, `media_folder:${pageId}`);
    if (kept) return kept;
    setMeta(this.sql, `media_folder:${pageId}`, folder);
    return folder;
  }

  /**
   * The file has reached Drive: `found` is what Drive itself says of it (asked by the route,
   * never taken from the phone). Kept only when it is the one this person started, sits in
   * the page's own folder, and is a photo or a video. The answer is the page as it now stands.
   */
  async mediaDone(
    pageId: string,
    viewer: { tgId: string; name: string },
    id: string,
    found: { id: string; mime: string; size: number; parents: string[]; trashed: boolean },
  ): Promise<PageSeen | null> {
    const home = this.home();
    if (home) return home.stub.mediaDone(pageId, viewer, id, found);
    if (!(await this.pageFor(pageId, viewer.tgId)) || !this.mayEdit(viewer.tgId)) return null;
    const folder = getMeta(this.sql, `media_folder:${pageId}`);
    const kind = found.mime.startsWith("video/") ? "video" : found.mime.startsWith("image/") ? "photo" : null;
    if (!folder || !found.parents.includes(folder) || found.trashed || !kind) return null;
    const went = this.ctx.storage.transactionSync(() => {
      const row = this.sql
        .exec<{ block: string; state: string; drive_id: string | null; file_name: string }>(
          `select block, state, drive_id, file_name from page_media where id = ? and page_id = ? and who = ? and deleted_at is null`,
          id,
          pageId,
          viewer.tgId,
        )
        .toArray()[0];
      if (!row) return false;
      // Told twice (the answer to the first was lost): the same file is the same thing.
      if (row.state === "ready") return row.drive_id === found.id;
      if (this.sql.exec(`select 1 from page_media where drive_id = ?`, found.id).toArray().length)
        return false;
      const page = this.pageRow(pageId)!;
      const body = JSON.parse(page.body) as PageBody;
      this.sql.exec(
        `update page_media set state = 'ready', drive_id = ?, mime = ?, size = ?, at = ? where id = ?`,
        found.id,
        found.mime,
        found.size,
        nowIso(),
        id,
      );
      const by = { id: viewer.tgId, name: viewer.name };
      this.note(by, "media", { pageId }, { block: row.block, change: "add", item: row.file_name });
      this.tellMedia(pageId, body, row.block, by, kind);
      audit(
        this.sql,
        { userId: null, source: "link" },
        // Never the file or its name: only that one was added.
        { action: "telegram.page_media_add", entityType: "telegram_page", entityId: pageId, after: {} },
      );
      return true;
    });
    if (!went) return null;
    this.tellSoon();
    return this.pageSeen(pageId, viewer.tgId);
  }

  /**
   * A photo or a video taken off the page: by whoever added it, or by the one whose account
   * the group is linked to. `drive` is the file for the route to put in Drive's bin.
   */
  async mediaRemove(
    pageId: string,
    viewer: { tgId: string; name: string },
    id: string,
  ): Promise<{ page: PageSeen; drive: string | null } | null> {
    const home = this.home();
    if (home) return home.stub.mediaRemove(pageId, viewer, id);
    if (!(await this.pageFor(pageId, viewer.tgId)) || !this.mayEdit(viewer.tgId)) return null;
    const row = this.sql
      .exec<{
        who: string;
        block: string;
        drive_id: string | null;
        file_name: string;
        mime: string;
        at: string;
        deleted_at: string | null;
      }>(
        `select who, block, drive_id, file_name, mime, at, deleted_at from page_media where id = ? and page_id = ? and state = 'ready'`,
        id,
        pageId,
      )
      .toArray()[0];
    if (!row || (row.who !== viewer.tgId && !this.listRights(pageId, viewer.tgId).owner)) return null;
    if (row.deleted_at === null) {
      this.sql.exec(`update page_media set deleted_at = ? where id = ?`, nowIso(), id);
      this.note(
        { id: viewer.tgId, name: viewer.name },
        "media",
        { pageId },
        { block: row.block, change: "remove", item: row.file_name },
      );
      this.untellMedia(pageId, row.block, row.who, row.mime.startsWith("video/") ? "video" : "photo", row.at);
      audit(
        this.sql,
        { userId: null, source: "link" },
        { action: "telegram.page_media_remove", entityType: "telegram_page", entityId: pageId, after: {} },
      );
    }
    this.tellSoon();
    // Asked again (the first answer was lost): the file is put in the bin again, which is harmless.
    return { page: this.pageSeen(pageId, viewer.tgId)!, drive: row.drive_id };
  }

  /**
   * Some of a page's photos and videos marked as its best, or the mark taken off: by anyone
   * of the group who is not a guest, for everyone. Ones no longer there are passed over; said
   * twice, it stands as it stood. Null for every "no".
   */
  async mediaBest(
    pageId: string,
    viewer: { tgId: string; name: string },
    ids: string[],
    on: boolean,
  ): Promise<PageSeen | null> {
    const home = this.home();
    if (home) return home.stub.mediaBest(pageId, viewer, ids, on);
    if (!(await this.pageFor(pageId, viewer.tgId)) || !this.mayEdit(viewer.tgId)) return null;
    let changed = 0;
    for (const id of ids.slice(0, MEDIA_BEST_MOST))
      changed += this.sql.exec(
        `update page_media set best = ?1 where id = ?2 and page_id = ?3 and state = 'ready' and deleted_at is null and best <> ?1`,
        on ? 1 : 0,
        id,
        pageId,
      ).rowsWritten
        ? 1
        : 0;
    if (changed)
      audit(
        this.sql,
        { userId: null, source: "link" },
        {
          action: "telegram.page_media_best",
          entityType: "telegram_page",
          entityId: pageId,
          after: { on, count: changed },
        },
      );
    return this.pageSeen(pageId, viewer.tgId);
  }

  /** The Drive file behind something on a page, for the route that passes its bytes on. */
  async mediaFile(pageId: string, id: string): Promise<{ drive: string; mime: string } | null> {
    const home = this.home();
    if (home) return home.stub.mediaFile(pageId, id);
    const body = this.pageRow(pageId);
    if (!body) return null;
    const row = this.sql
      .exec<{ drive_id: string; mime: string; block: string }>(
        `select drive_id, mime, block from page_media where id = ? and page_id = ? and state = 'ready' and deleted_at is null`,
        id,
        pageId,
      )
      .toArray()[0];
    // Only what the page still shows: a block taken off the page takes its files from view.
    const shown = ((JSON.parse(body.body) as PageBody).blocks ?? []).some(
      (b) => b.type === "media" && blockKey(b) === row?.block,
    );
    return row && shown ? { drive: row.drive_id, mime: row.mime } : null;
  }

  /**
   * Keeps what is next to be said of a page's moments in step with the page (decision
   * "Reminders the group sets"): one thing waiting, for the soonest reminder still to come
   * and not yet said; none when there is none. Called wherever a page's words, its time or
   * its reminders change, and after one is said.
   */
  private remindSet(pageId: string) {
    this.daySet(pageId);
    const page = this.pageRow(pageId);
    const body = page ? (JSON.parse(page.body) as PageBody) : null;
    const all = body ? remindDue(body).map((d) => d.due) : [];
    const waiting = this.sql
      .exec<{ id: string; text: string }>(
        `select id, text from page_tells where page_id = ? and kind = 'remind'`,
        pageId,
      )
      .toArray();
    const now = nowIso();
    // One whose time has come and that the page still asks for stays as it is: it is being
    // tried again, and is still owed. Any other gives way to the soonest still to come.
    const owed = waiting.find((w) => w.text <= now && all.includes(w.text));
    for (const w of waiting) if (w !== owed) this.sql.exec(`delete from page_tells where id = ?`, w.id);
    if (owed) return;
    const said = getMeta(this.sql, `reminded:${pageId}`) ?? "";
    const next = all.find((due) => due > now && due > said);
    if (!next) return;
    this.sql.exec(
      // `text` is the moment it is due; `due_at` moves when a try fails.
      `insert into page_tells (id, page_id, kind, who, name, text, due_at, at) values (?, ?, 'remind', '', '', ?, ?, ?)`,
      ulid(),
      pageId,
      next,
      next,
      now,
    );
    this.ctx.waitUntil(this.tellWake().catch(() => undefined));
  }

  /**
   * The day's sheet and the wrap of a page (decision "The day's sheet and the wrap"): each
   * waits as a `page_tells` row of its own kind for the moment it is due, moved when the
   * page's moment moves, and said once (`day_said:` / `wrap_said:` hold the moment it was for).
   */
  private daySet(pageId: string) {
    const page = this.pageRow(pageId);
    const body = page ? (JSON.parse(page.body) as PageBody) : null;
    const now = nowIso();
    for (const [kind, due] of [
      ["day", body ? daySheetAt(body) : null],
      ["wrap", body ? wrapAt(body) : null],
    ] as const) {
      const had = this.sql
        .exec<{ id: string; text: string }>(
          `select id, text from page_tells where page_id = ? and kind = ?`,
          pageId,
          kind,
        )
        .toArray();
      // One already waiting for the moment the page asks for stays as it is (it may be being tried).
      if (had.length === 1 && had[0]!.text === due) continue;
      for (const h of had) this.sql.exec(`delete from page_tells where id = ?`, h.id);
      if (!due || getMeta(this.sql, `${kind}_said:${pageId}`) === due) continue;
      // Its time gone by unseen (the page was put up, or this came in, after it): still said
      // while it is of use, now; the sheet until the moment begins, the wrap for twelve hours.
      const head = body?.blocks?.find((b) => b.type === "header");
      const start = head?.type === "header" && head.at ? new Date(head.at).toISOString() : "";
      // (Only for a page that was there before it was due: one put up later starts from what is to come.)
      const made =
        this.sql
          .exec<{ created_at: string }>(`select created_at from pages where id = ?`, pageId)
          .toArray()[0]?.created_at ?? now;
      const late =
        due <= now &&
        (made >= due ||
          (kind === "day"
            ? !start || start <= now
            : new Date(Date.parse(due) + 12 * 3600_000).toISOString() <= now));
      if (late) continue;
      this.sql.exec(
        `insert into page_tells (id, page_id, kind, who, name, text, due_at, at) values (?, ?, ?, '', '', ?, ?, ?)`,
        ulid(),
        pageId,
        kind,
        due,
        due <= now ? now : due,
        now,
      );
      this.ctx.waitUntil(this.tellWake().catch(() => undefined));
    }
  }

  /**
   * The app's own question posts in a page's topic say the status the page has now (decision
   * "A post says what its page's status says"): where another of the header's labels stands
   * alone in one (`statusWords`), its words are changed here and the post is edited in the chat
   * (`statusEditsNow`, from the alarm). Editing notifies nobody; answers are kept by the post,
   * so they stay. Telegram's own polls can't be edited and are left. In the caller's transaction.
   */
  private statusSync(pageId: string) {
    const page = this.pageRow(pageId);
    const head = page
      ? (JSON.parse(page.body) as PageBody).blocks?.find((b) => b.type === "header")
      : undefined;
    if (!page || head?.type !== "header" || !head.label || !head.labels?.length) return;
    // Only where the page is the one page of its part of the chat: there its questions are its
    // own. Where several share it, whose question is whose can't be told, and none is changed.
    const sharing = this.sql
      .exec<{ n: number }>(
        `select count(*) as n from pages where deleted_at is null and topic is ?`,
        page.topic,
      )
      .one().n;
    if (sharing !== 1) return;
    const queue = new Set(JSON.parse(getMeta(this.sql, "status_edits") ?? "[]") as number[]);
    for (const r of this.sql
      .exec<{ tg_id: number; text: string; buttons: string }>(
        `select tg_id, text, buttons from messages
         where topic is ? and from_id is null and by_user_id is not null and buttons is not null`,
        page.topic,
      )
      .toArray()) {
      // A question: buttons to answer with, not only links.
      if (!(JSON.parse(r.buttons) as ButtonInput[]).some((b) => !b.url)) continue;
      const words = statusWords(r.text, head.labels, head.label);
      if (!words) continue;
      this.sql.exec(`update messages set text = ? where tg_id = ?`, words, r.tg_id);
      queue.add(r.tg_id);
    }
    if (!queue.size) return;
    setMeta(this.sql, "status_edits", JSON.stringify([...queue].slice(-50)));
    this.ctx.waitUntil(this.wakeBy(Date.now() + 1000).catch(() => undefined));
  }

  /** The posts whose words were brought up to date, edited in the chat; one that fails is tried twice more. */
  private async statusEditsNow(): Promise<void> {
    const queue = JSON.parse(getMeta(this.sql, "status_edits") ?? "[]") as number[];
    const chatId = getMeta(this.sql, "chat_id");
    if (!queue.length || !chatId) return;
    const tries = JSON.parse(getMeta(this.sql, "status_tries") ?? "{}") as Record<string, number>;
    const left: number[] = [];
    /** Edited with the words it has now: no longer waiting. */
    const done = new Set<number>();
    const words = (tg: number) =>
      this.sql.exec<{ text: string }>(`select text from messages where tg_id = ?`, tg).toArray()[0]?.text;
    for (const tg of queue.slice(0, 10)) {
      const text = words(tg);
      if (text === undefined) {
        done.add(tg);
        continue;
      }
      try {
        await editMessage(this.env, chatId, tg, text, this.keyboardNow(tg)?.keyboard ?? []);
        // Changed again while that edit travelled: it stays waiting, for the newer words.
        if (words(tg) === text) done.add(tg);
      } catch {
        if ((tries[tg] = (tries[tg] ?? 0) + 1) >= 3) done.add(tg);
        else left.push(tg);
      }
    }
    const now = JSON.parse(getMeta(this.sql, "status_edits") ?? "[]") as number[];
    const rest = [...new Set([...now.filter((tg) => !done.has(tg)), ...left])];
    if (rest.length) {
      setMeta(this.sql, "status_edits", JSON.stringify(rest));
      setMeta(
        this.sql,
        "status_tries",
        JSON.stringify(Object.fromEntries(rest.map((tg) => [tg, tries[tg] ?? 0]))),
      );
      await this.wakeBy(Date.now() + (left.length === rest.length ? 60_000 : 1000));
    } else this.sql.exec(`delete from _meta where key in ('status_edits', 'status_tries')`);
  }

  /**
   * Once: the question posts of pages whose status changed before posts followed it are put
   * right (the edits go from the alarm this wakes). Run at the first message or alarm after.
   */
  private statusScan() {
    if (getMeta(this.sql, "status_scan") === "1" || !this.owners().length) return;
    this.ctx.storage.transactionSync(() => {
      for (const { id } of this.sql
        .exec<{ id: string }>(`select id from pages where deleted_at is null`)
        .toArray())
        this.statusSync(id);
      setMeta(this.sql, "status_scan", "1");
    });
  }

  /** Once: the pages put up before the day's sheet and the wrap existed get theirs. */
  private dayScan() {
    if (getMeta(this.sql, "day_scan") === "1" || !this.owners().length) return;
    for (const { id } of this.sql
      .exec<{ id: string }>(`select id from pages where deleted_at is null`)
      .toArray())
      this.daySet(id);
    setMeta(this.sql, "day_scan", "1");
  }

  /** The words of the day's sheet or the wrap, from the page as it stands then; null: nothing to say. */
  private dayWords(pageId: string, kind: "day" | "wrap", due: string = nowIso()): string | null {
    const page = this.pageRow(pageId);
    const seen = this.pageSeen(pageId, null);
    if (!page || !seen) return null;
    const body = JSON.parse(page.body) as PageBody;
    const head = seen.blocks.find((b) => b.type === "header");
    if (head?.type !== "header" || !head.at) return null;
    const label = (head.label ?? "").toLowerCase();
    if ((body.remind_skip ?? []).some((l) => l.toLowerCase() === label)) return null;
    const m = /^(\d{4}-\d{2}-\d{2})T(\d{2}:\d{2}).*?(Z|[+-]\d{2}:\d{2})$/.exec(head.at);
    if (!m) return null;
    const lines: string[] = [];
    if (kind === "day") {
      // Posted the evening before (an early start): it says tomorrow, and which day.
      const before = dayOn(due, head.at) < m[1]!;
      lines.push(before ? `Tomorrow: ${page.title}` : `Today: ${page.title}`);
      if (before) lines.push(momentWords(head.at));
      else lines.push([clock(m[2]!), head.place].filter(Boolean).join(" · "));
      if (before && head.place) lines.push(head.place);
      for (const f of head.facts ?? []) lines.push(`${f.label}: ${f.text}`);
      // What else the day holds, in order of time.
      const today = seen.blocks
        .flatMap((b) => (b.type === "events" ? b.items : []))
        .filter((i) => i.at.slice(0, 10) === m[1] && i.at !== head.at)
        .sort((a, b) => Date.parse(a.at) - Date.parse(b.at));
      if (today.length) {
        lines.push("", "The day:");
        for (const i of today.slice(0, 12)) {
          const t = /T(\d{2}:\d{2})/.exec(i.at)?.[1];
          const end = endClock(i.at, i.minutes);
          lines.push(
            `• ${t ? clock(t) : ""}${end ? ` to ${end}` : ""} ${i.title}${i.place ? `, ${i.place}` : ""}`,
          );
        }
      }
      for (const b of seen.blocks)
        if (b.type === "polls")
          for (const q of b.polls) {
            const yes = q.options[0];
            if (yes?.people.length)
              lines.push("", `${q.question} ${yes.text}: ${yes.people.join(", ")}`.slice(0, 600));
            if (q.waiting.length) lines.push(`Not answered yet: ${q.waiting.join(", ")}`.slice(0, 400));
          }
      const open = seen.blocks.flatMap((b) => (b.type === "checklist" ? b.items.filter((i) => !i.done) : []));
      if (open.length)
        lines.push(
          "",
          `Still to do: ${open.map((i) => i.text + (i.for ? ` (${i.for})` : "")).join("; ")}`.slice(0, 800),
        );
    } else {
      lines.push(`That's a wrap: ${page.title}. Thank you, everyone!`);
      for (const b of seen.blocks) {
        if (b.type !== "media") continue;
        const n = b.items.length;
        const here = this.autoMediaPage(page.topic)?.id === pageId;
        lines.push(
          `${b.heading}: ${n ? `${n} on the page.` : "none on the page yet."}${here ? " Send yours here and they are saved there." : " Add yours from the page."}`,
        );
      }
      // Never an amount in the chat: only that the page says who sends what.
      if (body.blocks?.some((b) => b.type === "money"))
        lines.push("Money: who sends what to whom is on the page.");
      const open = seen.blocks.flatMap((b) => (b.type === "checklist" ? b.items.filter((i) => !i.done) : []));
      if (open.length) lines.push(`Still to do: ${open.length} ${open.length === 1 ? "thing" : "things"}.`);
    }
    return lines.join("\n").slice(0, 3500);
  }

  /**
   * What is said when a reminder is due, from the page as it stands then: every moment of
   * the page with a reminder due at that instant. Nothing for a moment already begun, or for
   * the header's when its label is one to keep quiet at. Only what the page shows; never money.
   */
  private remindWords(
    page: { id?: string; title: string; topic: number | null },
    body: PageBody,
    /** The instant it was set for. */
    due: string,
  ): { text: string; mentions: Mention[] } | null {
    const head = (body.blocks ?? []).find((b) => b.type === "header");
    const label = head?.type === "header" ? (head.label ?? "").toLowerCase() : "";
    const quiet = (body.remind_skip ?? []).some((l) => l.toLowerCase() === label);
    if (quiet) return null;
    let text = "";
    const mentions: Mention[] = [];
    const done = new Set<string>();
    // Very many at one instant: once the words run long, the rest get a line each, and past
    // what one message holds they are counted, so none goes unsaid without a word.
    let more = 0;
    for (const d of remindDue(body)) {
      const t = d.target;
      const key = `${t.title ?? ""}\n${t.at}`;
      if (d.due !== due || done.has(key) || Date.now() >= Date.parse(t.at)) continue;
      done.add(key);
      const r = readReminder(d.reminder)!;
      if (text.length > 3600) {
        more++;
        continue;
      }
      const days = Math.round(
        (Date.parse(`${dayOf(t.at)}T00:00:00Z`) - Date.parse(`${dayOn(due, t.at)}T00:00:00Z`)) / 86_400_000,
      );
      const lead =
        "minutes" in r
          ? `In ${spanWords(r.minutes)}`
          : days <= 0
            ? "Today"
            : days === 1
              ? "Tomorrow"
              : `In ${days} days`;
      const time = timeOf(t.at);
      if (text.length > 2400) {
        text += `\n${lead}: ${(t.title ?? page.title).slice(0, 80)}${time && time !== "00:00" ? `, ${clock(time)}` : ""}`;
        continue;
      }
      const lines = [`${lead}: ${t.title ?? page.title}`];
      const when = [
        time && time !== "00:00" ? `${clock(time)}${t.tbc ? " (to be confirmed)" : ""}` : null,
        t.place ?? null,
      ].filter(Boolean);
      if (when.length) lines.push(when.join(" · "));
      // Before one of the page's dated things: what its lists' people said needs work, most
      // marked first (decision "What needs work, for the next time together").
      if (t.title !== null && page.id) {
        const focus = workWords(this.pageSeen(page.id, null)?.blocks ?? []);
        if (focus.length)
          lines.push(
            `Needs work: ${focus.slice(0, 8).join("; ")}${focus.length > 8 ? ` and ${focus.length - 8} more` : ""}`,
          );
      }
      // For the page's own moment, a day or more ahead: the dated things of that day, in order.
      if (t.title === null && !("minutes" in r))
        for (const b of body.blocks ?? [])
          if (b.type === "events")
            for (const i of [...b.items].sort((x, y) => Date.parse(x.at) - Date.parse(y.at))) {
              const it = timeOf(i.at);
              if (dayOf(i.at) === dayOf(t.at) && it) lines.push(`${clock(it)}  ${i.title}`);
            }
      if (text) text += "\n\n";
      text += lines.join("\n").slice(0, 1200);
      const open = this.pageLive(page.topic, null).unanswered?.(
        t.title === null ? undefined : (t.poll ?? ""),
      );
      if (open?.people.length) {
        text += `\n\nStill to answer${open.question ? ` "${open.question.slice(0, 80)}"` : ""}: `;
        open.people.forEach((p, k) => {
          const name = p.name.slice(0, 40) || "Someone";
          if (k) text += ", ";
          mentions.push({ offset: text.length, length: name.length, userId: p.id });
          text += name;
        });
      }
    }
    if (more) text += `\nAnd ${more} more: open the page for the rest.`;
    return text ? { text, mentions } : null;
  }

  /**
   * Someone in the group adds a reminder to a page or takes one off (`on`), where the page has
   * a moment to remind of; never a guest. As many as they like. Sent again, or arriving after
   * a newer change of theirs to the same one, it changes nothing.
   */
  private remindPage(
    pageId: string,
    viewer: { tgId: string; name: string },
    mark: { item: string; on: boolean; seq: number },
  ): PageSeen | null {
    if (!this.mayEdit(viewer.tgId) || !readReminder(mark.item)) return null;
    const went = this.ctx.storage.transactionSync(() => {
      const page = this.pageRow(pageId)!;
      const body = JSON.parse(page.body) as PageBody;
      if (!remindTargets(body).length) return "closed";
      const seen = this.sql
        .exec<{
          seq: number | null;
        }>(
          `select max(seq) as seq from page_mark_seen where page_id = ? and block = ? and item = ? and who = ?`,
          pageId,
          REMIND_SLOT,
          mark.item,
          viewer.tgId,
        )
        .one().seq;
      if (seen !== null && seen >= mark.seq) return "late";
      this.sql.exec(
        `insert into page_mark_seen (page_id, block, item, who, seq) values (?1, ?2, ?3, ?4, ?5)
         on conflict (page_id, block, item, who) do update set seq = ?5`,
        pageId,
        REMIND_SLOT,
        mark.item,
        viewer.tgId,
        mark.seq,
      );
      const now = remindersOf(body);
      if (now.includes(mark.item) === mark.on) return "same";
      body.reminders = mark.on ? [...now, mark.item] : now.filter((r) => r !== mark.item);
      this.sql.exec(
        `update pages set body = ?, updated_at = ? where id = ?`,
        JSON.stringify(body),
        nowIso(),
        pageId,
      );
      this.remindSet(pageId);
      const by = { id: viewer.tgId, name: viewer.name };
      this.note(by, "remind", { pageId }, mark.on ? { to: mark.item } : { from: mark.item });
      this.tell(
        pageId,
        body,
        by,
        `${viewer.name} ${mark.on ? "added a reminder to" : "took a reminder off"} "${page.title}": ${reminderWords(mark.item).replace(/^[A-Z]/, (c) => c.toLowerCase())}`,
      );
      audit(
        this.sql,
        { userId: null, source: "link" },
        { action: "telegram.page_remind", entityType: "telegram_page", entityId: pageId, after: {} },
      );
      return "done";
    });
    if (went === "closed") return null;
    this.tellSoon();
    return this.pageSeen(pageId, viewer.tgId);
  }

  private backdropSeen(pageId: string, viewer: string | null): { backdrop?: string; can_backdrop?: boolean } {
    const v = this.sql
      .exec<{ v: string }>(`select v from page_backdrop where page_id = ?`, pageId)
      .toArray()[0]?.v;
    return {
      ...(v ? { backdrop: v } : {}),
      ...(viewer !== null && this.listRights(pageId, viewer).owner ? { can_backdrop: true } : {}),
    };
  }

  /**
   * The group's linker chooses a picture from their phone to go behind the top of a page, or
   * (with none) takes it away (decision "A picture behind the top, from a phone"). Only for
   * looks, so the chat is not told; it is kept in the record. The same check as reading the
   * page, and then: the linker alone. `seq` is their phone's own number for the change: sent
   * again, or arriving after a newer one of theirs, it changes nothing. Null is every kind of "no".
   */
  async backdropPage(
    pageId: string,
    viewer: { tgId: string; name: string },
    set: { bytes: ArrayBuffer | null; seq: number },
  ): Promise<PageSeen | null> {
    const home = this.home();
    if (home) return home.stub.backdropPage(pageId, viewer, set);
    if (!(await this.pageFor(pageId, viewer.tgId))) return null;
    if (!this.listRights(pageId, viewer.tgId).owner) return null;
    const bytes = set.bytes ? new Uint8Array(set.bytes) : null;
    const mime = bytes ? pictureKind(bytes) : null;
    if (bytes && (!mime || bytes.length > BACKDROP_MAX)) return null;
    this.putBackdropAs(pageId, viewer, bytes, mime, set.seq);
    return this.pageSeen(pageId, viewer.tgId);
  }

  /**
   * The picture set or taken away as one person in the group, kept in the record; the caller
   * has checked they may. `seq` as in backdropPage: an older or repeated number changes nothing.
   */
  private putBackdropAs(
    pageId: string,
    viewer: { tgId: string; name: string },
    bytes: Uint8Array | null,
    mime: string | null,
    seq: number,
  ): "done" | "same" {
    return this.ctx.storage.transactionSync(() => {
      const seen = this.sql
        .exec<{
          seq: number | null;
        }>(
          `select max(seq) as seq from page_mark_seen where page_id = ? and block = ? and item = '' and who = ?`,
          pageId,
          BACKDROP_SLOT,
          viewer.tgId,
        )
        .one().seq;
      if (seen !== null && seen >= seq) return "same";
      this.sql.exec(
        `insert into page_mark_seen (page_id, block, item, who, seq) values (?1, ?2, '', ?3, ?4)
         on conflict (page_id, block, item, who) do update set seq = ?4`,
        pageId,
        BACKDROP_SLOT,
        viewer.tgId,
        seq,
      );
      if (!this.keepBackdrop(pageId, bytes, mime)) return "same";
      this.note(
        { id: viewer.tgId, name: viewer.name },
        "backdrop",
        { pageId },
        { change: bytes ? "set" : "remove" },
      );
      audit(
        this.sql,
        { userId: null, source: "link" },
        { action: "telegram.page_backdrop", entityType: "telegram_page", entityId: pageId, after: {} },
      );
      return "done";
    });
  }

  /** Keeps the picture, or with none lets it go; false when there was nothing to let go. Inside the caller's step. */
  private keepBackdrop(pageId: string, bytes: Uint8Array | null, mime: string | null): boolean {
    if (!bytes) {
      const had = this.sql.exec(`select 1 from page_backdrop where page_id = ?`, pageId).toArray().length > 0;
      if (had) this.sql.exec(`delete from page_backdrop where page_id = ?`, pageId);
      return had;
    }
    this.sql.exec(
      `insert into page_backdrop (page_id, mime, body, v, at) values (?1, ?2, ?3, ?4, ?5)
       on conflict (page_id) do update set mime = ?2, body = ?3, v = ?4, at = ?5`,
      pageId,
      mime,
      bytes.buffer.slice(bytes.byteOffset, bytes.byteOffset + bytes.byteLength) as ArrayBuffer,
      ulid(),
      nowIso(),
    );
    return true;
  }

  /**
   * The same picture set or taken away by someone whose account the group is linked to, from
   * outside Telegram (an assistant given a picture to put up). The bytes must already be small:
   * nothing here can redraw a picture.
   */
  async setBackdrop(
    actor: Actor,
    pageId: string,
    given: ArrayBuffer | null,
    key: string | null,
  ): Promise<{ backdrop: string | null }> {
    const userId = actor.userId ?? "";
    const bytes = given ? new Uint8Array(given) : null;
    const digest = bytes
      ? [...new Uint8Array(await crypto.subtle.digest("SHA-256", bytes))]
          .map((b) => b.toString(16).padStart(2, "0"))
          .join("")
      : null;
    return idempotent(this.ctx.storage, key, await hashOf({ page_backdrop: pageId, digest }), () => {
      this.need(userId);
      if (!this.pageRow(pageId)) throw new ObjectError("not_found", "No such page in this group");
      const mime = bytes ? pictureKind(bytes) : null;
      if (bytes && !mime)
        throw new ObjectError(
          "validation_failed",
          "That is not a picture this can keep: send a JPEG, PNG or WebP.",
        );
      if (bytes && bytes.length > BACKDROP_MAX)
        throw new ObjectError(
          "validation_failed",
          `That picture is too heavy (${Math.ceil(bytes.length / 1000)} KB). Make it smaller first: 1280 pixels on its longer side as a JPEG is plenty, since it is shown blurred. At most ${BACKDROP_MAX / 1000} KB.`,
        );
      if (this.keepBackdrop(pageId, bytes, mime))
        audit(
          this.sql,
          { userId, source: actor.source },
          { action: "telegram.page_backdrop", entityType: "telegram_page", entityId: pageId, after: {} },
        );
      return { backdrop: this.backdropSeen(pageId, null).backdrop ?? null };
    });
  }

  /**
   * An address that takes the picture's bytes once, for a short while, for the one who asked
   * (see setBackdrop). `key` is the name this object is reached by, as the caller reached it:
   * a group Telegram has since given another id is still kept here.
   */
  async backdropTicket(
    userId: string,
    pageId: string,
    key: string,
  ): Promise<{ upload_url: string; minutes: number }> {
    this.need(userId);
    if (!this.pageRow(pageId)) throw new ObjectError("not_found", "No such page in this group");
    const token = await fileToken(
      this.env,
      // Each address is its own: two asked for in the same moment must not be one.
      { key, page: pageId, block: `${BACKDROP_PUT}:${ulid()}`, who: userId },
      Date.now(),
      BACKDROP_PUT_S,
    );
    if (!token)
      throw new ObjectError("conflict", "The bot isn't set up, so a picture can't be sent this way.");
    return {
      upload_url: `${this.env.BASE_URL}${TELEGRAM_APP_PATH}/backdrop/put/${token}`,
      minutes: BACKDROP_PUT_S / 60,
    };
  }

  /** The picture kept to go behind the top of a page, for someone who may read the page. */
  async backdropOf(
    pageId: string,
    viewerTgId: string,
  ): Promise<{ mime: string; bytes: ArrayBuffer; v: string } | null> {
    const home = this.home();
    if (home) return home.stub.backdropOf(pageId, viewerTgId);
    if (!(await this.pageFor(pageId, viewerTgId))) return null;
    const row = this.sql
      .exec<{
        mime: string;
        body: ArrayBuffer;
        v: string;
      }>(`select mime, body, v from page_backdrop where page_id = ?`, pageId)
      .toArray()[0];
    return row ? { mime: row.mime, bytes: row.body, v: row.v } : null;
  }

  /**
   * The things kept for a page's lists of things to do: in their place where the list is kept
   * for the page, otherwise the ones people added, first added first.
   */
  private addedRows(pageId: string): AddedRow[] {
    return this.sql
      .exec<AddedRow>(
        `select block, text, who, name, for_id, for_name, due from page_added where page_id = ?
         order by pos, at, text`,
        pageId,
      )
      .toArray();
  }

  /** The lists of things to do on a page that are kept for it: every thing a row of its own. */
  private keptLists(pageId: string): Set<string> {
    return new Set(
      this.sql
        .exec<{ block: string }>(`select block from page_kept where page_id = ?`, pageId)
        .toArray()
        .map((r) => r.block),
    );
  }

  /**
   * The people a thing to do may be given to: whoever lately wrote in the group, voted in one
   * of its latest polls or tapped an answer under one of its latest posts; guests left out.
   * Only the newest of each is read, however long the group's history is.
   */
  private people(): { id: string; name: string }[] {
    const guests = new Set(
      this.sql
        .exec<{ who: string }>(`select who from guests`)
        .toArray()
        .map((r) => r.who),
    );
    const known = new Map<string, string>();
    const take = (rows: { id: string | null; name: string | null }[]) => {
      for (const r of rows)
        if (r.id && r.name && !guests.has(r.id) && !known.has(r.id) && known.size < 60)
          known.set(r.id, r.name);
    };
    take(
      this.sql
        .exec<{ id: string | null; name: string | null }>(
          `select from_id as id, from_name as name from
             (select from_id, from_name, by_user_id from messages order by tg_id desc limit 400)
           where from_id is not null and by_user_id is null`,
        )
        .toArray(),
    );
    take(
      this.sql
        .exec<{ id: string; name: string }>(
          `select v.from_id as id, v.from_name as name from poll_votes v
           where v.poll_id in (select poll_id from polls order by tg_id desc limit 12)`,
        )
        .toArray(),
    );
    take(
      this.sql
        .exec<{ id: string; name: string }>(
          `select a.from_id as id, a.from_name as name from answers a
           where a.tg_id in (
             select tg_id from (select tg_id, buttons from messages order by tg_id desc limit 400)
             where buttons is not null)`,
        )
        .toArray(),
    );
    return [...known].map(([id, name]) => ({ id, name })).sort((a, b) => a.name.localeCompare(b.name));
  }

  /**
   * A page's words with its lists of things to do as they stand. A list that takes things from
   * the page (`add`) is kept for the page from the first time it is read: its things become
   * rows, in their place, and from then on those rows are the list (decision "Things to do kept
   * for the page"). Any other list has what people once added put after its own things.
   */
  private bodied(pageId: string, body: PageBody): PageBody {
    const kept = this.keptLists(pageId);
    for (const b of body.blocks ?? []) {
      if (b.type !== "checklist" || b.add !== true) continue;
      const name = blockKey(b)!;
      if (kept.has(name)) continue;
      const more = this.addedRows(pageId).filter((r) => r.block === name && !b.items.includes(r.text));
      const now = nowIso();
      b.items.forEach((text, i) =>
        this.sql.exec(
          `insert into page_added (page_id, block, text, who, name, at, pos) values (?1, ?2, ?3, '', '', ?4, ?5)
           on conflict (page_id, block, text) do update set pos = ?5`,
          pageId,
          name,
          text,
          now,
          i,
        ),
      );
      more.forEach((r, i) =>
        this.sql.exec(
          `update page_added set pos = ? where page_id = ? and block = ? and text = ?`,
          b.items.length + i,
          pageId,
          name,
          r.text,
        ),
      );
      this.sql.exec(`insert or ignore into page_kept (page_id, block) values (?, ?)`, pageId, name);
      kept.add(name);
    }
    const rows = this.addedRows(pageId);
    // (A kept list with nothing left on it is empty, not the page's words again.)
    if (!rows.length && !kept.size) return body;
    return {
      ...body,
      blocks: (body.blocks ?? []).map((b) => {
        if (b.type !== "checklist") return b;
        const name = blockKey(b)!;
        const mine = rows.filter((r) => r.block === name);
        if (kept.has(name)) return { ...b, items: mine.map((r) => r.text) };
        const more = mine.filter((r) => !b.items.includes(r.text)).map((r) => r.text);
        return more.length ? { ...b, items: [...b.items, ...more] } : b;
      }),
    };
  }

  /**
   * Someone in the group adds a thing to a page's list of things to do, where the list takes
   * them (`add`), or takes one off that was added from the page: their own, or anyone's for the
   * group's linker (decision "Things to do added from the page"). Never a guest. The same check
   * as reading the page; `seq` as for any change of theirs. Null is every kind of "no".
   */
  async todoPage(
    pageId: string,
    viewer: { tgId: string; name: string },
    ask: { block: string; text: string; on: boolean; seq: number },
  ): Promise<PageSeen | null> {
    const home = this.home();
    if (home) return home.stub.todoPage(pageId, viewer, ask);
    if (!(await this.pageFor(pageId, viewer.tgId))) return null;
    const text = ask.text.trim().replace(/\s+/g, " ");
    if (!this.mayEdit(viewer.tgId) || !text || text.length > ADDED_ITEM_MAX) return null;
    const went = this.ctx.storage.transactionSync(() => {
      const page = this.pageRow(pageId)!;
      const body = JSON.parse(page.body) as PageBody;
      const block = (body.blocks ?? []).find((b) => b.type === "checklist" && blockKey(b) === ask.block);
      if (!block || block.type !== "checklist") return "closed";
      this.bodied(pageId, body);
      const kept = this.keptLists(pageId).has(ask.block);
      // Each thing has its own order of changes, so two different things sent close together
      // both land whichever arrives first.
      const slot = `${ADD_SLOT}${ask.block}`;
      const seen = this.sql
        .exec<{
          seq: number | null;
        }>(
          `select max(seq) as seq from page_mark_seen where page_id = ? and block = ? and item = ? and who = ?`,
          pageId,
          slot,
          text.toLowerCase(),
          viewer.tgId,
        )
        .one().seq;
      if (seen !== null && seen >= ask.seq) return "late";
      // Kept even when nothing changes: a taking off that arrives before its adding must
      // still stop that adding when it comes.
      this.sql.exec(
        `insert into page_mark_seen (page_id, block, item, who, seq) values (?1, ?2, ?3, ?4, ?5)
         on conflict (page_id, block, item, who) do update set seq = ?5`,
        pageId,
        slot,
        text.toLowerCase(),
        viewer.tgId,
        ask.seq,
      );
      const rows = this.addedRows(pageId).filter((r) => r.block === ask.block);
      const same = (x: string) => x.toLowerCase() === text.toLowerCase();
      const had = rows.find((r) => same(r.text));
      if (ask.on) {
        // Already there, in any letters: nothing to add.
        if (had || (!kept && block.items.some(same))) return "same";
        if (block.add !== true) return "closed";
        if (rows.length >= ADDED_MAX) return "closed";
      } else {
        if (!had) return "same";
      }
      if (ask.on)
        this.sql.exec(
          `insert into page_added (page_id, block, text, who, name, at, pos)
           values (?1, ?2, ?3, ?4, ?5, ?6,
             (select coalesce(max(pos), -1) + 1 from page_added where page_id = ?1 and block = ?2))`,
          pageId,
          ask.block,
          text,
          viewer.tgId,
          viewer.name.slice(0, 200),
          nowIso(),
        );
      else {
        // With it go its tick and the reminders of it, unless the page itself has the thing too.
        this.sql.exec(
          `delete from page_added where page_id = ? and block = ? and text = ?`,
          pageId,
          ask.block,
          had!.text,
        );
        if (kept || !block.items.includes(had!.text)) {
          this.sql.exec(
            `delete from page_marks where page_id = ? and block = ? and item = ?`,
            pageId,
            ask.block,
            had!.text,
          );
          this.sql.exec(
            `delete from page_mark_seen where page_id = ? and block = ? and item = ?`,
            pageId,
            ask.block,
            had!.text,
          );
          this.sql.exec(
            `delete from page_tells where page_id = ? and kind = 'todo' and block = ? and text = ?`,
            pageId,
            ask.block,
            had!.text,
          );
        }
      }
      const by = { id: viewer.tgId, name: viewer.name };
      const item = ask.on ? text : had!.text;
      this.note(by, "todo", { pageId }, { block: ask.block, item, change: ask.on ? "add" : "remove" });
      this.tell(
        pageId,
        body,
        by,
        ask.on
          ? `${viewer.name} added "${item}" to ${block.heading}`
          : `${viewer.name} took "${item}" off ${block.heading}`,
      );
      audit(
        this.sql,
        { userId: null, source: "link" },
        { action: "telegram.page_todo", entityType: "telegram_page", entityId: pageId, after: {} },
      );
      return "done";
    });
    if (went === "closed") return null;
    if (went === "done") this.tellSoon();
    return this.pageSeen(pageId, viewer.tgId);
  }

  /**
   * Someone in the group changes a thing on a list of things to do that is kept for the page:
   * its words (`to`), who it is for (`for`: a person of the group, or null for nobody), the day
   * it is due (`due`, or null) or its place (`move`: one up or one down). Never a guest; the
   * same check as reading the page; `seq` as for any change of theirs. Null is every kind of "no".
   */
  async todoSet(
    pageId: string,
    viewer: { tgId: string; name: string },
    ask: {
      block: string;
      text: string;
      seq: number;
      to?: string;
      for?: string | null;
      due?: string | null;
      move?: -1 | 1;
    },
  ): Promise<PageSeen | null> {
    const home = this.home();
    if (home) return home.stub.todoSet(pageId, viewer, ask);
    if (!(await this.pageFor(pageId, viewer.tgId))) return null;
    if (!this.mayEdit(viewer.tgId)) return null;
    const to = ask.to === undefined ? undefined : ask.to.trim().replace(/\s+/g, " ");
    if (to !== undefined && (!to || to.length > ADDED_ITEM_MAX)) return null;
    if (ask.due != null && !/^\d{4}-\d{2}-\d{2}$/.test(ask.due)) return null;
    const went = this.ctx.storage.transactionSync(() => {
      const page = this.pageRow(pageId)!;
      const body = JSON.parse(page.body) as PageBody;
      const block = (body.blocks ?? []).find((b) => b.type === "checklist" && blockKey(b) === ask.block);
      if (!block || block.type !== "checklist" || block.add !== true) return "closed";
      this.bodied(pageId, body);
      const slot = `${ADD_SLOT}${ask.block}`;
      const low = ask.text.toLowerCase();
      const seen = this.sql
        .exec<{
          seq: number | null;
        }>(
          `select max(seq) as seq from page_mark_seen where page_id = ? and block = ? and item = ? and who = ?`,
          pageId,
          slot,
          low,
          viewer.tgId,
        )
        .one().seq;
      if (seen !== null && seen >= ask.seq) return "late";
      const stamp = (item: string) =>
        this.sql.exec(
          `insert into page_mark_seen (page_id, block, item, who, seq) values (?1, ?2, ?3, ?4, ?5)
           on conflict (page_id, block, item, who) do update set seq = max(seq, ?5)`,
          pageId,
          slot,
          item,
          viewer.tgId,
          ask.seq,
        );
      stamp(low);
      const rows = this.addedRows(pageId).filter((r) => r.block === ask.block);
      const at = rows.findIndex((r) => r.text.toLowerCase() === low);
      // Taken off meanwhile: nothing to change.
      if (at < 0) return "same";
      const row = rows[at]!;
      const by = { id: viewer.tgId, name: viewer.name };
      const where = [pageId, ask.block, row.text] as const;
      let text = row.text;
      let did = false;
      if (to !== undefined && to !== row.text) {
        // The same words as another thing on the list, in any letters: left as it was.
        if (rows.some((r, i) => i !== at && r.text.toLowerCase() === to.toLowerCase())) return "same";
        // Its tick and the reminders of it go with it to its new words.
        this.sql.exec(
          `update page_added set text = ?4 where page_id = ?1 and block = ?2 and text = ?3`,
          ...where,
          to,
        );
        this.sql.exec(
          `update or replace page_marks set item = ?4 where page_id = ?1 and block = ?2 and item = ?3`,
          ...where,
          to,
        );
        this.sql.exec(
          `update or replace page_mark_seen set item = ?4 where page_id = ?1 and block = ?2 and item = ?3`,
          ...where,
          to,
        );
        this.sql.exec(
          `update page_tells set text = ?4 where page_id = ?1 and kind = 'todo' and block = ?2 and text = ?3`,
          ...where,
          to,
        );
        stamp(to.toLowerCase());
        text = to;
        did = true;
        this.note(by, "todo", { pageId }, { block: ask.block, item: to, change: "edit" });
        this.tell(pageId, body, by, `${viewer.name} changed "${row.text}" to "${to}" in ${block.heading}`);
      }
      const now = [pageId, ask.block, text] as const;
      if (ask.for !== undefined && ask.for !== row.for_id) {
        const who = ask.for === null ? null : this.people().find((p) => p.id === ask.for);
        if (who === undefined) return "closed";
        this.sql.exec(
          `update page_added set for_id = ?4, for_name = ?5 where page_id = ?1 and block = ?2 and text = ?3`,
          ...now,
          who?.id ?? null,
          who?.name.slice(0, 200) ?? null,
        );
        did = true;
        this.note(by, "todo", { pageId }, { block: ask.block, item: text, change: "assign" });
        if (who)
          this.tell(
            pageId,
            body,
            by,
            who.id === viewer.tgId
              ? `${viewer.name} took on "${text}" in ${block.heading}`
              : `${viewer.name} gave "${text}" to ${who.name} in ${block.heading}`,
          );
      }
      if (ask.due !== undefined && ask.due !== row.due) {
        this.sql.exec(
          `update page_added set due = ?4 where page_id = ?1 and block = ?2 and text = ?3`,
          ...now,
          ask.due,
        );
        did = true;
        this.note(by, "todo", { pageId }, { block: ask.block, item: text, change: "due" });
      }
      const other = ask.move ? rows[at + ask.move] : undefined;
      if (other) {
        // Every thing is given its place afresh, then the two change places.
        const order = rows.map((r) => (r === row ? text : r.text));
        [order[at], order[at + ask.move!]] = [order[at + ask.move!]!, order[at]!];
        order.forEach((t, i) =>
          this.sql.exec(
            `update page_added set pos = ? where page_id = ? and block = ? and text = ?`,
            i,
            pageId,
            ask.block,
            t,
          ),
        );
        did = true;
        this.note(by, "todo", { pageId }, { block: ask.block, item: text, change: "move" });
      }
      if (!did) return "same";
      audit(
        this.sql,
        { userId: null, source: "link" },
        { action: "telegram.page_todo_set", entityType: "telegram_page", entityId: pageId, after: {} },
      );
      return "done";
    });
    if (went === "closed") return null;
    if (went === "done") this.tellSoon();
    return this.pageSeen(pageId, viewer.tgId);
  }

  /**
   * Someone in the group adds a dated thing to a block of them on a page, where the block takes
   * them (`add`), changes any thing on one (`set`) or takes any off (decisions "Dated things
   * added from the page", "A page's words, changed on the page"). Never a guest; the same check
   * as reading the page. A thing carries the id its phone gave it, so one sent again is the
   * same thing; one the page was written with is named by `was`, its words and moment as they
   * stood, and takes the id when it is changed. With `ask`, where the block has answers for it, the thing is also posted in the
   * page's topic with those answers to tap, and that post is the thing's. Null is every "no".
   */
  async eventPage(
    pageId: string,
    viewer: { tgId: string; name: string },
    ask: {
      block: string;
      id: string;
      key?: string;
      was?: { title: string; at: string };
      add?: { title: string; at: string; minutes?: number; place?: string; ask?: boolean };
      set?: { title: string; at: string; minutes?: number; place?: string };
    },
  ): Promise<PageSeen | null> {
    const home = this.home();
    if (home) return home.stub.eventPage(pageId, viewer, ask);
    if (!(await this.pageFor(pageId, viewer.tgId))) return null;
    if (!this.mayEdit(viewer.tgId) || !/^[0-9A-Za-z]{10,40}$/.test(ask.id)) return null;
    if (ask.key !== undefined && !/^[0-9A-Za-z]{10,40}$/.test(ask.key)) return null;
    const add = ask.add;
    const set = add ? undefined : ask.set;
    const sent = add ?? set;
    const title = sent?.title.trim().replace(/\s+/g, " ") ?? "";
    const place = sent?.place?.trim().replace(/\s+/g, " ") ?? "";
    if (sent) {
      if (!title || title.length > 80 || place.length > 120) return null;
      if (!dayOf(sent.at) || Number.isNaN(Date.parse(sent.at))) return null;
      if (
        sent.minutes !== undefined &&
        !(Number.isInteger(sent.minutes) && sent.minutes >= 1 && sent.minutes <= 6000)
      )
        return null;
    }
    let post: { text: string; answers: string[]; topic: number | null } | null = null;
    const went = this.ctx.storage.transactionSync(() => {
      const page = this.pageRow(pageId)!;
      const body = JSON.parse(page.body) as PageBody;
      const block = (body.blocks ?? []).find((b) => b.type === "events" && eventsKey(b) === ask.block);
      if (!block || block.type !== "events") return "closed";
      if (this.keyed(pageId, ask.key)) return "same";
      // By the id its phone gave it; a thing the page was written with, by how it stood.
      const was = ask.was;
      const had =
        block.items.find((i) => i.id === ask.id) ??
        (was && !add
          ? block.items.find((i) => !i.id && i.title === was.title && i.at === was.at)
          : undefined);
      const by = { id: viewer.tgId, name: viewer.name };
      let change = "add";
      if (add) {
        // Sent again, or the same thing at the same moment already there: nothing more.
        if (had || block.items.some((i) => i.title === title && i.at === add.at)) return "same";
        if (block.add !== true || block.items.length >= EVENTS_MAX) return "closed";
        block.items.push({
          title,
          at: add.at,
          ...(add.minutes ? { minutes: add.minutes } : {}),
          ...(place ? { place } : {}),
          id: ask.id,
          who: viewer.tgId,
          by: viewer.name.slice(0, 200),
        });
        const words = `${title}, ${stretchWords(add.at, add.minutes)}${place ? `, ${place}` : ""}`;
        // Asked about in the chat, the post itself tells of it; otherwise a line does.
        if (add.ask)
          post = {
            text: words.slice(0, 1000),
            answers: block.ask?.length ? block.ask : ASK_DEFAULT,
            topic: page.topic,
          };
        else this.tell(pageId, body, by, `${viewer.name} added ${words} to ${block.heading}`);
      } else if (set) {
        // Gone, or changed meanwhile by someone else: nothing is guessed at.
        if (!had) return "same";
        const lasts = set.minutes || undefined;
        if (had.title === title && had.at === set.at && had.minutes === lasts && (had.place ?? "") === place)
          return "same";
        if (block.items.some((i) => i !== had && i.title === title && i.at === set.at)) return "same";
        const old = `${had.title}, ${stretchWords(had.at, had.minutes)}`;
        if ((had.place ?? "") !== place) delete had.place_url;
        had.title = title;
        had.at = set.at;
        if (lasts) had.minutes = lasts;
        else delete had.minutes;
        if (place) had.place = place;
        else delete had.place;
        had.id ??= ask.id;
        change = "set";
        this.tell(
          pageId,
          body,
          by,
          `${viewer.name} changed ${old} in ${block.heading}: now ${title}, ${stretchWords(set.at, lasts)}${place ? `, ${place}` : ""}`,
        );
      } else {
        if (!had) return "same";
        change = "remove";
        block.items = block.items.filter((i) => i !== had);
        this.tell(
          pageId,
          body,
          by,
          `${viewer.name} took ${had.title}, ${stretchWords(had.at, had.minutes)} off ${block.heading}`,
        );
      }
      this.sql.exec(`update pages set body = ? where id = ?`, JSON.stringify(body), pageId);
      this.note(by, "event", { pageId }, { block: ask.block, change });
      audit(
        this.sql,
        { userId: null, source: "link" },
        { action: "telegram.page_event", entityType: "telegram_page", entityId: pageId, after: {} },
      );
      return "done";
    });
    if (went === "closed") return null;
    if (went === "done") {
      // The reminders follow the dated things as they now stand.
      this.remindSet(pageId);
      this.tellSoon();
    }
    const asked = post as { text: string; answers: string[]; topic: number | null } | null;
    const chatId = getMeta(this.sql, "chat_id");
    if (asked && chatId) {
      // Not reaching Telegram leaves the thing on the page, only without its post.
      try {
        const buttons: ButtonInput[] = asked.answers.map((text) => ({ text }));
        const sent = await sendMessage(
          this.env,
          chatId,
          asked.text,
          null,
          asked.topic,
          keyboardOf(buttons, new Map()),
        );
        if (getMeta(this.sql, "chat_id") === chatId) {
          const id = ulid();
          this.ctx.storage.transactionSync(() => {
            this.sql.exec(
              `insert into messages (id, tg_id, at, from_id, from_name, kind, text, by_user_id, topic, buttons)
               values (?, ?, ?, null, 'Bot', 'text', ?, ?, ?, ?) on conflict (tg_id) do nothing`,
              id,
              sent.messageId,
              sent.at,
              asked.text,
              this.owners()[0] ?? null,
              asked.topic,
              JSON.stringify(buttons),
            );
            // The thing may have been taken off, or the page written afresh, meanwhile.
            const page = this.pageRow(pageId);
            if (!page) return;
            const body = JSON.parse(page.body) as PageBody;
            for (const b of body.blocks ?? [])
              if (b.type === "events")
                for (const i of b.items)
                  if (i.id === ask.id && !i.poll) {
                    i.poll = id;
                    this.sql.exec(`update pages set body = ? where id = ?`, JSON.stringify(body), pageId);
                  }
          });
        }
      } catch {
        // Left without its post.
      }
    }
    return this.pageSeen(pageId, viewer.tgId);
  }

  /**
   * Whether a change a phone named with a key of its own was already dealt with on this page;
   * if not, it is from now on (for a day). A change sent again long after others changed the
   * same thing must not be made twice (rule 8).
   */
  private keyed(pageId: string, key: string | undefined): boolean {
    if (!key) return false;
    if (
      this.sql.exec(`select 1 from page_edit_keys where page_id = ? and key = ?`, pageId, key).toArray()
        .length
    )
      return true;
    this.sql.exec(`delete from page_edit_keys where at < ?`, new Date(Date.now() - 86_400_000).toISOString());
    this.sql.exec(`insert into page_edit_keys (page_id, key, at) values (?, ?, ?)`, pageId, key, nowIso());
    return false;
  }

  /**
   * Someone in the group changes a plain line of a page from the page itself: another put in
   * its place (`was` and `now`), a new one added (`now`), or one taken off (`was`) (decision
   * "A page's words, changed on the page"). Never a guest; the same check as reading the page.
   * `block` is the part's heading ("" for one with none); `was` is the line as it stands,
   * whole. A change sent again, or to a line no longer there, changes nothing: the page comes
   * back as it stands. Null is every "no".
   */
  async linePage(
    pageId: string,
    viewer: { tgId: string; name: string },
    ask: { block: string; n?: number; key?: string; was?: string; now?: string },
  ): Promise<PageSeen | null> {
    const home = this.home();
    if (home) return home.stub.linePage(pageId, viewer, ask);
    if (!(await this.pageFor(pageId, viewer.tgId))) return null;
    if (!this.mayEdit(viewer.tgId)) return null;
    const now = ask.now?.trim().replace(/\s+/g, " ") ?? "";
    const was = ask.was ?? "";
    if ((!now && !was) || now.length > LINE_MAX || (ask.now !== undefined && !now)) return null;
    if (ask.key !== undefined && !/^[0-9A-Za-z]{10,40}$/.test(ask.key)) return null;
    const went = this.ctx.storage.transactionSync(() => {
      const page = this.pageRow(pageId)!;
      const body = JSON.parse(page.body) as PageBody;
      // The part the page named by its place among the parts of plain lines, when it is still
      // of that heading; else the only one of that heading, or the only one that holds the
      // line. Never the first of several.
      const every = (body.blocks ?? []).flatMap((b) => (b.type === "lines" ? [b] : []));
      const all = every.filter((b) => (b.heading ?? "") === ask.block);
      const placed = ask.n === undefined ? undefined : every[ask.n];
      const holding = was ? all.filter((b) => b.items.includes(was)) : [];
      const block =
        placed && all.includes(placed)
          ? placed
          : all.length === 1
            ? all[0]
            : holding.length === 1
              ? holding[0]
              : undefined;
      if (!block) return "closed";
      if (this.keyed(pageId, ask.key)) return "same";
      const heading = block.heading ?? page.title;
      const by = { id: viewer.tgId, name: viewer.name };
      const at = was ? block.items.indexOf(was) : -1;
      let said: string;
      if (was && now) {
        if (at < 0 || was === now || block.items.includes(now)) return "same";
        block.items[at] = now;
        said = `${viewer.name} changed a line in ${heading}: "${was}" is now "${now}"`;
      } else if (now) {
        if (block.items.includes(now)) return "same";
        if (block.items.length >= LINES_MAX) return "closed";
        block.items.push(now);
        said = `${viewer.name} added a line to ${heading}: ${now}`;
      } else {
        if (at < 0) return "same";
        block.items.splice(at, 1);
        said = `${viewer.name} took a line off ${heading}: ${was}`;
      }
      this.sql.exec(
        `update pages set body = ?, updated_at = ? where id = ?`,
        JSON.stringify(body),
        nowIso(),
        pageId,
      );
      this.note(by, "line", { pageId }, { block: heading, from: was || null, to: now || null, in: "page" });
      this.tell(pageId, body, by, said);
      audit(
        this.sql,
        { userId: null, source: "link" },
        { action: "telegram.page_line", entityType: "telegram_page", entityId: pageId, after: {} },
      );
      return "done";
    });
    if (went === "closed") return null;
    if (went === "done") this.tellSoon();
    return this.pageSeen(pageId, viewer.tgId);
  }

  /** What people wrote for themselves in one block of a page, first written first. */
  private ownRows(pageId: string, block: string): OwnRow[] {
    return this.sql
      .exec<{
        who: string;
        name: string;
        role: string;
        items: string;
      }>(
        `select who, name, role, items from page_own where page_id = ? and block = ? order by at, who`,
        pageId,
        block,
      )
      .toArray()
      .map((r) => ({ who: r.who, name: r.name, role: r.role, items: JSON.parse(r.items) as string[] }));
  }

  /**
   * Someone in the group writes lines in a page's `own` block, changes them, or (with no lines)
   * takes them away; never a guest. Their own, or with `to` anyone else's: a part that is
   * there, or a new one under a name they give (decision "Anyone's part, by anyone"). The same
   * check as reading the page. `seq` is their phone's own number for the change: sent again,
   * or arriving after a newer one of theirs to the same part, it changes nothing. Null is
   * every kind of "no".
   */
  async ownPage(
    pageId: string,
    viewer: { tgId: string; name: string },
    own: { block: string; role: string; items: string[]; seq: number; to?: OwnTo },
  ): Promise<PageSeen | null> {
    const home = this.home();
    if (home) return home.stub.ownPage(pageId, viewer, own);
    if (!(await this.pageFor(pageId, viewer.tgId))) return null;
    const went = this.setOwn(pageId, viewer, own);
    if (went === "refused" || went === "bad" || went === "closed") return null;
    this.tellSoon();
    return this.pageSeen(pageId, viewer.tgId);
  }

  /** The change itself, for the page and for the bot asked in the chat; the caller has checked they are in the group. */
  private setOwn(
    pageId: string,
    viewer: { tgId: string; name: string },
    own: { block: string; role: string; items: string[]; seq: number; to?: OwnTo },
  ): "done" | "same" | "late" | "closed" | "refused" | "bad" {
    const role = own.role.trim().replace(/\s+/g, " ");
    const items = own.items.map((i) => i.trim().replace(/\s+/g, " ")).filter(Boolean);
    if (!this.mayEdit(viewer.tgId)) return "refused";
    if (
      role.length > OWN_ROLE_MAX ||
      items.length > OWN_ITEMS_MAX ||
      items.some((i) => i.length > OWN_ITEM_MAX)
    )
      return "bad";
    const same = (x: string, y: string) => x.trim().toLowerCase() === y.trim().toLowerCase();
    return this.ctx.storage.transactionSync(() => {
      const page = this.pageRow(pageId)!;
      const body = JSON.parse(page.body) as PageBody;
      const block = (body.blocks ?? []).find((b) => b.type === "own" && blockKey(b) === own.block);
      if (!block || block.type !== "own") return "closed";
      const rows = this.ownRows(pageId, own.block);
      const mine = viewer.name.slice(0, 200);
      // Whose part: their own, one that is there (by its key, else by its name), or a new one
      // under the name given. A name that is their own is their own part.
      let whose = { who: viewer.tgId, name: mine };
      if (own.to) {
        const asked = own.to.name.trim().replace(/\s+/g, " ");
        const there =
          (own.to.key ? rows.find((r) => r.who === own.to!.key) : undefined) ??
          (asked ? rows.find((r) => same(r.name, asked)) : undefined);
        if (there) whose = { who: there.who, name: there.name };
        else if (!asked || asked.length > OWN_NAME_MAX) return "bad";
        else if (!same(asked, mine)) whose = { who: ownKey(asked), name: asked };
      }
      const theirs = whose.who === viewer.tgId;
      const slot = `${OWN_SLOT}${own.block}`;
      // Counted under the part's name, which stays the same whether the part is kept under the
      // name or under the person, there or taken off: an older change sent again stays older.
      const part = theirs ? "" : ownKey(whose.name);
      const seen = this.sql
        .exec<{
          seq: number | null;
        }>(
          `select max(seq) as seq from page_mark_seen where page_id = ? and block = ? and item = ? and who = ?`,
          pageId,
          slot,
          part,
          viewer.tgId,
        )
        .one().seq;
      if (seen !== null && seen >= own.seq) return "late";
      this.sql.exec(
        `insert into page_mark_seen (page_id, block, item, who, seq) values (?1, ?2, ?5, ?3, ?4)
         on conflict (page_id, block, item, who) do update set seq = ?4`,
        pageId,
        slot,
        viewer.tgId,
        own.seq,
        part,
      );
      // A part someone wrote for them under their name becomes their own, in its place.
      const forThem = theirs ? rows.find((r) => r.who === ownKey(mine)) : undefined;
      if (forThem && !rows.some((r) => r.who === viewer.tgId)) {
        this.sql.exec(
          `update page_own set who = ?4 where page_id = ?1 and block = ?2 and who = ?3`,
          pageId,
          own.block,
          forThem.who,
          viewer.tgId,
        );
        forThem.who = viewer.tgId;
      }
      const row = rows.find((r) => r.who === whose.who);
      // What the page was written with for someone of that name shows until a part of theirs does.
      const seed = (block.people ?? []).find((p) => same(p.name, whose.name));
      const was = row ? (row.items.length ? row : undefined) : seed;
      if (!items.length) {
        if (!was) return "same";
        // Taken off for good: with nothing kept, what the page was written with would be back.
        if (seed)
          this.sql.exec(
            `insert into page_own (page_id, block, who, name, role, items, at) values (?1, ?2, ?3, ?4, '', '[]', ?5)
             on conflict (page_id, block, who) do update set role = '', items = '[]'`,
            pageId,
            own.block,
            whose.who,
            whose.name,
            nowIso(),
          );
        else
          this.sql.exec(
            `delete from page_own where page_id = ? and block = ? and who = ?`,
            pageId,
            own.block,
            whose.who,
          );
      } else {
        if (
          was &&
          (was.role ?? "") === role &&
          was.items.join("\n") === items.join("\n") &&
          (!theirs || (row && row.name === whose.name))
        )
          return "same";
        this.sql.exec(
          `insert into page_own (page_id, block, who, name, role, items, at) values (?1, ?2, ?3, ?4, ?5, ?6, ?7)
           on conflict (page_id, block, who) do update set name = ?4, role = ?5, items = ?6`,
          pageId,
          own.block,
          whose.who,
          whose.name,
          role,
          JSON.stringify(items),
          nowIso(),
        );
      }
      const by = { id: viewer.tgId, name: viewer.name };
      const of = theirs ? "theirs" : `${whose.name}'s`;
      this.note(
        by,
        "own",
        { pageId },
        { block: own.block, ...(theirs ? {} : { whose: whose.name }), from: was?.items ?? [], to: items },
      );
      this.tell(
        pageId,
        body,
        by,
        !items.length
          ? `${viewer.name} took ${of} off ${block.heading}`
          : `${viewer.name} ${(theirs ? row?.items.length : was) ? "changed" : "added"} ${of} in ${block.heading}: ${items.join(", ")}`,
      );
      audit(
        this.sql,
        { userId: null, source: "link" },
        { action: "telegram.page_own", entityType: "telegram_page", entityId: pageId, after: {} },
      );
      return "done";
    });
  }

  // ---- Money on a page (decision "Money on a page"; money.ts adds it up). ----

  /** A money block's entries, oldest first, and who shares it now: the last list set on the page, else the page's own. */
  private moneyKept(
    pageId: string,
    block: string,
    seeds: MoneyPerson[],
  ): { rows: MoneyRow[]; people: MoneyPerson[] } {
    const all = this.sql
      .exec<{
        id: string;
        kind: string;
        what: string;
        paise: number;
        who: string;
        to_who: string;
        by_name: string;
        at: string;
        rough: number;
        max_paise: number;
        each: number;
      }>(
        `select id, kind, what, paise, who, to_who, by_name, at, rough, max_paise, each from page_money
         where page_id = ? and block = ? order by at, id`,
        pageId,
        block,
      )
      .toArray();
    const set = all.filter((r) => r.kind === "who").at(-1);
    return {
      rows: all
        .filter((r) => r.kind === "in" || r.kind === "out" || r.kind === "pay" || r.kind === "undo")
        .map((r) => ({
          id: r.id,
          kind: r.kind as MoneyRow["kind"],
          what: r.what,
          paise: r.paise,
          who: r.who,
          to: r.to_who,
          by_name: r.by_name,
          at: r.at,
          ...(r.rough ? { rough: true } : {}),
          ...(r.max_paise > r.paise ? { max_paise: r.max_paise } : {}),
          ...(r.each ? { each: true } : {}),
        })),
      people: set ? (JSON.parse(set.what) as MoneyPerson[]) : seeds,
    };
  }

  /** How one person likes to be paid, as they wrote it. */
  private payOf(tgId: string): PayDetails | null {
    const r = this.sql
      .exec<{ upi: string; bank: string }>(`select upi, bank from pay_details where who = ?`, tgId)
      .toArray()[0];
    return r && (r.upi || r.bank) ? { upi: r.upi, bank: r.bank } : null;
  }

  /** The one person who wrote how they like to be paid under that name; two of a name are nobody (never a guess). */
  private payNamed(name: string): (PayDetails & { name: string }) | null {
    const rows = this.sql
      .exec<{
        name: string;
        upi: string;
        bank: string;
      }>(
        `select name, upi, bank from pay_details where name_key = ? and (upi <> '' or bank <> '') limit 2`,
        moneyKey(name),
      )
      .toArray();
    return rows.length === 1 ? rows[0]! : null;
  }

  /**
   * How the person someone owes likes to be paid: handed only to someone of the group (never a
   * guest) whom the page's money, as it stands, tells to send `to` something, with how much.
   * Null is every kind of "no".
   */
  async payTo(
    pageId: string,
    viewer: { tgId: string; name: string },
    ask: { block: string; to: string },
  ): Promise<{ name: string; upi: string; bank: string; paise: number; text: string; note: string } | null> {
    const home = this.home();
    if (home) return home.stub.payTo(pageId, viewer, ask);
    if (!(await this.pageFor(pageId, viewer.tgId)) || !this.mayEdit(viewer.tgId)) return null;
    const page = this.pageRow(pageId)!;
    const body = JSON.parse(page.body) as PageBody;
    const block = (body.blocks ?? []).find((b) => b.type === "money" && blockKey(b) === ask.block);
    if (!block || block.type !== "money") return null;
    const kept = this.moneyKept(pageId, ask.block, block.people ?? []);
    const due = moneySum(kept.people, kept.rows).pay.find(
      (p) => moneyKey(p.from) === moneyKey(viewer.name) && moneyKey(p.to) === moneyKey(ask.to),
    );
    const how = due ? this.payNamed(due.to) : null;
    if (!due || !how) return null;
    return {
      name: how.name,
      upi: how.upi,
      bank: how.bank,
      paise: due.paise,
      text: formatINR(due.paise),
      note: page.title.slice(0, 40),
    };
  }

  /**
   * Someone in the group (never a guest) adds to a page's money: something that comes in or
   * was spent or sent (`add`; with `was`, in place of the entry of that id), takes an entry
   * back (`undo`), says who shares it and how (`people`), or has the whole posted in the
   * page's topic (`say`). Nothing kept is ever changed: an entry taken back stays, with the
   * entry that took it back. `id` is the phone's own name for the change, so one sent again
   * is the same one. The same check as reading the page; null is every kind of "no".
   */
  async moneyPage(
    pageId: string,
    viewer: { tgId: string; name: string },
    ask: MoneyAsk,
  ): Promise<PageSeen | null> {
    const home = this.home();
    if (home) return home.stub.moneyPage(pageId, viewer, ask);
    if (!(await this.pageFor(pageId, viewer.tgId))) return null;
    if (!this.mayEdit(viewer.tgId)) return null;
    if (!(await this.moneyChange(pageId, viewer, ask, { userId: null, source: "link" }))) return null;
    return this.pageSeen(pageId, viewer.tgId);
  }

  /**
   * The same from outside Telegram, by whoever linked the group (an assistant of theirs, after
   * they agreed: the operation asks first). Entries only: something that comes in or was
   * spent, one in place of another, or one taken back; never a payment between two people,
   * which is theirs to mark. The answer is the block in plain words as it now stands.
   */
  async moneyFrom(
    actor: Actor,
    pageId: string,
    ask: Pick<MoneyAsk, "block" | "id" | "add" | "was" | "undo">,
  ): Promise<{ changed: boolean } & Awaited<ReturnType<TelegramGroupObject["moneyRead"]>>> {
    this.need(actor.userId ?? "");
    const page = this.pageRow(pageId);
    const block =
      page &&
      (JSON.parse(page.body) as PageBody).blocks?.find(
        (b) => b.type === "money" && blockKey(b) === ask.block,
      );
    if (!block || block.type !== "money")
      throw new ObjectError("not_found", "That page has no money part of that name");
    if (ask.add?.kind === "pay")
      throw new ObjectError(
        "validation_failed",
        "A payment between two people is theirs to mark on the page",
      );
    const went = await this.moneyChange(pageId, { tgId: "", name: "" }, ask, actor);
    if (!went) throw new ObjectError("validation_failed", "That can't be written as it is");
    return { changed: went === "done", ...(await this.moneyRead(actor.userId ?? "", pageId, ask.block)) };
  }

  /** A page's money part for whoever linked the group: its entries with their ids, and the whole in plain words. */
  async moneyRead(
    userId: string,
    pageId: string,
    key: string,
  ): Promise<{
    heading: string;
    entries: {
      id: string;
      kind: "in" | "out" | "pay";
      what: string;
      amount_paise: number;
      amount: string;
      max_paise?: number;
      not_confirmed?: boolean;
      each?: boolean;
      who: string;
      to?: string;
    }[];
    lines: string[];
  }> {
    this.need(userId);
    const page = this.pageRow(pageId);
    const block =
      page &&
      (JSON.parse(page.body) as PageBody).blocks?.find((b) => b.type === "money" && blockKey(b) === key);
    if (!block || block.type !== "money")
      throw new ObjectError("not_found", "That page has no money part of that name");
    const kept = this.moneyKept(pageId, key, block.people ?? []);
    return {
      heading: block.heading,
      entries: standing(kept.rows).map((r) => ({
        id: r.id,
        kind: r.kind as "in" | "out" | "pay",
        what: r.what,
        amount_paise: r.paise,
        amount: entryWords(r),
        ...((r.max_paise ?? 0) > r.paise ? { max_paise: r.max_paise } : {}),
        ...(r.kind !== "pay" && isRough(r) ? { not_confirmed: true } : {}),
        ...(r.each ? { each: true } : {}),
        who: r.who,
        ...(r.kind === "pay" ? { to: r.to } : {}),
      })),
      lines: moneyWords(block.heading, kept.people, kept.rows),
    };
  }

  /** What `moneyPage` and `moneyFrom` both do once the one asking is known to be allowed. */
  private async moneyChange(
    pageId: string,
    viewer: { tgId: string; name: string },
    ask: MoneyAsk,
    actor: Actor,
  ): Promise<"done" | "same" | null> {
    if (!/^[0-9A-Za-z]{10,40}$/.test(ask.id)) return null;
    const someone = viewer.name || "Someone";
    const tidy = (v: string | undefined) => (v ?? "").trim().replace(/\s+/g, " ");
    const add = ask.add && {
      kind: ask.add.kind,
      what: tidy(ask.add.what),
      paise: ask.add.paise,
      who: tidy(ask.add.who),
      to: ask.add.kind === "pay" ? tidy(ask.add.to) : "",
      rough: ask.add.kind !== "pay" && !!ask.add.rough,
      max_paise: ask.add.kind !== "pay" ? (ask.add.max_paise ?? 0) : 0,
      each: ask.add.kind === "in" && !!ask.add.each,
    };
    if (add) {
      if (!Number.isSafeInteger(add.paise) || add.paise < 1 || add.paise > MONEY_PAISE_MAX) return null;
      if (add.what.length > MONEY_WHAT_MAX || add.who.length > MONEY_NAME_MAX) return null;
      if (add.to.length > MONEY_NAME_MAX) return null;
      if (add.kind !== "pay" && !add.what) return null;
      if (add.kind !== "in" && !add.who) return null;
      if (add.kind === "pay" && (!add.to || moneyKey(add.to) === moneyKey(add.who))) return null;
      // From-to: the far end is more than the near one, and the whole is then a guess.
      if (add.max_paise) {
        if (!Number.isSafeInteger(add.max_paise) || add.max_paise <= add.paise) return null;
        if (add.max_paise > MONEY_PAISE_MAX) return null;
        add.rough = true;
      }
      // Money someone already holds is there to be counted: never a guess.
      if (add.kind === "in" && add.who && add.rough) return null;
    }
    let people: MoneyPerson[] | null = null;
    if (ask.people) {
      people = ask.people.map((p) => ({
        name: tidy(p.name),
        ...(p.fixed_paise != null ? { fixed_paise: p.fixed_paise } : { parts: p.parts ?? 1 }),
      }));
      if (people.length > MONEY_PEOPLE_MAX) return null;
      if (new Set(people.map((p) => moneyKey(p.name))).size < people.length) return null;
      for (const p of people) {
        if (!p.name || p.name.length > MONEY_NAME_MAX) return null;
        if (
          p.fixed_paise != null &&
          !(Number.isSafeInteger(p.fixed_paise) && p.fixed_paise >= 0 && p.fixed_paise <= MONEY_PAISE_MAX)
        )
          return null;
        if (p.parts != null && !(Number.isInteger(p.parts) && p.parts >= 0 && p.parts <= MONEY_PARTS_MAX))
          return null;
      }
    }
    const details = ask.details && { upi: tidy(ask.details.upi), bank: ask.details.bank.trim() };
    if (details && ((details.upi && !UPI_ID.test(details.upi)) || details.bank.length > PAY_BANK_MAX))
      return null;
    if ([add, ask.undo, people, ask.say, details].filter((x) => x != null && x !== false).length !== 1)
      return null;
    let post: { text: string; topic: number | null } | null = null;
    const went = this.ctx.storage.transactionSync(() => {
      const page = this.pageRow(pageId)!;
      const body = JSON.parse(page.body) as PageBody;
      const block = (body.blocks ?? []).find((b) => b.type === "money" && blockKey(b) === ask.block);
      if (!block || block.type !== "money") return "closed";
      if (details) {
        // Sent again (its answer was lost, and the phone tries once more, perhaps after they
        // changed them elsewhere): done once for its id, never over what came after.
        if (this.sql.exec(`select 1 from page_money where id = ?`, ask.id).toArray().length) return "same";
        this.sql.exec(
          `insert into page_money (id, page_id, block, kind, by, by_name, at) values (?, ?, ?, 'how', ?, ?, ?)`,
          ask.id,
          pageId,
          ask.block,
          viewer.tgId,
          viewer.name.slice(0, 200),
          nowIso(),
        );
        // Theirs alone, and never told to the group or kept in the activity: only that they have some.
        if (!details.upi && !details.bank)
          this.sql.exec(`delete from pay_details where who = ?`, viewer.tgId);
        else
          this.sql.exec(
            `insert into pay_details (who, name, name_key, upi, bank, at) values (?1, ?2, ?3, ?4, ?5, ?6)
             on conflict (who) do update set name = ?2, name_key = ?3, upi = ?4, bank = ?5, at = ?6`,
            viewer.tgId,
            viewer.name.slice(0, 200),
            moneyKey(viewer.name),
            details.upi,
            details.bank,
            nowIso(),
          );
        audit(
          this.sql,
          { userId: null, source: "link" },
          { action: "telegram.pay_details", entityType: "telegram_page", entityId: pageId, after: {} },
        );
        return "same";
      }
      // Sent again: the same entry, kept once.
      if (this.sql.exec(`select 1 from page_money where id = ?`, ask.id).toArray().length) return "same";
      const kept = this.moneyKept(pageId, ask.block, block.people ?? []);
      const live = standing(kept.rows);
      const by = { id: viewer.tgId, name: viewer.name };
      const keep = (
        id: string,
        kind: string,
        e: {
          what?: string;
          paise?: number;
          who?: string;
          to?: string;
          rough?: boolean;
          max_paise?: number;
          each?: boolean;
        },
        at: string,
      ) =>
        this.sql.exec(
          `insert into page_money (id, page_id, block, kind, what, paise, who, to_who, by, by_name, at, rough, max_paise, each)
           values (?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?)`,
          id,
          pageId,
          ask.block,
          kind,
          e.what ?? "",
          e.paise ?? 0,
          e.who ?? "",
          e.to ?? "",
          viewer.tgId,
          viewer.name.slice(0, 200),
          at,
          e.rough ? 1 : 0,
          e.max_paise ?? 0,
          e.each ? 1 : 0,
        );
      const words = (e: {
        kind: string;
        what: string;
        paise: number;
        who: string;
        to: string;
        rough?: boolean;
        max_paise?: number;
        each?: boolean;
      }) =>
        e.kind === "pay"
          ? `${e.who} sent ${e.to} ${formatINR(e.paise)}`
          : e.kind === "in"
            ? `${e.what}, ${entryWords(e)} coming in${e.who ? ` (with ${e.who})` : " (still to come)"}`
            : `${e.what}, ${entryWords(e)} paid by ${e.who}`;
      const now = nowIso();
      let change = "add";
      if (add) {
        const old = ask.was ? live.find((r) => r.id === ask.was) : undefined;
        // The one it stands in place of is gone, or was changed by someone else meanwhile: nothing is guessed at.
        if (ask.was && !old) return "same";
        if (!old && live.length >= MONEY_ENTRIES_MAX) return "closed";
        // A payment is of something the page, as it stands, says is owed, and no more than that:
        // marked twice (two taps, two people), the second finds nothing owed and changes nothing.
        if (add.kind === "pay") {
          const due = moneySum(kept.people, kept.rows).pay.find(
            (p) => moneyKey(p.from) === moneyKey(add.who) && moneyKey(p.to) === moneyKey(add.to),
          );
          if (!due || add.paise > due.paise) return "same";
        }
        if (old) {
          if (old.kind !== add.kind) return "closed";
          if (
            old.what === add.what &&
            old.paise === add.paise &&
            old.who === add.who &&
            old.to === add.to &&
            !!old.rough === add.rough &&
            (old.max_paise ?? 0) === add.max_paise &&
            !!old.each === add.each
          )
            return "same";
          keep(ulid(), "undo", { to: old.id }, now);
          change = "set";
        }
        // One written in place of another stays where that one was in the list.
        keep(ask.id, add.kind, add, old ? old.at : now);
        this.tell(
          pageId,
          body,
          by,
          old
            ? `${someone} changed ${words(old)} in ${block.heading}: now ${words(add)}`
            : `${someone} added to ${block.heading}: ${words(add)}`,
        );
      } else if (ask.undo) {
        const old = live.find((r) => r.id === ask.undo);
        if (!old) return "same";
        keep(ask.id, "undo", { to: old.id }, now);
        change = "remove";
        this.tell(pageId, body, by, `${someone} took off ${block.heading}: ${words(old)}`);
      } else if (people) {
        const as = (all: MoneyPerson[]) =>
          JSON.stringify(all.map((p) => [moneyKey(p.name), p.fixed_paise ?? null, p.parts ?? 1]));
        if (as(people) === as(kept.people)) return "same";
        keep(ask.id, "who", { what: JSON.stringify(people) }, now);
        change = "people";
        this.tell(pageId, body, by, `${someone} changed who shares ${block.heading}`);
      } else {
        if (!live.length) return "same";
        keep(ask.id, "said", {}, now);
        change = "say";
        post = {
          text: [`${block.heading}, "${page.title}"`, ...moneyWords(block.heading, kept.people, kept.rows)]
            .join("\n")
            .slice(0, 3500),
          topic: page.topic,
        };
      }
      this.note(by, "money", { pageId }, { block: ask.block, change });
      audit(
        this.sql,
        actor,
        // Never the words or the amounts: only that the money changed.
        { action: "telegram.page_money", entityType: "telegram_page", entityId: pageId, after: {} },
      );
      return "done";
    });
    if (went === "closed") return null;
    if (went === "done") this.tellSoon();
    const said = post as { text: string; topic: number | null } | null;
    const chatId = getMeta(this.sql, "chat_id");
    if (said) {
      // Once for this id, whatever comes of it: a second copy before the whole group is worse than none.
      if (!chatId) return null;
      const sent = await sendMessage(this.env, chatId, said.text, null, said.topic);
      if (getMeta(this.sql, "chat_id") === chatId)
        this.sql.exec(
          `insert into messages (id, tg_id, at, from_id, from_name, kind, text, by_user_id, topic)
           values (?, ?, ?, null, 'Bot', 'text', ?, ?, ?) on conflict (tg_id) do nothing`,
          ulid(),
          sent.messageId,
          sent.at,
          said.text,
          this.owners()[0] ?? null,
          said.topic,
        );
    }
    return went;
  }

  // ---- Places the group knows by a name of its own (decision "Places the group knows"). ----

  private placeRows(): PlaceRow[] {
    return this.sql
      .exec<{
        id: string;
        names: string;
        name: string;
        address: string;
        url: string;
      }>(`select id, names, name, address, url from places where deleted_at is null order by id`)
      .toArray()
      .map((r) => ({ ...r, names: JSON.parse(r.names) as string[] }));
  }

  /** A place as it would be kept: tidied, or null when it says too little or too much. */
  private placeTidy(p: { names: string[]; name?: string; address?: string; url?: string }) {
    const tidy = (x: string | undefined) => (x ?? "").trim().replace(/\s+/g, " ");
    // The same name in other letters is one name: the first way it was written.
    const names = p.names
      .map(tidy)
      .filter((n, k, all) => n && all.findIndex((x) => x.toLowerCase() === n.toLowerCase()) === k);
    const name = tidy(p.name);
    const address = tidy(p.address);
    const url = (p.url ?? "").trim();
    if (!names.length || names.length > PLACE_NAMES_MAX || names.some((n) => n.length > 60)) return null;
    if (name.length > 100 || address.length > 200 || url.length > 500) return null;
    if (url && !/^https:\/\/[^\s]+$/.test(url)) return null;
    // A name alone says nothing a map could not be asked already.
    if (!name && !address && !url) return null;
    return { names, name, address, url };
  }

  /**
   * The places that already go by one of these names. (What a place is called is not a name
   * of its own: two may be called the same, and a name another goes by wins over it.)
   */
  private placeClash(names: string[]): PlaceRow[] {
    const lower = new Set(names.map((n) => n.toLowerCase()));
    return this.placeRows().filter((r) => r.names.some((n) => lower.has(n.toLowerCase())));
  }

  async places(userId: string): Promise<{ places: PlaceRow[] }> {
    this.need(userId);
    return { places: this.placeRows() };
  }

  /**
   * Whoever linked the group sets a place: a new one, or the one that already goes by one of
   * these names, written afresh. Names that belong to two places are not guessed between.
   */
  async setPlace(
    actor: Actor,
    input: { names: string[]; name?: string; address?: string; url?: string },
    key: string | null,
  ): Promise<{ place: PlaceRow; places: PlaceRow[] }> {
    const userId = actor.userId ?? "";
    return idempotent(this.ctx.storage, key, await hashOf({ place_set: input }), () => {
      this.need(userId);
      const p = this.placeTidy(input);
      if (!p)
        throw new ObjectError(
          "validation_failed",
          "A place needs a name people write it by, and what it is called, an address or an https link to a map",
        );
      const clash = this.placeClash(p.names);
      if (clash.length > 1)
        throw new ObjectError("ambiguous", "Those names belong to more than one place", {
          candidates: clash.map((c) => ({ id: c.id, names: c.names, name: c.name })),
        });
      const had = clash[0];
      if (!had && this.placeRows().length >= PLACES_MAX)
        throw new ObjectError("conflict", `A group keeps at most ${PLACES_MAX} places`);
      const id = had?.id ?? ulid();
      this.sql.exec(
        `insert into places (id, names, name, address, url, by, at) values (?1, ?2, ?3, ?4, ?5, ?6, ?7)
         on conflict (id) do update set names = ?2, name = ?3, address = ?4, url = ?5`,
        id,
        JSON.stringify(p.names),
        p.name,
        p.address,
        p.url,
        userId,
        nowIso(),
      );
      audit(this.sql, actor, {
        action: "telegram.place_set",
        entityType: "telegram_group",
        entityId: getMeta(this.sql, "chat_id") ?? "",
        // Never a place's words: only how many there are.
        after: { places: this.placeRows().length },
      });
      return { place: { id, ...p }, places: this.placeRows() };
    });
  }

  private templateRows(): TemplateView[] {
    return this.sql
      .exec<{
        id: string;
        name: string;
        body: string;
        at: string;
      }>(`select id, name, body, at from page_templates where deleted_at is null order by name_key`)
      .toArray()
      .map((r) => ({
        id: r.id,
        name: r.name,
        at: r.at,
        parts: ((JSON.parse(r.body) as PageBody).blocks ?? []).map((b) => ({
          type: b.type,
          ...("heading" in b && b.heading ? { heading: b.heading } : {}),
          ...("tab" in b && b.tab ? { tab: b.tab } : {}),
        })),
      }));
  }

  async templates(userId: string): Promise<{ templates: TemplateView[] }> {
    this.need(userId);
    return { templates: this.templateRows() };
  }

  /**
   * Whoever linked the group keeps a page as a pattern for new ones, under a name: the page as
   * it stands now, without what belongs to its one occasion (`templateOf`). A name already
   * taken is written afresh.
   */
  async saveTemplate(
    actor: Actor,
    input: { pageId: string; name: string },
    key: string | null,
  ): Promise<{ template: TemplateView; templates: TemplateView[] }> {
    const userId = actor.userId ?? "";
    return idempotent(this.ctx.storage, key, await hashOf({ template_save: input }), () => {
      this.need(userId);
      const name = input.name.trim().replace(/\s+/g, " ");
      const page = this.pageRow(input.pageId);
      if (!page) throw new ObjectError("not_found", "No such page in this group");
      const nameKey = name.toLowerCase();
      const had = this.sql
        .exec<{
          id: string;
        }>(`select id from page_templates where name_key = ? and deleted_at is null`, nameKey)
        .toArray()[0];
      if (!had && this.templateRows().length >= TEMPLATES_MAX)
        throw new ObjectError("conflict", `A group keeps at most ${TEMPLATES_MAX} patterns`);
      const body = templateOf(this.bodied(input.pageId, JSON.parse(page.body) as PageBody));
      const id = had?.id ?? ulid();
      this.sql.exec(
        `insert into page_templates (id, name_key, name, body, by, at) values (?1, ?2, ?3, ?4, ?5, ?6)
         on conflict (id) do update set name = ?3, body = ?4, by = ?5, at = ?6`,
        id,
        nameKey,
        name,
        JSON.stringify(body),
        userId,
        nowIso(),
      );
      audit(this.sql, actor, {
        action: "telegram.template_save",
        entityType: "telegram_group",
        entityId: getMeta(this.sql, "chat_id") ?? "",
        // Never its words: only how many there are, and its size.
        after: { templates: this.templateRows().length, blocks: body.blocks?.length ?? 0 },
      });
      const templates = this.templateRows();
      return { template: templates.find((t) => t.id === id)!, templates };
    });
  }

  async removeTemplate(actor: Actor, input: { templateId: string }, key: string | null) {
    const userId = actor.userId ?? "";
    return idempotent(this.ctx.storage, key, await hashOf({ template_remove: input }), () => {
      this.need(userId);
      if (
        this.sql.exec(
          `update page_templates set deleted_at = ? where id = ? and deleted_at is null`,
          nowIso(),
          input.templateId,
        ).rowsWritten === 0
      )
        throw new ObjectError("not_found", "No such pattern in this group");
      audit(this.sql, actor, {
        action: "telegram.template_remove",
        entityType: "telegram_group",
        entityId: getMeta(this.sql, "chat_id") ?? "",
        after: { templates: this.templateRows().length },
      });
      return { templates: this.templateRows() };
    });
  }

  /**
   * What a new page made from a pattern says: the pattern by its exact name (never a guess:
   * any other name gets the names there are), with the moment and place given, and in each
   * part of people's own lines what the group's page that lists the others has in its part of
   * the same name, as it stands now. The new page is then its own: changing it changes nothing
   * else. The pattern's settings stand unless the request says otherwise; one it turns off is off.
   */
  private patternPage(ask: PatternAsk): PageBody {
    const row = this.sql
      .exec<{
        body: string;
      }>(
        `select body from page_templates where name_key = ? and deleted_at is null`,
        ask.name.trim().replace(/\s+/g, " ").toLowerCase(),
      )
      .toArray()[0];
    if (!row)
      throw new ObjectError("not_found", "No pattern of that name in this group", {
        candidates: this.templateRows().map((t) => ({ id: t.id, name: t.name })),
      });
    const lists = this.sql
      .exec<{ id: string; body: string }>(
        `select id, body from pages where deleted_at is null and body like '%"type":"pages"%' order by id desc limit 1`,
      )
      .toArray()[0];
    const kept = new Map<string, OwnBlock["people"]>();
    for (const b of lists ? ((JSON.parse(lists.body) as PageBody).blocks ?? []) : []) {
      if (b.type !== "own") continue;
      const rows = this.ownRows(lists!.id, blockKey(b)!);
      const same = (x: string, y: string) => x.trim().toLowerCase() === y.trim().toLowerCase();
      kept.set(blockKey(b)!, [
        ...(b.people ?? []).filter((p) => !rows.some((r) => same(r.name, p.name))),
        ...rows
          .filter((r) => r.items.length)
          .map((r) => ({ name: r.name, ...(r.role ? { role: r.role } : {}), items: r.items })),
      ]);
    }
    const made = fromTemplate(JSON.parse(row.body) as PageBody, {
      ...(ask.at ? { at: ask.at } : {}),
      ...(ask.place ? { place: ask.place } : {}),
      own: (b) => kept.get(blockKey(b)!),
    });
    const blocks = made.blocks ?? [];
    if (!made.sections.length && !blocks.length)
      throw new ObjectError("validation_failed", "This pattern has nothing on it");
    const problem = blocksProblem(blocks);
    if (problem) throw new ObjectError("validation_failed", problem);
    const notify = ask.notify ?? made.notify;
    // Reminders turned off by the request are off, whatever list the pattern keeps.
    const reminders = ask.reminders ?? (ask.remind === false ? undefined : made.reminders);
    const remind = ask.remind ?? made.remind;
    const skip = ask.remind_skip ?? made.remind_skip;
    return {
      sections: made.sections,
      ...(blocks.length ? { blocks } : {}),
      ...(notify ? { notify: true } : {}),
      ...(reminders ? { reminders } : remind === false ? { remind: false } : {}),
      ...(skip?.length ? { remind_skip: skip } : {}),
    };
  }

  async removePlace(actor: Actor, input: { placeId: string }, key: string | null) {
    const userId = actor.userId ?? "";
    return idempotent(this.ctx.storage, key, await hashOf({ place_remove: input }), () => {
      this.need(userId);
      if (
        this.sql.exec(
          `update places set deleted_at = ? where id = ? and deleted_at is null`,
          nowIso(),
          input.placeId,
        ).rowsWritten === 0
      )
        throw new ObjectError("not_found", "No such place in this group");
      audit(this.sql, actor, {
        action: "telegram.place_remove",
        entityType: "telegram_group",
        entityId: getMeta(this.sql, "chat_id") ?? "",
        after: { places: this.placeRows().length },
      });
      return { places: this.placeRows() };
    });
  }

  /**
   * Someone in the group adds a place from a page, or (with no `set`) takes one off; never a
   * guest. The same check as reading the page. The phone gives the place its id: sent again
   * it changes nothing, and one taken off is not brought back by an older send. A name that
   * another place goes by is not taken. Null is every kind of "no".
   */
  async placePage(
    pageId: string,
    viewer: { tgId: string; name: string },
    ask: { id: string; set?: { names: string[]; name?: string; address?: string; url?: string } },
  ): Promise<PageSeen | null> {
    const home = this.home();
    if (home) return home.stub.placePage(pageId, viewer, ask);
    if (!(await this.pageFor(pageId, viewer.tgId))) return null;
    if (!this.mayEdit(viewer.tgId) || !/^[0-9A-Za-z]{10,40}$/.test(ask.id)) return null;
    const p = ask.set ? this.placeTidy(ask.set) : null;
    if (ask.set && !p) return null;
    const went = this.ctx.storage.transactionSync(() => {
      const row = this.sql
        .exec<{ deleted_at: string | null }>(`select deleted_at from places where id = ?`, ask.id)
        .toArray()[0];
      const by = { id: viewer.tgId, name: viewer.name };
      if (p) {
        if (row) return "same";
        if (this.placeClash(p.names).length || this.placeRows().length >= PLACES_MAX) return "taken";
        this.sql.exec(
          `insert into places (id, names, name, address, url, by, at) values (?, ?, ?, ?, ?, ?, ?)`,
          ask.id,
          JSON.stringify(p.names),
          p.name,
          p.address,
          p.url,
          viewer.tgId,
          nowIso(),
        );
      } else {
        if (!row || row.deleted_at !== null) return "same";
        this.sql.exec(`update places set deleted_at = ? where id = ?`, nowIso(), ask.id);
      }
      this.note(by, "place", { pageId }, { change: p ? "add" : "remove" });
      audit(
        this.sql,
        { userId: null, source: "link" },
        {
          action: p ? "telegram.place_add" : "telegram.place_off",
          entityType: "telegram_page",
          entityId: pageId,
          after: {},
        },
      );
      return "done";
    });
    if (went === "taken") return null;
    return this.pageSeen(pageId, viewer.tgId);
  }

  /** The reminders set for the things to do of one block of a page (decision "Reminders of things to do"). */
  private todoReminders(pageId: string, block: string): { item: string; at: string }[] {
    return this.sql
      .exec<{
        item: string;
        at: string;
      }>(
        `select text as item, before as at from page_tells
         where page_id = ? and block = ? and kind = 'todo' and before is not null`,
        pageId,
        block,
      )
      .toArray();
  }

  /**
   * Someone in the group sets a reminder of a thing to do on a page, for a moment of their
   * choosing, or takes one off (`on`); never a guest. As many for one thing as they like. It
   * waits with what the group is told (`page_tells`, kind 'todo': `text` the thing, `before`
   * the moment as written) and is said in the page's topic when it is due, unless the thing
   * is ticked or gone by then. Sent again, or arriving after a newer change of theirs to the
   * same one, it changes nothing.
   */
  private todoRemind(
    pageId: string,
    viewer: { tgId: string; name: string },
    mark: { block: string; item: string; on: boolean; seq: number },
  ): PageSeen | null {
    const key = mark.block.slice(TODO_SLOT.length);
    const asked = readTodoReminder(mark.item);
    if (!this.mayEdit(viewer.tgId) || !asked) return null;
    const went = this.ctx.storage.transactionSync(() => {
      const page = this.pageRow(pageId)!;
      const body = this.bodied(pageId, JSON.parse(page.body) as PageBody);
      const block = (body.blocks ?? []).find((b) => b.type === "checklist" && blockKey(b) === key);
      if (!block || block.type !== "checklist" || !block.items.includes(asked.item)) return "closed";
      const seen = this.sql
        .exec<{
          seq: number | null;
        }>(
          `select max(seq) as seq from page_mark_seen where page_id = ? and block = ? and item = ? and who = ?`,
          pageId,
          mark.block,
          mark.item,
          viewer.tgId,
        )
        .one().seq;
      if (seen !== null && seen >= mark.seq) return "late";
      this.sql.exec(
        `insert into page_mark_seen (page_id, block, item, who, seq) values (?1, ?2, ?3, ?4, ?5)
         on conflict (page_id, block, item, who) do update set seq = ?5`,
        pageId,
        mark.block,
        mark.item,
        viewer.tgId,
        mark.seq,
      );
      // The same instant is the same reminder, however its clock was written.
      const have = this.sql
        .exec<{
          id: string;
          before: string;
        }>(
          `select id, before from page_tells
           where page_id = ? and block = ? and kind = 'todo' and text = ? and before is not null`,
          pageId,
          key,
          asked.item,
        )
        .toArray()
        .filter((r) => Date.parse(r.before) === Date.parse(asked.at));
      if (!!have.length === mark.on) return "same";
      const now = nowIso();
      if (mark.on) {
        // One for a moment already gone would never be said.
        if (asked.due <= now) return "closed";
        this.sql.exec(
          `insert into page_tells (id, page_id, kind, block, who, name, text, before, due_at, at)
           values (?, ?, 'todo', ?, ?, ?, ?, ?, ?, ?)`,
          ulid(),
          pageId,
          key,
          viewer.tgId,
          viewer.name.slice(0, 200),
          asked.item,
          asked.at,
          asked.due,
          now,
        );
      } else for (const r of have) this.sql.exec(`delete from page_tells where id = ?`, r.id);
      const by = { id: viewer.tgId, name: viewer.name };
      this.note(
        by,
        "remind",
        { pageId },
        {
          block: key,
          item: asked.item,
          ...(mark.on ? { to: asked.at } : { from: asked.at }),
        },
      );
      this.tell(
        pageId,
        body,
        by,
        mark.on
          ? `${viewer.name} set a reminder for "${asked.item}" (${block.heading}): ${momentWords(asked.at)}`
          : `${viewer.name} took a reminder off "${asked.item}" (${block.heading})`,
      );
      audit(
        this.sql,
        { userId: null, source: "link" },
        { action: "telegram.page_todo_remind", entityType: "telegram_page", entityId: pageId, after: {} },
      );
      return "done";
    });
    if (went === "closed") return null;
    this.tellSoon();
    return this.pageSeen(pageId, viewer.tgId);
  }

  /** Says what is due without holding up whoever made the change, and wakes for the rest. */
  private tellSoon() {
    this.ctx.waitUntil(
      this.tellNow()
        .catch(() => undefined)
        .then(() => this.tellWake()),
    );
  }

  private async tellWake(): Promise<void> {
    const next = this.sql
      .exec<{ due: string | null }>(`select min(due_at) as due from page_tells where due_at is not null`)
      .one().due;
    if (next !== null) await this.wakeBy(Math.max(Date.parse(next), Date.now() + 1000));
  }

  private telling = false;

  /** Says in each page's topic what is due to be said: lines at once, a list's changes as one line, rewritten while they go on. */
  private async tellNow(): Promise<void> {
    if (this.telling) return;
    this.telling = true;
    try {
      const chatId = getMeta(this.sql, "chat_id");
      const user = this.owners()[0];
      if (!chatId || !user || getMeta(this.sql, "left_at") !== null)
        return void this.sql.exec(`delete from page_tells`);
      const bot = getMeta(this.sql, "bot");
      const now = nowIso();
      this.sql.exec(`delete from page_tells where kind <> 'line' and due_at is null and until <= ?`, now);
      const due = this.sql
        .exec<{
          id: string;
          page_id: string;
          kind: string;
          block: string;
          name: string;
          text: string;
          before: string | null;
          due_at: string;
          tg_id: number | null;
          tries: number;
        }>(
          `select id, page_id, kind, block, name, text, before, due_at, tg_id, tries from page_tells
           where due_at is not null and due_at <= ? order by at, id limit 20`,
          now,
        )
        .toArray();
      for (const r of due) {
        const drop = () => this.sql.exec(`delete from page_tells where id = ?`, r.id);
        const page = this.pageRow(r.page_id);
        const body = page ? (JSON.parse(page.body) as PageBody) : null;
        const own = r.kind === "remind" || r.kind === "todo" || r.kind === "day" || r.kind === "wrap";
        if (!page || !body || (!own && !body.notify)) {
          drop();
          continue;
        }
        let text = r.text;
        let mentions: Mention[] | null = null;
        if (r.kind === "remind") {
          const said = this.remindWords({ ...page, id: r.page_id }, body, r.text);
          if (!said) {
            // Let go for good: the one after it is what waits next.
            setMeta(this.sql, `reminded:${r.page_id}`, r.text);
            drop();
            continue;
          }
          text = said.text;
          mentions = said.mentions;
        }
        if (r.kind === "day" || r.kind === "wrap") {
          // (Worded for when it goes: one caught up late is said as of now.)
          const words = this.dayWords(r.page_id, r.kind, r.text > now ? r.text : now);
          if (!words) {
            setMeta(this.sql, `${r.kind}_said:${r.page_id}`, r.text);
            drop();
            continue;
          }
          text = words;
        }
        if (r.kind === "todo") {
          // Said only of what is still there to do: not once it is ticked, or gone from the page.
          const block = (this.bodied(r.page_id, body).blocks ?? []).find(
            (b) => b.type === "checklist" && blockKey(b) === r.block,
          );
          const done = this.sql
            .exec(
              `select 1 from page_marks where page_id = ? and block = ? and item = ? and who = '' and "on" = 1`,
              r.page_id,
              r.block,
              r.text,
            )
            .toArray().length;
          if (!block || block.type !== "checklist" || !block.items.includes(r.text) || done) {
            drop();
            continue;
          }
          text = `Reminder: ${r.text}\n${block.heading} · ${page.title}`;
        }
        if (r.kind === "media") {
          const block = (body.blocks ?? []).find((b) => b.type === "media" && blockKey(b) === r.block);
          const n = JSON.parse(r.before ?? "{}") as { photo?: number; video?: number };
          const count = (k: number | undefined, one: string) => (k ? `${k} ${one}${k === 1 ? "" : "s"}` : "");
          const words = [count(n.photo, "photo"), count(n.video, "video")].filter(Boolean).join(" and ");
          if (!block || block.type !== "media" || !words) {
            // All of them taken off again: a line already said goes with them.
            if (block && !words && r.tg_id !== null) {
              try {
                await deleteOne(this.env, chatId, r.tg_id);
                this.sql.exec(`delete from messages where tg_id = ?`, r.tg_id);
              } catch {
                // Telegram can't be reached: the line stays, and is not tried again.
              }
            }
            drop();
            continue;
          }
          text = `${r.name} added ${words} to ${block.heading}`;
        } else if (r.kind === "list") {
          const block = (body.blocks ?? []).find((b) => b.type === "list" && blockKey(b) === r.block);
          if (!block || block.type !== "list") {
            drop();
            continue;
          }
          const words = diffWords(listDiff(JSON.parse(r.before ?? "[]") as ListRow[], block.rows));
          // Changes that came to nothing are not worth a line; one already said is put right.
          if (!words && r.tg_id === null) {
            drop();
            continue;
          }
          text = words
            ? `${r.name} changed ${block.heading}: ${words}`
            : `${r.name} changed ${block.heading}, and put it back as it was`;
        }
        const links = bot ? [{ text: "Open", url: `${pageLinkBase(bot, chatId)}${r.page_id}` }] : [];
        const keyboard = keyboardOf(links, new Map());
        try {
          if (r.tg_id === null) {
            const sent = await sendMessage(this.env, chatId, text, null, page.topic, keyboard, mentions);
            if (getMeta(this.sql, "chat_id") !== chatId) return;
            // Said for that evening: not again, whatever is changed on the page afterwards.
            if (r.kind === "remind") setMeta(this.sql, `reminded:${r.page_id}`, r.text);
            if (r.kind === "day" || r.kind === "wrap")
              setMeta(this.sql, `${r.kind}_said:${r.page_id}`, r.text);
            this.sql.exec(
              `insert into messages (id, tg_id, at, from_id, from_name, kind, text, by_user_id, topic, buttons)
               values (?, ?, ?, null, 'Bot', 'text', ?, ?, ?, ?) on conflict (tg_id) do nothing`,
              ulid(),
              sent.messageId,
              sent.at,
              text,
              user,
              page.topic,
              JSON.stringify(links),
            );
            if (r.kind === "day" || r.kind === "wrap") {
              drop();
              await this.dayPin(r.page_id, r.kind, chatId, sent.messageId);
            } else if (r.kind === "line" || r.kind === "remind" || r.kind === "todo") drop();
            else
              // They may have changed it again meanwhile: then it stays due.
              this.sql.exec(
                `update page_tells set tg_id = ?1, until = ?2, tries = 0,
                   due_at = case when due_at = ?3 then null else due_at end where id = ?4`,
                sent.messageId,
                new Date(Date.now() + TELL_SAME_MS).toISOString(),
                r.due_at,
                r.id,
              );
          } else {
            const shown = await editMessage(this.env, chatId, r.tg_id, text, keyboard);
            if (!shown) {
              // The line was deleted in the chat: nobody is looking at it.
              drop();
              continue;
            }
            this.sql.exec(`update messages set text = ? where tg_id = ?`, text, r.tg_id);
            this.sql.exec(
              `update page_tells set tries = 0, due_at = case when due_at = ?1 then null else due_at end where id = ?2`,
              r.due_at,
              r.id,
            );
          }
        } catch {
          // Telegram can't be reached, or won't take it: a few more tries, further apart.
          if (r.tries + 1 >= TELL_TRIES) {
            if (
              r.kind === "line" ||
              r.kind === "remind" ||
              r.kind === "todo" ||
              r.kind === "day" ||
              r.kind === "wrap" ||
              r.tg_id === null
            )
              drop();
            else this.sql.exec(`update page_tells set due_at = null where id = ?`, r.id);
          } else
            this.sql.exec(
              `update page_tells set tries = tries + 1, due_at = ? where id = ? and due_at = ?`,
              new Date(Date.now() + 30_000 * (r.tries + 1)).toISOString(),
              r.id,
              r.due_at,
            );
        }
      }
      // A reminder said, or let go: the page's next one waits in its place.
      for (const id of new Set(due.filter((r) => r.kind === "remind").map((r) => r.page_id)))
        this.remindSet(id);
    } finally {
      this.telling = false;
    }
  }

  /** The day's sheet is pinned (quietly); the wrap takes that pin off. Telegram saying no changes nothing else. */
  private async dayPin(pageId: string, kind: "day" | "wrap", chatId: string, tg: number) {
    if (kind === "day") {
      // A day moved after its sheet was pinned: the old sheet's pin gives way to the new one.
      const old = getMeta(this.sql, `day_pin:${pageId}`);
      if (old && Number(old) !== tg)
        await setPinned(this.env, chatId, Number(old), false).catch(() => undefined);
      if (await pinMessage(this.env, chatId, tg)) setMeta(this.sql, `day_pin:${pageId}`, String(tg));
      else this.sql.exec(`delete from _meta where key = ?`, `day_pin:${pageId}`);
      return;
    }
    const pinned = getMeta(this.sql, `day_pin:${pageId}`);
    if (!pinned) return;
    this.sql.exec(`delete from _meta where key = ?`, `day_pin:${pageId}`);
    await setPinned(this.env, chatId, Number(pinned), false).catch(() => undefined);
  }

  /**
   * Someone in the group changes the label at the top of a page to another of the labels it
   * may take (the header's `labels`). The same people as may change its lists: everyone in
   * the group but its guests. Asked through `markPage`, so the same proof, check and order.
   */
  private labelPage(
    pageId: string,
    viewer: { tgId: string; name: string },
    mark: { item: string; on: boolean; seq: number },
  ): PageSeen | null {
    if (!mark.on) return null;
    const went = this.setLabel(pageId, viewer, mark.item, mark.seq);
    if (went.how === "refused" || went.how === "not_one") return null;
    this.tellSoon();
    return this.pageSeen(pageId, viewer.tgId);
  }

  /**
   * The change itself, for the page's tap and for the bot asked in the chat (`botAct`): the
   * same rule (not a guest, a label the page lists), order, record and line to the group.
   */
  private setLabel(
    pageId: string,
    viewer: { tgId: string; name: string },
    label: string,
    seq: number,
  ): { how: "done" | "same" | "late" | "refused" } | { how: "not_one"; labels: string[] } {
    if (!this.mayEdit(viewer.tgId)) return { how: "refused" };
    return this.ctx.storage.transactionSync(() => {
      const page = this.pageRow(pageId)!;
      const body = JSON.parse(page.body) as PageBody;
      const header = (body.blocks ?? []).find((b) => b.type === "header");
      if (header?.type !== "header" || !header.labels?.includes(label))
        return { how: "not_one" as const, labels: header?.type === "header" ? (header.labels ?? []) : [] };
      const seen = this.sql
        .exec<{
          seq: number | null;
        }>(
          `select max(seq) as seq from page_mark_seen where page_id = ? and block = ? and item = '' and who = ?`,
          pageId,
          LABEL_SLOT,
          viewer.tgId,
        )
        .one().seq;
      if (seen !== null && seen >= seq) return { how: "late" as const };
      this.sql.exec(
        `insert into page_mark_seen (page_id, block, item, who, seq) values (?1, ?2, '', ?3, ?4)
         on conflict (page_id, block, item, who) do update set seq = ?4`,
        pageId,
        LABEL_SLOT,
        viewer.tgId,
        seq,
      );
      const from = header.label ?? null;
      if (from === label) return { how: "same" as const };
      header.label = label;
      this.sql.exec(
        `update pages set body = ?, updated_at = ? where id = ?`,
        JSON.stringify(body),
        nowIso(),
        pageId,
      );
      this.statusSync(pageId);
      const by = { id: viewer.tgId, name: viewer.name };
      this.note(by, "label", { pageId }, { from, to: label });
      this.tell(
        pageId,
        body,
        by,
        `${viewer.name} changed "${page.title}" ${from ? `from ${from} ` : ""}to ${label}`,
      );
      audit(
        this.sql,
        { userId: null, source: "link" },
        // Never the words: only that the label changed.
        { action: "telegram.page_label", entityType: "telegram_page", entityId: pageId, after: {} },
      );
      return { how: "done" as const };
    });
  }

  /**
   * Someone in the group (not a guest) changes the words of one of the short things at the top
   * of a page (the header's `facts`), from the page's tap or through the bot asked in the chat:
   * the same rule, order (`seq`, per person and fact), record and line to the group.
   */
  private setFact(
    pageId: string,
    viewer: { tgId: string; name: string },
    key: string,
    words: string,
    seq: number | null,
  ): { how: "done" | "same" | "late" | "refused" | "bad" } | { how: "not_one"; labels: string[] } {
    if (!this.mayEdit(viewer.tgId)) return { how: "refused" };
    const text = words.trim().replace(/\s+/g, " ");
    if (!text || text.length > FACT_TEXT_MAX) return { how: "bad" };
    return this.ctx.storage.transactionSync(() => {
      const page = this.pageRow(pageId);
      if (!page) return { how: "not_one" as const, labels: [] };
      const body = JSON.parse(page.body) as PageBody;
      const header = (body.blocks ?? []).find((b) => b.type === "header");
      const facts = header?.type === "header" ? (header.facts ?? []) : [];
      const fact = facts.find((f) => factKey(f.label) === factKey(key));
      if (!fact) return { how: "not_one" as const, labels: facts.map((f) => f.label) };
      const slot = `${FACT_SLOT}${factKey(fact.label)}`;
      if (seq !== null) {
        const seen = this.sql
          .exec<{
            seq: number | null;
          }>(
            `select max(seq) as seq from page_mark_seen where page_id = ? and block = ? and item = '' and who = ?`,
            pageId,
            slot,
            viewer.tgId,
          )
          .one().seq;
        if (seen !== null && seen >= seq) return { how: "late" as const };
        this.sql.exec(
          `insert into page_mark_seen (page_id, block, item, who, seq) values (?1, ?2, '', ?3, ?4)
           on conflict (page_id, block, item, who) do update set seq = ?4`,
          pageId,
          slot,
          viewer.tgId,
          seq,
        );
      }
      const from = fact.text;
      if (from === text) return { how: "same" as const };
      fact.text = text;
      this.sql.exec(
        `update pages set body = ?, updated_at = ? where id = ?`,
        JSON.stringify(body),
        nowIso(),
        pageId,
      );
      const by = { id: viewer.tgId, name: viewer.name };
      this.note(by, "fact", { pageId }, { item: fact.label, from, to: text });
      this.tell(pageId, body, by, `${viewer.name} changed ${fact.label} of "${page.title}" to ${text}`);
      audit(
        this.sql,
        { userId: null, source: "link" },
        // Never the words: only that one of them changed.
        { action: "telegram.page_fact", entityType: "telegram_page", entityId: pageId, after: {} },
      );
      return { how: "done" as const };
    });
  }

  /** Someone in the group sets the time of day at the top of a page, where the page lets them. */
  private timePage(
    pageId: string,
    viewer: { tgId: string; name: string },
    mark: { item: string; on: boolean; seq: number },
  ): PageSeen | null {
    if (!mark.on) return null;
    const went = this.setTime(pageId, viewer, mark.item, mark.seq);
    if (went === "refused" || went === "closed" || went === "bad") return null;
    this.tellSoon();
    return this.pageSeen(pageId, viewer.tgId);
  }

  /**
   * The time of day of a page's moment changed ("18:30"), on the same day: for the page's tap
   * and for the bot asked in the chat. Only where the header says the time is a guess or open,
   * and never by a guest. A time set is no longer a guess, even when it is the one guessed.
   */
  private setTime(
    pageId: string,
    viewer: { tgId: string; name: string },
    time: string,
    seq: number,
  ): "done" | "same" | "late" | "refused" | "closed" | "bad" {
    if (!this.mayEdit(viewer.tgId)) return "refused";
    return this.ctx.storage.transactionSync(() => {
      const page = this.pageRow(pageId)!;
      const body = JSON.parse(page.body) as PageBody;
      const header = (body.blocks ?? []).find((b) => b.type === "header");
      if (header?.type !== "header" || !timeOpen(header)) return "closed";
      const at = atTime(header.at!, time);
      if (!at) return "bad";
      const seen = this.sql
        .exec<{
          seq: number | null;
        }>(
          `select max(seq) as seq from page_mark_seen where page_id = ? and block = ? and item = '' and who = ?`,
          pageId,
          TIME_SLOT,
          viewer.tgId,
        )
        .one().seq;
      if (seen !== null && seen >= seq) return "late";
      this.sql.exec(
        `insert into page_mark_seen (page_id, block, item, who, seq) values (?1, ?2, '', ?3, ?4)
         on conflict (page_id, block, item, who) do update set seq = ?4`,
        pageId,
        TIME_SLOT,
        viewer.tgId,
        seq,
      );
      const from = timeOf(header.at!);
      if (from === time && !header.tbc) return "same";
      header.at = at;
      // Set by someone, it is no longer a guess; it stays theirs to change.
      if (header.tbc) {
        delete header.tbc;
        header.time_open = true;
      }
      this.sql.exec(
        `update pages set body = ?, updated_at = ? where id = ?`,
        JSON.stringify(body),
        nowIso(),
        pageId,
      );
      this.remindSet(pageId);
      const by = { id: viewer.tgId, name: viewer.name };
      this.note(by, "time", { pageId }, { from, to: time });
      this.tell(
        pageId,
        body,
        by,
        from === time
          ? `${viewer.name} confirmed the time of "${page.title}": ${clock(time)}`
          : `${viewer.name} set the time of "${page.title}" to ${clock(time)}`,
      );
      audit(
        this.sql,
        { userId: null, source: "link" },
        // Never the words: only that the time changed.
        { action: "telegram.page_time", entityType: "telegram_page", entityId: pageId, after: {} },
      );
      return "done";
    });
  }

  /** One plain line of a page for the bot: another put in its place, or a new one added, as the person who asked. */
  private botLine(
    pageId: string,
    who: { from_id: string; from_name: string },
    a: { block?: string; was?: string; now?: string },
  ): string {
    // One plain line of the page: another put in its place, or a new one added. Never taken
    // off from here, and never guessed: `was` is a line as it stands, whole.
    const tidy = (x: unknown) => (typeof x === "string" ? x.trim().replace(/\s+/g, " ") : "");
    const now = tidy(a.now);
    const was = tidy(a.was);
    const asks = tidy(a.block).toLowerCase();
    if (!this.mayEdit(who.from_id))
      return `Not done: ${who.from_name} only reads this group's pages, and may not change them.`;
    if (!now || now.length > LINE_MAX || was.length > LINE_MAX)
      return `Not done: give \`now\`, the line as it should read (at most ${LINE_MAX} letters). Nothing changed.`;
    // Letters and spare spaces apart: a line kept with two spaces in a row is still found.
    const same = (x: string, y: string) => tidy(x).toLowerCase() === tidy(y).toLowerCase();
    const by = { id: who.from_id, name: who.from_name };
    const went = this.ctx.storage.transactionSync(() => {
      const row = this.pageRow(pageId);
      if (!row) return "Not done: the page was taken down. Nothing changed.";
      const body = JSON.parse(row.body) as PageBody;
      const all = (body.blocks ?? []).flatMap((b) => (b.type === "lines" ? [b] : []));
      if (!all.length) return `Not done: "${row.title}" has no part of plain lines to change.`;
      const named = all.filter((b) => (b.heading ?? "").toLowerCase() === asks);
      const holding = was ? all.filter((b) => b.items.some((i) => same(i, was))) : [];
      // The part named; else the only part that holds the line; else the only part there is.
      const block =
        (asks ? (named.length === 1 ? named[0] : undefined) : undefined) ??
        (holding.length === 1 ? holding[0] : undefined) ??
        (!asks && !was && all.length === 1 ? all[0] : undefined);
      const parts = all.map((b) => b.heading ?? "(no heading)").join(", ");
      if (!block)
        return was && !holding.length
          ? `Not done: no line of "${row.title}" reads exactly "${was}". Give \`was\` as a line stands in the notes, whole. Nothing changed.`
          : `Not done: say which part of "${row.title}" (\`block\`): ${parts}. Nothing changed.`;
      const heading = block.heading ?? row.title;
      if (was) {
        const at = block.items.findIndex((i) => same(i, was));
        if (at < 0)
          return `Not done: no line of ${heading} reads exactly "${was}". Its lines: ${block.items.join(" | ")}. Nothing changed.`;
        if (block.items[at] === now) return `Nothing to change: that line of ${heading} already reads so.`;
        block.items[at] = now;
      } else {
        if (block.items.some((i) => same(i, now)))
          return `Nothing to change: ${heading} already has that line.`;
        if (block.items.length >= LINES_MAX)
          return `Not done: ${heading} is full (${LINES_MAX} lines). Nothing changed.`;
        block.items.push(now);
      }
      this.sql.exec(
        `update pages set body = ?, updated_at = ? where id = ?`,
        JSON.stringify(body),
        nowIso(),
        pageId,
      );
      this.note(by, "line", { pageId }, { block: heading, from: was || null, to: now, in: "chat" });
      this.tell(
        pageId,
        body,
        by,
        was
          ? `${who.from_name} changed a line in ${heading}: "${was}" is now "${now}"`
          : `${who.from_name} added a line to ${heading}: ${now}`,
      );
      audit(
        this.sql,
        { userId: null, source: "link" },
        { action: "telegram.page_line", entityType: "telegram_page", entityId: pageId, after: {} },
      );
      return was
        ? `Done: in ${heading} of "${row.title}", "${was}" now reads "${now}".`
        : `Done: ${heading} of "${row.title}" has a new line: "${now}".`;
    });
    if (went.startsWith("Done")) this.tellSoon();
    return went;
  }

  /**
   * The bot changes what a page says for the person who asked (decision "The bot changes what
   * a page says"): one way in for every part people change from the page, each through the
   * very method the page's own buttons use, so the same checks hold. Nothing is taken off from
   * here: that is asked about with two buttons only the asker can answer (`botAskOff`). The
   * answer is words for the model: what happened, and how the part now reads.
   */
  private async botChange(
    pageId: string,
    who: { from_id: string; from_name: string },
    a: Record<string, unknown>,
  ): Promise<string> {
    const viewer = { tgId: who.from_id, name: who.from_name };
    const str = (v: unknown, max = 300) =>
      typeof v === "string" ? v.trim().replace(/\s+/g, " ").slice(0, max) : "";
    const has = (k: string) => typeof a[k] === "string";
    const low = (s: string) => s.trim().replace(/\s+/g, " ").toLowerCase();
    const act = str(a.do, 12).toLowerCase();
    const was = str(a.was);
    // (Its new words are not cut to fit: too long is refused where it is kept.)
    const now = str(a.now, 2000);
    if (!["add", "change", "remove", "done", "undone", "move"].includes(act))
      return "Not done: `do` is one of add, change, remove, done, undone, move. Nothing changed.";
    if (!this.mayEdit(who.from_id))
      return `Not done: ${who.from_name} only reads this group's pages, and may not change them.`;
    const seen = this.pageSeen(pageId, who.from_id);
    if (!seen) return "Not done: the page was taken down. Nothing changed.";
    const title = seen.title;
    // A button is named by its words (`part` button, `was` its words).
    if (low(str(a.part, 200)) === "button" || low(str(a.part, 200)) === "buttons")
      return this.botButton(pageId, who, { was, now, ...(has("url") ? { url: str(a.url, 500) } : {}), act });
    type Part = Extract<BlockView, { type: "lines" | "events" | "checklist" | "list" | "header" }>;
    const parts = seen.blocks.flatMap((b) =>
      b.type === "lines" ||
      b.type === "events" ||
      b.type === "checklist" ||
      b.type === "list" ||
      b.type === "header"
        ? [b as Part]
        : [],
    );
    const nameOf = (b: Part) => (b.type === "header" ? "top" : (b.heading ?? ""));
    // What a part holds, by the words each thing is known by.
    const things = (b: Part): string[] =>
      b.type === "lines"
        ? b.items
        : b.type === "events"
          ? b.items.map((i) => i.title)
          : b.type === "checklist"
            ? b.items.map((i) => i.text)
            : b.type === "list"
              ? b.rows.map((r) => ("divider" in r ? r.divider : r.title))
              : [];
    const asks = low(str(a.part, 200));
    const named = parts.filter((b) => low(nameOf(b)) === asks);
    const holding = was ? parts.filter((b) => things(b).some((t) => low(t) === low(was))) : [];
    // Several parts of one name: only the one of them holding the thing, never the first.
    const among = named.filter((b) => holding.includes(b));
    const part = asks
      ? named.length === 1
        ? named[0]
        : among.length === 1
          ? among[0]
          : undefined
      : holding.length === 1
        ? holding[0]
        : undefined;
    const all = parts.map((b) => nameOf(b) || "(no heading)").join(", ");
    if (!part && named.length > 1)
      return `Not done: "${title}" has ${named.length} parts called ${nameOf(named[0]!)}, and ${among.length ? "more than one holds that" : "which one is meant can't be told from here"}. This is changed on the page. Nothing changed.`;
    if (!part)
      return was && !asks && !holding.length
        ? `Not done: nothing on "${title}" is exactly "${was}". Give \`was\` as the thing stands in the notes, whole. Nothing changed.`
        : `Not done: say which part of "${title}" (\`part\`): ${all}. Nothing changed.`;
    const heading = nameOf(part) || title;
    const reads = () => {
      const after = this.pageSeen(pageId, who.from_id);
      const b = after?.blocks.flatMap((x) =>
        x.type === part.type &&
        (x.type === "header" ? "top" : ((x as { heading?: string }).heading ?? "")) === nameOf(part)
          ? [x as Part]
          : [],
      )[0];
      if (!b) return "";
      const lines =
        b.type === "events"
          ? b.items.map((i) => `${i.title}, ${stretchWords(i.at, i.minutes)}${i.place ? `, ${i.place}` : ""}`)
          : b.type === "checklist"
            ? b.items.map(
                (i) =>
                  `${i.text}${i.done ? " (done)" : ""}${i.for ? ` (for ${i.for})` : ""}${i.due ? ` (due ${i.due})` : ""}`,
              )
            : b.type === "header"
              ? [b.place ? `Where: ${b.place}` : "No place"]
              : things(b);
      return ` ${heading} now reads: ${lines.join(" | ").slice(0, 1500)}`;
    };
    const no = (why: string) => `Not done: ${why} Nothing changed.`;
    const none = (b: Part) =>
      no(
        `nothing in ${heading} is exactly "${was}". It holds: ${things(b).join(" | ").slice(0, 1500) || "nothing"}.`,
      );
    // The outcome of one of the page's own methods, said for the model.
    const told = (before: string, page: unknown, done: string) =>
      page === null
        ? no(
            "the app said no (this part does not take that change from the chat, or the words are too long).",
          )
        : page === "full"
          ? no("the group has made as many changes to lists as fit in one day.")
          : JSON.stringify(this.pageSeen(pageId, who.from_id)?.blocks) === before
            ? `Nothing changed: it already stands so, or the change does not fit there.${reads()}`
            : `Done: ${done}.${reads()}`;
    const before = JSON.stringify(seen.blocks);

    if (part.type === "lines") {
      if (act === "remove") {
        const line = part.items.find((i) => low(i) === low(was));
        if (!line) return none(part);
        return this.botAskOff(pageId, who, heading, line, {
          type: "lines",
          block: part.heading ?? "",
          n: part.n,
          was: line,
        });
      }
      if (act !== "add" && act !== "change") return no("a plain line is added, changed or taken off.");
      if (act === "change" && !was) return no("give `was`, the line as it stands, whole.");
      return this.botLine(pageId, who, {
        ...(part.heading ? { block: part.heading } : {}),
        ...(act === "change" ? { was } : {}),
        now,
      });
    }

    if (part.type === "events") {
      const day = (at: string) => !!dayOf(at) && !Number.isNaN(Date.parse(at));
      const at = str(a.at, 40);
      const ends = str(a.ends, 8).toLowerCase();
      if (at && !day(at))
        return no("`at` is a date and time with its offset, like 2030-01-31T19:00:00+05:30.");
      if (ends && ends !== "none" && !/^\d{2}:\d{2}$/.test(ends))
        return no("`ends` is a time of day like 21:30, or none.");
      // From when it starts to when it ends, in minutes; an end before the start is the next day's.
      const span = (start: string) => {
        const from = timeOf(start);
        if (!from || !/^\d{2}:\d{2}$/.test(ends)) return undefined;
        const mins = (t: string) => Number(t.slice(0, 2)) * 60 + Number(t.slice(3, 5));
        return (mins(ends) - mins(from) + 1440) % 1440 || undefined;
      };
      if (act === "add") {
        if (!now || !at) return no("give `now` (what it is) and `at` (when it starts).");
        const minutes = span(at);
        const place = str(a.place, 120);
        return told(
          before,
          await this.eventPage(pageId, viewer, {
            block: part.key,
            id: ulid(),
            add: {
              title: now.slice(0, 80),
              at,
              ...(minutes ? { minutes } : {}),
              ...(place ? { place } : {}),
            },
          }),
          `${now} is on ${heading} of "${title}"`,
        );
      }
      if (act !== "change" && act !== "remove") return no("a dated thing is added, changed or taken off.");
      const wasAt = str(a.was_at, 40);
      const called = part.items.filter((i) => low(i.title) === low(was));
      const found = wasAt
        ? called.filter(
            (i) => i.at === wasAt || Date.parse(i.at) === Date.parse(wasAt) || i.at.startsWith(wasAt),
          )
        : called;
      if (!called.length) return none(part);
      if (found.length !== 1)
        return no(
          `say which "${was}" by \`was_at\`, its moment as it stands: ${called.map((i) => i.at).join(", ")}.`,
        );
      const it = found[0]!;
      const name = { id: it.id ?? ulid(), ...(it.id ? {} : { was: { title: it.title, at: it.at } }) };
      const words = `${it.title}, ${stretchWords(it.at, it.minutes)}`;
      if (act === "remove")
        return this.botAskOff(pageId, who, heading, words, {
          type: "events",
          block: part.key,
          ...name,
          stood: { title: it.title, at: it.at },
        });
      const start = at || it.at;
      const minutes = ends ? span(start) : it.minutes;
      const place = has("place") ? str(a.place, 120) : (it.place ?? "");
      return told(
        before,
        await this.eventPage(pageId, viewer, {
          block: part.key,
          ...name,
          set: {
            title: (now || it.title).slice(0, 80),
            at: start,
            ...(minutes ? { minutes } : {}),
            ...(place ? { place } : {}),
          },
        }),
        `${words} in ${heading} of "${title}" was changed`,
      );
    }

    if (part.type === "checklist") {
      const seq = Date.now();
      if (act === "add") {
        if (!now) return no("give `now`, the thing to do.");
        return told(
          before,
          await this.todoPage(pageId, viewer, { block: part.key, text: now, on: true, seq }),
          `"${now}" is on ${heading} of "${title}"`,
        );
      }
      const item = part.items.find((i) => low(i.text) === low(was));
      if (!item) return none(part);
      if (act === "remove")
        return this.botAskOff(pageId, who, heading, item.text, {
          type: "checklist",
          block: part.key,
          text: item.text,
        });
      if (act === "done" || act === "undone")
        return told(
          before,
          await this.markPage(pageId, viewer, { block: part.key, item: item.text, on: act === "done", seq }),
          `"${item.text}" in ${heading} is ${act === "done" ? "ticked" : "not ticked"}`,
        );
      const set: { to?: string; for?: string | null; due?: string | null; move?: -1 | 1 } = {};
      if (act === "move") {
        const way = low(str(a.after, 10));
        if (way !== "up" && way !== "down")
          return no("to move a thing to do, `after` is up or down (one place).");
        set.move = way === "up" ? -1 : 1;
      } else {
        if (now) set.to = now;
        if (has("for")) {
          const whom = low(str(a.for, 200));
          const person = this.people().filter((p) => low(p.name) === whom);
          if (whom && whom !== "nobody" && person.length !== 1)
            return no(
              `"${str(a.for, 200)}" is not one person of this group by that exact name. Its people: ${this.people()
                .map((p) => p.name)
                .join(", ")
                .slice(0, 800)}.`,
            );
          set.for = person[0]?.id ?? null;
        }
        if (has("due")) {
          const due = str(a.due, 12).toLowerCase();
          if (due !== "none" && !/^\d{4}-\d{2}-\d{2}$/.test(due))
            return no("`due` is a day like 2030-01-31, or none.");
          set.due = due === "none" ? null : due;
        }
        if (!Object.keys(set).length)
          return no("give what should change: `now` (its words), `for` (whose it is) or `due` (its day).");
      }
      return told(
        before,
        await this.todoSet(pageId, viewer, { block: part.key, text: item.text, seq, ...set }),
        `"${item.text}" in ${heading} of "${title}" was changed`,
      );
    }

    if (part.type === "list") {
      const called = (words: string) =>
        part.rows.filter((r) => low("divider" in r ? r.divider : r.title) === low(words));
      const one = (words: string) => {
        const rows = called(words);
        return rows.length === 1 ? rows[0]! : null;
      };
      const edit = async (e: ListEdit, done: string) =>
        told(before, await this.editPage(pageId, viewer, { block: part.key, key: ulid(), edit: e }), done);
      // Where a row goes: after the row named, first, or (said nothing) last.
      const after = low(str(a.after));
      const spot = (): string | null | undefined =>
        !after
          ? (part.rows.at(-1)?.id ?? null)
          : after === "first"
            ? null
            : (one(str(a.after))?.id ?? undefined);
      // A row's note and links, as given (`none` / an empty list takes them off): why not, or null.
      function noteLinks(row: { note?: string; links?: { text: string; url: string }[] }): string | null {
        if (has("note")) {
          const v = str(a.note, 400);
          if (v.length > 200) return "a row's note takes up to 200 characters.";
          if (v && low(v) !== "none") row.note = v;
          else delete row.note;
        }
        if (Array.isArray(a.links)) {
          const links = (a.links as unknown[]).flatMap((l) => {
            const o = (l && typeof l === "object" ? l : {}) as Record<string, unknown>;
            const text = str(o.text, 30);
            const url = typeof o.url === "string" ? o.url.trim() : "";
            return text && /^https:\/\/\S+$/.test(url) && url.length <= 500 ? [{ text, url }] : [];
          });
          if (links.length !== a.links.length || links.length > 3)
            return "`links` are up to three, each a short `text` and an https `url`.";
          if (links.length) row.links = links;
          else delete row.links;
        }
        return null;
      }
      if (act === "add") {
        if (!now) return no("give `now`, the row's title.");
        const put = spot();
        if (put === undefined)
          return no(`no one row of ${heading} is exactly "${str(a.after)}" to put it after.`);
        const sub = str(a.sub, 80);
        const tag = str(a.tag, 12);
        const run = has("steps") && low(str(a.steps)) !== "none" ? stepsFrom(str(a.steps, 2000)) : [];
        if (!run) return no(STEPS_NO);
        const fresh: Extract<ListRow, { title: string }> = {
          id: ulid().slice(-12),
          title: now.slice(0, 80),
          ...(sub ? { sub } : {}),
          ...(tag ? { tag } : {}),
          ...(run.length ? { steps: run } : {}),
        };
        const extra = noteLinks(fresh);
        if (extra) return no(extra);
        return edit({ kind: "add", row: fresh, after: put }, `"${now}" is on ${heading} of "${title}"`);
      }
      const row = one(was);
      if (!row)
        return called(was).length
          ? no(`more than one row of ${heading} is "${was}"; this one is changed on the page.`)
          : none(part);
      const words = "divider" in row ? row.divider : row.title;
      if (act === "remove")
        return this.botAskOff(pageId, who, heading, words, {
          type: "list",
          block: part.key,
          id: row.id,
          stood: words,
        });
      if (act === "move") {
        const put = spot();
        if (!after || put === undefined)
          return no("to move a row, `after` is the title of the row it should follow, or first.");
        return edit(
          { kind: "move", id: row.id, after: put },
          `"${words}" was moved in ${heading} of "${title}"`,
        );
      }
      if (act !== "change") return no("a row is added, changed, moved or taken off.");
      if ("divider" in row) {
        if (!now) return no("give `now`, the words of the break.");
        return edit(
          { kind: "set", row: { id: row.id, divider: now.slice(0, 80) } },
          `"${words}" was changed in ${heading}`,
        );
      }
      const next = { ...row };
      if (now && now.slice(0, 80) !== row.title) {
        next.title = now.slice(0, 80);
        // Another title is another thing: it is no longer that entry of the shared list.
        delete next.song_id;
      }
      for (const k of ["sub", "tag"] as const)
        if (has(k)) {
          const v = str(a[k], k === "tag" ? 12 : 80);
          if (v) next[k] = v;
          else delete next[k];
        }
      if (has("steps")) {
        const run = low(str(a.steps)) === "none" ? [] : stepsFrom(str(a.steps, 2000));
        if (!run) return no(STEPS_NO);
        if (run.length) next.steps = run;
        else delete next.steps;
      }
      const extra = noteLinks(next);
      if (extra) return no(extra);
      return edit({ kind: "set", row: next }, `"${words}" was changed in ${heading} of "${title}"`);
    }

    // The top's smaller line, its day and time, and the page's own title.
    if (part.type === "header" && act === "change" && (has("subtitle") || has("title") || has("at"))) {
      // (A short thing named at the top is changed in a call of its own: nothing is half done.)
      if (was)
        return no(
          "change the short things named at the top in a call of their own, apart from the line under the title, the day and the title.",
        );
      return this.botTop(pageId, who, {
        ...(has("subtitle") ? { subtitle: str(a.subtitle, 200) } : {}),
        ...(has("title") ? { title: str(a.title, 200) } : {}),
        ...(has("at") ? { at: str(a.at, 40) } : {}),
        ...(has("place") ? { place: str(a.place, 300) } : {}),
      });
    }
    // One of the short things at the top, by its name: its words.
    if (act === "change" && was && !has("place")) {
      if (!now) return no("say what it should read (`now`).");
      const name = was.includes(":") ? was.slice(0, was.indexOf(":")) : was;
      const went = this.setFact(pageId, viewer, name, now, null);
      if (went.how === "not_one")
        return no(
          went.labels.length
            ? `the top of "${title}" has no "${name}". It has: ${went.labels.join(", ")} (\`was\` is the name).`
            : `the top of "${title}" has nothing of that kind to change.`,
        );
      if (went.how === "bad") return no(`it takes up to ${FACT_TEXT_MAX} characters.`);
      if (went.how === "refused") return no(`${who.from_name} only reads this group's pages.`);
      if (went.how === "done") this.tellSoon();
      return went.how === "same"
        ? `Nothing to change: ${name} of "${title}" already reads so.`
        : `Done: ${name} of "${title}" now reads: ${now}.`;
    }
    // The top of the page: where it is. (Its label and its time of day have tools of their own.)
    if (act !== "change" || !has("place"))
      return no(
        "at the top of a page the place (`place`) and the short things named in the notes (`was` the name, `now` its new words) are changed here; its label and its time of day have their own tools.",
      );
    const place = str(a.place, 300);
    const by = { id: who.from_id, name: who.from_name };
    const went = this.ctx.storage.transactionSync(() => {
      const row = this.pageRow(pageId);
      const body = row ? (JSON.parse(row.body) as PageBody) : null;
      const top = body?.blocks?.find((b) => b.type === "header");
      if (!row || !body || top?.type !== "header") return "gone";
      const old = top.place ?? "";
      if (old === place) return "same";
      if (place) top.place = place;
      else delete top.place;
      delete top.place_url;
      this.sql.exec(
        `update pages set body = ?, updated_at = ? where id = ?`,
        JSON.stringify(body),
        nowIso(),
        pageId,
      );
      this.note(by, "place", { pageId }, { change: "top", from: old || null, to: place || null });
      this.tell(
        pageId,
        body,
        by,
        place ? `${who.from_name} changed the place to ${place}` : `${who.from_name} took the place off`,
      );
      audit(
        this.sql,
        { userId: null, source: "link" },
        { action: "telegram.page_place", entityType: "telegram_page", entityId: pageId, after: {} },
      );
      return "done";
    });
    if (went === "gone") return no("the page was taken down.");
    if (went === "done") this.tellSoon();
    return went === "same"
      ? `Nothing to change: the place of "${title}" already reads so.`
      : `Done: the place of "${title}" is now ${place || "not given"}.`;
  }

  /**
   * An amount on a page's money part from the chat (decision "Amounts not confirmed yet, from
   * forms and the bot"): something that comes in or was spent, confirmed or not yet (with a
   * high end, or for each one who shares), or a not-confirmed one confirmed with its amount.
   * As the asker, through the page's own money rule; never a payment between two people.
   */
  private async botMoney(
    pageId: string,
    who: { from_id: string; from_name: string },
    a: Record<string, unknown>,
    /** The messages that asked: with what was asked for, they name the entry, so asking again adds nothing. */
    from: number[],
  ): Promise<string> {
    const no = (why: string) => `Not done: ${why} Nothing changed.`;
    const str = (v: unknown, max = 200) =>
      typeof v === "string" ? v.trim().replace(/\s+/g, " ").slice(0, max) : "";
    const rupees = (v: unknown) => (typeof v === "number" && Number.isFinite(v) ? Math.round(v * 100) : NaN);
    if (!this.mayEdit(who.from_id)) return no(`${who.from_name} only reads this group's pages.`);
    const page = this.pageRow(pageId);
    if (!page) return no("the page was taken down.");
    const parts = ((JSON.parse(page.body) as PageBody).blocks ?? []).filter((b) => b.type === "money");
    const asks = str(a.part).toLowerCase();
    const named = asks ? parts.filter((b) => b.heading.trim().toLowerCase() === asks) : parts;
    if (named.length !== 1)
      return no(
        parts.length
          ? `say which money part (\`part\`): ${parts.map((b) => b.heading).join(", ")}.`
          : `"${page.title}" has no money part.`,
      );
    const block = blockKey(named[0]!)!;
    const act = str(a.do, 10).toLowerCase();
    const kind = str(a.kind, 4).toLowerCase();
    const what = str(a.what, 120);
    const paise = rupees(a.amount);
    const upto = a.upto === undefined ? 0 : rupees(a.upto);
    if (!Number.isSafeInteger(paise) || paise < 1) return no("`amount` is the amount in rupees, a number.");
    if (!Number.isSafeInteger(upto) || (upto && upto <= paise))
      return no("`upto` is the high end in rupees, more than `amount`.");
    const viewer = { tgId: who.from_id, name: who.from_name };
    // The same ask answered again (another model after one failed, a lookup made twice) is the
    // same entry: its id comes from the messages and what was asked for, never a fresh one.
    const id = `B${(await hashOf({ from, a })).slice(0, 32)}`;
    const kept = this.moneyKept(pageId, block, (named[0]!.type === "money" && named[0]!.people) || []);
    const gone = new Set(kept.rows.filter((r) => r.kind === "undo").map((r) => r.to));
    if (act === "confirm") {
      const rough = kept.rows.filter(
        (r) => r.kind !== "undo" && r.rough && !gone.has(r.id) && r.what.toLowerCase() === what.toLowerCase(),
      );
      if (rough.length !== 1)
        return no(
          `say which amount not confirmed yet, by its words as on the page (\`what\`): ${
            kept.rows
              .filter((r) => r.kind !== "undo" && r.rough && !gone.has(r.id))
              .map((r) => r.what)
              .join(", ") || "there are none"
          }.`,
        );
      const was = rough[0]!;
      const went = await this.moneyChange(
        pageId,
        viewer,
        {
          block,
          id,
          was: was.id,
          add: {
            kind: was.kind as "in" | "out",
            what: was.what,
            paise,
            who: was.who,
            ...(was.each ? { each: true } : {}),
          },
        },
        { userId: null, source: "link" },
      );
      return went ? `Done: "${was.what}" is confirmed.` : no("the page's money part did not take it.");
    }
    if (act !== "add") return no("`do` is add or confirm.");
    if (kind !== "in" && kind !== "out") return no("`kind` is in (comes in) or out (was spent).");
    if (!what) return no("say what it is for (`what`).");
    // Money someone already holds is counted as it is.
    const confirmed = (a.confirmed === true || (kind === "in" && a.received === true)) && !upto;
    const went = await this.moneyChange(
      pageId,
      viewer,
      {
        block,
        id,
        add: {
          kind,
          what,
          paise,
          who:
            kind === "out"
              ? str(a.who, 60) || who.from_name
              : a.received === true
                ? str(a.who, 60) || who.from_name
                : "",
          ...(confirmed ? {} : { rough: true }),
          ...(upto ? { max_paise: upto } : {}),
          ...(kind === "in" && a.each === true ? { each: true } : {}),
        },
      },
      { userId: null, source: "link" },
    );
    return went
      ? `Done: "${what}" is on ${named[0]!.heading} of "${page.title}"${confirmed ? "" : ", not confirmed yet"}.`
      : no("the page's money part did not take it (an amount too large, or words too long).");
  }

  /**
   * The top of a page from the chat: its smaller line (anyone who may change the page), and
   * its day and time and the page's title (only whoever linked the group: they are what the
   * page is). Told in the topic when the page says so; reminders follow a new time.
   */
  private botTop(
    pageId: string,
    who: { from_id: string; from_name: string },
    set: { subtitle?: string; title?: string; at?: string; place?: string },
  ): string {
    const no = (why: string) => `Not done: ${why} Nothing changed.`;
    if ((set.title !== undefined || set.at !== undefined) && !this.listRights(pageId, who.from_id).owner)
      return no(
        `only the person who linked this group to the app may change a page's title or its day and time from the chat, and ${who.from_name} is not that person (a time of day that is open to change has its own tool).`,
      );
    if (set.title !== undefined && !set.title) return no("a page's title can't be empty.");
    if (set.at !== undefined && (!dayOf(set.at) || Number.isNaN(Date.parse(set.at))))
      return no("`at` is a date and time with its offset, like 2030-01-31T19:00:00+05:30.");
    const by = { id: who.from_id, name: who.from_name };
    const went = this.ctx.storage.transactionSync(() => {
      const row = this.pageRow(pageId);
      const body = row ? (JSON.parse(row.body) as PageBody) : null;
      const top = body?.blocks?.find((b) => b.type === "header");
      if (!row || !body || top?.type !== "header") return null;
      const said: string[] = [];
      if (set.subtitle !== undefined && (top.subtitle ?? "") !== set.subtitle) {
        if (set.subtitle) top.subtitle = set.subtitle;
        else delete top.subtitle;
        said.push(
          set.subtitle
            ? `the line under the title now reads "${set.subtitle}"`
            : "the line under the title is gone",
        );
      }
      if (set.place !== undefined && (top.place ?? "") !== set.place) {
        if (set.place) top.place = set.place;
        else delete top.place;
        delete top.place_url;
        said.push(set.place ? `it is now at ${set.place}` : "it has no place now");
      }
      if (set.at !== undefined && top.at !== set.at) {
        top.at = set.at;
        delete top.tbc;
        said.push(`it is now ${stretchWords(set.at, undefined)}`);
      }
      const title = set.title !== undefined && set.title !== row.title ? set.title : null;
      if (title) said.push(`its title is now "${title}"`);
      if (!said.length) return [] as string[];
      this.sql.exec(
        `update pages set title = ?, body = ?, updated_at = ? where id = ?`,
        title ?? row.title,
        JSON.stringify(body),
        nowIso(),
        pageId,
      );
      if (set.at !== undefined) this.remindSet(pageId);
      this.note(
        by,
        "line",
        { pageId },
        { block: "#top", change: "change", item: said.join("; ").slice(0, 200) },
      );
      this.tell(pageId, body, by, `${who.from_name} changed "${row.title}": ${said.join("; ")}`);
      audit(
        this.sql,
        { userId: null, source: "link" },
        {
          action: "telegram.page_top",
          entityType: "telegram_page",
          entityId: pageId,
          after: { subtitle: set.subtitle !== undefined, title: !!title, at: set.at !== undefined },
        },
      );
      return said;
    });
    if (went === null) return no("the page has no top, or was taken down.");
    if (!went.length) return "Nothing to change: the top of the page already reads so.";
    this.tellSoon();
    return `Done: ${went.join("; ")}.`;
  }

  /** A button of a page from the chat: its words or where it goes. Anyone who may change the page. */
  private botButton(
    pageId: string,
    who: { from_id: string; from_name: string },
    o: { was: string; now: string; url?: string; act: string },
  ): string {
    const no = (why: string) => `Not done: ${why} Nothing changed.`;
    if (o.act !== "change")
      return no(
        "a button's words or link are changed here; buttons are not added or taken off from the chat.",
      );
    if (o.url !== undefined && !/^https:\/\/\S+$/.test(o.url))
      return no("a button's `url` is an https link.");
    if (o.now.length > 40) return no("a button's words take up to 40 characters.");
    const low = (x: string) => x.trim().replace(/\s+/g, " ").toLowerCase();
    const by = { id: who.from_id, name: who.from_name };
    const went = this.ctx.storage.transactionSync(() => {
      const row = this.pageRow(pageId);
      const body = row ? (JSON.parse(row.body) as PageBody) : null;
      const buttons = (body?.blocks ?? []).filter((b) => b.type === "button");
      const named = o.was
        ? buttons.filter((b) => b.type === "button" && low(b.text) === low(o.was))
        : buttons;
      if (!row || !body) return "gone";
      if (named.length !== 1 || named[0]!.type !== "button")
        return `buttons: ${buttons.map((b) => (b.type === "button" ? `"${b.text}"` : "")).join(", ") || "none"}`;
      const b = named[0]!;
      const before = JSON.stringify(b);
      if (o.now) b.text = o.now;
      if (o.url) b.url = o.url;
      if (JSON.stringify(b) === before) return "same";
      this.sql.exec(
        `update pages set body = ?, updated_at = ? where id = ?`,
        JSON.stringify(body),
        nowIso(),
        pageId,
      );
      this.note(by, "line", { pageId }, { block: "#button", change: "change", item: b.text });
      this.tell(
        pageId,
        body,
        by,
        `${who.from_name} changed the button "${o.was || b.text}" of "${row.title}"`,
      );
      audit(
        this.sql,
        { userId: null, source: "link" },
        {
          action: "telegram.page_button",
          entityType: "telegram_page",
          entityId: pageId,
          after: { url: !!o.url },
        },
      );
      return "done";
    });
    if (went === "gone") return no("the page was taken down.");
    if (went === "same") return "Nothing to change: the button already reads so.";
    if (went !== "done") return no(`say which button by its words (\`was\`). The page has ${went}.`);
    this.tellSoon();
    return `Done: the button now reads "${o.now || o.was}"${o.url ? " and opens the new link" : ""}.`;
  }

  /**
   * A thing is taken off a page from the chat only after the person who asked says so again:
   * a message with two buttons that only they can answer, good for ten minutes (decision "The
   * bot changes what a page says"; rule 9 in spirit). What to take off is kept with the message.
   */
  private async botAskOff(
    pageId: string,
    who: { from_id: string; from_name: string },
    heading: string,
    words: string,
    off: BotOff,
  ): Promise<string> {
    const chatId = getMeta(this.sql, "chat_id");
    const page = this.pageRow(pageId);
    if (!chatId || !page) return "Not done: the page was taken down. Nothing changed.";
    const text =
      `Take "${words}" off ${heading} of "${page.title}"? Only ${who.from_name} can answer, in the next ten minutes.`.slice(
        0,
        1000,
      );
    const buttons: ButtonInput[] = [{ text: "Take it off" }, { text: "Keep it" }];
    let sent;
    try {
      sent = await sendMessage(this.env, chatId, text, null, page.topic, keyboardOf(buttons, new Map()));
    } catch {
      return "Not done: Telegram could not post the question that asks them to confirm. Nothing changed.";
    }
    if (getMeta(this.sql, "chat_id") !== chatId)
      return "Not done: the group was taken off the app. Nothing changed.";
    this.ctx.storage.transactionSync(() => {
      this.sql.exec(
        `insert into messages (id, tg_id, at, from_id, from_name, kind, text, by_user_id, topic, buttons)
         values (?, ?, ?, null, 'Bot', 'text', ?, ?, ?, ?) on conflict (tg_id) do nothing`,
        ulid(),
        sent.messageId,
        sent.at,
        text,
        this.owners()[0] ?? null,
        page.topic,
        JSON.stringify(buttons),
      );
      this.sql.exec(`delete from bot_asks where at < ?`, new Date(Date.now() - 86_400_000).toISOString());
      this.sql.exec(
        `insert into bot_asks (tg_id, page_id, who, name, heading, words, off, at, state)
         values (?, ?, ?, ?, ?, ?, ?, ?, 'open') on conflict (tg_id) do nothing`,
        sent.messageId,
        pageId,
        who.from_id,
        who.from_name.slice(0, 200),
        heading.slice(0, 200),
        words.slice(0, 400),
        JSON.stringify(off),
        nowIso(),
      );
    });
    return `Asked, not done yet: a message with two buttons now asks ${who.from_name} whether to take "${words}" off ${heading}. It stays until they tap "Take it off". Say only that, and that the buttons are theirs to tap.`;
  }

  /** A tap under a question that asks whether a thing is taken off a page: the asker's alone. Null: not such a message. */
  private async botAskTap(
    tgId: number,
    from: { id: string; name: string },
    data: string,
  ): Promise<{ toast: string; changed: boolean } | null> {
    const ask = this.sql
      .exec<{
        page_id: string;
        who: string;
        name: string;
        heading: string;
        words: string;
        off: string;
        at: string;
        state: string;
      }>(`select page_id, who, name, heading, words, off, at, state from bot_asks where tg_id = ?`, tgId)
      .toArray()[0];
    if (!ask) return null;
    const say = (toast: string) => ({ toast: toast.slice(0, 190), changed: false });
    if (ask.state !== "open") return say("This was already answered.");
    if (from.id !== ask.who) return say(`Only ${ask.name} can answer this.`);
    const yes = data === "c:0";
    if (!yes && data !== "c:1") return say("These buttons are no longer in use.");
    const late = Date.parse(ask.at) + BOT_ASK_MS < Date.now();
    // Answered from here on, whatever comes of it: a second tap finds it closed.
    this.sql.exec(
      `update bot_asks set state = ? where tg_id = ? and state = 'open'`,
      late ? "late" : yes ? "yes" : "no",
      tgId,
    );
    const thing = `"${ask.words}"`;
    let said = late
      ? `Not taken off: ${thing} stays on ${ask.heading}. Nobody answered in time.`
      : `Kept: ${thing} stays on ${ask.heading}.`;
    if (yes && !late) {
      const viewer = { tgId: ask.who, name: ask.name };
      const off = JSON.parse(ask.off) as BotOff;
      const seen = this.pageSeen(ask.page_id, ask.who);
      const before = JSON.stringify(seen?.blocks ?? null);
      // A row or a dated thing is taken off by its id, which a change to it keeps: it goes
      // only while it still reads as it did when asked about.
      const same = (a: string, b: string) => a.trim().toLowerCase() === b.trim().toLowerCase();
      const stands = (() => {
        if (off.type === "list" && off.stood !== undefined) {
          const b = seen?.blocks.find((x) => x.type === "list" && x.key === off.block);
          const r = b?.type === "list" ? b.rows.find((x) => x.id === off.id) : undefined;
          return !!r && same("divider" in r ? r.divider : r.title, off.stood);
        }
        if (off.type === "events" && off.stood && !off.was) {
          const b = seen?.blocks.find((x) => x.type === "events" && x.key === off.block);
          const i = b?.type === "events" ? b.items.find((x) => x.id === off.id) : undefined;
          return !!i && same(i.title, off.stood.title) && i.at === off.stood.at;
        }
        return true;
      })();
      const page = await (
        !stands
          ? Promise.resolve(null)
          : off.type === "lines"
            ? this.linePage(ask.page_id, viewer, {
                block: off.block,
                ...(off.n === undefined ? {} : { n: off.n }),
                was: off.was,
              })
            : off.type === "events"
              ? this.eventPage(ask.page_id, viewer, {
                  block: off.block,
                  id: off.id,
                  ...(off.was ? { was: off.was } : {}),
                })
              : off.type === "checklist"
                ? this.todoPage(ask.page_id, viewer, {
                    block: off.block,
                    text: off.text,
                    on: false,
                    seq: Date.now(),
                  })
                : this.editPage(ask.page_id, viewer, {
                    block: off.block,
                    key: ulid(),
                    edit: { kind: "remove", id: off.id },
                  })
      ).catch(() => null);
      const gone =
        !!page &&
        page !== "full" &&
        JSON.stringify(this.pageSeen(ask.page_id, ask.who)?.blocks ?? null) !== before;
      said = gone
        ? `Taken off ${ask.heading}: ${thing} (${ask.name}).`
        : `Not taken off: ${thing} is no longer on ${ask.heading} as it was, or it can't be taken off from the chat.`;
      if (!gone) this.sql.exec(`update bot_asks set state = 'failed' where tg_id = ?`, tgId);
    }
    // The question gives way to what came of it, and its buttons go.
    this.sql.exec(`update messages set text = ?, buttons = null where tg_id = ?`, said, tgId);
    const chatId = getMeta(this.sql, "chat_id");
    if (chatId) await editMessage(this.env, chatId, tgId, said, []).catch(() => false);
    return say(said);
  }

  /**
   * The page a photo or video sent in this part of the chat is saved to by itself: the one
   * page there with one part for photos and videos that takes them (`from_chat` not false).
   * In a group with topics, only a page of a topic of its own (the general chat is everyone's).
   */
  private autoMediaPage(topic: number | null): { id: string; part: string } | null {
    if (topic === null && getMeta(this.sql, "forum") === "1") return null;
    const found = this.sql
      .exec<{ id: string; body: string }>(
        `select id, body from pages where deleted_at is null and topic is ?`,
        topic,
      )
      .toArray()
      .flatMap((r) => {
        const parts = ((JSON.parse(r.body) as PageBody).blocks ?? []).filter((b) => b.type === "media");
        return parts.length === 1 && parts[0]!.type === "media" && parts[0]!.from_chat !== false
          ? [{ id: r.id, part: parts[0]!.heading }]
          : [];
      });
    return found.length === 1 ? found[0]! : null;
  }

  /**
   * Saves what waits in `media_auto`: each sender's as theirs, through the same way as when
   * the bot is asked (`botSaveMedia`). One that could not be saved is tried again a few
   * times; too heavy, or nowhere to go now, it is let go (it can be added from the page).
   */
  private async mediaAutoNow(): Promise<void> {
    const queue = JSON.parse(getMeta(this.sql, "media_auto") ?? "[]") as number[];
    if (!queue.length) return;
    // Not before the wait is over for the newest (its album may still be coming).
    const since = Number(getMeta(this.sql, "media_auto_at") ?? "0") + MEDIA_AUTO_WAIT_MS - 1000;
    if (Date.now() < since) return this.wakeBy(since + 1000);
    const tries = JSON.parse(getMeta(this.sql, "media_auto_tries") ?? "{}") as Record<string, number>;
    const rows = queue.flatMap((tg) => {
      const r = this.sql
        .exec<{ tg_id: number; from_id: string | null; from_name: string; topic: number | null; at: string }>(
          `select tg_id, from_id, from_name, topic, at from messages where tg_id = ? and media is not null`,
          tg,
        )
        .toArray()[0];
      return r?.from_id ? [r] : [];
    });
    // One sender in one part of the chat at a time, oldest first.
    const first = rows[0];
    const rest = (left: number[]) => {
      if (left.length) setMeta(this.sql, "media_auto", JSON.stringify(left));
      else
        this.sql.exec(`delete from _meta where key in ('media_auto', 'media_auto_tries', 'media_auto_at')`);
    };
    if (!first) return rest([]);
    const lot = rows
      .filter((r) => r.from_id === first.from_id && r.topic === first.topic)
      .slice(0, MEDIA_SAVE_AT_ONCE)
      .map((r) => r.tg_id);
    const page = this.autoMediaPage(first.topic);
    if (page)
      await this.botSaveMedia(
        page.id,
        { from_id: first.from_id!, from_name: first.from_name },
        {},
        { tgIds: lot, topic: first.topic },
        () => this.autoMediaPage(first.topic)?.id === page.id,
      ).catch(() => "");
    const saved = (tg: number) =>
      !!page &&
      this.sql
        .exec(`select 1 from page_media where page_id = ? and tg_id = ? and deleted_at is null`, page.id, tg)
        .toArray().length > 0;
    // As it stands now: more may have come in while these were saved, and they stay.
    const queued = JSON.parse(getMeta(this.sql, "media_auto") ?? "[]") as number[];
    const counts = {
      ...(JSON.parse(getMeta(this.sql, "media_auto_tries") ?? "{}") as Record<string, number>),
      ...tries,
    };
    const again = lot.filter(
      (tg) => page && !saved(tg) && (counts[tg] = (counts[tg] ?? 0) + 1) < MEDIA_AUTO_TRIES,
    );
    const dropped = new Set(queue.filter((tg) => !rows.some((r) => r.tg_id === tg)));
    const left = [...queued.filter((tg) => !lot.includes(tg) && !dropped.has(tg)), ...again];
    // Each one still waiting keeps its count, whichever lot it is in.
    setMeta(
      this.sql,
      "media_auto_tries",
      JSON.stringify(Object.fromEntries(left.filter((tg) => counts[tg]).map((tg) => [tg, counts[tg]]))),
    );
    rest(left);
    // The next lot soon; one tried again a little later.
    if (left.length) await this.wakeBy(Date.now() + (left.length > again.length ? 1000 : 60_000));
  }

  /**
   * Photos and videos sent in the chat, saved to a page's media block for the person who asked
   * (decision "The bot saves photos and videos from the chat"): the ones with the message that
   * asks, else the ones in the message it replies to (and those sent together with it), else
   * that person's (or the named person's) of the last hours in this part of the chat. Each goes
   * from Telegram to the app's Drive through here, one at a time, and is kept nowhere else.
   * The answer says what was saved and, for each one that was not, why.
   */
  private async botSaveMedia(
    pageId: string,
    who: { from_id: string; from_name: string },
    a: Record<string, unknown>,
    asked: { tgIds: number[]; topic: number | null },
    still: () => boolean,
  ): Promise<string> {
    type Kept = {
      file: string;
      kind: "photo" | "video";
      mime: string;
      name: string;
      size: number;
      group?: string;
    };
    type Row = { tg_id: number; from_id: string | null; from_name: string; media: string | null };
    const low = (v: unknown) => (typeof v === "string" ? v.trim().replace(/\s+/g, " ").toLowerCase() : "");
    const no = (why: string) => `Not done: ${why} Nothing was saved.`;
    if (!this.mayEdit(who.from_id))
      return no(`${who.from_name} only reads this group's pages, and may not add to them.`);
    const page = this.pageRow(pageId);
    if (!page) return no("the page was taken down.");
    const blocks = ((JSON.parse(page.body) as PageBody).blocks ?? []).flatMap((b) =>
      b.type === "media" ? [b] : [],
    );
    const asks = low(a.part);
    const named = blocks.filter((b) => low(b.heading) === asks);
    const block = asks
      ? named.length === 1
        ? named[0]
        : undefined
      : blocks.length === 1
        ? blocks[0]
        : undefined;
    if (!block)
      return no(
        blocks.length
          ? `say which part of "${page.title}" (\`part\`): ${blocks.map((b) => b.heading || "(no heading)").join(", ")}.`
          : `"${page.title}" has no part for photos and videos. The person who set the page up can add one.`,
      );
    const key = blockKey(block)!;
    const heading = block.heading || "the photos and videos";

    // Which ones.
    const parsed = (r: Row | undefined): (Kept & { tg: number; from: string }) | null => {
      if (!r?.media) return null;
      try {
        const k = JSON.parse(r.media) as Kept;
        return typeof k.file === "string" && mediaKind(k.mime)
          ? { ...k, tg: r.tg_id, from: r.from_name }
          : null;
      } catch {
        return null;
      }
    };
    const row = (tg: number) =>
      this.sql
        .exec<Row & { reply_to: number | null }>(
          `select tg_id, from_id, from_name, media, reply_to from messages where tg_id = ?`,
          tg,
        )
        .toArray()[0];
    // A message and the ones sent together with it (Telegram numbers them one after another).
    const withGroup = (tg: number) => {
      const one = parsed(row(tg));
      if (!one?.group) return one ? [one] : [];
      return this.sql
        .exec<Row>(
          `select tg_id, from_id, from_name, media from messages
           where tg_id between ? and ? and media is not null order by tg_id`,
          tg - 12,
          tg + 12,
        )
        .toArray()
        .flatMap((r) => {
          const k = parsed(r);
          return k && k.group === one.group ? [k] : [];
        });
    };
    const mine = asked.tgIds.map(row);
    let found = asked.tgIds.flatMap(withGroup);
    let where = "with the message that asked";
    const replied = mine.find((m) => m?.reply_to != null)?.reply_to ?? null;
    if (!found.length && replied !== null) {
      found = withGroup(replied);
      where = "in the message that one replied to";
    }
    if (!found.length && replied === null) {
      let whose = who.from_id;
      let name = who.from_name;
      const from = low(a.from);
      if (from && from !== low(who.from_name)) {
        const people = this.people().filter((p) => low(p.name) === from);
        if (people.length !== 1)
          return no(
            `"${String(a.from).slice(0, 80)}" is not one person of this group by that exact name. Its people: ${this.people()
              .map((p) => p.name)
              .join(", ")
              .slice(0, 800)}.`,
          );
        whose = people[0]!.id;
        name = people[0]!.name;
      }
      found = this.sql
        .exec<Row>(
          `select tg_id, from_id, from_name, media from messages
           where topic is ? and tg_id < ? and media is not null and from_id = ? and at > ?
           order by tg_id desc limit 60`,
          asked.topic,
          Math.min(...asked.tgIds),
          whose,
          new Date(Date.now() - MEDIA_SAVE_BACK_MS).toISOString(),
        )
        .toArray()
        .reverse()
        .flatMap((r) => parsed(r) ?? []);
      where = `sent here by ${name} in the last six hours`;
    }
    const seen = new Set<number>();
    found = found.filter((k) => !seen.has(k.tg) && !!seen.add(k.tg));
    if (!found.length)
      return no(
        `no photo or video was found ${where}. They must come with the message that asks, be in the message that one replies to, or have been sent in this part of the chat in the last six hours by the person who asks (or the one named in \`from\`).`,
      );
    const saved = (tg: number) =>
      this.sql
        .exec(
          `select 1 from page_media where page_id = ? and tg_id = ? and state = 'ready' and deleted_at is null`,
          pageId,
          tg,
        )
        .toArray().length > 0;
    const had = found.filter((k) => saved(k.tg)).length;
    const todo = found.filter((k) => !saved(k.tg));
    const call = (k: Kept) =>
      `${k.kind === "photo" ? "a photo" : "a video"}${/^(photo|video)-\d+\./.test(k.name) ? "" : ` "${k.name}"`}${
        k.size ? ` (${(k.size / 1_000_000).toFixed(1)} MB)` : ""
      }`;
    const already = had ? ` ${had} of them ${had === 1 ? "was" : "were"} already on the page.` : "";
    if (!todo.length)
      return `Nothing to save: every photo and video ${where} is already in ${heading} of "${page.title}".`;

    // Where they go: the app's Drive, only for a group linked to one of the app team's accounts.
    let drive: MediaStore | null;
    let folder: string | null = getMeta(this.sql, `media_folder:${pageId}`);
    try {
      drive = await openMedia(this.env as unknown as MediaEnv);
      let theirs = false;
      for (const u of drive ? this.owners() : []) {
        const r = await this.env.DB.prepare(`select email from user where id = ?`).bind(u).first<{
          email: string;
        }>();
        if (r && (await isAdmin(this.env, r.email))) theirs = true;
      }
      if (!drive || !theirs)
        return no(
          "photos and videos are kept in Google Drive, and it is not connected for this group. The person who runs the app connects it (Admin, Backups, Connect Google Drive).",
        );
      if (!folder) {
        const root = await drive.folder(MEDIA_ROOT, null);
        const of = await drive.folder(mediaName(getMeta(this.sql, "title") ?? "", "Group"), root);
        const made = await drive.folder(`${mediaName(page.title, "Page")} (${pageId.slice(-6)})`, of);
        folder = getMeta(this.sql, `media_folder:${pageId}`) ?? made;
        setMeta(this.sql, `media_folder:${pageId}`, folder);
      }
      if (!folder) return no("Google Drive did not answer just now.");
    } catch {
      return no("Google Drive did not answer just now. Ask again in a little while.");
    }

    const by = { id: who.from_id, name: who.from_name };
    const done: Kept[] = [];
    const not: string[] = [];
    // Ones known to be too heavy are never tried, so they take no place among the few tried
    // at once; and one that failed the last time goes behind the ones not tried yet, so the
    // same few failing again and again never keep the rest waiting.
    const heavy = todo.filter((k) => k.size > MEDIA_SAVE_MAX);
    for (const k of heavy.slice(0, 12))
      not.push(
        `${call(k)}: over 20 MB, the most Telegram hands over to a bot; it can be added from the page itself`,
      );
    if (heavy.length > 12) not.push(`${heavy.length - 12} more that are over 20 MB`);
    const failedKey = `media_failed:${pageId}`;
    const failed = new Set(JSON.parse(getMeta(this.sql, failedKey) ?? "[]") as number[]);
    const light = todo.filter((k) => k.size <= MEDIA_SAVE_MAX);
    const now = [...light.filter((k) => !failed.has(k.tg)), ...light.filter((k) => failed.has(k.tg))].slice(
      0,
      MEDIA_SAVE_AT_ONCE,
    );
    const fail = (k: { tg: number }, on: boolean) => {
      if (on) failed.add(k.tg);
      else failed.delete(k.tg);
      setMeta(this.sql, failedKey, JSON.stringify([...failed].slice(-100)));
    };
    for (const k of now) {
      if (!still() || !this.pageRow(pageId) || !this.mayEdit(who.from_id)) {
        not.push(
          `${call(k)}: answering here was turned off, the page was taken down, or ${who.from_name} may no longer add to it`,
        );
        break;
      }
      const got = await fetchFile(this.env, k.file, MEDIA_SAVE_MAX);
      if (got === "heavy") {
        fail(k, true);
        not.push(
          `${call(k)}: over 20 MB, the most Telegram hands over to a bot; it can be added from the page itself`,
        );
        continue;
      }
      if (!got) {
        fail(k, true);
        not.push(
          `${call(k)}: Telegram did not hand it over just now (asking again may work; else it can be added from the page)`,
        );
        continue;
      }
      let driveId: string;
      try {
        driveId = await drive.put({ folderId: folder, name: k.name, mime: k.mime, bytes: got });
      } catch {
        fail(k, true);
        not.push(`${call(k)}: Google Drive did not take it just now (asking again may work)`);
        continue;
      }
      // Saved by someone else, or taken down, while it travelled: the file is not kept twice.
      const kept = this.ctx.storage.transactionSync(() => {
        const live = this.pageRow(pageId);
        // (Or the asker made someone who only reads, meanwhile: the group's rule as it is now.)
        if (!live || !still() || saved(k.tg) || !this.mayEdit(who.from_id)) return false;
        this.sql.exec(
          `insert into page_media (id, page_id, block, who, name, file_name, mime, size, drive_id, state, at, tg_id)
           values (?, ?, ?, ?, ?, ?, ?, ?, ?, 'ready', ?, ?)`,
          ulid(),
          pageId,
          key,
          who.from_id,
          who.from_name.slice(0, 200),
          k.name,
          k.mime,
          got.length,
          driveId,
          nowIso(),
          k.tg,
        );
        this.note(by, "media", { pageId }, { block: key, change: "add", item: k.name, in: "chat" });
        this.tellMedia(pageId, JSON.parse(live.body) as PageBody, key, by, k.kind);
        audit(
          this.sql,
          { userId: null, source: "link" },
          { action: "telegram.page_media_add", entityType: "telegram_page", entityId: pageId, after: {} },
        );
        return true;
      });
      if (kept) {
        done.push(k);
        if (failed.has(k.tg)) fail(k, false);
      } else {
        await drive.trash(driveId).catch(() => undefined);
        if (saved(k.tg)) continue;
        not.push(
          `${call(k)}: answering here was turned off, the page was taken down, or ${who.from_name} may no longer add to it`,
        );
        break;
      }
    }
    if (done.length) this.tellSoon();
    const left = light.length - now.length;
    const count = (ks: Kept[]) => {
      const p = ks.filter((k) => k.kind === "photo").length;
      const v = ks.length - p;
      return [p ? `${p} photo${p === 1 ? "" : "s"}` : "", v ? `${v} video${v === 1 ? "" : "s"}` : ""]
        .filter(Boolean)
        .join(" and ");
    };
    return (
      (done.length
        ? `Done: saved ${count(done)} to ${heading} of "${page.title}".`
        : "Not done: none could be saved.") +
      already +
      (not.length ? ` Not saved: ${not.join("; ")}.` : "") +
      (left
        ? ` ${left} more ${left === 1 ? "was" : "were"} not tried: only ${MEDIA_SAVE_AT_ONCE} are saved in one go. Asking again saves the next ones.`
        : "")
    ).slice(0, 3000);
  }

  /**
   * `show_how` (replies.ts): the picture and the steps of one thing the pages can do, posted as
   * an answer to whoever asked. Once for a message: a second picture under the same ask would
   * only bury the first.
   */
  private async botShowHow(
    a: Record<string, unknown>,
    asked: { tgIds: number[]; topic: number | null },
  ): Promise<string> {
    const id = typeof a.thing === "string" ? a.thing.trim().slice(0, 40) : "";
    const known = FEATURES.find((f) => f.id === id);
    if (!known)
      return `Not done: there is no such thing. The things are: ${FEATURES.map((f) => f.id).join(", ")}.`;
    const shown = this.featureShown(id);
    if (!shown)
      return `Not done: none of this group's pages has a part for "${known.name}" as they stand, so there is nothing to show. Nothing was posted.`;
    const mark = `${asked.tgIds[0] ?? 0}`;
    if (getMeta(this.sql, "how_shown") === mark)
      return "Not done: a picture was already posted in answer to this message. One is enough; say the rest in words.";
    setMeta(this.sql, "how_shown", mark);
    try {
      await this.sayPlain(shown.text, asked.topic, asked.tgIds[0] ?? null, {
        photo: shown.photo,
        ...(shown.buttons.length ? { keyboard: keyboardOf(shown.buttons, new Map()) } : {}),
      });
    } catch {
      setMeta(this.sql, "how_shown", "");
      return "Not done: Telegram did not take the picture just now. Nothing was posted; tell them the steps in words.";
    }
    return `Done: a picture of the page with the thing to tap ringed was posted to them, with these words under it and a button that opens the page: "${shown.text.replaceAll("\n\n", " ")}" They have the steps in front of them now.`;
  }

  /**
   * What the bot may change when someone asks it in the chat (`set_label` and `set_time` in
   * replies.ts): the label or the time of day of a page in the topic it was asked in, as the
   * person who asked, under the very rule of the tap on the page. The answer is what the model
   * is told, so it says only what happened.
   */
  private async botAct(
    name: string,
    given: unknown,
    asked: { tgIds: number[]; topic: number | null },
    still: () => boolean,
  ): Promise<string | null> {
    if (
      name !== "set_label" &&
      name !== "set_time" &&
      name !== "set_own" &&
      name !== "set_backdrop" &&
      name !== "save_media" &&
      name !== "change_page" &&
      name !== "show_how" &&
      name !== "hand_over" &&
      name !== "set_money"
    )
      return null;
    // Answering turned off, or the group taken off, while the model thought: nothing changes.
    if (!still()) return "Not done: answering here was turned off. Nothing changed.";
    const a = (given && typeof given === "object" ? given : {}) as Record<string, unknown>;
    if (name === "show_how") return this.botShowHow(a, asked);
    const pageId = typeof a.page === "string" ? a.page.trim().slice(0, 40) : "";
    const label = typeof a.label === "string" ? a.label.trim().slice(0, 24) : "";
    // A change is made as the person who asked. With more than one person waiting on this
    // answer, whose ask it was can't be known, and one must never act with another's right.
    const askers = asked.tgIds.map(
      (tg) =>
        this.sql
          .exec<{
            from_id: string | null;
            from_name: string;
          }>(`select from_id, from_name from messages where tg_id = ?`, tg)
          .toArray()[0],
    );
    if (new Set(askers.map((a) => a?.from_id ?? "")).size !== 1)
      return "Not done: more than one person wrote to you at once, so it is not known who asked for this. Nothing changed. Ask them to send it again on its own.";
    const who = askers[0];
    const chatId = getMeta(this.sql, "chat_id");
    if (!who?.from_id || !chatId) return "Not done: it is not known who asked.";
    // (Handed over as the one person who asked: never another's words under someone's name.)
    if (name === "hand_over") return this.botHandOver(a, asked);
    const page = this.pageRow(pageId);
    if (!page || page.topic !== asked.topic)
      return "Not done: there is no such page in this part of the chat. Use a page id from the notes.";
    const inGroup = await isMember(this.env, chatId, who.from_id).catch(() => false);
    if (!inGroup || !this.pageRow(pageId))
      return "Not done: Telegram could not confirm who asked. Nothing changed.";
    if (!still()) return "Not done: answering here was turned off. Nothing changed.";
    if (name === "set_money")
      return this.botMoney(pageId, { from_id: who.from_id, from_name: who.from_name }, a, asked.tgIds);
    if (name === "save_media")
      return this.botSaveMedia(pageId, { from_id: who.from_id, from_name: who.from_name }, a, asked, still);
    if (name === "set_backdrop") {
      const viewer = { tgId: who.from_id, name: who.from_name };
      if (!this.listRights(pageId, who.from_id).owner)
        return `Not done: only the person who linked this group to the app may set or take away the picture behind the top of a page, and ${who.from_name} is not that person. Nothing changed.`;
      if (a.clear === true) {
        const went = this.putBackdropAs(pageId, viewer, null, null, Date.now());
        return went === "done"
          ? `Done: "${page.title}" has no picture behind its top now.`
          : `Nothing to change: "${page.title}" has no picture behind its top.`;
      }
      // The picture sent with what they wrote to the bot, else the one in the message that answers.
      const mine = asked.tgIds
        .map(
          (tg) =>
            this.sql
              .exec<{
                picture: string | null;
                reply_to: number | null;
              }>(`select picture, reply_to from messages where tg_id = ?`, tg)
              .toArray()[0],
        )
        .reverse();
      const replied = mine.find((m) => m?.reply_to != null)?.reply_to ?? null;
      const picture =
        mine.find((m) => m?.picture)?.picture ??
        (replied === null
          ? null
          : (this.sql
              .exec<{ picture: string | null }>(`select picture from messages where tg_id = ?`, replied)
              .toArray()[0]?.picture ?? null));
      if (!picture)
        return `Not done: there is no picture to use. It must come with the message that asks, or be in the message that one replies to, and weigh at most ${BACKDROP_MAX / 1000} KB (a photo sent the usual way does; a large one sent as a file does not). Nothing changed.`;
      // Its place among their changes is when it was asked, not when Telegram handed the
      // picture over: something they chose on the page meanwhile is newer and stays.
      const seq = Date.now();
      const got = await fetchFile(this.env, picture, BACKDROP_MAX);
      if (!still() || !this.pageRow(pageId))
        return "Not done: answering here was turned off, or the page was taken down. Nothing changed.";
      if (got === "heavy")
        return `Not done: that picture is too heavy (at most ${BACKDROP_MAX / 1000} KB). Sent as a photo rather than as a file it will fit. Nothing changed.`;
      const mime = got ? pictureKind(got) : null;
      if (!got || !mime)
        return "Not done: Telegram could not give that picture just now, or it is not a JPEG, PNG or WebP. Nothing changed.";
      return this.putBackdropAs(pageId, viewer, got, mime, seq) === "done"
        ? `Done: that picture is now behind the top of "${page.title}".`
        : "Not done: a newer change of theirs to that picture is already in. Nothing changed.";
    }
    if (name === "set_own") {
      const asks = typeof a.block === "string" ? a.block.trim().toLowerCase() : "";
      const blocks = ((JSON.parse(page.body) as PageBody).blocks ?? []).flatMap((b) =>
        b.type === "own" ? [b] : [],
      );
      const block =
        blocks.find((b) => blockKey(b)!.toLowerCase() === asks || b.heading.toLowerCase() === asks) ??
        (blocks.length === 1 && !asks ? blocks[0] : undefined);
      if (!block)
        return blocks.length
          ? `Not done: "${page.title}" has no such part. Its parts where each person has their own lines: ${blocks.map((b) => b.heading).join(", ")}.`
          : `Not done: "${page.title}" has no part where each person has their own lines.`;
      const key = blockKey(block)!;
      if (!Array.isArray(a.items) || !a.items.every((i): i is string => typeof i === "string"))
        return "Not done: give `items`, a list of their lines as they should now be. Nothing changed.";
      // Someone else's part when they name whose; a name that is their own is their own.
      const named = typeof a.for === "string" ? a.for.trim().replace(/\s+/g, " ") : "";
      const same = (x: string, y: string) => x.trim().toLowerCase() === y.trim().toLowerCase();
      const other = named && !same(named, who.from_name) ? named : "";
      const rows = this.ownRows(pageId, key);
      // (Their own may still be a part someone wrote for them under their name.)
      const was = other
        ? rows.find((r) => same(r.name, other))
        : (rows.find((r) => r.who === who.from_id) ?? rows.find((r) => r.who === ownKey(who.from_name)));
      const whose = other ? (was?.name ?? other) : who.from_name;
      // Written for them before: what they start from, as on the page.
      const seed = (block.people ?? []).find((p) => same(p.name, whose));
      const role = typeof a.role === "string" ? a.role : (was?.role ?? seed?.role ?? "");
      const set = this.setOwn(
        pageId,
        { tgId: who.from_id, name: who.from_name },
        { block: key, role, items: a.items, seq: Date.now(), ...(other ? { to: { name: other } } : {}) },
      );
      const now = a.items.map((i) => i.trim()).filter(Boolean);
      if (set === "done") {
        this.tellSoon();
        return now.length
          ? `Done: ${whose}'s lines in ${block.heading} are now: ${now.join("; ")}.`
          : `Done: ${whose}'s lines are off ${block.heading}.`;
      }
      if (set === "same") return `Nothing to change: ${whose}'s lines in ${block.heading} are already so.`;
      if (set === "refused")
        return `Not done: ${who.from_name} only reads this group's pages, and may not change them.`;
      if (set === "bad")
        return `Not done: at most ${OWN_ITEMS_MAX} lines of ${OWN_ITEM_MAX} letters each, ${OWN_ROLE_MAX} for the word beside the name, and ${OWN_NAME_MAX} for a name. Nothing changed.`;
      if (set === "late") return "Not done: a newer change of theirs is already in. Nothing changed.";
      return "Not done: that part is no longer on the page.";
    }
    if (name === "change_page")
      return this.botChange(pageId, who as { from_id: string; from_name: string }, a);
    if (name === "set_time") {
      const time = typeof a.time === "string" ? a.time.trim().slice(0, 5) : "";
      const set = this.setTime(pageId, { tgId: who.from_id, name: who.from_name }, time, Date.now());
      if (set === "done") {
        this.tellSoon();
        return `Done: "${page.title}" is now at ${clock(time)}, the same day.`;
      }
      if (set === "same") return `Nothing to change: "${page.title}" is already at ${clock(time)}.`;
      if (set === "refused")
        return `Not done: ${who.from_name} only reads this group's pages, and may not change them.`;
      if (set === "bad") return "Not done: the time must be like 18:30 (24-hour). Nothing changed.";
      if (set === "late") return "Not done: a newer change of theirs is already in. Nothing changed.";
      return `Not done: the time of "${page.title}" can't be changed from here.`;
    }
    const went = this.setLabel(pageId, { tgId: who.from_id, name: who.from_name }, label, Date.now());
    if (went.how === "done") {
      this.tellSoon();
      return `Done: "${page.title}" now says ${label}.`;
    }
    if (went.how === "same") return `Nothing to change: "${page.title}" already says ${label}.`;
    if (went.how === "refused")
      return `Not done: ${who.from_name} only reads this group's pages, and may not change them.`;
    if (went.how !== "not_one") return "Not done: a newer change of theirs is already in. Nothing changed.";
    return went.labels.length
      ? `Not done: "${page.title}" can only say one of: ${went.labels.join(", ")}.`
      : `Not done: "${page.title}" has no label that can be changed.`;
  }

  /**
   * Keeps one thing someone in the group did (decision "Everything is kept"). Called inside
   * the change's own transaction, and only when something did change: a tap delivered twice
   * or a change arriving late leaves no line.
   */
  private note(
    by: { id: string; name: string },
    kind: ActivityKind,
    at: { pageId?: string; tgId?: number },
    what: ActivityWhat,
  ) {
    const n = Number(getMeta(this.sql, "activity_n") ?? "0") + 1;
    setMeta(this.sql, "activity_n", String(n));
    const topic =
      at.tgId === undefined
        ? null
        : (this.sql
            .exec<{ topic: number | null }>(`select topic from messages where tg_id = ?`, at.tgId)
            .toArray()[0]?.topic ?? null);
    this.sql.exec(
      `insert into activity (id, n, at, who, name, kind, page_id, tg_id, what, topic) values (?, ?, ?, ?, ?, ?, ?, ?, ?, ?)`,
      ulid(),
      n,
      nowIso(),
      by.id,
      by.name.slice(0, 200),
      kind,
      at.pageId ?? null,
      at.tgId ?? null,
      JSON.stringify(what),
      topic,
    );
  }

  /** The words on the choices under a post, by their place among its buttons. */
  private choiceWords(tgId: number): (choice: number | null) => string | null {
    const row = this.sql
      .exec<{ buttons: string | null }>(`select buttons from messages where tg_id = ?`, tgId)
      .toArray()[0];
    const buttons = row?.buttons ? (JSON.parse(row.buttons) as ButtonInput[]) : [];
    return (choice) => (choice === null ? null : (buttons[choice]?.text ?? null));
  }

  /**
   * What people in the group did, newest first, for someone who has the group linked: all of
   * it, or what was done on one page. `before` is the `next` of the page before this one.
   */
  async activity(
    userId: string,
    input: { pageId?: string; before?: number; limit?: number },
  ): Promise<{ activity: ActivityView[]; next: number | null }> {
    this.need(userId);
    const limit = Math.min(Math.max(input.limit ?? 50, 1), 200);
    const rows = this.sql
      .exec<{
        id: string;
        n: number;
        at: string;
        name: string;
        kind: string;
        page_id: string | null;
        tg_id: number | null;
        what: string;
      }>(
        // One page's lines are found by its own index; never by reading the whole record.
        `select id, n, at, name, kind, page_id, tg_id, what from activity
         where ${input.pageId === undefined ? "" : "page_id = ?3 and "}n < ?1 order by n desc limit ?2`,
        input.before ?? Number.MAX_SAFE_INTEGER,
        limit + 1,
        ...(input.pageId === undefined ? [] : [input.pageId]),
      )
      .toArray();
    const shown = rows.slice(0, limit);
    return {
      activity: shown.map((r) => ({
        id: r.id,
        at: r.at,
        by: r.name,
        kind: r.kind as ActivityKind,
        ...(r.page_id ? { page_id: r.page_id } : {}),
        ...(r.tg_id !== null
          ? {
              message_id:
                this.sql.exec<{ id: string }>(`select id from messages where tg_id = ?`, r.tg_id).toArray()[0]
                  ?.id ?? null,
            }
          : {}),
        what: JSON.parse(r.what) as ActivityWhat,
      })),
      next: rows.length > limit ? shown[shown.length - 1]!.n : null,
    };
  }

  /**
   * What this person is to the group, for the things the group owns that live in another
   * object (decision "A row knows its entry"): in it now and not a guest, a guest (reads
   * only), or nothing to it (null). Telegram is asked as for a page (`isMember`).
   */
  async roleOf(tgId: string): Promise<"member" | "guest" | null> {
    const chatId = getMeta(this.sql, "chat_id");
    // Linked to someone's account still, and the bot still in it: as a page asks (`pageRow`).
    const linked = () => this.owners().length > 0 && getMeta(this.sql, "left_at") === null;
    if (!chatId || !linked() || !/^\d{1,20}$/.test(tgId)) return null;
    if (!(await isMember(this.env, chatId, tgId))) return null;
    // Looked at again after waiting on Telegram: the link may have gone meanwhile.
    if (!linked()) return null;
    return this.mayEdit(tgId) ? "member" : "guest";
  }

  /** `roleOf`, with the group's name: what a phone app lists it as for this person. */
  async memberOf(tgId: string): Promise<{ role: "member" | "guest"; title: string } | null> {
    const role = await this.roleOf(tgId);
    return role ? { role, title: getMeta(this.sql, "title") ?? "" } : null;
  }

  /**
   * The lists' counts go with the pages (the group is let go by everyone who linked it).
   * Numbers given out before are no longer answered from, and the group counts the letting
   * go (`linkRun`), so what other objects keep for it can go too.
   */
  private forgetLists() {
    this.sql.exec(`delete from list_revs`);
    const n = Number(getMeta(this.sql, "lists_seq") ?? "0") + 1;
    setMeta(this.sql, "lists_seq", String(n));
    setMeta(this.sql, "lists_floor", String(n));
    setMeta(this.sql, "link_run", String(Number(getMeta(this.sql, "link_run") ?? "0") + 1));
  }

  /** How many times this group has been let go by everyone who linked it. */
  async linkRun(): Promise<string> {
    return getMeta(this.sql, "link_run") ?? "0";
  }

  /**
   * Brings each list's count up to date with the pages as they stand. A list is changed in
   * many ways (its page's form, the bot, a tool, the page saved whole), so the count is not
   * kept by each of them: the lists are looked at when someone asks.
   */
  private countLists() {
    const linked = this.owners().length > 0;
    const next = () => {
      const n = Number(getMeta(this.sql, "lists_seq") ?? "0") + 1;
      setMeta(this.sql, "lists_seq", String(n));
      return n;
    };
    const known = new Map(
      this.sql
        .exec<{
          page_id: string;
          block: string;
          rev: number;
          digest: string;
          removed_at: string | null;
        }>(`select page_id, block, rev, digest, removed_at from list_revs`)
        .toArray()
        .map((r) => [`${r.page_id}:${r.block}`, r]),
    );
    const seen = new Set<string>();
    const pages = linked
      ? this.sql
          .exec<{
            id: string;
            body: string;
            updated_at: string;
          }>(`select id, body, updated_at from pages where deleted_at is null`)
          .toArray()
      : [];
    for (const page of pages) {
      for (const b of (JSON.parse(page.body) as PageBody).blocks ?? []) {
        if (b.type !== "list") continue;
        const block = blockKey(b)!;
        const id = `${page.id}:${block}`;
        seen.add(id);
        const digest = digestOf(JSON.stringify([b.heading, b.rows]));
        const was = known.get(id);
        if (was && was.digest === digest && was.removed_at === null) continue;
        const by = this.sql
          .exec<{
            name: string;
          }>(
            `select name from page_changes where page_id = ? and block = ? order by n desc limit 1`,
            page.id,
            block,
          )
          .toArray()[0]?.name;
        this.sql.exec(
          `insert into list_revs (page_id, block, rev, seq, digest, updated_at, updated_by, removed_at)
           values (?, ?, ?, ?, ?, ?, ?, null)
           on conflict (page_id, block) do update set rev = excluded.rev, seq = excluded.seq,
             digest = excluded.digest, updated_at = excluded.updated_at, updated_by = excluded.updated_by,
             removed_at = null`,
          page.id,
          block,
          (was?.rev ?? 0) + 1,
          next(),
          digest,
          page.updated_at,
          by ?? null,
        );
      }
    }
    for (const [id, was] of known)
      if (!seen.has(id) && was.removed_at === null)
        this.sql.exec(
          `update list_revs set removed_at = ?, seq = ? where page_id = ? and block = ?`,
          nowIso(),
          next(),
          was.page_id,
          was.block,
        );
  }

  /**
   * The group's lists for someone in it (decision "A list counts its changes"): all of them,
   * or with `since` the ones that changed after that number and the ids of those now gone.
   * Null when this person is nothing to the group; `expired` when the number is not one this
   * group can answer from (it is ahead of the count, or from before the group was last let go).
   */
  async listsSeen(tgId: string, since: number | null): Promise<ListsSeen | "expired" | null> {
    const role = await this.roleOf(tgId);
    if (role === null) return null;
    this.countLists();
    const cursor = Number(getMeta(this.sql, "lists_seq") ?? "0");
    const floor = Number(getMeta(this.sql, "lists_floor") ?? "0");
    if (since !== null && (since > cursor || since < floor)) return "expired";
    const revs = this.sql
      .exec<{
        page_id: string;
        block: string;
        rev: number;
        updated_at: string;
        updated_by: string | null;
        removed_at: string | null;
      }>(
        `select page_id, block, rev, updated_at, updated_by, removed_at from list_revs where seq > ? order by seq`,
        since ?? 0,
      )
      .toArray();
    const lists: ListSeen[] = [];
    const removed: string[] = [];
    const bodies = new Map<string, { title: string; body: PageBody } | null>();
    for (const r of revs) {
      const id = `${r.page_id}:${r.block}`;
      if (r.removed_at !== null) {
        if (since !== null) removed.push(id);
        continue;
      }
      if (!bodies.has(r.page_id)) {
        const row = this.pageRow(r.page_id);
        bodies.set(r.page_id, row ? { title: row.title, body: JSON.parse(row.body) as PageBody } : null);
      }
      const page = bodies.get(r.page_id);
      const blocks = page?.body.blocks ?? [];
      const list = blocks.find((b) => b.type === "list" && blockKey(b) === r.block);
      if (!page || !list || list.type !== "list") continue;
      const top = blocks.find((b) => b.type === "header");
      const head = top?.type === "header" ? top : null;
      lists.push({
        id,
        heading: list.heading,
        page: {
          id: r.page_id,
          title: page.title,
          ...(head?.at ? { at: head.at } : {}),
          ...(head?.place ? { place: head.place } : {}),
        },
        rev: r.rev,
        rows: list.rows,
        updated_at: r.updated_at,
        ...(r.updated_by ? { updated_by: r.updated_by } : {}),
      });
    }
    return { role, title: getMeta(this.sql, "title") ?? "", cursor, lists, removed };
  }

  /**
   * Changes to one list from another app, by someone in the group (decision "A member's own
   * key"): each goes the way a change made on the page goes (`editPage`: the same check, the
   * record of changes, the group told, the log), one after another on the list as it is.
   * Says which of them changed anything, and gives the list as it now stands. The same key
   * again gives the first answer; the same key for other changes is refused. Null: nothing
   * to this person; `read_only`: a guest; `full`: enough changes for one day.
   */
  async editListSeen(
    viewer: { tgId: string; name: string },
    listId: string,
    key: string,
    edits: Exclude<ListEdit, { kind: "undo" }>[],
  ): Promise<{ list: ListSeen; applied: boolean[] } | "read_only" | "full" | null> {
    const role = await this.roleOf(viewer.tgId);
    if (role === null) return null;
    const cut = listId.indexOf(":");
    const pageId = cut === -1 ? "" : listId.slice(0, cut);
    const block = cut === -1 ? "" : listId.slice(cut + 1);
    const rowsNow = () => {
      const row = this.pageRow(pageId);
      const b = row
        ? ((JSON.parse(row.body) as PageBody).blocks ?? []).find(
            (x) => x.type === "list" && blockKey(x) === block,
          )
        : undefined;
      return b && b.type === "list" ? digestOf(JSON.stringify(b.rows)) : null;
    };
    if (rowsNow() === null) return null;
    if (role !== "member") return "read_only";
    const hash = await hashOf(["list_edits", viewer.tgId, listId, edits]);
    const slot = `list-edits:${key}`;
    const before = this.sql
      .exec<{
        request_hash: string;
        response_json: string;
      }>(`select request_hash, response_json from _idempotency where key = ?`, slot)
      .toArray()[0];
    if (before && before.request_hash !== hash)
      throw new ObjectError("conflict", "This Idempotency-Key was already used for a different request", {
        reason: "idempotency_key_reused",
      });
    let applied: boolean[] = [];
    if (before) applied = JSON.parse(before.response_json) as boolean[];
    else {
      for (const [i, edit] of edits.entries()) {
        const was = rowsNow();
        const done = await this.editPage(pageId, viewer, { block, key: `${key}:${i}`.slice(0, 200), edit });
        if (done === null) return null;
        if (done === "full") {
          // Nothing of this request is remembered as done: what did land stays (each change
          // has its own key, so sending it again repeats none of them).
          return "full";
        }
        applied.push(rowsNow() !== was);
      }
      this.sql.exec(
        `insert into _idempotency (key, request_hash, response_json, created_at) values (?, ?, ?, ?)
         on conflict (key) do nothing`,
        slot,
        hash,
        JSON.stringify(applied),
        nowIso(),
      );
    }
    const seen = await this.listsSeen(viewer.tgId, null);
    const list = seen && seen !== "expired" ? seen.lists.find((l) => l.id === listId) : undefined;
    return list ? { list, applied } : null;
  }

  private mayEdit(tgId: string): boolean {
    return this.sql.exec(`select 1 from guests where who = ?`, tgId).toArray().length === 0;
  }

  private listRights(pageId: string, viewer: string | null): ListRights {
    const canEdit = viewer !== null && this.mayEdit(viewer);
    const undo = new Map<string, { by: string; kind: string }>();
    if (canEdit)
      for (const c of this.sql
        .exec<{
          block: string;
          name: string;
          kind: string;
        }>(`select block, name, kind from page_changes where page_id = ? and undone = 0 order by n`, pageId)
        .toArray())
        undo.set(c.block, { by: c.name, kind: c.kind });
    const owner =
      viewer !== null &&
      Object.values(JSON.parse(getMeta(this.sql, "linker_tg") ?? "{}") as Record<string, string>).includes(
        viewer,
      );
    return { canEdit, undo, owner };
  }

  private guestNames(): string[] {
    return this.sql
      .exec<{ name: string }>(`select name from guests order by name`)
      .toArray()
      .map((g) => g.name);
  }

  private pageChanges(pageId: string): PageChangeView[] {
    return this.sql
      .exec<{
        name: string;
        kind: string;
        at: string;
        undone: number;
      }>(
        `select name, kind, at, undone from page_changes where page_id = ? order by n desc limit ?`,
        pageId,
        CHANGES_KEPT,
      )
      .toArray()
      .map((c) => ({ by: c.name, kind: c.kind, at: c.at, undone: c.undone === 1 }));
  }

  async guests(userId: string): Promise<{ guests: string[] }> {
    this.need(userId);
    return { guests: this.guestNames() };
  }

  /**
   * Says who in the group is a guest: someone who reads its pages and changes nothing on
   * their lists. Everyone else in the group may change them. A name is matched, whole,
   * against the people who have written in the group since it was linked (and the guests
   * there already are); one that fits nobody, or two people, is refused with the names there
   * are (rule 10). The whole list is replaced, so leaving someone out makes them a member again.
   */
  async setGuests(
    actor: Actor,
    input: { people: string[] },
    key: string | null,
  ): Promise<{ guests: string[] }> {
    const userId = actor.userId ?? "";
    return idempotent(this.ctx.storage, key, await hashOf({ guests: input }), () => {
      this.need(userId);
      const known = new Map<string, string>();
      for (const g of this.sql.exec<{ who: string; name: string }>(`select who, name from guests`).toArray())
        known.set(g.who, g.name);
      for (const w of this.sql
        .exec<{
          from_id: string;
          from_name: string;
        }>(
          // The name on each person's newest message (SQLite takes the other columns from the
          // row max() picked), not the name that sorts last: people change what they are called.
          `select from_id, from_name, max(tg_id) as last from messages
           where from_id is not null and by_user_id is null group by from_id order by last desc limit 200`,
        )
        .toArray())
        known.set(w.from_id, w.from_name);
      const people = [...known].map(([who, name]) => ({ who, name }));
      const found = input.people.map((name) => {
        const hits = people.filter((k) => k.name.toLowerCase() === name.toLowerCase());
        if (hits.length !== 1)
          throw new ObjectError(
            "validation_failed",
            `${hits.length ? `More than one person here is called "${name}"` : `Nobody called "${name}" has written in this group since it was linked`}. The people who have: ${
              people
                .map((k) => k.name)
                .slice(0, 40)
                .join(", ") || "nobody yet"
            }`,
          );
        return hits[0]!;
      });
      this.sql.exec(`delete from guests`);
      for (const f of found)
        this.sql.exec(`insert or replace into guests (who, name) values (?, ?)`, f.who, f.name.slice(0, 200));
      audit(this.sql, actor, {
        action: "telegram.guests_set",
        entityType: "telegram_group",
        entityId: getMeta(this.sql, "chat_id") ?? "",
        // Never the names: only how many.
        after: { guests: found.length },
      });
      return { guests: this.guestNames() };
    });
  }

  /**
   * Someone changes a list on a page they opened inside Telegram. The same check as reading
   * it (Telegram is asked whether they are in the group now), and they must not be one of
   * the group's guests (rule 3): anyone else gets the same "no". Rows are
   * named by id, so two people's changes both land; `key` is the page's own name for this
   * change, and the same one sent again changes nothing. Undo takes back the newest change
   * still standing on that list.
   */
  async editPage(
    pageId: string,
    viewer: { tgId: string; name: string },
    input: { block: string; key: string; edit: ListEdit },
  ): Promise<PageSeen | "full" | null> {
    const home = this.home();
    if (home) return home.stub.editPage(pageId, viewer, input);
    if (!(await this.pageFor(pageId, viewer.tgId))) return null;
    if (!this.mayEdit(viewer.tgId)) return null;
    let found = true;
    let tooMany = false;
    this.ctx.storage.transactionSync(() => {
      const page = this.pageRow(pageId)!;
      const body = JSON.parse(page.body) as PageBody;
      const block = (body.blocks ?? []).find((b) => b.type === "list" && blockKey(b) === input.block);
      if (!block || block.type !== "list") return void (found = false);
      const seen = this.sql
        .exec(`select 1 from page_edit_keys where page_id = ? and key = ?`, pageId, input.key)
        .toArray().length;
      if (seen) return;
      const today = nowIso().slice(0, 10);
      const count = JSON.parse(getMeta(this.sql, "page_edits") ?? "{}") as { day?: string; n?: number };
      const soFar = count.day === today ? (count.n ?? 0) : 0;
      if (soFar >= EDITS_A_DAY) return void (tooMany = true);
      // Dealt with from here on, whatever comes of it: the same change sent again within a
      // day changes nothing, however many others came after it. Each counts for the day.
      const day = 24 * 60 * 60 * 1000;
      this.sql.exec(`delete from page_edit_keys where at < ?`, new Date(Date.now() - day).toISOString());
      this.sql.exec(
        `insert into page_edit_keys (page_id, key, at) values (?, ?, ?)`,
        pageId,
        input.key,
        nowIso(),
      );
      setMeta(this.sql, "page_edits", JSON.stringify({ day: today, n: soFar + 1 }));
      const edit = input.edit;
      let rows: ListRow[] | null;
      let undoing: string | null = null;
      if (edit.kind === "undo") {
        const last = this.sql
          .exec<{
            id: string;
            before: string;
          }>(
            `select id, before from page_changes where page_id = ? and block = ? and undone = 0
             order by n desc limit 1`,
            pageId,
            input.block,
          )
          .toArray()[0];
        if (!last) return;
        rows = JSON.parse(last.before) as ListRow[];
        undoing = last.id;
      } else rows = applyListEdit(block.rows, edit);
      if (!rows) return;
      const now = nowIso();
      const n = Number(getMeta(this.sql, "page_change_n") ?? "0") + 1;
      setMeta(this.sql, "page_change_n", String(n));
      this.sql.exec(
        `insert into page_changes (id, page_id, block, key, by, name, kind, before, undone, at, n)
         values (?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?)`,
        ulid(),
        pageId,
        input.block,
        input.key,
        viewer.tgId,
        viewer.name.slice(0, 200),
        edit.kind,
        JSON.stringify(block.rows),
        // An undo is kept for the record, and is not itself taken back.
        edit.kind === "undo" ? 1 : 0,
        now,
        n,
      );
      if (undoing) this.sql.exec(`update page_changes set undone = 1 where id = ?`, undoing);
      this.note(
        { id: viewer.tgId, name: viewer.name },
        "list",
        { pageId },
        { block: input.block, change: edit.kind, ...listDiff(block.rows, rows) },
      );
      this.tellList(pageId, body, input.block, { id: viewer.tgId, name: viewer.name }, block.rows);
      block.rows = rows;
      this.sql.exec(
        `update pages set body = ?, updated_at = ? where id = ?`,
        JSON.stringify(body),
        now,
        pageId,
      );
      this.sql.exec(
        `delete from page_changes where page_id = ?1 and id in (
           select id from page_changes where page_id = ?1 order by n desc limit -1 offset ?2)`,
        pageId,
        CHANGES_KEPT,
      );
      audit(
        this.sql,
        { userId: null, source: "link" },
        {
          action: "telegram.page_edit",
          entityType: "telegram_page",
          entityId: pageId,
          // Never the words: only the kind of change, and how many rows there are now.
          after: { kind: edit.kind, rows: rows.length },
        },
      );
    });
    if (tooMany) return "full";
    this.tellSoon();
    return found ? this.pageSeen(pageId, viewer.tgId) : null;
  }

  /** A page with what people marked on it, for someone who has the group linked. */
  async readPage(
    userId: string,
    pageId: string,
  ): Promise<{ page: PageSeen; guests: string[]; changes: PageChangeView[] }> {
    this.need(userId);
    const page = this.pageSeen(pageId, null, true);
    if (!page) throw new ObjectError("not_found", "No such page in this group");
    return { page, guests: this.guestNames(), changes: this.pageChanges(pageId) };
  }

  /**
   * Someone in the group marks something on a page they opened inside Telegram: picks an
   * option, or ticks a thing off. The same check as reading it (rule 3). `on` is how they want
   * it to be (not a flip), and `seq` their phone's own number for the change: sent again, or
   * arriving after a newer one of theirs, it changes nothing. Null is every kind of "no".
   */
  async markPage(
    pageId: string,
    viewer: { tgId: string; name: string },
    mark: { block: string; item: string; on: boolean; seq: number },
  ): Promise<PageSeen | null> {
    const home = this.home();
    if (home) return home.stub.markPage(pageId, viewer, mark);
    if (!(await this.pageFor(pageId, viewer.tgId))) return null;
    if (mark.block === LABEL_SLOT) return this.labelPage(pageId, viewer, mark);
    if (mark.block.startsWith(FACT_SLOT)) {
      if (!mark.on) return null;
      const went = this.setFact(pageId, viewer, mark.block.slice(FACT_SLOT.length), mark.item, mark.seq);
      if (went.how === "refused" || went.how === "not_one" || went.how === "bad") return null;
      this.tellSoon();
      return this.pageSeen(pageId, viewer.tgId);
    }
    if (mark.block === TIME_SLOT) return this.timePage(pageId, viewer, mark);
    if (mark.block === REMIND_SLOT) return this.remindPage(pageId, viewer, mark);
    if (mark.block.startsWith(TODO_SLOT)) return this.todoRemind(pageId, viewer, mark);
    if (mark.block.startsWith(WORK_SLOT)) return this.workPage(pageId, viewer, mark);
    const row = this.pageRow(pageId);
    const body = this.bodied(pageId, JSON.parse(row!.body) as PageBody);
    const block = (body.blocks ?? []).find((b) => blockKey(b) === mark.block);
    if (!block || !blockItems(block).includes(mark.item)) return null;
    const now = nowIso();
    const name = viewer.name.slice(0, 200);
    const set = (item: string, who: string, on: boolean) =>
      on
        ? this.sql.exec(
            `insert into page_marks (page_id, block, item, who, name, "on", by, seq, at)
             values (?1, ?2, ?3, ?4, ?5, 1, ?6, ?7, ?8)
             on conflict (page_id, block, item, who) do update set
               name = ?5, "on" = 1, by = ?6, seq = ?7, at = ?8`,
            pageId,
            mark.block,
            item,
            who,
            name,
            viewer.tgId,
            mark.seq,
            now,
          )
        : this.sql.exec(
            `update page_marks set name = ?5, "on" = 0, by = ?6, seq = ?7, at = ?8
             where page_id = ?1 and block = ?2 and item = ?3 and who = ?4`,
            pageId,
            mark.block,
            item,
            who,
            name,
            viewer.tgId,
            mark.seq,
            now,
          );
    // One pick each: the person's picks in such a block are one thing, changed in one order.
    const single = block.type === "choices" && !block.multiple;
    const slot = single ? "" : mark.item;
    this.ctx.storage.transactionSync(() => {
      // The newest change this person's phone has made here. Kept apart from the mark, so it
      // holds when the mark is not there yet (an "off" arriving before its "on") or was
      // changed since by someone else: an older or repeated change of theirs changes nothing.
      // What they did while the block took one pick each ('') still counts once it takes
      // several, so an old pick from then arriving late is known as old.
      const seen = this.sql
        .exec<{
          seq: number | null;
        }>(
          `select max(seq) as seq from page_mark_seen
           where page_id = ?1 and block = ?2 and who = ?4 and (item = ?3 or item = '')`,
          pageId,
          mark.block,
          slot,
          viewer.tgId,
        )
        .one().seq;
      if (seen !== null && seen >= mark.seq) return;
      this.sql.exec(
        `insert into page_mark_seen (page_id, block, item, who, seq) values (?1, ?2, ?3, ?4, ?5)
         on conflict (page_id, block, item, who) do update set seq = ?5`,
        pageId,
        mark.block,
        slot,
        viewer.tgId,
        mark.seq,
      );
      const mine = block.type === "checklist" ? "" : viewer.tgId;
      const standing = () =>
        this.sql
          .exec<{
            item: string;
          }>(
            `select item from page_marks where page_id = ? and block = ? and who = ? and "on" = 1 order by item`,
            pageId,
            mark.block,
            mine,
          )
          .toArray()
          .map((r) => r.item);
      const from = standing();
      if (block.type === "checklist") set(mark.item, "", mark.on);
      else {
        set(mark.item, viewer.tgId, mark.on);
        // Picking this lets go of their other one.
        if (mark.on && single)
          for (const other of block.options) if (other !== mark.item) set(other, viewer.tgId, false);
      }
      const to = standing();
      if (from.join("\n") !== to.join("\n")) {
        const by = { id: viewer.tgId, name: viewer.name };
        if (block.type === "checklist") {
          this.note(by, mark.on ? "tick" : "untick", { pageId }, { block: mark.block, item: mark.item });
          this.tell(
            pageId,
            body,
            by,
            `${viewer.name} ${mark.on ? "ticked" : "unticked"} "${mark.item}" (${block.heading})`,
          );
        } else if (block.type === "choices") {
          this.note(by, "pick", { pageId }, { block: mark.block, from, to });
          this.tell(
            pageId,
            body,
            by,
            to.length
              ? `${viewer.name} picked ${to.join(", ")} (${block.heading})`
              : `${viewer.name} took back their pick (${block.heading})`,
          );
        }
      }
      // Like a tap on a button under a message, a mark is not written to the audit log (which
      // never holds words): it is kept, with the words, in the group's own record of what
      // people did (`note`).
    });
    this.tellSoon();
    return this.pageSeen(pageId, viewer.tgId);
  }

  /**
   * Someone marks a row of a list for people as needing work, for themselves, or takes their
   * mark off (decision "What needs work, for the next time together"). Anyone who may change
   * the page; in the order their phone made the changes; kept in the group's record.
   */
  private workPage(
    pageId: string,
    viewer: { tgId: string; name: string },
    mark: { block: string; item: string; on: boolean; seq: number },
  ): PageSeen | null {
    if (!this.mayEdit(viewer.tgId)) return null;
    const key = mark.block.slice(WORK_SLOT.length);
    const page = this.pageRow(pageId)!;
    const body = JSON.parse(page.body) as PageBody;
    const block = (body.blocks ?? []).find((b) => b.type === "list" && blockKey(b) === key);
    if (block?.type !== "list" || !block.people?.length) return null;
    const row = block.rows.find((r) => r.id === mark.item && !("divider" in r));
    if (!row || "divider" in row) return null;
    this.ctx.storage.transactionSync(() => {
      const seen = this.sql
        .exec<{ seq: number | null }>(
          `select max(seq) as seq from page_mark_seen where page_id = ? and block = ? and item = ? and who = ?`,
          pageId,
          mark.block,
          mark.item,
          viewer.tgId,
        )
        .one().seq;
      if (seen !== null && seen >= mark.seq) return;
      this.sql.exec(
        `insert into page_mark_seen (page_id, block, item, who, seq) values (?1, ?2, ?3, ?4, ?5)
         on conflict (page_id, block, item, who) do update set seq = ?5`,
        pageId,
        mark.block,
        mark.item,
        viewer.tgId,
        mark.seq,
      );
      const was = this.sql
        .exec<{ on: number }>(
          `select "on" from page_marks where page_id = ? and block = ? and item = ? and who = ?`,
          pageId,
          mark.block,
          mark.item,
          viewer.tgId,
        )
        .toArray()[0];
      if (!!was?.on === mark.on) return;
      this.sql.exec(
        `insert into page_marks (page_id, block, item, who, name, "on", by, seq, at)
         values (?1, ?2, ?3, ?4, ?5, ?6, ?4, ?7, ?8)
         on conflict (page_id, block, item, who) do update set name = ?5, "on" = ?6, by = ?4, seq = ?7, at = ?8`,
        pageId,
        mark.block,
        mark.item,
        viewer.tgId,
        viewer.name.slice(0, 200),
        mark.on ? 1 : 0,
        mark.seq,
        nowIso(),
      );
      const by = { id: viewer.tgId, name: viewer.name };
      this.note(by, mark.on ? "tick" : "untick", { pageId }, { block: mark.block, item: row.title });
      this.tell(
        pageId,
        body,
        by,
        mark.on
          ? `${viewer.name} marked "${row.title}" as needing work (${block.heading})`
          : `${viewer.name} took their "needs work" off "${row.title}" (${block.heading})`,
      );
    });
    this.tellSoon();
    return this.pageSeen(pageId, viewer.tgId);
  }

  /**
   * Someone answers, from a page, one of the posts with choices under it: the same record a
   * tap on those buttons in the chat changes (`tap`), so the chat and the page always show the
   * same. `choice` is which choice it becomes (counted among the choices, as the page shows
   * them), or null to take it back. The same check as reading the page; the post must be one
   * the page shows (in its topic, or named by one of its dated things). `seq` grows with each
   * change this person's phone makes: an older or repeated one changes nothing.
   */
  async pagePick(
    pageId: string,
    viewer: { tgId: string; name: string },
    pick: { message: string; choice: number | null; seq: number },
  ): Promise<PageSeen | null> {
    const home = this.home();
    if (home) return home.stub.pagePick(pageId, viewer, pick);
    if (!(await this.pageFor(pageId, viewer.tgId))) return null;
    const page = this.pageRow(pageId)!;
    const body = JSON.parse(page.body) as PageBody;
    const named = (body.blocks ?? []).some(
      (b) => b.type === "events" && b.items.some((i) => i.poll === pick.message),
    );
    const post = this.sql
      .exec<{
        tg_id: number;
        topic: number | null;
        buttons: string | null;
        text: string;
      }>(`select tg_id, topic, buttons, text from messages where id = ?`, pick.message)
      .toArray()[0];
    if (!post?.buttons || (post.topic !== page.topic && !named)) return null;
    const choices = (JSON.parse(post.buttons) as ButtonInput[]).flatMap((b, i) => (b.url ? [] : [i]));
    const index = pick.choice === null ? null : choices[pick.choice];
    if (index === undefined) return null;
    const tgId = post.tg_id;
    const slot = `pick:${pick.message}`;
    const changed = this.ctx.storage.transactionSync(() => {
      const seen = this.sql
        .exec<{
          seq: number | null;
        }>(
          `select max(seq) as seq from page_mark_seen where page_id = ? and block = ? and item = '' and who = ?`,
          pageId,
          slot,
          viewer.tgId,
        )
        .one().seq;
      if (seen !== null && seen >= pick.seq) return false;
      this.sql.exec(
        `insert into page_mark_seen (page_id, block, item, who, seq) values (?1, ?2, '', ?3, ?4)
         on conflict (page_id, block, item, who) do update set seq = ?4`,
        pageId,
        slot,
        viewer.tgId,
        pick.seq,
      );
      this.settleOldTaps();
      const had = this.sql
        .exec<{
          choice: number | null;
          base: number | null;
        }>(`select choice, base from answers where tg_id = ? and from_id = ?`, tgId, viewer.tgId)
        .toArray()[0];
      // After every tap of theirs kept from the chat, and before any Telegram delivers later
      // (its numbers are whole and only grow): halfway to the next whole number each time.
      const last =
        this.sql
          .exec<{
            seq: number | null;
          }>(`select max(seq) as seq from taps where tg_id = ? and from_id = ?`, tgId, viewer.tgId)
          .one().seq ?? 0;
      const tapId = `page:${ulid()}`;
      const at = nowIso();
      this.sql.exec(
        `insert into taps (tap_id, tg_id, from_id, choice, seq, at) values (?, ?, ?, ?, ?, ?)`,
        tapId,
        tgId,
        viewer.tgId,
        asSet(index),
        last + (Math.floor(last) + 1 - last) / 2,
        at,
      );
      const now = this.played(tgId, viewer.tgId, had?.base ?? null);
      this.sql.exec(
        `insert into answers (tg_id, from_id, from_name, choice, tap_id, at) values (?, ?, ?, ?, ?, ?)
         on conflict (tg_id, from_id) do update set
           choice = excluded.choice, from_name = excluded.from_name, tap_id = excluded.tap_id, at = excluded.at`,
        tgId,
        viewer.tgId,
        viewer.name.slice(0, 200),
        now.choice,
        tapId,
        at,
      );
      if (now.choice === (had?.choice ?? null)) return false;
      this.sql.exec(`update messages set redraw = max(redraw, 1) where tg_id = ?`, tgId);
      const words = this.choiceWords(tgId);
      this.note(
        { id: viewer.tgId, name: viewer.name },
        "answer",
        { pageId, tgId },
        { from: words(had?.choice ?? null), to: words(now.choice), in: "page" },
      );
      const about = (post.text.split("\n")[0] ?? "").slice(0, 80);
      const to = words(now.choice);
      this.tell(
        pageId,
        body,
        { id: viewer.tgId, name: viewer.name },
        to === null
          ? `${viewer.name} took back their answer (${about})`
          : `${viewer.name} answered "${to}" (${about})`,
      );
      return true;
      // Like a tap in the chat, not written to the audit log: kept in the group's own record.
    });
    if (changed) {
      // The numbers under the post in the chat follow; should that never finish, the alarm does it.
      if ((await this.ctx.storage.getAlarm()) === null) await this.ctx.storage.setAlarm(Date.now() + 20_000);
      this.ctx.waitUntil(this.redraw(tgId).catch(() => {}));
      this.tellSoon();
    }
    return this.pageSeen(pageId, viewer.tgId);
  }

  /**
   * A person takes the group off their account. When nobody has it linked any more, the
   * kept messages go too (they were kept only for those people).
   */
  // ---- Answering when the bot is addressed (replies.ts). ----

  /** Wakes this object by then at the latest (an earlier wake already set is kept). */
  private async wakeBy(at: number): Promise<void> {
    const set = await this.ctx.storage.getAlarm();
    if (set === null || set > at) await this.ctx.storage.setAlarm(at);
  }

  private personas(): Persona[] {
    return JSON.parse(getMeta(this.sql, "personas") ?? "[]") as Persona[];
  }

  private personaNow(): Persona | null {
    const key = getMeta(this.sql, "persona");
    return key ? (this.personas().find((p) => personaKey(p.name) === key) ?? null) : null;
  }

  private repliesView(): TelegramRepliesView {
    return {
      replies: getMeta(this.sql, "reply_user") !== null,
      last: JSON.parse(getMeta(this.sql, "reply_last") ?? "null") as TelegramRepliesView["last"],
      persona: this.personaNow()?.name ?? null,
      personas: this.personas(),
    };
  }

  async repliesState(userId: string): Promise<TelegramRepliesView> {
    this.need(userId);
    return this.repliesView();
  }

  /**
   * Turns answering on or off, and picks the voice (null: plainly). The model's cost is this
   * person's, like any call the app makes for them.
   */
  async setReplies(
    actor: Actor,
    input: { on?: boolean; persona?: string | null },
    key: string | null,
  ): Promise<TelegramRepliesView> {
    const userId = actor.userId ?? "";
    return idempotent(this.ctx.storage, key, await hashOf({ replies: input }), () => {
      this.need(userId);
      if (input.persona !== undefined) this.usePersona(input.persona);
      if (input.on === true) setMeta(this.sql, "reply_user", userId);
      if (input.on === false) this.sql.exec(REPLY_OFF);
      audit(this.sql, actor, {
        action: "telegram.replies_set",
        entityType: "telegram_group",
        entityId: getMeta(this.sql, "chat_id") ?? "",
        // Never a voice's name or words: only that one is in use.
        after: { on: getMeta(this.sql, "reply_user") !== null, voice: getMeta(this.sql, "persona") !== null },
      });
      return this.repliesView();
    });
  }

  private usePersona(name: string | null) {
    if (name === null) return void this.sql.exec(`delete from _meta where key = 'persona'`);
    const hit = personaCalled(this.personas(), name);
    if (!hit)
      throw new ObjectError("not_found", "No such voice in this group", {
        voices: this.personas().map((p) => p.name),
      });
    setMeta(this.sql, "persona", personaKey(hit.name));
  }

  /** Adds a voice, or replaces the one with the same name; `style: null` takes it away. */
  async setPersona(
    actor: Actor,
    input: { name: string; style: string | null; emoji?: string | null; also?: string[] | null },
    key: string | null,
  ): Promise<TelegramRepliesView> {
    const userId = actor.userId ?? "";
    return idempotent(this.ctx.storage, key, await hashOf({ persona: input }), () => {
      this.need(userId);
      const k = personaKey(input.name);
      const rest = this.personas().filter((p) => personaKey(p.name) !== k);
      if (input.style === null) {
        if (rest.length === this.personas().length)
          throw new ObjectError("not_found", "No such voice in this group");
        if (getMeta(this.sql, "persona") === k) this.sql.exec(`delete from _meta where key = 'persona'`);
      } else if (rest.length >= PERSONAS_MAX)
        throw new ObjectError("conflict", `A group can have ${PERSONAS_MAX} voices. Remove one first.`);
      const also = [...new Map((input.also ?? []).map((a) => [personaKey(a), a.trim()])).entries()]
        .filter(([key]) => key && key !== k)
        .map(([, a]) => a);
      // No silent guessing later: a name can only ever mean one voice.
      const taken = rest.find((p) => [k, ...also.map(personaKey)].some((n) => personaKeys(p).includes(n)));
      if (input.style !== null && taken)
        throw new ObjectError("conflict", "Another voice already goes by one of these names", {
          voice: taken.name,
        });
      const next =
        input.style === null
          ? rest
          : [
              ...rest,
              {
                name: input.name.trim(),
                style: input.style,
                ...(input.emoji ? { emoji: input.emoji } : {}),
                ...(also.length ? { also } : {}),
              },
            ];
      setMeta(this.sql, "personas", JSON.stringify(next));
      audit(this.sql, actor, {
        action: input.style === null ? "telegram.persona_remove" : "telegram.persona_set",
        entityType: "telegram_group",
        entityId: getMeta(this.sql, "chat_id") ?? "",
        after: { voices: next.length },
      });
      return this.repliesView();
    });
  }

  /**
   * Who a voice picked in the group is logged for: anyone there may pick one (the owner's
   * choice, 2026-12-15), and it is the account answering is turned on by (or the first who
   * linked the group) that the change is kept under, never who in the group tapped.
   */
  private voiceActor(tgId: string | null): string | undefined {
    if (!tgId) return undefined;
    const owners = this.owners();
    const user = getMeta(this.sql, "reply_user");
    return user && owners.includes(user) ? user : owners[0];
  }

  /** A voice picked in the group: logged like the same change made from the app (who, and only whether a voice is in use). */
  private votedVoice(owner: string, had: boolean) {
    audit(
      this.sql,
      { userId: owner, source: "system" },
      {
        action: "telegram.persona_pick",
        entityType: "telegram_group",
        entityId: getMeta(this.sql, "chat_id") ?? "",
        before: { voice: had },
        after: { voice: getMeta(this.sql, "persona") !== null },
      },
    );
  }

  /**
   * "/persona name" in the group, from anyone there. Returns what the bot says back (`menu`:
   * with the voices as buttons, for "/persona" alone), or null (nobody linked it). In
   * `receive`'s transaction.
   */
  private personaCommand(m: IncomingMessage): { text: string; menu: boolean } | null {
    const owner = this.voiceActor(m.fromId);
    if (!owner) return null;
    const had = getMeta(this.sql, "persona") !== null;
    const names = this.personas().map((p) => p.name);
    const list = names.length ? `Voices: ${names.join(", ")}, or "plain".` : "No voices are set up yet.";
    const want = personaKey(m.persona ?? "");
    if (!want)
      return names.length
        ? { text: this.voicesText(), menu: true }
        : { text: `Answering plainly. ${list}`, menu: false };
    if (want === "plain" || want === "off") {
      this.usePersona(null);
      this.votedVoice(owner, had);
      return { text: "Answering plainly from now on.", menu: false };
    }
    const hit = personaCalled(this.personas(), want);
    if (!hit) return { text: `No voice called that. ${list}`, menu: false };
    this.usePersona(hit.name);
    this.votedVoice(owner, had);
    return { text: `Answering as ${hit.name} from now on.`, menu: false };
  }

  private voicesText(): string {
    const now = this.personaNow();
    return `Answering ${now ? `as ${now.name}` : "plainly"}. Pick the voice I answer in:`;
  }

  /** The voices as buttons ("v:<n>" in the list as it was drawn, "v:p" for plain), the one in use ticked. */
  private voicesKeyboard(names: string[]): Keyboard {
    const now = getMeta(this.sql, "persona");
    const tick = (on: boolean, text: string) => (on ? `✓ ${text}` : text);
    const buttons = [
      ...names.map((n, i) => ({ text: tick(personaKey(n) === now, n), callback_data: `v:${i}` })),
      { text: tick(now === null, "Plain"), callback_data: "v:p" },
    ];
    const rows: Keyboard = [];
    for (let i = 0; i < buttons.length; i += 2) rows.push(buttons.slice(i, i + 2));
    return rows;
  }

  /**
   * Posts the voices to pick from. The list is noted with the message, so a tap means the
   * voice that was under it then, and only the newest list is taken.
   */
  private async sayVoices(text: string, topic: number | null): Promise<void> {
    const chatId = getMeta(this.sql, "chat_id");
    const user = this.owners()[0];
    if (!chatId || !user || getMeta(this.sql, "left_at") !== null) return;
    const names = this.personas().map((p) => p.name);
    const linked = getMeta(this.sql, "linked_gen") ?? "0";
    const sent = await sendMessage(this.env, chatId, text, null, topic, this.voicesKeyboard(names));
    if ((getMeta(this.sql, "linked_gen") ?? "0") !== linked || getMeta(this.sql, "chat_id") !== chatId)
      return;
    const id = ulid();
    this.sql.exec(
      `insert into messages (id, tg_id, at, from_id, from_name, kind, text, by_user_id, topic)
       values (?, ?, ?, null, 'Bot', 'text', ?, ?, ?) on conflict (tg_id) do nothing`,
      id,
      sent.messageId,
      sent.at,
      text,
      user,
      topic,
    );
    setMeta(this.sql, "voices_menu", JSON.stringify({ tg: sent.messageId, names }));
    audit(
      this.sql,
      { userId: user, source: "system" },
      {
        action: "telegram.say",
        entityType: "telegram_message",
        entityId: id,
        after: { tg_id: sent.messageId, chars: text.length, reply_to: null, topic },
      },
    );
  }

  /**
   * A tap on one of the voices "/persona" listed, by anyone in the group: taken only from the
   * newest list. `tapId` is Telegram's own for the tap and `seq` its number for the delivery:
   * the same tap delivered again is answered as before, and a tap older than the last one
   * taken changes nothing, so neither undoes a newer pick. Returns the toast, and the list as
   * it now reads.
   */
  async voiceTap(
    chat: TelegramChat,
    messageId: number,
    fromId: string,
    data: string,
    tapId: string,
    seq: number,
  ): Promise<{ toast: string; redraw: boolean }> {
    const home = this.home();
    if (home) return home.stub.voiceTap(chat, messageId, fromId, data, tapId, seq);
    if (getMeta(this.sql, "chat_id") !== chat.id) return { toast: "", redraw: false };
    const done = this.ctx.storage.transactionSync(() => {
      const taps = JSON.parse(getMeta(this.sql, "voice_taps") ?? "[]") as { id: string; toast: string }[];
      const again = taps.find((t) => t.id === tapId);
      if (again) return { toast: again.toast, redraw: false };
      if (seq < Number(getMeta(this.sql, "voice_seq") ?? "0"))
        return {
          toast: `Answering ${this.personaNow() ? `as ${this.personaNow()!.name}` : "plainly"}.`,
          redraw: false,
        };
      const picked = this.pickVoice(messageId, fromId, data);
      if (picked.redraw) {
        setMeta(this.sql, "voice_seq", String(seq));
        // Owed until Telegram has it: should this drawing fail, the alarm draws it.
        // Owed for this pick (its update's number), so a drawing of an earlier pick that
        // finishes later never settles it.
        setMeta(this.sql, "voices_redraw", JSON.stringify({ gen: seq, tries: 0 }));
      }
      setMeta(
        this.sql,
        "voice_taps",
        JSON.stringify([{ id: tapId, toast: picked.toast }, ...taps].slice(0, 20)),
      );
      return picked;
    });
    // The drawing owed is the alarm's should this stop before it is drawn (it finds nothing
    // owed once the drawing went through).
    if (done.redraw) await this.wakeBy(Date.now() + 20_000);
    return done;
  }

  /** What a tap on the voices list picks (in `voiceTap`'s transaction). */
  private pickVoice(messageId: number, fromId: string, data: string): { toast: string; redraw: boolean } {
    const owner = this.voiceActor(fromId);
    if (!owner) return { toast: "", redraw: false };
    const shown = JSON.parse(getMeta(this.sql, "voices_menu") ?? "null") as {
      tg: number;
      names: string[];
    } | null;
    if (!shown || shown.tg !== messageId)
      return { toast: "This list is old. Send /persona for the voices now.", redraw: false };
    const had = getMeta(this.sql, "persona") !== null;
    const pick = /^v:(p|\d{1,3})$/.exec(data)?.[1];
    if (pick === undefined) return { toast: "", redraw: false };
    if (pick === "p") {
      if (had) {
        this.usePersona(null);
        this.votedVoice(owner, had);
      }
      return { toast: "Answering plainly from now on.", redraw: true };
    }
    const name = shown.names[Number(pick)];
    const hit = name === undefined ? null : personaCalled(this.personas(), name);
    if (!hit) return { toast: "That voice is gone. Send /persona for the voices now.", redraw: false };
    if (getMeta(this.sql, "persona") !== personaKey(hit.name)) {
      this.usePersona(hit.name);
      this.votedVoice(owner, had);
    }
    return { toast: `Answering as ${hit.name} from now on.`, redraw: true };
  }

  private voicesDrawing: Promise<unknown> = Promise.resolve();

  /**
   * Draws the voices list again after a pick (the tick moves). One drawing at a time, each
   * reading the voice in use when its turn comes, so a slow one never lands an older tick
   * over a newer pick. Telegram not reached or busy: tried again by the alarm (five times at
   * most); Telegram saying no (the message gone) ends it.
   */
  async redrawVoices(messageId: number): Promise<void> {
    const home = this.home();
    if (home) return home.stub.redrawVoices(messageId);
    const run = this.voicesDrawing.then(async () => {
      const chatId = getMeta(this.sql, "chat_id");
      const shown = JSON.parse(getMeta(this.sql, "voices_menu") ?? "null") as {
        tg: number;
        names: string[];
      } | null;
      const owedNow = () =>
        JSON.parse(getMeta(this.sql, "voices_redraw") ?? "null") as { gen: number; tries: number } | null;
      const owed = owedNow();
      if (!chatId || shown?.tg !== messageId) return;
      try {
        await editMessage(this.env, chatId, messageId, this.voicesText(), this.voicesKeyboard(shown.names));
        // Drawn as it stood when this began: only the pick owed then is settled.
        if (owed && owedNow()?.gen === owed.gen)
          this.sql.exec(`delete from _meta where key = 'voices_redraw'`);
      } catch {
        const now = owedNow();
        if (!now) return;
        if (now.tries + 1 >= 5) this.sql.exec(`delete from _meta where key = 'voices_redraw'`);
        else {
          setMeta(this.sql, "voices_redraw", JSON.stringify({ gen: now.gen, tries: now.tries + 1 }));
          await this.wakeBy(Date.now() + 30_000);
        }
      }
    });
    this.voicesDrawing = run.catch(() => undefined);
    await run;
  }

  /**
   * "/help" in the group: what can be sent here (the group's forms, by their titles), and that
   * the bot answers when it is addressed, if that is turned on. Anyone may ask; asked again
   * within a few seconds it stays quiet. In `receive`'s transaction.
   */
  private helpCommand(at: string): string | null {
    const last = getMeta(this.sql, "help_at");
    if (last !== null && Math.abs(Date.parse(at) - Date.parse(last)) < HELP_GAP_MS) return null;
    setMeta(this.sql, "help_at", at);
    return this.helpText();
  }

  private helpText(): string {
    const forms = this.formCommands();
    const lines = [
      ...forms.map(
        (f) => `/${f.command}: ${f.description}. I ask a few questions with buttons, then post it.`,
      ),
      ...(forms.some((f) => f.command === "app")
        ? []
        : ["/app: open this group's pages (the lists, plans and notes put up for it)."]),
      "/persona: pick the voice I answer in.",
      "/help: this list.",
    ];
    const user = getMeta(this.sql, "reply_user");
    // What the group's pages offer as they stand, from the one list of it (features.ts).
    const tail =
      user && this.owners().includes(user)
        ? ["", "To ask me something, write to me with @ and my name, or reply to one of my messages."]
        : [];
    const base = ["Here is what you can send here:", "", ...lines];
    // Only as many as fit in one message: a longer one is refused whole, and nobody gets help.
    const head = ["", "On this group's pages you can:"];
    let room = HELP_MAX - [...base, ...head, ...tail].join("\n").length;
    const can: string[] = [];
    for (const f of this.featuresNow().slice(0, HELP_FEATURES_MAX)) {
      const line = `- ${f.name}. ${f.how}`;
      if (line.length + 1 > room) break;
      can.push(line);
      room -= line.length + 1;
    }
    return [...base, ...(can.length ? [...head, ...can] : []), ...tail].join("\n");
  }

  /** What the group's pages offer now (features.ts), newest page first. */
  private featuresNow(): FeatureSeen[] {
    const rows = this.sql
      .exec<{
        id: string;
        title: string;
        body: string;
      }>(`select id, title, body from pages where deleted_at is null order by id desc limit 200`)
      .toArray();
    return featuresOf(
      rows.map((r) => ({ id: r.id, title: r.title, blocks: (JSON.parse(r.body) as PageBody).blocks ?? [] })),
    );
  }

  /**
   * The same for whoever linked the group (an assistant of theirs, to explain a thing or post
   * a tip): each thing the pages offer, how it is done, and a link that opens a page that has
   * it on the right view. Never a link put together by hand.
   */
  async features(
    userId: string,
    groupKey: string,
  ): Promise<{
    features: {
      id: string;
      name: string;
      how: string;
      picture: string;
      pages: { id: string; title: string; link: string }[];
    }[];
  }> {
    this.need(userId);
    const base = this.linkBase(groupKey);
    return {
      features: this.featuresNow().map((f) => ({
        id: f.id,
        name: f.name,
        how: f.how,
        picture: featurePicture(this.env.BASE_URL, f.id),
        pages: f.pages
          .slice(0, 5)
          .map((p) => ({ id: p.id, title: p.title, link: `${base}${p.id}${p.tab ? `_v${p.tab}` : ""}` })),
      })),
    };
  }

  /** What the bot says once a group was set up from another: that it is ready, and what can be sent. */
  async welcomeText(userId: string): Promise<string> {
    this.need(userId);
    return `Hello everyone. This group is ready.\n\n${this.helpText()}`;
  }

  /**
   * This group's setup, to copy into another group of the same person: its forms, its voices,
   * the voice in use and whether the bot answers. Nothing said here, and nothing a form made.
   */
  async setup(userId: string): Promise<TelegramSetup> {
    this.need(userId);
    return {
      forms: this.sql
        .exec<{
          command: string;
          spec: string;
        }>(`select command, spec from forms where deleted_at is null order by command`)
        .toArray()
        .map((r) => ({ command: r.command, spec: JSON.parse(r.spec) as FormSpec })),
      personas: this.personas(),
      persona: this.personaNow()?.name ?? null,
      replies: getMeta(this.sql, "reply_user") !== null,
    };
  }

  /**
   * Copies another group's setup in. A form here with the same command is replaced, a voice
   * here that already goes by one of a copied voice's names stays as it is, and nothing is
   * turned off: what does not fit (the group is full) is left out and counted. Once per key.
   */
  async applySetup(
    actor: Actor,
    input: TelegramSetup,
    key: string | null,
  ): Promise<{ forms: number; voices: number; left_out: number }> {
    const userId = actor.userId ?? "";
    // The key alone names the copy (one link): the other group may have changed by the time
    // the same link is delivered again, and the first copy then stands.
    return idempotent(this.ctx.storage, key, await hashOf({ setup: "once" }), () => {
      this.need(userId);
      const now = nowIso();
      let forms = 0;
      let leftOut = 0;
      for (const f of input.forms) {
        const spec = JSON.stringify(f.spec);
        const had = this.sql
          .exec<{ id: string }>(`select id from forms where command = ? and deleted_at is null`, f.command)
          .toArray()[0];
        const live = this.sql
          .exec<{ n: number }>(`select count(*) as n from forms where deleted_at is null`)
          .one().n;
        if (!had && live >= FORMS_MAX) {
          leftOut++;
          continue;
        }
        if (had) this.sql.exec(`update forms set spec = ?, updated_at = ? where id = ?`, spec, now, had.id);
        else
          this.sql.exec(
            `insert into forms (id, command, spec, by_user_id, created_at, updated_at) values (?, ?, ?, ?, ?, ?)`,
            ulid(),
            f.command,
            spec,
            userId,
            now,
            now,
          );
        forms++;
      }
      const voices = this.personas();
      let added = 0;
      for (const v of input.personas) {
        const names = personaKeys(v);
        if (voices.some((p) => personaKeys(p).some((n) => names.includes(n)))) continue;
        if (voices.length >= PERSONAS_MAX) {
          leftOut++;
          continue;
        }
        voices.push(v);
        added++;
      }
      if (added) setMeta(this.sql, "personas", JSON.stringify(voices));
      // The voice in use and answering are only ever turned on by a copy, and only where
      // this group has none of its own yet.
      if (input.persona && getMeta(this.sql, "persona") === null) {
        const hit = personaCalled(voices, input.persona);
        if (hit) setMeta(this.sql, "persona", personaKey(hit.name));
      }
      if (input.replies && getMeta(this.sql, "reply_user") === null) setMeta(this.sql, "reply_user", userId);
      audit(this.sql, actor, {
        action: "telegram.setup_apply",
        entityType: "telegram_group",
        entityId: getMeta(this.sql, "chat_id") ?? "",
        // Never the words: only how much was copied.
        after: { forms, voices: added, left_out: leftOut, replies: getMeta(this.sql, "reply_user") !== null },
      });
      return { forms, voices: added, left_out: leftOut };
    });
  }

  /** The group's form commands with what each is for (the form's title). */
  private formCommands(): { command: string; description: string }[] {
    return this.sql
      .exec<{ command: string; spec: string }>(
        `select command, spec from forms where deleted_at is null order by command`,
      )
      .toArray()
      .map((r) => ({
        command: r.command,
        description: (JSON.parse(r.spec) as FormSpec).title.slice(0, 256) || r.command,
      }));
  }

  /** Notes which Telegram account sent a person's link code (it approves their deletes in the private chat). */
  async noteLinker(userId: string, tgUserId: string): Promise<void> {
    const home = this.home();
    if (home) return home.stub.noteLinker(userId, tgUserId);
    if (!this.owners().includes(userId)) return;
    const mine = JSON.parse(getMeta(this.sql, "linker_tg") ?? "{}") as Record<string, string>;
    if (mine[userId] === tgUserId) return;
    // No await between these: the note and its line in the log are one step.
    setMeta(this.sql, "linker_tg", JSON.stringify({ ...mine, [userId]: tgUserId }));
    audit(
      this.sql,
      { userId, source: "system" },
      {
        action: "telegram.linker_set",
        entityType: "telegram_group",
        entityId: getMeta(this.sql, "chat_id") ?? "",
        // Whether an account was noted before, and that one is now: never which.
        before: { noted: userId in mine },
        after: { noted: true },
      },
    );
  }

  /** A line from the bot that nothing depends on (kept, so it reads back like any message). */
  private async sayPlain(
    text: string,
    topic: number | null,
    replyTo: number | null = null,
    more: { photo?: string; keyboard?: Keyboard } = {},
  ): Promise<boolean> {
    const chatId = getMeta(this.sql, "chat_id");
    const user = this.owners()[0];
    if (!chatId || !user || getMeta(this.sql, "left_at") !== null) return false;
    const linked = getMeta(this.sql, "linked_gen") ?? "0";
    const sent = await this.post(chatId, text, replyTo, topic, more.keyboard ?? null, more.photo);
    if ((getMeta(this.sql, "linked_gen") ?? "0") !== linked || getMeta(this.sql, "chat_id") !== chatId)
      return true;
    const id = ulid();
    const account = getMeta(this.sql, "reply_user") ?? user;
    this.sql.exec(
      `insert into messages (id, tg_id, at, from_id, from_name, kind, text, reply_to, by_user_id, topic)
       values (?, ?, ?, null, 'Bot', 'text', ?, ?, ?, ?) on conflict (tg_id) do nothing`,
      id,
      sent.messageId,
      sent.at,
      text.slice(0, TEXT_MAX),
      replyTo,
      account,
      topic,
    );
    audit(
      this.sql,
      // The app posted it by itself, for the account answering is turned on by.
      { userId: account, source: "system" },
      {
        action: "telegram.say",
        entityType: "telegram_message",
        entityId: id,
        // Never the words: that a message was posted, how long, and where.
        after: { tg_id: sent.messageId, chars: text.length, reply_to: replyTo, topic },
      },
    );
    return true;
  }

  /** When the replies of the last hour went out. */
  private repliesSent(now: number): number[] {
    return (JSON.parse(getMeta(this.sql, "reply_sent") ?? "[]") as number[]).filter(
      (t) => t > now - 3600_000,
    );
  }

  /** Room for another reply this hour: otherwise "typing…" would promise one that waits. */
  private replyRoom(): boolean {
    return this.repliesSent(Date.now()).length < REPLIES_PER_HOUR;
  }

  /**
   * "typing…" in the chat while the model writes: Telegram shows it for about five seconds, so
   * it is sent again every few seconds until the returned stop is called. Failures are ignored.
   */
  private keepTyping(chatId: string | null, topic: number | null): () => void {
    if (!chatId) return () => undefined;
    const send = () => void sendTyping(this.env, chatId, topic);
    send();
    const every = setInterval(send, TYPING_EVERY_MS);
    return () => clearInterval(every);
  }

  /** The parts of the chat where the bot answered lately, still listening. */
  private follows(now = Date.now()): ReplyFollow[] {
    return (JSON.parse(getMeta(this.sql, "reply_follow") ?? "[]") as ReplyFollow[]).filter(
      (f) => f.until > now && f.left > 0,
    );
  }

  /** After an answer in a part of the chat: its next few messages may be for the bot. */
  private followOpen(topic: number | null) {
    const rest = this.follows().filter((f) => f.topic !== topic);
    setMeta(
      this.sql,
      "reply_follow",
      JSON.stringify([...rest.slice(-9), { topic, until: Date.now() + FOLLOW_MS, left: FOLLOW_MESSAGES }]),
    );
  }

  /** One message in a part of the chat that may be for the bot: true while it listens there (and counts it). */
  private followTake(topic: number | null): boolean {
    const all = this.follows();
    const f = all.find((x) => x.topic === topic);
    if (!f) return false;
    f.left--;
    setMeta(this.sql, "reply_follow", JSON.stringify(all));
    return true;
  }

  /** Notes a message that addressed the bot; true when it is to be answered. In `receive`'s transaction. */
  private noteAddressed(tgId: number, topic: number | null, maybe = false): boolean {
    const user = getMeta(this.sql, "reply_user");
    if (!user || !this.owners().includes(user)) return false;
    const waiting = this.repliesWaiting();
    // Several within a few seconds get one answer (to the first, where it was said); each
    // topic has its own, answered there from what was said there. One that names the bot
    // makes the whole batch a question to it.
    const had = waiting.find((w) => w.topic === topic);
    if (had) {
      had.tgIds = [...had.tgIds, tgId].slice(0, 10);
      if (!maybe) delete had.maybe;
    } else if (waiting.length < REPLY_TOPICS_WAITING)
      waiting.push({ tgIds: [tgId], topic, ...(maybe ? { maybe: true } : {}) });
    else return false;
    setMeta(this.sql, "reply_pending", JSON.stringify(waiting));
    return true;
  }

  /** What is waiting for an answer, one batch per topic, oldest first. */
  private repliesWaiting(): ReplyPending[] {
    const raw = getMeta(this.sql, "reply_pending");
    return raw ? (JSON.parse(raw) as ReplyPending[]) : [];
  }

  /** What the answer is made from: only what this group's object holds. */
  private replyContext(p: ReplyPending, unsure = false): ReplyContext | null {
    const said = (tg: number) =>
      this.sql
        .exec<{
          from_name: string;
          text: string;
          kind: string;
        }>(`select from_name, text, kind from messages where tg_id = ?`, tg)
        .toArray()[0];
    const asked = p.tgIds.flatMap((tg) => {
      const m = said(tg);
      return m && m.text ? [{ from: m.from_name, text: m.text }] : [];
    });
    if (!asked.length) return null;
    const recent = this.sql
      .exec<{
        id: string;
        from_name: string;
        text: string;
      }>(
        `select id, from_name, text from messages where topic is ? and tg_id < ? and text <> ''
         order by tg_id desc limit 25`,
        p.topic,
        p.tgIds[0]!,
      )
      .toArray()
      .reverse();
    const pages = this.sql
      .exec<{
        id: string;
        title: string;
        body: string;
      }>(
        // The pages of the part of the chat the bot was addressed in come first, so they are
        // the last to be cut when there is much to hand over.
        `select id, title, body from pages where deleted_at is null
         order by (topic is ?) desc, updated_at desc limit 8`,
        p.topic,
      )
      .toArray();
    const entries = this.sql
      .exec<RunRow>(`select * from form_runs where state = 'done' order by id desc limit 12`)
      .toArray();
    const timezone = entries.length ? (JSON.parse(entries[0]!.spec) as FormSpec).timezone : "Asia/Kolkata";
    return {
      group: getMeta(this.sql, "title") ?? "",
      today: new Intl.DateTimeFormat("en-GB", {
        timeZone: timezone,
        weekday: "long",
        day: "numeric",
        month: "long",
        year: "numeric",
      }).format(new Date()),
      persona: this.personaNow(),
      kept: this.noteRows().map((n) => ({ text: n.text, from: n.name, on: n.at.slice(0, 10) })),
      answered: this.pageLive(p.topic, null)
        .polls.slice(0, 6)
        .map((a) => ({
          question: a.question,
          options: a.options.map((o) => ({ text: o.text, people: o.people })),
          waiting: a.waiting,
        })),
      pages: pages.map((r) => ({
        id: r.id,
        title: r.title,
        sections: plainSections(
          this.bodied(r.id, JSON.parse(r.body) as PageBody),
          this.pageMarks(r.id),
          false,
          this.placeRows(),
          (block) => this.ownRows(r.id, block),
          (block, seeds) => this.moneyKept(r.id, block, seeds),
        ),
      })),
      entries: entries.map((r) => {
        const spec = JSON.parse(r.spec) as FormSpec;
        const answers = JSON.parse(r.answers) as (string | null)[];
        return {
          title: spec.title,
          by: r.from_name,
          answers: spec.steps.map((s, i) => ({ label: s.label, value: answers[i] ?? null })),
        };
      }),
      recent: recent.map((m) => ({ id: m.id, from: m.from_name, text: m.text })),
      asked,
      ...(unsure ? { unsure: true } : {}),
    };
  }

  /**
   * What the bot may look up before it answers (`REPLY_TOOLS` in replies.ts): reading only,
   * from this group's own messages, pages and form entries. What the model asks for is taken
   * as plain values (an id, some words); anything else finds nothing.
   */
  private lookUp(name: string, given: unknown): string {
    const a = (given && typeof given === "object" ? given : {}) as Record<string, unknown>;
    const text = (v: unknown, max: number) => (typeof v === "string" ? v.trim().slice(0, max) : "");
    const cut = (m: { id: string; text: string }) =>
      m.text.length > SAID_MAX
        ? `${m.text.slice(0, SAID_MAX)} [cut: ${m.text.length - SAID_MAX} more characters, message ${m.id}]`
        : m.text;
    const entryTimezone = () => {
      const r = this.sql
        .exec<{ spec: string }>(`select spec from form_runs where state = 'done' order by id desc limit 1`)
        .toArray()[0];
      return r ? (JSON.parse(r.spec) as FormSpec).timezone : "Asia/Kolkata";
    };
    if (name === "find_messages") {
      const words = text(a.words, 100);
      const from = text(a.from, 60);
      const day = /^\d{4}-\d{2}-\d{2}$/.test(text(a.day, 10)) ? text(a.day, 10) : "";
      if (!words && !from && !day) return "Say what to look for: words, who said it, or the day.";
      const like = (s: string) => `%${s.replace(/[\\%_]/g, (c) => `\\${c}`)}%`;
      const zone = entryTimezone();
      const dayOf = (at: string) => new Intl.DateTimeFormat("en-CA", { timeZone: zone }).format(new Date(at));
      // The newest few thousand only: a search never reads the whole of a long chat.
      const hits = this.sql
        .exec<{
          id: string;
          at: string;
          from_name: string;
          text: string;
        }>(
          `select id, at, from_name, text from (
             select id, tg_id, at, from_name, text from messages order by tg_id desc limit 3000
           ) where text <> '' and text like ?1 escape '\\' and from_name like ?2 escape '\\'
           order by tg_id desc limit 400`,
          like(words),
          like(from),
        )
        .toArray()
        .filter((m) => !day || dayOf(m.at) === day)
        .slice(0, 15);
      return hits.length
        ? hits.map((m) => `[message ${m.id}] ${dayOf(m.at)}, ${m.from_name}: ${cut(m)}`).join("\n")
        : "Nothing found.";
    }
    if (name === "read_message") {
      const m = this.sql
        .exec<{
          at: string;
          from_name: string;
          text: string;
        }>(`select at, from_name, text from messages where id = ?`, text(a.id, 40))
        .toArray()[0];
      return m ? `${m.at.slice(0, 10)}, ${m.from_name}: ${m.text}` : "No such message in this group.";
    }
    if (name === "read_page") {
      const id = text(a.id, 40);
      const page = this.pageRow(id);
      if (!page) return "No such page in this group.";
      return [
        `Page: ${page.title}`,
        ...plainSections(
          this.bodied(id, JSON.parse(page.body) as PageBody),
          this.pageMarks(id),
          true,
          this.placeRows(),
          (block) => this.ownRows(id, block),
          (block, seeds) => this.moneyKept(id, block, seeds),
        ).flatMap((s) => [...(s.heading ? [`  ${s.heading}`] : []), ...s.items.map((i) => `  - ${i}`)]),
      ].join("\n");
    }
    if (name === "read_entries") {
      const skip =
        typeof a.skip === "number" && Number.isInteger(a.skip) && a.skip > 0 ? Math.min(a.skip, 5000) : 0;
      const rows = this.sql
        .exec<RunRow>(`select * from form_runs where state = 'done' order by id desc limit 20 offset ?`, skip)
        .toArray();
      return rows.length
        ? rows
            .map((r) => {
              const spec = JSON.parse(r.spec) as FormSpec;
              const answers = JSON.parse(r.answers) as (string | null)[];
              return `${spec.title} (from ${r.from_name}): ${spec.steps
                .map((s, i) => (answers[i] ? `${s.label}: ${answers[i]}` : ""))
                .filter(Boolean)
                .join("; ")}`;
            })
            .join("\n")
        : "No more entries.";
    }
    return "There is no such lookup.";
  }

  /**
   * Answers what is waiting, once: it is taken off the list before the model is asked, so a
   * model or a Telegram that doesn't answer never becomes two replies in front of the group.
   * The model may only look things up in this group (`lookUp`); what it says is posted as plain words.
   */
  private async replyNow(): Promise<void> {
    const [p, ...rest] = this.repliesWaiting();
    if (!p) return;
    const clear = () => this.sql.exec(`delete from _meta where key = 'reply_pending'`);
    const user = getMeta(this.sql, "reply_user");
    if (!user || !this.owners().includes(user) || getMeta(this.sql, "left_at") !== null) return void clear();
    const now = Date.now();
    const sent = this.repliesSent(now);
    const unsure = !!p.maybe;
    // Ones that may not be for the bot at all are asked about only so often an hour, and
    // never wait for room: by then they would be old news.
    const checked = (JSON.parse(getMeta(this.sql, "follow_checked") ?? "[]") as number[]).filter(
      (t) => t > now - 3600_000,
    );
    if (unsure && (sent.length >= REPLIES_PER_HOUR || checked.length >= FOLLOW_CHECKS_PER_HOUR)) {
      if (rest.length) setMeta(this.sql, "reply_pending", JSON.stringify(rest));
      else clear();
      if (rest.length) await this.wakeBy(Date.now() + 1000);
      return;
    }
    // Too many this hour: it waits until the oldest is an hour old.
    if (sent.length >= REPLIES_PER_HOUR) return this.wakeBy(sent[0]! + 3600_000 + 1000);
    // This one batch is taken; another topic's waits for the next look.
    if (rest.length) setMeta(this.sql, "reply_pending", JSON.stringify(rest));
    else clear();
    // An answer counts against the hour's; a look at one that may not be for the bot counts
    // apart, and as an answer only once it is answered.
    if (unsure) setMeta(this.sql, "follow_checked", JSON.stringify([...checked, now]));
    else setMeta(this.sql, "reply_sent", JSON.stringify([...sent, now]));
    const context = this.replyContext(p, unsure);
    // Taken off every account and linked again while the model thinks: what it was handed
    // has been erased, so its answer is never posted.
    const linked = getMeta(this.sql, "linked_gen") ?? "0";
    const chatId = getMeta(this.sql, "chat_id");
    /** Still the group, and the numbering of messages, the answer was made for. */
    const sameGroup = () =>
      (getMeta(this.sql, "linked_gen") ?? "0") === linked && getMeta(this.sql, "chat_id") === chatId;
    // Notes erased while the model thinks: what it kept may be the very thing that was erased
    // (it was handed the old notes), so its note is dropped. What it says is still posted.
    const erased = getMeta(this.sql, "notes_erased") ?? "0";
    let outcome = "nothing_asked";
    let why = "";
    /** Which model answered, and why the one asked first did not, if it did not (no words). */
    let model = "";
    let first = "";
    let stopTyping = () => undefined as void;
    try {
      if (!context) return;
      outcome = "no_model";
      if (!unsure) stopTyping = this.keepTyping(chatId, p.topic);
      const asked = await systemAsk(
        this.env,
        user,
        replyMessages(context),
        REPLY_MAX_OUTPUT,
        {
          tools: REPLY_TOOLS,
          max: LOOKUPS_MAX,
          // Read here, from what this group's object keeps: nothing else is in reach.
          // A change goes through the group's own rule, as the person who asked (`botAct`).
          run: async (name, args) =>
            lookedUp(
              (await this.botAct(
                name,
                args,
                p,
                () => getMeta(this.sql, "reply_user") === user && sameGroup(),
              )) ?? this.lookUp(name, args),
            ),
        },
        REPLY_MODEL,
      );
      stopTyping();
      const content = asked.content;
      why = content === null ? asked.why : "";
      model = asked.model ?? "";
      first = model === REPLY_MODEL ? "" : (asked.passed?.find((x) => x.model === REPLY_MODEL)?.why ?? "");
      if (isFake(this.env) && fakeReply.hold) {
        const hold = fakeReply.hold;
        fakeReply.hold = null;
        await hold;
      }
      // An answer that stopped at its limit, or runs too long, ends on its last whole sentence.
      const { say: text, note } = splitNote(wholeAnswer(content ?? "", !!asked.cut));
      // Turned off, or the group taken off, while the model was thinking: nothing is said or kept.
      if (getMeta(this.sql, "reply_user") !== user || !sameGroup()) return void (outcome = "turned_off");
      // No model could answer (a limit reached, a key refused): the person is told, rather
      // than left wondering whether the bot heard. A model choosing to say nothing stays quiet.
      if (content === null) {
        // One that may not have been for the bot gets no "can't answer" either.
        if (!unsure) await this.sayPlain(REPLY_DOWN, p.topic, p.tgIds[0]!).catch(() => undefined);
        return;
      }
      // Of ones that did not name it, the model says they were not for it, or that it can't
      // tell: then it asks the person, with two buttons only they can tap.
      const verdict = unsure ? followVerdict(text) : null;
      if (verdict === "skip") return void (outcome = "not_for_me");
      if (verdict === "ask") {
        outcome = "not_posted";
        if (await this.askIfForMe(p)) outcome = "asked_if_for_me";
        return;
      }
      if (note && (getMeta(this.sql, "notes_erased") ?? "0") === erased)
        this.keepNote(note, context.asked[0]!.from);
      if (!text) return void (outcome = "nothing_said");
      outcome = "not_posted";
      if (unsure) {
        const latest = this.repliesSent(Date.now());
        setMeta(this.sql, "reply_sent", JSON.stringify([...latest, Date.now()]));
        if (chatId) await sendTyping(this.env, chatId, p.topic);
      }
      await this.sayPlain(voiced(context.persona, text), p.topic, p.tgIds[0]!);
      outcome = "answered";
      // What is said next in that part of the chat may follow on from this answer.
      if (sameGroup()) this.followOpen(p.topic);
    } finally {
      stopTyping();
      // Only how it went, never a word of it.
      if (getMeta(this.sql, "reply_user") === user)
        setMeta(
          this.sql,
          "reply_last",
          JSON.stringify({
            at: nowIso(),
            outcome,
            ...(why ? { why } : {}),
            ...(model ? { model } : {}),
            ...(first ? { first_model: { id: REPLY_MODEL, why: first } } : {}),
          }),
        );
      if (getMeta(this.sql, "reply_pending")) await this.wakeBy(Date.now() + 1000);
    }
  }

  /**
   * What the bot can't do, handed over to whoever answering is turned on by: kept here, read
   * by their own assistant through `telegram_handovers`, and told to them as a notification
   * (decision "What the bot can't do goes to the main assistant"). Only so many a day.
   */
  private async botHandOver(a: Record<string, unknown>, asked: { tgIds: number[]; topic: number | null }) {
    const what = typeof a.what === "string" ? a.what.replace(/\s+/g, " ").trim().slice(0, HANDOVER_MAX) : "";
    if (!what) return "Not done: say in a line what they asked for.";
    const user = getMeta(this.sql, "reply_user");
    const first = this.sql
      .exec<{
        tg_id: number;
        from_id: string | null;
        from_name: string;
      }>(`select tg_id, from_id, from_name from messages where tg_id = ?`, asked.tgIds[0]!)
      .toArray()[0];
    if (!user || !first?.from_id) return "Not done: it is not known who asked.";
    const day = new Date(Date.now() - 86_400_000).toISOString();
    const today = this.sql
      .exec<{ n: number }>(`select count(*) as n from handovers where at > ?`, day)
      .toArray()[0]!.n;
    if (today >= HANDOVERS_A_DAY)
      return "Not done: enough has been handed over today. Tell them to ask the person who set the bot up themselves.";
    const open = this.sql
      .exec<{ id: string }>(
        `select id from handovers where state = 'open' and who = ? and lower(what) = lower(?)`,
        first.from_id,
        what,
      )
      .toArray()[0];
    if (open) return "Already handed over, and still waiting: say so, and nothing more.";
    const id = ulid();
    this.sql.exec(
      `insert into handovers (id, msg_tg, topic, who, name, what, at, state) values (?, ?, ?, ?, ?, ?, ?, 'open')`,
      id,
      first.tg_id,
      asked.topic,
      first.from_id,
      first.from_name.slice(0, 200),
      what,
      nowIso(),
    );
    audit(
      this.sql,
      { userId: user, source: "system" },
      {
        action: "telegram.hand_over",
        entityType: "telegram_handover",
        entityId: id,
        // Never the words: only that one was handed over, and where.
        after: { topic: asked.topic },
      },
    );
    const title = getMeta(this.sql, "title") ?? "your Telegram group";
    await notify(this.env, user, {
      kind: "telegram_handover",
      title: `${title}: a request for you`.slice(0, 120),
      body: `${first.from_name}: ${what}`.slice(0, 300),
    });
    return `Handed over: the person who set the bot up will find it with their own assistant. Tell ${first.from_name} that it was passed on and that you can't say when it will be done. Nothing else was done.`;
  }

  /** One handed-over request as listed, by its id. */
  private handoverView(id: string): TelegramHandoverView | null {
    const h = this.sql
      .exec<{
        id: string;
        topic: number | null;
        name: string;
        what: string;
        at: string;
        state: string;
        note: string;
        done_at: string | null;
      }>(`select id, topic, name, what, at, state, note, done_at from handovers where id = ?`, id)
      .toArray()[0];
    if (!h) return null;
    const topic =
      h.topic === null
        ? null
        : (this.sql.exec<{ name: string }>(`select name from topics where tg_id = ?`, h.topic).toArray()[0]
            ?.name ?? "");
    return {
      id: h.id,
      from: h.name,
      what: h.what,
      at: h.at,
      state: h.state as TelegramHandoverView["state"],
      topic,
      ...(h.note ? { note: h.note } : {}),
      ...(h.done_at ? { done_at: h.done_at } : {}),
    };
  }

  private handoverRows(all: boolean) {
    return this.sql
      .exec<{
        id: string;
        msg_tg: number | null;
        topic: number | null;
        name: string;
        what: string;
        at: string;
        state: string;
        note: string;
        done_at: string | null;
      }>(
        `select id, msg_tg, topic, name, what, at, state, note, done_at from handovers
         where state = 'open' or ?1 order by at desc limit 100`,
        all ? 1 : 0,
      )
      .toArray();
  }

  /** What the bot handed over, newest first: the open ones, or all of the last hundred. */
  async handovers(userId: string, all: boolean): Promise<{ handovers: TelegramHandoverView[] }> {
    this.need(userId);
    const topics = new Map(
      this.sql
        .exec<{ tg_id: number; name: string }>(`select tg_id, name from topics`)
        .toArray()
        .map((t) => [t.tg_id, t.name]),
    );
    return {
      handovers: this.handoverRows(all).map((h) => ({
        id: h.id,
        from: h.name,
        what: h.what,
        at: h.at,
        state: h.state as TelegramHandoverView["state"],
        topic: h.topic === null ? null : (topics.get(h.topic) ?? ""),
        ...(h.note ? { note: h.note } : {}),
        ...(h.done_at ? { done_at: h.done_at } : {}),
      })),
    };
  }

  /**
   * Closes a handed-over request: done, or not to be done. With `say`, the bot answers the
   * person in the chat, under what they asked.
   */
  async handoverDone(
    actor: Actor,
    input: { id: string; state: "done" | "dropped"; say?: string },
    key: string | null,
  ): Promise<{ handover: TelegramHandoverView; said: boolean }> {
    const userId = actor.userId ?? "";
    const row = idempotent(this.ctx.storage, key, await hashOf({ handover_done: input }), () => {
      this.need(userId);
      const had = this.sql
        .exec<{ msg_tg: number | null; topic: number | null; state: string }>(
          `select msg_tg, topic, state from handovers where id = ?`,
          input.id,
        )
        .toArray()[0];
      if (!had) throw new ObjectError("not_found", "No such request in this group");
      this.sql.exec(
        `update handovers set state = ?, note = ?, done_at = ? where id = ?`,
        input.state,
        (input.say ?? "").slice(0, 500),
        nowIso(),
        input.id,
      );
      audit(this.sql, actor, {
        action: "telegram.handover_done",
        entityType: "telegram_handover",
        entityId: input.id,
        before: { state: had.state },
        after: { state: input.state, said: !!input.say },
      });
      return had;
    });
    // The answer in the chat goes once, however often this is asked (claimed before it is posted).
    if (
      input.say &&
      this.sql.exec(`update handovers set said_at = ? where id = ? and said_at is null`, nowIso(), input.id)
        .rowsWritten === 1
    )
      // Not posted (Telegram said no, or the bot is no longer in the group): it may be asked again.
      if (!(await this.sayPlain(input.say, row.topic, row.msg_tg).catch(() => false)))
        this.sql.exec(`update handovers set said_at = null where id = ?`, input.id);
    const view = this.handoverView(input.id)!;
    // Whether an answer to it was posted in the chat (by this or an earlier close).
    const said = this.sql
      .exec<{ said_at: string | null }>(`select said_at from handovers where id = ?`, input.id)
      .toArray()[0]?.said_at;
    return { handover: view, said: !!said };
  }

  /**
   * "Was that for me?" under the first of the messages the model could not place, with Yes
   * and No that only its sender can tap (decision "The bot hears what follows its answer").
   * True when it was posted.
   */
  private async askIfForMe(p: ReplyPending): Promise<boolean> {
    const chatId = getMeta(this.sql, "chat_id");
    const first = this.sql
      .exec<{
        tg_id: number;
        from_id: string | null;
        from_name: string;
      }>(`select tg_id, from_id, from_name from messages where tg_id = ?`, p.tgIds[0]!)
      .toArray()[0];
    if (!chatId || !first?.from_id) return false;
    // All that this person said in the batch: a Yes answers the whole of it.
    const theirs = p.tgIds.filter(
      (tg) =>
        this.sql
          .exec<{ from_id: string | null }>(`select from_id from messages where tg_id = ?`, tg)
          .toArray()[0]?.from_id === first.from_id,
    );
    const name = first.from_name.split(" ")[0] || first.from_name;
    const text = `Was that for me, ${name}?`.slice(0, 200);
    const buttons: ButtonInput[] = [{ text: "Yes" }, { text: "No" }];
    const linked = getMeta(this.sql, "linked_gen") ?? "0";
    let sent;
    try {
      sent = await sendMessage(this.env, chatId, text, first.tg_id, p.topic, keyboardOf(buttons, new Map()));
    } catch {
      return false;
    }
    if ((getMeta(this.sql, "linked_gen") ?? "0") !== linked || getMeta(this.sql, "chat_id") !== chatId)
      return false;
    this.ctx.storage.transactionSync(() => {
      this.sql.exec(
        `insert into messages (id, tg_id, at, from_id, from_name, kind, text, reply_to, by_user_id, topic, buttons)
         values (?, ?, ?, null, 'Bot', 'text', ?, ?, ?, ?, ?) on conflict (tg_id) do nothing`,
        ulid(),
        sent.messageId,
        sent.at,
        text,
        first.tg_id,
        getMeta(this.sql, "reply_user") ?? this.owners()[0] ?? null,
        p.topic,
        JSON.stringify(buttons),
      );
      this.sql.exec(`delete from reply_checks where at < ?`, new Date(Date.now() - 86_400_000).toISOString());
      this.sql.exec(
        `insert into reply_checks (tg_id, msg_tg, topic, who, name, at, state, msgs)
         values (?, ?, ?, ?, ?, ?, 'open', ?) on conflict (tg_id) do nothing`,
        sent.messageId,
        first.tg_id,
        p.topic,
        first.from_id,
        first.from_name.slice(0, 200),
        nowIso(),
        JSON.stringify(theirs),
      );
    });
    return true;
  }

  /**
   * A tap on "Was that for me?": its sender's alone. Yes: what they said is answered as if
   * they had named the bot; No: nothing. Either way the question goes. Null: not such a message.
   */
  private async replyCheckTap(
    tgId: number,
    from: { id: string; name: string },
    data: string,
  ): Promise<{ toast: string; changed: boolean } | null> {
    const ask = this.sql
      .exec<{
        msg_tg: number;
        topic: number | null;
        who: string;
        name: string;
        at: string;
        state: string;
        msgs: string | null;
      }>(`select msg_tg, topic, who, name, at, state, msgs from reply_checks where tg_id = ?`, tgId)
      .toArray()[0];
    if (!ask) return null;
    const say = (toast: string) => ({ toast: toast.slice(0, 190), changed: false });
    if (ask.state !== "open") return say("This was already answered.");
    if (from.id !== ask.who) return say(`Only ${ask.name} can answer this.`);
    const yes = data === "c:0";
    if (!yes && data !== "c:1") return say("These buttons are no longer in use.");
    const late = Date.parse(ask.at) + REPLY_CHECK_MS < Date.now();
    this.sql.exec(
      `update reply_checks set state = ? where tg_id = ? and state = 'open'`,
      late ? "late" : yes ? "yes" : "no",
      tgId,
    );
    const msgs = ask.msgs ? (JSON.parse(ask.msgs) as number[]) : [ask.msg_tg];
    let answer = false;
    if (yes && !late)
      for (const tg of msgs.length ? msgs : [ask.msg_tg])
        answer = this.noteAddressed(tg, ask.topic) || answer;
    this.sql.exec(`update messages set buttons = null where tg_id = ?`, tgId);
    const chatId = getMeta(this.sql, "chat_id");
    if (chatId) {
      // The question has done its work: it goes, so the chat keeps only what matters.
      await deleteOne(this.env, chatId, tgId).catch(() => undefined);
      if (answer) {
        await sendTyping(this.env, chatId, ask.topic);
        await this.wakeBy(Date.now() + 500);
      }
    }
    return say(late ? "Too late to answer this one." : answer ? "Answering." : "Okay.");
  }

  // ---- The group's kept notes: short lines the bot's answers are handed, and may add to. ----

  private noteRows(): { id: string; text: string; by: string; name: string; at: string }[] {
    return this.sql
      .exec<{
        id: string;
        text: string;
        by: string;
        name: string;
        at: string;
      }>(`select id, text, by, name, at from notes order by id`)
      .toArray();
  }

  private notesView(): { notes: TelegramNoteView[] } {
    return {
      notes: this.noteRows().map((n) => ({
        id: n.id,
        text: n.text,
        from: n.name,
        by_bot: n.by === "bot",
        at: n.at,
      })),
    };
  }

  private putNote(text: string, by: string, name: string) {
    this.sql.exec(
      `insert into notes (id, text, by, name, at) values (?, ?, ?, ?, ?)`,
      ulid(),
      text.replace(/\s+/g, " ").trim(),
      by,
      name.slice(0, 200),
      nowIso(),
    );
    // Full: the oldest go.
    this.sql.exec(
      `delete from notes where id not in (select id from notes order by id desc limit ?)`,
      NOTES_MAX,
    );
  }

  /** The bot keeps a note while answering: only so many a day, and never the same words twice. */
  private keepNote(text: string, from: string) {
    const day = nowIso().slice(0, 10);
    const had = JSON.parse(getMeta(this.sql, "notes_day") ?? "{}") as { day?: string; n?: number };
    const n = had.day === day ? (had.n ?? 0) : 0;
    if (n >= NOTES_A_DAY) return;
    if (this.noteRows().some((r) => r.text.toLowerCase() === text.toLowerCase())) return;
    setMeta(this.sql, "notes_day", JSON.stringify({ day, n: n + 1 }));
    this.putNote(text, "bot", from);
    audit(
      this.sql,
      // The app kept it by itself, for the account answering is turned on by.
      { userId: getMeta(this.sql, "reply_user"), source: "system" },
      {
        action: "telegram.note_keep",
        entityType: "telegram_group",
        entityId: getMeta(this.sql, "chat_id") ?? "",
        // Never a note's words: only how many there are.
        after: { notes: this.noteRows().length },
      },
    );
  }

  async notes(userId: string): Promise<{ notes: TelegramNoteView[] }> {
    this.need(userId);
    return this.notesView();
  }

  async addNote(actor: Actor, input: { text: string }, key: string | null) {
    const userId = actor.userId ?? "";
    return idempotent(this.ctx.storage, key, await hashOf({ note_add: input }), () => {
      this.need(userId);
      this.putNote(input.text, userId, "the person who set the bot up");
      audit(this.sql, actor, {
        action: "telegram.note_add",
        entityType: "telegram_group",
        entityId: getMeta(this.sql, "chat_id") ?? "",
        // Never a note's words: only how many there are.
        after: { notes: this.noteRows().length },
      });
      return this.notesView();
    });
  }

  /** Erases one note, or all of them (`noteId` null). Erased, not hidden: there is nothing to bring back. */
  async removeNotes(actor: Actor, input: { noteId: string | null }, key: string | null) {
    const userId = actor.userId ?? "";
    return idempotent(this.ctx.storage, key, await hashOf({ note_remove: input }), () => {
      this.need(userId);
      if (input.noteId === null) this.sql.exec(`delete from notes`);
      else if (this.sql.exec(`delete from notes where id = ?`, input.noteId).rowsWritten === 0)
        throw new ObjectError("not_found", "No such note in this group");
      setMeta(this.sql, "notes_erased", String(Number(getMeta(this.sql, "notes_erased") ?? "0") + 1));
      audit(this.sql, actor, {
        action: input.noteId === null ? "telegram.notes_clear" : "telegram.note_remove",
        entityType: "telegram_group",
        entityId: getMeta(this.sql, "chat_id") ?? "",
        after: { notes: this.noteRows().length },
      });
      return this.notesView();
    });
  }

  // ---- Guided forms (forms.ts): forms are data; anyone in the group runs one. ----

  private formView(r: { id: string; command: string; spec: string; updated_at: string }): TelegramFormView {
    const spec = JSON.parse(r.spec) as FormSpec;
    return { id: r.id, command: r.command, ...spec, updated_at: r.updated_at };
  }

  /** Sets a form up, or replaces the one with the same command. Runs under way keep the form they started with. */
  async setForm(
    actor: Actor,
    input: { command: string; spec: FormSpec },
    key: string | null,
  ): Promise<TelegramFormView> {
    const userId = actor.userId ?? "";
    return idempotent(this.ctx.storage, key, await hashOf({ form_set: input }), () => {
      this.need(userId);
      const now = nowIso();
      const spec = JSON.stringify(input.spec);
      const had = this.sql
        .exec<{ id: string }>(`select id from forms where command = ? and deleted_at is null`, input.command)
        .toArray()[0];
      const live = this.sql
        .exec<{ n: number }>(`select count(*) as n from forms where deleted_at is null`)
        .one().n;
      if (!had && live >= FORMS_MAX)
        throw new ObjectError("conflict", `A group can have ${FORMS_MAX} forms. Remove one first.`);
      const id = had?.id ?? ulid();
      if (had) this.sql.exec(`update forms set spec = ?, updated_at = ? where id = ?`, spec, now, id);
      else
        this.sql.exec(
          `insert into forms (id, command, spec, by_user_id, created_at, updated_at) values (?, ?, ?, ?, ?, ?)`,
          id,
          input.command,
          spec,
          userId,
          now,
          now,
        );
      audit(this.sql, actor, {
        action: had ? "telegram.form_update" : "telegram.form_create",
        entityType: "telegram_form",
        entityId: id,
        // Never the words: only the shape.
        after: { steps: input.spec.steps.length, kinds: input.spec.steps.map((s) => s.kind) },
      });
      return this.formView({ id, command: input.command, spec, updated_at: now });
    });
  }

  private commandsQueue: Promise<unknown> = Promise.resolve();

  /**
   * Has Telegram suggest the group's form commands when someone there types "/". One at a
   * time, each reading the forms as they are when its turn comes, so the last word Telegram
   * gets is the newest. False when Telegram could not be told (the forms work all the same).
   */
  private showCommands(): Promise<boolean> {
    const run = this.commandsQueue.then(async () => {
      const chatId = getMeta(this.sql, "chat_id");
      if (!chatId) return false;
      // While someone has the group linked, "/app", "/persona" and "/help" are there too (unless
      // a form has the name).
      const forms = this.formCommands();
      const list =
        this.owners().length === 0
          ? []
          : [
              ...forms,
              ...(forms.some((f) => f.command === "app")
                ? []
                : [{ command: "app", description: "Open this group's pages" }]),
              { command: "persona", description: "Pick the voice the bot answers in" },
              ...(forms.some((f) => f.command === "help")
                ? []
                : [{ command: "help", description: "What you can send here" }]),
            ];
      try {
        await setCommands(this.env, chatId, list);
        return true;
      } catch (err) {
        if (err instanceof TelegramError) return false;
        throw err;
      }
    });
    this.commandsQueue = run.catch(() => undefined);
    return run;
  }

  /** After the group was linked: Telegram is told its commands ("/help" at least). */
  async syncCommands(): Promise<boolean> {
    const home = this.home();
    if (home) return home.stub.syncCommands();
    return this.showCommands();
  }

  /** After a form was set or removed: whether Telegram now suggests the group's commands. */
  async suggestCommands(userId: string): Promise<boolean> {
    this.need(userId);
    return this.showCommands();
  }

  async forms(userId: string): Promise<{ forms: TelegramFormView[] }> {
    this.need(userId);
    const rows = this.sql
      .exec<{
        id: string;
        command: string;
        spec: string;
        updated_at: string;
      }>(`select id, command, spec, updated_at from forms where deleted_at is null order by command`)
      .toArray();
    return { forms: rows.map((r) => this.formView(r)) };
  }

  async removeForm(actor: Actor, formId: string, key: string | null): Promise<{ removed: true }> {
    const userId = actor.userId ?? "";
    return idempotent(this.ctx.storage, key, await hashOf({ form_remove: formId }), () => {
      this.need(userId);
      const row = this.sql
        .exec(`select 1 from forms where id = ? and deleted_at is null`, formId)
        .toArray()[0];
      if (!row) throw new ObjectError("not_found", "No such form in this group");
      this.sql.exec(`update forms set deleted_at = ? where id = ?`, nowIso(), formId);
      audit(this.sql, actor, {
        action: "telegram.form_remove",
        entityType: "telegram_form",
        entityId: formId,
      });
      return { removed: true as const };
    });
  }

  /** What people have filled in, newest first. Their answers are their own words: data. */
  async formEntries(
    userId: string,
    o: { formId?: string; limit: number },
  ): Promise<{ entries: TelegramFormEntryView[] }> {
    this.need(userId);
    const rows = this.sql
      .exec<RunRow>(
        `select * from form_runs where (? is null or form_id = ?) order by id desc limit ?`,
        o.formId ?? null,
        o.formId ?? null,
        o.limit,
      )
      .toArray();
    const one = <T extends Record<string, SqlStorageValue>>(q: string, v: number | null) =>
      v === null ? null : ((this.sql.exec<T>(q, v).toArray()[0] as T | undefined) ?? null);
    return {
      entries: rows.map((r) => {
        const spec = JSON.parse(r.spec) as FormSpec;
        const answers = JSON.parse(r.answers) as (string | null)[];
        return {
          id: r.id,
          form_id: r.form_id,
          command: r.command,
          by: r.from_name,
          started_at: r.created_at,
          status:
            r.state === "done"
              ? "created"
              : r.state === "open" || r.state === "creating"
                ? "in_progress"
                : r.state === "cancelled"
                  ? "stopped"
                  : "failed",
          answers: spec.steps.map((s, i) => ({ label: s.label, value: answers[i] ?? null })),
          topic_id:
            one<{ id: string }>(`select id from topics where tg_id = ?`, r.made_topic ?? r.into_topic)?.id ??
            null,
          message_id:
            one<{ id: string }>(`select id from messages where tg_id = ?`, r.made_tg_id)?.id ?? null,
        };
      }),
    };
  }

  private runRow(id: string): RunRow | null {
    return this.sql.exec<RunRow>(`select * from form_runs where id = ?`, id).toArray()[0] ?? null;
  }

  private runOf(r: RunRow): FormRun {
    return {
      id: r.id,
      command: r.command,
      spec: JSON.parse(r.spec) as FormSpec,
      fromId: r.from_id,
      fromName: r.from_name,
      step: r.step,
      visit: r.visit,
      locked: r.made_topic !== null || r.made_text_tg_id !== null,
      menu: r.menu === 1,
      cal: r.cal,
      awaiting: r.awaiting === 1,
      options: JSON.parse(r.options) as string[],
      answers: JSON.parse(r.answers) as (string | null)[],
      state: r.state as FormRun["state"],
      note: r.note,
    };
  }

  /** Writes a run's next state; its message is drawn again afterwards. */
  private moveRun(id: string, set: Partial<Omit<RunRow, "id">>) {
    const cols = Object.keys(set);
    this.sql.exec(
      `update form_runs set ${cols.map((c) => `${c} = ?`).join(", ")}${cols.length ? ", " : ""}
         draw = max(draw, 1), rev = rev + 1, visit = visit + ?, updated_at = ? where id = ?`,
      ...(Object.values(set) as SqlStorageValue[]),
      // A new question, or the summary's other face: the buttons shown before are of the past.
      "step" in set || "menu" in set || "cal" in set ? 1 : 0,
      nowIso(),
      id,
    );
  }

  /** Takes the answer to the step being asked, and moves to the next one (or back to the summary). */
  private answerRun(r: RunRow, value: string | null, more: Partial<RunRow> = {}) {
    const spec = JSON.parse(r.spec) as FormSpec;
    const before = JSON.parse(r.answers) as (string | null)[];
    const given = [...before];
    given[r.step] = value;
    // An answer can change which later steps are asked: those no longer asked lose theirs.
    const answers = shownAnswers(spec, given);
    const n = spec.steps.length;
    const asked = (a: (string | null)[]) => spec.steps.map((_, i) => stepShown(spec, a, i)).join();
    // Changing one answer from the summary goes back to it, unless that brought new
    // questions: then those without an answer are asked first (`back` 2).
    const back = r.back === 0 ? 0 : r.back === 2 || asked(before) !== asked(answers) ? 2 : 1;
    const next = back === 1 ? n : nextStep(spec, answers, r.step, back === 2);
    const topicStep = spec.steps.findIndex((s) => s.kind === "topic");
    this.moveRun(r.id, {
      // The topic picked stands while its step has its answer.
      ...(topicStep >= 0 && answers[topicStep] === null ? { into_topic: null } : {}),
      ...more,
      answers: JSON.stringify(answers),
      ...this.atStep(spec, next),
      back: next === n ? 0 : back,
      note: "",
    });
    this.topicFromWhere(r.id);
  }

  /**
   * A topic step reached with no answer yet, in a run started inside one of the topics it
   * offers: that topic is the answer, and the next step is asked. Changing the answer from
   * the summary is still possible. In a transaction.
   */
  private topicFromWhere(id: string) {
    const r = this.runRow(id);
    if (!r || r.state !== "open" || r.topic === null || r.back === 1 || r.menu === 1) return;
    const spec = JSON.parse(r.spec) as FormSpec;
    if (spec.steps[r.step]?.kind !== "topic" || (JSON.parse(r.answers) as (string | null)[])[r.step]) return;
    const at = (JSON.parse(r.option_topics) as number[]).indexOf(r.topic);
    const name = (JSON.parse(r.options) as string[])[at];
    if (at < 0 || name === undefined) return;
    this.answerRun(r, name, { into_topic: r.topic });
  }

  /**
   * The open topics this group's forms made, newest first, that a topic step offers. Every
   * kept run is looked at (there are at most RUNS_KEPT): the ones it is for may be old ones.
   */
  private topicOptions(spec: FormSpec, step: FormStep): { name: string; topic: number }[] {
    const rows = this.sql
      .exec<{ spec: string; answers: string; topic: number; name: string }>(
        `select r.spec, r.answers, r.made_topic as topic, t.name from form_runs r
           join topics t on t.tg_id = r.made_topic
          where r.state = 'done' and r.made_topic is not null and t.closed = 0
          order by r.id desc`,
      )
      .toArray();
    const out: { name: string; topic: number }[] = [];
    for (const row of rows) {
      if (out.length >= TOPIC_OPTIONS) break;
      if (step.of && !answerIs(JSON.parse(row.spec) as FormSpec, JSON.parse(row.answers), step.of)) continue;
      out.push({ name: row.name, topic: row.topic });
    }
    return out;
  }

  /** The newest message kept: a typed answer must be newer than the question it answers. */
  private newestSeen(): number {
    return this.sql.exec<{ n: number }>(`select coalesce(max(tg_id), 0) as n from messages`).one().n;
  }

  private atStep(spec: FormSpec, step: number): Partial<RunRow> {
    const typed = step < spec.steps.length && typedOnly(spec, step);
    const at = spec.steps[step];
    const topics = at?.kind === "topic" ? this.topicOptions(spec, at) : [];
    return {
      step,
      menu: 0,
      cal: "",
      ...(typed ? { last_msg: this.newestSeen() } : {}),
      awaiting: typed ? 1 : 0,
      options: JSON.stringify(
        at?.kind === "topic" ? topics.map((t) => t.name.slice(0, 60)) : optionsOf(spec, step, new Date()),
      ),
      option_topics: JSON.stringify(topics.map((t) => t.topic)),
    };
  }

  private runIsStale = (r: RunRow) => Date.parse(r.updated_at) < Date.now() - RUN_TTL_MS;

  /** Someone sent a form's command: a run starts for them (their earlier one stops). In `receive`'s transaction. */
  private formStart(m: IncomingMessage): { start: string | null; draw: string[] } {
    const none = { start: null, draw: [] };
    const form = this.sql
      .exec<{
        id: string;
        command: string;
        spec: string;
      }>(
        `select id, command, spec from forms where command = ? and deleted_at is null`,
        m.command!.toLowerCase(),
      )
      .toArray()[0];
    if (!form || !m.fromId) return none;
    // The same message delivered again starts nothing new; nor does a command from before
    // the one this person's latest run started with, arriving late.
    const latest = this.sql
      .exec<{ at: number | null }>(`select max(start_tg_id) as at from form_runs where from_id = ?`, m.fromId)
      .one().at;
    if (latest !== null && m.tgId <= latest) return none;
    const open = this.sql
      .exec<{ id: string }>(`select id from form_runs where from_id = ? and state = 'open'`, m.fromId)
      .toArray()
      .map((r) => r.id);
    for (const id of open) this.moveRun(id, { state: "cancelled", awaiting: 0 });
    const spec = JSON.parse(form.spec) as FormSpec;
    const id = ulid();
    const now = nowIso();
    const at = this.atStep(spec, 0);
    this.sql.exec(
      `insert into form_runs (id, form_id, command, spec, from_id, from_name, start_tg_id, topic, step,
         awaiting, options, option_topics, answers, created_at, updated_at)
       values (?, ?, ?, ?, ?, ?, ?, ?, 0, ?, ?, ?, ?, ?, ?)`,
      id,
      form.id,
      form.command,
      form.spec,
      m.fromId,
      m.fromName.slice(0, 60),
      m.tgId,
      m.topic ?? null,
      at.awaiting!,
      at.options!,
      at.option_topics!,
      JSON.stringify(spec.steps.map(() => null)),
      now,
      now,
    );
    this.topicFromWhere(id);
    // Only so many are kept: the oldest go, and ones that came to nothing go after a week.
    this.sql.exec(
      `delete from form_runs where id in (select id from form_runs order by id desc limit -1 offset ?)`,
      RUNS_KEPT,
    );
    this.sql.exec(
      `delete from form_runs where state in ('cancelled', 'failed') and updated_at < ?`,
      new Date(Date.now() - 7 * 24 * 3600_000).toISOString(),
    );
    return { start: id, draw: open };
  }

  /** A typed line from someone whose run is waiting for one is their answer. In `receive`'s transaction. */
  private formTyped(m: IncomingMessage): string | null {
    if (m.kind !== "text" || !m.fromId) return null;
    const r = this.sql
      .exec<RunRow>(
        `select * from form_runs where from_id = ? and state = 'open' and awaiting = 1 order by id desc limit 1`,
        m.fromId,
      )
      .toArray()[0];
    if (!r || r.tg_id === null || this.runIsStale(r)) return null;
    // The question as it now stands isn't on their screen yet: a line written meanwhile isn't its answer.
    if (r.draw > 0) return null;
    // Only what was written after the question, where it was asked, and never the same line twice.
    if (m.tgId <= r.tg_id || m.tgId <= r.last_msg || (m.topic ?? null) !== r.topic) return null;
    const value = m.text.trim().slice(0, ANSWER_MAX);
    if (!value || value.startsWith("/")) return null;
    this.answerRun(r, value, { last_msg: m.tgId });
    return r.id;
  }

  /** After `receive` has kept a message: a new run's message is posted, and changed runs are drawn. */
  private async formAfter(after: { start: string | null; draw: string[] }): Promise<void> {
    for (const id of after.draw) await this.formContinue(id);
    const r = after.start ? this.runRow(after.start) : null;
    if (!r || r.tg_id !== null || r.state !== "open") return;
    const chatId = getMeta(this.sql, "chat_id");
    const fail = () => this.sql.exec(`update form_runs set state = 'failed', draw = 0 where id = ?`, r.id);
    if (!chatId || getMeta(this.sql, "left_at") !== null) return void fail();
    const drawn = drawRun(this.runOf(r));
    try {
      const sent = await sendMessage(this.env, chatId, drawn.text, r.start_tg_id, r.topic, drawn.keyboard);
      this.sql.exec(`update form_runs set tg_id = ? where id = ?`, sent.messageId, r.id);
      // Stopped meanwhile (they started another): its message says so.
      if ((this.runRow(r.id)?.rev ?? r.rev) !== r.rev) await this.formContinue(r.id);
      else this.sql.exec(`update form_runs set draw = 0 where id = ? and rev = ?`, r.id, r.rev);
    } catch {
      // Not posted (or nobody can tell): the person sends the command again.
      fail();
    }
  }

  /**
   * A tap on one of a run's buttons. Only the person who started the run answers it; a tap on
   * a step already answered (a second tap, a late one) changes nothing. Returns the few words
   * the person sees, and the run to carry on with once they have been told.
   */
  async formTap(
    chat: TelegramChat,
    tgId: number,
    from: { id: string; name: string },
    data: string,
  ): Promise<{ toast: string; run: string | null }> {
    const home = this.home();
    if (home) return home.stub.formTap(chat, tgId, from, data);
    const gone = { toast: "These buttons are no longer in use.", run: null };
    const tap = readFormTap(data);
    if (!tap || !this.owners().length || getMeta(this.sql, "moved_from") === chat.id) return gone;
    const done = this.ctx.storage.transactionSync((): { toast: string; run: string | null } => {
      const r = this.runRow(tap.runId);
      if (!r || r.tg_id !== tgId) return gone;
      if (from.id !== r.from_id)
        return {
          toast: `This one is ${r.from_name}'s. Send /${r.command} to start your own.`.slice(0, 190),
          run: null,
        };
      if (r.state === "creating") return { toast: "On it…", run: r.id };
      if (r.state === "done") return { toast: "Already done.", run: null };
      if (r.state !== "open") return gone;
      if (this.runIsStale(r)) {
        this.moveRun(r.id, { state: "cancelled", awaiting: 0 });
        return { toast: `This timed out. Send /${r.command} to start again.`, run: r.id };
      }
      const spec = JSON.parse(r.spec) as FormSpec;
      const n = spec.steps.length;
      const stale = { toast: "That one is already answered.", run: null };
      if (tap.visit !== r.visit) return stale;
      const { action } = tap;
      const index = /^[ce](\d{1,2})$/.exec(action)?.[1];
      if (action === "x") {
        this.moveRun(r.id, { state: "cancelled", awaiting: 0 });
        return { toast: "Stopped.", run: r.id };
      }
      if (r.step < n) {
        const step = spec.steps[r.step]!;
        const options = JSON.parse(r.options) as string[];
        if (action === "k" && (step.optional || step.kind === "topic")) this.answerRun(r, null);
        else if (action === "o" && step.other && r.awaiting === 0)
          this.moveRun(r.id, { awaiting: 1, last_msg: this.newestSeen() });
        else if (
          action.startsWith("c") &&
          index !== undefined &&
          r.awaiting === 0 &&
          options[Number(index)]
        ) {
          const into = (JSON.parse(r.option_topics) as number[])[Number(index)];
          if (step.kind === "topic" && into === undefined) return stale;
          this.answerRun(r, options[Number(index)]!, step.kind === "topic" ? { into_topic: into } : {});
        } else if (step.kind === "time" && action === "dd" && r.awaiting === 0) {
          // No time left on the day picked: back to that day's question, then on from there.
          const day = dayStep(spec, JSON.parse(r.answers) as (string | null)[], r.step);
          if (day === null) return stale;
          this.moveRun(r.id, { ...this.atStep(spec, day), back: 0, note: "" });
        } else if ((step.kind === "duration" || step.kind === "time") && r.awaiting === 0) {
          // Hours first, then the rest: the hour picked is remembered until the answer is whole.
          const arg = action.slice(1);
          const hour = action.startsWith("h") && !r.cal ? hourPicked(step, arg) : null;
          const whole =
            action.startsWith(step.kind === "duration" ? "u" : "t") && r.cal
              ? clockAnswer(
                  step,
                  r.cal,
                  arg,
                  timeFloor(spec, JSON.parse(r.answers) as (string | null)[], r.step, new Date()),
                )
              : null;
          if (hour) this.moveRun(r.id, { cal: hour });
          else if (action === "q" && r.cal) this.moveRun(r.id, { cal: "" });
          else if (whole) this.answerRun(r, whole);
          else return stale;
        } else if (step.kind === "date" && r.awaiting === 0) {
          // The calendar: opened, moved by a month, a day picked, or closed again.
          const today = todayIn(spec.timezone, new Date());
          const arg = action.slice(1);
          if (action === "n") return { toast: "", run: null };
          if (action === "p" && !r.cal)
            this.moveRun(r.id, { cal: `${today.y}-${String(today.m).padStart(2, "0")}` });
          else if (action === "q" && r.cal) this.moveRun(r.id, { cal: "" });
          else if (action.startsWith("m") && r.cal && calendarMonth(arg, today)) {
            const to = `${arg.slice(0, 4)}-${arg.slice(4)}`;
            // "Today" on this month already: nothing to draw again.
            if (to === r.cal) return { toast: "This is the month shown.", run: null };
            this.moveRun(r.id, { cal: to });
          } else if (action.startsWith("d") && r.cal && calendarDay(arg, today))
            this.answerRun(r, calendarDay(arg, today));
          else return stale;
        } else return stale;
        return { toast: "", run: r.id };
      }
      if (r.menu === 1) {
        if (action === "b") this.moveRun(r.id, { menu: 0 });
        else if (
          action.startsWith("e") &&
          index !== undefined &&
          Number(index) < n &&
          stepShown(spec, JSON.parse(r.answers) as (string | null)[], Number(index))
        )
          this.moveRun(r.id, { ...this.atStep(spec, Number(index)), back: 1 });
        else return stale;
        return { toast: "", run: r.id };
      }
      // Once its topic is made, the answers that named it stand.
      // Nothing changes once part of it is made (its topic, or its words when a poll follows).
      if (action === "ed" && r.made_topic === null && r.made_text_tg_id === null) {
        this.moveRun(r.id, { menu: 1, note: "" });
        return { toast: "", run: r.id };
      }
      if (action !== "ok") return stale;
      // A time picked for today that has gone by meanwhile: picked again, never made. Once part
      // of it is out (its words posted, its poll refused), the answers stand: the rest follows them.
      const past =
        r.made_topic === null && r.made_text_tg_id === null
          ? pastTime(spec, JSON.parse(r.answers) as (string | null)[], new Date())
          : null;
      if (past !== null) {
        this.moveRun(r.id, {
          ...this.atStep(spec, past),
          back: 1,
          note: "That time has passed. Pick another.",
        });
        return { toast: "That time has passed.", run: r.id };
      }
      // Counted apart from the kept runs: those are let go of as new ones start, the day's count is not.
      // A run counts once, however often Telegram says no and it is tried again.
      const day = Date.now() - 24 * 3600_000;
      const made = (
        JSON.parse(getMeta(this.sql, "form_creates") ?? "[]") as { t: number; r: string }[]
      ).filter((c) => c.t > day);
      if (!made.some((c) => c.r === r.id)) {
        if (made.length >= CREATES_A_DAY)
          return { toast: "That's enough for one day. Try again tomorrow.", run: null };
        setMeta(this.sql, "form_creates", JSON.stringify([...made, { t: Date.now(), r: r.id }]));
      }
      this.moveRun(r.id, { state: "creating", note: "" });
      return { toast: "On it…", run: r.id };
    });
    // Should the carrying on never be asked for, the alarm does it.
    if (done.run && (await this.ctx.storage.getAlarm()) === null)
      await this.ctx.storage.setAlarm(Date.now() + 20_000);
    return done;
  }

  private formWork = new Map<string, Promise<void>>();

  /** Carries a run on: makes what a filled-in form makes, and draws its message as it now stands. One at a time per run. */
  async formContinue(runId: string): Promise<void> {
    const home = this.home();
    if (home) return home.stub.formContinue(runId);
    const mine = (this.formWork.get(runId) ?? Promise.resolve()).then(async () => {
      if (this.runRow(runId)?.state === "creating") await this.createNow(runId);
      await this.drawRunNow(runId);
    });
    this.formWork.set(runId, mine);
    try {
      await mine;
    } finally {
      if (this.formWork.get(runId) === mine) this.formWork.delete(runId);
    }
  }

  private async drawRunNow(id: string): Promise<void> {
    const chatId = getMeta(this.sql, "chat_id");
    try {
      for (let i = 0; i < 3; i++) {
        const r = this.runRow(id);
        if (!r || r.draw === 0) return;
        if (r.tg_id === null || !chatId)
          return void this.sql.exec(`update form_runs set draw = 0 where id = ?`, id);
        const drawn = drawRun(this.runOf(r));
        const shown = await editMessage(this.env, chatId, r.tg_id, drawn.text, drawn.keyboard);
        if (!shown) {
          // Telegram won't show it (the message was deleted, or the bot may not write there):
          // a run still asking ends here, so nothing typed next answers a question nobody sees.
          return void this.sql.exec(
            `update form_runs set draw = 0, awaiting = case when state = 'open' then 0 else awaiting end,
               note = case when state = 'open' then ? else note end,
               state = case when state = 'open' then 'failed' else state end, updated_at = ?
             where id = ? and rev = ?`,
            `Its message could no longer be changed, so this stopped. Send /${this.runOf(r).command} again.`,
            nowIso(),
            id,
            r.rev,
          );
        }
        // Changed while Telegram was taking it: drawn once more, as it stands now.
        this.sql.exec(`update form_runs set draw = 0 where id = ? and rev = ?`, id, r.rev);
      }
    } catch {
      const r = this.runRow(id);
      if (r && r.draw >= REDRAW_TRIES && r.state === "open") {
        // Given up on showing a question: the run ends there (and its message is tried a
        // while longer, to say so). Left open, a line typed next would be kept as the answer
        // to a question nobody saw.
        const run = this.runOf(r);
        this.moveRun(id, {
          state: "failed",
          awaiting: 0,
          note: `Telegram couldn't be reached, so this stopped. Send /${run.command} again.`,
        });
      } else
        this.sql.exec(
          `update form_runs set draw = case when draw >= ? then 0 else draw + 1 end where id = ?`,
          REDRAW_TRIES,
          id,
        );
    }
    if ((this.runRow(id)?.draw ?? 0) > 0) await this.ctx.storage.setAlarm(Date.now() + 30_000);
  }

  /** The people who have written in the group lately, to name under a new post; never the one who made it. */
  private mentionLine(start: number, except: string): { text: string; mentions: Mention[] } {
    const people = this.sql
      .exec<{
        from_id: string;
        from_name: string;
      }>(
        `select from_id, from_name, max(tg_id) as last from messages where from_id is not null and by_user_id is null
          group by from_id order by last desc limit ?`,
        MENTIONS_MAX,
      )
      .toArray()
      .filter((p) => /^\d+$/.test(p.from_id) && p.from_id !== except);
    let text = "";
    const mentions: Mention[] = [];
    for (const p of people) {
      const name = p.from_name.slice(0, 40) || "Someone";
      if (text) text += ", ";
      mentions.push({ offset: start + text.length, length: name.length, userId: p.from_id });
      text += name;
    }
    return { text, mentions };
  }

  /**
   * Makes what a filled-in form makes: a topic (when the form asks for one), then the post.
   * Each is asked of Telegram once: before asking, the run says so (`stage`); found still
   * saying so later (this object stopped mid-way, or Telegram never answered), nobody can
   * tell whether it was made, and it is not made a second time.
   */
  private async createNow(id: string): Promise<void> {
    const r0 = this.runRow(id);
    if (!r0 || r0.state !== "creating") return;
    const run = this.runOf(r0);
    const unknown = () =>
      this.moveRun(id, {
        state: "failed",
        stage: "",
        note: `Telegram didn't answer, so this may or may not have been made. Look in the group before sending /${run.command} again.`,
      });
    if (r0.stage !== "") return unknown();
    const chatId = getMeta(this.sql, "chat_id");
    const linked = getMeta(this.sql, "linked_gen") ?? "0";
    const stillHere = () =>
      (getMeta(this.sql, "linked_gen") ?? "0") === linked && getMeta(this.sql, "chat_id") === chatId;
    if (!chatId || getMeta(this.sql, "left_at") !== null)
      return this.moveRun(id, { state: "failed", note: "The bot is no longer in this group." });
    /** Telegram said no (nothing was made): back to the summary, with why. */
    const refused = (err: unknown, why: string) => {
      const kind = err instanceof TelegramError ? err.kind : "unreachable";
      if (kind === "unreachable") return unknown();
      if (kind === "gone") setMeta(this.sql, "left_at", nowIso());
      this.moveRun(id, {
        state: kind === "gone" ? "failed" : "open",
        stage: "",
        note:
          kind === "gone"
            ? "The bot is no longer in this group."
            : kind === "busy"
              ? "Telegram is busy right now. Tap Create again in a minute."
              : why,
      });
    };
    let topic = r0.made_topic ?? r0.into_topic;
    // A topic picked in the run: it must still be there and open, or the person picks again.
    if (r0.made_topic === null && r0.into_topic !== null) {
      const open = this.sql
        .exec(`select 1 from topics where tg_id = ? and closed = 0`, r0.into_topic)
        .toArray().length;
      if (!open)
        return this.moveRun(id, {
          state: "open",
          note: "The topic picked is closed or gone. Tap Change to pick again.",
        });
    }
    if (run.spec.create.topic && topic === null) {
      const name = createdTopic(run);
      this.sql.exec(`update form_runs set stage = 'topic' where id = ?`, id);
      let made: { topic: number };
      try {
        made = await createTopic(this.env, chatId, name);
      } catch (err) {
        return refused(
          err,
          "Couldn't make the topic. The group needs topics turned on, and the bot must be an admin there who may manage topics. Then tap Create again.",
        );
      }
      if (!stillHere()) return;
      topic = made.topic;
      this.ctx.storage.transactionSync(() => {
        this.seeTopic(made.topic, { seq: made.topic, name });
        this.sql.exec(`update form_runs set stage = '', made_topic = ? where id = ?`, made.topic, id);
      });
    }
    const body = createdText(run);
    const named = run.spec.create.mention
      ? this.mentionLine(body.length + 2, run.fromId)
      : { text: "", mentions: [] };
    const text = named.text ? `${body}\n\n${named.text}` : body;
    // The choices under the post: buttons, or one of Telegram's own polls after it (never
    // anonymous, so who chose what can be read back like the buttons' taps).
    const asPoll = run.spec.create.poll === true && run.spec.create.buttons.length >= 2;
    const buttons: ButtonInput[] = asPoll ? [] : run.spec.create.buttons.map((b) => ({ text: b }));
    const where = topic ?? r0.topic;
    const owner = () =>
      this.sql
        .exec<{ by_user_id: string }>(`select by_user_id from forms where id = ?`, r0.form_id)
        .toArray()[0]?.by_user_id ?? "";
    let sent: { messageId: number; at: string };
    if (asPoll && r0.made_text_tg_id !== null) {
      // The words were posted by an earlier Create whose poll Telegram didn't take.
      sent = { messageId: r0.made_text_tg_id, at: nowIso() };
    } else {
      this.sql.exec(`update form_runs set stage = 'post' where id = ?`, id);
      try {
        sent = await sendMessage(
          this.env,
          chatId,
          text,
          null,
          where,
          buttons.length ? keyboardOf(buttons, new Map()) : null,
          named.mentions,
        );
      } catch (err) {
        return refused(
          err,
          r0.made_topic === null && r0.into_topic !== null
            ? "Telegram didn't take it in the topic picked. Tap Create again, or Change to pick another."
            : topic !== null
              ? "The topic is made, but Telegram didn't take the post. Tap Create again."
              : "Telegram didn't take it. Tap Create again.",
        );
      }
    }
    if (asPoll) {
      if (!stillHere()) return;
      const posted = sent;
      if (r0.made_text_tg_id === null)
        this.ctx.storage.transactionSync(() => {
          this.sql.exec(
            `insert into messages (id, tg_id, at, from_id, from_name, kind, text, reply_to, by_user_id, topic)
             values (?, ?, ?, null, 'Bot', 'text', ?, null, ?, ?)
             on conflict (tg_id) do nothing`,
            ulid(),
            posted.messageId,
            posted.at,
            text,
            owner(),
            where,
          );
          this.prune();
          this.sql.exec(
            `update form_runs set stage = '', made_text_tg_id = ? where id = ?`,
            posted.messageId,
            id,
          );
        });
      const poll = { question: createdQuestion(run), options: run.spec.create.buttons, multiple: false };
      // Set before the poll is posted: should this stop right after it is kept, the alarm
      // still makes it findable by its votes.
      if ((await this.ctx.storage.getAlarm()) === null) await this.ctx.storage.setAlarm(Date.now() + 20_000);
      this.sql.exec(`update form_runs set stage = 'poll' where id = ?`, id);
      let made: { messageId: number; at: string; pollId: string };
      try {
        made = await sendPoll(this.env, chatId, poll, where);
      } catch (err) {
        return refused(
          err,
          "The post is made, but Telegram didn't take the poll under it. Tap Create again.",
        );
      }
      if (!stillHere()) return;
      this.ctx.storage.transactionSync(() => {
        this.sql.exec(
          `insert into messages (id, tg_id, at, from_id, from_name, kind, text, by_user_id, topic)
           values (?, ?, ?, null, 'Bot', 'poll', ?, ?, ?)
           on conflict (tg_id) do nothing`,
          ulid(),
          made.messageId,
          made.at,
          poll.question,
          owner(),
          where,
        );
        this.sql.exec(
          `insert into polls (tg_id, poll_id, options, multiple, pointed) values (?, ?, ?, 0, 0)
           on conflict (tg_id) do nothing`,
          made.messageId,
          made.pollId,
          JSON.stringify(poll.options),
        );
        this.prune();
        this.moveRun(id, { state: "done", stage: "", made_tg_id: made.messageId });
        audit(
          this.sql,
          { userId: null, source: "system" },
          {
            action: "telegram.form_entry",
            entityType: "telegram_form",
            entityId: r0.form_id,
            // Never the answers: only that the form was filled in, and what it made.
            after: {
              run: id,
              topic: topic !== null && r0.made_topic === null && r0.into_topic === null,
              tg_id: made.messageId,
              poll: true,
            },
          },
        );
      });
      await this.pointPolls();
      await this.formPageAfter(id, where);
      return;
    }
    if (!stillHere()) return;
    this.ctx.storage.transactionSync(() => {
      const form = this.sql
        .exec<{ by_user_id: string }>(`select by_user_id from forms where id = ?`, r0.form_id)
        .toArray()[0];
      this.sql.exec(
        `insert into messages (id, tg_id, at, from_id, from_name, kind, text, reply_to, by_user_id, topic, buttons)
         values (?, ?, ?, null, 'Bot', 'text', ?, null, ?, ?, ?)
         on conflict (tg_id) do nothing`,
        ulid(),
        sent.messageId,
        sent.at,
        text,
        form?.by_user_id ?? "",
        where,
        buttons.length ? JSON.stringify(buttons) : null,
      );
      this.prune();
      this.moveRun(id, { state: "done", stage: "", made_tg_id: sent.messageId });
      audit(
        this.sql,
        { userId: null, source: "system" },
        {
          action: "telegram.form_entry",
          entityType: "telegram_form",
          entityId: r0.form_id,
          // Never the answers: only that the form was filled in, and what it made.
          after: {
            run: id,
            topic: topic !== null && r0.made_topic === null && r0.into_topic === null,
            tg_id: sent.messageId,
          },
        },
      );
    });
    await this.formPageAfter(id, where);
  }

  /**
   * After a form made its post: the page its form asks for (`create.page`, form-page.ts) is
   * put up in the same topic, for the account that set the form up, once per run. A page
   * that can't be posted just then (the bot's page not turned on, Telegram not answering)
   * is left out: what the form made stands without it.
   */
  private async formPageAfter(runId: string, topicTg: number | null): Promise<void> {
    const r = this.sql
      .exec<RunRow>(`select * from form_runs where id = ? and state = 'done'`, runId)
      .toArray()[0];
    const chatId = getMeta(this.sql, "chat_id");
    if (!r || !chatId) return;
    const page = formPage(this.runOf(r), new Date());
    if (!page) return;
    const owner = this.sql
      .exec<{ by_user_id: string }>(`select by_user_id from forms where id = ?`, r.form_id)
      .toArray()[0]?.by_user_id;
    const topic =
      topicTg === null
        ? undefined
        : this.sql.exec<{ id: string }>(`select id from topics where tg_id = ?`, topicTg).toArray()[0]?.id;
    if (!owner || (topicTg !== null && !topic)) return;
    // Made from a pattern of the group as it stands now; with none of that name, no page.
    let made: PageBody | null = null;
    if (page.from) {
      try {
        made = this.patternPage({
          name: page.from.name,
          ...(page.from.at ? { at: page.from.at } : {}),
          ...(page.from.place ? { place: page.from.place } : {}),
          // The form's word on telling the group goes before the pattern's, a "no" as much as a "yes".
          ...(page.from.notify !== undefined ? { notify: page.from.notify } : {}),
          ...(page.reminders ? { reminders: page.reminders } : {}),
          ...(page.remind === false ? { remind: false } : {}),
          ...(page.remind_skip.length ? { remind_skip: page.remind_skip } : {}),
        });
      } catch {
        return;
      }
      for (const b of made.blocks ?? []) {
        if (b.type !== "header") continue;
        // A moment that is only what a choice stands for says so, until someone sets the time.
        if (page.from.rough && page.from.at) b.tbc = true;
        for (const f of b.facts ?? []) {
          const set = page.from.facts.find((x) => factKey(x.label) === factKey(f.label));
          if (set) f.text = set.text;
        }
      }
    }
    const posted = await this.postPage(
      { userId: owner, source: "system" },
      {
        title: page.title,
        body: made ?? {
          sections: [],
          blocks: page.blocks,
          ...(page.notify ? { notify: true } : {}),
          ...(page.reminders
            ? { reminders: page.reminders }
            : page.remind === false
              ? { remind: false }
              : {}),
          ...(page.remind_skip.length ? { remind_skip: page.remind_skip } : {}),
        },
        pin: page.pin,
        ...(topic ? { topic } : {}),
      },
      `form-page:${runId}`,
      chatId,
    ).catch(() => undefined);
    // The amounts the form names, on the page's money part, as whoever filled the form (decision
    // "Amounts not confirmed yet, from forms and the bot"). Each one once: its id comes from the run.
    if (!posted || !page.money?.length) return;
    const body = JSON.parse(this.pageRow(posted.page.id)?.body ?? "{}") as PageBody;
    const parts = (body.blocks ?? []).filter((b) => b.type === "money");
    for (const [n, m] of page.money.entries()) {
      const part = m.part ? parts.filter((b) => b.heading === m.part) : parts;
      const amount = amountOf(m.amount);
      if (part.length !== 1 || !amount) continue;
      await this.moneyChange(
        posted.page.id,
        { tgId: r.from_id, name: r.from_name },
        {
          block: blockKey(part[0]!)!,
          id: `F${runId}${n}`.replace(/[^0-9A-Za-z]/g, "").slice(0, 40),
          add: {
            kind: m.kind,
            what: m.what,
            paise: amount.paise,
            who: m.kind === "out" ? r.from_name : "",
            ...(m.confirmed && !amount.max_paise ? {} : { rough: true }),
            ...(amount.max_paise ? { max_paise: amount.max_paise } : {}),
            ...(m.each && m.kind === "in" ? { each: true } : {}),
          },
        },
        { userId: owner, source: "system" },
      ).catch(() => null);
    }
  }

  /**
   * "/app" in the group: the way into its pages, one tap away. Where it was sent has pages of
   * its own (its topic's): those; otherwise the group's newest. Each is a button that opens
   * the page. Anyone may ask; asked again within a few seconds it stays quiet. In `receive`'s
   * transaction.
   */
  private appCommand(m: IncomingMessage): { text: string; links: ButtonInput[] } | null {
    const last = getMeta(this.sql, "app_at");
    if (last !== null && Math.abs(Date.parse(m.at) - Date.parse(last)) < HELP_GAP_MS) return null;
    setMeta(this.sql, "app_at", m.at);
    const chatId = getMeta(this.sql, "chat_id");
    const bot = getMeta(this.sql, "bot");
    const pages = (where: string, ...args: (number | null)[]) =>
      this.sql
        .exec<{
          id: string;
          title: string;
        }>(`select id, title from pages where deleted_at is null ${where} order by id desc limit 6`, ...args)
        .toArray();
    const here = pages("and topic is ?", m.topic ?? null);
    // The page that lists the others comes first: where it is, and where nothing else is up.
    const listing = (where: string, ...args: (number | null)[]) =>
      this.sql
        .exec<{ id: string; title: string }>(
          `select id, title from pages where deleted_at is null and body like '%"type":"pages"%' ${where} order by id desc limit 1`,
          ...args,
        )
        .toArray();
    const mine = listing("and topic is ?", m.topic ?? null);
    const lists = mine.length || here.length ? mine : listing("");
    const shown = [...lists, ...(here.length ? here : pages("")).filter((p) => p.id !== lists[0]?.id)].slice(
      0,
      6,
    );
    if (!chatId || !bot || !shown.length) return { text: "No pages have been put up here yet.", links: [] };
    const base = pageLinkBase(bot, chatId);
    return {
      text: here.length ? "Open:" : "The pages of this group:",
      links: shown.map((p) => ({ text: p.title.slice(0, 60), url: `${base}${p.id}` })),
    };
  }

  /** Says something in the group with links under it (a command's answer), and keeps it like any post. */
  private async sayLinks(text: string, links: ButtonInput[], topic: number | null): Promise<void> {
    if (!links.length) return void (await this.sayPlain(text, topic));
    const chatId = getMeta(this.sql, "chat_id");
    const user = this.owners()[0];
    if (!chatId || !user || getMeta(this.sql, "left_at") !== null) return;
    const sent = await sendMessage(this.env, chatId, text, null, topic, keyboardOf(links, new Map()));
    if (getMeta(this.sql, "chat_id") !== chatId) return;
    this.sql.exec(
      `insert into messages (id, tg_id, at, from_id, from_name, kind, text, by_user_id, topic, buttons)
       values (?, ?, ?, null, 'Bot', 'text', ?, ?, ?, ?) on conflict (tg_id) do nothing`,
      ulid(),
      sent.messageId,
      sent.at,
      text,
      user,
      topic,
      JSON.stringify(links),
    );
  }

  async unlink(
    actor: Actor,
    key: string | null,
  ): Promise<{ unlinked: true; messages_removed: boolean; linked_now: boolean; seq: number }> {
    const userId = actor.userId ?? "";
    const done = await idempotent(this.ctx.storage, key, await hashOf({ unlink: userId }), () => {
      this.need(userId);
      this.sql.exec(`delete from owners where user_id = ?`, userId);
      // What this person asked to delete and never approved goes with their link.
      this.sql.exec(`delete from delete_requests where user_id = ?`, userId);
      this.sql.exec(`delete from delete_request_keys where user_id = ?`, userId);
      if (getMeta(this.sql, "reply_user") === userId) this.sql.exec(REPLY_OFF);
      const linkers = JSON.parse(getMeta(this.sql, "linker_tg") ?? "{}") as Record<string, string>;
      delete linkers[userId];
      setMeta(this.sql, "linker_tg", JSON.stringify(linkers));
      this.bumpLinkSeq();
      const last = this.owners().length === 0;
      if (last) {
        this.forgetMessages();
        this.sql.exec(`delete from pages`);
        this.sql.exec(`delete from page_marks`);
        this.sql.exec(`delete from page_own`);
        this.sql.exec(`delete from page_money`);
        this.sql.exec(`delete from pay_details`);
        this.sql.exec(`delete from page_added`);
        this.sql.exec(`delete from page_kept`);
        this.sql.exec(`delete from places`);
        this.sql.exec(`delete from bot_asks`);
        this.sql.exec(`delete from reply_checks`);
        this.sql.exec(`delete from handovers`);
        this.sql.exec(`delete from page_backdrop`);
        this.sql.exec(`delete from page_mark_seen`);
        this.sql.exec(`delete from guests`);
        this.sql.exec(`delete from notes`);
        this.sql.exec(`delete from page_changes`);
        this.forgetLists();
        this.sql.exec(`delete from page_edit_keys`);
        this.sql.exec(`delete from activity`);
        this.sql.exec(`delete from page_tells`);
        this.sql.exec(`delete from page_media`);
        this.sql.exec(REPLY_OFF);
        this.sql.exec(`delete from _meta where key in ('personas', 'persona', 'linker_tg', 'notes_day')`);
        this.sql.exec(`delete from forms`);
        this.sql.exec(`delete from form_runs`);
        this.sql.exec(`delete from sends`);
        // A send still waiting on Telegram finds this changed and keeps nothing.
        setMeta(this.sql, "linked_gen", String(Number(getMeta(this.sql, "linked_gen") ?? "0") + 1));
      }
      audit(this.sql, actor, {
        action: "telegram.unlink",
        entityType: "telegram_group",
        entityId: getMeta(this.sql, "chat_id") ?? "",
        before: { user_id: userId },
      });
      return { unlinked: true as const, messages_removed: last };
    });
    // The forms went with the last link: Telegram stops suggesting their commands (if it can
    // be told; the commands start nothing either way).
    if (done.messages_removed && this.owners().length === 0) await this.showCommands();
    // Read now, not remembered: a repeat of an old request says whether they are linked today.
    return { ...done, linked_now: this.owners().includes(userId), seq: this.linkSeq() };
  }
}

export const telegramGroupOf = (
  objects: { TELEGRAM: DurableObjectNamespace<TelegramGroupObject> },
  chatId: string,
) => objects.TELEGRAM.getByName(`tg:${chatId}`);
