interface AdminPaginationProps {
  page: number;
  totalPages: number;
  total: number;
  disabled?: boolean;
  onChange: (page: number) => void;
}

/**
 * Previous / next page controls with a "page X of Y · N results" label (RTL
 * layout). Shown whenever there are results, so the total is always visible;
 * the buttons are disabled when there is no page to move to.
 */
export default function AdminPagination({
  page,
  totalPages,
  total,
  disabled = false,
  onChange,
}: AdminPaginationProps) {
  if (total === 0) return null;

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
