package dev.craftmatrix.launcher;

import java.io.IOException;
import java.io.InputStream;
import java.nio.charset.StandardCharsets;
import java.nio.file.AtomicMoveNotSupportedException;
import java.nio.file.Files;
import java.nio.file.Path;
import java.nio.file.StandardCopyOption;
import java.time.Instant;
import java.util.ArrayDeque;
import java.util.ArrayList;
import java.util.Deque;
import java.util.List;
import java.util.Locale;
import java.util.concurrent.TimeUnit;
import java.util.concurrent.atomic.AtomicBoolean;
import java.util.concurrent.atomic.AtomicReference;
import java.util.regex.Pattern;
import java.util.stream.Stream;

/**
 * Cross-platform Java launcher wrapper for Velocity proxies and Paper/Spigot/Purpur/Folia servers.
 *
 * <p>Provides OS-independent graceful restarts and safe promotion of staged {@code *.upgrade.jar}
 * updates while the server JVM is fully stopped (avoiding Windows file locks and OS service scripts).
 *
 * <p>Protocol with {@code craftmatrix-proxy} and {@code craftmatrix-server}:
 * <ul>
 *   <li>Sets environment variable {@code CRAFTMATRIX_LAUNCHER=1} for the child JVM.</li>
 *   <li>Plugins trigger a restart by writing {@code .craftmatrix-restart} in the server directory
 *       (and/or exiting with code {@code 42}) and performing their normal graceful shutdown.</li>
 *   <li>On clean shutdown without the restart marker, the launcher exits cleanly with code {@code 0}.</li>
 * </ul>
 */
public final class CraftMatrixLauncher {

    public static final String VERSION = "0.1";
    public static final String RESTART_MARKER_FILE = ".craftmatrix-restart";
    public static final int RESTART_EXIT_CODE = 42;

    private static final String UPGRADE_SUFFIX = ".upgrade.jar";
    private static final long MIN_VALID_JAR_BYTES = 1024L;
    private static final Pattern SAFE_JAR_NAME = Pattern.compile("^[a-zA-Z0-9._+-]+\\.jar$");

    private final LauncherConfig config;
    private final AtomicBoolean shuttingDown = new AtomicBoolean(false);
    private final AtomicReference<Process> activeProcess = new AtomicReference<>();

    private CraftMatrixLauncher(LauncherConfig config) {
        this.config = config;
    }

    public static void main(String[] args) {
        LauncherConfig config;
        try {
            config = parseArgs(args);
        } catch (IllegalArgumentException ex) {
            System.err.println("[CraftMatrix Launcher] Error: " + ex.getMessage());
            printUsage();
            System.exit(2);
            return;
        }

        if (config.showVersion) {
            System.out.println("CraftMatrix Launcher v" + VERSION);
            return;
        }
        if (config.showHelp) {
            printUsage();
            return;
        }
        if (config.serverArgs.isEmpty()) {
            System.err.println("[CraftMatrix Launcher] Error: Missing server JVM arguments after '--'.");
            printUsage();
            System.exit(2);
            return;
        }

        int exitCode = new CraftMatrixLauncher(config).run();
        System.exit(exitCode);
    }

