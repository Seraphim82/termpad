<p align="center">
  <img src="public/icon.svg" alt="termpad logo" width="88" height="88">
</p>

<h1 align="center">termpad</h1>

<p align="center"><a href="./README.md">Português</a> · <b>English</b></p>

<p align="center">
  <strong>A native-quality terminal on the iPad, connected to your Mac, Linux or Windows computer's real shell.</strong><br>
  Run <code>claude</code>, <code>agy</code>, <code>git</code>, dev servers and everything else, at home or away, through Tailscale.
</p>

<p align="center">
  <a href="https://github.com/Seraphim82/termpad/actions/workflows/ci.yml">
    <img src="https://github.com/Seraphim82/termpad/actions/workflows/ci.yml/badge.svg" alt="CI">
  </a>
  <a href="./LICENSE">
    <img src="https://img.shields.io/badge/license-MIT-3ddc84.svg" alt="License: MIT">
  </a>
  <img src="https://img.shields.io/badge/node-%3E%3D23.6-brightgreen.svg" alt="Node >= 23.6">
  <img src="https://img.shields.io/badge/iPadOS-PWA%20%2B%20SwiftUI-blue.svg" alt="iPadOS PWA + SwiftUI">
</p>

<p align="center">
  <a href="https://github.com/Seraphim82/termpad/releases/download/v3.0.0/termpad-3.0-en.mp4"><img src="docs/video/capa-en.jpg" alt="TermPad 3.0 intro video: free and open source, for Mac, Linux and Windows" width="640"></a><br>
  <a href="https://github.com/Seraphim82/termpad/releases/download/v3.0.0/termpad-3.0-en.mp4">▶️ Intro video (1 min 6 s, with sound)</a>
</p>

<p align="center">
  <img src="docs/video/demo-en.gif" alt="An AI asks to change a file; on the iPad, the card shows the change and one tap allows it" width="640">
</p>

---

```text
iPad (native SwiftUI app or PWA) ──WebSocket + Bearer Token (Tailscale)──▶ Mac, Linux or Windows (termpad) ──▶ zsh / bash / PowerShell
```

iPadOS keeps apps in a sandbox and cannot run Node, Docker, Claude Code or Antigravity locally. With **termpad**, the work happens on your Mac, Linux or Windows computer and the iPad becomes a fast, responsive screen with real keyboard shortcuts.

> **Language:** the installer speaks English and Portuguese, but the iPad app is still in Portuguese only. Buttons are quoted here by their Portuguese name, with the meaning next to it.

## Features

