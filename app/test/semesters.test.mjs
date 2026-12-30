import assert from "node:assert/strict";
import { registerHooks } from "node:module";
import { join } from "node:path";
import { beforeEach, test } from "node:test";
import { pathToFileURL } from "node:url";

import { APP_DIR } from "../scripts/lib/campus.mjs";

// The code under test uses the app's "@/" and "@campus/" paths, and bare json imports.
registerHooks({
  resolve(specifier, context, nextResolve) {
    const json = /\.json$/.test(specifier);
    const path = specifier.startsWith("@campus/")
      ? join(APP_DIR, "campus", specifier.slice(8))
      : specifier.startsWith("@/")
        ? join(APP_DIR, "src", json ? specifier.slice(2) : `${specifier.slice(2)}.ts`)
        : null;
    const target = path ? pathToFileURL(path).href : /^\.\.?\/[\w-]+$/.test(specifier) ? `${specifier}.ts` : specifier;
    return nextResolve(target, context);
  },
  load(url, context, nextLoad) {
    return nextLoad(url, url.endsWith(".json") ? { ...context, importAttributes: { type: "json" } } : context);
  },
});

const store = new Map();
globalThis.window = {
  localStorage: {
    getItem: (key) => store.get(key) ?? null,
    setItem: (key, value) => void store.set(key, value),
    removeItem: (key) => void store.delete(key),
  },
};

const load = (file) => import(pathToFileURL(join(APP_DIR, "src", file)).href);
// A copy of what the backend read from the college's page in December 2026.
const TERMS = [
  {
    id: "2026-fall", name: "Fall 2026", start: "2026-08-28", end: "2026-12-21", finalsFrom: "2026-12-15", short: false,
    off: [
      { from: "2026-09-07", to: "2026-09-07", name: "College closed" },
      { from: "2026-11-26", to: "2026-11-27", name: "College closed" },
    ],
    follows: [{ date: "2026-10-13", day: "mon" }],
  },
  {
    id: "2027-winter", name: "Winter 2027", start: "2027-01-04", end: "2027-01-25", finalsFrom: "2027-01-25", short: true,
    off: [{ from: "2027-01-18", to: "2027-01-18", name: "College closed" }], follows: [],
  },
  {
    id: "2027-spring", name: "Spring 2027", start: "2027-01-28", end: "2027-05-27", finalsFrom: "2027-05-21", short: false,
    off: [
      { from: "2027-02-06", to: "2027-02-06" },
      { from: "2027-02-12", to: "2027-02-12", name: "College closed" },
      { from: "2027-02-15", to: "2027-02-15", name: "College closed" },
      { from: "2027-03-10", to: "2027-03-10" },
      { from: "2027-04-21", to: "2027-04-29", name: "Spring Recess" },
      { from: "2027-05-17", to: "2027-05-17" },
    ],
    follows: [{ date: "2027-03-11", day: "wed" }, { date: "2027-03-30", day: "mon" }],
  },
];
const [schedule, semesters, reminders] = await Promise.all([
  load("lib/schedule.ts"),
  load("lib/semesters.ts"),
  load("lib/class-reminders.ts"),
]);

beforeEach(() => {
  store.clear();
  assert.ok(semesters.setTerms(TERMS));
});

const at = (day, time = "08:00") => new Date(`${day}T${time}:00`);
const entry = (over = {}) => ({
  id: "a", name: "BIO 170", placeId: "1N", room: "215", days: ["mon", "wed"], start: 545, end: 620, term: "2027-spring", ...over,
});
const meets = (item, day) => schedule.classesOnDate([item], at(day)).length > 0;
const KEY = "csi-map:schedule:v1";

