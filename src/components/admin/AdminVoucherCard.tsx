import { useId, useState } from "react";
import type { AdminVoucher, WhatsAppStatus } from "../../types/voucher";
import { formatCurrency } from "../../utils/voucher";

const VOUCHER_STATUS_LABELS: Record<AdminVoucher["status"], string> = {
  paid: "בתוקף",
  redeemed: "מומש",
  voided: "בוטל",
};

const WHATSAPP_STATUS_LABELS: Record<WhatsAppStatus, string> = {
  sending: "בשליחה",
  sent: "נשלח",
  failed: "השליחה נכשלה",
  retry: "השליחה נכשלה זמנית",
};

interface AdminVoucherCardProps {
  voucher: AdminVoucher;
  busy: boolean;
  onRedeem: (voucher: AdminVoucher) => void;
  onSendWhatsApp: (voucher: AdminVoucher) => void;
  onVoid: (voucher: AdminVoucher) => void;
}

export default function AdminVoucherCard({
  voucher,
  busy,
  onRedeem,
  onSendWhatsApp,
  onVoid,
}: AdminVoucherCardProps) {
  const whatsappStatus = voucher.whatsapp?.status;
  const [expanded, setExpanded] = useState(false);
  const detailsId = useId();
  const formatDate = (value: string) =>
    new Date(value).toLocaleDateString("he-IL");

  return (
    <article className={`admin-voucher ${expanded ? "expanded" : ""}`}>
      {/* The whole row toggles. The button inside is the accessible control;
          its click bubbles here, so it is handled once. */}
      <div
        className="admin-voucher-summary"
        onClick={() => {
          // Let people select and copy the code or name without toggling.
          if (window.getSelection()?.toString()) return;
          setExpanded((value) => !value);
        }}
      >
        <strong className="voucher-ticket-code" dir="ltr">
          {voucher.voucherCode}
        </strong>
        <span className="admin-voucher-name">{voucher.name}</span>
        <span className={`voucher-status ${voucher.status}`}>
          {VOUCHER_STATUS_LABELS[voucher.status]}
        </span>
        {voucher.status === "paid" && voucher.expiresAt && (
          <span className="admin-voucher-expiry">
            עד {formatDate(voucher.expiresAt)}
          </span>
        )}
        <button
          type="button"
          className="admin-voucher-toggle"
          aria-expanded={expanded}
          aria-controls={detailsId}
        >
          {expanded ? "הסתרה" : "פרטים"}
          <span className="admin-voucher-chevron" aria-hidden="true">
            ▾
          </span>
        </button>
      </div>
      {/* Always rendered so the height can animate; inert while collapsed so
          its buttons are not reachable by keyboard or screen readers. */}
      <div
        id={detailsId}
        className="admin-voucher-collapse"
        inert={!expanded}
      >
      <div className="admin-voucher-collapse-inner">
      <div className="admin-voucher-body">
      <div className="admin-voucher-details">
        <span dir="ltr">{voucher.phone}</span>
        <span dir="ltr">{voucher.email}</span>
        <strong>{formatCurrency(voucher.amount)}</strong>
        {voucher.source === "admin" && <span>הונפק ללא תשלום</span>}
        <span>
          {voucher.source === "admin" ? "נוצר: " : "נרכש: "}
          {formatDate(voucher.createdAt)}
        </span>
        {voucher.expiresAt && (
          <span>בתוקף עד: {formatDate(voucher.expiresAt)}</span>
        )}
        {voucher.redeemedAt && (
          <span>
            מומש:{" "}
            {formatDate(voucher.redeemedAt)}
          </span>
        )}
        {voucher.voidedAt && (
          <span>
            בוטל:{" "}
            {formatDate(voucher.voidedAt)}
          </span>
        )}
        <span>
          וואטסאפ:{" "}
          {whatsappStatus ? WHATSAPP_STATUS_LABELS[whatsappStatus] : "לא נשלח"}
        </span>
      </div>
      {voucher.status === "paid" && (
        <a
          className="admin-voucher-download"
          href={`/api/admin/vouchers/${encodeURIComponent(voucher.voucherCode)}/pdf`}
        >
          הורדת השובר
        </a>
      )}
      {voucher.status === "paid" && (
        <button
          type="button"
          className="admin-voucher-whatsapp"
          onClick={() => onSendWhatsApp(voucher)}
          disabled={busy || whatsappStatus === "sending"}
        >
          {whatsappStatus === "sent"
            ? "שליחה חוזרת בוואטסאפ"
            : "שליחה בוואטסאפ"}
        </button>
      )}
      {voucher.status === "paid" && (
        <button
          type="button"
          className="redeem-btn"
          onClick={() => onRedeem(voucher)}
          disabled={busy}
        >
          מימוש שובר
        </button>
      )}
      {voucher.status === "paid" && (
        <button
          type="button"
          className="admin-voucher-void"
          onClick={() => onVoid(voucher)}
          disabled={busy}
        >
          ביטול שובר (לאחר החזר)
        </button>
      )}
      </div>
      </div>
      </div>
    </article>
  );
}
