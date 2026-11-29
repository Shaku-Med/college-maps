import type { Metadata } from "next";

import { ReportProblemForm } from "@/components/report-problem-form";
import { CAMPUS, getPlace } from "@/data/campus";
import { isProblemKind } from "@/lib/problem-reports";

const { app } = CAMPUS;

export const metadata: Metadata = {
  title: "Report a problem",
  description: `Tell us when something in ${app.name} is broken, a place is wrong, or you have an idea.`,
  alternates: { canonical: "/report-problem" },
  robots: { index: false, follow: true },
};

type Search = { place?: string | string[]; kind?: string | string[] };

const firstParam = (value: string | string[] | undefined) => (Array.isArray(value) ? value[0] : value);

export default async function ReportProblemPage({ searchParams }: { searchParams: Promise<Search> }) {
  const params = await searchParams;
  const place = getPlace(firstParam(params.place));
  const kind = firstParam(params.kind);

  return (
    <div className="mx-auto grid w-full max-w-7xl gap-10 px-6 pb-24 pt-14 lg:grid-cols-[minmax(0,1fr)_minmax(0,1.1fr)] lg:gap-20 lg:px-10 lg:pt-20">
      <header className="flex flex-col gap-4 lg:sticky lg:top-24 lg:self-start">
        <h1 className="site-rise text-balance text-4xl font-semibold leading-[1.04] tracking-[-0.035em] sm:text-5xl lg:text-6xl">
          Report a problem
        </h1>
        <p className="site-rise max-w-md text-base leading-relaxed text-muted lg:text-lg" style={{ animationDelay: "80ms" }}>
          Something broken, a building in the wrong spot, or an idea? Tell us and we will look into it.
        </p>
        <ul className="site-rise mt-2 flex max-w-md flex-col gap-2 text-sm leading-relaxed" style={{ animationDelay: "160ms" }}>
          <li className="rounded-2xl bg-surface-secondary px-4 py-3">Pick a place and it goes along with the report, so a fix lands in the right spot.</li>
          <li className="rounded-2xl bg-surface-secondary px-4 py-3">Turn on email only if you want an answer. Otherwise we never write to you about it.</li>
          <li className="rounded-2xl bg-surface-secondary px-4 py-3">Reports come from signed-in students, which keeps the inbox free of spam.</li>
        </ul>
      </header>

      <div className="site-rise rounded-[2rem] border border-separator bg-surface p-6 sm:p-8" style={{ animationDelay: "120ms" }}>
        <ReportProblemForm initialPlaceId={place?.id} initialKind={isProblemKind(kind) ? kind : place ? "map" : "bug"} />
      </div>
    </div>
  );
}
