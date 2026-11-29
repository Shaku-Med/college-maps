"use client";

import { gsap } from "gsap";
import { ScrollTrigger } from "gsap/ScrollTrigger";
import { SplitText } from "gsap/SplitText";
import { usePathname } from "next/navigation";
import { useLayoutEffect, useRef, type ReactNode } from "react";

gsap.registerPlugin(ScrollTrigger, SplitText);
// A phone's address bar sliding away resizes the page; recalculating then made everything hop.
ScrollTrigger.config({ ignoreMobileResize: true });

const EASE = "power3.out";
// Scroll linked motion trails the wheel by a beat, so a notched mouse wheel glides instead of stepping.
const SCRUB = 0.8;
// Anything already on screen when the page opens stays put, so the first paint never blinks out and back in.
const inView = (el: Element) => el.getBoundingClientRect().top < window.innerHeight * 0.92;

/**
 * Scroll effects for the site pages, driven by data attributes on server rendered markup:
 * data-reveal, data-reveal-group with data-reveal-item children, data-split, data-parallax="0.2", data-sheet, data-cta-after.
 * Nothing is hidden without JavaScript or with reduced motion.
 */
export function ScrollMotion({ children }: { children: ReactNode }) {
  const root = useRef<HTMLDivElement>(null);
  const pathname = usePathname();

  useLayoutEffect(() => {
    const scope = root.current;
    if (!scope) return;
    const mm = gsap.matchMedia();

    mm.add("(prefers-reduced-motion: no-preference)", () => {
      const q = gsap.utils.selector(scope);

      for (const el of q<HTMLElement>("[data-split]")) {
        if (inView(el)) continue;
        SplitText.create(el, {
          type: "lines",
          mask: "lines",
          autoSplit: true,
          onSplit: (split) =>
            gsap.from(split.lines, {
              yPercent: 105,
              duration: 0.9,
              ease: EASE,
              stagger: 0.08,
              scrollTrigger: { trigger: el, start: "top 85%", once: true },
            }),
        });
      }

      // The fade gets its own gentle curve; sharing the slide's ease made opacity snap most of the way in at once.
      const rise = (targets: HTMLElement[], stagger = 0) =>
        gsap
          .timeline()
          .to(targets, { opacity: 1, duration: 1.2, ease: "sine.out", stagger }, 0)
          .to(targets, { y: 0, duration: 1.1, ease: EASE, stagger }, 0);

      const reveals = q<HTMLElement>("[data-reveal]").filter((el) => !inView(el));
      gsap.set(reveals, { opacity: 0, y: 24 });
      for (const el of reveals) {
        ScrollTrigger.create({ trigger: el, start: "top 95%", once: true, onEnter: () => rise([el]) });
      }

      for (const group of q<HTMLElement>("[data-reveal-group]")) {
        const items = [...group.querySelectorAll<HTMLElement>("[data-reveal-item]")].filter((item) => !inView(item));
        if (items.length === 0) continue;
        gsap.set(items, { opacity: 0, y: 20 });
        ScrollTrigger.batch(items, { start: "top 96%", once: true, onEnter: (batch) => rise(batch as HTMLElement[], 0.07) });
      }

      for (const el of q<HTMLElement>("[data-parallax]")) {
        const depth = Number(el.dataset.parallax);
        if (!Number.isFinite(depth) || depth === 0) continue;
        const trigger = el.closest("[data-parallax-scope]") ?? el;
        // Starting from rest where the page opens, so nothing snaps sideways the moment the script loads.
        gsap.to(el, {
          yPercent: depth * 100,
          ease: "none",
          force3D: true,
          scrollTrigger: { trigger, start: inView(trigger) ? 0 : "top bottom", end: "bottom top", scrub: SCRUB },
        });
      }

      // Each sheet settles back and dims a little as the next one slides up over it.
      const sheets = q<HTMLElement>("[data-sheet]");
      sheets.forEach((sheet, index) => {
        const next = sheets[index + 1];
        if (!next) return;
        gsap.to(sheet, {
          scale: 0.95,
          ease: "none",
          force3D: true,
          scrollTrigger: { trigger: next, start: "top bottom", end: "top 25%", scrub: SCRUB },
        });
      });
    });

    // The floating button is a shortcut, not motion, so it shows with reduced motion too.
    const cta = scope.querySelector<HTMLElement>("[data-cta]");
    const after = scope.querySelector<HTMLElement>("[data-cta-after]");
    const ctaTrigger =
      cta && after
        ? ScrollTrigger.create({
            trigger: after,
            start: "bottom 20%",
            endTrigger: scope.querySelector("[data-cta-until]") ?? undefined,
            end: "top bottom",
            toggleClass: { targets: cta, className: "is-shown" },
          })
        : undefined;

    return () => {
      ctaTrigger?.kill();
      mm.revert();
    };
  }, [pathname]);

  return (
    <div ref={root} className="contents">
      {children}
    </div>
  );
}
