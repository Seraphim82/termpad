import { test } from "node:test";
import assert from "node:assert/strict";
import { readFileSync } from "node:fs";
import {
  describeProvisionExpiry,
  missingSigningConfigHelp,
  parseDevicectlDevices,
  parseProvisionExpiry,
  pickDeployTarget,
  unreachableDeviceHelp,
} from "../src/ios-deploy.ts";

test("parseDevicectlDevices extrai iPads/iPhones pareados (Wi-Fi e USB) e ignora outros", () => {
  const sample = JSON.stringify({
    result: {
      devices: [
        {
          identifier: "uuid-ipad-1",
          hardwareProperties: { platform: "iPadOS", udid: "00008112-IPAD" },
          deviceProperties: { name: "My iPad Pro" },
          connectionProperties: { pairingState: "paired", transportType: "localNetwork" },
        },
        {
          identifier: "uuid-watch-1",
          hardwareProperties: { platform: "watchOS", udid: "WATCH" },
          deviceProperties: { name: "Apple Watch" },
          connectionProperties: { pairingState: "paired", transportType: "localNetwork" },
        },
        {
          identifier: "uuid-unpaired",
          hardwareProperties: { platform: "iOS", udid: "UNPAIRED" },
          deviceProperties: { name: "iPhone" },
          connectionProperties: { pairingState: "unpaired", transportType: "wired" },
        },
      ],
    },
  });

  const list = parseDevicectlDevices(sample);
  assert.equal(list.length, 1);
  assert.deepEqual(list[0], {
    identifier: "uuid-ipad-1",
    udid: "00008112-IPAD",
    name: "My iPad Pro",
    platform: "iPadOS",
    transport: "localNetwork",
    reachable: true,
  });

  assert.deepEqual(parseDevicectlDevices("{invalido"), []);
  assert.deepEqual(parseDevicectlDevices("{}"), []);
});

const dev = (name: string, extra: Record<string, unknown>) => ({
  identifier: `id-${name}`,
  hardwareProperties: { platform: "iPadOS", udid: `udid-${name}` },
  deviceProperties: { name },
  connectionProperties: { pairingState: "paired", ...extra },
});

test("parseDevicectlDevices marca iPad pareado mas fora de alcance (outro Wi-Fi, bloqueado) como inacessível", () => {
  const list = parseDevicectlDevices(
    JSON.stringify({
      result: {
        devices: [
          dev("cabo", { transportType: "wired", tunnelState: "connected" }),
          dev("wifi", { transportType: "localNetwork", tunnelState: "disconnected" }),
          dev("longe", { tunnelState: "unavailable" }),
          dev("sem-info", {}),
        ],
      },
    }),
  );
  const byName = Object.fromEntries(list.map((d) => [d.name, d.reachable]));
  assert.deepEqual(byName, { cabo: true, wifi: true, longe: false, "sem-info": false });
});

test("pickDeployTarget escolhe iPad acessível e nunca um inacessível", () => {
  const base = { platform: "iPadOS", transport: "wired" };
  const far = { ...base, identifier: "a", udid: "a", name: "iPad", reachable: false };
  const near = { ...base, identifier: "b", udid: "b", name: "iPhone", reachable: true };
  const nearIpad = { ...base, identifier: "c", udid: "c", name: "iPad Pro", reachable: true };
  assert.equal(pickDeployTarget([far]), null);
  assert.equal(pickDeployTarget([]), null);
  assert.equal(pickDeployTarget([far, near])?.identifier, "b");
  assert.equal(pickDeployTarget([near, nearIpad, far])?.identifier, "c");
});

test("unreachableDeviceHelp explica Wi-Fi igual, desbloqueio e cabo", () => {
  const msg = unreachableDeviceHelp("iPad");
  assert.match(msg, /mesmo Wi-Fi/);
  assert.match(msg, /desbloquead/);
  assert.match(msg, /cabo/);
  assert.match(msg, /xcrun devicectl list devices/);
});

test("parseProvisionExpiry lê a ExpirationDate do perfil de provisionamento", () => {
  const xml = `<?xml version="1.0"?><plist version="1.0"><dict>
    <key>CreationDate</key><date>2026-11-28T18:31:09Z</date>
    <key>ExpirationDate</key>
    <date>2026-12-05T18:31:09Z</date>
    <key>Name</key><string>iOS Team Provisioning Profile</string>
  </dict></plist>`;
  assert.equal(parseProvisionExpiry(xml)?.toISOString(), "2026-12-05T18:31:09.000Z");
  assert.equal(parseProvisionExpiry("<plist></plist>"), null);
  assert.equal(parseProvisionExpiry("<key>ExpirationDate</key><date>nao-e-data</date>"), null);
});

test("describeProvisionExpiry avisa quantos dias faltam e alerta quando está perto de vencer", () => {
  const exp = new Date("2026-12-05T18:31:09Z");
  const week = describeProvisionExpiry(exp, new Date("2026-11-30T12:00:00Z"));
  assert.match(week, /05\/12\/2026/);
  assert.match(week, /5 dias/);
  assert.doesNotMatch(week, /⚠️/);

  const soon = describeProvisionExpiry(exp, new Date("2026-12-04T12:00:00Z"));
  assert.match(soon, /⚠️/);
  assert.match(soon, /1 dia\b/);
  assert.match(soon, /npm run ios:deploy/);

  const gone = describeProvisionExpiry(exp, new Date("2026-12-06T00:00:00Z"));
  assert.match(gone, /venceu/);
});

