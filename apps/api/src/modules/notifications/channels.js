import { env } from "../../config/env.js";

// Real senders (SMTP for email, the WhatsApp Cloud API) need credentials that are not configured yet.
// Until they are, a channel without a sender is left alone: its messages stay queued, not marked sent.
// The mock records messages in memory so the worker can be tested end to end.
export const mockOutbox = [];

const mockSender = (channel) => ({
  channel,
  async send(message) {
    mockOutbox.push({ channel, ...message });
  },
});

const senders = new Map();
if (env.NOTIFY_MOCK_ENABLED) {
  for (const channel of ["email", "whatsapp"]) senders.set(channel, mockSender(channel));
}

export function configuredChannels() {
  return [...senders.keys()];
}

export function senderFor(channel) {
  return senders.get(channel) ?? null;
}
