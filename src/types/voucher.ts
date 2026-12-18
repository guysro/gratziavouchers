export interface FormData {
  name: string;
  phone: string;
  email: string;
  amount: string;
}

export interface FormErrors {
  name?: string;
  phone?: string;
  email?: string;
  amount?: string;
}

export interface PurchaseDetails {
  name: string;
  phone: string;
  email: string;
  amount: number;
}

export interface PaymentNavigationState {
  purchase: PurchaseDetails;
  orderId: string;
  verificationToken: string;
}

export interface CompletedVoucher extends PurchaseDetails {
  voucherCode: string;
  date: string;
  downloadToken: string;
}

export interface AdminVoucher {
  voucherCode: string;
  name: string;
  phone: string;
  email: string;
  amount: number;
  currency: string;
  status: "paid" | "redeemed" | "voided";
  source?: "admin";
  createdAt: string;
  redeemedAt?: string;
  voidedAt?: string;
  expiresAt?: string;
  whatsapp?: {
    status: WhatsAppStatus;
    delivery?: WhatsAppDelivery;
    deliveryError?: string | null;
  };
}

/** The server's send attempt. "sent" means Meta accepted the message. */
export type WhatsAppStatus = "sending" | "sent" | "failed" | "retry";

/** Meta's delivery report for an accepted message (from the status webhook). */
export type WhatsAppDelivery = "sent" | "delivered" | "read" | "failed";
