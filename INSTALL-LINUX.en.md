# Install Termpad on Linux — Step by Step

[Português](./INSTALL-LINUX.md) · **English**

This guide installs **Termpad** from scratch on a Linux computer (a mini PC, for example) so you can use its terminal on the iPad.

> Is the computer a Mac? Follow [INSTALL.en.md](./INSTALL.en.md).

> The installer speaks English, but the iPad app is still in Portuguese. This guide gives each button by its Portuguese name, with the meaning next to it.

**You will need:**
- a 64-bit Linux with **systemd** (Ubuntu, Debian, Fedora and most others; tested on Ubuntu 26.04);
- a regular account on it, **never root**, and the administrator password for step 2;
- the iPad and a free [Tailscale](https://tailscale.com) account.

Paste the commands in the **Linux terminal**. When `sudo` asks for the password, nothing shows while you type: that is normal.

---

## Step 1 — Check curl

The installer brings everything ready. It only needs `curl`, which almost every Linux already has:

```bash
curl --version
```

Not found? On Ubuntu or Debian: `sudo apt install curl`. On Fedora: `sudo dnf install curl`. On Arch: `sudo pacman -S curl`.

---

## Step 2 — Turn on Tailscale

Tailscale creates an encrypted path between the iPad and the Linux machine, which also works away from home.

1. On Linux, install it from the [official page](https://tailscale.com/download/linux).
2. Connect, and open the link it shows to sign in to your account:
   ```bash
   sudo tailscale up
   ```
3. On the iPad, install **Tailscale** from the App Store, sign in with the **same account** and keep it on.
4. **Recommended:** let your Linux account configure Tailscale. Without this there is no HTTPS, and without HTTPS the iPad gets no alerts while locked and cannot open ports with `🔌`.
   ```bash
   sudo tailscale set --operator=$USER
   ```
   > Your account cannot use `sudo`? Ask the administrator to run `sudo tailscale set --operator=NAME`, with your account name.

   > This gives your account control of Tailscale **on this machine**. If other people use the same Linux account, think before turning it on.

---

## Step 3 — Install Termpad

Paste it **without `sudo`**:

```bash
curl -fsSL https://raw.githubusercontent.com/Seraphim82/termpad/main/install-linux.sh | bash
```

It asks whether to install in `~/termpad`: press **Enter** to accept. The package already includes Node.js, and the installer checks the file (SHA-256) before opening it. Questions appear in English or Portuguese, following the system language; to choose yourself, first run `export TERMPAD_LANG=en` (or `pt`).

> **Older Linux** (glibc below 2.35, before Ubuntu 22.04), or a `~/termpad` folder that is already a copy from GitHub: the installer builds Termpad on the spot. If a program is missing, it shows the command and stops; install it and paste again. If Node.js 23.6 is missing, it asks to download the official one just for your account.

---

## Step 4 — Answer the questions

The guided setup opens by itself. **Enter** accepts the option in capitals: `[Y/n]` means yes, `[y/N]` means no.

| Question | What to answer |
|---|---|
| **Turn on automatic HTTPS…** | **Enter**. You should see `✅ HTTPS is on`. Got a `⚠️`? Item 4 of step 2 is missing: finish, do item 4 and run `~/termpad/termpad setup` |
| **Allow termpad ONLY through Tailscale…** (only without HTTPS) | **Enter**. This way other people on the Wi-Fi cannot see it |
| **Tailscale not found. Open termpad to the local Wi-Fi…** | **Enter** (no). Go back to step 2 and then run `~/termpad/termpad setup` |
| **Create shortcuts in ~/termpad-drives/…** (only with cloud drives) | As you prefer |
| **Turn on Claude Code / Codex alerts** (only if installed) | **Enter**, if you want alerts on the iPad |
| **Install the automatic service (…systemd…)** | **Enter**. Termpad then starts by itself with the machine |

At the end, a **QR code** appears in the terminal.

---

## Step 5 — Open it on the iPad

> The QR lasts **3 minutes** and works for **one device**. Do not send a photo of it to anyone: it gives access to your terminal.

1. Point the iPad **Camera** at the QR and open the link in Safari.
2. Check that the terminal shows the name of your account and your Linux machine.

**With HTTPS, put the icon on the Home Screen:**
1. On the welcome screen, tap **Preparar ícone** (set up icon).
2. Tap **Share** → **Add to Home Screen** → **Add**.
3. Open the icon within 3 minutes and tap **Ativar avisos** (turn on alerts).

Did the QR expire? Make another one with `~/termpad/termpad qr`.

---

## Everyday commands

They work from any folder. After you sign out and back in, on most systems `termpad qr` is enough, without the path.

| Command | What it does |
|---|---|
| `~/termpad/termpad qr` | Shows a new QR to connect the iPad |
| `~/termpad/termpad status` | Tells whether Termpad is running |
| `~/termpad/termpad update` | Downloads the newest version. It closes open tabs; if the new version does not start, the previous one comes back |
| `~/termpad/termpad blocks:setup` | Turns on command blocks (`📦`) in zsh or bash 5+; then open a new tab |
| `~/termpad/termpad codex:setup` | Approve Codex from the iPad: `codex` in the tabs asks you, in the right tab; then open a new tab |
| `~/termpad/termpad setup` | Opens the step 4 questions again |
| `~/termpad/termpad token:rotate` | Changes the access token; every iPad has to scan the QR again |
| `~/termpad/termpad uninstall` | Uninstalls, after you confirm (`~/termpad-uploads` and the project folder stay) |

> Do not keep your own files in the `~/termpad` folder: installing again replaces the whole folder.

**In a copy from GitHub** you can also use npm inside `~/termpad`: `npm run qr`, `npm run service:status`, `npm run update`, `npm run setup`, `npm run token:rotate` and `npm run uninstall:all`. If the installer downloaded Node.js, add it to your PATH once and sign in again:

```bash
echo 'export PATH="$HOME/.local/share/termpad-node/bin:$PATH"' >> ~/.profile
```

---

## If something goes wrong

**`npm: command not found`**
Use `~/termpad/termpad` instead of `npm run`. For example: `~/termpad/termpad qr`.

**"Could not turn on tailscale serve"**
1. Do item 4 of step 2.
2. In the [Tailscale admin console](https://login.tailscale.com/admin/dns), check that **MagicDNS** and **HTTPS Certificates** are on.
3. Run `~/termpad/termpad setup`.

**The iPad does not open the page**
1. Check that Tailscale is on, on both the iPad and Linux (`tailscale status`).
2. Run `~/termpad/termpad status`. If it is not running: `~/termpad/termpad service:install`.
3. See why in the log:
   ```bash
   tail -n 30 ~/.termpad/server.log ~/.termpad/server.err.log
   ```

**The machine disappears after sitting idle**
Termpad does not keep Linux awake. Turn off automatic suspend in the system's power settings.

**In `📦`, a command appears without its text**
Ubuntu's bash does not store a command repeated right after itself or one that starts with a space. The result (green or red) is still right.
