import type { Metadata } from 'next';
import { ConferenceViewer } from '../../../components/conference-viewer';

export const metadata: Metadata = {
  title: 'PrivaticEye · One language, full screen',
  description:
    'One language of the room, alone on the screen, for a second display.',
};

/**
 * The address a second screen is opened on.
 *
 * The language travels in the path rather than in a query string so the address
 * can be handed to somebody else, pasted into another browser, and reloaded
 * without losing what it shows. It is not a page in the navigation: it has no
 * app shell, and each open language links here from its own column.
 */
export default async function ConferenceChannelPage({
  params,
}: {
  params: Promise<{ channel: string }>;
}) {
  const { channel } = await params;
  return <ConferenceViewer channel={channel} />;
}
