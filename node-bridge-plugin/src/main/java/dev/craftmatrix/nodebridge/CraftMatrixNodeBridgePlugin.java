package dev.craftmatrix.nodebridge;

import com.google.gson.Gson;
import com.google.gson.JsonArray;
import com.google.gson.JsonObject;
import com.google.gson.JsonParser;
import org.apache.logging.log4j.Level;
import org.apache.logging.log4j.LogManager;
import org.apache.logging.log4j.core.LogEvent;
import org.apache.logging.log4j.core.LoggerContext;
import org.apache.logging.log4j.core.appender.AbstractAppender;
import org.apache.logging.log4j.core.config.Configuration;
import org.apache.logging.log4j.core.config.Property;
import org.apache.logging.log4j.core.layout.PatternLayout;
import org.bukkit.Bukkit;
import org.bukkit.entity.Player;
import org.bukkit.event.EventHandler;
import org.bukkit.event.EventPriority;
import org.bukkit.event.Listener;
import org.bukkit.event.player.PlayerJoinEvent;
import org.bukkit.event.player.PlayerQuitEvent;
import org.bukkit.plugin.Plugin;
import org.bukkit.plugin.PluginDescriptionFile;
import org.bukkit.plugin.java.JavaPlugin;

import java.io.IOException;
import java.io.InputStream;
import java.io.OutputStream;
import java.lang.reflect.Method;
import java.net.URI;
import java.net.http.HttpClient;
import java.net.http.WebSocket;
import java.nio.charset.StandardCharsets;
import java.nio.file.Files;
import java.nio.file.LinkOption;
import java.nio.file.Path;
import java.nio.file.Paths;
import java.nio.file.StandardCopyOption;
import java.nio.file.attribute.BasicFileAttributes;
import java.security.MessageDigest;
import java.time.Duration;
import java.util.ArrayDeque;
import java.util.ArrayList;
import java.util.Base64;
import java.util.Collections;
import java.util.Comparator;
import java.util.Deque;
import java.util.LinkedHashMap;
import java.util.List;
import java.util.Locale;
import java.util.Map;
import java.util.UUID;
import java.util.stream.Stream;
import java.util.concurrent.CompletionStage;
import java.util.concurrent.Executors;
import java.util.concurrent.ScheduledExecutorService;
import java.util.concurrent.TimeUnit;
import java.util.concurrent.atomic.AtomicBoolean;
import java.util.regex.Pattern;

public final class CraftMatrixNodeBridgePlugin extends JavaPlugin implements Listener {

    private static final Gson GSON = new Gson();
    private static final String APPENDER_NAME = "CraftMatrixNodeBridgeAppender";
    private static final int MAX_BUFFERED_LOGS = 120;
    private static final int MAX_CONFIG_BYTES = 512 * 1024;
    private static final int MAX_FILE_EDIT_BYTES = 1024 * 1024;
    private static final int MAX_FILE_TRANSFER_BYTES = 8 * 1024 * 1024;
    private static final int MAX_FILE_LIST_ENTRIES = 500;
    private static final int MAX_DELETE_ENTRIES = 1000;
    private static final long MAX_UPGRADE_JAR_BYTES = 250L * 1024L * 1024L;
    private static final Pattern SAFE_JAR_BASENAME = Pattern.compile("^[a-zA-Z0-9._+-]+\\.jar$");
    private static final String PROTECTED_DATA_DIR = "plugins/craftmatrix-server";
    private static final String PROTECTED_CONFIG_PATH = "plugins/craftmatrix-server/config.yml";
    private static final String LAUNCHER_RESTART_MARKER = ".craftmatrix-restart";

    private record ConfigFileSpec(
        String path,
        String backupFileName,
        String label,
        String format,
        String description
    ) {}

    private static final Map<String, ConfigFileSpec> ALLOWED_CONFIG_FILES;

    static {
        Map<String, ConfigFileSpec> specs = new LinkedHashMap<>();
        registerConfigSpec(specs, new ConfigFileSpec(
            "server.properties",
            "server.properties.bak",
            "Server Properties",
            "properties",
            "Core server gameplay, world generation, network, and security settings"
        ));
        registerConfigSpec(specs, new ConfigFileSpec(
            "config/paper-global.yml",
            "config__paper-global.yml.bak",
            "Paper Global",
            "yaml",
            "Velocity forwarding, packet limiters, watchdog, and global Paper settings"
        ));
        registerConfigSpec(specs, new ConfigFileSpec(
            "config/paper-world-defaults.yml",
            "config__paper-world-defaults.yml.bak",
            "Paper World Defaults",
            "yaml",
            "Default chunk, entity, hopper, and gameplay rules applied across worlds"
        ));
        registerConfigSpec(specs, new ConfigFileSpec(
            "bukkit.yml",
            "bukkit.yml.bak",
            "Bukkit Config",
            "yaml",
            "Spawn limits, end dimension toggle, ticks-per-spawn, and query plugins"
        ));
        registerConfigSpec(specs, new ConfigFileSpec(
            "spigot.yml",
            "spigot.yml.bak",
            "Spigot Config",
            "yaml",
            "BungeeCord forwarding flag, entity activation ranges, and item merge radii"
        ));
        registerConfigSpec(specs, new ConfigFileSpec(
            "purpur.yml",
            "purpur.yml.bak",
            "Purpur Config",
            "yaml",
            "Purpur-specific entity, block, and gameplay customization settings"
        ));
        registerConfigSpec(specs, new ConfigFileSpec(
            "pufferfish.yml",
            "pufferfish.yml.bak",
            "Pufferfish Config",
            "yaml",
            "Pufferfish async mob/entity optimization settings"
        ));
        registerConfigSpec(specs, new ConfigFileSpec(
            "paper.yml",
            "paper.yml.bak",
            "Legacy Paper Config",
            "yaml",
            "Legacy Paper configuration file (Minecraft 1.18.2 and earlier)"
        ));
        ALLOWED_CONFIG_FILES = Collections.unmodifiableMap(specs);
    }

    private static void registerConfigSpec(Map<String, ConfigFileSpec> map, ConfigFileSpec spec) {
        map.put(spec.path(), spec);
    }

    private final ScheduledExecutorService scheduler = Executors.newSingleThreadScheduledExecutor(r -> {
        Thread t = new Thread(r, "craftmatrix-server");
        t.setDaemon(true);
        return t;
    });

    private final HttpClient httpClient = HttpClient.newBuilder()
        .connectTimeout(Duration.ofSeconds(10))
        .build();

    private final AtomicBoolean shuttingDown = new AtomicBoolean(false);
    private final AtomicBoolean authenticated = new AtomicBoolean(false);
    private final AtomicBoolean reconnectScheduled = new AtomicBoolean(false);
    private final Deque<JsonObject> pendingLogQueue = new ArrayDeque<>();

    private Path serverRoot;
    private Path pluginsDirectory;
    private Path backupDir;

    private volatile WebSocket socket;
    private volatile String bridgeUrl = "";
    private volatile String nodeToken = "";
    private int reconnectDelaySec = 3;
    private ConsoleLogAppender logAppender;

    private static final class UpgradeSession {
        final String sessionId;
        final String targetJar;
        final Path targetPath;
        final Path tempPath;
        final OutputStream outputStream;
        final MessageDigest digest;
        final String algorithm;
        final String expectedChecksum;
        final long expectedSize;
        long bytesWritten;

        UpgradeSession(
            String sessionId,
            String targetJar,
            Path targetPath,
            Path tempPath,
            OutputStream outputStream,
            MessageDigest digest,
            String algorithm,
            String expectedChecksum,
            long expectedSize
        ) {
            this.sessionId = sessionId;
            this.targetJar = targetJar;
            this.targetPath = targetPath;
            this.tempPath = tempPath;
            this.outputStream = outputStream;
            this.digest = digest;
            this.algorithm = algorithm;
            this.expectedChecksum = expectedChecksum;
            this.expectedSize = expectedSize;
        }
    }

    private final Object upgradeLock = new Object();
    private UpgradeSession activeUpgradeSession;

    @Override
    public void onEnable() {
        saveDefaultConfig();
        reloadConfig();

        try {
            this.serverRoot = Paths.get("").toAbsolutePath().normalize().toRealPath();
        } catch (IOException ex) {
            this.serverRoot = Paths.get("").toAbsolutePath().normalize();
        }
        Path dataParent = getDataFolder().toPath().toAbsolutePath().normalize().getParent();
        this.pluginsDirectory = (dataParent != null ? dataParent : this.serverRoot.resolve("plugins")).normalize();
        this.backupDir = getDataFolder().toPath().toAbsolutePath().normalize().resolve("config-backups");

        this.bridgeUrl = getConfig().getString("bridge-url", "").trim();
        this.nodeToken = getConfig().getString("node-token", "").trim();

        attachLogAppender();
        Bukkit.getPluginManager().registerEvents(this, this);

        if (bridgeUrl.isBlank() || nodeToken.isBlank()) {
            getLogger().warning("craftmatrix-server is unconfigured. Set bridge-url and node-token in plugins/craftmatrix-server/config.yml.");
            return;
        }

        scheduler.schedule(this::connect, 500, TimeUnit.MILLISECONDS);
        scheduler.scheduleAtFixedRate(this::sendHeartbeatSafe, 15, 15, TimeUnit.SECONDS);
    }

    @EventHandler(priority = EventPriority.MONITOR)
    public void onPlayerJoin(PlayerJoinEvent event) {
        scheduler.schedule(this::sendPlayersUpdateSafe, 250, TimeUnit.MILLISECONDS);
    }

    @EventHandler(priority = EventPriority.MONITOR)
    public void onPlayerQuit(PlayerQuitEvent event) {
        scheduler.schedule(this::sendPlayersUpdateSafe, 150, TimeUnit.MILLISECONDS);
    }

    @Override
    public void onDisable() {
        shuttingDown.set(true);
        authenticated.set(false);
        abortUpgradeSessionLocked(null);
        detachLogAppender();

        WebSocket current = this.socket;
        if (current != null) {
            try {
                current.sendClose(WebSocket.NORMAL_CLOSURE, "Server shutting down");
            } catch (Exception ignored) {
            }
        }
        scheduler.shutdownNow();
    }

