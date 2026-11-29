import type { ReactNode } from "react";

/** The opening of a site page: a soft rounded panel with the title, like the sheets on the About page. */
export function PageHero({
  title,
  intro,
  above,
  children,
  className = "",
}: {
  title: ReactNode;
  intro?: ReactNode;
  above?: ReactNode;
  children?: ReactNode;
  className?: string;
}) {
  return (
    <header className={`relative isolate overflow-hidden rounded-[2rem] bg-surface-secondary px-6 py-12 sm:px-10 lg:rounded-[2.5rem] lg:px-14 lg:py-16 ${className}`}>
      <div aria-hidden className="page-hero-rings pointer-events-none absolute -right-24 -top-24 -z-10 size-[26rem] text-accent" />
      <div className="flex max-w-3xl flex-col gap-5">
        {above ? <div className="site-rise">{above}</div> : null}
        <h1 className="site-rise text-balance text-4xl font-semibold leading-[1.04] tracking-[-0.035em] sm:text-5xl lg:text-6xl" style={{ animationDelay: "60ms" }}>
          {title}
        </h1>
        {intro ? (
          <p className="site-rise max-w-2xl text-pretty text-base leading-relaxed text-muted lg:text-lg" style={{ animationDelay: "140ms" }}>
            {intro}
          </p>
        ) : null}
        {children ? (
          <div className="site-rise" style={{ animationDelay: "220ms" }}>
            {children}
          </div>
        ) : null}
      </div>
    </header>
  );
}
