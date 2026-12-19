import type { Metadata } from 'next';
import { SetupBoard } from '../../components/boards/setup';

export const metadata: Metadata = {
  title: 'Setup',
  description:
    'The camera, model and address the engine runs on, and what this machine remembers.',
};

export default function SetupPage() {
  return <SetupBoard />;
}
