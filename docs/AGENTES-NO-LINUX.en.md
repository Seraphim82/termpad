# Install and connect AI agents on Linux (without a browser)

[Português](./AGENTES-NO-LINUX.md) · **English**

This guide shows, one step at a time, how to install and sign in to **Claude Code**, **Codex** and **agy** on a **headless Linux** machine (for example, an Ubuntu virtual machine accessed over the terminal), using a regular account **without `sudo`**, and then connect them to termpad.

> **Language:** the iPad app is still in Portuguese only, so this guide quotes its buttons and states by their Portuguese name, with the English meaning next to it.
>
> **termpad commands:** if you installed termpad from the ready-made Linux package (where `npm` does not exist), commands use `~/termpad/termpad ...`. If you installed from GitHub source (with `npm`), you can use `npm run ...` inside `~/termpad`.
>
> **Account PATH:** the installers below put programs in `~/.local/bin`. If Linux says `command not found` after installing, run `export PATH="$HOME/.local/bin:$PATH"` in the current tab and add that line to the end of `~/.bashrc` (or `~/.zshrc`).

---

## Part 1 — Claude Code

Official documentation checked on 2026-12-27:
- Setup: <https://code.claude.com/docs/en/setup>
- Authentication: <https://code.claude.com/docs/en/authentication>

1. **Install without `sudo`**
   - **Do:** In the Linux terminal, run:
     ```bash
     curl -fsSL https://claude.ai/install.sh | bash
     ```
     Then close and open a new tab (or reload the shell) and run `claude --version`.
   - **Should happen:** The installer puts `claude` in your account (without asking for an administrator password) and `claude --version` shows the version number.

2. **Sign in without a browser**
   - **Do:** Pick one of the options below:
     - **Option A (link on another device):** run `claude` on the Linux machine. Copy the link shown in the terminal, open it in the browser on your Mac or iPad, sign in to your Claude account and paste the verification code back into the Linux terminal.
     - **Option B (token created on a computer with a browser):** on a Mac (where Claude Code can open the browser), run `claude setup-token`, finish signing in in the browser and copy the generated token. On Linux, export `CLAUDE_CODE_OAUTH_TOKEN` (in `~/.bashrc` or `~/.zshrc`, with permission `600`).
     - **Option C (Anthropic API key):** if you use pay-as-you-go billing in the Console, export `ANTHROPIC_API_KEY` on Linux.
   - **Should happen:** Opening `claude` in any folder enters ready to chat, without asking you to sign in again. *(Option A verified on Ubuntu 26.04 on 2026-12-27: the login is stored in `~/.claude/.credentials.json` and works outside SSH as well.)*

---

## Part 2 — Codex (OpenAI)

Official documentation checked on 2026-12-27:
- CLI: <https://developers.openai.com/codex/cli>
- Authentication: <https://developers.openai.com/codex/auth>
- Hooks: <https://developers.openai.com/codex/hooks>

1. **Install without `sudo`**
   - **Do:** In the Linux terminal, run the standalone installer (which does not depend on `npm`):
     ```bash
     curl -fsSL https://chatgpt.com/codex/install.sh | sh
     ```
     *(Verified on Ubuntu 26.04 on 2026-12-27: the binary goes into `~/.local/bin` and the installer adds the PATH to `~/.bashrc`. If your machine has Node and `npm` in your account, the official alternative is `npm install -g @openai/codex`.)*
     Then run `codex --version`.
   - **Should happen:** `codex` is installed in your account without `sudo` and `codex --version` prints the installed version.

2. **Sign in without a browser**
   - **Do:**
     - **With a ChatGPT account (device code):** first check in your ChatGPT account settings (**Profile → Settings → Security → Device code authorization**) that device code authorization is enabled. On Linux, run:
       ```bash
       codex login --device-auth
       ```
       Open the link shown in the browser on your Mac or iPad, sign in and type the short code displayed in the terminal.
     - **Or with an API key:** run `printenv OPENAI_API_KEY | codex login --with-api-key` (with `OPENAI_API_KEY` set).
     Then check with `codex login status`.
   - **Should happen:** `codex login status` confirms the account is signed in, with no browser needed on Linux.

