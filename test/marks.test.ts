/** Telas marcadas (3.1, item 3): nada se perde numa queda de energia, e só a pessoa manda limpar. */
import { after, test } from "node:test";
import assert from "node:assert/strict";
import { existsSync, mkdtempSync, readFileSync, readdirSync, renameSync, rmSync, symlinkSync, writeFileSync } from "node:fs";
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
  assert.equal(store.approve("aaaaaaaa", 1), "ok");
  assert.ok(existsSync(join(folder, "marcacao-aaaaaaaa.jpg")));
  assert.match(readFileSync(join(folder, MARK_INDEX), "utf8"), /- \[x\].*aaaaaaaa/);
  assert.equal(store.approve("bbbbbbbb", 1), "ok");
  assert.equal(existsSync(folder), false);
  assert.deepEqual(store.list(), []);
  assert.equal(store.approve("bbbbbbbb", 1), "no_mark");
});

test("descartar tira só aquela tela; outro projeto não é tocado", () => {
  const { store, add } = setup();
  add("aaaaaaaa");
  add("bbbbbbbb");
  add("cccccccc", {}, "/outro/site");
  assert.equal(store.discard("aaaaaaaa", 1), "ok");
  assert.deepEqual(store.list().map((p) => p.marks.map((m) => m.id)), [["bbbbbbbb"], ["cccccccc"]]);
  assert.equal(store.discard("bbbbbbbb", 1), "ok");
  assert.deepEqual(store.list().map((p) => p.name), ["site"]);
});

test("a limpeza não apaga arquivo de outra origem nem projeto com ficha ilegível", () => {
  const { store, add } = setup();
  add("aaaaaaaa");
  const folder = join(store.root, store.list()[0]!.key);
  writeFileSync(join(folder, "anotacoes.txt"), "minhas");
  writeFileSync(join(folder, "marcacao-deadbeef.png"), "nome parecido");
  assert.equal(store.approve("aaaaaaaa", 1), "ok");
  assert.deepEqual(readdirSync(folder).sort(), ["anotacoes.txt", "marcacao-deadbeef.png"]);
  add("bbbbbbbb");
  writeFileSync(join(folder, "marcacao-dddddddd.json"), "{ pela metade");
  writeFileSync(join(folder, "marcacao-dddddddd.jpg"), "imagem");
  assert.equal(store.approve("bbbbbbbb", 1), "ok");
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
    assert.equal((await call("/api/marks", { action: "discard", id: "aaaaaaaa", version: 1 }, "errado")).status, 401);
    const text = await (await call("/api/marks")).text();
    assert.ok(text.includes("preço apagado") && !text.includes("/projetos/") && !text.includes(dir));
    const img = await call("/api/marks/image?id=aaaaaaaa");
    assert.deepEqual([img.headers.get("content-type"), await img.text()], ["image/jpeg", "imagem aaaaaaaa"]);
    for (const id of ["../aaaaaa", "bbbbbbbb", ""]) assert.equal((await call(`/api/marks/image?id=${encodeURIComponent(id)}`)).status, 404);
    assert.equal((await call("/api/marks", { action: "apagar-tudo", id: "aaaaaaaa" })).status, 400);
    assert.equal((await call("/api/marks", { action: "resend", id: "aaaaaaaa", session: "nenhuma" })).status, 404);
    assert.equal((await call("/api/marks", { action: "approve", id: "bbbbbbbb", version: 1 })).status, 404);
    assert.equal((await call("/api/marks", { action: "approve", id: "aaaaaaaa", version: 1 })).status, 200);
    assert.deepEqual(await (await call("/api/marks")).json(), { projects: [] });
  } finally {
    await srv.close();
  }
});

test("decidir vale para a tela que a pessoa viu, e nunca no meio de um envio", () => {
  const { store, add } = setup();
  add("aaaaaaaa");
  add("aaaaaaaa", { note: "texto novo, de outro aparelho" });
  for (const act of ["approve", "discard"] as const) assert.equal(store[act]("aaaaaaaa", 1), "mark_changed");
  const release = store.hold(["aaaaaaaa"]);
  const second = store.hold(["aaaaaaaa"]);
  release();
  assert.equal(store.approve("aaaaaaaa", 2), "busy");
  second();
  assert.equal(store.approve("aaaaaaaa", 2), "ok");
});