    private void attachLogAppender() {
        try {
            LoggerContext ctx = (LoggerContext) LogManager.getContext(false);
            Configuration config = ctx.getConfiguration();
            if (config.getAppender(APPENDER_NAME) != null) {
                config.getRootLogger().removeAppender(APPENDER_NAME);
            }
            this.logAppender = new ConsoleLogAppender();
            this.logAppender.start();
            config.addAppender(this.logAppender);
            config.getRootLogger().addAppender(this.logAppender, Level.INFO, null);
            ctx.updateLoggers();
        } catch (Throwable ex) {
            getLogger().warning("Unable to attach Log4j2 console appender: " + ex.getMessage());
        }
    }

    private void detachLogAppender() {
        if (this.logAppender == null) return;
        try {
            LoggerContext ctx = (LoggerContext) LogManager.getContext(false);
            Configuration config = ctx.getConfiguration();
            config.getRootLogger().removeAppender(APPENDER_NAME);
            this.logAppender.stop();
            ctx.updateLoggers();
        } catch (Throwable ignored) {
        } finally {
            this.logAppender = null;
        }
    }

    private synchronized void connect() {
        reconnectScheduled.set(false);
        if (shuttingDown.get() || bridgeUrl.isBlank() || nodeToken.isBlank()) {
            return;
        }
        try {
            URI uri = URI.create(bridgeUrl);
            httpClient.newWebSocketBuilder()
                .connectTimeout(Duration.ofSeconds(10))
                .buildAsync(uri, new NodeBridgeListener())
                .whenComplete((ws, err) -> {
                    if (err != null) {
                        getLogger().warning("Unable to connect to CraftMatrix node bridge (" + bridgeUrl + "): " + err.getMessage());
                        scheduleReconnect();
                        return;
                    }
                    this.socket = ws;
                    JsonObject auth = new JsonObject();
                    auth.addProperty("type", "node:auth");
                    auth.addProperty("pluginId", "craftmatrix-server");
                    auth.addProperty("token", nodeToken);
                    auth.addProperty("serverSoftware", Bukkit.getName() + " " + Bukkit.getVersion());
                    auth.addProperty("pluginVersion", getDescription().getVersion());
                    auth.add("plugins", collectPluginsJson());
                    auth.add("players", collectPlayersJson());
                    sendJson(auth);
                });
        } catch (Exception ex) {
            getLogger().warning("Invalid CraftMatrix node bridge URL " + bridgeUrl + ": " + ex.getMessage());
            scheduleReconnect();
        }
    }

    private synchronized void scheduleReconnect() {
        authenticated.set(false);
        this.socket = null;
        if (shuttingDown.get() || !reconnectScheduled.compareAndSet(false, true)) {
            return;
        }
        int delay = reconnectDelaySec;
        reconnectDelaySec = Math.min(20, reconnectDelaySec * 2);
        scheduler.schedule(this::connect, delay, TimeUnit.SECONDS);
    }

    private void sendJson(JsonObject obj) {
        WebSocket ws = this.socket;
        if (ws != null) {
            try {
                ws.sendText(GSON.toJson(obj), true);
            } catch (Exception ignored) {
            }
        }
    }

    private void enqueueOrSendLog(String level, String source, String message, long timestamp) {
        if (shuttingDown.get() || message == null || message.isBlank()) return;

        JsonObject payload = new JsonObject();
        payload.addProperty("level", level);
        payload.addProperty("source", source);
        payload.addProperty("message", message.length() > 2000 ? message.substring(0, 2000) : message);
        payload.addProperty("timestamp", timestamp);

        JsonObject wrapper = new JsonObject();
        wrapper.addProperty("type", "node:log");
        wrapper.add("payload", payload);

        if (authenticated.get() && this.socket != null) {
            sendJson(wrapper);
            return;
        }

        synchronized (pendingLogQueue) {
            if (pendingLogQueue.size() >= MAX_BUFFERED_LOGS) {
                pendingLogQueue.pollFirst();
            }
            pendingLogQueue.addLast(wrapper);
        }
    }

    private void flushPendingLogs() {
        synchronized (pendingLogQueue) {
            while (!pendingLogQueue.isEmpty() && authenticated.get() && this.socket != null) {
                sendJson(pendingLogQueue.pollFirst());
            }
        }
    }

    private void sendHeartbeatSafe() {
        if (!authenticated.get() || shuttingDown.get()) return;
        try {
            JsonObject payload = new JsonObject();
            payload.addProperty("serverSoftware", Bukkit.getName() + " " + Bukkit.getVersion());
            payload.addProperty("pluginVersion", getDescription().getVersion());
            payload.addProperty("onlinePlayers", Bukkit.getOnlinePlayers().size());
            payload.addProperty("maxPlayers", Bukkit.getMaxPlayers());
            payload.add("plugins", collectPluginsJson());
            payload.add("players", collectPlayersJson());
            payload.add("memory", collectMemoryJson());

            JsonObject wrapper = new JsonObject();
            wrapper.addProperty("type", "node:heartbeat");
            wrapper.add("payload", payload);
            sendJson(wrapper);
        } catch (Throwable ignored) {
        }
    }

    private JsonObject collectMemoryJson() {
        Runtime rt = Runtime.getRuntime();
        long allocated = Math.max(0L, rt.totalMemory());
        long free = Math.max(0L, rt.freeMemory());
        long used = Math.max(0L, allocated - free);
        long rawMax = rt.maxMemory();
        long max = (rawMax > 0L && rawMax < Long.MAX_VALUE) ? rawMax : allocated;

        JsonObject mem = new JsonObject();
        mem.addProperty("usedBytes", used);
        mem.addProperty("allocatedBytes", allocated);
        mem.addProperty("maxBytes", Math.max(max, used));
        return mem;
    }

    private void sendPlayersUpdateSafe() {
        if (!authenticated.get() || shuttingDown.get()) return;
        try {
            JsonObject payload = new JsonObject();
            payload.addProperty("onlinePlayers", Bukkit.getOnlinePlayers().size());
            payload.add("players", collectPlayersJson());

            JsonObject wrapper = new JsonObject();
            wrapper.addProperty("type", "node:players");
            wrapper.add("payload", payload);
            sendJson(wrapper);
        } catch (Throwable ignored) {
        }
    }

    private JsonArray collectPlayersJson() {
        JsonArray arr = new JsonArray();
        try {
            String mcVersion = "—";
            try {
                Method getMcVersion = Bukkit.class.getMethod("getMinecraftVersion");
                Object v = getMcVersion.invoke(null);
                if (v != null && !v.toString().isBlank()) {
                    mcVersion = v.toString();
                }
            } catch (Throwable ignored) {
                mcVersion = Bukkit.getVersion();
            }

            for (Player player : Bukkit.getOnlinePlayers()) {
                JsonObject p = new JsonObject();
                p.addProperty("uuid", player.getUniqueId().toString());
                p.addProperty("username", player.getName());
                int ping = 0;
                try {
                    ping = Math.max(0, player.getPing());
                } catch (Throwable ignored) {
                }
                p.addProperty("latencyMs", ping);

                String proto = mcVersion;
                try {
                    Method getProto = player.getClass().getMethod("getProtocolVersion");
                    Object pv = getProto.invoke(player);
                    if (pv instanceof Number n && n.intValue() > 0) {
                        proto = mcVersion + " (p" + n.intValue() + ")";
                    }
                } catch (Throwable ignored) {
                }
                p.addProperty("protocolVersion", proto);
                arr.add(p);
            }
        } catch (Throwable ignored) {
        }
        return arr;
    }

    private Player findOnlinePlayer(JsonObject params) {
        if (params.has("uuid") && params.get("uuid").isJsonPrimitive()) {
            String rawUuid = params.get("uuid").getAsString().trim();
            if (!rawUuid.isEmpty()) {
                try {
                    Player byUuid = Bukkit.getPlayer(UUID.fromString(rawUuid));
                    if (byUuid != null) {
                        return byUuid;
                    }
                } catch (IllegalArgumentException ignored) {
                }
            }
        }
        if (params.has("username") && params.get("username").isJsonPrimitive()) {
            String username = params.get("username").getAsString().trim();
            if (!username.isEmpty()) {
                return Bukkit.getPlayerExact(username);
            }
        }
        return null;
    }

