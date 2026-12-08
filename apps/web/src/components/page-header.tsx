import { Nav } from './nav';

/**
 * Page header shared by the secondary pages, so the nav sits in the same place
 * everywhere and each page file stays layout only.
 */
export function PageHeader({ title, subtitle }: { title: string; subtitle: string }) {
  return (
    <header className="flex flex-wrap items-end justify-between gap-4 border-b border-line pb-4">
      <div>
        <h1 className="m-0 text-[1.5rem] font-bold">{title}</h1>
        <p className="mt-[0.15em] mb-0 max-w-[70ch] text-[0.95rem] text-muted">{subtitle}</p>
      </div>
      <Nav />
    </header>
  );
}
