import { test } from "node:test";
import assert from "node:assert/strict";
import { parseDevicectlDevices } from "../src/ios-deploy.ts";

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
  });

  assert.deepEqual(parseDevicectlDevices("{invalido"), []);
  assert.deepEqual(parseDevicectlDevices("{}"), []);
});