    private int run() {
        Path workDir;
        try {
            workDir = config.workDir.toAbsolutePath().normalize().toRealPath();
        } catch (IOException ex) {
            log("Working directory does not exist or is inaccessible: " + config.workDir);
            return 2;
        }

        String javaExec = resolveJavaExecutable(config.javaExecutable);
        Path markerPath = workDir.resolve(RESTART_MARKER_FILE).normalize();

        // Clear any stale marker left over from a previous interrupted session
        deleteQuietly(markerPath);

        Runtime.getRuntime().addShutdownHook(new Thread(() -> {
            shuttingDown.set(true);
            deleteQuietly(markerPath);
            Process proc = activeProcess.get();
            if (proc != null && proc.isAlive()) {
                log("Shutdown signal received; stopping child server gracefully...");
                proc.destroy();
                try {
                    if (!proc.waitFor(15, TimeUnit.SECONDS)) {
                        log("Child server did not stop within 15s; forcing termination.");
                        proc.destroyForcibly();
                        proc.waitFor(5, TimeUnit.SECONDS);
                    }
                } catch (InterruptedException ignored) {
                    Thread.currentThread().interrupt();
                    proc.destroyForcibly();
                }
            }
        }, "craftmatrix-launcher-shutdown"));

        Deque<Long> crashTimestamps = new ArrayDeque<>();
        int consecutiveCrashes = 0;

        log("v" + VERSION + " managing server in " + workDir);
        if (config.autoRestartOnCrash) {
            log("Crash auto-restart enabled (max " + config.maxCrashes + " crashes per " + config.crashWindowSeconds + "s).");
        }

        while (!shuttingDown.get()) {
            if (config.promoteStagedJars) {
                promoteStagedUpdates(workDir);
            }

            List<String> command = new ArrayList<>();
            command.add(javaExec);
            command.addAll(config.serverArgs);

            ProcessBuilder pb = new ProcessBuilder(command);
            pb.directory(workDir.toFile());
            pb.inheritIO();
            pb.environment().put("CRAFTMATRIX_LAUNCHER", "1");
            pb.environment().put("CRAFTMATRIX_LAUNCHER_VERSION", VERSION);
            pb.environment().put("CRAFTMATRIX_LAUNCHER_DIR", workDir.toString());

            log("Starting server process...");
            int exitCode;
            long startedAt = System.currentTimeMillis();
            try {
                Process process = pb.start();
                activeProcess.set(process);
                exitCode = process.waitFor();
            } catch (InterruptedException ex) {
                Thread.currentThread().interrupt();
                shuttingDown.set(true);
                return 0;
            } catch (IOException ex) {
                log("Failed to start Java server process: " + ex.getMessage());
                return 1;
            } finally {
                activeProcess.set(null);
            }

            if (shuttingDown.get()) {
                deleteQuietly(markerPath);
                log("Launcher exiting after shutdown signal.");
                return 0;
            }

            long ranMs = System.currentTimeMillis() - startedAt;
            String markerReason = consumeRestartMarker(markerPath);
            boolean restartRequested = markerReason != null || exitCode == RESTART_EXIT_CODE;

            if (restartRequested) {
                consecutiveCrashes = 0;
                String detail = (markerReason != null && !markerReason.isBlank())
                    ? " (" + markerReason + ")"
                    : "";
                log("Restart requested" + detail + ". Relaunching in " + config.restartDelaySeconds + "s...");
                if (!sleepInterruptibly(config.restartDelaySeconds * 1000L)) {
                    return 0;
                }
                continue;
            }

            if (exitCode == 0) {
                log("Server stopped cleanly (exit code 0). Launcher exiting.");
                return 0;
            }

            log("Server exited unexpectedly with code " + exitCode + ".");
            if (!config.autoRestartOnCrash) {
                return exitCode;
            }

            long now = System.currentTimeMillis();
            long windowMs = config.crashWindowSeconds * 1000L;
            while (!crashTimestamps.isEmpty() && now - crashTimestamps.peekFirst() > windowMs) {
                crashTimestamps.removeFirst();
            }
            crashTimestamps.addLast(now);

            // Reset exponential backoff after a stable run (>= 60 seconds)
            if (ranMs >= 60_000L) {
                consecutiveCrashes = 1;
            } else {
                consecutiveCrashes++;
            }

            if (crashTimestamps.size() >= config.maxCrashes) {
                log("Reached max crash limit (" + config.maxCrashes + " within " + config.crashWindowSeconds + "s). Stopping to avoid a restart loop.");
                return exitCode;
            }

            int backoffSeconds = Math.min(30, 3 * (1 << Math.min(consecutiveCrashes - 1, 4)));
            log("Auto-restarting after crash (" + crashTimestamps.size() + "/" + config.maxCrashes + ") in " + backoffSeconds + "s...");
            if (!sleepInterruptibly(backoffSeconds * 1000L)) {
                return 0;
            }
        }

        return 0;
    }

    private String consumeRestartMarker(Path markerPath) {
        if (!Files.exists(markerPath) || Files.isSymbolicLink(markerPath)) {
            return null;
        }
        String content = "";
        try {
            long size = Files.size(markerPath);
            if (size <= 4096) {
                content = Files.readString(markerPath, StandardCharsets.UTF_8)
                    .replaceAll("[\\r\\n\\x00]", " ")
                    .trim();
                if (content.length() > 160) {
                    content = content.substring(0, 160);
                }
            }
        } catch (IOException ignored) {
        } finally {
            deleteQuietly(markerPath);
        }
        return content;
    }

