import type { Metadata } from 'next';
import { TranslateBoard } from '../../components/boards/translate';

export const metadata: Metadata = {
  title: 'Translate',
  description:
    'One large button: say a sentence and read it back in the other language, on a phone.',
};

export default function TranslatePage() {
  return <TranslateBoard />;
}
