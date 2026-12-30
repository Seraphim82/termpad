/**
 * Parte A (3.0, item 1, fase D): relógio de uso das IAs no Windows (`src/usage.ts`, `src/usage-claude.ts`)
 * e prova de preservação do comportamento no Mac e no Linux.
 */
import assert from "node:assert/strict";
import { spawn, type ChildProcess, type SpawnOptions } from "node:child_process";
import { EventEmitter } from "node:events";
import { chmodSync, existsSync, mkdirSync, mkdtempSync, readFileSync, realpathSync, rmSync, symlinkSync, writeFileSync } from "node:fs";
import { tmpdir } from "node:os";
import { dirname, join, win32 } from "node:path";
import { PassThrough } from "node:stream";
import { after, test } from "node:test";
import { setTimeout as pause } from "node:timers/promises";
import { CLAUDE_USAGE_ARGS, createClaudeUsage } from "../src/usage-claude.ts";
import {
  createUsageReader,
  execUsageCommand,
  findAgentExecutable,
  parseAgyUsageJson,
} from "../src/usage.ts";

/** Só vale pelo caminho fixo do Windows: pelo nome, um taskkill.exe da pasta atual seria aceito. */
const isTaskkill = (command: string): boolean => win32.isAbsolute(command) && /\\System32\\taskkill\.exe$/i.test(command);

const root = realpathSync(mkdtempSync(join(tmpdir(), "termpad-usage-win-")));
after(() => rmSync(root, { recursive: true, force: true }));

let seq = 0;
function newDir(): string {
  const d = join(root, `w${seq++}`);
  mkdirSync(d, { recursive: true });
  return d;
}

const NOW = Date.parse("2026-12-30T01:00:00.000Z");

interface FakeSpawnCall {
  command: string;
  args: string[];
  options: SpawnOptions;
}

function makeFakeChild(opts: {
  pid?: number;
  stdout?: string;
  exitCode?: number | null;
  hang?: boolean;
  floodChunk?: string;
  floodCount?: number;
  onKill?: () => void;
}): ChildProcess {
  const emitter = new EventEmitter();
  const stdout = new PassThrough();
  let killed = false;
  const child = Object.assign(emitter, {
    pid: opts.pid ?? 4242,
    stdout,
    stderr: null,
    stdin: null,
    stdio: [null, stdout, null],
    get killed() {
      return killed;
    },
    exitCode: null as number | null,
    signalCode: null as NodeJS.Signals | null,
    spawnargs: [] as string[],
    spawnfile: "",
    kill: () => {
      killed = true;
      opts.onKill?.();
      queueMicrotask(() => {
        stdout.end();
        emitter.emit("close", null, "SIGKILL");
      });
      return true;
    },
    unref: () => child,
    ref: () => child,
  }) as unknown as ChildProcess;

  queueMicrotask(() => {
    if (opts.floodChunk && opts.floodCount) {
      for (let i = 0; i < opts.floodCount && !child.killed; i++) {
        stdout.write(Buffer.from(opts.floodChunk, "utf8"));
      }
      if (!opts.hang && !child.killed) {
        stdout.end();
        emitter.emit("close", opts.exitCode ?? 0, null);
      }
      return;
    }
    if (opts.stdout !== undefined) stdout.write(Buffer.from(opts.stdout, "utf8"));
    if (!opts.hang) {
      stdout.end();
      emitter.emit("exit", opts.exitCode ?? 0, null);
      emitter.emit("close", opts.exitCode ?? 0, null);
    }
  });
  return child;
}

