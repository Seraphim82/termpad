/**
 * Conclui ou descarta uma tela marcada. Quem roda é a IA, depois que a pessoa decide na conversa (o pedido traz o comando pronto):
 *   node src/marks-cli.ts "<pasta de envios>" concluir|descartar <tela>-<envio>
 */
import { MarkStore } from "./marks.ts";

const [dir, action, code] = process.argv.slice(2);
const m = /^([0-9a-f]{8})-(\d{1,5})$/.exec(code ?? "");
if (!dir || !m || (action !== "concluir" && action !== "descartar")) {
  console.error('Uso: node src/marks-cli.ts "<pasta de envios>" concluir|descartar <código da tela, como aaaaaaaa-1>');
  process.exit(2);
}
const result = new MarkStore(dir)[action === "concluir" ? "approve" : "discard"](m[1]!, Number(m[2]));
if (result === "ok") console.log(action === "concluir" ? "Tela concluída. Ficou uma linha no histórico." : "Tela descartada. Ficou uma linha no histórico.");
else {
  console.error(result === "mark_changed" ? "Essa tela foi mandada de novo depois disso. Leia o pedido novo antes de decidir." : "Essa tela não está mais na lista: já foi concluída, descartada ou apagada.");
  process.exit(1);
}
