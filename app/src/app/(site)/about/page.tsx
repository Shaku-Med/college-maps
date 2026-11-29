import { Accessibility, ArrowRight, AudioLines, Car, Lock, MapPinPlus, Mic, Smartphone } from "lucide-react";
import type { Metadata } from "next";
import Image from "next/image";
import Link from "next/link";

import { OPEN_MAP_CLASS } from "@/components/site-chrome";
import ART from "@/data/about-art.json";
import { CAMPUS } from "@/data/campus";

const { app, college, rooms, schedule } = CAMPUS;
const portal = schedule.portalName ?? "your student portal";
const appStore = app.iosAppId ? `https://apps.apple.com/us/app/id${app.iosAppId}` : undefined;

export const metadata: Metadata = {
  title: "About",
  description: `${app.name} finds any building or room at ${college.name}, walks you there on the campus paths, and keeps your classes a tap away.`,
  alternates: { canonical: "/about" },
  robots: { index: true, follow: true },
};

// Phones cut out of the App Store screenshots with their callouts, on a transparent background.
const SHOT_WIDTH = 880;
const SHOT_HEIGHT = 1387;

const STORIES = [
  {
    shot: "search",
    alt: "Search in the app listing campus buildings, with a callout reading Floor 2, Room 204",
    kicker: "Search",
    title: `Type ${rooms.example}. That is the whole search.`,
    body: `Every building and room at ${college.shortName} is in it, along with the floor each room is on. Only know the building? Leave the room empty and it takes you to the door.`,
    points: [
      "Tells you to take the stairs down when a room is below ground.",
      "Shares any place as a link that opens right on it.",
      "Works without an account.",
    ],
    tone: "bg-surface",
  },
  {
    shot: "classes",
    alt: "The Classes screen with the next class on top and a Directions button",
    kicker: "Classes",
    title: "Your schedule, with the walk built in.",
    body: `Paste it from ${portal} once. The next class sits on top with directions a tap away, and each day of the week is one tap on the strip.`,
    points: [
      "Warns when two classes are too far apart to make it in time.",
      "Starts the walk from your last class, not from where you sat down.",
      "Stays on your device. Nothing is uploaded.",
    ],
    tone: "bg-accent-soft",
  },
  {
    shot: "friends",
    alt: "The Friends screen with New meetup and Campus event buttons and a friends list",
    kicker: "Friends",
    title: "Meet up without the “where are you” texts.",
    body: "Pick a spot and invite friends. Everyone shows on the map until the meetup ends, and then it forgets where you were.",
    points: ["Friends find you by username. Your email stays private.", "Block or report anyone, any time."],
    tone: "bg-surface-secondary",
  },
  {
    shot: "events",
    alt: "The campus map filtered to events, with a building card listing the events inside",
    kicker: "Events",
    title: "See what is on today.",
    body: "Campus events sit right on the map. Tap a building to see what is happening inside, then get walked to the door.",
    points: ["Anyone can join, from study groups to pickup games.", "Filter the map to student life, academic buildings, and more."],
    tone: "bg-surface",
  },
];

const DETAILS = [
  { icon: Lock, text: "Directions keep going with the screen off, and show on the Lock Screen on iPhone." },
  { icon: AudioLines, text: "A natural voice reads each turn, made on your phone so it keeps talking with no signal." },
  { icon: Accessibility, text: "One switch to avoid stairs, for the whole walk." },
  { icon: MapPinPlus, text: "Add stops on the way, and it asks before sending you around campus for one." },
  { icon: Car, text: "From off campus it handles the drive or ride in, then walks you from where you park." },
  { icon: Mic, text: "On iPhone, ask Siri for directions to any building." },
];

function Shot({ name, alt, className = "", eager = false }: { name: string; alt: string; className?: string; eager?: boolean }) {
  return (
    <Image
      src={`/about/${name}.webp`}
      alt={alt}
      width={SHOT_WIDTH}
      height={SHOT_HEIGHT}
      loading={eager ? "eager" : "lazy"}
      fetchPriority={eager ? "high" : undefined}
      unoptimized
      className={`block h-auto select-none drop-shadow-[0_30px_40px_rgb(0_0_0/0.18)] ${className}`}
    />
  );
}

function AppStoreLink({ className = "" }: { className?: string }) {
  if (!appStore) return null;
  return (
    <a
      href={appStore}
      target="_blank"
      rel="noopener noreferrer"
      className={`inline-flex items-center justify-center gap-2 rounded-full border border-separator bg-surface font-medium outline-none transition-[background-color,transform] hover:bg-surface-secondary active:scale-[0.98] focus-visible:ring-2 focus-visible:ring-accent focus-visible:ring-offset-2 focus-visible:ring-offset-background ${className}`}>
      <Smartphone className="size-4" aria-hidden />
      Get the iPhone app
    </a>
  );
}

