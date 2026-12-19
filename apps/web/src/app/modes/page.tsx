import type { Metadata } from 'next';
import { ModesBoard } from '../../components/boards/modes';

export const metadata: Metadata = {
  title: 'Modes',
  description:
    'What the engine looks for, how often it looks, and whether a repeat is spoken.',
};

export default function ModesPage() {
  return <ModesBoard />;
}
