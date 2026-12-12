import type { Metadata } from 'next';
import { RecordBoard } from '../../components/boards/record';

export const metadata: Metadata = {
  title: 'Record',
  description:
    'Every analysed picture, the words it was asked with and the answer, in a file on this machine.',
};

export default function RecordPage() {
  return <RecordBoard />;
}
