import Link from "next/link";
import { SignOutButton } from "@/components/sign-out-button";
import type { Role } from "@/domain/lifecycle";

type NavLink = Readonly<{ href: "/" | "/review" | "/users" | "/settings" | "/integrity" | "/account"; label: string; roles?: readonly Role[] }>;

const LINKS: readonly NavLink[] = [
  { href: "/", label: "Registry" },
  { href: "/review", label: "Review queue", roles: ["approver", "admin"] },
  { href: "/integrity", label: "Integrity", roles: ["approver", "admin"] },
  { href: "/users", label: "Users", roles: ["admin"] },
  { href: "/settings", label: "Settings", roles: ["admin"] },
  { href: "/account", label: "Account" },
];

export function AppNav({ role }: { role: Role }) {
  return (
    <header className="border-b bg-card">
      <div className="mx-auto flex max-w-7xl flex-wrap items-center gap-x-6 gap-y-2 px-4 py-3">
        <span className="font-semibold text-primary">Model Card Registry</span>
        <nav aria-label="Main" className="flex flex-1 flex-wrap gap-4 text-sm">
          {LINKS.filter((link) => !link.roles || link.roles.includes(role)).map((link) => (
            <Link key={link.href} href={link.href} className="rounded-sm underline-offset-4 hover:underline">
              {link.label}
            </Link>
          ))}
        </nav>
        <SignOutButton />
      </div>
    </header>
  );
}
