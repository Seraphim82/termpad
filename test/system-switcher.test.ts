import { test } from 'node:test';
import assert from 'node:assert/strict';
import { execFileSync } from 'node:child_process';
import { mkdtempSync, writeFileSync, rmSync } from 'node:fs';
import { tmpdir } from 'node:os';
import { join } from 'node:path';

test('sistemas: mapeamento, seleção, estado público, origem e Keychain antigo', { skip: process.platform !== 'darwin' }, () => {
  const dir = mkdtempSync(join(tmpdir(), 'termpad-systems-'));
  try {
    writeFileSync(join(dir, 'main.swift'), String.raw`import Foundation
func expect(_ ok: Bool) { if !ok { fatalError("regra dos sistemas falhou") } }
expect(SwitchSystem.from(platform: "darwin") == .mac)
expect(SwitchSystem.from(platform: "linux") == .linux)
expect(SwitchSystem.from(platform: "win32") == .windows)
for value in [nil, "", "freebsd", "Linux"] as [String?] { expect(SwitchSystem.from(platform: value) == nil) }
let old = #"{"profiles":[{"id":"00000000-0000-0000-0000-000000000001","name":"Antigo","baseURL":"https://old.example/","token":"fixture"}]}"#
var vault = try! JSONDecoder().decode(ServerVault.self, from: Data(old.utf8))
expect(vault.profiles.count == 1 && vault.profiles[0].token == "fixture")
expect(vault.target(for: .mac) == nil)
var a = ServerProfile.parse(name: "A", rawLink: "https://a.example/#t=fixture")!
a.platform = "linux"
var b = ServerProfile.parse(name: "B", rawLink: "https://b.example/#t=fixture")!
b.platform = "linux"
vault.upsert(a); vault.upsert(b)
vault.confirmUse(a.id)
expect(vault.target(for: .linux)?.id == a.id)
vault.select(b.id) // seleção ainda não prova que foi exibido
expect(vault.target(for: .linux)?.id == a.id)
vault.confirmUse(b.id)
vault = try! JSONDecoder().decode(ServerVault.self, from: JSONEncoder().encode(vault))
expect(vault.target(for: .linux)?.id == b.id)
let state = vault.switchStates(online: [a.id], displayedID: b.id)
expect(state["linux"]?.saved == true && state["linux"]?.online == false && state["linux"]?.inUse == true)
expect(state["windows"]?.saved == false && state["windows"]?.inUse == false)
expect(vault.switchStates(online: [b.id], displayedID: nil).values.allSatisfy { !$0.inUse })
expect(vault.switchStates(online: [b.id], displayedID: a.id).values.filter { $0.inUse }.count == 1)
func message(_ body: Any, main: Bool = true, host: String = "a.example", port: Int = 0) -> SwitchSystem? {
 SwitchSystem.fromPageMessage(body, isMainFrame: main, scheme: "https", host: host, port: port, baseURL: a.baseURL)
}
expect(message("linux") == .linux)
for bad in ["LINUX", "darwin", "", "https://evil.example/"] { expect(message(bad) == nil) }
expect(message(["system": "linux"]) == nil)
expect(message("linux", main: false) == nil)
expect(message("linux", host: "evil.example") == nil)
expect(message("linux", port: 444) == nil)
vault.remove(id: b.id)
expect(vault.target(for: .linux)?.id == a.id)
let publicJSON = String(data: try! JSONEncoder().encode(state), encoding: .utf8)!
expect(!publicJSON.contains("fixture") && !publicJSON.contains("example") && !publicJSON.contains(a.id.uuidString))
print("OK")
`);
    execFileSync('/usr/bin/swiftc', ['ios/Termpad/ConnectionConfig.swift', join(dir, 'main.swift'), '-o', join(dir, 'test')]);
    assert.match(execFileSync(join(dir, 'test'), { encoding: 'utf8' }), /OK/);
  } finally { rmSync(dir, { recursive: true, force: true }); }
});
