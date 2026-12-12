import type { Metadata } from 'next';
import { VoiceBoard } from '../../components/boards/voice';

export const metadata: Metadata = {
  title: 'Voice',
  description:
    'The language an answer comes in, the voice that reads it, and the Arabic vowelling pass.',
};

export default function VoicePage() {
  return <VoiceBoard />;
}
