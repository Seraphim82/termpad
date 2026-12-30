# Release notes for 2.6.0

[Português](./NOTAS-2.6.0.md) · **English**

> What changed since **2.5.0**.

## What changed for users

- **Mac and Linux open at the same time (iPad app):** buttons with each system's icon sit at the bottom corner of the screen. One tap shows the other computer right away, because both pages stay alive. The system in use has a green dot; one that is offline is dimmed.
- **"Como você quer trabalhar?" (how do you want to work?):** when you open a terminal, a text question lists the AIs installed on that computer (Codex, Claude Code, Antigravity and OpenCode) and **Só terminal** (just the terminal). Choose with a tap, the arrow keys or the number. It also comes back when you reopen the app on an idle tab and when you leave an AI, and never shows up while a program is running or something is typed on the line.
- **Novo projeto (new project):** in the same question, give it a name and Claude Code interviews you about the idea. When you leave the interview with `/exit`, it puts together a work plan with tests, security and review. No tool is installed before you say "aprovo" (approved).
- **AI usage at a glance:** three rings next to "online" show how much of Claude, Codex and Antigravity you have used. Hover or tap to see what is left and when it renews. Checking does not spend your quota.
- **TP Avisos, a single icon for alerts from every computer:** it lives on the Home Screen, receives alerts while the iPad is locked and, when you tap one, opens the app on the right computer. The **🔔** shows what is on and lets you test, turn off and turn on again.
- **Clearer alerts:** the title says where it came from, for example **Linux · Codex**, and opening an AI without asking for anything no longer triggers "Tarefa concluída" (task finished).
- **Atualizar tudo (update everything):** in the app's **Ajuda** (Help) menu or in the palette, it updates the connected computer without going to it. If the new version does not start, the previous one comes back by itself. On a Mac, it also reinstalls the iPad app.
- **New version notice:** after the server is updated, a bar offers **Recarregar** (reload) and warns you first if something on the screen has not been sent or saved.
- **Copy the whole link:** tapping a link broken across several lines, such as the AIs' sign-in links, shows the full address with **Copiar inteiro** (copy all) and **Abrir** (open).
- **iPad split view:** the key bar follows the window size, and the iPadOS `•••` controls no longer cover the first tab's name.
- **⌘R really reloads** in the app, without getting stuck on "Conectando" (connecting).

## How to update

1. On the computer, as in earlier versions: `~/termpad/termpad update` (ready-made package) or `npm run update` (copy from GitHub). Open tabs close.
2. Reinstall the iPad app from the Mac: the system buttons, **Atualizar tudo** in the **Ajuda** menu and the room for `•••` belong to the app.
3. From then on, the next versions can use **Atualizar tudo**.

## Known limits

- **Atualizar tudo:** switching versions and rolling back were proven with the real service on Ubuntu. On the Mac they passed the automated tests, but have not been used in a real update yet.
- **System buttons:** only in the iPad app; in Safari it is still one computer per page. The Windows button is already there, but there is no Windows server yet.
- **Novo projeto:** only with Claude Code for now.
- **TP Avisos:** each computer needs its Tailscale HTTPS address.
