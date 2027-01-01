import type { Metadata } from 'next';
import './globals.css';

export const metadata: Metadata = {
  title: 'PrivaticAI setup agent',
  description: 'Local approved setup for PrivaticEye',
};

export default function RootLayout({
  children,
}: Readonly<{ children: React.ReactNode }>) {
  return (
    <html lang="en">
      <body>{children}</body>
    </html>
  );
}
