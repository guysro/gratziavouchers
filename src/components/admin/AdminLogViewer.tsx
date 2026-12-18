import { useEffect, useRef, useState } from "react";
import { formatCurrency } from "../../utils/voucher";
import AdminPagination from "./AdminPagination";

interface LogEntry {
  id: string;
  at: string;
  event: string;
  outcome: "success" | "failure";
  [field: string]: unknown;
}

interface LogPage {
  logs: LogEntry[];
  page: number;
  total: number;
  totalPages: number;
}

const CATEGORIES = [
  { value: "", label: "הכל" },
  { value: "paypal", label: "תשלומים" },
  { value: "voucher", label: "שוברים" },
  { value: "whatsapp", label: "וואטסאפ" },
  { value: "admin", label: "ניהול" },
  { value: "server", label: "שגיאות שרת" },
];

const EVENT_LABELS: Record<string, string> = {
  "paypal.order.create": "יצירת הזמנת PayPal",
  "paypal.capture": "חיוב PayPal",
  "paypal.webhook": "Webhook של PayPal",
  "voucher.issue": "הנפקת שובר",
  "voucher.pdf.download": "הורדת שובר (לקוח)",
  "whatsapp.send": "שליחה בוואטסאפ",
  "whatsapp.delivery": "מסירת וואטסאפ",
  "whatsapp.webhook": "Webhook של וואטסאפ",
  "admin.login": "כניסת מנהל",
  "admin.logout": "יציאת מנהל",
  "admin.unauthorized": "גישה ללא התחברות",
  "admin.voucher.create": "יצירת שובר ידנית",
  "admin.voucher.redeem": "מימוש שובר",
  "admin.voucher.void": "ביטול שובר",
  "admin.voucher.pdf.download": "הורדת שובר (מנהל)",
  "admin.voucher.search": "חיפוש שוברים",
  "admin.whatsapp.resend": "שליחה חוזרת בוואטסאפ",
  "server.error": "שגיאת שרת",
};

const DETAIL_LABELS: Record<string, string> = {
  voucherCode: "שובר",
  orderId: "הזמנה",
  amount: "סכום",
  source: "מקור",
  trigger: "הופעל על ידי",
  eventType: "סוג אירוע",
  result: "תוצאה",
  reason: "סיבה",
  error: "שגיאה",
  orderStatus: "סטטוס הזמנה",
  captureStatus: "סטטוס חיוב",
  messageId: "מזהה הודעה",
  attempt: "ניסיון",
  method: "שיטה",
  path: "נתיב",
  ip: "IP",
};

const HIDDEN_FIELDS = new Set(["id", "at", "event", "outcome"]);

function formatDetail(field: string, value: unknown) {
  if (field === "amount" && typeof value === "number") {
    return formatCurrency(value);
  }
  return typeof value === "object" ? JSON.stringify(value) : String(value);
}

interface AdminLogViewerProps {
  onUnauthorized: () => void;
}

