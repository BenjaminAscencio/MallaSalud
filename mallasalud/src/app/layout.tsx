import type { Metadata } from "next";
import { Geist, Geist_Mono } from "next/font/google";
import { DemoModeProvider } from "@/frontend/components/demo/DemoModeProvider";
import "./globals.css";

const geistSans = Geist({
  variable: "--font-geist-sans",
  subsets: ["latin"],
});

const geistMono = Geist_Mono({
  variable: "--font-geist-mono",
  subsets: ["latin"],
});

export const metadata: Metadata = {
  title: "MallaSalud - Sistema de Agendamiento CESFAM",
  description: "Sistema integral de agendamiento y gestión de citas médicas para CESFAM",
};

export default function RootLayout({
  children,
}: Readonly<{
  children: React.ReactNode;
}>) {
  return (
    <html
      lang="es"
      data-scroll-behavior="smooth"
      className={`${geistSans.variable} ${geistMono.variable} layout-html`}
    >
      <body className="layout-body">
        <DemoModeProvider>{children}</DemoModeProvider>
      </body>
    </html>
  );
}