test("a class meets only inside its term, and never on days off", () => {
  assert.equal(meets(entry(), "2027-01-27"), false);
  assert.equal(meets(entry(), "2027-02-01"), true);
  assert.equal(meets(entry(), "2027-02-15"), false);
  assert.equal(meets(entry(), "2027-04-21"), false);
  assert.equal(meets(entry(), "2027-04-28"), false);
  assert.equal(meets(entry(), "2027-05-03"), true);
  assert.equal(meets(entry(), "2027-05-26"), true);
  assert.equal(meets(entry(), "2027-05-31"), false);
  assert.equal(meets(entry({ term: "2019-fall" }), "2027-02-01"), false);
  assert.equal(meets(entry({ term: null }), "2027-04-21"), true);
});

test("a day that follows another weekday runs that day's classes only", () => {
  assert.equal(meets(entry({ days: ["mon"] }), "2027-03-30"), true);
  assert.equal(meets(entry({ days: ["tue"] }), "2027-03-30"), false);
  assert.equal(meets(entry({ days: ["wed"] }), "2027-03-11"), true);
  assert.equal(meets(entry({ days: ["thu"] }), "2027-03-11"), false);
});

test("alarms skip winter break, holidays and recess, and stop after the term", () => {
  const alarms = reminders.morningAlarms([entry({ term: "2026-fall" }), entry({ id: "b" })], 90, at("2026-12-30"), 120);
  assert.equal(alarms[0].date, "2027-02-01");
  assert.deepEqual([alarms[0].weekday, alarms[0].hour, alarms[0].minute], [2, 7, 35]);
  const dates = alarms.map((a) => a.date);
  for (const off of ["2027-02-15", "2027-03-10", "2027-04-21", "2027-04-26", "2027-04-28", "2027-05-17"]) assert.ok(!dates.includes(off), off);
  assert.ok(dates.includes("2027-03-11") && dates.includes("2027-03-30"));
  assert.equal(dates.at(-1), "2027-05-26");
  assert.deepEqual(reminders.morningAlarms([entry({ term: "2026-fall" })], 90, at("2026-12-30"), 120), []);
});

test("the wall clock time holds across the clock change", () => {
  const alarms = reminders.morningAlarms([entry()], 90, at("2027-03-08", "00:00"), 10);
  for (const alarm of alarms) assert.deepEqual([alarm.at.getHours(), alarm.at.getMinutes()], [7, 35]);
});

test("an alarm that already went today is not set again", () => {
  assert.equal(reminders.morningAlarms([entry()], 90, at("2027-02-01", "07:35"), 1)[0].date, "2027-02-03");
  assert.equal(reminders.morningAlarms([entry()], 90, at("2027-02-01", "07:30"), 1)[0].date, "2027-02-01");
});

test("reminders follow the calendar, count the walk, and stop at the limit", () => {
  const later = entry({ id: "b", placeId: "2N", start: 625, end: 700 });
  const walked = [];
  const list = reminders.classReminders([entry(), later], 15, (a, b) => (walked.push(`${a}${b}`), 400), at("2027-02-10", "12:00"), 5);
  assert.equal(list.length, 5);
  assert.equal(walked.length, 1);
  assert.equal(list[0].id, "a-2027-02-17");
  assert.deepEqual([list[0].at.getHours(), list[0].at.getMinutes()], [8, 50]);
  assert.equal(list[1].at.getTime(), at("2027-02-17", "10:20").getTime());
  assert.match(list[1].title, /^Time to head to/);
  assert.equal(new Set(list.map((r) => r.id)).size, 5);
});

test("the next class is found across winter break, on the right weekday", () => {
  const next = schedule.findUpcoming([entry()], at("2026-12-30"));
  assert.equal(next.daysAhead, 33);
  assert.equal(schedule.dayLabel(next.daysAhead, at("2026-12-30")), "Monday, February 1");
  assert.equal(schedule.findUpcoming([entry({ days: ["mon"] })], at("2027-03-30")).day, "mon");
  assert.equal(schedule.findUpcoming([entry({ term: "2026-fall" })], at("2026-12-30")), undefined);
});

