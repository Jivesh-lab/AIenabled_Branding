import type { Metadata } from "next";
import { Inter, Space_Grotesk } from "next/font/google";
import "./globals.css";
import AuthProvider from "@/components/providers/AuthProvider";
import { Toaster } from "sonner";
import AgentChatWidget from "@/components/AgentChatWidget";
import RouteProgress from "@/components/shared/RouteProgress";

const inter = Inter({
  variable: "--font-inter",
  subsets: ["latin"],
});

const spaceGrotesk = Space_Grotesk({
  variable: "--font-landing",
  subsets: ["latin"],
  display: "swap",
});

export const metadata: Metadata = {
  title: "DBIT | Incubation Centre",
  description:
    "The Don Bosco Institute of Technology Incubation Centre portal helps students and researchers submit proposals, follow reviews, track milestones, and coordinate mentorship.",
  keywords: ["DBIT", "DBIT Incubation Centre", "DBIT entrepreneurship", "researcher innovation", "startup incubation", "Idiot's Room"],
  icons: {
    icon: "/favicon.png?v=orbit_2026",
    shortcut: "/favicon.png?v=orbit_2026",
    apple: "/logo-mark.png?v=orbit_2026",
  },
  openGraph: {
    title: "DBIT | Incubation Centre",
    description: "Submit proposals and manage incubation projects at Don Bosco Institute of Technology, Mumbai.",
    type: "website",
  },
};

export default function RootLayout({ children }: { children: React.ReactNode }) {
  return (
    <html suppressHydrationWarning
      lang="en"
      className={`${inter.variable} ${spaceGrotesk.variable} h-full antialiased`}
    >
      <body className="min-h-full flex flex-col" suppressHydrationWarning>
        <RouteProgress />
        <AuthProvider>
          {children}
            <Toaster
              position="top-right"
              richColors
              closeButton
              duration={4000}
            />
            <AgentChatWidget />
          </AuthProvider>
      </body>
    </html>
  );
}
