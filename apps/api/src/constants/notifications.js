// Outbox rules. A message is tried up to MAX_ATTEMPTS times, then marked failed for the office to see.
// A claimed message is leased for LEASE_MINUTES, so a crashed worker's message is retried later.
export const MAX_ATTEMPTS = 5;
export const LEASE_MINUTES = 5;
export const BATCH_SIZE = 50;
// Minutes to wait before attempt n+1, indexed by n-1. The last value repeats.
export const BACKOFF_MINUTES = [1, 5, 15, 60, 240];
export const CHANNELS = Object.freeze(["email", "whatsapp"]);
export const TEMPLATES = Object.freeze(["receipt.created", "fees.reminder"]);
