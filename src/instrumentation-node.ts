import { parseEnv } from "@/server/env";
import { startForgettingHistory } from "@/server/forget-history";

try {
  parseEnv();
} catch (error) {
  console.error(error instanceof Error ? error.message : error);
  // A thrown error alone does not reliably end the server.
  process.exit(1);
}

startForgettingHistory();
