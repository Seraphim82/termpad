import { test } from "node:test";
import assert from "node:assert/strict";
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
