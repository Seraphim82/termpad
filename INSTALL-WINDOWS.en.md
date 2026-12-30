# Install Termpad on Windows — Step by Step

[Português](./INSTALL-WINDOWS.md) · **English**

This guide installs **Termpad** from scratch on a Windows computer so you can use its PowerShell on the iPad.

> Is the computer a Mac? Follow [INSTALL.en.md](./INSTALL.en.md). Is it Linux? Follow [INSTALL-LINUX.en.md](./INSTALL-LINUX.en.md).

**You will need:**
- 64-bit Windows 10 or 11 with an Intel or AMD processor (x64; tested on Windows 11). Windows on ARM does not work yet;
- your regular Windows account; Termpad does not ask for administrator;
- the iPad and a free [Tailscale](https://tailscale.com) account.

---

## Step 1 — Turn on Tailscale

Tailscale creates an encrypted path between the iPad and the computer, which also works away from home.

1. On Windows, install it from the [official page](https://tailscale.com/download/windows) and sign in. This program may ask for administrator.
2. On the iPad, install **Tailscale** from the App Store, sign in with the **same account** and leave it on.

---

## Step 2 — Install Termpad

Open the Start menu, type **PowerShell** and open it normally, **not** with "Run as administrator". Paste:

```powershell
irm https://raw.githubusercontent.com/Seraphim82/termpad/main/install-windows.ps1 | iex
```

It asks whether it can install in `%LOCALAPPDATA%\TermPad`: press **Enter** to accept. The package already includes Node.js, and the installer checks the file (SHA-256) before opening it. Questions appear in Portuguese or English, following the Windows language; to choose by hand, first run `$env:TERMPAD_LANG = 'en'` (or `'pt'`).

---

## Step 3 — Answer the questions

**Enter** accepts the option in capitals: yes in `[Y/n]`, no in `[y/N]`.

| Question | What to answer |
|---|---|
| **Turn on automatic HTTPS…** | **Enter**. Without HTTPS, the iPad gets no alerts while locked |
| **Allow termpad ONLY through Tailscale…** (only without HTTPS) | **Enter**. Other people on the Wi-Fi will not see it |
| **Tailscale not found. Open termpad to the local Wi-Fi…** | **Enter** (no). Go back to step 1 and run `setup` again |
| **Turn on Claude Code / Codex alerts** (only if installed) | **Enter**, if you want alerts on the iPad |
| **Start termpad by itself when you sign in to this Windows account…** | **Enter** |

At the end, a **QR code** appears.

> Termpad starts when you **sign in to your Windows account**. If the computer restarts by itself, it only comes back after someone signs in.

---

## Step 4 — Open it on the iPad

> The QR lasts **3 minutes** and works for **one device**. Do not send a photo of it to anyone: it gives access to your terminal.

- **iPad app:** on the servers screen, tap **Escanear QR Code do Mac ou servidor** (scan QR code) and confirm with **Conectar** (connect).
- **Without the app:** point the iPad **Camera** at the QR and open the link in Safari.

QR expired? Create another with the `qr` command below.

---

## Install the AIs

They are optional. Paste one line at a time in PowerShell. Then open a new tab: it finds what was just installed.

**Claude Code**
```powershell
irm https://claude.ai/install.ps1 | iex
```

**Codex** (type it exactly like this: the short line on the website may fail in a regular PowerShell window)
```powershell
powershell -NoProfile -Command "irm https://chatgpt.com/codex/install.ps1 | iex"
```

**Antigravity**
```powershell
powershell -NoProfile -Command "irm https://antigravity.google/cli/install.ps1 | iex"
```

To sign in to Codex from the iPad, use `codex login --device-auth`: it shows an address and a code to open in Safari.

---

## Everyday commands

Paste them in PowerShell on the computer or in a Termpad tab.

| Command | What it does |
|---|---|
| `& "$env:LOCALAPPDATA\TermPad\termpad.cmd" qr` | Shows a new QR to connect the iPad |
| `& "$env:LOCALAPPDATA\TermPad\termpad.cmd" status` | Tells whether Termpad is running |
| `& "$env:LOCALAPPDATA\TermPad\termpad.cmd" update` | Downloads the newest version. Closes open tabs; if the new one does not start, the previous one comes back |
| `& "$env:LOCALAPPDATA\TermPad\termpad.cmd" setup` | Opens the step 3 questions again |
| `& "$env:LOCALAPPDATA\TermPad\termpad.cmd" token:rotate` | Changes the access token; every iPad must scan the QR again |
| `& "$env:LOCALAPPDATA\TermPad\termpad.cmd" uninstall` | Uninstalls, after you confirm |

> Do not keep your own files in the Termpad folder: updating replaces the whole folder.

---

## If something goes wrong

**"This is an administrator window"**
Close it and open PowerShell normally, not with "Run as administrator".

**"The downloaded file does not match its SHA-256"**
Nothing was installed. Try again; if it happens again, [report it on GitHub](https://github.com/Seraphim82/termpad/issues).

**The antivirus or Windows blocked it**
Do not turn the protection off. See which file was blocked in Protection history and [report it on GitHub](https://github.com/Seraphim82/termpad/issues).

**The iPad does not open the page**
1. Check that Tailscale is on, on both the iPad and Windows.
2. Run the `status` command above.
3. See the reason in the log:
   ```powershell
   Get-Content "$HOME\.termpad\server.err.log" -Tail 30
   ```

**The computer disappears after being idle for a while**
Termpad does not keep Windows awake. Change it in **Settings → System → Power**.
