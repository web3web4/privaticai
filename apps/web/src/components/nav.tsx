/**
 * The three pages of the host: the live view, the record, the settings.
 *
 * Links rather than buttons because each one is a page. The current page is
 * marked with `aria-current` so it is announced, not only coloured.
 */
'use client';

import Link from 'next/link';
import { usePathname } from 'next/navigation';

const PAGES = [
  { href: '/', label: 'Live' },
  { href: '/history', label: 'Record' },
  { href: '/settings', label: 'Settings' },
];

export function Nav() {
  const pathname = usePathname();
  return (
    <nav
      aria-label="Sections"
      className="flex flex-wrap gap-px overflow-hidden rounded-card border border-line bg-line"
    >
      {PAGES.map((page) => {
        const current = page.href === '/' ? pathname === '/' : pathname.startsWith(page.href);
        return (
          <Link
            key={page.href}
            href={page.href}
            aria-current={current ? 'page' : undefined}
            className={`flex min-h-11 items-center px-[1.1em] py-[0.5em] font-bold no-underline ${
              current ? 'bg-raised text-fg' : 'bg-panel text-muted hover:text-fg'
            }`}
          >
            {page.label}
          </Link>
        );
      })}
    </nav>
  );
}