test("classes saved before terms existed go to the semester they were for, once", (t) => {
  const old = entry();
  delete old.term;
  store.set(KEY, JSON.stringify([old]));
  t.mock.timers.enable({ apis: ["Date"], now: at("2026-12-30") });
  assert.equal(schedule.loadSchedule()[0].term, "2026-fall");
  t.mock.timers.setTime(at("2027-02-01").getTime());
  assert.equal(schedule.loadSchedule()[0].term, "2026-fall");

  store.set(KEY, JSON.stringify([old]));
  assert.equal(schedule.loadSchedule()[0].term, "2027-spring");
});

test("a class with no semester to go to repeats weekly until the college posts one", (t) => {
  store.set(KEY, JSON.stringify([entry({ term: null })]));
  t.mock.timers.enable({ apis: ["Date"], now: at("2027-07-01") });
  assert.equal(schedule.loadSchedule()[0].term, null);
  assert.equal(semesters.likelyTerm(at("2027-07-01")), undefined);

  const fall = { ...TERMS[0], id: "2027-fall", name: "Fall 2027", start: "2027-08-27", end: "2027-12-20", finalsFrom: undefined, off: [], follows: [] };
  semesters.setTerms([...TERMS, fall]);
  assert.equal(schedule.loadSchedule()[0].term, "2027-fall");
  assert.equal(meets(schedule.loadSchedule()[0], "2027-07-05"), false);
  assert.equal(meets(schedule.loadSchedule()[0], "2027-08-30"), true);
});

test("bad saved terms are dropped", () => {
  assert.equal(schedule.validateClass(entry({ term: "<script>" })).term, null);
  assert.equal(schedule.validateClass(entry({ term: 5 })).term, null);
});

test("new classes go to this semester, then the next once finals start", () => {
  assert.equal(semesters.likelyTerm(at("2026-12-14")).id, "2026-fall");
  assert.equal(semesters.likelyTerm(at("2026-12-15")).id, "2027-spring");
  assert.equal(semesters.likelyTerm(at("2027-01-10")).id, "2027-spring");
  assert.deepEqual(semesters.openTerms(at("2026-12-30")).map((t) => t.id), ["2027-winter", "2027-spring"]);
});

test("the notice says what is different about the week", () => {
  const spring = semesters.findTerm("2027-spring");
  const title = (day) => semesters.termNotice(spring, at(day))?.title;
  assert.equal(title("2026-12-30"), "Spring 2027 starts Thursday, January 28");
  assert.equal(title("2027-02-12"), "No classes today");
  assert.equal(title("2027-04-22"), "No classes through Thursday, April 29");
  assert.equal(title("2027-03-30"), "Today follows a Monday schedule");
  assert.equal(title("2027-03-09"), "No classes Wednesday, March 10");
  assert.equal(title("2027-05-24"), "Finals are on");
  assert.equal(title("2027-05-04"), undefined);
});

test("a broken or empty answer never replaces good dates", () => {
  const spring = TERMS[2];
  for (const bad of [
    null,
    [],
    {},
    [{ ...spring, start: "2027-02-30" }],
    [{ ...spring, end: "2026-01-01" }],
    [{ ...spring, name: "<b>Spring</b>" }],
    [{ ...spring, off: "none" }],
    [{ ...spring, follows: [{ date: "2027-03-11", day: "someday" }] }],
    [spring, spring],
  ]) {
    assert.equal(semesters.setTerms(bad), false);
  }
  assert.equal(semesters.getTerms().length, 3);
});

test("listeners hear about new dates once", () => {
  let heard = 0;
  const stop = semesters.subscribeTerms(() => heard++);
  semesters.setTerms(TERMS);
  assert.equal(heard, 0);
  semesters.setTerms(TERMS.slice(1));
  semesters.setTerms(TERMS.slice(1));
  stop();
  assert.equal(heard, 1);
});