    private void handleRpc(JsonObject msg) {
        String id = msg.has("id") ? msg.get("id").getAsString() : "";
        String action = msg.has("action") ? msg.get("action").getAsString() : "";
        JsonObject params = msg.has("params") && msg.get("params").isJsonObject()
            ? msg.getAsJsonObject("params")
            : new JsonObject();

        try {
            switch (action) {
                case "command.execute" -> {
                    String command = params.has("command") ? params.get("command").getAsString().trim() : "";
                    if (command.isEmpty()) {
                        sendRpcResult(id, false, "Command cannot be empty");
                        return;
                    }
                    String cleanCmd = command.startsWith("/") ? command.substring(1).trim() : command;
                    if (cleanCmd.isEmpty()) {
                        sendRpcResult(id, false, "Command cannot be empty");
                        return;
                    }

                    runOnServerThread(() -> {
                        try {
                            boolean executed = Bukkit.dispatchCommand(Bukkit.getConsoleSender(), cleanCmd);
                            sendRpcResult(
                                id,
                                executed,
                                executed ? "Dispatched command: " + cleanCmd : "Unknown or rejected command: " + cleanCmd
                            );
                        } catch (Throwable ex) {
                            sendRpcResult(id, false, "Command execution failed: " + ex.getMessage());
                        }
                    });
                }

                case "config.list" -> handleConfigList(id);

                case "config.read" -> {
                    ConfigFileSpec spec = resolveAllowedSpec(params);
                    if (spec == null) {
                        sendRpcResult(id, false, "Requested config file is not in the server config allowlist");
                        return;
                    }
                    handleConfigRead(id, spec);
                }

                case "config.write" -> {
                    ConfigFileSpec spec = resolveAllowedSpec(params);
                    if (spec == null) {
                        sendRpcResult(id, false, "Requested config file is not in the server config allowlist");
                        return;
                    }
                    if (!params.has("content") || !params.get("content").isJsonPrimitive()) {
                        sendRpcResult(id, false, "Config content is required");
                        return;
                    }
                    handleConfigWrite(id, spec, params.get("content").getAsString());
                }

                case "config.restore" -> {
                    ConfigFileSpec spec = resolveAllowedSpec(params);
                    if (spec == null) {
                        sendRpcResult(id, false, "Requested config file is not in the server config allowlist");
                        return;
                    }
                    handleConfigRestore(id, spec);
                }

                case "plugin.install" -> {
                    String rawName = params.has("fileName") ? params.get("fileName").getAsString() : "";
                    String cleanName = sanitizeJarFileName(rawName, false);
                    byte[] bytes = Base64.getDecoder().decode(params.get("contentBase64").getAsString());
                    String expectedSha = params.has("sha256") ? params.get("sha256").getAsString().trim().toLowerCase(Locale.ROOT) : "";
                    if (!expectedSha.isEmpty()) {
                        String actualSha = sha256Hex(bytes);
                        if (!actualSha.equals(expectedSha)) {
                            sendRpcResult(id, false, "SHA-256 verification failed for " + cleanName);
                            return;
                        }
                    }
                    Files.createDirectories(pluginsDirectory);
                    Path dest = confinePluginPath(cleanName);
                    Path disabled = confinePluginPath(cleanName + ".disabled");
                    Path tmp = confinePluginPath(cleanName + ".tmp-" + UUID.randomUUID());
                    Files.write(tmp, bytes);
                    Files.move(tmp, dest, StandardCopyOption.REPLACE_EXISTING);
                    Files.deleteIfExists(disabled);
                    sendRpcResult(id, true, "Synced " + cleanName + " to server plugins/ (restart server to load)");
                }

                case "plugin.toggle" -> {
                    String rawName = params.has("fileName") ? params.get("fileName").getAsString() : "";
                    String cleanName = sanitizeJarFileName(rawName, false);
                    boolean enabled = params.has("enabled") && params.get("enabled").getAsBoolean();
                    Path enabledPath = confinePluginPath(cleanName);
                    Path disabledPath = confinePluginPath(cleanName + ".disabled");
                    if (enabled) {
                        if (Files.exists(disabledPath)) {
                            Files.move(disabledPath, enabledPath, StandardCopyOption.REPLACE_EXISTING);
                        }
                    } else {
                        if (Files.exists(enabledPath)) {
                            Files.move(enabledPath, disabledPath, StandardCopyOption.REPLACE_EXISTING);
                        }
                    }
                    sendRpcResult(id, true, (enabled ? "Enabled " : "Disabled ") + cleanName + " in server plugins/");
                }

                case "plugin.uninstall" -> {
                    String rawName = params.has("fileName") ? params.get("fileName").getAsString() : "";
                    String cleanName = sanitizeJarFileName(rawName, false);
                    Path enabledPath = confinePluginPath(cleanName);
                    Path disabledPath = confinePluginPath(cleanName + ".disabled");
                    Files.deleteIfExists(disabledPath);
                    if (Files.exists(enabledPath)) {
                        try {
                            Files.delete(enabledPath);
                        } catch (IOException lockEx) {
                            try {
                                Files.move(enabledPath, disabledPath, StandardCopyOption.REPLACE_EXISTING);
                            } catch (IOException moveEx) {
                                enabledPath.toFile().deleteOnExit();
                                sendRpcResult(id, true, "Scheduled " + cleanName + " for removal on server exit");
                                return;
                            }
                            sendRpcResult(id, true, "Disabled locked " + cleanName + " in server plugins/ (" + lockEx.getMessage() + ")");
                            return;
                        }
                    }
                    sendRpcResult(id, true, "Removed " + cleanName + " from server plugins/");
                }

                case "player.kick" -> {
                    Player target = findOnlinePlayer(params);
                    if (target == null) {
                        sendRpcResult(id, false, "Player is not currently online on this server");
                        return;
                    }
                    String targetName = target.getName();
                    String reason = params.has("reason") && params.get("reason").isJsonPrimitive()
                        ? params.get("reason").getAsString().replaceAll("[\\r\\n\\x00]", " ").trim()
                        : "";
                    String kickMsg = reason.isEmpty() ? "Disconnected by server administrator" : reason;

                    runOnPlayerThread(target, () -> {
                        try {
                            if (!target.isOnline()) {
                                sendRpcResult(id, false, "Player is no longer online");
                                return;
                            }
                            target.kickPlayer(kickMsg);
                            sendRpcResult(id, true, "Kicked " + targetName + " from server");
                            scheduler.schedule(this::sendPlayersUpdateSafe, 200, TimeUnit.MILLISECONDS);
                        } catch (Throwable ex) {
                            sendRpcResult(id, false, "Kick failed: " + ex.getMessage());
                        }
                    });
                }

                case "server.shutdown" -> {
                    String reason = params.has("reason") && !params.get("reason").getAsString().isBlank()
                        ? params.get("reason").getAsString().replaceAll("[\\r\\n\\x00]", " ").trim()
                        : "Server shutting down via CraftMatrix";
                    clearLauncherRestartMarker();
                    sendRpcResult(id, true, "Initiating graceful server shutdown");
                    scheduler.schedule(() -> runOnServerThread(() -> {
                        if (!reason.isBlank()) {
                            Bukkit.broadcastMessage(reason);
                        }
                        Bukkit.shutdown();
                    }), 250, TimeUnit.MILLISECONDS);
                }

                case "server.restart" -> {
                    String reason = params.has("reason") && !params.get("reason").getAsString().isBlank()
                        ? params.get("reason").getAsString().replaceAll("[\\r\\n\\x00]", " ").trim()
                        : "Server restarting via CraftMatrix";
                    boolean managedByLauncher = isManagedByCraftMatrixLauncher();
                    if (managedByLauncher) {
                        writeLauncherRestartMarker(reason);
                        sendRpcResult(
                            id,
                            true,
                            "Initiating graceful server restart via CraftMatrix Launcher (staged updates will be applied automatically)"
                        );
                        scheduler.schedule(() -> runOnServerThread(() -> {
                            if (!reason.isBlank()) {
                                Bukkit.broadcastMessage(reason);
                            }
                            Bukkit.shutdown();
                        }), 250, TimeUnit.MILLISECONDS);
                        return;
                    }
                    boolean hasSpigotRestart = false;
                    try {
                        Object spigot = Bukkit.getServer().getClass().getMethod("spigot").invoke(Bukkit.getServer());
                        if (spigot != null) {
                            spigot.getClass().getMethod("restart");
                            hasSpigotRestart = true;
                        }
                    } catch (Throwable ignored) {
                    }
                    final boolean useSpigotRestart = hasSpigotRestart;
                    sendRpcResult(
                        id,
                        true,
                        useSpigotRestart
                            ? "Initiating server restart (via Spigot/Paper restart script or host supervisor)"
                            : "Initiating graceful shutdown for restart (requires CraftMatrix Launcher or host supervisor)"
                    );
                    scheduler.schedule(() -> runOnServerThread(() -> {
                        if (!reason.isBlank()) {
                            Bukkit.broadcastMessage(reason);
                        }
                        if (useSpigotRestart) {
                            try {
                                Object spigot = Bukkit.getServer().getClass().getMethod("spigot").invoke(Bukkit.getServer());
                                spigot.getClass().getMethod("restart").invoke(spigot);
                                return;
                            } catch (Throwable ignored) {
                            }
                        }
                        Bukkit.shutdown();
                    }), 250, TimeUnit.MILLISECONDS);
                }

                case "file.list" -> handleFileList(id, params);
                case "file.read" -> handleFileRead(id, params);
                case "file.write" -> handleFileWrite(id, params);
                case "file.download" -> handleFileDownload(id, params);
                case "file.upload" -> handleFileUpload(id, params);
                case "file.mkdir" -> handleFileMkdir(id, params);
                case "file.rename" -> handleFileRename(id, params);
                case "file.delete" -> handleFileDelete(id, params);

                case "server.upgrade.info" -> handleUpgradeInfo(id);
                case "server.upgrade.begin" -> handleUpgradeBegin(id, params);
                case "server.upgrade.chunk" -> handleUpgradeChunk(id, params);
                case "server.upgrade.commit" -> handleUpgradeCommit(id, params);
                case "server.upgrade.abort" -> handleUpgradeAbort(id, params);

                case "node.self_update" -> handleSelfUpdate(id, params);

                default -> sendRpcResult(id, false, "Unsupported node bridge action: " + action);
            }
        } catch (Exception ex) {
            sendRpcResult(id, false, ex.getMessage() != null ? ex.getMessage() : "Node bridge action failed");
        }
    }

    private void handleSelfUpdate(String id, JsonObject params) throws Exception {
        if (!params.has("contentBase64") || !params.get("contentBase64").isJsonPrimitive()) {
            sendRpcResult(id, false, "Plugin JAR payload is required");
            return;
        }
        String expectedSha = params.has("sha256") && params.get("sha256").isJsonPrimitive()
            ? params.get("sha256").getAsString().trim().toLowerCase(Locale.ROOT)
            : "";
        if (expectedSha.length() != 64 || !expectedSha.matches("^[a-f0-9]+$")) {
            sendRpcResult(id, false, "Valid SHA-256 checksum is required for plugin self-update");
            return;
        }

        byte[] bytes = Base64.getDecoder().decode(params.get("contentBase64").getAsString());
        if (bytes.length < 4 || bytes.length > 16 * 1024 * 1024) {
            sendRpcResult(id, false, "Plugin JAR size is invalid or exceeds 16 MB limit");
            return;
        }
        if (bytes[0] != 0x50 || bytes[1] != 0x4B || bytes[2] != 0x03 || bytes[3] != 0x04) {
            sendRpcResult(id, false, "Plugin update payload is not a valid JAR archive");
            return;
        }

        String actualSha = sha256Hex(bytes);
        if (!actualSha.equals(expectedSha)) {
            sendRpcResult(id, false, "SHA-256 mismatch on server host; aborted plugin update");
            return;
        }

        Files.createDirectories(pluginsDirectory);
        Path realPluginsDir = pluginsDirectory.toRealPath();
        String targetJar = "craftmatrix-server.jar";
        try {
            Path selfPath = getFile().toPath().toAbsolutePath().normalize();
            if (selfPath.getParent() != null && selfPath.getParent().toRealPath().equals(realPluginsDir)) {
                String candidate = selfPath.getFileName().toString();
                if (isValidJarBasename(candidate)) {
                    targetJar = candidate;
                }
            }
        } catch (Exception ignored) {
        }

        Path targetPath = realPluginsDir.resolve(targetJar).normalize();
        if (!realPluginsDir.equals(targetPath.getParent()) || Files.isSymbolicLink(targetPath)) {
            sendRpcResult(id, false, "Target plugin JAR path escapes plugins/ or is a symlink");
            return;
        }

        Path tempPath = realPluginsDir.resolve(targetJar + ".craftmatrix.tmp-" + UUID.randomUUID()).normalize();
        if (!realPluginsDir.equals(tempPath.getParent())) {
            sendRpcResult(id, false, "Temporary plugin update path escapes plugins/");
            return;
        }

        Files.write(tempPath, bytes);
        try {
            String backupName = null;
            if (Files.exists(targetPath)) {
                Path backupPath = realPluginsDir.resolve(targetJar + ".bak").normalize();
                if (!realPluginsDir.equals(backupPath.getParent()) || Files.isSymbolicLink(backupPath)) {
                    Files.deleteIfExists(tempPath);
                    sendRpcResult(id, false, "Plugin backup path escapes plugins/ or is a symlink");
                    return;
                }
                Files.copy(targetPath, backupPath, StandardCopyOption.REPLACE_EXISTING);
                backupName = backupPath.getFileName().toString();
            }

            String stagedJar = null;
            try {
                try {
                    Files.move(tempPath, targetPath, StandardCopyOption.REPLACE_EXISTING, StandardCopyOption.ATOMIC_MOVE);
                } catch (IOException atomicEx) {
                    Files.move(tempPath, targetPath, StandardCopyOption.REPLACE_EXISTING);
                }
            } catch (IOException lockEx) {
                Path stagedPath = realPluginsDir.resolve(targetJar + ".upgrade.jar").normalize();
                Files.move(tempPath, stagedPath, StandardCopyOption.REPLACE_EXISTING);
                stagedJar = stagedPath.getFileName().toString();
            }

            JsonObject data = new JsonObject();
            data.addProperty("targetJar", targetJar);
            data.addProperty("sizeBytes", bytes.length);
            data.addProperty("sha256", actualSha);
            if (backupName != null) data.addProperty("backupJar", backupName);
            if (stagedJar != null) data.addProperty("stagedJar", stagedJar);

            String msg = stagedJar != null
                ? "Verified and staged as plugins/" + stagedJar + " because " + targetJar + " is locked. Stop the server and replace it to finish updating."
                : "Verified and updated plugins/" + targetJar + (backupName != null ? " (backup: " + backupName + ")" : "") + ". Restart the server to load it.";
            sendRpcResult(id, true, msg, data);
        } catch (IOException ex) {
            try {
                Files.deleteIfExists(tempPath);
            } catch (IOException ignored) {
            }
            throw ex;
        }
    }

