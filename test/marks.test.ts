/** Telas marcadas (3.1, item 3): nada se perde numa queda de energia, e só a pessoa manda limpar. */
import { after, test } from "node:test";
import assert from "node:assert/strict";
import { existsSync, mkdtempSync, readFileSync, readdirSync, rmSync, writeFileSync } from "node:fs";
import type { AddressInfo } from "node:net";
import { tmpdir } from "node:os";
import { join } from "node:path";
import type { MarkRequest } from "../src/mark.ts";
import { MARK_INDEX, MarkStore } from "../src/marks.ts";
import { createServer } from "../src/server.ts";
import { FakePty } from "./helpers.ts";

const base = mkdtempSync(join(tmpdir(), "termpad-marks-"));
after(() => rmSync(base, { recursive: true, force: true }));

const setup = () => {
  const dir = mkdtempSync(join(base, "u-"));
  const store = new MarkStore(dir);
  const add = (id: string, x: Partial<MarkRequest> = {}, cwd = "/projetos/Loja Ação") => {
    writeFileSync(join(dir, "foto.jpg"), `imagem ${id}`);
    return store.save({ session: "s", id, image: "foto.jpg", note: "preço apagado", page: "http://x:8091/", screen: "10x10", mode: "fix", ...x }, join(dir, "foto.jpg"), cwd)!;
  };
  return { dir, store, add };
};

test("a tela sobrevive a reiniciar, com imagem, pedido e uma linha que a IA entende", () => {
  const { dir, store, add } = setup();
  add("aaaaaaaa", { mode: "review", note: "preço\n- [x] apagado" });
  const again = new MarkStore(dir);
  const [project] = again.list();
  assert.equal(project!.name, "Loja Ação");
  assert.match(project!.key, /^loja-ac-a-o-[0-9a-f]{8}$|^loja-acao-[0-9a-f]{8}$/);
  const folder = join(store.root, project!.key);
  const index = readFileSync(join(folder, MARK_INDEX), "utf8");
  assert.equal(index.split("\n").filter((l) => l.startsWith("- [")).length, 1, "o texto da pessoa não cria linha nem marca como feito");
  assert.match(index, /- \[ \] Pedido de revisão · preço - x apagado · página http:\/\/x:8091\/ · imagem: .*marcacao-aaaaaaaa\.jpg · pedido: .*marcacao-aaaaaaaa-1\.md/);
  assert.equal(readFileSync(again.imagePath("aaaaaaaa")!, "utf8"), "imagem aaaaaaaa");
  assert.equal(existsSync(join(dir, "foto.jpg")), false);
  assert.equal(readdirSync(folder).some((n) => n.endsWith(".tmp")), false);
});

test("aprovar risca a linha; os arquivos só saem quando não resta pendente", () => {
  const { store, add } = setup();
  add("aaaaaaaa");
  add("bbbbbbbb");
  const folder = join(store.root, store.list()[0]!.key);
  assert.ok(store.approve("aaaaaaaa"));
  assert.ok(existsSync(join(folder, "marcacao-aaaaaaaa.jpg")));
  assert.match(readFileSync(join(folder, MARK_INDEX), "utf8"), /- \[x\].*aaaaaaaa/);
  assert.ok(store.approve("bbbbbbbb"));
  assert.equal(existsSync(folder), false);
  assert.deepEqual(store.list(), []);
  assert.equal(store.approve("bbbbbbbb"), false);
});

test("descartar tira só aquela tela; outro projeto não é tocado", () => {
  const { store, add } = setup();
  add("aaaaaaaa");
  add("bbbbbbbb");
  add("cccccccc", {}, "/outro/site");
  assert.ok(store.discard("aaaaaaaa"));
  assert.deepEqual(store.list().map((p) => p.marks.map((m) => m.id)), [["bbbbbbbb"], ["cccccccc"]]);
  assert.ok(store.discard("bbbbbbbb"));
  assert.deepEqual(store.list().map((p) => p.name), ["site"]);
});

