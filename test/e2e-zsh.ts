/**
 * Suíte ponta a ponta com shell real (`zsh -l` via `node-pty`) contra um servidor isolado.
 * Execução: `npm run e2e` (também roda na CI do macOS).
 */
import { test } from "node:test";
import assert from "node:assert/strict";
import { mkdirSync, mkdtempSync, readFileSync, rmSync, statSync, writeFileSync } from "node:fs";
import { request as httpRequest } from "node:http";
import type { AddressInfo } from "node:net";
import { tmpdir } from "node:os";
import { join } from "node:path";
import { WebSocket } from "ws";
import { loadConfig } from "../src/config.ts";
import { createSpawner } from "../src/pty.ts";
import { createServer } from "../src/server.ts";
import { TERMPAD_VERSION } from "../src/version.ts";
import { blocksScript, zshrcBlock } from "../src/blocks-setup.ts";
// @ts-ignore: módulo JS do navegador.
import { parseMark } from "../public/blocks.js";

test("E2E completo com shell real: auth, PTY, persistência, upload, download, DNS rebinding e rate limit", async () => {
  const root = mkdtempSync(join(tmpdir(), "termpad-e2e-zsh-"));
  const uploadDir = join(root, "uploads");
  const TOKEN = "e2e-real-zsh-token-seguro-123456";
  writeFileSync(join(root, "teste.txt"), "conteudo-e2e-ok\n");
  mkdirSync(join(root, ".ssh"), { recursive: true });
  writeFileSync(join(root, ".ssh", "id_rsa"), "SEGREDO");

  // Como no serviço real (launchd), o token chega pelo AMBIENTE do processo do servidor.
  // Sem isso o teste "token escondido do shell" passaria mesmo com a proteção quebrada.
  const previousToken = process.env.TERMPAD_TOKEN;
  process.env.TERMPAD_TOKEN = TOKEN;

  const cfg = loadConfig({ HOME: root, SHELL: process.env.SHELL ?? "/bin/zsh", TERMPAD_CWD: root }, { addresses: [] });
  const srv = createServer({
    token: TOKEN,
    spawn: createSpawner(cfg),
    sessionTtlMs: 60_000,
    scrollbackChars: 50_000,
    uploadDir,
    downloadDir: root,
    maxAuthFailuresPerMin: 5,
  });
  await new Promise<void>((r) => srv.http.listen(0, "127.0.0.1", r));
  const port = (srv.http.address() as AddressInfo).port;
  const base = `127.0.0.1:${port}`;
  const auth = { Authorization: `Bearer ${TOKEN}` };

  const openWs = (query: string) => {
    const ws = new WebSocket(`ws://${base}/ws?${query}`);
    let output = "";
    let sessionId = "";
    let exited = false;
    ws.on("message", (d) => {
      const m = JSON.parse(d.toString()) as { t: string; id?: string; d?: string };
      if (m.t === "s" && m.id) sessionId = m.id;
      if (m.t === "o" && m.d) output += m.d;
      if (m.t === "x") exited = true;
    });
    const ready = new Promise<void>((res, rej) => {
      ws.on("open", () => res());
      ws.on("error", rej);
    });
    const waitFor = async (pred: () => boolean, timeoutMs = 5000) => {
      const deadline = Date.now() + timeoutMs;
      while (!pred()) {
        if (Date.now() > deadline) throw new Error(`timeout aguardando condição; output=${JSON.stringify(output)}`);
        await new Promise((r) => setTimeout(r, 25));
      }
    };
    return { ws, ready, waitFor, getOutput: () => output, getSessionId: () => sessionId, hasExited: () => exited };
  };

  try {
    // 1. Headers de segurança + /auth + /api/version
    const homeRes = await fetch(`http://${base}/`);
    assert.equal(homeRes.status, 200);
    assert.equal(homeRes.headers.get("x-frame-options"), "DENY");
    assert.equal((await fetch(`http://${base}/auth`, { method: "POST", headers: auth })).status, 204);
    const verRes = await fetch(`http://${base}/api/version`, { headers: auth });
    assert.equal(verRes.status, 200);
    assert.deepEqual(await verRes.json(), { version: TERMPAD_VERSION });

    // 2. Shell real + TERMPAD_TOKEN oculto do ambiente do shell
    const c1 = openWs(`token=${TOKEN}&cols=100&rows=30`);
    await c1.ready;
    await c1.waitFor(() => Boolean(c1.getSessionId()));
    const sid = c1.getSessionId();
    assert.equal(process.env.TERMPAD_TOKEN, TOKEN, "o servidor tem o token no ambiente");
    c1.ws.send(JSON.stringify({ t: "i", d: "echo E2E_OK_${TERMPAD_TOKEN:-HIDDEN}\r" }));
    await c1.waitFor(() => c1.getOutput().includes("E2E_OK_HIDDEN"));
    assert.ok(!c1.getOutput().includes(TOKEN), "o token nunca aparece na saída do shell");

    // 3. Persistência e replay de scrollback ao reconectar
    c1.ws.close();
    const c2 = openWs(`token=${TOKEN}&session=${sid}&cols=120&rows=40`);
    await c2.ready;
    await c2.waitFor(() => c2.getOutput().includes("E2E_OK_HIDDEN"));
    c2.ws.send(JSON.stringify({ t: "r", cols: 110, rows: 35 }));
    await new Promise((r) => setTimeout(r, 200));
    c2.ws.send(JSON.stringify({ t: "i", d: "stty size\r" }));
    await c2.waitFor(() => c2.getOutput().includes("35 110"));
    c2.ws.send(JSON.stringify({ t: "i", d: "exit 0\r" }));
    await c2.waitFor(() => c2.hasExited());

    // 4. Upload com nome malicioso → sanitizado + modo 0600
    const up = await fetch(`http://${base}/api/upload`, {
      method: "POST",
      headers: { ...auth, "X-Filename": encodeURIComponent("../../evil;rm.txt") },
      body: Buffer.from("upload-e2e"),
    });
    assert.equal(up.status, 201);
    const upJson = (await up.json()) as { path: string };
    assert.equal(statSync(upJson.path).mode & 0o777, 0o600);
    assert.equal(readFileSync(upJson.path, "utf8"), "upload-e2e");

    // 5. Download válido + bloqueio 403 de segredo (antes de 404)
    const dlOk = await fetch(`http://${base}/api/download?path=${encodeURIComponent("~/teste.txt")}`, { headers: auth });
    assert.equal(dlOk.status, 200);
    assert.equal(await dlOk.text(), "conteudo-e2e-ok\n");
    const dlBlocked = await fetch(`http://${base}/api/download?path=${encodeURIComponent("~/.ssh/nao_existe")}`, {
      headers: auth,
    });
    assert.equal(dlBlocked.status, 403);

    // 6. Anti-DNS rebinding (Host desconhecido → 403)
    const rebindStatus = await new Promise<number>((resolve, reject) => {
      const req = httpRequest({ host: "127.0.0.1", port, path: "/", headers: { Host: `evil.com:${port}` } }, (res) => {
        res.resume();
        resolve(res.statusCode ?? 0);
      });
      req.on("error", reject);
      req.end();
    });
    assert.equal(rebindStatus, 403);

    // 7. Rate limit (5 falhas → 429)
    for (let i = 0; i < 5; i++) {
      assert.equal(
        (await fetch(`http://${base}/auth`, { method: "POST", headers: { Authorization: "Bearer errado" } })).status,
        401,
      );
    }
    assert.equal((await fetch(`http://${base}/auth`, { method: "POST", headers: auth })).status, 429);
  } finally {
    await srv.close();
    rmSync(root, { recursive: true, force: true });
    if (previousToken === undefined) delete process.env.TERMPAD_TOKEN;
    else process.env.TERMPAD_TOKEN = previousToken;
  }
});

