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
        <div className="admin-voucher-amount-row">
          <span className="admin-voucher-amount">
            {formatCurrency(voucher.amount)}
          </span>
          {voucher.source === "admin" && (
            <span className="admin-voucher-tag">הונפק ללא תשלום</span>
          )}
        </div>

        {voucher.status === "redeemed" && voucher.redeemedAt && (
          <p className="admin-voucher-notice redeemed">
            השובר מומש ב-{formatDate(voucher.redeemedAt)}
          </p>
        )}
        {voucher.status === "voided" && voucher.voidedAt && (
          <p className="admin-voucher-notice voided">
            השובר בוטל ב-{formatDate(voucher.voidedAt)} ואינו ניתן למימוש
          </p>
        )}

        <dl className="admin-voucher-fields">
          <div>
            <dt>טלפון</dt>
            <dd>
              <a href={`tel:${voucher.phone.replace(/[^\d+]/g, "")}`} dir="ltr">
                {voucher.phone}
              </a>
            </dd>
          </div>
          <div>
            <dt>אימייל</dt>
            <dd>
              <a href={`mailto:${voucher.email}`} dir="ltr">
                {voucher.email}
              </a>
            </dd>
          </div>
          <div>
            <dt>{voucher.source === "admin" ? "נוצר" : "נרכש"}</dt>
            <dd>{formatDate(voucher.createdAt)}</dd>
          </div>
          {voucher.expiresAt && (
            <div>
              <dt>בתוקף עד</dt>
              <dd>{formatDate(voucher.expiresAt)}</dd>
            </div>
          )}
          <div>
            <dt>וואטסאפ</dt>
            <dd>
              <span className={`wa-status ${whatsappStatus ?? "none"}`}>
                {whatsappStatus
                  ? WHATSAPP_STATUS_LABELS[whatsappStatus]
                  : "לא נשלח"}
              </span>
            </dd>
          </div>
        </dl>

        {voucher.status === "paid" && (
          <div className="admin-voucher-actions">
            <button
              type="button"
              className="redeem-btn"
              onClick={() => onRedeem(voucher)}
              disabled={busy}
            >
              מימוש שובר
            </button>
            <div className="admin-voucher-secondary-actions">
              <a
                className="admin-voucher-action"
                href={`/api/admin/vouchers/${encodeURIComponent(voucher.voucherCode)}/pdf`}
              >
                הורדת PDF
              </a>
              <button
                type="button"
                className="admin-voucher-action"
                onClick={() => onSendWhatsApp(voucher)}
                disabled={busy || whatsappStatus === "sending"}
              >
                {whatsappStatus === "sent"
                  ? "שליחה חוזרת בוואטסאפ"
                  : "שליחה בוואטסאפ"}
              </button>
            </div>
            <button
              type="button"
              className="admin-voucher-void"
              onClick={() => onVoid(voucher)}
              disabled={busy}
            >
              ביטול שובר לאחר החזר כספי
            </button>
          </div>
        )}
      </div>
      </div>
      </div>
    </article>
  );
}
