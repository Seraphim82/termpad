/**
 * Continua, conclui ou descarta uma tela marcada. Quem roda é a IA, depois que a pessoa decide na conversa (o lembrete e o pedido trazem o comando):
 *   node src/marks-cli.ts "<pasta de envios>" continuar|concluir|descartar <tela>-<envio>
 */
import { MarkStore } from "./marks.ts";

const [dir, action, code] = process.argv.slice(2);
const m = /^([0-9a-f]{8})-(\d{1,5})$/.exec(code ?? "");
if (!dir || !m || (action !== "continuar" && action !== "concluir" && action !== "descartar")) {
  console.error('Uso: node src/marks-cli.ts "<pasta de envios>" continuar|concluir|descartar <código da tela, como aaaaaaaa-1>');
  process.exit(2);
}
try {
  const store = new MarkStore(dir);
  const [id, version] = [m[1]!, Number(m[2])];
  const result = action === "continuar" ? store.resume(id, version) : store[action === "concluir" ? "approve" : "discard"](id, version);
  if (typeof result === "object") console.log(`Pedido: ${result.doc}`);
  else if (result === "ok") console.log(`Tela ${action === "concluir" ? "concluída" : "descartada"}. Ficou uma linha no histórico.`);
  else {
    console.error(result === "mark_changed" ? "Essa tela foi mandada de novo depois disso. Leia o pedido novo antes de decidir." : "Essa tela não está mais na lista: já foi concluída, descartada ou apagada.");
    process.exitCode = 1;
  }
} catch (e) {
  console.error(`Não deu para mudar a tela agora: ${(e as Error).message}. Tente de novo.`);
  process.exitCode = 1;
}
