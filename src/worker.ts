import { handle } from "@astrojs/cloudflare/handler";
import { refreshCatalog } from "./lib/stvr";

export default {
  fetch: handle,
  async scheduled(_controller, _env, ctx) {
    ctx.waitUntil(refreshCatalog());
  },
} satisfies ExportedHandler<Env>;