export default function AdminLogViewer({ onUnauthorized }: AdminLogViewerProps) {
  const [category, setCategory] = useState("");
  const [outcome, setOutcome] = useState("");
  const [query, setQuery] = useState("");
  const [appliedQuery, setAppliedQuery] = useState("");
  const [page, setPage] = useState(1);
  const [refresh, setRefresh] = useState(0);
  // The last completed request, tagged with the filters and page it was made
  // for. "Loading" is derived by comparing that tag with the current request,
  // so no state is set synchronously inside an effect.
  const [result, setResult] = useState<
    (LogPage & { key: string; error: string }) | null
  >(null);

  // Keep the latest callback without making it a fetch dependency: the parent
  // passes a new function on every render.
  const onUnauthorizedRef = useRef(onUnauthorized);
  useEffect(() => {
    onUnauthorizedRef.current = onUnauthorized;
  }, [onUnauthorized]);

  // Debounce the search box so typing does not send a request per key. A new
  // search starts again from the first page.
  useEffect(() => {
    const timeout = window.setTimeout(() => {
      setAppliedQuery(query.trim());
      setPage(1);
    }, 300);
    return () => window.clearTimeout(timeout);
  }, [query]);

  const requestKey = JSON.stringify([
    category,
    outcome,
    appliedQuery,
    page,
    refresh,
  ]);

  useEffect(() => {
    const controller = new AbortController();
    const params = new URLSearchParams({ page: String(page) });
    if (category) params.set("category", category);
    if (outcome) params.set("outcome", outcome);
    if (appliedQuery) params.set("q", appliedQuery);

    fetch(`/api/admin/logs?${params}`, { signal: controller.signal })
      .then(async (response) => {
        if (response.status === 401) {
          onUnauthorizedRef.current();
          return;
        }
        if (!response.ok) throw new Error("Log request failed");
        const data = (await response.json()) as LogPage;
        if (controller.signal.aborted) return;
        setResult({ key: requestKey, ...data, error: "" });
      })
      .catch(() => {
        if (controller.signal.aborted) return;
        setResult({
          key: requestKey,
          logs: [],
          page,
          total: 0,
          totalPages: 1,
          error: "לא ניתן לטעון את היומן כרגע.",
        });
      });
    return () => controller.abort();
  }, [category, outcome, appliedQuery, page, requestKey]);

  const logs = result?.logs ?? [];
  const error = result?.error ?? "";
  const loading = result?.key !== requestKey;

  return (
    <div className="admin-logs">
      <div className="admin-logs-filters">
        <label>
          <span>קטגוריה</span>
          <select
            value={category}
            onChange={(event) => {
              setCategory(event.target.value);
              setPage(1);
            }}
          >
            {CATEGORIES.map((option) => (
              <option key={option.value} value={option.value}>
                {option.label}
              </option>
            ))}
          </select>
        </label>
        <label>
          <span>תוצאה</span>
          <select
            value={outcome}
            onChange={(event) => {
              setOutcome(event.target.value);
              setPage(1);
            }}
          >
            <option value="">הכל</option>
            <option value="success">הצלחה</option>
            <option value="failure">כישלון</option>
          </select>
        </label>
        <label className="admin-logs-search">
          <span>קוד שובר או מזהה הזמנה</span>
          <input
            type="search"
            dir="ltr"
            value={query}
            maxLength={128}
            placeholder="GRZ-..."
            onChange={(event) => setQuery(event.target.value)}
          />
        </label>
        <button
          type="button"
          className="admin-logs-refresh"
          onClick={() => setRefresh((value) => value + 1)}
          disabled={loading}
        >
          רענון
        </button>
      </div>

      {error && (
        <p className="admin-message admin-message-error" role="alert">
          {error}
        </p>
      )}
      {!loading && !error && logs.length === 0 && (
        <p className="admin-message" role="status">
          אין רשומות מתאימות.
        </p>
      )}

      {logs.length > 0 && (
        <ol className="admin-log-list" aria-live="polite">
          {logs.map((entry) => (
            <li key={entry.id} className="admin-log-entry">
              <div className="admin-log-heading">
                <strong>{EVENT_LABELS[entry.event] ?? entry.event}</strong>
                <span className={`log-outcome ${entry.outcome}`}>
                  {entry.outcome === "success" ? "הצלחה" : "כישלון"}
                </span>
                <time dateTime={entry.at}>
                  {new Date(entry.at).toLocaleString("he-IL")}
                </time>
              </div>
              <dl className="admin-log-details">
                {Object.entries(entry)
                  .filter(
                    ([field, value]) =>
                      !HIDDEN_FIELDS.has(field) &&
                      value !== null &&
                      value !== undefined &&
                      value !== "",
                  )
                  .map(([field, value]) => (
                    <div key={field}>
                      <dt>{DETAIL_LABELS[field] ?? field}</dt>
                      <dd dir="ltr">{formatDetail(field, value)}</dd>
                    </div>
                  ))}
              </dl>
            </li>
          ))}
        </ol>
      )}

      {loading && (
        <p className="admin-message" role="status">
          טוענים...
        </p>
      )}
      {result && (
        <AdminPagination
          page={page}
          totalPages={result.totalPages}
          total={result.total}
          disabled={loading}
          onChange={setPage}
        />
      )}
    </div>
  );
}