    /**
     * Promotes any verified {@code <name>.jar.upgrade.jar} files directly inside {@code workDir}
     * (server/proxy JAR upgrades) and {@code workDir/plugins} (companion plugin self-updates).
     */
    private void promoteStagedUpdates(Path workDir) {
        promoteStagedInDirectory(workDir, "server root");
        Path pluginsDir = workDir.resolve("plugins").normalize();
        if (Files.isDirectory(pluginsDir) && !Files.isSymbolicLink(pluginsDir)) {
            try {
                Path realPlugins = pluginsDir.toRealPath();
                if (realPlugins.startsWith(workDir)) {
                    promoteStagedInDirectory(realPlugins, "plugins/");
                }
            } catch (IOException ex) {
                log("Skipping plugins/ staged update check: " + ex.getMessage());
            }
        }
    }

    private void promoteStagedInDirectory(Path realDir, String label) {
        List<Path> stagedFiles = new ArrayList<>();
        try (Stream<Path> stream = Files.list(realDir)) {
            stream
                .filter(p -> !Files.isSymbolicLink(p) && Files.isRegularFile(p))
                .filter(p -> p.getFileName().toString().toLowerCase(Locale.ROOT).endsWith(UPGRADE_SUFFIX))
                .forEach(stagedFiles::add);
        } catch (IOException ex) {
            log("Failed to scan " + label + " for staged updates: " + ex.getMessage());
            return;
        }

        for (Path staged : stagedFiles) {
            String stagedName = staged.getFileName().toString();
            String targetName = stagedName.substring(0, stagedName.length() - UPGRADE_SUFFIX.length());
            if (!SAFE_JAR_NAME.matcher(targetName).matches()) {
                log("Skipping staged file with unsafe target name: " + stagedName);
                continue;
            }

            Path target = realDir.resolve(targetName).normalize();
            Path backup = realDir.resolve(targetName + ".bak").normalize();
            if (!realDir.equals(target.getParent()) || !realDir.equals(backup.getParent())) {
                log("Skipping staged file escaping directory: " + stagedName);
                continue;
            }
            if (Files.isSymbolicLink(target)) {
                log("Skipping staged update because target is a symlink: " + targetName);
                continue;
            }

            if (!isValidJarArchive(staged)) {
                log("Skipping invalid/corrupt staged update: " + stagedName);
                continue;
            }

            try {
                if (Files.exists(target)) {
                    Files.copy(target, backup, StandardCopyOption.REPLACE_EXISTING);
                }
                moveReplacing(staged, target);
                log("Applied staged update in " + label + ": " + stagedName + " -> " + targetName + " (backup: " + targetName + ".bak)");
            } catch (IOException ex) {
                log("Failed to apply staged update " + stagedName + ": " + ex.getMessage());
            }
        }
    }

    private static boolean isValidJarArchive(Path file) {
        try {
            long size = Files.size(file);
            if (size < MIN_VALID_JAR_BYTES) {
                return false;
            }
            byte[] magic = new byte[4];
            try (InputStream in = Files.newInputStream(file)) {
                if (in.read(magic) != 4) {
                    return false;
                }
            }
            return magic[0] == 0x50 && magic[1] == 0x4B && magic[2] == 0x03 && magic[3] == 0x04;
        } catch (IOException ex) {
            return false;
        }
    }

    private static void moveReplacing(Path source, Path target) throws IOException {
        try {
            Files.move(source, target, StandardCopyOption.REPLACE_EXISTING, StandardCopyOption.ATOMIC_MOVE);
        } catch (AtomicMoveNotSupportedException ex) {
            Files.move(source, target, StandardCopyOption.REPLACE_EXISTING);
        }
    }

    private static String resolveJavaExecutable(String override) {
        if (override != null && !override.isBlank()) {
            return override.trim();
        }
        return ProcessHandle.current()
            .info()
            .command()
            .filter(cmd -> !cmd.isBlank())
            .orElseGet(() -> {
                String javaHome = System.getProperty("java.home", "");
                boolean isWindows = System.getProperty("os.name", "")
                    .toLowerCase(Locale.ROOT)
                    .contains("win");
                Path bin = Path.of(javaHome, "bin", isWindows ? "java.exe" : "java");
                return Files.exists(bin) ? bin.toString() : "java";
            });
    }

    private boolean sleepInterruptibly(long millis) {
        if (millis <= 0) return !shuttingDown.get();
        long end = System.currentTimeMillis() + millis;
        while (!shuttingDown.get()) {
            long remaining = end - System.currentTimeMillis();
            if (remaining <= 0) return true;
            try {
                Thread.sleep(Math.min(remaining, 250L));
            } catch (InterruptedException ex) {
                Thread.currentThread().interrupt();
                return false;
            }
        }
        return false;
    }

