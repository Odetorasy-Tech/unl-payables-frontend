import type { Metadata } from "next";
import Link from "next/link";
import "./globals.css";

export const metadata: Metadata = {
  title: "Uniterm Payables",
  description: "Uniterm Nigeria Limited - Finance Dept (Accounts Payables)",
};

// Pages added later go here.
const NAV = [{ href: "/advices", label: "Payment Advices" }];

export default function RootLayout({ children }: { children: React.ReactNode }) {
  return (
    <html lang="en">
      <body>
        <div className="page">
          <header className="topbar">
            {/* eslint-disable-next-line @next/next/no-img-element */}
            <img src="/logo.png" alt="Uniterm Nigeria Limited" />
            <div>
              <h1>Uniterm Payables</h1>
              <p>Finance Dept (Accounts Payables)</p>
            </div>
            <nav>
              {NAV.map((n) => (
                <Link key={n.href} href={n.href}>
                  {n.label}
                </Link>
              ))}
            </nav>
          </header>
          {children}
        </div>
      </body>
    </html>
  );
}