test("parseAgyUsageJson: formato TSV medido na VM Windows (status SUCCESS + response) e CRLF", () => {
  const reset7d = "2026-12-31T12:27:03Z";
  const reset5h = "2026-12-30T05:15:00Z";
  const vmJson = JSON.stringify({
    conversation_id: "",
    status: "SUCCESS",
    response: [
      `Gemini Models\tWeekly Limit Remaining\t87%\t${reset7d}`,
      `Gemini Models\tFive Hour Limit Remaining\t95%\t${reset5h}`,
      `Claude and GPT models\tWeekly Limit Remaining\t60%\t${reset7d}`,
      `Claude and GPT models\tFive Hour Limit Remaining\t100%\t`,
    ].join("\r\n") + "\r\n",
  });

  const parsed = parseAgyUsageJson(vmJson, NOW);
  assert.deepEqual(parsed, {
    readAt: NOW,
    windows: [
      { label: "Gemini · 5 h", usedPercent: 5, resetsAt: Date.parse(reset5h) },
      { label: "Gemini · 7 dias", usedPercent: 13, resetsAt: Date.parse(reset7d) },
      { label: "Claude e GPT · 5 h", usedPercent: 0, resetsAt: null },
      { label: "Claude e GPT · 7 dias", usedPercent: 40, resetsAt: Date.parse(reset7d) },
    ],
  });

  // Um único grupo no formato TSV não repete prefixo "Gemini · ".
  const singleGroup = parseAgyUsageJson(
    JSON.stringify({
      conversation_id: "conv-privada-123",
      status: "SUCCESS",
      response: `Gemini Models\tWeekly Limit Remaining\t99.6%\t${reset7d}\n`,
    }),
    NOW,
  );
  assert.deepEqual(singleGroup, {
    readAt: NOW,
    windows: [{ label: "7 dias", usedPercent: 1, resetsAt: Date.parse(reset7d) }],
  });

  // Status de erro ou linhas inválidas/sensíveis nunca viram leitura nem vazam texto.
  for (const bad of [
    JSON.stringify({ conversation_id: "", status: "ERROR", response: `Gemini Models\tWeekly Limit Remaining\t87%\t${reset7d}` }),
    JSON.stringify({ conversation_id: "", status: "SUCCESS", response: "" }),
    JSON.stringify({ conversation_id: "", status: "SUCCESS", response: "Sem login no Antigravity" }),
    JSON.stringify({ conversation_id: "", status: "SUCCESS", response: `ana@exemplo.com\tWeekly Limit Remaining\t87%\t${reset7d}` }),
    JSON.stringify({ conversation_id: "", status: "SUCCESS", response: `Gemini Models\tC:\\Users\\ana\\segredo\t87%\t${reset7d}` }),
    JSON.stringify({ conversation_id: "", status: "SUCCESS", response: `Gemini Models\tsk-1234567890abcdef\t87%\t${reset7d}` }),
    JSON.stringify({ conversation_id: "", status: "SUCCESS", response: `Gemini Models\tWeekly Limit Remaining\t120%\t${reset7d}` }),
    JSON.stringify({ conversation_id: "", status: "SUCCESS", response: `Gemini Models\tWeekly Limit Remaining\t87%\tdata-errada` }),
  ]) {
    assert.equal(parseAgyUsageJson(bad, NOW), null, bad);
  }
});

test("findAgentExecutable no Windows: caminhos conhecidos (%USERPROFILE%\\.local\\bin, %LOCALAPPDATA%\\agy\\bin), Path com ';' e nunca shell", async () => {
  const userHome = "C:\\Users\\Nome Com Espaço";
  const localAppData = "C:\\Users\\Nome Com Espaço\\AppData\\Local";
  const claudeExe = win32.join(userHome, ".local", "bin", "claude.exe");
  const agyExe = win32.join(localAppData, "agy", "bin", "agy.exe");
  const npmDir = "C:\\Users\\Nome Com Espaço\\AppData\\Roaming\\npm";

  const existing = new Set([
    // Shims do npm (sem .exe e .cmd) devem ser ignorados no Windows.
    win32.join(npmDir, "claude"),
    win32.join(npmDir, "claude.cmd"),
    claudeExe,
    agyExe,
  ]);
  const isExe = (p: string) => /\.exe$/i.test(p) && existing.has(p);

  const shellCalls: FakeSpawnCall[] = [];
  const spySpawn = ((command: string, args?: readonly string[], options?: SpawnOptions) => {
    shellCalls.push({ command, args: [...(args ?? [])], options: options ?? {} });
    return makeFakeChild({ exitCode: 1 });
  }) as unknown as typeof spawn;

  // 1) PATH do sistema sem as pastas das IAs (e usando chave 'Path' com maiúsculas/minúsculas do Windows): acha pelos caminhos conhecidos!
  const foundClaude = await findAgentExecutable("claude", {
    platform: "win32",
    home: userHome,
    env: { Path: `${npmDir};C:\\Windows\\System32`, LocalAppData: localAppData },
    shell: "C:\\Program Files\\PowerShell\\7\\pwsh.exe",
    isExecutable: isExe,
    spawnImpl: spySpawn,
  });
  assert.equal(foundClaude, claudeExe);

  const foundAgy = await findAgentExecutable("agy", {
    platform: "win32",
    home: userHome,
    env: { Path: "C:\\Windows\\System32", LOCALAPPDATA: localAppData },
    shell: "powershell.exe",
    isExecutable: isExe,
    spawnImpl: spySpawn,
  });
  assert.equal(foundAgy, agyExe);

  // 2) Quando LOCALAPPDATA não veio no env, deriva <home>\AppData\Local.
  const foundAgyFallback = await findAgentExecutable("agy", {
    platform: "win32",
    home: userHome,
    env: { PATH: "C:\\Windows\\System32" },
    isExecutable: isExe,
    spawnImpl: spySpawn,
  });
  assert.equal(foundAgyFallback, agyExe);

  // 3) Quando está numa pasta customizada do Path (inclusive entre aspas), acha pelo Path com '.exe'.
  const customDir = "D:\\Ferramentas Com Espaço\\bin";
  const customClaude = win32.join(customDir, "claude.exe");
  const foundInPath = await findAgentExecutable("claude", {
    platform: "win32",
    home: "C:\\Users\\Outro",
    env: { Path: `"${customDir}";C:\\Windows\\System32` },
    isExecutable: (p) => p === customClaude,
    spawnImpl: spySpawn,
  });
  assert.equal(foundInPath, customClaude);

  // 4) Quando não existe em lugar nenhum no Windows, devolve null e NUNCA chama shell (nem pwsh nem cmd).
  const missing = await findAgentExecutable("agy", {
    platform: "win32",
    home: userHome,
    env: { Path: "C:\\Windows\\System32" },
    shell: "powershell.exe",
    isExecutable: () => false,
    spawnImpl: spySpawn,
  });
  assert.equal(missing, null);
  assert.equal(shellCalls.length, 0, "nunca pode montar comando para shell no Windows");
});

