# Release notes for 3.0.0

[Português](./NOTAS-3.0.0.md) · **English**

> What changed since **2.6.0**.

## What changed for users

- **termpad now runs on Windows:** install it with one line in PowerShell, without an administrator, and use the PC from the iPad in PowerShell tabs. The package includes everything, Node.js too, and is checked before it opens. Step by step in [INSTALL-WINDOWS.en.md](../INSTALL-WINDOWS.en.md).
- **Mac, Linux and Windows side by side (iPad app):** the Windows button lights up in the same bar, and one tap switches computers.
- **Starts by itself on Windows:** termpad starts when you sign in to your account and comes back if it crashes. If a new version does not start, the previous one returns.
- **The AIs work on Windows:** the "Como você quer trabalhar?" (how do you want to work?) question, **Novo projeto** (new project), AI usage, alerts and the approval card work with Claude Code, Codex and Antigravity. A newly installed AI shows up in the next tab you open.
- **Blocks 📦 in PowerShell:** each command becomes a card with its result and duration, with nothing to set up.
- **Simpler one-line install on the Mac:** the Terminal command downloads the ready-made package and no longer needs git, Node.js or Homebrew. A copy from GitHub in `~/termpad` stays as it is.

## What was fixed on all three systems

- **The first tab comes back with the question:** after you update the server and reload, the first tab also shows "Como você quer trabalhar?".
- **Antigravity card:** it now also appears when Antigravity takes a while to ask. In that case the buttons only show if the command on the screen is exactly the same, letter by letter; otherwise you only get the alert.
- **TP Avisos:** two servers on the same computer now have different names in the list.

## How to update

1. On the Mac and Linux: `~/termpad/termpad update` (ready-made package), `npm run update` (copy from GitHub) or **Atualizar tudo** (update everything) in the app. Open tabs close.
2. Reinstall the iPad app from the Mac, so it stays on the same version.
3. On Windows, follow [INSTALL-WINDOWS.en.md](../INSTALL-WINDOWS.en.md).

## Known limits

- **Windows:** tested on 64-bit Windows 11 (x64). Windows 10 should work, but has not been tested. Windows on ARM does not work yet.
- **After the PC is shut down:** termpad comes back when someone signs in to the Windows account.
- **Codex on Windows:** when opened in your personal folder, its sandbox may give the isolated accounts it creates access to the folder that holds the termpad key. termpad notices and closes it again, but it can stay open for a few seconds. Prefer opening Codex in a project folder.
- **Atualizar tudo:** switching versions was proven with the real service on Ubuntu and Windows. On the Mac it passed the automated tests, but has not been used in a real update yet.
- **Novo projeto:** only with Claude Code for now.
