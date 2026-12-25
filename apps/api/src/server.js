import { env } from "./config/env.js";
import { createApp } from "./app.js";
import { prisma } from "./db/prisma.js";
import { assertTenantRls } from "./db/assert-rls.js";
import { closeSessionStore } from "./middleware/session.js";

async function main() {
  await prisma.$connect();
  const checked = await assertTenantRls(prisma);
  console.log(`RLS verified on ${checked} tenant tables`);

  const server = createApp().listen(env.PORT, () => {
    console.log(`api listening on :${env.PORT} (${env.NODE_ENV})`);
  });

  let stopping = false;
  const stop = (signal) => {
    if (stopping) return;
    stopping = true;
    console.log(`${signal} received, shutting down`);
    server.close(async () => {
      await closeSessionStore();
      await prisma.$disconnect();
      process.exit(0);
    });
    setTimeout(() => process.exit(1), 10_000).unref();
  };
  process.on("SIGTERM", () => stop("SIGTERM"));
  process.on("SIGINT", () => stop("SIGINT"));
}

main().catch((err) => {
  console.error(`startup failed: ${err.message}`);
  process.exit(1);
});
