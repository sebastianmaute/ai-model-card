import Link from "next/link";

export function NotFoundMessage() {
  return (
    <div className="flex flex-col gap-2 py-10 text-center">
      <h1 className="text-2xl font-semibold">Page not found</h1>
      <p className="text-muted-foreground">It does not exist, or you do not have access to it.</p>
      <p>
        <Link href="/" className="text-primary underline underline-offset-4">
          Go to the registry
        </Link>
      </p>
    </div>
  );
}