    private static void deleteQuietly(Path path) {
        try {
            Files.deleteIfExists(path);
        } catch (IOException ignored) {
        }
    }

    private static void log(String message) {
        System.out.println("[" + Instant.now() + "] [CraftMatrix Launcher] " + message);
    }

    private static LauncherConfig parseArgs(String[] args) {
        Path workDir = Path.of(".");
        String javaExec = null;
        boolean autoRestartOnCrash = false;
        boolean promoteStagedJars = true;
        int maxCrashes = 5;
        int crashWindowSeconds = 300;
        int restartDelaySeconds = 2;
        boolean showHelp = false;
        boolean showVersion = false;
        List<String> serverArgs = new ArrayList<>();

        int i = 0;
        while (i < args.length) {
            String arg = args[i];
            if ("--".equals(arg)) {
                for (int j = i + 1; j < args.length; j++) {
                    serverArgs.add(args[j]);
                }
                break;
            }
            switch (arg) {
                case "-h", "--help" -> showHelp = true;
                case "-v", "--version" -> showVersion = true;
                case "--auto-restart-on-crash" -> autoRestartOnCrash = true;
                case "--no-promote" -> promoteStagedJars = false;
                case "--dir" -> {
                    if (++i >= args.length) throw new IllegalArgumentException("--dir requires a path value");
                    workDir = Path.of(args[i]);
                }
                case "--java" -> {
                    if (++i >= args.length) throw new IllegalArgumentException("--java requires an executable path");
                    javaExec = args[i];
                }
                case "--restart-delay" -> {
                    if (++i >= args.length) throw new IllegalArgumentException("--restart-delay requires seconds");
                    restartDelaySeconds = parseBoundedInt(args[i], 0, 60, "--restart-delay");
                }
                case "--max-crashes" -> {
                    if (++i >= args.length) throw new IllegalArgumentException("--max-crashes requires an integer");
                    maxCrashes = parseBoundedInt(args[i], 1, 100, "--max-crashes");
                }
                case "--crash-window" -> {
                    if (++i >= args.length) throw new IllegalArgumentException("--crash-window requires seconds");
                    crashWindowSeconds = parseBoundedInt(args[i], 10, 86_400, "--crash-window");
                }
                default -> throw new IllegalArgumentException(
                    "Unknown launcher option '" + arg + "'. Place server JVM arguments after '--'."
                );
            }
            i++;
        }

        return new LauncherConfig(
            workDir,
            javaExec,
            autoRestartOnCrash,
            promoteStagedJars,
            maxCrashes,
            crashWindowSeconds,
            restartDelaySeconds,
            showHelp,
            showVersion,
            serverArgs
        );
    }

    private static int parseBoundedInt(String raw, int min, int max, String flag) {
        try {
            int value = Integer.parseInt(raw.trim());
            if (value < min || value > max) {
                throw new IllegalArgumentException(flag + " must be between " + min + " and " + max);
            }
            return value;
        } catch (NumberFormatException ex) {
            throw new IllegalArgumentException(flag + " must be a valid integer");
        }
    }

    private static void printUsage() {
        System.out.println("""
            CraftMatrix Launcher v%s — Cross-platform restart & update wrapper

            Usage:
              java -jar craftmatrix-launcher.jar [launcher options] -- <server JVM args...>

            Examples:
              java -jar craftmatrix-launcher.jar -- -Xms1G -Xmx1G -jar velocity.jar
              java -jar craftmatrix-launcher.jar --auto-restart-on-crash -- -Xms4G -Xmx4G -jar paper.jar nogui

            Options:
              --dir <path>              Server working directory (default: current directory)
              --java <path>             Java executable override (default: same JVM as launcher)
              --restart-delay <sec>     Delay before relaunching, 0-60s (default: 2)
              --auto-restart-on-crash   Relaunch automatically on non-zero exit codes with backoff
              --max-crashes <n>         Max crashes within crash window before stopping (default: 5)
              --crash-window <sec>      Window for crash loop detection (default: 300)
              --no-promote              Disable automatic *.upgrade.jar promotion between restarts
              --version                 Print launcher version
              --help                    Show this help message
            """.formatted(VERSION));
    }

    private record LauncherConfig(
        Path workDir,
        String javaExecutable,
        boolean autoRestartOnCrash,
        boolean promoteStagedJars,
        int maxCrashes,
        int crashWindowSeconds,
        int restartDelaySeconds,
        boolean showHelp,
        boolean showVersion,
        List<String> serverArgs
    ) {}
}
