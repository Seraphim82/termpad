import assert from "node:assert/strict";
import { test } from "node:test";
// @ts-expect-error módulo JS puro do navegador, sem tipos
import { labelOf } from "../public/avisos.js";

test("TP Avisos: dois servidores no mesmo computador têm nomes diferentes na lista", () => {
  const c = (origin: string, name: string) => ({ origin, name, key: null, ready: true });
  const daily = c("https://meu-mac.rede.ts.net", "Mac");
  const other = c("https://meu-mac.rede.ts.net:8444", "Mac");
  const linux = c("https://servidor.rede.ts.net", "Linux");
  const all = [daily, other, linux];
  assert.deepEqual(all.map((x) => labelOf(x, all)), ["Mac (meu-mac)", "Mac (meu-mac:8444)", "Linux"]);
});