test("E2E colagem segura com zsh real: Inserir não roda nenhuma linha; só Executar roda", async () => {
  // @ts-ignore: módulo JS do navegador, testado direto no Node.
  const { pastePayload } = await import("../public/paste.js");
  const root = mkdtempSync(join(tmpdir(), "termpad-e2e-paste-"));
  const TOKEN = "e2e-colagem-token-seguro-123456";
  // Sempre zsh (o shell do TermPad no Mac). Na CI o SHELL do runner é bash 3.2, que não liga o
  // bracketed paste: lá o editor só deixaria Executar/Salvar, e este teste não provaria o Inserir.
  const cfg = loadConfig({ HOME: root, SHELL: "/bin/zsh", TERMPAD_CWD: root }, { addresses: [] });
  // Conta sem .zshrc (comum no Linux): o zsh abriria o assistente de primeiro uso no lugar do prompt.
  const previousZdotdir = process.env.ZDOTDIR;
  if (process.platform === "linux") {
    writeFileSync(join(root, ".zshrc"), "");
    writeFileSync(join(root, ".zshenv"), "skip_global_compinit=1\n"); // Ubuntu: ver blocks-zsh.test.ts
    process.env.ZDOTDIR = root;
  }
  const srv = createServer({ token: TOKEN, spawn: createSpawner(cfg), sessionTtlMs: 60_000, scrollbackChars: 50_000 });
  await new Promise<void>((r) => srv.http.listen(0, "127.0.0.1", r));
  const port = (srv.http.address() as AddressInfo).port;
  const ws = new WebSocket(`ws://127.0.0.1:${port}/ws?token=${TOKEN}&cols=100&rows=30`);
  let output = "";
  ws.on("message", (d) => {
    const m = JSON.parse(d.toString()) as { t: string; d?: string };
    if (m.t === "o" && m.d) output += m.d;
  });
  const waitFor = async (pred: () => boolean, what: string, timeoutMs = 8000) => {
    const deadline = Date.now() + timeoutMs;
    while (!pred()) {
      if (Date.now() > deadline) throw new Error(`timeout: ${what}; output=${JSON.stringify(output.slice(-400))}`);
      await new Promise((r) => setTimeout(r, 25));
    }
  };
  const exists = (name: string) => {
    try {
      statSync(join(root, name));
      return true;
    } catch {
      return false;
    }
  };
  try {
    await new Promise<void>((res, rej) => {
      ws.on("open", () => res());
      ws.on("error", rej);
    });
    // O zsh liga o bracketed paste no prompt (é o que o xterm usa para habilitar "Inserir").
    await waitFor(() => output.includes("\x1b[?2004h"), "zsh ligar o bracketed paste");

    const script = [
      `touch ${join(root, "linha1")}`,
      `echo "aspas 'simples' e emoji 🚀" > ${join(root, "linha2")}`,
      `cat <<'EOF' > ${join(root, "linha3")}`,
      "\tconteúdo com tab e $HOME sem expandir",
      "EOF",
      "",
    ].join("\r\n");

    // Inserir: o texto vai para o buffer de edição do zsh e nada roda.
    ws.send(JSON.stringify({ t: "i", d: pastePayload("insert", script, true) }));
    await new Promise((r) => setTimeout(r, 1200));
    assert.ok(!exists("linha1") && !exists("linha2") && !exists("linha3"), "nenhuma linha rodou depois de Inserir");

    // Limpa o buffer (Ctrl-U em cada linha não basta para várias: Ctrl-C descarta a edição).
    ws.send(JSON.stringify({ t: "i", d: "\x03" }));
    await new Promise((r) => setTimeout(r, 400));
    assert.ok(!exists("linha1"), "Ctrl-C descartou sem rodar");

    // Marcador embutido tentando escapar do bloco: continua sem rodar.
    const evil = `echo oi\x1b[201~\rtouch ${join(root, "escapou")}\r`;
    ws.send(JSON.stringify({ t: "i", d: pastePayload("insert", evil, true) }));
    await new Promise((r) => setTimeout(r, 1000));
    assert.ok(!exists("escapou"), "marcador embutido não fecha o bloco");
    ws.send(JSON.stringify({ t: "i", d: "\x03" }));
    await new Promise((r) => setTimeout(r, 400));

    // Executar: agora sim, tudo roda, com os bytes preservados.
    ws.send(JSON.stringify({ t: "i", d: pastePayload("run", script, true) }));
    await waitFor(() => exists("linha1") && exists("linha2") && exists("linha3"), "Executar rodar o script");
    await waitFor(() => readFileSync(join(root, "linha3"), "utf8").length > 0, "heredoc gravado");
    assert.equal(readFileSync(join(root, "linha2"), "utf8"), "aspas 'simples' e emoji 🚀\n");
    assert.equal(readFileSync(join(root, "linha3"), "utf8"), "\tconteúdo com tab e $HOME sem expandir\n");
  } finally {
    if (previousZdotdir === undefined) delete process.env.ZDOTDIR;
    else process.env.ZDOTDIR = previousZdotdir;
    ws.close();
    await srv.close();
    rmSync(root, { recursive: true, force: true });
  }
});

