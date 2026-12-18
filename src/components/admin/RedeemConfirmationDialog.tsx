import { useEffect, useRef } from "react";
import type { AdminVoucher } from "../../types/voucher";
import { formatCurrency } from "../../utils/voucher";

export type VoucherConfirmAction = "redeem" | "void";

const ACTION_TEXT: Record<
  VoucherConfirmAction,
  { title: string; description: string; confirm: string }
> = {
  redeem: {
    title: "לאשר מימוש שובר?",
    description: "הפעולה תסמן את השובר כממומש ולא ניתן יהיה לבטל אותה.",
    confirm: "כן, לממש את השובר",
  },
  void: {
    title: "לבטל את השובר?",
    description:
      "השובר לא יהיה ניתן למימוש או להורדה. מתאים לאחר החזר כספי ב-PayPal. לא ניתן לבטל את הפעולה.",
    confirm: "כן, לבטל את השובר",
  },
};

interface RedeemConfirmationDialogProps {
  voucher: AdminVoucher | null;
  action?: VoucherConfirmAction;
  onCancel: () => void;
  onConfirm: (voucher: AdminVoucher) => void;
}

export default function RedeemConfirmationDialog({
  voucher,
  action = "redeem",
  onCancel,
  onConfirm,
}: RedeemConfirmationDialogProps) {
  const dialogRef = useRef<HTMLDialogElement>(null);
  const text = ACTION_TEXT[action];

  useEffect(() => {
    const dialog = dialogRef.current;
    if (!dialog) return;

    if (voucher && !dialog.open) {
      dialog.showModal();
    } else if (!voucher && dialog.open) {
      dialog.close();
    }
  }, [voucher]);

  return (
    <dialog
      ref={dialogRef}
      className={`redeem-dialog ${action === "void" ? "void-dialog" : ""}`}
      aria-labelledby={`${action}-dialog-title`}
      aria-describedby={`${action}-dialog-description`}
      onClose={onCancel}
    >
      {voucher && (
        <div className="redeem-dialog-content">
          <div className="redeem-dialog-icon" aria-hidden="true">
            !
          </div>
          <h2 id={`${action}-dialog-title`}>{text.title}</h2>
          <p id={`${action}-dialog-description`}>{text.description}</p>
          <div className="redeem-dialog-voucher">
            <span>קוד השובר</span>
            <strong dir="ltr">{voucher.voucherCode}</strong>
            <span>{voucher.name}</span>
            <strong>{formatCurrency(voucher.amount)}</strong>
          </div>
          <div className="redeem-dialog-actions">
            <button
              type="button"
              className="redeem-dialog-cancel"
              onClick={onCancel}
              autoFocus
            >
              ביטול
            </button>
            <button
              type="button"
              className="redeem-dialog-confirm"
              onClick={() => onConfirm(voucher)}
            >
              {text.confirm}
            </button>
          </div>
        </div>
      )}
    </dialog>
  );
}