    private boolean isValidJarBasename(String name) {
        if (name == null || name.isBlank() || name.length() > 160) return false;
        if (name.contains("/") || name.contains("\\") || name.contains("..") || name.indexOf('\0') >= 0) {
            return false;
        }
        return SAFE_JAR_BASENAME.matcher(name).matches();
    }

    private String detectRunningJarName() {
        try {
            var codeSource = Bukkit.getServer().getClass().getProtectionDomain() != null
                ? Bukkit.getServer().getClass().getProtectionDomain().getCodeSource()
                : null;
            if (codeSource == null || codeSource.getLocation() == null) return null;
            Path codePath = Path.of(codeSource.getLocation().toURI()).toAbsolutePath().normalize();
            Path realRoot = serverRoot.toRealPath();
            Path parent = codePath.getParent();
            if (parent == null || !parent.equals(realRoot)) return null;
            String fileName = codePath.getFileName().toString();
            return isValidJarBasename(fileName) ? fileName : null;
        } catch (Exception ignored) {
            return null;
        }
    }

    private List<String> listRootJarNames() throws IOException {
        Path realRoot = serverRoot.toRealPath();
        List<String> jars = new ArrayList<>();
        try (Stream<Path> stream = Files.list(realRoot)) {
            stream.forEach(p -> {
                if (Files.isSymbolicLink(p) || !Files.isRegularFile(p, LinkOption.NOFOLLOW_LINKS)) {
                    return;
                }
                String name = p.getFileName().toString();
                String lower = name.toLowerCase(Locale.ROOT);
                if (!lower.endsWith(".jar")
                    || lower.contains(".craftmatrix.tmp-")
                    || lower.endsWith(".upgrade.jar")) {
                    return;
                }
                if (isValidJarBasename(name)) {
                    jars.add(name);
                }
            });
        }
        jars.sort(String.CASE_INSENSITIVE_ORDER);
        return jars;
    }

    private void abortUpgradeSessionLocked(String expectedSessionId) {
        synchronized (upgradeLock) {
            if (activeUpgradeSession == null) return;
            if (expectedSessionId != null && !expectedSessionId.equals(activeUpgradeSession.sessionId)) {
                return;
            }
            UpgradeSession session = activeUpgradeSession;
            activeUpgradeSession = null;
            try {
                session.outputStream.close();
            } catch (IOException ignored) {
            }
            try {
                Files.deleteIfExists(session.tempPath);
            } catch (IOException ignored) {
            }
        }
    }

    private String bytesToHex(byte[] bytes) {
        StringBuilder sb = new StringBuilder(bytes.length * 2);
        for (byte b : bytes) {
            sb.append(Character.forDigit((b >> 4) & 0xF, 16));
            sb.append(Character.forDigit(b & 0xF, 16));
        }
        return sb.toString();
    }

    private void handleUpgradeInfo(String id) throws IOException {
        JsonObject data = new JsonObject();
        String detected = detectRunningJarName();
        if (detected != null) {
            data.addProperty("detectedJarFileName", detected);
        }
        JsonArray rootJars = new JsonArray();
        for (String jar : listRootJarNames()) {
            rootJars.add(jar);
        }
        data.add("rootJars", rootJars);
        sendRpcResult(id, true, "Inspected server JAR files", data);
    }

    private void handleUpgradeBegin(String id, JsonObject params) throws Exception {
        String targetJar = params.has("targetJar") && params.get("targetJar").isJsonPrimitive()
            ? params.get("targetJar").getAsString().trim()
            : "";
        if (!isValidJarBasename(targetJar)) {
            sendRpcResult(id, false, "Invalid target JAR filename");
            return;
        }
        long expectedSize = params.has("expectedSize") && params.get("expectedSize").isJsonPrimitive()
            ? params.get("expectedSize").getAsLong()
            : -1L;
        if (expectedSize <= 4 || expectedSize > MAX_UPGRADE_JAR_BYTES) {
            sendRpcResult(id, false, "JAR size is invalid or exceeds 250 MB limit");
            return;
        }
        String algorithm = params.has("checksumAlgorithm") && params.get("checksumAlgorithm").isJsonPrimitive()
            ? params.get("checksumAlgorithm").getAsString().trim().toLowerCase(Locale.ROOT)
            : "sha256";
        String javaAlg;
        int expectedHexLen;
        if ("sha256".equals(algorithm)) {
            javaAlg = "SHA-256";
            expectedHexLen = 64;
        } else if ("md5".equals(algorithm)) {
            javaAlg = "MD5";
            expectedHexLen = 32;
        } else {
            sendRpcResult(id, false, "Unsupported checksum algorithm");
            return;
        }
        String expectedChecksum = params.has("checksum") && params.get("checksum").isJsonPrimitive()
            ? params.get("checksum").getAsString().trim().toLowerCase(Locale.ROOT)
            : "";
        if (expectedChecksum.length() != expectedHexLen || !expectedChecksum.matches("^[a-f0-9]+$")) {
            sendRpcResult(id, false, "Invalid checksum format");
            return;
        }

        Path realRoot = serverRoot.toRealPath();
        Path targetPath = realRoot.resolve(targetJar).normalize();
        if (!realRoot.equals(targetPath.getParent()) || Files.isSymbolicLink(targetPath)) {
            sendRpcResult(id, false, "Target JAR path is outside server root or is a symlink");
            return;
        }

        String sessionId = UUID.randomUUID().toString();
        Path tempPath = realRoot.resolve(targetJar + ".craftmatrix.tmp-" + sessionId).normalize();
        if (!realRoot.equals(tempPath.getParent())) {
            sendRpcResult(id, false, "Temporary upgrade path escapes server root");
            return;
        }

        synchronized (upgradeLock) {
            abortUpgradeSessionLocked(null);
            OutputStream out = Files.newOutputStream(
                tempPath,
                java.nio.file.StandardOpenOption.CREATE_NEW,
                java.nio.file.StandardOpenOption.WRITE
            );
            activeUpgradeSession = new UpgradeSession(
                sessionId,
                targetJar,
                targetPath,
                tempPath,
                out,
                MessageDigest.getInstance(javaAlg),
                algorithm,
                expectedChecksum,
                expectedSize
            );
        }

        JsonObject data = new JsonObject();
        data.addProperty("sessionId", sessionId);
        data.addProperty("targetJar", targetJar);
        sendRpcResult(id, true, "Started staged JAR upgrade for " + targetJar, data);
    }

    private void handleUpgradeChunk(String id, JsonObject params) throws IOException {
        String sessionId = params.has("sessionId") && params.get("sessionId").isJsonPrimitive()
            ? params.get("sessionId").getAsString().trim()
            : "";
        String b64 = params.has("data") && params.get("data").isJsonPrimitive()
            ? params.get("data").getAsString()
            : "";
        if (sessionId.isEmpty() || b64.isEmpty()) {
            sendRpcResult(id, false, "Missing upgrade sessionId or chunk data");
            return;
        }

        byte[] chunk = Base64.getDecoder().decode(b64);
        long written;
        long expected;
        synchronized (upgradeLock) {
            if (activeUpgradeSession == null || !activeUpgradeSession.sessionId.equals(sessionId)) {
                sendRpcResult(id, false, "Upgrade session is missing or expired");
                return;
            }
            if (activeUpgradeSession.bytesWritten + chunk.length > activeUpgradeSession.expectedSize
                || activeUpgradeSession.bytesWritten + chunk.length > MAX_UPGRADE_JAR_BYTES) {
                abortUpgradeSessionLocked(sessionId);
                sendRpcResult(id, false, "Upgrade payload exceeded declared JAR size");
                return;
            }
            activeUpgradeSession.outputStream.write(chunk);
            activeUpgradeSession.digest.update(chunk);
            activeUpgradeSession.bytesWritten += chunk.length;
            written = activeUpgradeSession.bytesWritten;
            expected = activeUpgradeSession.expectedSize;
        }

        JsonObject data = new JsonObject();
        data.addProperty("bytesWritten", written);
        data.addProperty("expectedSize", expected);
        sendRpcResult(id, true, "Chunk received", data);
    }

