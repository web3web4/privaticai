/**
 * Root layout.
 *
 * The document is `lang="en"`: the product answers in four languages, this page
 * is written in one. There is no theme-colour override because the page has no
 * chrome to blend with, and nothing interactive, so this file and `page.tsx`
 * are the whole site.
 */
import type { Metadata } from 'next';
import './globals.css';

export const metadata: Metadata = {
  metadataBase: new URL('https://privaticeye.com'),
  title: 'PrivaticEye — assistive vision that runs on your own machine',
  description:
    'A camera, a vision model you run yourself, and one short spoken sentence about what is in front of you. Nothing is uploaded, and there is no account.',
};

export default function RootLayout({
  children,
}: {
  children: React.ReactNode;
}) {
  return (
    <html lang="en">
      <body>{children}</body>
    </html>
  );
}
