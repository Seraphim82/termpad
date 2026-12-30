/**
 * Continua, conclui ou descarta uma tela marcada. Quem roda é a IA, depois que a pessoa decide na conversa (o lembrete e o pedido trazem o comando):
 *   node src/marks-cli.ts "<pasta de envios>" continuar|concluir|descartar <tela>-<envio>
 * Não mexe nas telas: deixa o pedido para o servidor, que é o único a mudar a lista, e mostra a resposta.
 */
import { randomBytes } from "node:crypto";
import { existsSync, readFileSync, renameSync, rmSync, writeFileSync } from "node:fs";
import { join } from "node:path";
import { MarkStore, parseMarkDecision, type MarkAnswer } from "./marks.ts";

const [dir, action, code] = process.argv.slice(2);
const m = /^([0-9a-f]{8})-(\d{1,5})$/.exec(code ?? "");
const decision = m && parseMarkDecision({ action, id: m[1], version: Number(m[2]) });
if (!dir || !decision) {
  console.error('Uso: node src/marks-cli.ts "<pasta de envios>" continuar|concluir|descartar <código da tela, como aaaaaaaa-1>');
  process.exit(2);
}
const { root } = new MarkStore(dir);
const key = randomBytes(8).toString("hex");
const answerFile = join(root, `resposta-${key}.json`);
try {
  writeFileSync(join(root, `${key}.tmp`), JSON.stringify(decision), { mode: 0o600, flag: "wx" });
  renameSync(join(root, `${key}.tmp`), join(root, `decisao-${key}.json`));
  const limit = Date.now() + (Number(process.env.TERMPAD_MARKS_WAIT_MS) || 8_000);
  while (!existsSync(answerFile) && Date.now() < limit) await new Promise((r) => setTimeout(r, 100));
  if (!existsSync(answerFile)) {
    console.log("Pedido guardado, mas o TermPad não respondeu agora. Ele aplica a decisão assim que estiver ligado.");
  } else {
    const answer = JSON.parse(readFileSync(answerFile, "utf8")) as MarkAnswer;
    rmSync(answerFile, { force: true });
    if ("doc" in answer) console.log(`Pedido: ${answer.doc}`);
    else if ("ok" in answer) console.log(`Tela ${action === "concluir" ? "concluída" : "descartada"}. Ficou uma linha no histórico.`);
    else {
      console.error(answer.error === "mark_changed" ? "Essa tela foi mandada de novo depois disso. Leia o pedido novo antes de decidir."
        : answer.error === "no_mark" ? "Essa tela não está mais na lista: já foi concluída, descartada ou apagada."
        : "O TermPad não conseguiu mudar a tela agora. Nada foi apagado; tente de novo.");
      process.exitCode = 1;
    }
  }
} catch (e) {
  console.error(`Não deu para pedir a mudança: ${(e as Error).message}`);
  process.exitCode = 1;
}