test("execUsageCommand no Windows: windowsHide, sem detached, sem shell, e taskkill /PID <pid> /T /F no timeout e no flood", async () => {
  const exe = "C:\\Users\\Nome Com Espaço\\AppData\\Local\\agy\\bin\\agy.exe";
  const isExe = (p: string) => p === exe;

  // 1) Recusa arquivo que não é .exe no Windows sem abrir processo.
  let called = 0;
  const neverSpawn = (() => {
    called++;
    return makeFakeChild({});
  }) as unknown as typeof spawn;
  assert.equal(
    await execUsageCommand({
      executable: "C:\\Users\\Nome Com Espaço\\AppData\\Roaming\\npm\\claude.cmd",
      args: ["-p", "/usage"],
      platform: "win32",
      spawnImpl: neverSpawn,
    }),
    null,
  );
  assert.equal(called, 0);

  // 2) Execução normal: windowsHide: true, detached: false, sem shell, limpa segredos do ambiente.
  const normalCalls: FakeSpawnCall[] = [];
  const okOut = await execUsageCommand({
    executable: exe,
    args: ["usage", "--json"],
    home: "C:\\Users\\Nome Com Espaço",
    env: {
      Path: "C:\\Windows\\System32",
      TERMPAD_TOKEN: "segredo-token",
      TERMPAD_NOTIFY_KEY: "segredo-notify",
      TERMPAD: "1",
    },
    platform: "win32",
    isExecutable: isExe,
    spawnImpl: ((command: string, args?: readonly string[], options?: SpawnOptions) => {
      normalCalls.push({ command, args: [...(args ?? [])], options: options ?? {} });
      return makeFakeChild({ stdout: '{"ok":true}\n', exitCode: 0 });
    }) as unknown as typeof spawn,
  });
  assert.equal(okOut, '{"ok":true}\n');
  assert.equal(normalCalls.length, 1);
  assert.equal(normalCalls[0]!.command, exe);
  assert.deepEqual(normalCalls[0]!.args, ["usage", "--json"]);
  assert.equal(normalCalls[0]!.options.windowsHide, true);
  assert.equal(normalCalls[0]!.options.detached, false, "detached: true no Windows abre janela de console");
  assert.equal(normalCalls[0]!.options.shell, undefined, "nunca usa shell");
  const passedEnv = normalCalls[0]!.options.env ?? {};
  assert.equal(passedEnv.TERMPAD_TOKEN, undefined);
  assert.equal(passedEnv.TERMPAD_NOTIFY_KEY, undefined);
  assert.equal(passedEnv.TERMPAD, undefined);
  assert.equal(passedEnv.USERPROFILE, "C:\\Users\\Nome Com Espaço");

  // 3) Prazo estourado (timeout): chama taskkill com argumentos separados ["/PID", "<pid>", "/T", "/F"] e windowsHide: true.
  const timeoutCalls: FakeSpawnCall[] = [];
  let hungChild: ChildProcess | null = null;
  const timedOut = await execUsageCommand({
    executable: exe,
    args: ["usage", "--json"],
    timeoutMs: 80,
    platform: "win32",
    isExecutable: isExe,
    spawnImpl: ((command: string, args?: readonly string[], options?: SpawnOptions) => {
      timeoutCalls.push({ command, args: [...(args ?? [])], options: options ?? {} });
      if (isTaskkill(command)) {
        // Simula o taskkill encerrando a árvore do processo pendurado.
        hungChild?.kill();
        return makeFakeChild({ pid: 9001, exitCode: 0 });
      }
      hungChild = makeFakeChild({ pid: 7788, hang: true });
      return hungChild;
    }) as unknown as typeof spawn,
  });
  assert.equal(timedOut, null);
  assert.equal(timeoutCalls.length, 2);
  assert.ok(isTaskkill(timeoutCalls[1]!.command));
  assert.deepEqual(timeoutCalls[1]!.args, ["/PID", "7788", "/T", "/F"]);
  assert.equal(timeoutCalls[1]!.options.windowsHide, true);
  assert.equal(timeoutCalls[1]!.options.shell, undefined);

  // 4) Excesso de bytes (flood): também encerra a árvore com taskkill /PID <pid> /T /F.
  const floodCalls: FakeSpawnCall[] = [];
  let floodChild: ChildProcess | null = null;
  const flooded = await execUsageCommand({
    executable: exe,
    args: ["usage", "--json"],
    maxOutputBytes: 1024,
    timeoutMs: 2_000,
    platform: "win32",
    isExecutable: isExe,
    spawnImpl: ((command: string, args?: readonly string[], options?: SpawnOptions) => {
      floodCalls.push({ command, args: [...(args ?? [])], options: options ?? {} });
      if (isTaskkill(command)) {
        floodChild?.kill();
        return makeFakeChild({ pid: 9002, exitCode: 0 });
      }
      floodChild = makeFakeChild({
        pid: 8899,
        hang: true,
        floodChunk: "x".repeat(600),
        floodCount: 4,
      });
      return floodChild;
    }) as unknown as typeof spawn,
  });
  assert.equal(flooded, null);
  const tk = floodCalls.find((c) => isTaskkill(c.command));
  assert.ok(tk, "flood deve acionar taskkill");
  assert.deepEqual(tk.args, ["/PID", "8899", "/T", "/F"]);
  assert.equal(tk.options.windowsHide, true);
});