---

## Part 3 — agy (Google Antigravity CLI)

Official documentation checked on 2026-12-27:
- Getting started: <https://antigravity.google/docs/getting-started>
- CLI reference: <https://antigravity.google/docs/cli/reference>

1. **Install without `sudo`**
   - **Do:** In the Linux terminal, run:
     ```bash
     curl -fsSL https://antigravity.google/cli/install.sh | bash
     ```
     *(Verified on Ubuntu 26.04 on 2026-12-27 without installing extra system packages. On a minimal Ubuntu install, **to be checked**.)*
     Then open a new tab and run `agy --version` (or `agy --help`).
   - **Should happen:** `agy` is installed in `~/.local/bin/agy` without `sudo` and responds with its version/help.

2. **Store the login in a file**
   - **Do:** Run this and then open a new tab (in zsh, use `~/.zshrc`):
     ```bash
     echo 'export AGY_CLI_FORCE_FILE_TOKEN_STORAGE=1' >> ~/.bashrc
     ```
   - **Why:** over SSH, agy stores the login in an account file; outside SSH, such as in a termpad tab, it looks for a desktop keyring and asks to sign in again. With this variable, both use the same file. *(Verified in agy 1.6.4 on 2026-12-27; the option exists in the program, though we did not find it in the official documentation.)*

3. **Sign in without a browser**
   - **Do:** Run `agy`, choose **Continue with Google** and open the link in the browser on your Mac or iPad. Copy the **entire** link: it spans several lines. Sign in, copy the code the page shows and paste it **into the same agy** that generated the link.
   - **Should happen:** agy asks about colors, terms of service (with the data-sharing box already checked: uncheck it if you prefer) and whether you trust the folder.
   - **Got `invalid_grant`?** The code works only once, and only for the agy instance that generated that link. Start over with the new link.
   - **One agy at a time:** sign in with only a single agy running. Leaving its login screen clears the saved account login, even one that had already worked.

---

## Part 4 — Connect the agents to termpad

Run the four commands below in the Linux terminal (only after installing and signing in to the agents you want to use; if you install another agent later, just run `notify:setup` and `agents:setup` again).

1. **Turn on alerts and approval cards (`notify:setup`)**
   - **Do:** Run:
     ```bash
     ~/termpad/termpad notify:setup
     ```
     Read the hook summary shown for Claude Code, Codex and agy and confirm (`s` / `y`).
   - **Should happen:** termpad writes the hooks for each agent it finds using its own bundled Node (no system `node` or `npm` required) and saves backups next to any existing files. For **Claude Code** and **Codex**, hooks power both alerts and the approval card. For **agy**, the state in the **🤖** panel and the finish and waiting alerts already come directly from the terminal on their own (OSC 7501, with no hook needed — turning alerts on with **🔔** on the iPad is enough); the `PreToolUse` hook installed by `notify:setup` in `~/.gemini/config/hooks.json` is what opens the **approval card** on the iPad with the command or mini-diff and the **Permitir uma vez** (allow once) / **Negar** (deny) buttons (without that hook, an agy permission prompt only triggers the *"agy está esperando você"* — "agy is waiting for you" — alert, with no card).

2. **Turn on the commit check in the agents (`agents:setup`)**
   - **Do:** Run:
     ```bash
     ~/termpad/termpad agents:setup
     ```
     Confirm (`s` / `y`).
   - **Should happen:** termpad writes the commit-check instructions to `~/.claude/rules/termpad.md`, `~/.codex/AGENTS.md` (or `AGENTS.override.md`) and `~/.gemini/config/rules/termpad.md` — only for the agents present in your account.

