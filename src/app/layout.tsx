import type { Metadata } from "next";
import type { ReactNode } from "react";
import "./globals.css";
import { Nav } from "@/components/ui";

export const metadata: Metadata = {
  title: "FindSupervisors — find funded PhD supervisors",
  description:
    "Find PhD supervisors with public signs of active research and funding, then draft personal sponsorship emails. Built with free tools.",
};

export default function RootLayout({ children }: { children: ReactNode }) {
  return (
    <html lang="en">
      <body className="min-h-screen">
        <Nav />
        <main className="mx-auto w-full max-w-6xl px-4 pb-24 pt-6 sm:px-6">{children}</main>
      </body>
    </html>
  );
}
