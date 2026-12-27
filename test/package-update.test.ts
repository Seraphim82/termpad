/** Atualização da instalação por pacote: download de um servidor local e troca numa pasta de teste. */
import { test } from "node:test";
import assert from "node:assert/strict";
import { execFileSync } from "node:child_process";
import { createHash } from "node:crypto";
import { existsSync, mkdirSync, mkdtempSync, readdirSync, readFileSync, realpathSync, rmSync, writeFileSync } from "node:fs";
import { createServer } from "node:http";
import type { AddressInfo } from "node:net";
import { tmpdir } from "node:os";
import { dirname, join } from "node:path";
import { applyUpdate, compareRelease, detachedCommand, downloadUpdate, finishUpdate, installedMarker, isWorkDir, readMarker } from "../src/package-update.ts";

const marker = (version: string, c: string, alvo = "linux-x64") => JSON.stringify({ version, commit: c.repeat(40), alvo });
const put = (file: string, text: string, mode = 0o644) => (mkdirSync(dirname(file), { recursive: true }), writeFileSync(file, text, { mode }));

interface Site { json?: string; sum?: string; inside?: string; nodeOk?: boolean; missing?: boolean }

async function world(site: Site, fn: (w: { dir: string; base: string; asked: string[]; log: string[]; leftovers: () => string[] }) => Promise<void>) {
  const box = realpathSync(mkdtempSync(join(tmpdir(), "termpad-atualizar-")));
  const dir = join(box, "casa com espaço", "termpad");
  put(join(dir, "pacote.json"), marker("2.0.0", "a"));
  put(join(dir, "src", "velho.ts"), "velho");
  const next = join(box, "novo", "termpad");
  put(join(next, "pacote.json"), site.inside ?? marker("2.1.0", "b"));
  put(join(next, "src", "novo.ts"), "novo");
  put(join(next, "ios", "Config", "Termpad.xcconfig"), "x");
  put(join(next, "runtime", "bin", "node"), `#!/bin/sh\nexit ${site.nodeOk === false ? 1 : 0}\n`, 0o755);
  const tar = join(box, "p.tar.gz");
  execFileSync("tar", ["-czf", tar, "-C", dirname(next), "termpad"]);
  const data = readFileSync(tar);
  const asked: string[] = [];
  const server = createServer((req, res) => {
    asked.push(req.url!);
    if (site.missing) return void res.writeHead(404).end();
    if (req.url!.endsWith(".json")) res.end(site.json ?? marker("2.1.0", "b"));
    else if (req.url!.endsWith(".sha256")) res.end(`${site.sum ?? createHash("sha256").update(data).digest("hex")}  p\n`);
    else res.end(data);
  });
  await new Promise<void>((r) => server.listen(0, "127.0.0.1", r));
  try {
    await fn({ dir, base: `http://127.0.0.1:${(server.address() as AddressInfo).port}`, asked, log: [], leftovers: () => readdirSync(dirname(dir)).filter((n) => n !== "termpad") });
  } finally {
    server.close();
    rmSync(box, { recursive: true, force: true });
  }
}

test("pacote.json: aceita só o formato certo; cópia do GitHub não é pacote", async () => {
  assert.equal(readMarker(marker("2.0.0", "a"))?.version, "2.0.0");
  for (const bad of ["", "null", "{}", marker("2.0", "a"), marker("2.0.0", "z"), marker("2.0.0", "a", "../x")]) assert.equal(readMarker(bad), null, bad);
  await world({}, async (w) => {
    assert.ok(installedMarker(w.dir));
    mkdirSync(join(w.dir, ".git"));
    assert.equal(installedMarker(w.dir), null);
  });
});

test("versões: compara por número, não por texto", () => {
  const m = (v: string, c: string) => readMarker(marker(v, c))!;
  assert.equal(compareRelease(m("2.9.0", "a"), m("2.10.0", "b")), "newer");
  assert.equal(compareRelease(m("2.10.0", "a"), m("2.9.9", "b")), "older");
  assert.equal(compareRelease(m("2.0.0", "a"), m("2.0.0", "b")), "newer", "mesma versão refeita");
  assert.equal(compareRelease(m("2.0.0", "a"), m("2.0.0", "a")), "same");
});

test("já na mais nova, ou publicada mais antiga: não baixa o pacote", async () => {
  for (const json of [marker("2.0.0", "a"), marker("1.9.0", "c")]) {
    await world({ json }, async (w) => {
      assert.equal(await downloadUpdate(w.dir, w.base, (l) => w.log.push(l)), null);
      assert.deepEqual(w.asked, ["/termpad-linux-x64.json"]);
      assert.deepEqual(w.leftovers(), []);
    });
  }
});

