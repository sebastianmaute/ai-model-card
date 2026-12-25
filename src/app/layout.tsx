import type { Metadata } from "next";
import { connection } from "next/server";
import { StyleNonce } from "@/components/style-nonce";
import "./globals.css";

export const metadata: Metadata = {
  title: { default: "Model Card Registry", template: "%s | Model Card Registry" },
  description: "Model documentation and approved model versions",
};

export default async function RootLayout({ children }: LayoutProps<"/">) {
  // Renders every page per request, because the security policy's nonce is new each time.
  await connection();
  return (
    <html lang="en" className="h-full antialiased">
      <body className="flex min-h-full flex-col wrap-break-word">
        <StyleNonce />
        {children}
      </body>
    </html>
  );
}