test("E2E blocos de comando (item 7): zsh real com o bloco instalado, chave do { t: \"s\" } e marcador forjado recusado", async () => {
  const root = mkdtempSync(join(tmpdir(), "termpad-e2e-blocos-"));
  const zdot = join(root, "zdot");
  mkdirSync(zdot);
  writeFileSync(join(zdot, ".zshrc"), `PS1='blocos> '\n\n${zshrcBlock(blocksScript(join(import.meta.dirname, "..")))}`);
  writeFileSync(join(zdot, ".zshenv"), "skip_global_compinit=1\n"); // Ubuntu: ver blocks-zsh.test.ts
  // O shell herda o ambiente do servidor (como no launchd): o ZDOTDIR de teste vai por ele.
  const previous = process.env.ZDOTDIR;
  process.env.ZDOTDIR = zdot;
  const cfg = loadConfig({ HOME: root, SHELL: "/bin/zsh", TERMPAD_CWD: root }, { addresses: [] });
  const TOKEN = "e2e-blocos-token-seguro-1234567890";
  const srv = createServer({ token: TOKEN, spawn: createSpawner(cfg), sessionTtlMs: 60_000, scrollbackChars: 50_000 });
  await new Promise<void>((r) => srv.http.listen(0, "127.0.0.1", r));
  const port = (srv.http.address() as AddressInfo).port;
  const ws = new WebSocket(`ws://127.0.0.1:${port}/ws?token=${TOKEN}`);
  let out = "";
  let bk = "";
  ws.on("message", (d) => {
    const m = JSON.parse(d.toString()) as { t: string; d?: string; bk?: string };
    if (m.t === "s" && m.bk) bk = m.bk;
    if (m.t === "o" && m.d) out += m.d;
  });
  const waitFor = async (re: RegExp, ms = 8000) => {
    const end = Date.now() + ms;
    while (!re.test(out)) {
      if (Date.now() > end) throw new Error(`timeout esperando ${re}; saída=${JSON.stringify(out.slice(-2000))}`);
      await new Promise((r) => setTimeout(r, 25));
    }
  };
  try {
    await new Promise<void>((res, rej) => { ws.on("open", () => res()); ws.on("error", rej); });
    await waitFor(/blocos> /);
    assert.match(bk, /^[0-9a-f]{32}$/);
    // Um programa tenta forjar um card (sem a chave) e lê o ambiente atrás dela.
    ws.send(JSON.stringify({ t: "i", d: "printf '\\e]133;C;k=%032d;cmd=forjado\\a' 0; echo env=$(env | grep -c TERMPAD_BLOCKS_NONCE); (exit 3)\r" }));
    await waitFor(/133;D;3;k=\w+;ms=\d+\x07/);
    const marks = [...out.matchAll(/\x1b\]133;([^\x07]*)\x07/g)].map((m) => m[1]!);
    const accepted = marks.map((m) => parseMark(m, bk)).filter(Boolean) as Array<{ kind: string; cmd?: string; code?: number }>;
    // O shell marcou com a mesma chave que o app recebeu; o forjado foi recusado.
    assert.deepEqual(accepted.map((m) => m.kind), ["A", "B", "C", "D", "A", "B"].slice(0, accepted.length));
    assert.ok(accepted.some((m) => m.kind === "D" && m.code === 3));
    assert.ok(!accepted.some((m) => m.cmd === "forjado"));
    assert.ok(marks.some((m) => m.includes("cmd=forjado")), "o forjado chegou na saída (e foi recusado)");
    assert.match(out, /env=0/, "a chave não fica no ambiente dos programas");
    assert.ok(!out.includes(`k=${bk};cmd=forjado`));
  } finally {
    ws.close();
    await srv.close();
    if (previous === undefined) delete process.env.ZDOTDIR;
    else process.env.ZDOTDIR = previous;
    // O zsh ainda grava o histórico no ZDOTDIR enquanto sai: tenta apagar de novo em vez de falhar.
    rmSync(root, { recursive: true, force: true, maxRetries: 10, retryDelay: 50 });
  }
});
