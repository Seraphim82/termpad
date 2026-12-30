/** Comando `termpad`: nomes, atalho em ~/.local/bin e textos do pacote. */
import { test } from "node:test";
import assert from "node:assert/strict";
import { spawnSync } from "node:child_process";
import { existsSync, lstatSync, mkdirSync, mkdtempSync, readFileSync, realpathSync, rmSync, statSync, symlinkSync, writeFileSync } from "node:fs";
import { tmpdir } from "node:os";
import { dirname, join } from "node:path";
import { fileURLToPath } from "node:url";
import { ALIASES, COMMANDS, helpText, linkCommand, resolveCommand, unlinkCommand } from "../src/cli.ts";
import { packageText } from "../src/pacote.ts";

const root = join(dirname(fileURLToPath(import.meta.url)), "..");
const scripts = (JSON.parse(readFileSync(join(root, "package.json"), "utf8")) as { scripts: Record<string, string> }).scripts;
const box = (fn: (dir: string) => void) => {
  const dir = realpathSync(mkdtempSync(join(tmpdir(), "termpad-cli-")));
  try {
    fn(dir);
  } finally {
    rmSync(dir, { recursive: true, force: true });
  }
};

test("termpad: todo comando aponta para um script que existe; os de desenvolvimento ficam fora", () => {
  for (const name of [...Object.keys(COMMANDS), ...Object.keys(ALIASES)]) {
    const args = resolveCommand(name, scripts);
    assert.ok(args && existsSync(join(root, args[0]!)), name);
  }
  assert.deepEqual(resolveCommand("status", scripts), ["src/service.ts", "status"]);
  for (const name of ["test", "verify", "pacote", "postinstall", "constructor", "../x", ""]) assert.equal(resolveCommand(name, scripts), null, name);
});

test("termpad: ajuda, versão e comando errado, também chamado por atalho e de outra pasta", () => {
  box((dir) => {
    const link = join(dir, "atalho");
    symlinkSync(join(root, "termpad"), link);
    const run = (...a: string[]) => spawnSync(link, a, { cwd: dir, encoding: "utf8", env: { PATH: `${dirname(process.execPath)}:/usr/bin:/bin`, HOME: dir } });
    assert.equal(run("help").stdout.trim(), helpText());
    assert.match(run("version").stdout, /^termpad \d+\.\d+\.\d+\n$/);
    const bad = run("apagar-tudo");
    assert.equal(bad.status, 1);
    assert.match(bad.stderr, /Não conheço "termpad apagar-tudo"/);
    assert.ok(statSync(join(root, "termpad")).mode & 0o100);
  });
});

test("atalho em ~/.local/bin: cria, reconhece o seu, não troca o dos outros e sai na desinstalação", () => {
  box((home) => {
    const link = join(home, ".local", "bin", "termpad");
    const dir = join(home, "termpad");
    assert.equal(linkCommand(home, dir), true);
    assert.equal(linkCommand(home, dir), true, "de novo não reclama");
    assert.equal(unlinkCommand(home, join(home, "outra")), false, "não tira o de outra instalação");
    assert.equal(unlinkCommand(home, dir), true);
    assert.throws(() => lstatSync(link));
    mkdirSync(dirname(link), { recursive: true });
    writeFileSync(link, "meu");
    assert.equal(linkCommand(home, dir), false);
    assert.equal(unlinkCommand(home, dir), false);
    assert.equal(readFileSync(link, "utf8"), "meu");
  });
});

test("textos do pacote: npm vira termpad, menos comandos de projeto e marcas de bloco", () => {
  assert.equal(packageText("rode npm run qr.\n`npm run service:install` ou npm start"), "rode ~/termpad/termpad qr.\n`~/termpad/termpad service:install` ou ~/termpad/termpad start");
  assert.equal(packageText("rode npm run qr, `npm start` ou ~/termpad/termpad update", true), "rode termpad qr, `termpad start` ou termpad update");
  for (const same of ['cmd: "npm run check\\r"', "# termpad:blocos:inicio (gerado por npm run blocks:setup; não edite)", "npm ci"]) assert.equal(packageText(same), same);
  for (const f of ["src/blocks-setup.ts", "src/codex-setup.ts", "src/agents-setup.ts"]) {
    const text = readFileSync(join(root, f), "utf8");
    const marks = (t: string) => t.split("\n").filter((l) => /termpad:[^"]*inicio/.test(l) && l.includes("gerado por"));
    assert.ok(marks(text).length > 0, f);
    assert.deepEqual(marks(packageText(text)), marks(text), f);
  }
  for (const f of ["public/app.js", "public/index.html", "src/qr-window.ts", "src/qr.ts", "src/setup.ts"]) {
    assert.doesNotMatch(packageText(readFileSync(join(root, f), "utf8")), /npm run (qr|setup|update|notify|service|ios)/, f);
  }
});