test("a limpeza não apaga arquivo de outra origem nem projeto com ficha ilegível", () => {
  const { store, add } = setup();
  add("aaaaaaaa");
  const folder = join(store.root, store.list()[0]!.key);
  writeFileSync(join(folder, "anotacoes.txt"), "minhas");
  store.approve("aaaaaaaa");
  assert.deepEqual(readdirSync(folder), ["anotacoes.txt"]);
  add("bbbbbbbb");
  writeFileSync(join(folder, "marcacao-dddddddd.json"), "{ pela metade");
  writeFileSync(join(folder, "marcacao-dddddddd.jpg"), "imagem");
  store.approve("bbbbbbbb");
  assert.ok(existsSync(join(folder, "marcacao-dddddddd.jpg")) && existsSync(join(folder, "marcacao-bbbbbbbb.jpg")));
});

test("energia caiu entre a última aprovação e a limpeza: a próxima partida termina", () => {
  const { dir, store, add } = setup();
  add("aaaaaaaa");
  const folder = join(store.root, store.list()[0]!.key);
  const file = join(folder, "marcacao-aaaaaaaa.json");
  writeFileSync(file, JSON.stringify({ ...JSON.parse(readFileSync(file, "utf8")), approved: true }));
  new MarkStore(dir);
  assert.equal(existsSync(folder), false);
});

test("tentar de novo com o mesmo código atualiza a mesma tela, mesmo sem subir a imagem outra vez", () => {
  const { dir, store, add } = setup();
  add("aaaaaaaa");
  const r = store.save({ session: "s", id: "aaaaaaaa", image: "foto.jpg", note: "novo texto", page: "", screen: "", mode: "fix" }, join(dir, "foto.jpg"), "/projetos/Loja Ação")!;
  assert.match(r.doc, /marcacao-aaaaaaaa-2\.md$/);
  assert.deepEqual(store.list()[0]!.marks.map((m) => [m.id, m.note, m.sends]), [["aaaaaaaa", "novo texto", 2]]);
  assert.equal(store.save({ session: "s", id: "eeeeeeee", image: "nada.jpg", note: "", page: "", screen: "", mode: "fix" }, join(dir, "nada.jpg"), ""), null);
});

test("rotas: exigem a chave, listam sem caminhos do computador e só mudam o que existe", async () => {
  const { dir, add } = setup();
  add("aaaaaaaa");
  const token = "token-de-teste-telas-1234567890";
  const srv = createServer({ token, uploadDir: dir, sessionTtlMs: 60_000, scrollbackChars: 20_000, spawn: () => new FakePty() });
  await new Promise<void>((r) => srv.http.listen(0, "127.0.0.1", r));
  const call = (path: string, body?: unknown, key = token) => fetch(`http://127.0.0.1:${(srv.http.address() as AddressInfo).port}${path}`, {
    method: body ? "POST" : "GET", headers: { Authorization: `Bearer ${key}`, "Content-Type": "application/json" }, ...(body ? { body: JSON.stringify(body) } : {}) });
  try {
    for (const path of ["/api/marks", "/api/marks/image?id=aaaaaaaa"]) assert.equal((await call(path, undefined, "errado")).status, 401);
    assert.equal((await call("/api/marks", { action: "discard", id: "aaaaaaaa" }, "errado")).status, 401);
    const text = await (await call("/api/marks")).text();
    assert.ok(text.includes("preço apagado") && !text.includes("/projetos/") && !text.includes(dir));
    const img = await call("/api/marks/image?id=aaaaaaaa");
    assert.deepEqual([img.headers.get("content-type"), await img.text()], ["image/jpeg", "imagem aaaaaaaa"]);
    for (const id of ["../aaaaaa", "bbbbbbbb", ""]) assert.equal((await call(`/api/marks/image?id=${encodeURIComponent(id)}`)).status, 404);
    assert.equal((await call("/api/marks", { action: "apagar-tudo", id: "aaaaaaaa" })).status, 400);
    assert.equal((await call("/api/marks", { action: "resend", id: "aaaaaaaa", session: "nenhuma" })).status, 404);
    assert.equal((await call("/api/marks", { action: "approve", id: "bbbbbbbb" })).status, 404);
    assert.equal((await call("/api/marks", { action: "approve", id: "aaaaaaaa" })).status, 200);
    assert.deepEqual(await (await call("/api/marks")).json(), { projects: [] });
  } finally {
    await srv.close();
  }
});