test("missingSigningConfigHelp explica como criar ios/Config/Local.xcconfig antes de compilar", () => {
  assert.equal(missingSigningConfigHelp(true), null, "com o arquivo local, segue o deploy");
  const msg = missingSigningConfigHelp(false);
  assert.ok(msg);
  assert.match(msg!, /cp ios\/Config\/Local\.xcconfig\.example ios\/Config\/Local\.xcconfig/);
  assert.match(msg!, /DEVELOPMENT_TEAM/);
  assert.match(msg!, /PRODUCT_BUNDLE_IDENTIFIER/);
  assert.match(msg!, /Git/);
});

test("deployOutcome só diz renovado quando a validade mudou", async () => {
  const { deployOutcome } = await import("../src/ios-deploy.ts");
  const a = new Date("2026-12-24T23:40:00Z");
  const b = new Date("2027-01-01T14:32:00Z");
  assert.match(deployOutcome(a, b), /renovado: vale até .*2027/);
  assert.match(deployOutcome(a, a), /NÃO renovou/);
  assert.match(deployOutcome(b, a), /NÃO renovou/);
  assert.doesNotMatch(deployOutcome(null, b), /renov/);
  assert.match(deployOutcome(null, b), /vale até/);
  assert.match(deployOutcome(a, null), /Não consegui ler/);
});

test("shouldForceRenewal: só perto do vencimento ou depois dele", async () => {
  const { shouldForceRenewal, FORCE_RENEW_WITHIN_MS } = await import("../src/ios-deploy.ts");
  const now = new Date("2026-12-26T12:00:00Z");
  const at = (ms: number) => new Date(now.getTime() + ms);
  assert.equal(shouldForceRenewal(at(FORCE_RENEW_WITHIN_MS + 1000), now), false);
  assert.equal(shouldForceRenewal(at(FORCE_RENEW_WITHIN_MS), now), true);
  assert.equal(shouldForceRenewal(at(-1000), now), true);
  assert.equal(shouldForceRenewal(null, now), false);
});

test("profileMatchesBundle só pega o perfil deste app (os de outros apps nunca são mexidos)", async () => {
  const { profileMatchesBundle } = await import("../src/ios-deploy.ts");
  const xml = (id: string) => `<key>Entitlements</key><dict><key>application-identifier</key>\n<string>${id}</string></dict>`;
  assert.equal(profileMatchesBundle(xml("ABCDE12345.com.eu.termpad"), "com.eu.termpad"), true);
  for (const id of ["ABCDE12345.com.eu.termpad2", "ABCDE12345.com.outro", "ABCDE12345.*"]) assert.equal(profileMatchesBundle(xml(id), "com.eu.termpad"), false, id);
  assert.equal(profileMatchesBundle(xml("ABCDE12345."), ""), false);
  assert.equal(profileMatchesBundle("lixo", "com.eu.termpad"), false);
});

test("parseDeployResult ignora arquivo estragado", async () => {
  const { parseDeployResult } = await import("../src/ios-deploy.ts");
  const good = { finishedAt: "2026-12-26T12:00:00.000Z", ok: true, expiresAt: "2027-01-02T12:00:00.000Z", message: "vale" };
  assert.deepEqual(parseDeployResult(JSON.stringify(good)), good);
  assert.equal(parseDeployResult(JSON.stringify({ ...good, expiresAt: "x" }))?.expiresAt, null);
  for (const bad of ["", "{", "null", "[]", JSON.stringify({ ...good, ok: "sim" }), JSON.stringify({ ...good, finishedAt: "ontem" })]) assert.equal(parseDeployResult(bad), null, bad);
});

test("ios-deploy: toda etapa externa tem limite de tempo e o perfil antigo é guardado antes de sair do lugar", () => {
  const src = readFileSync(new URL("../src/ios-deploy.ts", import.meta.url), "utf8");
  const calls = src.match(/execFileSync\([^;]*;/g) ?? [];
  assert.equal(calls.length, 2, "etapas do Xcode e leitura do perfil");
  for (const c of calls) assert.match(c, /timeout/, c);
  assert.ok(src.indexOf("copyFileSync(m.from, m.to)") > 0 && src.indexOf("copyFileSync(m.from, m.to)") < src.indexOf("rmSync(m.from)"));
});

test("describeProvisionExpiry só indica o comando simples dentro das 48 h; antes disso (inclusive entre 2 e 3 dias) pede --renovar", async () => {
  const { FORCE_RENEW_WITHIN_MS } = await import("../src/ios-deploy.ts");
  const now = new Date("2026-12-01T12:00:00Z");
  const at = (ms: number) => new Date(now.getTime() + ms);

  const far = describeProvisionExpiry(at(5 * 86_400_000), now);
  assert.doesNotMatch(far, /⚠️/);
  assert.match(far, /48 h/);
  assert.match(far, /npm run ios:deploy -- --renovar/);

  // Entre 2 e 3 dias (ex.: 48 h + 1 min e 60 h): Math.floor dá 2 dias, mas shouldForceRenewal ainda é false.
  for (const extraMs of [60_000, 12 * 3_600_000]) {
    const between2and3 = describeProvisionExpiry(at(FORCE_RENEW_WITHIN_MS + extraMs), now);
    assert.doesNotMatch(between2and3, /⚠️/);
    assert.match(between2and3, /2 dias/);
    assert.match(between2and3, /npm run ios:deploy -- --renovar/);
  }

  // Exatamente 48 h: shouldForceRenewal já é true, então o comando simples renova sozinho.
  const at48h = describeProvisionExpiry(at(FORCE_RENEW_WITHIN_MS), now);
  assert.match(at48h, /⚠️/);
  assert.match(at48h, /npm run ios:deploy`/);
  assert.doesNotMatch(at48h, /--renovar/);
});