test("ponta a ponta no Windows: createUsageReader + createClaudeUsage trazem Claude, Codex e agy sem nunca chamar PowerShell", async () => {
  const codexDir = newDir();
  const futureSec = Math.floor((NOW + 3 * 3600_000) / 1000);
  const dayDir = join(codexDir, "2026", "12", "30");
  mkdirSync(dayDir, { recursive: true });
  writeFileSync(
    join(dayDir, "rollout-win.jsonl"),
    JSON.stringify({
      timestamp: new Date(NOW - 30_000).toISOString(),
      payload: {
        rate_limits: {
          primary: { used_percent: 22, window_minutes: 300, resets_at: futureSec },
        },
      },
    }) + "\n",
  );

  const userHome = "C:\\Users\\Nome Com Espaço";
  const localAppData = "C:\\Users\\Nome Com Espaço\\AppData\\Local";
  const claudeExe = win32.join(userHome, ".local", "bin", "claude.exe");
  const agyExe = win32.join(localAppData, "agy", "bin", "agy.exe");
  const isExe = (p: string) => p === claudeExe || p === agyExe;

  const spawned: FakeSpawnCall[] = [];
  let agyShouldFail = false;
  const fakeSpawn = ((command: string, args?: readonly string[], options?: SpawnOptions) => {
    spawned.push({ command, args: [...(args ?? [])], options: options ?? {} });
    if (command === claudeExe) {
      return makeFakeChild({
        stdout: JSON.stringify({
          type: "result",
          is_error: false,
          result:
            "Current session: 34% used · resets Dec 30 at 2am (America/Sao_Paulo)\n" +
            "Current week (all models): 58% used · resets Dec 31 at 1pm (America/Sao_Paulo)\n" +
            "Conta: segredo@exemplo.com C:\\Users\\Nome Com Espaço",
        }),
        exitCode: 0,
      });
    }
    if (command === agyExe) {
      if (agyShouldFail) return makeFakeChild({ exitCode: 1 });
      return makeFakeChild({
        stdout: JSON.stringify({
          conversation_id: "conv-win-secreta",
          status: "SUCCESS",
          response:
            "Gemini Models\tWeekly Limit Remaining\t87%\t2026-12-31T12:27:03Z\r\n" +
            "Gemini Models\tFive Hour Limit Remaining\t91%\t2026-12-30T05:00:00Z\r\n",
        }),
        exitCode: 0,
      });
    }
    throw new Error(`comando inesperado no Windows: ${command}`);
  }) as unknown as typeof spawn;

  const env = { Path: "C:\\Windows\\System32", LOCALAPPDATA: localAppData, USERPROFILE: userHome };
  const claude = createClaudeUsage({
    platform: "win32",
    home: userHome,
    env,
    shell: "pwsh.exe",
    shellArgs: ["-NoLogo"],
    now: () => NOW,
    isExecutable: isExe,
    spawnImpl: fakeSpawn,
  });
  const reader = createUsageReader({
    platform: "win32",
    home: userHome,
    env,
    shell: "pwsh.exe",
    shellArgs: ["-NoLogo"],
    claude,
    codexSessionsDir: codexDir,
    agyCacheMs: 0,
    agyErrorCacheMs: 0,
    now: () => NOW,
    isExecutable: isExe,
    spawnImpl: fakeSpawn,
  });

  const report = await reader();
  assert.deepEqual(
    report.agents.map((a) => [a.agent, a.state]),
    [
      ["claude", "ok"],
      ["codex", "ok"],
      ["agy", "ok"],
    ],
  );
  assert.equal(report.agents[0]!.windows[0]!.usedPercent, 34);
  assert.equal(report.agents[0]!.windows[1]!.usedPercent, 58);
  assert.equal(report.agents[1]!.windows[0]!.usedPercent, 22);
  assert.deepEqual(report.agents[2]!.windows, [
    { label: "5 h", usedPercent: 9, resetsAt: Date.parse("2026-12-30T05:00:00Z") },
    { label: "7 dias", usedPercent: 13, resetsAt: Date.parse("2026-12-31T12:27:03Z") },
  ]);

  const claudeCall = spawned.find((c) => c.command === claudeExe)!;
  assert.deepEqual(claudeCall.args, [...CLAUDE_USAGE_ARGS]);
  assert.equal(claudeCall.options.windowsHide, true);
  assert.equal(claudeCall.options.detached, false);

  const agyCall = spawned.find((c) => c.command === agyExe)!;
  assert.deepEqual(agyCall.args, ["usage", "--json"]);
  assert.equal(agyCall.options.windowsHide, true);
  assert.equal(agyCall.options.detached, false);

  const rawJson = JSON.stringify(report);
  assert.doesNotMatch(rawJson, /exemplo\.com|Nome Com Espaço|conv-win-secreta/);

  // Se o agy.exe falhar no Windows, também NÃO chama pwsh.exe (o fallback do .bashrc é só Unix).
  agyShouldFail = true;
  const afterFail = await reader();
  assert.equal(afterFail.agents[2]!.state, "none");
  assert.equal(
    spawned.some((c) => /pwsh|powershell|cmd|sh/i.test(c.command)),
    false,
    "nenhum shell pode ser chamado no Windows",
  );
});

