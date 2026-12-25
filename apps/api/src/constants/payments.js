// A portal payment that is still unpaid after this many minutes is marked expired.
// Counter collection is blocked while a payment is pending, so expiry frees the ledger again.
export const ORDER_EXPIRY_MINUTES = 30;