3. **Turn on command blocks (`blocks:setup`)**
   - **Do:** Run:
     ```bash
     ~/termpad/termpad blocks:setup
     ```
     Confirm (`s` / `y`). If it warns that your bash profile does not load `~/.bashrc`, add the shown line to `~/.bash_profile` (or `~/.profile`).
   - **Should happen:** The termpad block is appended to `~/.bashrc` (in bash) or `~/.zshrc` (in zsh), leaving the rest of the file untouched.

4. **Set up Codex to reply in the right tab (`codex:setup`)**
   - **Do:** Run:
     ```bash
     ~/termpad/termpad codex:setup
     ```
     Confirm (`s` / `y`).
   - **Should happen:** The Codex block is appended to `~/.bashrc` (or `~/.zshrc`). When you open a **new tab** on the iPad, `codex` runs tied to that tab so approval cards reach the iPad.

5. **Open a new tab on the iPad**
   - **Do:** In the termpad app on the iPad connected to Linux, tap **+** (or **⌘T**) to open a new tab.
   - **Should happen:** The shell settings (blocks and Codex) take effect in that new tab.

---

## Part 5 — Quick test of each agent from the iPad

Create a scratch folder on Linux (for example `mkdir -p ~/teste-agentes && cd ~/teste-agentes && echo "linha 1" > nota.txt`) so you do not touch real files. If an agent does not run on Linux, note why without forcing it.

### 1. Claude Code
- **Do:** In a new iPad tab inside `~/teste-agentes`, run `claude --permission-mode default` (in auto mode it does not ask, so the card does not appear). Ask it to replace `linha 1` with `linha 2` in `nota.txt` (something that needs approval). Tap **🤖** while it works; when the card appears, check the **mini-diff** (lines removed and added) and tap **Permitir uma vez** (allow once). Then ask it to run `touch negado.txt` and tap **Negar** (deny — the file must not be created). Finally, ask a short question and **lock the iPad**.
- **Should happen:** The **🤖** panel shows **Claude · Rodando** (running), then **Pedindo aprovação** (asking for approval) and finally **Terminou** (finished). The card shows the mini-diff before applying; **Permitir uma vez** (allow once) applies the edit, **Negar** (deny) blocks the command, and the alert notification arrives while the iPad is locked.

### 2. Codex
- **Do:** In a new iPad tab inside `~/teste-agentes`, run `codex -s read-only -a on-request` (so it asks before editing). If it shows **"Hooks need review"** on the first launch, choose **"Trust all and continue"** (or review them in `/hooks`) — without this, Codex does not run hooks. Repeat an edit request on `nota.txt` to test **Permitir uma vez** (allow once, with mini-diff), another request to test **Negar** (deny), and check the state in the **🤖** panel and the alert while the iPad is locked.
- **Should happen:** The Codex card appears on the iPad tied to the right tab, **Permitir uma vez** (allow once) and **Negar** (deny) take effect in Codex, the **🤖** panel shows **Codex** in the right states, and the notification arrives while the iPad is locked.

### 3. agy
- **Do:** In a new iPad tab inside `~/teste-agentes`, run `agy --mode accept-edits`. Ask it to create `~/teste-fora.txt`, **outside the opened folder**: inside it, agy writes without asking. *(**To be checked** on Linux: that is how it behaved on Mac.)* Check the **🤖** panel, the card with mini-diff (for file edits), test **Permitir uma vez** (allow once) and **Negar** (deny), and check the alert when it waits for you or finishes.
- **Should happen:** The **🤖** panel tracks **agy**'s state and waiting/finish alerts arrive on their own from the terminal (even without a hook). With the `notify:setup` hook installed, the **approval card** appears when agy asks for permission in the terminal (**Permitir uma vez** sends `1` and **Negar** sends `Esc` to the tab); without the hook, that prompt only triggers the *"agy está esperando você"* ("agy is waiting for you") alert so you can answer in the tab.
