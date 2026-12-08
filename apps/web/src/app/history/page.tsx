/**
 * `/history` - the record page.
 *
 * The server renders the shell only; every row is fetched by the client from
 * `/api/history`, so this page needs no engine and no database handle.
 */
import { HistoryBrowser } from '../../components/history-browser';
import { PageHeader } from '../../components/page-header';

export const metadata = { title: 'Record - PrivaticEye' };

export default function HistoryPage() {
  return (
    <div className="mx-auto flex max-w-[1100px] flex-col gap-4 p-4">
      <PageHeader
        title="Record"
        subtitle="Every analysed frame: the picture, the prompt that was actually sent, and the words that came back."
      />
      <HistoryBrowser />
    </div>
  );
}
