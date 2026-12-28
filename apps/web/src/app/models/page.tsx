import type { Metadata } from 'next';
import { ModelsBoard } from '../../components/boards/models';

export const metadata: Metadata = {
  title: 'Models',
  description:
    'Which model hears, translates, vowels and speaks, and which can be downloaded.',
};

export default function ModelsPage() {
  return <ModelsBoard />;
}
