/**
 * Ponto de entrada: `npm start`.
 * Sobe o servidor e mostra os endereços para abrir no iPad.
 */
import { pairingFileFor } from "./pairing.ts";
import { randomBytes } from "node:crypto";
import { dirname, join } from "node:path";
import { fileURLToPath } from "node:url";
import { insecureBindWarning, loadConfig, shellTabName } from "./config.ts";
import { loadOrCreateToken } from "./auth.ts";
import { hardenLogPermissions, rotateLogIfOversized } from "./launchd.ts";
import { homedir } from "node:os";
import { systemMark } from "./notify.ts";
import { createPushChannels } from "./push-channels.ts";
import { createAvisos } from "./avisos.ts";
import { codexHooksFile } from "./notify-setup.ts";
import { PortShares } from "./port-share.ts";
import { createSpawner, notifyUrlFor } from "./pty.ts";
import { printConnectionInfo } from "./qr.ts";
import { Maintenance } from "./maintenance.ts";
import { createUpdateAllRunner } from "./update-all.ts";
import { createRedeployRunner } from "./redeploy.ts";
import { createServer } from "./server.ts";
import { windowsConfigPath, windowsServiceDir } from "./service-windows.ts";
import { keepStatePrivate } from "./windows-private-state.ts";
import { createProject } from "./new-project.ts";
import { createStartOptions } from "./start-options.ts";
import { createClaudeUsage } from "./usage-claude.ts";
import { createUsageReader } from "./usage.ts";

export { localAddresses } from "./qr.ts";

const config = loadConfig();
if (process.env.TERMPAD_DAEMON === "1") {
  const logDir = dirname(config.tokenFile);
  rotateLogIfOversized(join(logDir, "server.log"));
  rotateLogIfOversized(join(logDir, "server.err.log"));
  hardenLogPermissions(logDir);
}
const token = config.token ?? loadOrCreateToken(config.tokenFile);
let keyFolderReady: Promise<void> | undefined;
if (process.platform === "win32") {
  keyFolderReady = keepStatePrivate({
    dir: dirname(config.tokenFile),
    tokenFile: config.tokenFile,
    extra: [windowsServiceDir(homedir()), windowsConfigPath(homedir())],
    log: (line) => console.log(`${new Date().toISOString()} ${line}`),
  }).ready;
}
const projectDir = join(dirname(fileURLToPath(import.meta.url)), "..");
const maintenance = new Maintenance(dirname(config.tokenFile));
const updateAll = createUpdateAllRunner(projectDir, dirname(config.tokenFile), maintenance);
// Botão "Reinstalar agora" do app: roda `node src/ios-deploy.ts` (só faz sentido no Mac com Xcode).
const redeploy =
  process.platform === "darwin"
    ? createRedeployRunner({
        maintenance,
        command: process.execPath,
        args: [join(projectDir, "src", "ios-deploy.ts")],
        cwd: projectDir,
        logPath: join(dirname(config.tokenFile), "deploy.log"),
        resultPath: join(homedir(), ".termpad", "ios-deploy.json"),
      })
    : undefined;
// Avisos do Claude Code: chave nova a cada início, só vale para POST /api/notify e vai no
// ambiente dos shells do termpad (o hook usa). O push pelo ntfy só liga depois do
// `npm run notify:setup` (que cria ~/.termpad/ntfy-topic).
const notifyKey = randomBytes(24).toString("base64url");
const channels = createPushChannels({
  stateDir: dirname(config.tokenFile),
  projectDir,
  settingsFile: join(homedir(), ".claude", "settings.json"),
  codexHooksFile: codexHooksFile(process.env, homedir()),
  mark: systemMark(),
  onError: (msg) => console.error(`[termpad] aviso: ${msg}`),
});
const avisos = createAvisos({ stateDir: dirname(config.tokenFile), name: systemMark(), channels });
const server = createServer({
  redeploy,
  updateAll,
  token,
  notifyKey,
  pairingFile: pairingFileFor(config.tokenFile),
  push: (kind, agent) => channels.push(kind, agent),
  // Uma linha por pedido de aprovação (agente, ferramenta, resultado; nunca o comando nem chave): vai para o server.log.
  log: (line) => console.log(`${new Date().toISOString()} ${line}`),
  channels,
  avisos,
  spawn: createSpawner(config, { url: notifyUrlFor(config.host, config.port), key: notifyKey }),
  shellName: shellTabName(config.shell),
  startOptions: createStartOptions({ shell: config.shell, shellArgs: config.shellArgs, home: homedir() }),
  usage: createUsageReader({
    shell: config.shell, shellArgs: config.shellArgs, home: homedir(), env: process.env,
    claude: createClaudeUsage({ shell: config.shell, shellArgs: config.shellArgs, home: homedir(), env: process.env }),
  }),
  newProject: (name) => createProject({ base: config.filesDir ?? homedir(), kit: join(projectDir, "projeto") }, name),
  sessionTtlMs: config.sessionTtlMs,
  scrollbackChars: config.scrollbackChars,
  uploadDir: config.uploadDir,
  downloadDir: config.downloadDir,
  filesDir: config.filesDir,
  backupDir: config.backupDir,
  workspacesFile: join(dirname(config.tokenFile), "workspaces.json"),
  ports: process.platform === "darwin" || process.platform === "linux" ? new PortShares() : undefined,
  allowedHosts: config.allowedHosts,
  trustLoopbackProxy: Boolean(config.publicUrl),
});

const MAX_BIND_RETRIES = 12;
const BIND_RETRY_MS = 3_000;
let bindAttempt = 0;

function startListening(): void {
  server.http.listen(config.port, config.host, () => {
    const bindWarning = insecureBindWarning(config.host);
    if (bindWarning) console.warn(bindWarning);
    // No modo daemon (launchd/systemd), nunca grava o token em texto puro no arquivo server.log.
    if (process.env.TERMPAD_DAEMON === "1") {
      console.log(`termpad rodando em ${config.host}:${config.port} (use 'npm run qr' para ver o link/QR Code).`);
      return;
    }
    console.log("termpad rodando. Abra no Safari do iPad:\n");
    void printConnectionInfo({ host: config.host, port: config.port, token, publicUrl: config.publicUrl, pairingFile: pairingFileFor(config.tokenFile) }).then(() => {
      console.log("Ctrl+C para parar.");
    });
  });
}

server.http.on("error", (err: NodeJS.ErrnoException) => {
  if (err.code === "EADDRNOTAVAIL" && bindAttempt < MAX_BIND_RETRIES) {
    bindAttempt++;
    console.error(
      `Interface ${config.host} ainda indisponível (aguardando Tailscale/rede, tentativa ${bindAttempt}/${MAX_BIND_RETRIES})…`,
    );
    setTimeout(startListening, BIND_RETRY_MS);
    return;
  }
  if (err.code === "EADDRINUSE") {
    console.error(`Porta ${config.port} ocupada. Use TERMPAD_PORT=outra npm start`);
  } else {
    console.error(err);
  }
  process.exit(1);
});

process.on("unhandledRejection", (reason) => {
  console.error("[termpad] unhandledRejection:", reason);
});

// Windows: a pasta da chave é fechada antes de o servidor aceitar conexões.
if (keyFolderReady) void keyFolderReady.then(startListening);
else startListening();

for (const sig of ["SIGINT", "SIGTERM"] as const) {
  process.on(sig, () => server.close().then(() => process.exit(0)));
}