function LogoMark() {
  return (
    <div aria-hidden className="relative size-16">
      <span className="about-mark-ripple" />
      <Image
        src="/icons/icon.svg"
        alt=""
        width={64}
        height={64}
        unoptimized
        className="about-mark-icon relative size-16 rounded-[18px] shadow-[0_12px_28px_-12px_rgb(0_0_0/0.45)]"
      />
    </div>
  );
}

// The campus walkways, faint in the text color, with real walks drawing over them in the accent color.
function CampusBackdrop() {
  const { width, height, routes } = ART;
  return (
    <div aria-hidden className="pointer-events-none absolute inset-0 -z-10 overflow-hidden">
      <div data-parallax="0.2" className="absolute -inset-y-[10%] inset-x-0 will-change-transform">
        <svg className="absolute inset-0 size-full text-foreground" viewBox={`0 0 ${width} ${height}`} preserveAspectRatio="xMidYMid slice">
          <defs>
            <mask id="about-campus-paths" maskUnits="userSpaceOnUse" x={0} y={0} width={width} height={height} style={{ maskType: "alpha" }}>
              <image href="/about/campus-paths.svg" width={width} height={height} />
            </mask>
          </defs>
          <g className="about-drift">
            <rect width={width} height={height} fill="currentColor" mask="url(#about-campus-paths)" className="opacity-[0.1] dark:opacity-[0.15]" />
            {routes.map((route, index) => {
              const delay = { animationDelay: `${index * 4}s` };
              return (
                <g key={route.d}>
                  <path d={route.d} pathLength={1} className="about-route" style={delay} />
                  <circle cx={route.end[0]} cy={route.end[1]} r={10} className="about-route-end" style={delay} />
                </g>
              );
            })}
          </g>
        </svg>
      </div>
      <div className="absolute inset-0 bg-[radial-gradient(70%_60%_at_50%_38%,var(--background)_15%,transparent_75%)]" />
      <div className="absolute inset-x-0 bottom-0 h-40 bg-[linear-gradient(transparent,var(--background))]" />
    </div>
  );
}

