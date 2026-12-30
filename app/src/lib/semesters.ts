// Which semester a class belongs to and which days it really meets. The dates come from the backend, which reads the
// college's calendar page every day, so a new semester needs no update here.
export const DAYS = ["mon", "tue", "wed", "thu", "fri", "sat", "sun"] as const;
export type Day = (typeof DAYS)[number];

/** A semester. Dates are "2027-01-28" text, which also sorts in date order. */
export type Term = {
  id: string;
  name: string;
  start: string;
  /** The last day, finals included. */
  end: string;
  finalsFrom?: string;
  /** A winter or summer session, never picked for a student by default. */
  short: boolean;
  off: { from: string; to: string; name?: string }[];
  /** Days that run another weekday's classes. */
  follows: { date: string; day: Day }[];
};

export type TermStatus = "upcoming" | "current" | "over";

const NOTICE_DAYS = 7;
const STORAGE_KEY = "csi-map:semesters:v1";
const MAX_TERMS = 30;
const MAX_DAYS = 60;

export const isTermId = (value: unknown): value is string => typeof value === "string" && /^[a-z0-9-]{1,24}$/.test(value);

const isDate = (value: unknown): value is string => {
  if (typeof value !== "string" || !/^\d{4}-\d{2}-\d{2}$/.test(value)) return false;
  const date = new Date(`${value}T00:00:00Z`);
  return !Number.isNaN(date.getTime()) && date.toISOString().slice(0, 10) === value;
};
const isLabel = (value: unknown): value is string => typeof value === "string" && /^[\p{L}\p{N}][\p{L}\p{N} ]{0,39}$/u.test(value);
const isList = (value: unknown): value is Record<string, unknown>[] =>
  Array.isArray(value) && value.length <= MAX_DAYS && value.every((item) => typeof item === "object" && item !== null);

function readTerm(raw: unknown): Term | null {
  if (typeof raw !== "object" || raw === null) return null;
  const { id, name, start, end, finalsFrom, short, off, follows } = raw as Record<string, unknown>;
  if (!isTermId(id) || !isLabel(name) || !isDate(start) || !isDate(end) || end < start) return null;
  if (!isList(off) || !isList(follows)) return null;
  if (!off.every((day) => isDate(day.from) && isDate(day.to) && day.to >= day.from)) return null;
  if (!follows.every((swap) => isDate(swap.date) && (DAYS as readonly unknown[]).includes(swap.day))) return null;
  return {
    id,
    name,
    start,
    end,
    finalsFrom: isDate(finalsFrom) ? finalsFrom : undefined,
    short: short === true,
    off: off.map((day) => ({ from: day.from as string, to: day.to as string, name: isLabel(day.name) ? day.name : undefined })),
    follows: follows.map((swap) => ({ date: swap.date as string, day: swap.day as Day })),
  };
}

/** The semesters in an answer from the backend or in storage, or null when any part of it is off. */
export function readTerms(raw: unknown): Term[] | null {
  if (!Array.isArray(raw) || raw.length > MAX_TERMS) return null;
  const terms = raw.map(readTerm);
  if (terms.some((term) => term === null) || new Set(terms.map((term) => term?.id)).size !== terms.length) return null;
  return (terms as Term[]).sort((a, b) => a.start.localeCompare(b.start));
}

let terms: Term[] | null = null;
const listeners = new Set<() => void>();
const NO_TERMS: Term[] = [];

function load(): Term[] {
  if (typeof window === "undefined") return NO_TERMS;
  try {
    return readTerms(JSON.parse(window.localStorage.getItem(STORAGE_KEY) ?? "[]")) ?? [];
  } catch {
    return [];
  }
}

/** Every semester known on this device, kept from the last time it was online. */
export function getTerms(): Term[] {
  if (terms) return terms;
  const loaded = load();
  if (loaded !== NO_TERMS) terms = loaded;
  return loaded;
}

export const hasTerms = () => getTerms().length > 0;

/** Takes the backend's answer. An empty or broken one never wipes the dates already here. */
export function setTerms(raw: unknown): boolean {
  const next = readTerms(raw);
  if (!next || next.length === 0) return false;
  if (JSON.stringify(next) === JSON.stringify(getTerms())) return true;
  terms = next;
  try {
    window.localStorage.setItem(STORAGE_KEY, JSON.stringify(next));
  } catch {
    // Kept for this visit only.
  }
  for (const listener of listeners) listener();
  return true;
}

export function subscribeTerms(listener: () => void) {
  listeners.add(listener);
  return () => void listeners.delete(listener);
}

export function dayKey(date: Date): Day {
  return DAYS[(date.getDay() + 6) % 7];
}

/** The date as "2027-01-28", the way the calendar writes it. */
export function calendarDay(date: Date) {
  return [date.getFullYear(), date.getMonth() + 1, date.getDate()].map((n) => String(n).padStart(2, "0")).join("-");
}

const fromCalendarDay = (day: string) => {
  const [year, month, date] = day.split("-").map(Number);
  return new Date(year, month - 1, date);
};

