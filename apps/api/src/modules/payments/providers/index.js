import { env } from "../../../config/env.js";
import { createMockProvider } from "./mock.js";

// Real gateways (Razorpay first) are added here once their sandbox keys exist.
const providers = new Map();
if (env.PAYMENT_MOCK_ENABLED) {
  providers.set("mock", createMockProvider({ secret: env.PAYMENT_MOCK_SECRET }));
}

export function getProvider(name) {
  return providers.get(name) ?? null;
}

export function enabledProviderNames() {
  return [...providers.keys()];
}
