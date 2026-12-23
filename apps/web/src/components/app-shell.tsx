/**
 * The frame every page is drawn inside: the product's name, the status line, the
 * list of sections, and the page itself.
 *
 * It is one component rather than a Next.js layout because `/` is a client page:
 * it needs the live engine state, and a client page cannot receive `children`
 * from a Root Layout page. So each page calls `useHud()` once for itself and
 * hands that same object to the shell — one connection per open tab, whatever
 * page it is on.
 *
 * The heading is not passed in: it comes from `nav.ts`, so a page's title, its
 * rail entry and its subtitle can never disagree.
 */
'use client';

import Link from 'next/link';
import { usePathname } from 'next/navigation';
import { useEffect, useRef, type ReactNode } from 'react';
import { isActive, railGroups, sectionFor } from './nav';
import { StatusBar } from './status-bar';
import { Notices } from './ui';
import type { Hud } from './use-hud';

/** A slogan the demo can show rather than say: see docs/BRANDING.md. */
const TAGLINE = 'Your camera. Your model. Nobody else’s cloud.';

export function AppShell({ hud, children }: { hud: Hud; children: ReactNode }) {
  const pathname = usePathname();
  const section = sectionFor(pathname);
  const main = useRef<HTMLElement>(null);
  /** The address this tab first opened; a first render has nothing to announce. */
  const firstPath = useRef(pathname);
  // Whether this server does conversations. Before the first snapshot the rail
  // assumes it does; the answer only ever changes how a row looks, never which
  // rows exist, so a late answer cannot disagree with the document this page came
  // in as. See `railSections`.
  const talk = hud.runtime?.talk.allowed ?? true;
  const conference = hud.runtime?.session.allowed ?? true;

  // Client navigation replaces `<main>` without moving anyone. A keyboard or
  // screen-reader user who chose a section stays where the old page was, so the
  // new page's heading is never read. Focus follows the address, once the tab has
  // navigated somewhere at least.
  useEffect(() => {
    if (firstPath.current === pathname) return;
    firstPath.current = pathname;
    main.current?.focus({ preventScroll: true });
  }, [pathname]);

  return (
    <div className="app-shell">
      <a
        href="#main"
        className="sr-only focus:not-sr-only focus:absolute focus:top-2 focus:left-2 focus:z-50"
      >
        Skip to this section
      </a>

      <header className="app-top">
        <div className="app-brand">
          <Link
            href="/"
            className="app-wordmark"
          >
            Privatic<em>Eye</em>
          </Link>
          <p className="app-tagline">{TAGLINE}</p>
        </div>
        <StatusBar hud={hud} />
      </header>

      <div className="app-body">
        <nav
          className="app-rail"
          aria-label="Sections"
        >
          {railGroups({ talk, conference }).map((group) => (
            <div
              className="app-rail-group"
              key={group.group}
            >
              <p
                className="app-rail-label"
                id={`rail-${group.group}`}
              >
                {group.label}
              </p>
              <ul
                role="list"
                aria-labelledby={`rail-${group.group}`}
              >
                {group.entries.map((entry) => (
                  <li key={entry.href}>
                    <Link
                      href={entry.href}
                      aria-current={
                        isActive(entry.href, pathname) ? 'page' : undefined
                      }
                      aria-disabled={entry.closed === null ? undefined : 'true'}
                      data-closed={entry.closed === null ? undefined : ''}
                      title={entry.closed ?? undefined}
                    >
                      {entry.label}
                    </Link>
                  </li>
                ))}
              </ul>
            </div>
          ))}
        </nav>

        <main
          id="main"
          className="app-main"
          ref={main}
          tabIndex={-1}
        >
          <h1 className="app-title">{section?.label ?? 'Not a section'}</h1>
          {section && <p className="app-subtitle">{section.hint}</p>}
          <Notices notices={hud.notices} />
          {children}
        </main>
      </div>
    </div>
  );
}
