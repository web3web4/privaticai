import type { Metadata } from 'next';
import { TalkBoard } from '../../components/boards/talk';

export const metadata: Metadata = {
  title: 'Talk',
  description:
    'Say one sentence and get it back in the other language, spoken and written, on this machine.',
};

export default function TalkPage() {
  return <TalkBoard />;
}