    private void handleUpgradeCommit(String id, JsonObject params) throws IOException {
        String sessionId = params.has("sessionId") && params.get("sessionId").isJsonPrimitive()
            ? params.get("sessionId").getAsString().trim()
            : "";

        UpgradeSession session;
        synchronized (upgradeLock) {
            if (activeUpgradeSession == null || !activeUpgradeSession.sessionId.equals(sessionId)) {
                sendRpcResult(id, false, "Upgrade session is missing or expired");
                return;
            }
            session = activeUpgradeSession;
            activeUpgradeSession = null;
        }

        try {
            session.outputStream.flush();
            session.outputStream.close();

            if (session.bytesWritten != session.expectedSize) {
                Files.deleteIfExists(session.tempPath);
                sendRpcResult(id, false, "Upgrade transfer size mismatch; aborted");
                return;
            }

            byte[] magic = new byte[4];
            try (InputStream in = Files.newInputStream(session.tempPath)) {
                if (in.read(magic) != 4 || magic[0] != 0x50 || magic[1] != 0x4B || magic[2] != 0x03 || magic[3] != 0x04) {
                    Files.deleteIfExists(session.tempPath);
                    sendRpcResult(id, false, "Uploaded file is not a valid JAR archive; aborted");
                    return;
                }
            }

            String actualChecksum = bytesToHex(session.digest.digest());
            if (!actualChecksum.equals(session.expectedChecksum)) {
                Files.deleteIfExists(session.tempPath);
                sendRpcResult(id, false, "Checksum mismatch on server host (" + session.algorithm.toUpperCase(Locale.ROOT) + "); aborted");
                return;
            }

            if (Files.isSymbolicLink(session.targetPath)) {
                Files.deleteIfExists(session.tempPath);
                sendRpcResult(id, false, "Target JAR path is a symlink; aborted");
                return;
            }

            Path realRoot = serverRoot.toRealPath();
            String backupName = null;
            if (Files.exists(session.targetPath)) {
                Path backupPath = realRoot.resolve(session.targetJar + ".bak").normalize();
                if (!realRoot.equals(backupPath.getParent()) || Files.isSymbolicLink(backupPath)) {
                    Files.deleteIfExists(session.tempPath);
                    sendRpcResult(id, false, "Backup path escapes server root or is a symlink");
                    return;
                }
                Files.copy(session.targetPath, backupPath, StandardCopyOption.REPLACE_EXISTING);
                backupName = backupPath.getFileName().toString();
            }

            String stagedJar = null;
            try {
                try {
                    Files.move(session.tempPath, session.targetPath, StandardCopyOption.REPLACE_EXISTING, StandardCopyOption.ATOMIC_MOVE);
                } catch (IOException atomicEx) {
                    Files.move(session.tempPath, session.targetPath, StandardCopyOption.REPLACE_EXISTING);
                }
            } catch (IOException lockEx) {
                Path stagedPath = realRoot.resolve(session.targetJar + ".upgrade.jar").normalize();
                Files.move(session.tempPath, stagedPath, StandardCopyOption.REPLACE_EXISTING);
                stagedJar = stagedPath.getFileName().toString();
            }

            JsonObject data = new JsonObject();
            data.addProperty("targetJar", session.targetJar);
            data.addProperty("sizeBytes", session.bytesWritten);
            data.addProperty("checksum", actualChecksum);
            data.addProperty("checksumAlgorithm", session.algorithm);
            if (backupName != null) data.addProperty("backupJar", backupName);
            if (stagedJar != null) data.addProperty("stagedJar", stagedJar);

            String msg = stagedJar != null
                ? "Verified and staged as " + stagedJar + " because " + session.targetJar + " is locked. Stop the server and replace it to finish upgrading."
                : "Verified and installed " + session.targetJar + (backupName != null ? " (backup: " + backupName + ")" : "") + ". Restart the server to apply.";
            sendRpcResult(id, true, msg, data);
        } catch (IOException ex) {
            try {
                Files.deleteIfExists(session.tempPath);
            } catch (IOException ignored) {
            }
            throw ex;
        }
    }

    private void handleUpgradeAbort(String id, JsonObject params) {
        String sessionId = params.has("sessionId") && params.get("sessionId").isJsonPrimitive()
            ? params.get("sessionId").getAsString().trim()
            : null;
        abortUpgradeSessionLocked(sessionId != null && !sessionId.isEmpty() ? sessionId : null);
        sendRpcResult(id, true, "Cleared staged upgrade session");
    }

    private void handleFileList(String id, JsonObject params) throws IOException {
        String relPath = normalizeRelativeFilePath(
            params.has("path") && params.get("path").isJsonPrimitive() ? params.get("path").getAsString() : "",
            true
        );
        Path realRoot = serverRoot.toRealPath();
        Path dir = resolveConfinedFilePath(realRoot, relPath, true);
        if (!Files.isDirectory(dir, LinkOption.NOFOLLOW_LINKS)) {
            sendRpcResult(id, false, "Requested path is not a directory");
            return;
        }
        List<JsonObject> dirs = new ArrayList<>();
        List<JsonObject> files = new ArrayList<>();
        boolean truncated = false;
        try (Stream<Path> stream = Files.list(dir)) {
            List<Path> children = new ArrayList<>();
            stream.forEach(children::add);
            for (Path child : children) {
                if (dirs.size() + files.size() >= MAX_FILE_LIST_ENTRIES) {
                    truncated = true;
                    break;
                }
                String name = child.getFileName().toString();
                String childRel = relPath.isEmpty() ? name : relPath + "/" + name;
                BasicFileAttributes attrs;
                try {
                    attrs = Files.readAttributes(child, BasicFileAttributes.class, LinkOption.NOFOLLOW_LINKS);
                } catch (IOException ignored) {
                    continue;
                }
                boolean isDir = attrs.isDirectory();
                boolean isSymlink = attrs.isSymbolicLink();
                JsonObject item = new JsonObject();
                item.addProperty("name", name);
                item.addProperty("path", childRel);
                item.addProperty("type", isDir ? "directory" : "file");
                item.addProperty("size", isDir ? 0L : attrs.size());
                item.addProperty("modifiedAt", attrs.lastModifiedTime().toMillis());
                item.addProperty("isSymlink", isSymlink);
                item.addProperty("protected", isProtectedFile(childRel));
                if (isDir) {
                    dirs.add(item);
                } else {
                    files.add(item);
                }
            }
        }
        Comparator<JsonObject> byName = Comparator.comparing(
            o -> o.get("name").getAsString().toLowerCase(Locale.ROOT)
        );
        dirs.sort(byName);
        files.sort(byName);
        JsonArray entries = new JsonArray();
        for (JsonObject d : dirs) entries.add(d);
        for (JsonObject f : files) entries.add(f);

        String parent = null;
        if (!relPath.isEmpty()) {
            int slash = relPath.lastIndexOf('/');
            parent = slash >= 0 ? relPath.substring(0, slash) : "";
        }
        JsonObject data = new JsonObject();
        data.addProperty("path", relPath);
        if (parent != null) {
            data.addProperty("parent", parent);
        } else {
            data.add("parent", com.google.gson.JsonNull.INSTANCE);
        }
        data.addProperty("truncated", truncated);
        data.add("entries", entries);
        sendRpcResult(id, true, "Listed directory", data);
    }

    private void handleFileRead(String id, JsonObject params) throws IOException {
        String relPath = normalizeRelativeFilePath(
            params.has("path") && params.get("path").isJsonPrimitive() ? params.get("path").getAsString() : "",
            false
        );
        if (isProtectedConfigFile(relPath)) {
            sendRpcResult(id, false, "Access to " + relPath + " is protected");
            return;
        }
        Path realRoot = serverRoot.toRealPath();
        Path target = resolveConfinedFilePath(realRoot, relPath, true);
        if (!Files.isRegularFile(target, LinkOption.NOFOLLOW_LINKS)) {
            sendRpcResult(id, false, "Requested path is not a regular file");
            return;
        }
        long size = Files.size(target);
        if (size > MAX_FILE_EDIT_BYTES) {
            sendRpcResult(id, false, "File exceeds 1 MB in-browser editor limit. Use Download instead.");
            return;
        }
        byte[] raw = Files.readAllBytes(target);
        boolean isBinary = hasBinaryBytes(raw);
        JsonObject data = new JsonObject();
        data.addProperty("path", relPath);
        data.addProperty("name", target.getFileName().toString());
        data.addProperty("size", raw.length);
        data.addProperty("modifiedAt", Files.getLastModifiedTime(target, LinkOption.NOFOLLOW_LINKS).toMillis());
        data.addProperty("isBinary", isBinary);
        data.addProperty("content", isBinary ? "" : new String(raw, StandardCharsets.UTF_8));
        sendRpcResult(id, true, isBinary ? "Binary file detected" : "Loaded file", data);
    }

    private void handleFileWrite(String id, JsonObject params) throws IOException {
        String relPath = normalizeRelativeFilePath(
            params.has("path") && params.get("path").isJsonPrimitive() ? params.get("path").getAsString() : "",
            false
        );
        if (isProtectedConfigFile(relPath)) {
            sendRpcResult(id, false, "Modifying " + relPath + " is protected");
            return;
        }
        if (!params.has("content") || !params.get("content").isJsonPrimitive()) {
            sendRpcResult(id, false, "File content is required");
            return;
        }
        String content = params.get("content").getAsString();
        if (content.indexOf('\0') >= 0) {
            sendRpcResult(id, false, "File content contains invalid null bytes");
            return;
        }
        byte[] encoded = content.getBytes(StandardCharsets.UTF_8);
        if (encoded.length > MAX_FILE_EDIT_BYTES) {
            sendRpcResult(id, false, "File content exceeds 1 MB limit");
            return;
        }
        Path realRoot = serverRoot.toRealPath();
        Path target = resolveConfinedFilePath(realRoot, relPath, false);
        if (Files.isDirectory(target, LinkOption.NOFOLLOW_LINKS)) {
            sendRpcResult(id, false, "Cannot overwrite a directory");
            return;
        }
        Path parent = target.getParent();
        if (parent != null && !Files.exists(parent, LinkOption.NOFOLLOW_LINKS)) {
            Files.createDirectories(parent);
            if (!parent.toRealPath().startsWith(realRoot)) {
                throw new SecurityException("Target directory escapes server root");
            }
        }
        Path tmp = target.resolveSibling(target.getFileName().toString() + ".vm.tmp-" + UUID.randomUUID()).normalize();
        if (!tmp.startsWith(realRoot)) {
            throw new SecurityException("Temporary file escapes server root");
        }
        Files.write(tmp, encoded);
        Files.move(tmp, target, StandardCopyOption.REPLACE_EXISTING);

        JsonObject data = new JsonObject();
        data.addProperty("path", relPath);
        data.addProperty("name", target.getFileName().toString());
        data.addProperty("size", encoded.length);
        data.addProperty("modifiedAt", Files.getLastModifiedTime(target, LinkOption.NOFOLLOW_LINKS).toMillis());
        sendRpcResult(id, true, "Saved " + relPath, data);
    }

