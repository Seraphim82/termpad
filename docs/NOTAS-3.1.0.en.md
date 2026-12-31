# Release notes for 3.1.0

[Português](./NOTAS-3.1.0.md) · **English**

> What changed since **3.0.0**.

## Mark the screen and send it to the AI
- In 🔌, **Abrir** (Open) shows your site inside the iPad app.
- Tap **Marcar** (Mark): the screen freezes. Draw with your finger or Apple Pencil and write what you want changed.
- **Enviar** (Send): the picture and the note go to the AI in that tab, and it starts right away. **Revisar** (Review): it only gives its opinion.
- **Terminal** goes back to the terminal and keeps your marking.
- If no AI is open in the tab, or if it is waiting for your answer, nothing is sent and your marking stays.
- Your drawing stays saved on the iPad until you send it, even if the app closes.
- Each screen you send is kept on the computer until you decide. In 🔌, **Telas marcadas** (marked screens) has **Mandar de novo** (send again), **Continuar todas** (continue all), **Concluir** (finish) and **Descartar** (discard).
- If something was left unfinished, the AI itself reminds you on your next message and asks: continue, finish or discard? It only acts after your answer. This needs alerts turned on; if you already used Antigravity, run `termpad notify:setup` again.
- A screen left for 5 days goes away by itself. One line for each is kept in `historico.md` (the last 200), without the picture.
- The site never receives TermPad's key or data. Its address goes to the AI without user, password or parameters.

Both the iPad app and the server need the update. In a browser, **Abrir** still opens another tab.

## Updates that keep your files
- Files you saved inside the `termpad` folder are no longer deleted by package updates.
- This applies from the update after 3.1.0: going from 3.0.0 to 3.1.0 still uses the old updater. Before it, move your own files out of the `termpad` folder.
- The service stops before the swap and starts afterwards; if the new version does not start, the previous one returns.

## Known limits

- **Marcar (mark):** works with sites opened from 🔌, in the iPad app. Not with PDFs or pictures yet.
- **Windows:** if the power fails at the exact moment a screen is being written, it can be lost.
