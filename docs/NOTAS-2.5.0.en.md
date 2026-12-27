# Release notes for 2.5.0 (draft)

[Português](./NOTAS-2.5.0.md) · **English**

> Draft of what changed since **2.0.0**. Items not yet tested end to end are listed under [To check before publishing](#to-check-before-publishing).

## What changed for users

- **Copy and paste on the iPad with a trackpad (including inside Claude Code):** dragging text with a trackpad in the native app now copies straight to the iPad clipboard — both in a plain shell and inside programs that capture the mouse, such as Claude Code (which shows the brief notice *"copiado pelo programa da aba"* — copied by the tab's program). For safety, the terminal is write-only (it never reads your clipboard), only applies to the active tab on screen, and ignores history replayed on reconnect. Verified on a physical iPad connected to a Mac.
- **The app says "Mac" or "servidor" (server) to match the connected machine:** when connected to Linux, screens, alerts and the version line say **servidor**; on a Mac (or an older server), they keep saying **Mac**. When adding a server or scanning a QR code, the labels say **"Mac ou servidor"**. Mac and Linux servers live side by side in the iPad server list so you can switch without losing access.
- **App reinstallation explained when connected to Linux:** since only a Mac with Xcode can reinstall the native iPad app, tapping reinstall (or seeing the 7-day expiry alert) while connected to Linux now explains directly that reinstallation must be done from a Mac — in both the native app and the web page. On the Mac, the `ios:deploy` expiry message also clarifies automatic renewal in the last 48 hours versus `-- --renovar` before that.
- **Tab names on Linux:** new tabs now take the name of the machine's shell (for example, **bash 1**, **bash 2** on Ubuntu) instead of always showing **zsh 1**. On a Mac using zsh, nothing changes.
- **Linux one-line install and updated guides:** the one-line GitHub installer was verified on Ubuntu with the ready-made package (install, QR, automatic service, API protection and uninstall), and the Portuguese and English guides were updated for Linux users on the ready-made package (no `npm`, `node` or `git`).
- **AI agents on the Linux server:** Claude Code, Codex and agy checked on Ubuntu from the iPad app: the approval request shows up as a card, and **Permitir uma vez** (allow once) and **Negar** (deny) take effect on the machine. The steps to install them and sign in are in [AGENTES-NO-LINUX.md](./AGENTES-NO-LINUX.md) (in Portuguese).

## To check before publishing

These items have not yet been tested end to end and must be checked before publishing 2.5.0:

- **Native app on a physical iPad connected to Linux:** reinstall the app, pair via QR and test tabs, command blocks (`📦`), files (`🗂`), Git (`🔀`), ports (`🔌`), agents panel (`🤖`), approval card with mini-diff, pasting an image with ⌘V, keeping the screen awake, alerts while locked, and switching between Mac and Linux.
- **Trackpad copy and paste connected to Linux:** test on the iPad with a Linux server (in a plain shell and inside Claude Code, Codex and agy, checking which agents trigger copy when dragging).
- **Opening a port with `🔌` on Linux:** test with the Tailscale operator configured (`sudo tailscale set --operator=$USER`) and without it.
- **Fedora and Arch:** the automated package and `systemd` tests passed on GitHub; using a real machine and an iPad with these two is still pending.
- **Release wrap-up:** bump the version in `package.json`, update and rebuild the Portuguese and English PDFs, create the tag and publish the Release.
