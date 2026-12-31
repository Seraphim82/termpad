# Release notes for 3.2.0

[Português](./NOTAS-3.2.0.md) · **English**

> What changed since **3.1.0**. This is a security-only release: nothing changes in everyday use.

## Stronger and harder to crash
- A malformed network message no longer brings the server down: before, a single one could close every tab on every device.
- Crafted text that pinned the server at 100% CPU is now handled in an instant.
- A malformed address is refused with a clean error, without stopping the server.
- Pairing a new device only hands over the key over a secure connection (Tailscale or the computer itself); on an open network, it refuses.
- When you review a `git push`, the destination is locked to what was on screen: if the address changes afterwards, the push is refused.
- A screen marking tells the AI, explicitly, that the only instruction is your note; text hidden in the image never becomes an order.

## How this is kept up
- Every change goes through automatic security scanning (CodeQL and a dependency check) before it lands.
- The project history is scanned to make sure no key or password ever appears in the code.
- The full security report is in `docs/RELATORIO-SEGURANCA.md`, and how to report a vulnerability, in `SECURITY.md`.

## Known limits

- **Key per device:** it is still the same key for all devices; the next step is one per device, with individual cut-off.
- **Open network:** always use Tailscale; on plain HTTP over a local network the traffic is not encrypted.
