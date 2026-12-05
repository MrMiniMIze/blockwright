package dev.architect;

import com.mojang.brigadier.Command;
import com.mojang.brigadier.arguments.StringArgumentType;
import com.mojang.brigadier.builder.LiteralArgumentBuilder;
import io.papermc.paper.command.brigadier.CommandSourceStack;
import io.papermc.paper.command.brigadier.Commands;
import io.papermc.paper.plugin.lifecycle.event.types.LifecycleEvents;
import net.kyori.adventure.text.Component;
import net.kyori.adventure.text.format.NamedTextColor;
import net.kyori.adventure.text.format.TextDecoration;
import org.bukkit.Bukkit;
import org.bukkit.plugin.java.JavaPlugin;

import java.util.List;

/**
 * Registers real slash commands and forwards each one to the bot as a console line:
 *   [ArchitectBridge] request <player> <verb> <text>
 * The bot already streams the console, so no network link between plugin and bot is needed.
 */
public final class ArchitectBridge extends JavaPlugin {

    @Override
    public void onEnable() {
        saveDefaultConfig();
        // Plot protection for the trial server: owners come from plots.txt, which the bot keeps up to date.
        if (getConfig().getBoolean("plots.enabled", true)) {
            PlotGuard guard = new PlotGuard(this);
            guard.reload();
            getServer().getPluginManager().registerEvents(guard, this);
            getServer().getAsyncScheduler().runAtFixedRate(this, task -> guard.reload(), 5, 5, java.util.concurrent.TimeUnit.SECONDS);
        }
        getLifecycleManager().registerEventHandler(LifecycleEvents.COMMANDS, event -> {
            Commands commands = event.registrar();
            commands.register(withText("build", "a lighthouse on the cliff").build(), "Design and build anything", List.of("architect"));
            commands.register(withText("improve", "make the roof taller").build(), "Refine the last build");
            commands.register(plain("undo").build(), "Remove the last build");
            commands.register(plain("stop").build(), "Stop the build in progress");
            commands.register(withText("stage", "golden").build(), "Set the scene: golden, dusk, day, night, live");
            commands.register(plain("plot").build(), "Get your own plot and go there");
            commands.register(withText("link", "ABCD1234ABCD1234").build(), "Link your Architect account (code from the website)");
            commands.register(plain("approve").build(), "Build the design you're previewing");
            commands.register(plain("reject").build(), "Cancel the design you're previewing");
            commands.register(withText("speed", "fast").build(), "Build speed: slow, normal or fast");
        });
    }

    /** /verb <text...>, where text is optional except for /build. */
    private LiteralArgumentBuilder<CommandSourceStack> withText(String verb, String example) {
        return Commands.literal(verb)
            .requires(src -> src.getSender().hasPermission("architect.use"))
            .executes(ctx -> verb.equals("build") ? usage(ctx.getSource(), "/build " + example) : forward(ctx.getSource(), verb, ""))
            .then(Commands.argument("text", StringArgumentType.greedyString())
                .executes(ctx -> forward(ctx.getSource(), verb, StringArgumentType.getString(ctx, "text"))));
    }

    private LiteralArgumentBuilder<CommandSourceStack> plain(String verb) {
        return Commands.literal(verb)
            .requires(src -> src.getSender().hasPermission("architect.use"))
            .executes(ctx -> forward(ctx.getSource(), verb, ""));
    }

    private int forward(CommandSourceStack src, String verb, String text) {
        String player = src.getSender().getName();
        String clean = text.replaceAll("[\\r\\n]", " ").trim();
        getLogger().info("request " + player + " " + verb + (clean.isEmpty() ? "" : " " + clean));
        // Show the command in chat so everyone (and the camera) sees what was asked. Never echo link codes.
        if (!verb.equals("link")) {
            Bukkit.broadcast(Component.text(player + ": /" + verb + (clean.isEmpty() ? "" : " " + clean), NamedTextColor.GRAY)
                .decorate(TextDecoration.ITALIC));
        }
        return Command.SINGLE_SUCCESS;
    }

    private int usage(CommandSourceStack src, String example) {
        src.getSender().sendMessage(Component.text("[Architect] ", NamedTextColor.GOLD, TextDecoration.BOLD)
            .append(Component.text("Tell me what to build, like " + example, NamedTextColor.WHITE).decoration(TextDecoration.BOLD, false)));
        return 0;
    }
}