test("atalho com nome de projeto não leva a limpeza nem a gravação para fora", () => {
  const { dir, store, add } = setup();
  add("aaaaaaaa");
  const key = store.list()[0]!.key;
  const outside = join(dir, "fora");
  renameSync(join(store.root, key), outside);
  const file = join(outside, "marcacao-aaaaaaaa.json");
  writeFileSync(file, JSON.stringify({ ...JSON.parse(readFileSync(file, "utf8")), approved: true }));
  symlinkSync(outside, join(store.root, key), "junction");
  const again = new MarkStore(dir);
  assert.deepEqual(again.list(), []);
  assert.throws(() => add("bbbbbbbb"), /atalho/);
  assert.ok(existsSync(join(outside, "marcacao-aaaaaaaa.jpg")) && existsSync(join(dir, "foto.jpg")));
});

test("trocar a imagem por outra de outro tipo: a antiga só sai depois de a ficha apontar para a nova", () => {
  const { dir, store, add } = setup();
  add("aaaaaaaa");
  const old = store.imagePath("aaaaaaaa")!;
  const again = (image: string) => {
    writeFileSync(join(dir, image), "nova");
    return store.save({ session: "s", id: "aaaaaaaa", image, note: "", page: "", screen: "", mode: "fix" }, join(dir, image), "/projetos/Loja Ação");
  };
  const meta = store as unknown as { writeMeta: () => void };
  meta.writeMeta = () => { throw new Error("energia caiu"); };
  assert.throws(() => again("nova.png"), /energia caiu/);
  assert.equal(readFileSync(new MarkStore(dir).imagePath("aaaaaaaa")!, "utf8"), "imagem aaaaaaaa");
  delete (store as unknown as { writeMeta?: () => void }).writeMeta;
  again("outra.png");
  assert.equal(readFileSync(store.imagePath("aaaaaaaa")!, "utf8"), "nova");
  assert.equal(existsSync(old), false);
});

test("imagem nova do mesmo tipo: se a ficha não gravar, a tela guardada continua com a foto antiga", () => {
  const { dir, store, add } = setup();
  add("aaaaaaaa");
  const folder = join(store.root, store.list()[0]!.key);
  const again = () => {
    writeFileSync(join(dir, "nova.jpg"), "nova");
    return store.save({ session: "s", id: "aaaaaaaa", image: "nova.jpg", note: "", page: "", screen: "", mode: "fix" }, join(dir, "nova.jpg"), "/projetos/Loja Ação");
  };
  (store as unknown as { writeMeta: () => void }).writeMeta = () => { throw new Error("disco cheio"); };
  assert.throws(again, /disco cheio/);
  assert.equal(readFileSync(store.imagePath("aaaaaaaa")!, "utf8"), "imagem aaaaaaaa");
  assert.deepEqual(store.list()[0]!.marks.map((m) => [m.note, m.sends]), [["preço apagado", 1]]);
  // Aprovar agora limpa também o que ficou do envio interrompido.
  delete (store as unknown as { writeMeta?: () => void }).writeMeta;
  assert.equal(store.approve("aaaaaaaa", 1), "ok");
  assert.equal(existsSync(folder), false);
});

test("queda depois da ficha e antes de tirar a imagem antiga: aprovar limpa as duas", () => {
  const { dir, store, add } = setup();
  add("aaaaaaaa");
  const folder = join(store.root, store.list()[0]!.key);
  (store as unknown as { writeIndex: () => void }).writeIndex = () => { throw new Error("energia caiu"); };
  writeFileSync(join(dir, "nova.png"), "nova");
  assert.throws(() => store.save({ session: "s", id: "aaaaaaaa", image: "nova.png", note: "", page: "", screen: "", mode: "fix" }, join(dir, "nova.png"), "/projetos/Loja Ação"), /energia caiu/);
  const back = new MarkStore(dir);
  assert.equal(readFileSync(back.imagePath("aaaaaaaa")!, "utf8"), "nova");
  assert.ok(existsSync(join(folder, "marcacao-aaaaaaaa.jpg")), "a antiga ficou para trás");
  assert.equal(back.approve("aaaaaaaa", 2), "ok");
  assert.equal(existsSync(folder), false);
});
