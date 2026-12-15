import type { Metadata } from 'next';
import './globals.css';

export const metadata: Metadata = {
  title: 'Seasonal Operations Hub | Kawaii Slime Company',
  description:
    'Kawaii Slime Company Seasonal Operations Hub (KSC, Jellyland & TKC) — Single source of truth in Las Vegas PT.',
};

export default function RootLayout({
  children,
}: Readonly<{
  children: React.ReactNode;
}>) {
  return (
    <html lang="en">
      <body className="antialiased selection:bg-[#ffe6f0] selection:text-[#8a5d3b]">
        {children}
      </body>
    </html>
  );
}
