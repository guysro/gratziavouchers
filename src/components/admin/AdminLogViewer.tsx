import { useCallback, useEffect, useRef, useState } from "react";
import { formatCurrency } from "../../utils/voucher";

interface LogEntry {
  id: string;
  at: string;
  event: string;
  outcome: "success" | "failure";
  [field: string]: unknown;
}

interface LogPage {
  logs: LogEntry[];
  nextBefore: string | null;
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
  const [refresh, setRefresh] = useState(0);
  // The result of the last completed first-page request, tagged with the
  // filters it was made for. "Loading" is derived by comparing that tag with
  // the current filters, so no state is set synchronously inside an effect.
  const [result, setResult] = useState<{
    key: string;
    logs: LogEntry[];
    nextBefore: string | null;
    error: string;
  } | null>(null);
  const [loadingMore, setLoadingMore] = useState(false);

  // Keep the latest callback without making it a fetch dependency: the parent
  // passes a new function on every render.
  const onUnauthorizedRef = useRef(onUnauthorized);
  useEffect(() => {
    onUnauthorizedRef.current = onUnauthorized;
  }, [onUnauthorized]);

  // Debounce the search box so typing does not send a request per key.
  useEffect(() => {
    const timeout = window.setTimeout(() => setAppliedQuery(query.trim()), 300);
    return () => window.clearTimeout(timeout);
  }, [query]);

  const requestKey = JSON.stringify([category, outcome, appliedQuery, refresh]);

  const fetchPage = useCallback(
    async (before: string | null, signal?: AbortSignal) => {
      const params = new URLSearchParams();
      if (category) params.set("category", category);
      if (outcome) params.set("outcome", outcome);
      if (appliedQuery) params.set("q", appliedQuery);
      if (before) params.set("before", before);
      const response = await fetch(`/api/admin/logs?${params}`, { signal });
      if (response.status === 401) {
        onUnauthorizedRef.current();
        return null;
      }
      if (!response.ok) throw new Error("Log request failed");
      return (await response.json()) as LogPage;
    },
    [category, outcome, appliedQuery],
  );

  useEffect(() => {
    const controller = new AbortController();
    fetchPage(null, controller.signal)
      .then((page) => {
        if (!page || controller.signal.aborted) return;
        setResult({ key: requestKey, ...page, error: "" });
      })
      .catch(() => {
        if (controller.signal.aborted) return;
        setResult({
          key: requestKey,
          logs: [],
          nextBefore: null,
          error: "לא ניתן לטעון את היומן כרגע.",
        });
      });
    return () => controller.abort();
  }, [fetchPage, requestKey]);

  const logs = result?.logs ?? [];
  const nextBefore = result?.nextBefore ?? null;
  const error = result?.error ?? "";
  const loading = result?.key !== requestKey || loadingMore;

  const loadMore = async () => {
    if (!nextBefore || !result) return;
    setLoadingMore(true);
    try {
      const page = await fetchPage(nextBefore);
      if (!page) return;
      setResult((current) =>
        current && {
          ...current,
          logs: [...current.logs, ...page.logs],
          nextBefore: page.nextBefore,
          error: "",
        },
      );
    } catch {
      setResult((current) =>
        current && { ...current, error: "לא ניתן לטעון רשומות נוספות כרגע." },
      );
    } finally {
      setLoadingMore(false);
    }
  };

  return (
    <div className="admin-logs">
      <div className="admin-logs-filters">
        <label>
          <span>קטגוריה</span>
          <select
            value={category}
            onChange={(event) => setCategory(event.target.value)}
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
            onChange={(event) => setOutcome(event.target.value)}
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
      {nextBefore && !loading && (
        <button
          type="button"
          className="admin-logs-more"
          onClick={() => void loadMore()}
        >
          טען עוד
        </button>
      )}
    </div>
  );
}
