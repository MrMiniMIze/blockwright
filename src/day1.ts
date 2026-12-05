// Day 1: stream the server console, log parsed chat, and (with --place) put one test block in the world.
//
//   EXAROTON_SERVER_ID=<id> npm run day1             # read-only: watch console + chat
//   EXAROTON_SERVER_ID=<id> npm run day1 -- --place  # also place a test block
import { getServer, isOnline, streamConsole } from "./exaroton.js";
import { parseChatLine } from "./chat.js";

const place = process.argv.includes("--place");
const server = await getServer();
console.log(`Server: ${server.name} (${server.id}), status ${server.status}`);

if (!isOnline(server)) {
  console.error("Server is not online. Start it from exaroton (or the API) first, then rerun.");
  process.exit(1);
}

await streamConsole(server, (line) => {
  console.log(`  console │ ${line}`);
  const chat = parseChatLine(line);
  if (chat) console.log(`  chat    │ ${chat.player}: ${chat.text}`);
});
console.log("Console stream live. Type in game chat to see it parsed. Ctrl+C to quit.");

if (place) {
  // Placed 3 blocks above the nearest player: their chunk is guaranteed loaded and you'll see it appear.
  // The console echoes the result ("Changed the block at ..." or "No player was found").
  const cmds = [
    "say Blockwright online. Placing a test block.",
    "execute at @p run setblock ~ ~3 ~ minecraft:gold_block",
  ];
  for (const cmd of cmds) {
    await server.executeCommand(cmd);
    console.log(`  sent    │ /${cmd}`);
  }
}
