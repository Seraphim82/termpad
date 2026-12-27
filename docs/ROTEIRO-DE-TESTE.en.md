# termpad test script

[Português](./ROTEIRO-DE-TESTE.md) · **English**

Thank you for testing! This script takes about **20 minutes**. You do not need to know how to program: just follow the steps and write down what happened. There is a report template at the end.

> **Language:** the installer speaks English and Portuguese, but the iPad app is still in Portuguese only. Buttons and messages are quoted here in Portuguese, with the meaning next to them.

**What you need:**
- a **Mac** (macOS 13.5 or newer), plugged in;
- an **iPad** (or iPhone);
- a free **Tailscale** account (create it during step 2);
- optional: **Claude Code** installed on the Mac, to test the alerts.

> **Time** Part 1 and Part 2. We want to know how long it takes for someone who has never seen termpad.

> **Privacy in screenshots:** before taking a screenshot of the Terminal, type `clear` and press Enter. **Never** send a screenshot of the QR code or of lines with "token". If a screenshot with the QR leaks, run `npm run token:rotate` on the Mac.

---

## Part 1 — Install on the Mac (⏱️ write down the time)

There are two ways. Choose one and write in the report which one you used.

**With the installer:** download [TermPad.pkg](https://github.com/Seraphim82/termpad/releases/latest/download/TermPad.pkg), open it and answer the questions in the windows. The first time macOS blocks it: go to **System Settings → Privacy & Security** and click **Open Anyway**. With this one, swap `npm run` for `~/termpad/termpad` in the commands below (for example, `~/termpad/termpad qr`).

**With the Terminal:**

1. Open the **Terminal** (Cmd + Space, type `Terminal`, Enter).
2. Paste this command and press Enter:
   ```bash
   curl -fsSL https://raw.githubusercontent.com/Seraphim82/termpad/main/install.sh | bash
   ```
3. Follow the questions. When in doubt, press **Enter**: the answer already selected is the recommended one.
   - If it asks for Apple's tools: finish the window that opened and paste the command again.
   - If Homebrew is missing: install it from the site it shows and paste the command again.
   - **Tailscale:** install it, log in and leave it connected. At the **HTTPS** step, answer **Yes**. If a link appears, open it and approve.
   - **Important:** in the Tailscale icon (the Mac's top bar) → **Settings** → check **Launch at login**. Without this, Tailscale stays off after the Mac restarts and the iPad does not connect.
   - **Claude Code alerts:** answer **Yes**, if you have Claude Code.
   - **Automatic service:** answer **Yes**.
4. At the end a **QR code** appears in the Terminal and, in a **browser window**, the same QR **large and sharp** (point the camera at that one, it is easier). It lasts **3 minutes** and works for **one device only**. If you take too long, run `npm run qr` inside the `~/termpad` folder to get a new one.

✅ **It worked if:** the installer said the service is installed and running, and the QR code appeared.

---

## Part 2 — First use on the iPad (⏱️ write down the time)

1. Install the **Tailscale** app on the iPad (App Store), log in with the **same account** as the Mac and leave it on. Tip: in the app, turn on **On Demand** so it reconnects by itself.
2. Open the **Camera** and point it at the Mac's QR. Tap the yellow link: it opens in **Safari**.
3. **"Bem-vindo ao termpad! 👋"** (welcome to termpad) should appear. Tap **Preparar ícone** (set up icon).
4. Tap **Share** (square with an ↑ arrow) → **Add to Home Screen** → **Add**.
5. Open the **termpad** icon on the Home Screen (within 3 minutes).
   - It should go **straight in**, without asking for anything.
   - If it asks for access: run `npm run qr` on the Mac and tap **📷 Ler QR Code do Mac** (scan the Mac's QR code) in the icon.
6. **"Tudo pronto! ✅"** (all set) should appear. Tap **Ativar avisos** (turn on alerts) and allow notifications. A **test notification** arrives.

✅ **It worked if:** you see the Mac's terminal in the icon and got the test notification.

---

## Part 3 — Use it (mark ✅ or ❌)

| # | Test | Result |
|---|---|---|
| 1 | Type `ls` and Enter: the list of files on the Mac appears | |
| 2 | Tap **+**: a new tab opens; switch between the tabs | |
| 3 | The bottom buttons **esc**, **tab**, **^C**, **↑ ↓ ← →** work | |
| 4 | **A+ / A-** change the text size; **◐** opens the list of themes; tapping one applies it right away | |
| 5 | **📎**: send a photo from the iPad; it appears in `~/termpad-uploads` on the Mac | |
| 6 | **📥**: download a file from the Mac (e.g. `~/Desktop/some-file.pdf`) | |
| 7 | Close the icon and open it again: it comes back connected, with the same tabs | |
| 8 | Turn off the iPad's Wi-Fi (use 4G/5G, if you have it): it keeps working | |
| 9 | Restart the Mac, **log in with the password** and wait 2 minutes: the iPad reconnects by itself. If it does not in ~30 s, termpad shows what to check (almost always Tailscale turned off) | |
| 10 | (Claude Code) Run `claude` in a tab, ask for something simple and **lock the iPad**: "Claude terminou uma tarefa" (Claude finished a task) arrives | |
| 11 | (Claude Code) Ask for something that needs approval: the iPad shows the command with **Permitir uma vez / Negar / Abrir aba** (allow once / deny / open tab); **Permitir** lets Claude go on, **Negar** makes it stop that step | |
| 11b | Ask for another approval and **touch nothing** for 90 s: nothing is approved, the panel goes away and the alert comes back with **1 · Sim / Esc** (yes / Esc); moving the mouse does not hide it | |
| 11d | Ask for another approval and answer **in the terminal**: the iPad's panel goes away by itself | |
| 11c | (Codex, if you have it) Repeat 11: same buttons, and the decision counts in Codex | |
| 12 | Copy a screenshot on the iPad and press **⌘V** in the terminal: the image's path appears on the line, without running anything | |
| 13 | (Claude Code) Tap **🤖** while Claude works: its tab shows up as running and, at the end, as finished | |
| 14 | In a tab inside a Git repository with changes, tap **🔀**: the changed files and the diff appear | |

---

## Part 4 — Security tests (quick)

| # | Test | Expected | Result |
|---|---|---|---|
| S1 | Scan the **same QR** again, on a device that is not connected yet | "já foi usado ou expirou" (already used or expired) | |
| S2 | Create a QR (`npm run qr`), wait **4 minutes** and scan it | "já foi usado ou expirou" (already used or expired) | |
| S3 | On a phone **outside** Tailscale, try to open termpad's address | it does not open | |
| S4 | In termpad, download `~/.ssh/config` with **📥** | "caminho bloqueado por segurança" (path blocked for security), shown for 3 seconds | |
| S5 | On the iPad, open Safari in a **private tab** (tabs button → **Private**) and go to termpad's address: since the private tab does not keep the access, the access screen appears. Paste this made-up code `AAAAAAAAAAAAAAAAAAAAAA` (22 letters A) and tap **Conectar** (connect); repeat until the message changes (about 10 times). Then close the private tab and **wait 1 minute** before using termpad again | first "Código recusado: já foi usado ou passou dos 3 minutos" (code refused: already used or older than 3 minutes); then "Muitas tentativas erradas. Espere 1 minuto" (too many wrong attempts, wait 1 minute) | |

---

## Part 5 — Uninstall (optional, to test again from scratch)

On the Mac (with the installer, use `~/termpad/termpad uninstall`):
```bash
cd ~/termpad && npm run uninstall:all
```
It shows what it will remove and asks first. The files you sent (`~/termpad-uploads`) stay. On the iPad, hold the icon → **Remove App**. To delete the project folder too, use the command it shows at the end.

---

## Report template

Copy it, fill it in and send it:

```
Mac: (model and macOS version)        iPad: (model and iPadOS version)
Installed with: installer / Terminal
Part 1 time (Mac): __ min             Part 2 time (iPad): __ min
Did the icon go straight in, step 2.5?  yes / no (needed 📷 Ler QR Code)
Did the test notification arrive?     yes / no

Part 3: numbers that got ❌ and what happened:
Part 4: numbers that differed from what was expected:

Where did you get stuck or unsure (the most important part!):
Any message you did not understand? Copy the text:
From 0 to 10, how easy was it to install:
```
