import Link from "next/link";

type PaginationProps = Readonly<{
  /** For example "120 versions". */
  summary: string;
  total: number;
  pageSize: number;
  page: number;
  hrefOf: (page: number) => string;
}>;

export function Pagination({ summary, total, pageSize, page, hrefOf }: PaginationProps) {
  const pages = Math.max(1, Math.ceil(total / pageSize));
  return (
    <nav aria-label="Pages" className="flex items-center gap-4 text-sm">
      <span>
        {summary}, page {page} of {pages}
      </span>
      {page > 1 && (
        <Link href={hrefOf(page - 1)} className="text-primary underline">
          Previous page
        </Link>
      )}
      {page < pages && (
        <Link href={hrefOf(page + 1)} className="text-primary underline">
          Next page
        </Link>
      )}
    </nav>
  );
}

/** The page number from an address, which can contain anything. */
export function pageOf(value: string | string[] | undefined, total: number, pageSize: number): number {
  const page = typeof value === "string" && /^\d{1,6}$/.test(value) ? Number(value) : 1;
  return Math.min(Math.max(1, page), Math.max(1, Math.ceil(total / pageSize)));
}
