import { test } from 'node:test';
import assert from 'node:assert/strict';
import { execFileSync } from 'node:child_process';
import { mkdtempSync, writeFileSync, rmSync } from 'node:fs';
import { tmpdir } from 'node:os';
import { join } from 'node:path';

test('7B Swift: decisão pura, acesso, prioridade, segundo plano e resposta atrasada', { skip: process.platform !== 'darwin' }, () => {
  const dir = mkdtempSync(join(tmpdir(), 'termpad-7b-'));
  try {
    writeFileSync(join(dir, 'main.swift'), String.raw`import Foundation
func expect(_ ok: Bool) { if !ok { fatalError("regra 7B falhou") } }
func request(_ body: Any, main: Bool = true, host: String = "a.example") -> SystemSwitchRequest? {
 SystemSwitchRequest.fromPageMessage(body, isMainFrame: main, scheme: "https", host: host, port: 0, baseURL: "https://a.example/")
}
expect(request(["system":"linux", "hasUnsaved": false])?.hasUnsaved == false)
expect(request(["system":"windows", "hasUnsaved": true])?.system == .windows)
for body: Any in ["linux", ["system":"linux"], ["system":"linux", "hasUnsaved": 1], ["system":"linux", "hasUnsaved": "false"], ["system":"linux", "hasUnsaved": false, "text":"private"], ["system":"other", "hasUnsaved": false]] { expect(request(body) == nil) }
expect(request(["system":"linux", "hasUnsaved":false], main:false) == nil)
expect(request(["system":"linux", "hasUnsaved":false], host:"evil.example") == nil)
expect(SystemSwitchRules.request(sameSystem:false, saved:true, online:true, hasUnsaved:false) == .switchNow)
expect(SystemSwitchRules.request(sameSystem:false, saved:true, online:true, hasUnsaved:true) == .confirm)
expect(SystemSwitchRules.request(sameSystem:false, saved:true, online:true, hasUnsaved:nil) == .confirm)
expect(SystemSwitchRules.request(sameSystem:false, saved:true, online:false, hasUnsaved:false, checking:true) == .ignore)
expect(SystemSwitchRules.request(sameSystem:true, saved:true, online:true, hasUnsaved:true) == .ignore)
expect(SystemSwitchRules.request(sameSystem:false, saved:false, online:false, hasUnsaved:false) == .missing)
expect(SystemSwitchRules.request(sameSystem:false, saved:true, online:false, hasUnsaved:false) == .probe)
for dirty in [false,true] {
 expect(SystemSwitchRules.afterProbe(.online, current:true, hasUnsaved:dirty) == (dirty ? .confirm : .switchNow))
 expect(SystemSwitchRules.afterProbe(.offline, current:true, hasUnsaved:dirty) == .offline)
 expect(SystemSwitchRules.afterProbe(.refused, current:true, hasUnsaved:dirty) == .refused)
 for status in [SystemProbeStatus.online, .offline, .refused] { expect(SystemSwitchRules.afterProbe(status, current:false, hasUnsaved:dirty) == .ignore) }
}
expect(SystemProbeStatus.from(httpStatus:200) == .online)
expect(SystemProbeStatus.from(httpStatus:401) == .refused)
expect(SystemProbeStatus.from(httpStatus:403) == .refused)
expect(SystemProbeStatus.from(httpStatus:nil) == .offline)
let source = UUID(), other = UUID(), epoch = UUID()
expect(SystemSwitchRules.isCurrent(source:source, currentSource:source, epoch:epoch, currentEpoch:epoch, foreground:true))
expect(!SystemSwitchRules.isCurrent(source:source, currentSource:other, epoch:epoch, currentEpoch:epoch, foreground:true))
expect(!SystemSwitchRules.isCurrent(source:source, currentSource:source, epoch:epoch, currentEpoch:UUID(), foreground:true))
expect(!SystemSwitchRules.isCurrent(source:source, currentSource:source, epoch:epoch, currentEpoch:epoch, foreground:false))
let known: Set<UUID> = [source]
expect(SystemSwitchRules.onlineAfter(known, loaded:nil, result:nil) == known) // volta sem nova resposta
expect(SystemSwitchRules.onlineAfter([], loaded:source, result:nil).contains(source))
expect(!SystemSwitchRules.onlineAfter(known, loaded:nil, result:(source,.offline)).contains(source))
var vault = ServerVault()
var unknown = ServerProfile.parse(name:"unknown", rawLink:"https://unknown.example/#t=fixture")!
var mac = ServerProfile.parse(name:"mac", rawLink:"https://mac.example/#t=fixture")!; mac.platform="darwin"
var linux = ServerProfile.parse(name:"linux", rawLink:"https://linux.example/#t=fixture")!; linux.platform="linux"
vault.upsert(unknown); vault.upsert(linux); vault.upsert(mac)
expect(vault.systemProbeOrder().map(\.id) == [mac.id, linux.id, unknown.id])
print("OK_7B")
`);
    execFileSync('/usr/bin/swiftc', ['ios/Termpad/ConnectionConfig.swift', join(dir, 'main.swift'), '-o', join(dir, 'test')], { stdio: 'pipe' });
    assert.match(execFileSync(join(dir, 'test'), { encoding: 'utf8' }), /OK_7B/);
  } finally { rmSync(dir, { recursive: true, force: true }); }
});
