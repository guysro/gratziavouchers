interface AdminPaginationProps {
  page: number;
  totalPages: number;
  total: number;
  disabled?: boolean;
  onChange: (page: number) => void;
}

/** Previous / next page controls with a "page X of Y" label (RTL layout). */
export default function AdminPagination({
  page,
  totalPages,
  total,
  disabled = false,
  onChange,
}: AdminPaginationProps) {
  if (totalPages <= 1) return null;

  return (
    <nav className="admin-pagination" aria-label="דפדוף">
      <button
        type="button"
        onClick={() => onChange(page - 1)}
        disabled={disabled || page <= 1}
      >
        הקודם
      </button>
      <span aria-live="polite">
        עמוד {page} מתוך {totalPages} · {total} תוצאות
      </span>
      <button
        type="button"
        onClick={() => onChange(page + 1)}
        disabled={disabled || page >= totalPages}
      >
        הבא
      </button>
    </nav>
  );
}
