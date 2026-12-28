import type { Metadata } from 'next'
import { Inter } from 'next/font/google'
import '@/globals.css'
import '@radix-ui/themes/styles.css'

const inter = Inter({ subsets: ['latin'] })

export const metadata: Metadata = {
  title: 'Logosophe',
  description: 'Logosophe - Your Writing Companion',
}

export default async function InternationalizedLayout({
  children,
  params,
}: {
  children: React.ReactNode
  params: Promise<{ lang: string }>
}) {
  // The root layout owns preferences and translation providers for every route.
  // A second provider here would race the root's account-preference request.
  return children;
} 