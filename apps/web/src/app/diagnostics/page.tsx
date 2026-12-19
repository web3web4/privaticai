import type { Metadata } from 'next';
import { DiagnosticsBoard } from '../../components/boards/diagnostics';

export const metadata: Metadata = {
  title: 'Diagnostics',
  description:
    'The environment check, the counters, and what the engine is configured with now.',
};

export default function DiagnosticsPage() {
  return <DiagnosticsBoard />;
}
