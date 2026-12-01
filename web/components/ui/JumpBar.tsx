'use client';

import { useEffect, useLayoutEffect, useRef, useState } from 'react';

/**
 * A row of links to the tab's sections, for long tabs: it finds the tab's section cards itself
 * (SectionCard's .section-card, labelled by its jumpLabel or its title) as they load, and lists
 * them once there are two or more; its row is there from the start, so the page doesn't shift down. It stays pinned as you scroll, just below the site header where
 * that is pinned (wider screens) and at the top of the screen otherwise (phones), highlights the
 * section you're reading (scroll-spy) and keeps that link in view. A link lands just below it.
 */
export default function JumpBar() {
  const ref = useRef<HTMLElement | null>(null);
  const [sections, setSections] = useState<Array<{ el: HTMLElement; label: string }>>([]);
  // Where the bar pins: below the site header when that is pinned
  const [pinTop, setPinTop] = useState(0);
  const [active, setActive] = useState(-1);

  // Find the sections: first before the tab is painted (so the bar is in place on the first frame
  // and nothing below it shifts), then again as sections load
  useLayoutEffect(() => {
    const tab = ref.current?.parentElement;
    if (!tab) return;
    const read = () => {
      const cards = [...tab.querySelectorAll<HTMLElement>('.section-card')]
        // Top-level cards only (not one inside another, or inside a dialog)
        .filter((el) => !el.parentElement?.closest('.section-card') && !el.closest('[role="dialog"]'))
        .map((el) => ({ el, label: el.dataset.jump || el.querySelector('h2')?.textContent?.trim() || '' }))
        .filter((s) => s.label);
      setSections((prev) => (prev.length === cards.length && prev.every((p, i) => p.el === cards[i].el && p.label === cards[i].label) ? prev : cards));
    };
    read();
    // Later changes: a short timer rather than an animation frame, which browsers pause while hidden
    let timer = 0;
    const scan = () => {
      window.clearTimeout(timer);
      timer = window.setTimeout(read, 50);
    };
    const observer = new MutationObserver(scan);
    observer.observe(tab, { childList: true, subtree: true });
    return () => {
      observer.disconnect();
      window.clearTimeout(timer);
    };
  }, []);

  // Pin below the site header while it is pinned (its height changes with the screen)
  useEffect(() => {
    const header = document.querySelector<HTMLElement>('header.site-header');
    if (!header) return;
    const measure = () => setPinTop(getComputedStyle(header).position === 'sticky' ? header.getBoundingClientRect().height : 0);
    measure();
    const ro = new ResizeObserver(measure);
    ro.observe(header);
    window.addEventListener('resize', measure);
    return () => {
      ro.disconnect();
      window.removeEventListener('resize', measure);
    };
  }, []);

  // The section being read: the last one whose top has passed just under the bar (the last one at the page's end)
  useEffect(() => {
    if (sections.length < 2) return;
    // A handful of measurements, so straight from the scroll event (an animation frame would pause while hidden)
    const update = () => {
      const line = pinTop + (ref.current?.getBoundingClientRect().height ?? 0) + 48;
      const atEnd = window.innerHeight + window.scrollY >= document.documentElement.scrollHeight - 4;
      // The first section until another reaches the bar
      let current = 0;
      sections.forEach((s, i) => {
        if (s.el.getBoundingClientRect().top <= line) current = i;
      });
      setActive(atEnd ? sections.length - 1 : current);
    };
    update();
    window.addEventListener('scroll', update, { passive: true });
    window.addEventListener('resize', update);
    return () => {
      window.removeEventListener('scroll', update);
      window.removeEventListener('resize', update);
    };
  }, [sections, pinTop]);

  // Keep the current link in view along the bar (the bar scrolls sideways, never the page)
  useEffect(() => {
    const nav = ref.current;
    const chip = active >= 0 ? (nav?.children[active] as HTMLElement | undefined) : undefined;
    if (!nav || !chip) return;
    const left = chip.offsetLeft - nav.clientWidth / 2 + chip.offsetWidth / 2;
    nav.scrollTo({ left: Math.max(0, left), behavior: 'smooth' });
  }, [active]);

  const jump = (target: HTMLElement, i: number) => {
    const offset = pinTop + (ref.current?.getBoundingClientRect().height ?? 0) + 12;
    setActive(i);
    window.scrollTo({ top: target.getBoundingClientRect().top + window.scrollY - offset, behavior: 'smooth' });
  };

  return (
    <nav
      ref={ref}
      aria-label="Sections"
      style={{ top: pinTop }}
      // Always there, at a fixed height, so nothing below moves as the tab's sections load in
      className="sticky z-30 -mx-2 flex min-h-[2.75rem] items-center gap-1.5 overflow-x-auto bg-[var(--background)]/90 px-2 py-2 backdrop-blur sm:-mx-6 sm:px-6 lg:-mx-8 lg:px-8"
    >
      {sections.length >= 2 && sections.map(({ el, label }, i) => (
        <button
          key={`${i}-${label}`}
          type="button"
          onClick={() => jump(el, i)}
          aria-current={i === active ? 'true' : undefined}
          className={`shrink-0 whitespace-nowrap rounded-full border px-3 py-1 text-xs font-semibold transition-colors ${
            i === active
              ? 'border-transparent bg-[var(--info-bg)] text-[var(--info-text)]'
              : 'border-[var(--border)] bg-[var(--surface)] text-[var(--muted)] hover:text-[var(--foreground)]'
          }`}
        >
          {label}
        </button>
      ))}
    </nav>
  );
}
