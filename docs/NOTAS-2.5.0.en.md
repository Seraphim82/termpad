# Release notes for 2.5.0

[Português](./NOTAS-2.5.0.md) · **English**

> What changed since **2.0.0**.

## What changed for users

- **Copy and paste on the iPad with a trackpad (including inside Claude Code):** dragging text with a trackpad in the native app now copies straight to the iPad clipboard — both in a plain shell and inside programs that capture the mouse, such as Claude Code (which shows the brief notice *"copiado pelo programa da aba"* — copied by the tab's program). For safety, the terminal is write-only (it never reads your clipboard), only applies to the active tab on screen, and ignores history replayed on reconnect. Verified on a physical iPad connected to a Mac and to Linux.
- **The app says "Mac" or "servidor" (server) to match the connected machine:** when connected to Linux, screens, alerts and the version line say **servidor**; on a Mac (or an older server), they keep saying **Mac**. When adding a server or scanning a QR code, the labels say **"Mac ou servidor"**. Mac and Linux servers live side by side in the iPad server list so you can switch without losing access.
- **App reinstallation explained when connected to Linux:** since only a Mac with Xcode can reinstall the native iPad app, tapping reinstall (or seeing the 7-day expiry alert) while connected to Linux now explains directly that reinstallation must be done from a Mac — in both the native app and the web page. On the Mac, the `ios:deploy` expiry message also clarifies automatic renewal in the last 48 hours versus `-- --renovar` before that.
- **Tab names on Linux:** new tabs now take the name of the machine's shell (for example, **bash 1**, **bash 2** on Ubuntu) instead of always showing **zsh 1**. On a Mac using zsh, nothing changes.
- **Linux one-line install and updated guides:** the one-line GitHub installer was verified on Ubuntu with the ready-made package (install, QR, automatic service, API protection and uninstall), and the Portuguese and English guides were updated for Linux users on the ready-made package (no `npm`, `node` or `git`).
- **AI agents on the Linux server:** Claude Code, Codex and agy checked on Ubuntu from the iPad app: the approval request shows up as a card, and **Permitir uma vez** (allow once) and **Negar** (deny) take effect on the machine. The steps to install them and sign in are in [AGENTES-NO-LINUX.en.md](./AGENTES-NO-LINUX.en.md).
- **Pick your alerts on the app's first connection:** the first time it connects to a computer, the native app offers the **Home Screen icon** (no extra app), **ntfy** or **Agora não** (not now). Tap **🔔** to open the choice again at any time.
- **A single alert that says where it came from:** an iPad that confirmed its ntfy channel no longer shows the same alert twice, and the title carries the system's symbol: **🍎** for Mac, **🐧** for Linux.
- **agy alerts like the others:** when it finishes, when it asks a question mid-task and, with its own wording, when it stops with an error.
- **No stray text when you return to a tab:** switching servers and coming back no longer leaves `11;rgb:…` typed on the command line.
- **Safer updates:** with Tailscale HTTPS turned off, an update no longer changes the server's address, and a version that fails to start rolls back to the previous one by itself.
- **Opening a port with `🔌` on Linux:** checked against the real Tailscale: it opens through a temporary HTTPS link and stops opening once you end it.
- **Sharper Neon Boate theme:** the glow is lighter and sits further from the letters, which used to look blurry.

## Known limits

- **Fedora and Arch:** installation and the service pass the automated tests on GitHub; using a real machine with the iPad has not been tested on these two yet.
- **Alerts while the iPad is locked:** the native app needs the Home Screen icon or ntfy, because Apple only delivers direct alerts to apps built with a paid developer account.
