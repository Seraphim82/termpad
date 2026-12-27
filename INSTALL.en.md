# Step-by-Step Installation Guide — Termpad

[Português](./INSTALL.md) · **English**

This guide shows how to install **Termpad** on your Mac from scratch and use it on the iPad, either as a **Home Screen icon (no Xcode, never expires)** or as the **native iPadOS app (with `Cmd+T`, `Cmd+1..9`, a QR scanner and notifications)**.

> The installer speaks English, but the iPad app is still in Portuguese. This guide gives each button by its Portuguese name, with the meaning next to it.

> Is your server a Linux machine, such as a mini PC? Follow [INSTALL-LINUX.en.md](./INSTALL-LINUX.en.md).

---

## The easiest way — the Mac installer (no Terminal)

You need macOS 13.5 or newer. It does not ask for an administrator password, Node.js, git or Homebrew.

1. Download **[TermPad.pkg](https://github.com/Seraphim82/termpad/releases/latest/download/TermPad.pkg)** and double-click it.
2. macOS says it could not verify the file. This happens because TermPad does not have Apple's paid signature. Click **Done** (or **OK**), not “Move to Trash”, which is the highlighted button. If you opened it from Safari, Safari then says it cannot open the file: it is the same block, click **OK** there too.
3. Open **System Settings → Privacy & Security**, scroll down to the message about TermPad.pkg and click **Open Anyway**. Confirm with your Mac password or Touch ID.
4. Follow the installer to the end. The TermPad windows then open, and the first one asks how you would like to use it on the iPad:
   - **With Safari** (recommended): it becomes an icon on the Home Screen and never expires.
   - **With Xcode**: it builds the native app and installs it over the cable. With a free Apple account, you have to reinstall it every 7 days.
5. Answer the other questions. At the end, the QR opens in the browser: scan it with the iPad and go to [Part 2](#part-2--choose-how-to-use-it-on-the-ipad).

**Once installed**, these commands work in the Terminal:

| Command | What it does |
|---|---|
| `~/termpad/termpad qr` | Shows a new QR |
| `~/termpad/termpad status` | Tells whether TermPad is on |
| `~/termpad/termpad update` | Downloads the newest version. It closes open tabs; if the new version does not start, the previous one comes back |
| `~/termpad/termpad uninstall` | Uninstalls, after you confirm |
| `~/termpad/termpad help` | Lists the others |

> Do not keep your own files in the `~/termpad` folder: installing again replaces the whole folder.

> Is `~/termpad` already a copy from GitHub? The installer tells you and changes nothing. Keep using `npm run update`.

The rest of this guide is about installing from the source code, in the Terminal.

---

## What you need on the Mac

1. **Node.js 23.6 or newer:**
   ```bash
   brew install node
   node -v
   ```
2. **Tailscale (recommended, to use it safely away from home):**
   - Install [Tailscale](https://tailscale.com) on the **Mac** and on the **iPad** with the same account.
   - Traffic is then encrypted (WireGuard), and Termpad works even on 4G/5G or café Wi-Fi.

---

## Part 1 — Guided setup on the Mac (1 command)

Clone the repository and run the interactive setup:

```bash
git clone https://github.com/Seraphim82/termpad.git
cd termpad
npm install
npm run setup
```

The guided setup (`npm run setup`) goes through everything with you:
1. Checks the Node.js version and whether Tailscale is on.
2. Asks whether to keep the server **only on the Tailscale address** (recommended: invisible on public Wi-Fi).
3. Finds your cloud drives (**iCloud Drive, Google Drive, OneDrive, Dropbox**) and creates shortcuts in `~/termpad-drives/`.
4. Asks whether you want **Claude Code alerts on the iPad** (when it finishes a task or asks for approval) and turns on the hooks, with a backup of your `~/.claude/settings.json`.
5. Installs the automatic service, `launchd` + `caffeinate -s` (Termpad starts with the Mac, which stays awake while plugged in).
6. Creates and shows the **QR code** for the iPad.

> **The QR lasts 3 minutes and works for one device** (it is a one-time code, not the password). Expired, or pairing another device? Run `npm run qr`. On the Mac it also opens a **large QR in a browser window**, which is easier to scan; the window disappears when the code expires.

---

## Part 2 — Choose how to use it on the iPad

### Option A — Home Screen icon (simplest · no Xcode · never expires)

No cable and no certificate to renew:

1. Point the iPad camera at the **QR code** on the Mac and open the link in **Safari**. The welcome screen appears (**Bem-vindo ao termpad**).
2. Tap **Preparar ícone** (set up icon).
3. Tap the **Share** button (square with an arrow pointing up) → **Add to Home Screen** → **Add**.
4. Open the **termpad** icon on the Home Screen within 3 minutes: it is already connected and offers **Ativar avisos** (turn on alerts).
5. If the icon asks for access: run `npm run qr` on the Mac and tap **📷 Ler QR Code do Mac** (scan the Mac's QR code) in the icon.

---

### Option B — Native iPadOS app (`Cmd+T`/`Cmd+1..9`, QR scanner, Keychain and notifications)

#### First installation (with a USB cable, only once)
1. Install **Xcode** from the Mac App Store.
2. Open the project in Xcode:
   ```bash
   open ios/Termpad.xcodeproj
   ```
3. Set up **your signature** in a local file that **never goes to Git**:
   ```bash
   cp ios/Config/Local.xcconfig.example ios/Config/Local.xcconfig
   ```
   Edit `ios/Config/Local.xcconfig`:
   - `DEVELOPMENT_TEAM` = your Team ID *(10 letters/numbers; see **Xcode → Settings → Accounts** → your team; a free account works)*.
   - `PRODUCT_BUNDLE_IDENTIFIER` = a unique name of your own (e.g. `com.yourname.termpad`).

   > Do not pick the Team in the **Signing & Capabilities** tab: Xcode would write your data to `project.pbxproj` (and `npm run check` reports it).
4. Connect the iPad to the Mac with the USB cable, select your iPad at the top of Xcode and press **Run (▶)** (`Cmd + R`).
5. **On the iPad (only the first time):**
   - **Settings → Privacy & Security → Developer Mode** → turn on (the iPad restarts to confirm).
   - **Settings → General → VPN & Device Management** → tap your email → **Trust**.
6. Open the **Termpad** app on the iPad, tap **Escanear QR Code do Mac ou servidor** (scan the Mac or server's QR code) and point it at the QR in the Terminal.

#### Installing and renewing WITHOUT A CABLE (Wi-Fi)
> **About Apple's 7-day rule:** with a free Apple account, the app's signature on the iPad lasts **7 days** (your data and the Keychain are never lost). With an **Apple Developer Program** account (US$ 99/year), it lasts **1 year** (or use **TestFlight**, with no cable or Xcode).

To update or renew with **1 command over Wi-Fi**:
1. With the iPad connected by cable one last time, open **Window → Devices and Simulators** in Xcode.
2. Select your iPad on the left and check **Connect via network**.
3. Unplug the cable. Whenever you want to update or renew the app, run on the Mac:
   ```bash
   npm run ios:deploy
   ```

---

## Everyday commands

| Command | What it does |
|---|---|
| `npm run setup` | Full guided setup (network, drives, service and QR code) |
| `npm run qr` | Shows the links and the QR code to pair the iPad (also in a large window; `-- --no-window` to skip it) |
| `npm run service:status` | Tells whether the background server is running |
| `npm run service:uninstall` | Stops and removes the automatic service from the Mac |
| `npm run drives:setup` | Updates the drive shortcuts in `~/termpad-drives/` |
| `npm run ios:deploy` | Builds and installs/renews the native app on the iPad over Wi-Fi or cable |
| `npm run check` | Runs `typecheck` + JS syntax + the whole test suite |
