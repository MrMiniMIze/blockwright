package dev.architect;

import net.kyori.adventure.text.Component;
import net.kyori.adventure.text.format.NamedTextColor;
import org.bukkit.Location;
import org.bukkit.entity.Player;
import org.bukkit.event.Cancellable;
import org.bukkit.event.EventHandler;
import org.bukkit.event.EventPriority;
import org.bukkit.event.Listener;
import org.bukkit.event.block.BlockBreakEvent;
import org.bukkit.event.block.BlockPlaceEvent;
import org.bukkit.event.player.PlayerBucketEmptyEvent;
import org.bukkit.event.player.PlayerBucketFillEvent;
import org.bukkit.plugin.java.JavaPlugin;

import java.io.IOException;
import java.nio.file.Files;
import java.nio.file.Path;
import java.util.HashMap;
import java.util.Locale;
import java.util.Map;
import java.util.concurrent.ConcurrentHashMap;

/**
 * Plot protection for the trial server. The plot grid is the same one the bot uses (src/plots.ts): plots `size`
 * wide with `path` between them, `columns` per row, starting at (originX, originZ). The bot writes who owns which
 * plot to plugins/ArchitectBridge/plots.txt ("index name" per line); this re-reads it every few seconds.
 * Players may only change blocks inside their own plot. Ops (architect.bypass) can build anywhere, and the bot
 * builds through the console, which no event here sees.
 */
public final class PlotGuard implements Listener {
    private final JavaPlugin plugin;
    private final int size, path, columns, originX, originZ, maxPlots;
    private final Path ownersFile;
    private volatile Map<Integer, String> owners = new ConcurrentHashMap<>();
    private long lastModified = -1;

    public PlotGuard(JavaPlugin plugin) {
        this.plugin = plugin;
        var c = plugin.getConfig();
        size = c.getInt("plots.size", 63);
        path = c.getInt("plots.path", 7);
        columns = c.getInt("plots.columns", 10);
        originX = c.getInt("plots.originX", 200);
        originZ = c.getInt("plots.originZ", 200);
        maxPlots = c.getInt("plots.max", 100);
        ownersFile = plugin.getDataFolder().toPath().resolve("plots.txt");
    }

    /** Re-read the owners file if it changed. Runs off the main thread. */
    public void reload() {
        try {
            if (!Files.exists(ownersFile)) return;
            long modified = Files.getLastModifiedTime(ownersFile).toMillis();
            if (modified == lastModified) return;
            Map<Integer, String> next = new HashMap<>();
            for (String line : Files.readAllLines(ownersFile)) {
                String[] parts = line.trim().split("\\s+");
                if (parts.length == 2) next.put(Integer.parseInt(parts[0]), parts[1].toLowerCase(Locale.ROOT));
            }
            owners = new ConcurrentHashMap<>(next);
            lastModified = modified;
        } catch (IOException | NumberFormatException e) {
            plugin.getLogger().warning("Couldn't read plots.txt: " + e.getMessage());
        }
    }

    /** The plot index a location is in (including its border ring), or -1 on paths and outside the grid. */
    int plotAt(Location loc) {
        int pitch = size + path, r = (size - 1) / 2;
        int dx = loc.getBlockX() - originX, dz = loc.getBlockZ() - originZ;
        int col = Math.floorDiv(dx + pitch / 2, pitch), row = Math.floorDiv(dz + pitch / 2, pitch);
        if (col < 0 || col >= columns || row < 0) return -1;
        int index = row * columns + col;
        if (index >= maxPlots) return -1;
        int ox = dx - col * pitch, oz = dz - row * pitch;
        return Math.abs(ox) <= r && Math.abs(oz) <= r ? index : -1;
    }

    private void guard(Player player, Location loc, Cancellable event) {
        if (player.hasPermission("architect.bypass")) return;
        int plot = plotAt(loc);
        String owner = plot >= 0 ? owners.get(plot) : null;
        if (owner != null && owner.equals(player.getName().toLowerCase(Locale.ROOT))) return;
        event.setCancelled(true);
        String why = plot < 0 ? "You can build on your own plot. Type !plot to get one."
            : owner == null ? "This plot is free. Type !plot to get your own."
            : "This is someone else's plot. Type !plot to go to yours.";
        player.sendActionBar(Component.text(why, NamedTextColor.GOLD));
    }

    @EventHandler(priority = EventPriority.LOW, ignoreCancelled = true)
    public void onBreak(BlockBreakEvent e) { guard(e.getPlayer(), e.getBlock().getLocation(), e); }

    @EventHandler(priority = EventPriority.LOW, ignoreCancelled = true)
    public void onPlace(BlockPlaceEvent e) { guard(e.getPlayer(), e.getBlock().getLocation(), e); }

    @EventHandler(priority = EventPriority.LOW, ignoreCancelled = true)
    public void onEmpty(PlayerBucketEmptyEvent e) { guard(e.getPlayer(), e.getBlock().getLocation(), e); }

    @EventHandler(priority = EventPriority.LOW, ignoreCancelled = true)
    public void onFill(PlayerBucketFillEvent e) { guard(e.getPlayer(), e.getBlock().getLocation(), e); }
}
