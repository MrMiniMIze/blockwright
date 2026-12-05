// Drive the bot without a player in game: feeds chat commands straight to the handler.
//   npm run simulate -- "!build a ramen shop" "!improve" "!undo"
import { Console } from "../src/console.js";
import { Architect } from "../src/bot.js";
import { loadZone, loadZoneChunks } from "../src/world.js";

const zone = loadZone();
if (!zone) throw new Error("Run `npm run zone` first.");
const c = await Console.open({ start: true });
c.holdOpen();
await loadZoneChunks(c, zone);
c.onAnyLine((l) => { if (/\[Blockwright\]|tellraw|title/.test(l)) return; if (/INFO\]: (?!No player)/.test(l) && !/Changed the block|Successfully|Test passed/.test(l)) console.log("  │", l.slice(0, 160)); });
const bot = new Architect(c, zone);
const said = bot.say.bind(bot);
bot.say = (text: string, color?: string) => { console.log(`  [Blockwright] ${text}`); return said(text, color); };
for (const cmd of process.argv.slice(2)) {
  console.log(`<Chris> ${cmd}`);
  await bot.handle("Chris", cmd);
}
c.close();
process.exit(0);
