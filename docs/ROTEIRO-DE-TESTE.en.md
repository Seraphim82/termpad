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
   - Only when there is no ready-made package, it may ask for Apple's tools: finish the window that opened and paste the command again.
   - If Homebrew is missing: install it from the site it shows and paste the command again.
   - **Tailscale:** install it, log in and leave it connected. At the **HTTPS** step, answer **Yes**. If a link appears, open it and approve.
   - **Important:** in the Tailscale icon (the Mac's top bar) → **Settings** → check **Launch at login**. Without this, Tailscale stays off after the Mac restarts and the iPad does not connect.
   - **Claude Code alerts:** answer **Yes**, if you have Claude Code.
   - **Automatic service:** answer **Yes**.
4. At the end a **QR code** appears in the Terminal and, in a **browser window**, the same QR **large and sharp** (point the camera at that one, it is easier). It lasts **3 minutes** and works for **one device only**. If you take too long, run `~/termpad/termpad qr` to get a new one.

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
| 10 | (Claude Code) Run `claude` in a tab, ask for something simple and **lock the iPad**: "Mac · Claude" with "Terminou a tarefa" (finished the task) arrives | |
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

## Part 6 — Test the iPad with a Linux server (native app)

This part checks that everything that already works on a Mac also works when the termpad server runs on **Linux** (such as a virtual machine or PC running Ubuntu), using the **native iPad app**.

**Before you start:**
- the commands below are for Linux installed from the ready-made package, which has no `npm`. If `~/termpad` is a copy from GitHub, use `npm run` inside the folder (e.g. `npm run qr`);
- termpad is already installed and running on Linux, connected to the same **Tailscale** account (the private network linking your devices) as the iPad;
- the native termpad app is installed on the iPad (for step 12, also keep your Mac saved in the app's server list);
- for the blocks and agents steps, first run `~/termpad/termpad blocks:setup` on Linux (to test command blocks) and have an AI agent installed and set up (for example, Claude Code with `~/termpad/termpad notify:setup` and `~/termpad/termpad agents:setup`, or Codex with `~/termpad/termpad codex:setup`).

Follow one step at a time and check that the result matches.

1. **Pair with the QR code**
   - **Do:** On Linux, run `~/termpad/termpad qr`. In the native termpad app on the iPad, press **⌘,** (Command + comma) to open the server list — if no server is saved yet, this screen is already open. Tap **Escanear QR Code do Mac ou servidor** (scan QR code), point the camera at the Linux QR code, and tap **Conectar** (connect) on the address confirmation prompt.
   - **Should happen:** The Linux server appears under **Servidores salvos (Keychain)** (the iPad's secure storage), the screen closes, and the Linux terminal opens connected (green dot at the top). The terminal screen's texts say "servidor" (server) instead of "Mac".

2. **Tabs**
   - **Do:** Tap **+** in the top-right corner (or press **⌘T**) to open a new tab; type `pwd` and press Enter. Then tap the first tab and switch back to the new one.
   - **Should happen:** The new tab uses the name of the Linux command program (shell) — for example, **bash 1** and **bash 2** (or **zsh 1** and **zsh 2** if Linux uses zsh). Each tab keeps its own screen when you switch between them.

3. **Command blocks (`📦`)**
   - **Do:** In a tab opened after running `~/termpad/termpad blocks:setup` on Linux, run one command that succeeds (`echo hi`) and one that fails (`false`). Tap **📦** in the bottom bar and then tap `echo hi` in the list.
   - **Should happen:** The **Blocos de comando** (command blocks) panel lists each command (newest on top) with its result (`✓ 0` for the one that worked and `✗ 1` for the one that failed) and duration. Tapping a command jumps the terminal straight to it. (If blocks are turned off, the panel tells you to run `~/termpad/termpad blocks:setup` and open a new tab.)

4. **Files (`🗂`)**
   - **Do:** Tap **🗂** in the bottom bar, open a folder, and tap a test text file. Change one word, tap **Salvar** (save), check the message, then tap **Desfazer último salvar** (undo last save) and **Voltar à pasta** (back to folder).
   - **Should happen:** The Linux folders and files show up normally; **Salvar** writes the change on Linux and **Desfazer último salvar** restores the file's previous content.

5. **Git (`🔀`)**
   - **Do:** In a tab inside a folder tracked by Git (a repository) that has at least one modified file, tap **🔀** in the bottom bar. Tap a listed file to see the line-by-line comparison (the *diff*, showing what was removed and added). Optional: tap **Preparar** (stage), type a message in **Mensagem do commit** (commit message), and tap **Commit**.
   - **Should happen:** The **Git** panel lists the changed files and shows the removed and added lines when you tap a file. **Preparar** and **Commit** work on the Linux repository (the built-in safety check blocks secrets, merge conflicts, or protected files).

6. **Ports (`🔌`)**
   - **Do:** In a Linux tab, start a simple local-only web server — for example `python3 -m http.server 8000 --bind 127.0.0.1` — and tap **🔌** in the bottom bar. On the `8000` row, tap **Liberar no Tailscale** (share on Tailscale), read the notice, and tap **Confirmar** (confirm) within 5 seconds. Then tap **Abrir** (open), and when done tap **Fechar** (close).
   - **Should happen:** Port `8000` shows up as local-only (`só neste servidor` — only on this server). After confirming, Tailscale shares a private address only for your own devices (for up to 8 hours, never on the public internet), **Abrir** opens the page on the iPad, and **Fechar** turns sharing off. (If Linux has not yet allowed your account to control Tailscale, a message tells you to run `sudo tailscale set --operator=$USER` once on Linux.)

7. **Agents panel (`🤖`)**
   - **Do:** Open an AI agent in a Linux tab (e.g. `claude` or `codex`), ask it for a short task, and tap **🤖** in the bottom bar while it is working and again after it finishes. Tap the tab's row inside the panel.
   - **Should happen:** The **Agentes** (agents) panel shows the tab with the agent's name, its state (**Rodando** / running, **Pedindo aprovação** / asking for approval, **Esperando você** / waiting for you, or **Terminou** / finished), and how long ago it changed; when it needs you, a badge number appears on **🤖**. Tapping the row jumps straight to that tab.

8. **Approval card with mini-diff**
   - **Do:** With the agent running on Linux (e.g. Claude Code with `~/termpad/termpad notify:setup` done), ask it to edit one line of a test file (something that asks for approval). Look at the card that pops up and try **Permitir uma vez** (allow once); on another request, try **Negar** (deny) or **Abrir aba** (open tab).
   - **Should happen:** The approval card shows the request along with a **mini-diff** (the exact lines that will be removed and added before you accept) and the buttons **Permitir uma vez**, **Negar**, and **Abrir aba**. **Permitir uma vez** lets the agent apply the change; **Negar** stops that step.

9. **Paste an image with ⌘V**
   - **Do:** Copy a photo or screenshot on the iPad, return to the termpad terminal (at the command line or inside the agent), and press **⌘V**.
   - **Should happen:** termpad uploads the image to `~/termpad-uploads` on Linux (named `colado-...`), shows `salvo: ...` (saved), and inserts the full file path into the terminal line **without pressing Enter** (nothing runs by itself).

10. **Keep the screen awake**
    - **Do:** Tap **🤖** in the bottom bar and check **Manter a tela ligada enquanto uma IA trabalha** (keep screen awake while an AI is working). While an AI is running (or asking for approval), leave the iPad untouched past its usual auto-lock time. Then let the AI finish and check the line below the checkbox.
    - **Should happen:** While the AI is working, the line says **Tela ligada agora. Volta ao normal após 30 min sem toque.** (screen awake now; back to normal after 30 min untouched) and the iPad stays awake. Once no AI is running, it changes to **Nenhuma IA rodando: bloqueio normal.** (no AI running: normal auto-lock) and the iPad locks normally again.

11. **Alert while the iPad is locked**
    - **Do:** Make sure alerts are turned on with the bell button (**🔔** at the top; if it shows **🔕**, tap it and allow notifications). Ask the agent for a short task in a Linux tab and **lock the iPad** right away.
    - **Should happen:** When the agent finishes or asks for approval, the notification arrives on the locked iPad screen.

12. **Switch to the Mac and back to Linux**
    - **Do:** Press **⌘,** to open **Servidores salvos (Keychain)**, tap your **Mac** server, and verify the Mac's terminal loads. Then press **⌘,** again and tap your **Linux** server.
    - **Should happen:** The app switches to the Mac and back to Linux without asking for a QR code or token again; each server keeps its own tabs and its own token saved separately in the Keychain.

13. **Copy with the trackpad (in a plain shell and with an agent open)**
    - **Do:**
      - **In a plain shell (regular command line, no agent open):** run `echo teste-shell-linux`, drag with the trackpad across the text to select it (releasing the button already copies it; you can also press **⌘C**), and paste into the iPad's Notes app or another tab with **⌘V**.
      - **With an agent open (e.g. Claude Code, Codex, or agy):** open the agent in a Linux tab, drag with the trackpad over part of its reply to select and copy it, and paste into the Notes app or another tab with **⌘V**.
    - **Should happen:**
      - In the plain shell, a brief **copiado** (copied) notice appears and the pasted text in Notes or the other tab matches exactly what you selected.
      - With an agent open (when the program itself captures the mouse and asks the terminal to copy via an internal command called OSC 52), a brief **copiado pelo programa da aba** (copied by the tab's program) notice appears and the text pastes into Notes or the other tab. If an agent on Linux does not trigger copy when dragging, note which agent it was.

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