test("Mac e Linux continuam iguais: login em arquivo do agy no Linux (.bashrc) e descoberta sem .exe", async () => {
  if (process.platform === "win32") return; // teste de shell POSIX real
  for (const platform of ["linux", "darwin"] as const) {
    const home = newDir();
    const log = join(home, "calls.txt");
    writeFileSync(join(home, ".bashrc"), "export AGY_CLI_FORCE_FILE_TOKEN_STORAGE=1\n");
    const agyBin = join(home, ".local", "bin", "agy");
    mkdirSync(dirname(agyBin), { recursive: true });
    writeFileSync(
      agyBin,
      `#!/bin/sh
if [ -n "$AGY_CLI_FORCE_FILE_TOKEN_STORAGE" ]; then echo com >> "${log}"; else echo sem >> "${log}"; exit 1; fi
printf '%s' '{"command":{"data":{"groups":[{"name":"Gemini Models","buckets":[{"name":"Weekly Limit Remaining","window":"weekly","remaining_fraction":0.75}]}]}}}'
`,
    );
    chmodSync(agyBin, 0o755);

    const reader = createUsageReader({
      platform,
      home,
      env: { PATH: "/usr/bin:/bin", HOME: home },
      shell: "/bin/bash",
      shellArgs: [],
      agyCacheMs: 0,
      now: () => NOW,
    });
    const r = await reader();
    assert.equal(r.agents[2]!.state, "ok", platform);
    assert.equal(r.agents[2]!.windows[0]!.usedPercent, 25, platform);
    assert.deepEqual(readFileSync(log, "utf8").trim().split("\n"), ["sem", "com"], platform);
    await pause(10);
  }
});

