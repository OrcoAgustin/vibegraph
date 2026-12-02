import type { Metadata } from "next";
import "./globals.css";

export const metadata: Metadata = {
  title: "Red de gustos",
  description: "Recomendaciones cruzadas entre música, pelis, series, anime y libros",
};

export default function RootLayout({ children }: LayoutProps<"/">) {
  return (
    <html lang="es" className="h-full antialiased">
      <body className="flex min-h-full flex-col bg-neutral-950 text-neutral-100">{children}</body>
    </html>
  );
}
