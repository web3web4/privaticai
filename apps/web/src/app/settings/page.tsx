/**
 * `/settings` - the controls page.
 *
 * Layout only. The form is a client component that drives the running session
 * through `/api/command`, so this page needs no engine and no database handle.
 */
import type { Metadata } from 'next';
import { PageHeader } from '../../components/page-header';
import { SettingsForm } from '../../components/settings-form';

export const metadata: Metadata = { title: 'Settings - PrivaticEye' };

export default function SettingsPage() {
  return (
    <div className="mx-auto flex max-w-[1100px] flex-col gap-4 p-4">
      <PageHeader
        title="Settings"
        subtitle="Everything the command line can be started with, changed here while it runs."
      />
      <SettingsForm />
    </div>
  );
}
