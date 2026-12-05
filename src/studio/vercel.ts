// Vercel entry: every route of the site goes through this one function (see vercel.json). Bundled by
// `npm run build:vercel` into api/index.mjs. The database is DATABASE_URL (Neon), opened on the first request.
import type { IncomingMessage, ServerResponse } from "node:http";
import { handle } from "./server.js";

export default function handler(req: IncomingMessage, res: ServerResponse) {
  return handle(req, res);
}

// Masterpiece designs make several model calls; give them room (Vercel Pro with fluid compute allows up to 800 s).
export const config = { maxDuration: 800 };
