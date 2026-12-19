import type { Metadata } from 'next';
import { RingBoard } from '../../components/boards/ring';

export const metadata: Metadata = {
  title: 'Ring',
  description:
    'What a press of a worn Bluetooth ring means, and which button is bound to what.',
};

export default function RingPage() {
  return <RingBoard />;
}
