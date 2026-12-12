/**
 * `/` — the live view.
 *
 * A server component only for its document title: the view itself needs the
 * engine's live state, so it is a client board that opens the one event stream
 * this tab uses.
 */
import type { Metadata } from 'next';
import { LiveBoard } from '../components/boards/live';

export const metadata: Metadata = {
  // The root layout's title template does not apply to this segment, so the
  // landing page spells its own title out.
  title: { absolute: 'PrivaticEye — assistive vision' },
  description:
    'The picture the engine is looking at and the sentence it said, with the mode, the pace and the record next to them.',
};

export default function LivePage() {
  return <LiveBoard />;
}
