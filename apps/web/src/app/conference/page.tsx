import type { Metadata } from 'next';
import { ConferenceBoard } from '../../components/boards/conference';

export const metadata: Metadata = {
  title: 'Conference',
  description:
    'One room talked through: captions in several languages at once, each person reading their own.',
};

export default function ConferencePage() {
  return <ConferenceBoard />;
}