    private void handleFileDownload(String id, JsonObject params) throws IOException {
        String relPath = normalizeRelativeFilePath(
            params.has("path") && params.get("path").isJsonPrimitive() ? params.get("path").getAsString() : "",
            false
        );
        if (isProtectedConfigFile(relPath)) {
            sendRpcResult(id, false, "Downloading " + relPath + " is protected");
            return;
        }
        Path realRoot = serverRoot.toRealPath();
        Path target = resolveConfinedFilePath(realRoot, relPath, true);
        if (!Files.isRegularFile(target, LinkOption.NOFOLLOW_LINKS)) {
            sendRpcResult(id, false, "Requested path is not a regular file");
            return;
        }
        long size = Files.size(target);
        if (size > MAX_FILE_TRANSFER_BYTES) {
            sendRpcResult(id, false, "File exceeds 8 MB download limit");
            return;
        }
        byte[] bytes = Files.readAllBytes(target);
        JsonObject data = new JsonObject();
        data.addProperty("path", relPath);
        data.addProperty("name", target.getFileName().toString());
        data.addProperty("size", bytes.length);
        data.addProperty("contentBase64", Base64.getEncoder().encodeToString(bytes));
        sendRpcResult(id, true, "Prepared download", data);
    }

    private void handleFileUpload(String id, JsonObject params) throws IOException {
        String dirRel = normalizeRelativeFilePath(
            params.has("dir") && params.get("dir").isJsonPrimitive() ? params.get("dir").getAsString() : "",
            true
        );
        String rawName = params.has("name") && params.get("name").isJsonPrimitive() ? params.get("name").getAsString().trim() : "";
        String fileName = sanitizeSingleFileName(rawName);
        String relPath = dirRel.isEmpty() ? fileName : dirRel + "/" + fileName;
        if (isProtectedConfigFile(relPath)) {
            sendRpcResult(id, false, "Uploading over " + relPath + " is protected");
            return;
        }
        if (!params.has("contentBase64") || !params.get("contentBase64").isJsonPrimitive()) {
            sendRpcResult(id, false, "Uploaded file data is required");
            return;
        }
        byte[] bytes = Base64.getDecoder().decode(params.get("contentBase64").getAsString());
        if (bytes.length > MAX_FILE_TRANSFER_BYTES) {
            sendRpcResult(id, false, "Uploaded file exceeds 8 MB limit");
            return;
        }
        Path realRoot = serverRoot.toRealPath();
        Path dir = resolveConfinedFilePath(realRoot, dirRel, true);
        if (!Files.isDirectory(dir, LinkOption.NOFOLLOW_LINKS)) {
            sendRpcResult(id, false, "Destination directory does not exist");
            return;
        }
        Path target = resolveConfinedFilePath(realRoot, relPath, false);
        if (Files.isDirectory(target, LinkOption.NOFOLLOW_LINKS)) {
            sendRpcResult(id, false, "Cannot overwrite a directory");
            return;
        }
        Path tmp = target.resolveSibling(fileName + ".vm.tmp-" + UUID.randomUUID()).normalize();
        if (!tmp.startsWith(realRoot)) {
            throw new SecurityException("Temporary upload path escapes server root");
        }
        Files.write(tmp, bytes);
        Files.move(tmp, target, StandardCopyOption.REPLACE_EXISTING);

        JsonObject data = new JsonObject();
        data.addProperty("path", relPath);
        data.addProperty("name", fileName);
        data.addProperty("size", bytes.length);
        data.addProperty("modifiedAt", Files.getLastModifiedTime(target, LinkOption.NOFOLLOW_LINKS).toMillis());
        sendRpcResult(id, true, "Uploaded " + relPath, data);
    }

    private void handleFileMkdir(String id, JsonObject params) throws IOException {
        String relPath = normalizeRelativeFilePath(
            params.has("path") && params.get("path").isJsonPrimitive() ? params.get("path").getAsString() : "",
            false
        );
        Path realRoot = serverRoot.toRealPath();
        Path target = resolveConfinedFilePath(realRoot, relPath, false);
        if (Files.exists(target, LinkOption.NOFOLLOW_LINKS)) {
            sendRpcResult(id, false, "A file or folder already exists at " + relPath);
            return;
        }
        Files.createDirectories(target);
        if (!target.toRealPath().startsWith(realRoot)) {
            throw new SecurityException("Created directory escapes server root");
        }
        JsonObject data = new JsonObject();
        data.addProperty("path", relPath);
        data.addProperty("name", target.getFileName().toString());
        data.addProperty("modifiedAt", Files.getLastModifiedTime(target, LinkOption.NOFOLLOW_LINKS).toMillis());
        sendRpcResult(id, true, "Created folder " + relPath, data);
    }

    private void handleFileRename(String id, JsonObject params) throws IOException {
        String fromRel = normalizeRelativeFilePath(
            params.has("from") && params.get("from").isJsonPrimitive() ? params.get("from").getAsString() : "",
            false
        );
        String toRel = normalizeRelativeFilePath(
            params.has("to") && params.get("to").isJsonPrimitive() ? params.get("to").getAsString() : "",
            false
        );
        if (isProtectedFile(fromRel) || isProtectedFile(toRel)) {
            sendRpcResult(id, false, "Renaming protected plugin files is not allowed");
            return;
        }
        if (fromRel.equals(toRel)) {
            JsonObject data = new JsonObject();
            data.addProperty("from", fromRel);
            data.addProperty("to", toRel);
            sendRpcResult(id, true, "Path unchanged", data);
            return;
        }
        Path realRoot = serverRoot.toRealPath();
        Path src = resolveConfinedFilePath(realRoot, fromRel, true);
        Path dst = resolveConfinedFilePath(realRoot, toRel, false);
        if (Files.exists(dst, LinkOption.NOFOLLOW_LINKS)) {
            sendRpcResult(id, false, "Destination already exists: " + toRel);
            return;
        }
        Path dstParent = dst.getParent();
        if (dstParent != null && !Files.exists(dstParent, LinkOption.NOFOLLOW_LINKS)) {
            sendRpcResult(id, false, "Destination parent folder does not exist");
            return;
        }
        Files.move(src, dst);
        JsonObject data = new JsonObject();
        data.addProperty("from", fromRel);
        data.addProperty("to", toRel);
        sendRpcResult(id, true, "Renamed to " + toRel, data);
    }

    private void handleFileDelete(String id, JsonObject params) throws IOException {
        String relPath = normalizeRelativeFilePath(
            params.has("path") && params.get("path").isJsonPrimitive() ? params.get("path").getAsString() : "",
            false
        );
        boolean recursive = params.has("recursive") && params.get("recursive").isJsonPrimitive() && params.get("recursive").getAsBoolean();
        if (isProtectedFile(relPath)) {
            sendRpcResult(id, false, "Deleting protected plugin files or folders is not allowed");
            return;
        }
        Path realRoot = serverRoot.toRealPath();
        Path target = resolveConfinedFilePath(realRoot, relPath, true);
        if (Files.isDirectory(target, LinkOption.NOFOLLOW_LINKS) && !recursive) {
            try (Stream<Path> stream = Files.list(target)) {
                if (stream.findAny().isPresent()) {
                    sendRpcResult(id, false, "Folder is not empty");
                    return;
                }
            }
        }
        int[] count = new int[]{0};
        deleteConfinedTree(target, realRoot, count, recursive);
        JsonObject data = new JsonObject();
        data.addProperty("path", relPath);
        data.addProperty("deletedCount", count[0]);
        sendRpcResult(id, true, "Deleted " + relPath, data);
    }

    private void deleteConfinedTree(Path target, Path realRoot, int[] count, boolean recursive) throws IOException {
        if (!target.startsWith(realRoot) || target.equals(realRoot)) {
            throw new SecurityException("Delete path escapes server root");
        }
        if (Files.isSymbolicLink(target)) {
            throw new SecurityException("Refusing to delete symbolic link");
        }
        if (count[0] >= MAX_DELETE_ENTRIES) {
            throw new IllegalStateException("Delete limit exceeded (" + MAX_DELETE_ENTRIES + " items)");
        }
        if (recursive && Files.isDirectory(target, LinkOption.NOFOLLOW_LINKS)) {
            List<Path> children = new ArrayList<>();
            try (Stream<Path> stream = Files.list(target)) {
                stream.forEach(children::add);
            }
            for (Path child : children) {
                deleteConfinedTree(child, realRoot, count, true);
            }
        }
        Files.delete(target);
        count[0]++;
    }

    private static String normalizeRelativeFilePath(String raw, boolean allowEmpty) {
        if (raw == null) {
            if (allowEmpty) return "";
            throw new IllegalArgumentException("Path is required");
        }
        String cleaned = raw.replace('\\', '/').trim();
        if (cleaned.indexOf('\0') >= 0) {
            throw new IllegalArgumentException("Path contains invalid characters");
        }
        for (int i = 0; i < cleaned.length(); i++) {
            if (cleaned.charAt(i) < 0x20) {
                throw new IllegalArgumentException("Path contains control characters");
            }
        }
        while (cleaned.startsWith("/")) {
            cleaned = cleaned.substring(1);
        }
        while (cleaned.endsWith("/")) {
            cleaned = cleaned.substring(0, cleaned.length() - 1);
        }
        if (cleaned.isEmpty()) {
            if (allowEmpty) return "";
            throw new IllegalArgumentException("Path is required");
        }
        if (cleaned.length() > 512 || cleaned.contains(":")) {
            throw new IllegalArgumentException("Invalid path");
        }
        String[] parts = cleaned.split("/");
        List<String> valid = new ArrayList<>(parts.length);
        for (String part : parts) {
            if (part.isEmpty() || ".".equals(part) || "..".equals(part)) {
                throw new IllegalArgumentException("Invalid path segment");
            }
            if (part.length() > 255) {
                throw new IllegalArgumentException("Filename is too long");
            }
            valid.add(part);
        }
        return String.join("/", valid);
    }

