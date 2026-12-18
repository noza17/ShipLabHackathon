import type { Metadata } from "next";
import { IBM_Plex_Mono, M_PLUS_1p, Syne } from "next/font/google";
import "./globals.css";

const mplus = M_PLUS_1p({
  variable: "--font-mplus",
  weight: ["500", "700", "800"],
  subsets: ["latin"],
  display: "swap",
  preload: false,
});

const syne = Syne({
  variable: "--font-syne",
  weight: "800",
  subsets: ["latin"],
  display: "swap",
});

const plexMono = IBM_Plex_Mono({
  variable: "--font-plex-mono",
  weight: "600",
  subsets: ["latin"],
  display: "swap",
});

export const metadata: Metadata = {
  title: "大喜利バトル",
  description: "技名ひとつで相手の HP を削る、1 対 1 の大喜利対戦ゲーム。",
};

export default function RootLayout({ children }: LayoutProps<"/">) {
  return (
    <html
      lang="ja"
      className={`${mplus.variable} ${syne.variable} ${plexMono.variable} h-full antialiased`}
    >
      <body className="flex min-h-full flex-col font-body text-on-surface">{children}</body>
    </html>
  );
}
