/**
 * Root layout.
 *
 * The document is `lang="en"` and the theme colour matches the dark HUD so a
 * phone does not flash white. Everything interactive lives under `page.tsx`.
 */
import type { Metadata, Viewport } from 'next';
import './globals.css';

export const metadata: Metadata = {
  title: 'PrivaticEye — assistive vision',
  description:
    'One sentence describing what the camera sees, spoken out loud. Runs entirely on your own machine.',
};

export const viewport: Viewport = {
  themeColor: '#101014',
  width: 'device-width',
  initialScale: 1,
};

export default function RootLayout({ children }: { children: React.ReactNode }) {
  return (
    <html lang="en">
      <body>{children}</body>
    </html>
  );
}