    private static String sanitizeSingleFileName(String raw) {
        if (raw == null || raw.isEmpty() || raw.length() > 255) {
            throw new IllegalArgumentException("Invalid filename");
        }
        if (raw.contains("/") || raw.contains("\\") || raw.contains(":") || raw.indexOf('\0') >= 0) {
            throw new IllegalArgumentException("Invalid filename");
        }
        if (".".equals(raw) || "..".equals(raw)) {
            throw new IllegalArgumentException("Invalid filename");
        }
        for (int i = 0; i < raw.length(); i++) {
            if (raw.charAt(i) < 0x20) {
                throw new IllegalArgumentException("Filename contains control characters");
            }
        }
        return raw;
    }

    private static boolean isProtectedConfigFile(String relPath) {
        String lower = relPath.toLowerCase(Locale.ROOT);
        return lower.equals(PROTECTED_CONFIG_PATH) || lower.startsWith(PROTECTED_CONFIG_PATH + ".vm.tmp");
    }

    private static boolean isProtectedFile(String relPath) {
        String lower = relPath.toLowerCase(Locale.ROOT);
        return lower.equals("plugins")
            || lower.equals(PROTECTED_DATA_DIR)
            || lower.startsWith(PROTECTED_DATA_DIR + "/");
    }

    private static boolean hasBinaryBytes(byte[] raw) {
        int limit = Math.min(raw.length, 8192);
        for (int i = 0; i < limit; i++) {
            if (raw[i] == 0) return true;
        }
        return false;
    }

    private Path resolveConfinedFilePath(Path realRoot, String relPath, boolean mustExist) throws IOException {
        Path candidate = relPath.isEmpty() ? realRoot : realRoot.resolve(relPath).normalize();
        if (!candidate.equals(realRoot) && !candidate.startsWith(realRoot)) {
            throw new SecurityException("Path escapes server root");
        }
        if (!relPath.isEmpty()) {
            Path walk = realRoot;
            for (String segment : relPath.split("/")) {
                walk = walk.resolve(segment);
                if (Files.exists(walk, LinkOption.NOFOLLOW_LINKS) && Files.isSymbolicLink(walk)) {
                    throw new SecurityException("Symbolic links are not permitted");
                }
            }
        }
        if (mustExist) {
            if (!Files.exists(candidate, LinkOption.NOFOLLOW_LINKS)) {
                throw new IllegalArgumentException("File or folder not found: " + (relPath.isEmpty() ? "/" : relPath));
            }
            Path realTarget = candidate.toRealPath();
            if (!realTarget.equals(realRoot) && !realTarget.startsWith(realRoot)) {
                throw new SecurityException("Resolved path escapes server root");
            }
            return realTarget;
        }
        Path ancestor = candidate.getParent();
        while (ancestor != null && !Files.exists(ancestor, LinkOption.NOFOLLOW_LINKS)) {
            ancestor = ancestor.getParent();
        }
        if (ancestor == null || !ancestor.toRealPath().startsWith(realRoot)) {
            throw new SecurityException("Parent path escapes server root");
        }
        return candidate;
    }

    private JsonArray collectPluginsJson() {
        JsonArray arr = new JsonArray();
        try {
            for (Plugin plugin : Bukkit.getPluginManager().getPlugins()) {
                PluginDescriptionFile desc = plugin.getDescription();
                JsonObject p = new JsonObject();
                String name = desc.getName();
                p.addProperty("id", name.toLowerCase(Locale.ROOT));
                p.addProperty("name", name);
                p.addProperty("version", desc.getVersion() != null ? desc.getVersion() : "unknown");
                p.addProperty("description", desc.getDescription() != null ? desc.getDescription() : "");
                p.addProperty("authors", String.join(", ", desc.getAuthors()));
                try {
                    if (plugin.getClass().getProtectionDomain() != null
                        && plugin.getClass().getProtectionDomain().getCodeSource() != null
                        && plugin.getClass().getProtectionDomain().getCodeSource().getLocation() != null) {
                        URI uri = plugin.getClass().getProtectionDomain().getCodeSource().getLocation().toURI();
                        if ("file".equalsIgnoreCase(uri.getScheme())) {
                            p.addProperty("fileName", Path.of(uri).getFileName().toString());
                        }
                    }
                } catch (Exception ignored) {
                }
                arr.add(p);
            }
        } catch (Throwable ignored) {
        }
        return arr;
    }

    private String sanitizeJarFileName(String raw, boolean allowDisabled) {
        String base = Path.of(raw).getFileName().toString().replaceAll("[^a-zA-Z0-9._+-]", "_");
        if (base.isEmpty() || ".".equals(base) || "..".equals(base)) {
            throw new IllegalArgumentException("Invalid plugin filename");
        }
        String lowerBase = base.toLowerCase(Locale.ROOT);
        if (lowerBase.contains("craftmatrix-server")) {
            throw new IllegalArgumentException("Cannot overwrite craftmatrix-server plugin JAR via Hangar");
        }
        if (base.endsWith(".jar.disabled") && allowDisabled) {
            return base;
        }
        if (base.endsWith(".jar.disabled")) {
            base = base.substring(0, base.length() - ".disabled".length());
        }
        if (!base.endsWith(".jar")) {
            throw new IllegalArgumentException("Plugin filename must end with .jar");
        }
        return base;
    }

    private Path confinePluginPath(String fileName) {
        Path base = pluginsDirectory.toAbsolutePath().normalize();
        Path resolved = base.resolve(fileName).normalize();
        if (!resolved.startsWith(base)) {
            throw new SecurityException("Plugin path escapes plugins directory");
        }
        return resolved;
    }

    private static String sha256Hex(byte[] bytes) throws Exception {
        MessageDigest digest = MessageDigest.getInstance("SHA-256");
        byte[] hash = digest.digest(bytes);
        StringBuilder sb = new StringBuilder(hash.length * 2);
        for (byte b : hash) {
            sb.append(String.format("%02x", b));
        }
        return sb.toString();
    }

    private ConfigFileSpec resolveAllowedSpec(JsonObject params) {
        if (!params.has("path") || !params.get("path").isJsonPrimitive()) {
            return null;
        }
        String rawPath = params.get("path").getAsString().trim();
        return ALLOWED_CONFIG_FILES.get(rawPath);
    }

    private Path resolveConfinedConfigPath(ConfigFileSpec spec) throws IOException {
        Path resolved = serverRoot.resolve(spec.path()).normalize();
        if (!resolved.startsWith(serverRoot)) {
            throw new SecurityException("Config path escapes server root");
        }
        if (Files.isSymbolicLink(resolved)) {
            throw new SecurityException("Symbolic link config files are not permitted");
        }
        if (Files.exists(resolved)) {
            Path realTarget = resolved.toRealPath();
            if (!realTarget.startsWith(serverRoot)) {
                throw new SecurityException("Config target resolves outside server root");
            }
        } else {
            Path parent = resolved.getParent();
            if (parent != null && Files.exists(parent)) {
                Path realParent = parent.toRealPath();
                if (!realParent.startsWith(serverRoot)) {
                    throw new SecurityException("Config parent resolves outside server root");
                }
            }
        }
        return resolved;
    }

    private Path resolveConfinedBackupPath(ConfigFileSpec spec) {
        Path resolved = backupDir.resolve(spec.backupFileName()).normalize();
        if (!resolved.startsWith(backupDir)) {
            throw new SecurityException("Backup path escapes plugin backup directory");
        }
        return resolved;
    }

    private void handleConfigList(String id) throws IOException {
        JsonArray files = new JsonArray();
        for (ConfigFileSpec spec : ALLOWED_CONFIG_FILES.values()) {
            Path target;
            try {
                target = resolveConfinedConfigPath(spec);
            } catch (SecurityException ignored) {
                continue;
            }
            if (!Files.exists(target) || !Files.isRegularFile(target)) {
                continue;
            }
            Path backup = resolveConfinedBackupPath(spec);
            boolean hasBackup = Files.exists(backup) && Files.isRegularFile(backup);

            JsonObject entry = new JsonObject();
            entry.addProperty("path", spec.path());
            entry.addProperty("label", spec.label());
            entry.addProperty("format", spec.format());
            entry.addProperty("description", spec.description());
            entry.addProperty("sizeBytes", Files.size(target));
            entry.addProperty("lastModifiedAt", Files.getLastModifiedTime(target).toMillis());
            entry.addProperty("hasBackup", hasBackup);
            if (hasBackup) {
                entry.addProperty("backupUpdatedAt", Files.getLastModifiedTime(backup).toMillis());
            } else {
                entry.add("backupUpdatedAt", com.google.gson.JsonNull.INSTANCE);
            }
            files.add(entry);
        }

        JsonObject data = new JsonObject();
        data.add("files", files);
        data.addProperty("serverSoftware", Bukkit.getName() + " " + Bukkit.getVersion());
        sendRpcResult(id, true, "Listed server configuration files", data);
    }

    private void handleConfigRead(String id, ConfigFileSpec spec) throws IOException {
        Path target = resolveConfinedConfigPath(spec);
        if (!Files.exists(target) || !Files.isRegularFile(target)) {
            sendRpcResult(id, false, spec.path() + " was not found in the server directory");
            return;
        }
        long size = Files.size(target);
        if (size > MAX_CONFIG_BYTES) {
            sendRpcResult(id, false, spec.path() + " exceeds maximum allowed size (512 KB)");
            return;
        }
        String content = Files.readString(target, StandardCharsets.UTF_8);
        JsonObject data = buildConfigPayload(spec, target, content);
        sendRpcResult(id, true, "Loaded " + spec.path(), data);
    }

    private void handleConfigWrite(String id, ConfigFileSpec spec, String nextContent) throws IOException {
        byte[] encoded = nextContent.getBytes(StandardCharsets.UTF_8);
        if (encoded.length == 0 || encoded.length > MAX_CONFIG_BYTES) {
            sendRpcResult(id, false, spec.path() + " content must be between 1 byte and 512 KB");
            return;
        }
        if (nextContent.indexOf('\0') >= 0) {
            sendRpcResult(id, false, spec.path() + " contains invalid null bytes");
            return;
        }

        Path target = resolveConfinedConfigPath(spec);
        Path parent = target.getParent();
        if (parent != null && !Files.exists(parent)) {
            Files.createDirectories(parent);
            if (!parent.toRealPath().startsWith(serverRoot)) {
                throw new SecurityException("Config directory escapes server root");
            }
        }

        Path backup = resolveConfinedBackupPath(spec);
        Files.createDirectories(backupDir);
        if (Files.exists(target) && Files.isRegularFile(target)) {
            Files.copy(target, backup, StandardCopyOption.REPLACE_EXISTING);
        }

        String tmpName = target.getFileName().toString() + ".vm.tmp";
        Path tmpFile = target.resolveSibling(tmpName).normalize();
        if (!tmpFile.startsWith(serverRoot)) {
            throw new SecurityException("Temporary config path escapes server root");
        }
        Files.write(tmpFile, encoded);
        Files.move(tmpFile, target, StandardCopyOption.REPLACE_EXISTING);

        JsonObject data = buildConfigPayload(spec, target, nextContent);
        sendRpcResult(id, true, "Saved " + spec.path() + " (previous copy backed up)", data);
    }