export const findTerm = (id: string | null) => getTerms().find((term) => term.id === id);

export function termStatus(term: Term, now: Date): TermStatus {
  const today = calendarDay(now);
  if (today > term.end) return "over";
  return today < term.start ? "upcoming" : "current";
}

const dayOff = (term: Term, day: string) => term.off.find((off) => day >= off.from && day <= off.to);

/** The weekday whose classes run on a date, or null when there are none. A class with no term runs every week. */
export function runsOn(termId: string | null, date: Date): Day | null {
  if (termId === null) return dayKey(date);
  const term = findTerm(termId);
  const day = calendarDay(date);
  // With no dates at all, a class that rings on a day off beats one that never rings.
  if (!hasTerms()) return dayKey(date);
  // A term the calendar no longer has is one from long ago.
  if (!term || day < term.start || day > term.end || dayOff(term, day)) return null;
  return term.follows.find((swap) => swap.date === day)?.day ?? dayKey(date);
}

/** Terms a class can still be added to. */
export const openTerms = (now: Date) => getTerms().filter((term) => termStatus(term, now) !== "over");

/** Where a new class most likely goes: this semester, or the next one once finals start. */
export function likelyTerm(now: Date): Term | undefined {
  const today = calendarDay(now);
  const open = openTerms(now).filter((term) => !term.short);
  return open.find((term) => !(term.finalsFrom && today >= term.finalsFrom)) ?? open[0];
}

/** The term for a class saved without one. `isOld` is a class from before classes had terms, so it may be last semester's. */
export function settleTerm(isOld: boolean, now: Date): string | null {
  if (isOld) {
    const started = getTerms().filter((term) => !term.short && termStatus(term, now) !== "upcoming");
    if (started.length > 0) return started[started.length - 1].id;
  }
  return likelyTerm(now)?.id ?? null;
}

export type TermGroup<T> = { id: string | null; name: string; status: TermStatus; term?: Term; classes: T[] };

/** Classes by semester, oldest first. Without a calendar it is one group that never ends. */
export function termGroups<T extends { term: string | null }>(classes: T[], now: Date): TermGroup<T>[] {
  const ids = [...new Set(classes.map((entry) => entry.term))];
  return ids
    .map((id): TermGroup<T> => {
      const term = findTerm(id);
      return {
        id,
        name: term?.name ?? (id === null ? "Every week" : "Past semester"),
        status: id === null ? "current" : term ? termStatus(term, now) : "over",
        term,
        classes: classes.filter((entry) => entry.term === id),
      };
    })
    .sort((a, b) => (a.term?.start ?? "").localeCompare(b.term?.start ?? ""));
}

/** The semester to open on: the one going on, or else the next, or else the last. */
export const mainGroup = <T>(groups: TermGroup<T>[]) =>
  groups.find((group) => group.status === "current") ??
  groups.find((group) => group.status === "upcoming") ??
  groups[groups.length - 1];

const longDate = (day: string) =>
  fromCalendarDay(day).toLocaleDateString("en-US", { weekday: "long", month: "long", day: "numeric" });
const longDay = (day: Day) =>
  ({ mon: "Monday", tue: "Tuesday", wed: "Wednesday", thu: "Thursday", fri: "Friday", sat: "Saturday", sun: "Sunday" })[day];

export type TermNotice = { title: string; detail?: string };

/** What a student should know about today or the week ahead, or undefined when it is an ordinary week. */
export function termNotice(term: Term | undefined, now: Date): TermNotice | undefined {
  if (!term) return undefined;
  const today = calendarDay(now);
  const status = termStatus(term, now);
  if (status === "over") return undefined;
  if (status === "upcoming") {
    return { title: `${term.name} starts ${longDate(term.start)}` };
  }

  const offToday = dayOff(term, today);
  if (offToday) {
    return {
      title: offToday.to > today ? `No classes through ${longDate(offToday.to)}` : "No classes today",
      detail: offToday.name,
    };
  }
  const swapToday = term.follows.find((swap) => swap.date === today);
  if (swapToday) return { title: `Today follows a ${longDay(swapToday.day)} schedule` };
  if (term.finalsFrom && today >= term.finalsFrom) {
    return { title: "Finals are on", detail: "Your exam may be at another time or room, so check the exam schedule." };
  }

  const limit = calendarDay(new Date(now.getFullYear(), now.getMonth(), now.getDate() + NOTICE_DAYS));
  const soon = [
    ...term.off.map((off) => ({
      day: off.from,
      notice: {
        title: off.to > off.from ? `No classes ${longDate(off.from)} to ${longDate(off.to)}` : `No classes ${longDate(off.from)}`,
        detail: off.name,
      },
    })),
    ...term.follows.map((swap) => ({
      day: swap.date,
      notice: { title: `${longDate(swap.date)} follows a ${longDay(swap.day)} schedule`, detail: undefined },
    })),
  ]
    .filter(({ day }) => day > today && day <= limit)
    .sort((a, b) => a.day.localeCompare(b.day))[0];
  return soon?.notice;
}