- **Persistent tabs/sessions:** sessions stay alive on the Mac when you lock the iPad or switch apps, with a dot for background activity and renaming by double tap.
- **Native iPadOS app (`ios/`) + PWA:** works right in Safari (*Add to Home Screen*, never expires) or as a native SwiftUI app with real Magic Keyboard shortcuts (`Cmd+T`, `Cmd+W`, `Cmd+1..9`, `Cmd+K`, `Cmd+F` search, `Cmd+\` Split View, `Cmd+Shift+P` palette, `Cmd+`/`Cmd-`/`Cmd+0`, `Cmd+,`), a native QR scanner that confirms the host, several servers in the Keychain and local notifications.
- **Mac, Linux and Windows at the same time (native app):** buttons with each system's icon switch computers right away, with the pages kept alive. Green dot = in use; dimmed = offline.
- **"Como você quer trabalhar?" (how do you want to work?):** when you open a terminal, choose between the AIs installed on that computer or **Só terminal** (just the terminal), with a tap, the arrow keys or the number. **Novo projeto** (new project) creates the folder in `~/Projetos/`, and Claude Code interviews you and builds the plan; nothing is installed before you say "aprovo" (approved).
- **AI usage:** three rings next to "online" show how much of Claude, Codex and Antigravity has been used; open them to see what is left and when it renews. Only numbers reach the page, and checking does not spend quota.
- **Atualizar tudo (update everything):** from the app's **Ajuda** (Help) menu or the palette, updates the connected computer and goes back to the previous version by itself if the new one does not start. On a Mac, it also reinstalls the iPad app. Tabs close.
- **Search, Split View and snippets (`🔍` / `◫` / `⚡`):** search the terminal history with `@xterm/addon-search`, split the screen with 2 tabs side by side and send your own quick commands with 1 tap.
- **Safe paste:** pasting text with several lines (or control characters) opens an editor before anything reaches the shell: **Inserir** (insert: goes to the command line, without Enter), **Executar** (run, after you review it), **Salvar como arquivo** (save as a file on the Mac, identical bytes, in `~/termpad-uploads/`) or **Colar direto** (paste directly). It shows the destination (host and tab), lines and bytes, and warns (without blocking) about ESC/control characters, invisible line separators from Notes (`<2028>`) and obviously destructive commands. In full-screen apps (vim, less, agents on the alternate screen), paste stays literal.
- **Zoom:** instant font size (`A-` / `A+`).
- **Smart clickable links:** opens URLs in Safari and rewrites `localhost` / `127.0.0.1` to the Mac's address.
- **Paste an image with ⌘V:** copy a screenshot (marked up or not) or an image from any app and paste it in the terminal. It goes to `~/termpad-uploads/` and its path is typed on the line, without Enter, ready for the AI to read. PNG, JPEG, GIF or WebP, up to 20 MB; if text was copied too, the text wins. Images stay on the Mac until you delete them.
- **F1 to F12 keys:** the iPad keyboard does not have them; in the `⌘` palette, search for "F2", for example.
- **Files both ways (`📎` / `📥`) + cloud drives:** send files from the iPad to `~/termpad-uploads/` or download files from the Mac (`GET /api/download`, with `realpath` validation and secrets blocked), plus `npm run drives:setup` to map drives in `~/termpad-drives/`.
- **Git and diff (`🔀`):** review what the agent changed before you approve it: status of the tab's repository, colored diff (staged or not; tapping a line number opens the editor), **Preparar**/**Tirar** (stage/unstage) per file, commit and push in two taps (never `--force`; no reset/clean button). The commit only goes through if what is staged is what you reviewed, and it runs TermPad's checks (secret, conflict marker, protected file, file over 5 MB, short message); repository hooks and settings that run programs do not run. The same checks work in the terminal: `~/termpad/termpad git:check` (or `npm --prefix ~/termpad run git:check` in a copy from GitHub) in the repository folder.
- **Ports / preview (`🔌`):** see what is running on the Mac (port, program and project folder) and open it on the iPad with one tap. A port that only answers on the Mac itself (`127.0.0.1`, common with Vite) can be opened in two taps: a temporary HTTPS address only inside your Tailscale (`tailscale serve`, never Funnel), which closes with **Fechar** (close), after 8 h, when the program exits or when termpad stops. While open, the port is visible to every device with access to the Mac on your tailnet, **without the termpad token**. If Vite refuses the address, add `.ts.net` to `server.allowedHosts`.
- **Mark the screen (iPad app):** from `🔌`, the site opens inside the app. Tap **Marcar** (mark), circle with your finger or Apple Pencil, write what you want and tap **Enviar** (send): the AI in that tab gets the picture and starts right away. **Revisar** (review) only asks for its opinion. Your drawing is saved until you send it, and each screen you send stays on the computer, under **Telas marcadas** (marked screens), until you decide. If something was left unfinished (a power cut, the AI closed), on your next message **the AI itself reminds you and asks** whether to continue, finish or discard it, and does what you answer. A screen left for 5 days goes away by itself, and `historico.md` keeps one line for each (the last 200). The reminder comes with the alerts (`npm run notify:setup`; if you already used agy, run it again). On Windows, a power cut at the exact moment of saving can still lose the screen.
- **Agents panel (`🤖`):** every tab on the Mac and what the AI is doing in each: **asking for approval** (yellow), **waiting for you** (blue), **finished** (green) or **running** (pulsing gray), with the folder and for how long. The most urgent comes first; the badge on 🤖 counts what needs you ("finished" leaves the badge when you open the tab). A tap opens the tab, including one from a session opened by another device. The panel never approves or types anything: the approval request appears in the tab, as always. Also in the palette (⌘ → "Painel dos agentes"), and each tab's dot in the bar gets the same color. Claude Code and Codex report through hooks (`UserPromptSubmit` marks "running"; turn alerts on again with 🔔 if your installation is old). agy (Antigravity CLI 1.6+) reports through the terminal itself (OSC 7501): termpad sets `AGY_CLI_OSC7501=on` and `AGY_CLI_OSC7501_MESSAGES=brief` in new tabs (if you already set these variables, yours win). Only the kind of state is kept, in the Mac's memory: the AI's text never goes to the panel. A program that prints agy's sequence can change what the panel shows for that tab, and nothing else.
- **Answer in the tab (`💬`):** for agents without termpad integration (e.g. Aider). The panel shows the end of the tab's screen live and buttons for **y, n, 1, 2, 3, ↑, ↓, Esc** and **Enter**. Each tap sends a single key, and Enter is always a separate tap: you see the letter at the prompt before confirming. If the screen changes, the buttons lock until it settles; with no connection, or with an approval card open in the tab, nothing is sent. termpad does not tell you when these agents ask something: you read the question and open the panel. Also in the palette (⌘ → "Responder à pergunta na tela").
- **Themes (`◐`):** 13 dark themes, from OLED to three neon ones (SynthWave '84, Neon and Neon Boate, with letters glowing like a sign). The list shows a color sample and a tap applies it right away, with the terminal in view. Also in the palette (⌘ → "Tema: …").
- **While you were away:** when you come back after 5 minutes or more outside the app, a card shows, per tab, who finished, who is waiting for you and which approval requests expired, with the time. If nothing happened, it does not appear. Tapping a line opens the tab; the card never approves or types anything. The history stays only in the Mac's memory (up to 24 h, without the AI's text) and is lost if the service restarts or the tab closes.
- **Screen on while an AI works:** in the 🤖 panel, the button **Manter a tela ligada enquanto uma IA trabalha** (keep the screen on while an AI works; off at first, only for that device) stops the iPad from locking by itself while a tab is running or asking for approval, with TermPad in front and connected to the Mac. When the AI finishes or waits for you, or after 30 minutes without a tap or key, the iPad locks as usual again. In the browser it needs the HTTPS address; in the native app, a version installed after this feature. With the screen on, the terminal is in view: do not leave the iPad alone in public. If the iPad does not lock even with the AI idle, check whether **Universal Control** (the Mac's mouse and keyboard on the iPad) is on: it keeps the iPad awake, with or without termpad.
- **Command blocks (`📦`, optional):** with `~/termpad/termpad blocks:setup` (or `npm run blocks:setup` in a copy from GitHub), each zsh (or bash 5+ on Linux) command becomes a card with its exit code and duration, and the prompt gets a stripe in the margin (green = worked, red = error, blue = running). Tap a card to go to it on the screen; **Copiar comando** (copy command) and **Copiar saída** (copy output) only copy when you tap. The shell marks commands with OSC 133 and a key that changes with each tab: a file or program that prints a fake marker does not create a card, and no marker runs, types or copies anything by itself. In full-screen apps (vim, Claude Code, Codex) nothing changes. It applies to new tabs; `~/termpad/termpad blocks:remove` (or `npm run blocks:remove`) turns it off.
- **Command palette and workspaces (`⌘`, `Ctrl+Shift+P`, `Cmd+Shift+P` in the native app):** find actions, tabs, snippets and workspaces by typing part of the name (initials work too); arrows choose, Enter runs, Esc closes. Nothing runs without Enter or a tap. **Salvar workspace…** (save workspace) keeps the open tabs (up to 9) with each one's name and current folder, the active tab and the split, in `~/.termpad/workspaces.json` on the Mac (Safari and the native app see the same list). **Abrir workspace** (open workspace) opens new tabs next to the current ones, each in its folder: **no command is stored or run**, and no open tab is closed. A folder outside the files root, protected or deleted opens in the default folder with a warning. Deleting asks for confirmation.
- **Easy setup on the Mac + automatic HTTPS:** guided setup (`npm run setup`) with optional automatic HTTPS through `tailscale serve --https=443`, a `launchd` service + `caffeinate -s` with retries at startup and a QR code in the terminal (`npm run qr`).

## Quick start

> Full step-by-step guide (including the Home Screen icon, the native app with Xcode and Wi-Fi deploy): **[INSTALL.en.md](./INSTALL.en.md)** · PDFs: **[full guide](./docs/termpad-guia-completo.en.pdf)** and **[technical manual](./docs/termpad-manual-tecnico.en.pdf)**

**On the Mac, with the installer** (macOS 13.5 or newer, no Terminal and no administrator password):

1. Download **[TermPad.pkg](https://github.com/Seraphim82/termpad/releases/latest/download/TermPad.pkg)** and open it.
2. The first time, macOS blocks it, because TermPad does not have Apple's paid signature. Go to **System Settings → Privacy & Security**, scroll down to the TermPad message and click **Open Anyway** ([step by step](./INSTALL.en.md)).
3. Answer the questions in the windows and scan the QR with the iPad.

It already includes everything it needs, Node.js too, and speaks English or Portuguese, following the Mac's language. Afterwards, use the `~/termpad/termpad` command (`qr`, `update`, `status`, `uninstall`, `help`).

**On the Mac, in 1 line** (paste it in the Terminal, no sudo needed):

```bash
curl -fsSL https://raw.githubusercontent.com/Seraphim82/termpad/main/install.sh | bash
```

It asks first, downloads the ready-made package (Node.js included), checks its SHA-256, installs it in `~/termpad` and opens the guided setup. Only when there is no package for your Mac, or when `~/termpad` is already a copy from GitHub, it uses the GitHub code, which needs git and Node.js. Prefer to read it before running? Open [install.sh](./install.sh): it is commented and uses no sudo. To work on termpad itself, use the code:

```bash
git clone https://github.com/Seraphim82/termpad.git
cd termpad
npm ci
npm run setup
```

Testing termpad for someone? Follow the **[test script](./docs/ROTEIRO-DE-TESTE.en.md)**.

Scan the **QR code** with the iPad and you are done. The QR carries a **one-time pairing code that lasts 3 minutes** (not the token): if it expires, or to pair another device, run `npm run qr` again. On the Mac, the QR also opens **large and sharp in a browser window** (easier for the camera than the Terminal's text QR); the window clears itself when the code expires. To skip it: `npm run qr -- --no-window` or `TERMPAD_QR_WINDOW=0`.

**First time on the iPad:** when opened in Safari, termpad shows a welcome screen that teaches you to put it on the **Home Screen**. The **Preparar ícone** (set up icon) button creates a new one-time code (3 minutes) and leaves it in the address, so the icon opens already **connected**, with no QR or token. If the icon asks for access, tap **📷 Ler QR Code** (scan QR code) in it and scan the QR from `npm run qr` (the camera opens inside termpad itself; the jsQR reader is served by the Mac, without internet), or tap **Copiar código** (copy code) in Safari and paste it there. The first time you open the icon, it offers **Ativar avisos** (turn on alerts; the iPad asks whether to allow notifications). Each screen appears only once; to see the guide again, open the termpad address in Safari with `/?install=1` at the end.

### Server on Linux

> Step by step from scratch: **[INSTALL-LINUX.en.md](./INSTALL-LINUX.en.md)**

Any Linux with systemd works (tested on Ubuntu 26.04). On the machine, with your own account (never root):

```bash
curl -fsSL https://raw.githubusercontent.com/Seraphim82/termpad/main/install-linux.sh | bash
```

- It downloads a ready-made package, with Node.js included, and checks its SHA-256: it only needs `curl`. This covers 64-bit Linux (x64 or arm64) with glibc 2.35 or newer, such as Ubuntu 22.04. Afterwards, use `~/termpad/termpad` (`qr`, `update`, `status`, `uninstall`, `help`).
- On an older system, or if `~/termpad` is already a copy from GitHub, it builds on the spot and then needs `git`, `python3`, `make` and `g++` (Ubuntu/Debian: `sudo apt install git python3 build-essential`). The installer never uses sudo: it shows the command and stops.
- On that path, without Node.js 23.6+, it offers to download the official one just for your account (`~/.local/share/termpad-node`), checking the SHA-256.
- `~/termpad/termpad service:install` (or `npm run service:install` in a copy from GitHub) creates a systemd service **for your account** (`~/.config/systemd/user/termpad.service`) that starts with the machine. `status`, `service:uninstall`, `update`, `token:rotate` and `uninstall` work as on the Mac.
- Tailscale HTTPS and opening ports with `🔌` need permission once: `sudo tailscale set --operator=$USER`. This gives your account control of Tailscale on that machine.
- Command blocks (`📦`) work in zsh and bash 5+. In bash, a command repeated right after itself or starting with a space does not go to the history (`HISTCONTROL=ignoreboth`, Ubuntu's default) and the card appears without its text.
- Mac only: `caffeinate` (termpad does not keep Linux awake), installing the iPad app (`ios:deploy`) and the QR code window (on Linux it appears in the terminal).

### Windows server

> Step by step from scratch: **[INSTALL-WINDOWS.en.md](./INSTALL-WINDOWS.en.md)**

64-bit Windows 10 or 11 (x64; tested on Windows 11). In a regular PowerShell, without administrator:

```powershell
irm https://raw.githubusercontent.com/Seraphim82/termpad/main/install-windows.ps1 | iex
```

- It downloads a ready-made package with Node.js included, checks its SHA-256 and installs it in `%LOCALAPPDATA%\TermPad`. It does not change the antivirus, the firewall or the PowerShell execution policy.
- termpad starts when you **sign in to your Windows account**, and comes back by itself if it goes down.
- Tabs open in PowerShell, with command blocks (`📦`) already on.
- It does not work on Windows on ARM yet.

## Commands

Installed from the package? Replace `npm run` with `~/termpad/termpad` (for example, `~/termpad/termpad qr`; `npm start` becomes `~/termpad/termpad start`). `check` is only for the copy from GitHub, and `ios:deploy` only works on a Mac with Xcode.

| Command | Description |
|---|---|
| `npm run setup` | Guided setup (Node, Tailscale, drives, `launchd` on Mac or `systemd` on Linux, and QR code) |
| `npm start` | Starts the server in the current terminal and shows links + QR code |
| `npm run qr` | Shows a new pairing QR code (one use, lasts 3 minutes) in the Terminal and, on a Mac, in a large browser window (`-- --no-window` to skip it) |
| `npm run token:rotate` | Creates a new token (`0600`), restarts the service and shows the new QR code |
| `npm run notify:setup` | Turns on Claude Code and Codex alerts on the iPad (hooks + push through ntfy) and sends a test |
| `npm run notify:test` | Sends a test push through the ntfy app (with the Home Screen icon, the test arrives when you turn alerts on) |
| `npm run notify:remove` | Turns alerts off: removes termpad's hooks from Claude Code and Codex and deletes the ntfy channel |
| `npm run agents:setup` | Teaches Claude Code, Codex and agy to use TermPad's commit check (global instructions; shows the text and asks first) |
| `npm run agents:remove` | Removes those instructions from the three agents; the rest of your files stays the same |
| `npm run blocks:setup` | Turns on command blocks: adds a marked block at the end of `~/.zshrc` (or `$ZDOTDIR/.zshrc`) or `~/.bashrc` (Linux with bash), active only inside termpad; shows the text and asks first, with a backup |
| `npm run blocks:remove` | Removes that block; the rest of `.zshrc` or `.bashrc` stays the same |
| `npm run codex:setup` | Makes `codex` in termpad tabs send approval requests to the right tab and ask you (marked block in `~/.zshrc` or `~/.bashrc`; with a backup). `npm run codex:remove` removes it |
| `npm run drives:setup` | Links iCloud Drive, Google Drive, OneDrive and Dropbox in `~/termpad-drives/` (on Linux, detects `~/Dropbox`) |
| `npm run service:install` | Installs and starts the background service (`launchd` + `caffeinate -s` on Mac; your account's `systemd` on Linux) |
| `npm run service:status` | Shows the service status and the Tailscale address |
| `npm run service:uninstall` | Stops and removes the background service |
| `npm run uninstall:all` | Uninstalls everything so you can start over: service, termpad's Tailscale HTTPS, Claude Code and Codex alerts, agent instructions, command blocks and Codex setting in `.zshrc`/`.bashrc`, and `~/.termpad` (your files in `~/termpad-uploads` stay) |
| `npm run ios:deploy` | Mac only (with Xcode): builds and installs the native app on the iPad over Wi-Fi or cable and says how long it is valid. Close to the expiry it asks for a new signature; `-- --renovar` asks before that. If the iPad does not open the app, trust the developer in Settings → General → VPN & Device Management |
| `npm run check` | Runs `tsc --noEmit`, the syntax of every `.js` in `public/` and the whole test suite |

## Configuration (environment variables)

| Variable | Default | Description |
|---|---|---|
| `TERMPAD_PORT` | `7681` | HTTP/WebSocket port |
| `TERMPAD_HOST` | Tailscale IP or `127.0.0.1` | Listening address, safe by default. Only use `0.0.0.0` on a trusted network |
| `TERMPAD_ALLOWED_HOSTS` | *(empty)* | Extra host names accepted in the `Host` header, separated by commas (anti-DNS rebinding) |
| `TERMPAD_CWD` | `$HOME` | Starting folder for sessions |
| `TERMPAD_SHELL` | `$SHELL` | Shell to use |
| `TERMPAD_SESSION_TTL_MIN` | `1440` (24 h) | Minutes a session without a connected client survives, counted from the last activity (it does not expire while Claude is working) |
| `TERMPAD_UPLOAD_DIR` | `~/termpad-uploads` | Where files sent with the `📎` button go |
| `TERMPAD_FILES_DIR` | `$HOME` | Root of the file browser/editor (`🗂`); `off` turns it off. Previous versions stay in `~/.termpad/backups` (20 per file, 7 days) |
| `TERMPAD_KEEP_AWAKE` | `1` | `0` turns off `caffeinate -s` in the `launchd` service |
| `TERMPAD_TOKEN` | generated | Optional fixed token (by default saved in `~/.termpad/token` with `0600`) |
| `TERMPAD_NTFY_URL` | `https://ntfy.sh` | Your own ntfy server for alerts (HTTPS; HTTP only on a local/Tailscale address) |
| `TERMPAD_LANG` | system language | Installer and command language: `en` or `pt` |

## Claude Code (and Codex) alerts on the iPad

When Claude Code, Codex or agy **finishes a task**, **asks for approval** or **is waiting for you** in a termpad tab:

- **with termpad open on the iPad**, an alert with the tab's name appears at the top;
- **approval request**: the iPad shows what is being approved (the tool and the command or file) with **Permitir uma vez** (allow once), **Negar** (deny) and **Abrir aba** (open tab). The question also appears in the terminal at the same time: answer wherever is easier (answering in the terminal closes the request on the iPad). The iPad accepts the answer for up to **90 s**; after that nothing is approved, the panel goes away and the alert comes back with the keys **1 · Sim / Esc** (Claude) or **y · Sim / Esc** (Codex), which answer in the terminal ("Sim" means yes). Each decision counts once, only for that request. There is no "always allow" button: you choose that in the terminal itself;
- **with the iPad locked or the app closed**, a notification arrives. To turn it on, tap **🔕** in the toolbar:

| How you open termpad | What 🔕 does |
|---|---|
| **From the Home Screen icon** (Safari › Share › Add to Home Screen), with HTTPS | **Web Push**: the iPad asks to allow notifications, and that is it. **No extra app.** The server talks directly to Apple's push service and the message is encrypted end to end |
| **Native app** (Xcode / `npm run ios:deploy`) | Shows what is on for that computer, **TP Avisos** and **ntfy**, with **Testar** (test) and **Desligar** (turn off) for each. On the first connection to each server, offers **Usar TP Avisos** (recommended, no extra app), **Usar app ntfy**, or **Agora não** (not now) |
| **Regular Safari** | Takes you to the **TP Avisos** screen, with a one-time link (3 minutes) |

**TP Avisos:** a white Home Screen icon, one for all your computers, that receives the alerts and never opens the terminal. In the app, open **Configurar servidor** (`⌘,`), tap **Configurar avisos no Safari** and follow the steps. HTTPS is required. Then tap **🔔** and **Confirmar TP Avisos**: a test alert arrives and the app asks whether it reached this iPad. Once you say yes, this iPad shows each alert only once; if the icon is turned off, the app goes back to alerting on its own. With both TP Avisos and ntfy on, each alert arrives twice. Without either path, the native app cannot guarantee alerts while the iPad is locked. If you already use termpad from the older Home Screen icon, it keeps receiving alerts.

The first time, termpad asks whether it may turn on alerts in Claude Code on this Mac or Linux server (four hooks, `Stop`, `Notification`, `PermissionRequest` and `UserPromptSubmit`, in `~/.claude/settings.json`, with a backup and without touching your other hooks; `PermissionRequest` shows the request on the iPad and only approves or denies if you tap, with a 100 s limit; it works alongside apps such as NotchNook). If Codex is on the machine (`~/.codex` or `CODEX_HOME`), it also turns on three hooks there (`PermissionRequest`, `Stop` and `UserPromptSubmit`, in `~/.codex/hooks.json`, with a backup). `UserPromptSubmit` is only for the agents panel 🤖 (it shows "running"): it never sends a push and does not read your prompt. **Codex needs one more step, only once:** for safety it does not run a new hook without your approval. When it opens, it shows *"Hooks need review"*: choose **Trust all and continue** (or review them in `/hooks`). termpad never approves this for you. From the Home Screen icon, tapping **🔔** again turns alerts off. In the native app, tap **🔔** and then **Desligar TP Avisos** or **Desligar ntfy** ("turn off"). After turning them on, tabs that were already open must be closed and opened again.

It also works from the Mac or Linux terminal: `~/termpad/termpad notify:setup` (or `npm run notify:setup` in a copy from GitHub), `notify:test` and `notify:remove`.

Privacy and security:

- the push carries **only fixed texts**, in Portuguese ("Terminou a tarefa.", "Precisa da sua aprovação.", "Está esperando você."). Nothing the AI wrote, no command, path, project name or tab name leaves the Mac. The title only carries the system and the AI ("Mac · Claude", "Linux · Codex"), so you know where it came from; the computer name is not sent;
- Web Push: VAPID keys in `~/.termpad/vapid.json` and subscriptions in `~/.termpad/push-subscriptions.json` (`0600`); the Mac only sends to known push services (Apple, Google, Mozilla, Microsoft) and the message is encrypted (RFC 8291/8292; the implementation matches the RFC's official example byte for byte);
- the ntfy channel is a random name (`termpad-xxxx-xxxx-xxxx-xxxx`) in `~/.termpad/ntfy-topic` (`0600`), never written to a log;
- the 🔔 routes (`/api/push/*`) require the main token; the shells' alert key does not work for them;
- the command or file in an approval request goes **only to the app**, through the authenticated channel: never to push or logs. Control and invisible characters (ESC, bidi, zero width) appear as symbols, so they cannot hide part of the command;
- the hook uses its own key (`TERMPAD_NOTIFY_KEY`, new each time the server starts) that **only** works for `POST /api/notify` and `POST /api/approval`: it does not open the terminal or other routes, and it decides nothing (the decision only comes from the iPad, through the WebSocket with the main token). The main token stays out of the shells;
- the hook only acts inside a termpad shell; Claude in the Mac's Terminal is not affected. Alerts never block the AI (2 s limit). The approval hook waits up to 90 s **only** when an iPad has the tab open or push is on; with nobody to see it, it answers right away. It only writes the decision; with no decision it writes nothing, which Claude and Codex read as "no decision", and the normal question appears in the terminal;
- "finished" only becomes a push when no device has the tab open; approval and waiting always become a push. There is an anti-spam limit: the same alert from the same tab at most every 10 s, except approval requests, which only have 1.5 s (approve one command and another soon follows: both arrive).
- agy (Antigravity) already alerts on its own when it finishes or waits for an answer (through the terminal, OSC 7501, with no hook needed: turning on **🔔** on the iPad is enough); its **approval card** depends on the hook installed by `~/termpad/termpad notify:setup` (or `npm run notify:setup` in a copy from GitHub; the 🔔 in the app installs the Claude Code and Codex hooks): its request opens the same card on the iPad, and your answer types the right key at the question already in the terminal (without the hook, a permission prompt only triggers the "agy está esperando você" alert).

## Security

- **QR code without a permanent secret:** the QR carries a **one-time pairing code that lasts 3 minutes** (`#p=`), exchanged for the token at `POST /api/pair`. A screenshot or photo of the QR is useless later. Only the code's SHA-256 hash is stored on disk (`~/.termpad/pairing.json`, `0600`); creating another one invalidates the previous one; wrong attempts count towards the same brute-force limit and do not delete the right code. The native app accepts both formats (`#p=` and the old `#t=`).

- **192-bit token** saved in `~/.termpad/token` (`0600`), checked with a constant-time comparison (`SHA-256` + `timingSafeEqual`), never written to logs in daemon mode.
- **Brute-force protection:** rate limit on `/auth`, `/api/*` and `/ws` (`429 Too Many Requests` after 20 `401` failures/min per IP).
- **HTTP and upload hardening:** closed list of static files (zero path traversal), `CSP`, `X-Frame-Options: DENY`, `nosniff`, `no-referrer`, `no-store`, limit on simultaneous sessions (`503`), atomic uploads (`flag: "wx"`, `0600`, max. 20 MB).
- **A marker in the output never becomes an action:** command blocks only accept OSC 133 with the tab's key (new for each session, sent to the app through the authenticated channel and removed from the programs' environment by zsh itself). The marker only draws the card; copying and scrolling to the command need a tap.
- **A workspace never runs anything:** the file has no command field; restoring only creates shells. Each new tab's folder (`cwd` in `/ws`) is checked on the Mac with the same rule as the file browser (inside the root, `realpath` against `..` and symlinks, protected items excluded) and only applies to a new session. An unreadable workspaces file is not overwritten.
- **Paste never runs by itself:** pasted text with a line break only reaches the shell through a button in the editor; *bracketed paste* markers hidden in the text (`ESC[201~`, a trick to escape the block and run commands) are removed; a disconnected tab never receives half of it.
- **Network and HTTPS:** by default, the server only listens on the **Tailscale** IP (WireGuard encryption) or on `127.0.0.1`, never on `0.0.0.0` without an explicit option (`TERMPAD_HOST=0.0.0.0`). For HTTPS/WSS with a valid certificate on your tailnet, use `tailscale serve --https=443 http://127.0.0.1:7681`. If you suspect the token leaked, run `npm run token:rotate`.

- **Audit and policy:** the full security report is in [`docs/RELATORIO-SEGURANCA.md`](./docs/RELATORIO-SEGURANCA.md) (method, fixed findings with tests, and recommendations). To report a vulnerability, see [`SECURITY.md`](./SECURITY.md). Every PR runs CodeQL and `npm audit`.

## Project structure

```text
src/
  auth.ts         creates and checks the token in constant time
  blocks-setup.ts turns command blocks on/off in .zshrc or .bashrc (blocks:setup)
  codex-setup.ts  turns the Codex setting on/off in the tabs (codex:setup)
  config.ts       typed reading of environment variables
  drives.ts       finds and links cloud drives (~/termpad-drives)
  ios-deploy.ts   builds and installs the native app on the iPad over USB/Wi-Fi
  launchd.ts      creates the LaunchAgent (.plist) with caffeinate
  main.ts         entry point, with bind retries at startup
  pair.ts         CLI that shows links and the QR code (npm run qr)
  qr-window.ts    large QR in a browser window (only the one-time code; deleted when it expires)
  protocol.ts     validation of the WebSocket JSON protocol
  pty.ts          real pseudo-terminal through node-pty
  qr.ts           network addresses and QR code drawing in the terminal
  server.ts       HTTP + WebSocket + REST + rate limiter + headers
  session-cwd.ts  starting folder of a new tab (workspaces), always inside the root
  service.ts      CLI that manages the background service (launchd on Mac, systemd on Linux)
  sessions.ts     persistent PTY sessions and scrollback
  setup.ts        interactive guided setup (npm run setup)
  static.ts       closed allowlist of served files
  uploads.ts      sanitizes and atomically writes uploads from the iPad
  workspaces.ts   workspaces saved on the Mac (validation, limits, atomic swap)
public/           web client (xterm.js, tabs, themes, PT-BR keys, upload, safe paste in paste.js, blocks in blocks.js, palette in palette.js, workspaces in workspaces.js)
shell/            termpad-blocks.zsh, termpad-blocks.bash and termpad-codex.sh (OSC 133 blocks and Codex setting)
ios/              native iPadOS app in SwiftUI + WKWebView + Keychain + QR scanner
test/             automated suite (unit, security, E2E and Swift logic)
```

TypeScript runs directly on **Node 23.6+** (zero-build).

## License

[MIT](./LICENSE)

Apple, macOS, Linux, Windows and the other names and logos are trademarks of their respective owners; TermPad is not affiliated with them.
System icons: [Boxicons](https://github.com/box-icons/boxicons) and [Ant Design Icons](https://github.com/ant-design/ant-design-icons), both under the MIT license ([full texts](./docs/ICONES-SISTEMAS-LICENCAS.md)).
