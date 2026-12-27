import { test } from "node:test";
import assert from "node:assert/strict";
import { execFileSync } from "node:child_process";
import { mkdtempSync, readFileSync, rmSync, writeFileSync } from "node:fs";
import { tmpdir } from "node:os";
import { join } from "node:path";
import { fileURLToPath } from "node:url";

test("Swift: comandos de QR e token seguem o sistema; sistema desconhecido explica o pacote", { skip: process.platform !== "darwin" }, () => {
  const dir = mkdtempSync(join(tmpdir(), "termpad-swift-commands-"));
  try {
    const main = join(dir, "main.swift"); const bin = join(dir, "tests");
    writeFileSync(main, `import Foundation
func expect(_ ok: Bool) { if !ok { fatalError("mensagem incorreta") } }
expect(HostSystem.mac.rotateTokenCommand == "npm run token:rotate")
expect(HostSystem.other.rotateTokenCommand == "termpad token:rotate")
for status in [401, 429, 500] {
    let linux = ConnectionConfig.pairFailureMessage(httpStatus: status, system: .other)
    expect(linux.contains("termpad qr"))
    expect(!linux.contains("npm run"))
    expect(!linux.contains("Mac"))
    let mac = ConnectionConfig.pairFailureMessage(httpStatus: status, system: .mac)
    expect(mac.contains("npm run qr"))
    expect(!mac.contains("termpad qr"))
    let unknown = ConnectionConfig.pairFailureMessage(httpStatus: status)
    expect(unknown.contains("npm run qr"))
    expect(unknown.contains("termpad qr"))
}
expect(ConnectionConfig.pairFailureMessage(httpStatus: nil, system: .other) == "Não consegui falar com o servidor. Confira o Tailscale e escaneie o QR de novo.")
expect(ConnectionConfig.pairFailureMessage(httpStatus: 429, system: .mac) == "Muitas tentativas. Aguarde um minuto e escaneie um QR novo (npm run qr).")
for text in [ConnectionConfig.invalidQRCodeMessage, ConnectionConfig.invalidLinkMessage] {
    expect(text.contains("npm run qr"))
    expect(text.contains("termpad qr"))
}
print("COMANDOS_OK")
`);
    execFileSync("/usr/bin/swiftc", [fileURLToPath(new URL("../ios/Termpad/ConnectionConfig.swift", import.meta.url)), main, "-o", bin], { stdio: "pipe" });
    assert.match(execFileSync(bin, { encoding: "utf8" }), /COMANDOS_OK/);
  } finally { rmSync(dir, { recursive: true, force: true }); }
});

test("app usa as mensagens e o sistema do perfil que está sendo pareado", () => {
  const source = readFileSync(new URL("../ios/Termpad/ContentView.swift", import.meta.url), "utf8");
  assert.match(source, /profile\.system\.rotateTokenCommand/);
  assert.match(source, /errorMessage = ConnectionConfig\.invalidQRCodeMessage/);
  assert.match(source, /errorMessage = ConnectionConfig\.invalidLinkMessage/);
  assert.match(source, /vault\.profiles\.first\(where: \{ \$0\.baseURL == profile\.baseURL \}\)\?\.system/);
  assert.equal(source.match(/pairFailureMessage\([^\n]+system: knownSystem\)/g)?.length, 3);
});
