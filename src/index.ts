import { app } from "./app";
import { runPrune, runTick } from "./cron";
import type { Env } from "./types";

export default {
  fetch: app.fetch,
  async scheduled(controller: ScheduledController, env: Env, _ctx: ExecutionContext): Promise<void> {
    if (controller.cron === "30 3 * * *") {
      await runPrune(env);
    } else {
      await runTick(env);
    }
  },
} satisfies ExportedHandler<Env>;
