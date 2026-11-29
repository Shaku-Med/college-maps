import type { ReactNode } from "react";

import { DocToc } from "@/components/doc-toc";
import { PageHero } from "@/components/page-hero";

/** A long read, like the privacy policy: a readable column, with the sections listed beside it on wide screens. */
export function DocPage({ title, intro, children }: { title: string; intro?: ReactNode; children: ReactNode }) {
  return (
    <div className="mx-auto w-full max-w-7xl px-3 pb-24 pt-4 sm:px-6 lg:pt-6">
      <PageHero title={title} intro={intro} />
      <div className="px-3 pt-14 sm:px-0 lg:grid lg:grid-cols-[minmax(0,1fr)_240px] lg:gap-20 lg:px-8 lg:pt-20">
        <article
          id="doc"
          className="flex max-w-3xl flex-col gap-10 [&_h2]:scroll-mt-24 lg:[&_h2]:text-xl lg:[&_li]:text-base lg:[&_p]:text-base">
          {children}
        </article>
        <aside className="hidden lg:block">
          <div className="sticky top-24">
            <DocToc articleId="doc" />
          </div>
        </aside>
      </div>
    </div>
  );
}
