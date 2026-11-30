/**
 * Dados de assinatura pessoais (DEVELOPMENT_TEAM, Bundle ID) ficam em ios/Config/Local.xcconfig,
 * ignorado pelo Git. O pbxproj só aponta para o xcconfig público — assim nunca mais aparecem
 * no `git status` nem correm risco de commit (regra do AGENTS.md).
 */
import { test } from "node:test";
import assert from "node:assert/strict";
import { existsSync, readFileSync } from "node:fs";

const read = (p: string) => readFileSync(new URL(`../${p}`, import.meta.url), "utf8");
const pbx = read("ios/Termpad.xcodeproj/project.pbxproj");

test("pbxproj não guarda DEVELOPMENT_TEAM nem Bundle ID: tudo vem do xcconfig", () => {
  const teams = [...pbx.matchAll(/DEVELOPMENT_TEAM = ([^;]*);/g)].map((m) => m[1]!.trim());
  assert.deepEqual(teams.filter((t) => t !== '""'), [], "Team ID no pbxproj: mova para ios/Config/Local.xcconfig");
  assert.doesNotMatch(pbx, /PRODUCT_BUNDLE_IDENTIFIER =/, "Bundle ID no pbxproj: mova para ios/Config/Local.xcconfig");
});

test("as duas configurações do app (Debug e Release) usam ios/Config/Termpad.xcconfig", () => {
  const refs = [...pbx.matchAll(/baseConfigurationReference = (\w+) \/\* Termpad\.xcconfig \*\//g)];
  assert.equal(refs.length, 2);
  assert.match(pbx, /path = Termpad\.xcconfig;/);
});

test("Termpad.xcconfig tem só valores públicos e inclui o Local.xcconfig opcional", () => {
  const base = read("ios/Config/Termpad.xcconfig");
  assert.match(base, /^PRODUCT_BUNDLE_IDENTIFIER = com\.example\.termpad$/m);
  assert.match(base, /^DEVELOPMENT_TEAM =\s*$/m);
  assert.match(base, /^#include\? "Local\.xcconfig"$/m, "include opcional: clona e compila sem o arquivo local");
  const example = read("ios/Config/Local.xcconfig.example");
  assert.match(example, /DEVELOPMENT_TEAM = ABCDE12345/);
});

test("Local.xcconfig está no .gitignore e nunca é rastreado", () => {
  assert.match(read(".gitignore"), /^ios\/Config\/Local\.xcconfig$/m);
  assert.ok(existsSync(new URL("../ios/Config/Local.xcconfig.example", import.meta.url)));
});

test("versão mínima do iOS é fixa (17.0), não 'a recomendada pelo Xcode instalado'", () => {
  // Com $(RECOMMENDED_IPHONEOS_DEPLOYMENT_TARGET) o build dependia da versão do Xcode: passava no
  // Mac (Xcode 27) e falhava na CI ("NavigationStack is only available in iOS 16.0 or newer").
  const targets = [...pbx.matchAll(/IPHONEOS_DEPLOYMENT_TARGET = ([^;]+);/g)].map((m) => m[1]!.trim());
  assert.ok(targets.length >= 2);
  assert.deepEqual([...new Set(targets)], ["17.0"]);
});