test("download ruim (sem versão, SHA errado, conteúdo trocado, não abre aqui, outro computador): nada muda e nada sobra", async () => {
  const cases: [Site, RegExp][] = [
    [{ missing: true }, /HTTP 404/],
    [{ sum: "0".repeat(64) }, /SHA-256/],
    [{ inside: marker("2.1.0", "d") }, /não abre/],
    [{ nodeOk: false }, /não abre/],
    [{ json: marker("2.1.0", "b", "darwin-x64") }, /não serve/],
  ];
  for (const [site, why] of cases) {
    await world(site, async (w) => {
      await assert.rejects(downloadUpdate(w.dir, w.base, () => {}), why);
      assert.deepEqual(w.leftovers(), []);
      assert.ok(existsSync(join(w.dir, "src", "velho.ts")));
    });
  }
  await assert.rejects(world({}, (w) => downloadUpdate(w.dir, "http://127.0.0.1:1", () => {}).then(() => {})), /internet/);
});

test("troca completa: versão nova no lugar, assinatura do iPad mantida, sem sobras", async () => {
  await world({}, async (w) => {
    put(join(w.dir, "ios", "Config", "Local.xcconfig"), "minha");
    const work = (await downloadUpdate(w.dir, w.base, () => {}))!;
    assert.ok(isWorkDir(work, w.dir));
    assert.ok(existsSync(join(w.dir, "src", "velho.ts")), "baixar ainda não troca");
    let n = 0;
    assert.equal(await applyUpdate(w.dir, work, async () => (n++, existsSync(join(w.dir, "src", "novo.ts"))), () => {}), true);
    assert.equal(n, 1);
    assert.equal(readFileSync(join(w.dir, "ios", "Config", "Local.xcconfig"), "utf8"), "minha");
    assert.ok(!existsSync(join(w.dir, "src", "velho.ts")));
    assert.deepEqual(w.leftovers(), []);
  });
});

test("servidor não volta com a versão nova: a anterior é religada", async () => {
  await world({}, async (w) => {
    const work = (await downloadUpdate(w.dir, w.base, () => {}))!;
    const seen: boolean[] = [];
    const ok = await applyUpdate(w.dir, work, async () => (seen.push(existsSync(join(w.dir, "src", "velho.ts"))), seen.at(-1)!), (l) => w.log.push(l));
    assert.equal(ok, false);
    assert.deepEqual(seen, [false, true], "liga a nova, depois a anterior");
    assert.match(w.log.join("\n"), /anterior voltou e está funcionando/);
    assert.deepEqual(w.leftovers(), []);
  });
});

test("arquivo da pessoa dentro da pasta não se perde", async () => {
  await world({}, async (w) => {
    put(join(w.dir, "minhas-notas.txt"), "importante");
    put(join(`${w.dir}-anterior`, "de-antes"), "x");
    const work = (await downloadUpdate(w.dir, w.base, () => {}))!;
    assert.equal(await applyUpdate(w.dir, work, async () => true, (l) => w.log.push(l)), true);
    assert.equal(readFileSync(join(`${w.dir}-anterior-2`, "minhas-notas.txt"), "utf8"), "importante");
    assert.match(w.log.join("\n"), /minhas-notas\.txt/);
  });
});

test("a troca só aceita a pasta criada pelo download", async () => {
  await world({}, async (w) => {
    const work = (await downloadUpdate(w.dir, w.base, () => {}))!;
    for (const bad of [w.dir, dirname(w.dir), join(work, "termpad"), "/tmp", `${work}x`]) assert.equal(isWorkDir(bad, w.dir), false, bad);
    await assert.rejects(finishUpdate(w.dir, "/tmp", () => {}), /inválida/);
  });
});

test("dentro de uma aba a troca roda fora dela: systemd-run no Linux, processo próprio no Mac", () => {
  const [file, args] = detachedCommand("linux", "/n", "/s/update.ts", "/w", "/c 100%/update.log");
  assert.equal(file, "systemd-run");
  assert.ok(args.includes("--user") && args.includes("StandardOutput=append:/c 100%%/update.log"));
  assert.deepEqual(args.slice(-4), ["/n", "/s/update.ts", "--aplicar", "/w"]);
  assert.deepEqual(detachedCommand("darwin", "/n", "/s/update.ts", "/w", "/l"), ["/n", ["/s/update.ts", "--aplicar", "/w"]]);
});