export default function AboutPage() {
  return (
    <>
      <section data-parallax-scope data-cta-after className="relative isolate overflow-hidden">
        <CampusBackdrop />
        <div className="mx-auto flex w-full max-w-5xl flex-col items-center px-6 pt-16 text-center sm:pt-20 lg:pt-24">
          <div className="site-rise">
            <LogoMark />
          </div>
          <h1
            className="site-rise mt-8 text-balance text-[2.75rem] font-semibold leading-[1.02] tracking-[-0.04em] sm:text-6xl lg:text-7xl xl:text-[5.25rem]"
            style={{ animationDelay: "140ms" }}>
            Find any room at {college.shortName}. <span className="text-accent">Get there on time.</span>
          </h1>
          <p
            className="site-rise mt-6 max-w-2xl text-pretty text-lg leading-relaxed text-muted lg:text-xl"
            style={{ animationDelay: "220ms" }}>
            {app.name} turns a room number into walking directions on the campus paths, and tells you when to leave for
            your next class.
          </p>
          <div className="site-rise mt-9 flex flex-wrap items-center justify-center gap-3" style={{ animationDelay: "300ms" }}>
            <Link href="/" className={`${OPEN_MAP_CLASS} h-12 px-7 text-base`}>
              Open the map
            </Link>
            <AppStoreLink className="h-12 px-6 text-base" />
          </div>
          <p className="site-rise mt-5 text-sm text-muted" style={{ animationDelay: "360ms" }}>
            On the web and iPhone. Android is on the way.
          </p>
        </div>
        <div className="site-rise relative mx-auto -mb-32 mt-14 w-full max-w-[420px] px-6 sm:-mb-40 sm:max-w-[480px] lg:max-w-[520px]" style={{ animationDelay: "420ms" }}>
          <div data-parallax="-0.14" className="will-change-transform">
            <Shot
              name="directions"
              alt="Turn by turn walking directions in the app, with the next turn on top and a Spoken directions callout"
              eager
            />
          </div>
        </div>
      </section>

      <section id="how" aria-label="How it works" className="relative z-10 scroll-mt-20 px-3 sm:px-6">
        <div className="mx-auto flex w-full max-w-7xl flex-col gap-4 lg:gap-6">
          {STORIES.map((story, index) => (
            <article
              key={story.shot}
              data-sheet
              className={`origin-top overflow-hidden bg-background rounded-[2rem] border border-separator shadow-[0_-24px_60px_-40px_rgb(0_0_0/0.35)] lg:sticky lg:top-24 lg:h-[calc(100svh-7.5rem)] lg:min-h-[560px] lg:rounded-[2.5rem]`}>
              {/* The tint sits on a solid base, or the sheet beneath shows through as this one slides over it. */}
              <div className={`${story.tone} grid h-full items-center gap-10 px-6 pt-12 sm:px-12 lg:grid-cols-2 lg:gap-16 lg:px-16 lg:pt-0`}>
                <div className={`flex flex-col gap-5 ${index % 2 === 1 ? "lg:order-2" : ""}`}>
                  <p className="text-sm font-semibold text-accent">{story.kicker}</p>
                  <h2 data-split className="max-w-xl text-balance text-3xl font-semibold leading-[1.08] tracking-[-0.03em] sm:text-4xl lg:text-5xl">
                    {story.title}
                  </h2>
                  <p className="max-w-lg text-pretty text-base leading-relaxed text-muted lg:text-lg">{story.body}</p>
                  <ul data-reveal-group className="mt-2 flex max-w-lg flex-col gap-2">
                    {story.points.map((point) => (
                      <li
                        key={point}
                        data-reveal-item
                        className="rounded-2xl bg-background/70 px-4 py-3 text-sm leading-relaxed lg:text-base">
                        {point}
                      </li>
                    ))}
                  </ul>
                </div>
                <div className="flex h-full items-end justify-center overflow-hidden">
                  <div className="w-full max-w-[340px] lg:max-w-[min(400px,calc((100svh-7.5rem)*0.6))]">
                    <Shot name={story.shot} alt={story.alt} className="-mb-[12%] w-full" />
                  </div>
                </div>
              </div>
            </article>
          ))}
        </div>
      </section>

      <section className="mx-auto w-full max-w-7xl px-6 pb-8 pt-28 lg:px-10 lg:pt-40">
        <h2 data-split className="mx-auto max-w-3xl text-balance text-center text-4xl font-semibold leading-[1.05] tracking-[-0.035em] sm:text-5xl lg:text-6xl">
          And the <span className="text-accent">small things</span> that make the walk easy.
        </h2>
        <ul data-reveal-group className="mt-14 grid gap-3 sm:grid-cols-2 lg:mt-20 lg:grid-cols-3 lg:gap-4">
          {DETAILS.map(({ icon: Icon, text }) => (
            <li key={text} data-reveal-item className="flex flex-col gap-6 rounded-[1.75rem] bg-surface-secondary p-6 lg:p-7">
              <span className="grid size-11 place-items-center rounded-full bg-background text-accent">
                <Icon className="size-5" aria-hidden />
              </span>
              <p className="text-base leading-relaxed">{text}</p>
            </li>
          ))}
        </ul>
      </section>

      <section className="px-3 py-20 sm:px-6 lg:py-28">
        <div
          data-reveal
          className="mx-auto grid w-full max-w-7xl gap-10 rounded-[2rem] bg-foreground px-6 py-14 text-background sm:px-12 lg:grid-cols-[0.9fr_1.1fr] lg:gap-20 lg:rounded-[2.5rem] lg:px-16 lg:py-20">
          <h2 className="text-balance text-4xl font-semibold leading-[1.05] tracking-[-0.035em] sm:text-5xl lg:text-6xl">
            Private by default.
          </h2>
          <div className="flex max-w-2xl flex-col gap-5 text-base leading-relaxed text-background/75 lg:text-lg">
            <p>The map, search, and directions work without an account, and the rooms you look up never leave your device.</p>
            <p>
              Sign in only if you want friends. Your school email is stored encrypted, friends see your name and username,
              and nobody sees where you are unless you join a meetup. When it ends, so does the sharing.
            </p>
            <Link
              href="/privacy"
              className="group mt-2 inline-flex h-11 w-fit items-center gap-2 rounded-full bg-background px-5 font-medium text-foreground outline-none transition-transform active:scale-[0.98] focus-visible:ring-2 focus-visible:ring-accent focus-visible:ring-offset-2 focus-visible:ring-offset-foreground">
              Read the privacy policy
              <ArrowRight className="size-4 transition-transform group-hover:translate-x-0.5" aria-hidden />
            </Link>
          </div>
        </div>
      </section>

      <section data-cta-until className="mx-auto flex w-full max-w-4xl flex-col items-center gap-9 px-6 pb-28 pt-8 text-center lg:pb-36">
        <h2 data-split className="text-balance text-4xl font-semibold leading-[1.04] tracking-[-0.04em] sm:text-6xl lg:text-7xl">
          Try it on your <span className="text-accent">way to class.</span>
        </h2>
        <div data-reveal className="flex flex-wrap items-center justify-center gap-3">
          <Link href="/" className={`${OPEN_MAP_CLASS} h-12 shrink-0 px-7 text-base`}>
            Open the map
          </Link>
          <AppStoreLink className="h-12 px-6 text-base" />
        </div>
      </section>

      <div data-cta className="site-cta fixed inset-x-4 bottom-[max(1rem,env(safe-area-inset-bottom))] z-30 sm:hidden">
        <Link href="/" className={`${OPEN_MAP_CLASS} h-13 w-full text-base shadow-xl`}>
          Open the map
        </Link>
      </div>
    </>
  );
}