function isPidAlive(pid: number): boolean {
  try {
    process.kill(pid, 0);
    return true;
  } catch {
    return false;
  }
}

test("processo real e filho segurando stdout no modo win32: árvore inteira morre no prazo sem órfão", async () => {
  const dir = newDir();
  const parentPidFile = join(dir, "parent.pid");
  const childPidFile = join(dir, "child.pid");
  const scriptFile = join(dir, "hang-tree.mjs");
  writeFileSync(
    scriptFile,
    [
      'import { spawn } from "node:child_process";',
      'import { writeFileSync } from "node:fs";',
      `writeFileSync(${JSON.stringify(parentPidFile)}, String(process.pid));`,
      'const child = spawn(process.execPath, ["-e", "setInterval(() => {}, 1000)"], { stdio: ["ignore", "inherit", "ignore"], windowsHide: true });',
      `writeFileSync(${JSON.stringify(childPidFile)}, String(child.pid));`,
      "setInterval(() => {}, 1000);",
    ].join("\n"),
  );

  // No Windows real `process.execPath` já termina em `.exe` e o `taskkill` real roda;
  // no Mac/Linux criamos um link `.exe` para o Node real e simulamos o `taskkill` matando pai + filho.
  let exe = process.execPath;
  const taskkillCalls: string[][] = [];
  let spawnOverride: typeof spawn | undefined;
  if (process.platform !== "win32") {
    exe = join(dir, "agy.exe");
    symlinkSync(process.execPath, exe);
    spawnOverride = ((command: string, args?: readonly string[], options?: SpawnOptions) => {
      if (isTaskkill(command)) {
        const list = [...(args ?? [])];
        taskkillCalls.push(list);
        assert.equal(options?.windowsHide, true);
        if (existsSync(childPidFile)) {
          try { process.kill(Number(readFileSync(childPidFile, "utf8").trim()), "SIGKILL"); } catch {}
        }
        const targetPid = Number(list[1]);
        if (targetPid > 0) {
          try { process.kill(targetPid, "SIGKILL"); } catch {}
        }
        return makeFakeChild({ pid: 9999, exitCode: 0 });
      }
      return spawn(command, [...(args ?? [])], options ?? {});
    }) as unknown as typeof spawn;
  }

  const t0 = Date.now();
  const out = await execUsageCommand({
    executable: exe,
    args: [scriptFile],
    timeoutMs: 1_500,
    platform: "win32",
    spawnImpl: spawnOverride,
  });
  const elapsed = Date.now() - t0;
  assert.equal(out, null);
  assert.ok(elapsed < 8_000, `demorou demais: ${elapsed} ms`);
  assert.ok(existsSync(parentPidFile) && existsSync(childPidFile), "processo pai e filho deveriam ter iniciado");

  const parentPid = Number(readFileSync(parentPidFile, "utf8").trim());
  const childPid = Number(readFileSync(childPidFile, "utf8").trim());
  if (process.platform !== "win32") {
    assert.deepEqual(taskkillCalls, [["/PID", String(parentPid), "/T", "/F"]]);
  }
  for (let i = 0; i < 40 && (isPidAlive(parentPid) || isPidAlive(childPid)); i++) await pause(25);
  assert.equal(isPidAlive(parentPid), false, "processo pai continuou vivo");
  assert.equal(isPidAlive(childPid), false, "processo filho continuou vivo");
});


test("taskkill que falha não deixa a consulta viva: encerra direto", async () => {
  let direct = 0;
  const out = await execUsageCommand({
    executable: "C:\\x\\agy.exe", args: [], timeoutMs: 60, platform: "win32", isExecutable: () => true,
    spawnImpl: ((command: string) => {
      if (isTaskkill(command)) return makeFakeChild({ pid: 9003, exitCode: 128 });
      const child = makeFakeChild({ pid: 7001, hang: true });
      const kill = child.kill.bind(child);
      child.kill = ((signal?: NodeJS.Signals) => { direct++; return kill(signal); }) as typeof child.kill;
      return child;
    }) as unknown as typeof spawn,
  });
  assert.equal(out, null);
  assert.equal(direct, 1);
});