    private void handleConfigRestore(String id, ConfigFileSpec spec) throws IOException {
        Path target = resolveConfinedConfigPath(spec);
        Path backup = resolveConfinedBackupPath(spec);
        if (!Files.exists(backup) || !Files.isRegularFile(backup)) {
            sendRpcResult(id, false, "No backup exists yet for " + spec.path());
            return;
        }
        long backupSize = Files.size(backup);
        if (backupSize == 0 || backupSize > MAX_CONFIG_BYTES) {
            sendRpcResult(id, false, "Backup file for " + spec.path() + " is empty or exceeds 512 KB");
            return;
        }

        String backupContent = Files.readString(backup, StandardCharsets.UTF_8);
        String tmpName = target.getFileName().toString() + ".vm.tmp";
        Path tmpFile = target.resolveSibling(tmpName).normalize();
        if (!tmpFile.startsWith(serverRoot)) {
            throw new SecurityException("Temporary config path escapes server root");
        }
        Files.writeString(tmpFile, backupContent, StandardCharsets.UTF_8);
        Files.move(tmpFile, target, StandardCopyOption.REPLACE_EXISTING);

        JsonObject data = buildConfigPayload(spec, target, backupContent);
        sendRpcResult(id, true, "Restored " + spec.path() + " from backup", data);
    }

    private JsonObject buildConfigPayload(ConfigFileSpec spec, Path target, String content) throws IOException {
        Path backup = resolveConfinedBackupPath(spec);
        boolean hasBackup = Files.exists(backup) && Files.isRegularFile(backup);

        JsonObject data = new JsonObject();
        data.addProperty("path", spec.path());
        data.addProperty("label", spec.label());
        data.addProperty("format", spec.format());
        data.addProperty("description", spec.description());
        data.addProperty("content", content);
        data.addProperty("hasBackup", hasBackup);
        if (hasBackup) {
            data.addProperty("backupUpdatedAt", Files.getLastModifiedTime(backup).toMillis());
        } else {
            data.add("backupUpdatedAt", com.google.gson.JsonNull.INSTANCE);
        }
        if (Files.exists(target)) {
            data.addProperty("lastModifiedAt", Files.getLastModifiedTime(target).toMillis());
            data.addProperty("sizeBytes", Files.size(target));
        } else {
            data.addProperty("lastModifiedAt", System.currentTimeMillis());
            data.addProperty("sizeBytes", content.getBytes(StandardCharsets.UTF_8).length);
        }
        return data;
    }

    private void runOnServerThread(Runnable task) {
        // Use Folia's GlobalRegionScheduler when present; fall back to standard Bukkit scheduler on Paper/Spigot
        try {
            Method getGlobalScheduler = Bukkit.class.getMethod("getGlobalRegionScheduler");
            Object globalScheduler = getGlobalScheduler.invoke(null);
            Method execute = globalScheduler.getClass().getMethod("execute", org.bukkit.plugin.Plugin.class, Runnable.class);
            execute.invoke(globalScheduler, this, task);
            return;
        } catch (Throwable ignored) {
        }
        Bukkit.getScheduler().runTask(this, task);
    }

    private void runOnPlayerThread(Player player, Runnable task) {
        // On Folia, player mutations such as kickPlayer must run on the entity's scheduler
        try {
            Method getScheduler = player.getClass().getMethod("getScheduler");
            Object entityScheduler = getScheduler.invoke(player);
            for (Method m : entityScheduler.getClass().getMethods()) {
                if ("execute".equals(m.getName()) && m.getParameterCount() == 4) {
                    m.invoke(entityScheduler, this, task, null, 0L);
                    return;
                }
            }
        } catch (Throwable ignored) {
        }
        runOnServerThread(task);
    }

    private void sendRpcResult(String id, boolean ok, String message) {
        sendRpcResult(id, ok, message, null);
    }

    private void sendRpcResult(String id, boolean ok, String message, JsonObject data) {
        JsonObject res = new JsonObject();
        res.addProperty("type", "node:rpc:result");
        res.addProperty("id", id);
        res.addProperty("ok", ok);
        res.addProperty("message", message);
        if (data != null) {
            res.add("data", data);
        }
        sendJson(res);
    }

    private final class ConsoleLogAppender extends AbstractAppender {

        private ConsoleLogAppender() {
            super(
                APPENDER_NAME,
                null,
                PatternLayout.newBuilder().withPattern("%msg%n").build(),
                true,
                Property.EMPTY_ARRAY
            );
        }

        @Override
        public void append(LogEvent event) {
            if (event == null || shuttingDown.get()) return;
            String loggerName = event.getLoggerName() != null ? event.getLoggerName() : "";
            // Prevent feedback loop from this plugin's own bridge connection warnings
            if (loggerName.contains("craftmatrix-server")) {
                return;
            }

            String rawMessage = event.getMessage() != null ? event.getMessage().getFormattedMessage() : "";
            if (rawMessage == null || rawMessage.isBlank()) return;

            StringBuilder full = new StringBuilder(rawMessage.trim());
            Throwable thrown = event.getThrown();
            if (thrown != null) {
                full.append(" [").append(thrown.getClass().getSimpleName());
                if (thrown.getMessage() != null && !thrown.getMessage().isBlank()) {
                    full.append(": ").append(thrown.getMessage());
                }
                full.append(']');
            }

            Level log4jLevel = event.getLevel();
            String mappedLevel = "INFO";
            if (log4jLevel != null) {
                if (log4jLevel.isMoreSpecificThan(Level.ERROR)) {
                    mappedLevel = "ERROR";
                } else if (log4jLevel.isMoreSpecificThan(Level.WARN)) {
                    mappedLevel = "WARN";
                }
            }

            String shortSource = loggerName;
            int lastDot = shortSource.lastIndexOf('.');
            if (lastDot >= 0 && lastDot < shortSource.length() - 1) {
                shortSource = shortSource.substring(lastDot + 1);
            }
            if (shortSource.isBlank()) {
                shortSource = "Server";
            } else if (shortSource.length() > 32) {
                shortSource = shortSource.substring(0, 32);
            }

            enqueueOrSendLog(mappedLevel, shortSource, full.toString(), event.getTimeMillis());
        }
    }

    private boolean isManagedByCraftMatrixLauncher() {
        return "1".equals(System.getenv("CRAFTMATRIX_LAUNCHER"));
    }

    private void writeLauncherRestartMarker(String reason) {
        if (serverRoot == null) return;
        try {
            Path root = serverRoot.toAbsolutePath().normalize();
            Path marker = root.resolve(LAUNCHER_RESTART_MARKER).normalize();
            if (!root.equals(marker.getParent()) || Files.isSymbolicLink(marker)) {
                return;
            }
            String clean = reason == null ? "" : reason.replaceAll("[\\r\\n\\x00]", " ").trim();
            if (clean.length() > 160) {
                clean = clean.substring(0, 160);
            }
            Files.writeString(
                marker,
                clean.isEmpty() ? "Restart requested via CraftMatrix" : clean,
                StandardCharsets.UTF_8
            );
        } catch (IOException ex) {
            getLogger().warning("Unable to write CraftMatrix launcher restart marker: " + ex.getMessage());
        }
    }

    private void clearLauncherRestartMarker() {
        if (serverRoot == null) return;
        try {
            Path root = serverRoot.toAbsolutePath().normalize();
            Path marker = root.resolve(LAUNCHER_RESTART_MARKER).normalize();
            if (root.equals(marker.getParent()) && !Files.isSymbolicLink(marker)) {
                Files.deleteIfExists(marker);
            }
        } catch (IOException ignored) {
        }
    }

    private final class NodeBridgeListener implements WebSocket.Listener {

        private final StringBuilder partial = new StringBuilder();

        @Override
        public void onOpen(WebSocket webSocket) {
            webSocket.request(1);
        }

        @Override
        public CompletionStage<?> onText(WebSocket webSocket, CharSequence data, boolean last) {
            partial.append(data);
            if (last) {
                String text = partial.toString();
                partial.setLength(0);
                scheduler.execute(() -> handleTextFrame(text));
            }
            webSocket.request(1);
            return null;
        }

        private void handleTextFrame(String text) {
            try {
                JsonObject msg = JsonParser.parseString(text).getAsJsonObject();
                String type = msg.has("type") ? msg.get("type").getAsString() : "";
                switch (type) {
                    case "node:auth:ok" -> {
                        authenticated.set(true);
                        reconnectDelaySec = 3;
                        String serverName = msg.has("serverName") ? msg.get("serverName").getAsString() : "backend";
                        getLogger().info("Connected to CraftMatrix node bridge as \"" + serverName + "\"");
                        flushPendingLogs();
                        sendHeartbeatSafe();
                    }
                    case "node:auth:error" -> {
                        String err = msg.has("error") ? msg.get("error").getAsString() : "Authentication failed";
                        getLogger().warning("CraftMatrix node bridge auth rejected: " + err);
                        authenticated.set(false);
                    }
                    case "node:rpc" -> handleRpc(msg);
                    default -> {
                    }
                }
            } catch (Exception ex) {
                getLogger().warning("Malformed node bridge frame: " + ex.getMessage());
            }
        }

        @Override
        public CompletionStage<?> onClose(WebSocket webSocket, int statusCode, String reason) {
            authenticated.set(false);
            if (!shuttingDown.get()) {
                getLogger().info("Disconnected from CraftMatrix node bridge (" + statusCode + "): " + reason);
                scheduleReconnect();
            }
            return null;
        }

        @Override
        public void onError(WebSocket webSocket, Throwable error) {
            authenticated.set(false);
            if (!shuttingDown.get()) {
                getLogger().warning("CraftMatrix node bridge socket error: " + error.getMessage());
                scheduleReconnect();
            }
        }
    }
}
