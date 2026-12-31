// @ts-check
/**
 * Git e diff (TermPad 2.0, item 5): lógica pura do painel, testada no Node.
 * A tela fica em app.js; aqui só decisões sem DOM.
 */

/**
 * @typedef {{ path: string, origPath?: string, kind: string, index: string, worktree: string, protected: boolean, indexOid?: string }} GitEntry
 * @typedef {{ oid: string | null, head: string | null, upstream: string | null, ahead: number, behind: number }} GitBranch
 */

/**
 * Separa o status nas seções do painel. Um arquivo com mudança preparada E outra depois aparece nas duas.
 * @param {GitEntry[]} entries
 * @returns {{ conflicts: GitEntry[], staged: GitEntry[], changed: GitEntry[], untracked: GitEntry[] }}
 */
export function groupEntries(entries) {
  /** @type {{ conflicts: GitEntry[], staged: GitEntry[], changed: GitEntry[], untracked: GitEntry[] }} */
  const out = { conflicts: [], staged: [], changed: [], untracked: [] };
  for (const e of entries ?? []) {
    if (e.kind === "unmerged") out.conflicts.push(e);
    else if (e.kind === "untracked") out.untracked.push(e);
    else {
      if (e.index && e.index !== ".") out.staged.push(e);
      if (e.worktree && e.worktree !== ".") out.changed.push(e);
    }
  }
  const byPath = (/** @type {GitEntry} */ a, /** @type {GitEntry} */ b) => (a.path < b.path ? -1 : a.path > b.path ? 1 : 0);
  for (const list of Object.values(out)) list.sort(byPath);
  return out;
}

const LABELS = /** @type {Record<string, string>} */ ({
  M: "modificado",
  A: "novo",
  D: "apagado",
  R: "renomeado",
  C: "copiado",
  T: "tipo mudou",
  U: "conflito",
  "?": "novo",
});

/** Palavra para a letra do status (M, A, D...). @param {string} letter */
export function statusLabel(letter) {
  return LABELS[letter] ?? "alterado";
}

/**
 * Linha do diff unificado pronta para pintar, com o número da linha antiga/nova.
 * @typedef {{ kind: "meta" | "hunk" | "add" | "del" | "ctx" | "note", text: string, oldNo: number | null, newNo: number | null }} DiffLine
 * @param {string} diff
 * @returns {DiffLine[]}
 */
export function parseDiff(diff) {
  /** @type {DiffLine[]} */
  const out = [];
  let oldNo = 0;
  let newNo = 0;
  let inHunk = false;
  const lines = String(diff ?? "").split("\n");
  if (lines.at(-1) === "") lines.pop();
  for (const text of lines) {
    const h = /^@@ -(\d+)(?:,\d+)? \+(\d+)(?:,\d+)? @@/.exec(text);
    if (h) {
      oldNo = Number(h[1]);
      newNo = Number(h[2]);
      inHunk = true;
      out.push({ kind: "hunk", text, oldNo: null, newNo: null });
    } else if (text.startsWith("diff --git") || !inHunk) {
      inHunk = false;
      out.push({ kind: "meta", text, oldNo: null, newNo: null });
    } else if (text.startsWith("+")) {
      out.push({ kind: "add", text, oldNo: null, newNo: newNo++ });
    } else if (text.startsWith("-")) {
      out.push({ kind: "del", text, oldNo: oldNo++, newNo: null });
    } else if (text.startsWith("\\")) {
      out.push({ kind: "note", text, oldNo: null, newNo: null }); // "\ No newline at end of file"
    } else {
      out.push({ kind: "ctx", text, oldNo: oldNo++, newNo: newNo++ });
    }
  }
  return out;
}

/** Conta linhas adicionadas/removidas. @param {DiffLine[]} lines */
export function diffStats(lines) {
  let add = 0;
  let del = 0;
  for (const l of lines) {
    if (l.kind === "add") add++;
    else if (l.kind === "del") del++;
  }
  return { add, del };
}

/**
 * Linha de cima do painel: branch, quanto está à frente/atrás e para onde vai.
 * @param {GitBranch} branch @param {{ name: string, url: string } | null} remote
 */
export function branchSummary(branch, remote) {
  const parts = [branch.head ?? `HEAD destacado (${(branch.oid ?? "").slice(0, 7)})`];
  if (!branch.oid) parts.push("sem commits ainda");
  if (branch.upstream) {
    const ab = [];
    if (branch.ahead) ab.push(`↑${branch.ahead}`);
    if (branch.behind) ab.push(`↓${branch.behind}`);
    parts.push(`${branch.upstream}${ab.length ? ` ${ab.join(" ")}` : " em dia"}`);
  } else if (remote) parts.push(`ainda não enviado para ${remote.name}`);
  else if (branch.head) parts.push("sem remoto");
  return parts.join(" · ");
}

/**
 * Pode enviar? Precisa de branch, commit, remoto e algo à frente (ou branch nunca enviado).
 * @param {GitBranch} branch @param {{ name: string, url: string } | null} remote
 */
export function canPush(branch, remote) {
  if (!branch.head || !branch.oid || !remote) return false;
  if (!branch.upstream) return true;
  return branch.ahead > 0;
}

/** Texto do botão de push. @param {GitBranch} branch @param {{ name: string, url: string } | null} remote @param {boolean} armed */
export function pushLabel(branch, remote, armed) {
  if (!remote || !branch.head) return "Enviar (push)";
  const dest = `${remote.name}/${branch.head}`;
  if (armed) return `Toque de novo: enviar para ${dest}`;
  const n = branch.upstream ? branch.ahead : 0;
  return n > 0 ? `Enviar ${n} commit${n > 1 ? "s" : ""} → ${dest}` : `Enviar → ${dest}`;
}

/**
 * @param {number} staged @param {number} [marked] itens com o selo "novo desde a sua revisão"
 * @param {boolean} [armed] primeiro toque já dado (commit com itens marcados pede dois toques)
 */
export function commitLabel(staged, marked = 0, armed = false) {
  if (staged === 0) return "Commit (nada preparado)";
  if (armed && marked > 0) return `Toque de novo: commit incluindo ${marked} marcado${marked > 1 ? "s" : ""}`;
  return `Commit de ${staged} arquivo${staged > 1 ? "s" : ""}`;
}

// ---------- "novo desde a sua revisão" ----------
// O painel guarda, por arquivo preparado, a versão do conteúdo que você viu. Ao recarregar (reabrir o
// painel, ↻ ou depois de uma recusa), o que entrou ou mudou em Preparados sem ser por um gesto seu ganha
// o selo; abrir o diff do arquivo, preparar/tirar pelo painel ou commitar contam como revisão.

/** Identidade do que está preparado num arquivo: letra + versão do conteúdo + nome antigo. @param {GitEntry} e */
function stagedKey(e) {
  return `${e.index}:${e.indexOid ?? ""}:${e.origPath ?? ""}`;
}

/** @param {GitEntry} e */
function isStaged(e) {
  return e.kind !== "untracked" && e.kind !== "unmerged" && Boolean(e.index) && e.index !== ".";
}

/**
 * Foto do que está preparado agora (caminho → identidade).
 * @param {GitEntry[]} entries
 * @returns {Map<string, string>}
 */
export function snapshotStaged(entries) {
  const out = new Map();
  for (const e of entries ?? []) if (isStaged(e)) out.set(e.path, stagedKey(e));
  return out;
}

/**
 * Arquivos preparados que você ainda não viu assim (entraram ou mudaram desde a foto). Sem foto = nada.
 * @param {Map<string, string> | null} reviewed @param {GitEntry[]} entries
 * @returns {string[]}
 */
export function unreviewedPaths(reviewed, entries) {
  if (!reviewed) return [];
  const out = [];
  for (const e of entries ?? []) if (isStaged(e) && reviewed.get(e.path) !== stagedKey(e)) out.push(e.path);
  return out.sort();
}

/**
 * Marca como revisados os caminhos dados, com o estado atual (o que saiu de Preparados sai da foto).
 * @param {Map<string, string>} reviewed @param {GitEntry[]} entries @param {string[]} paths
 */
export function acceptReviewed(reviewed, entries, paths) {
  const now = snapshotStaged(entries);
  for (const p of paths) {
    const key = now.get(p);
    if (key === undefined) reviewed.delete(p);
    else reviewed.set(p, key);
  }
  return reviewed;
}

/** Aviso do topo. @param {string[]} paths */
export function reviewNotice(paths) {
  if (!paths.length) return "";
  const shown = paths.slice(0, 3).join(", ") + (paths.length > 3 ? ` e mais ${paths.length - 3}` : "");
  const n = paths.length;
  return `${n} ${n > 1 ? "itens entraram ou mudaram" : "item entrou ou mudou"} em Preparados desde a sua revisão (outro programa?): ${shown}. Toque no arquivo para ver o diff.`;
}

/**
 * Mensagem de erro das rotas /api/git/*.
 * @param {number} status @param {string} [error] @param {{ keys?: string[], detail?: string }} [extra]
 */
export function gitErrorMessage(status, error = "", extra = {}) {
  switch (error) {
    case "git_disabled":
      return "Git desligado no Mac (TERMPAD_FILES_DIR=off).";
    case "git_unavailable":
      return "O git não foi encontrado no Mac.";
    case "not_a_repo":
      return "Esta pasta não está dentro de um repositório git. Digite o caminho do repositório acima.";
    case "not_found":
      return "Pasta não encontrada no Mac.";
    case "repo_outside_root":
      return "O repositório começa fora da pasta permitida do TermPad.";
    case "unsafe_repo_config":
      return `Este repositório tem configuração que executa programas (${(extra.keys ?? []).join(", ")}). Por segurança, use o terminal.`;
    case "forbidden_path":
      return "Arquivo protegido (segredos ou configuração pessoal): o diff não abre pelo iPad.";
    case "not_in_status":
      return "O arquivo não está mais no status. Toque em ↻.";
    case "nothing_to_do":
      return "Nada a fazer neste arquivo (já está assim). Toque em ↻.";
    case "not_staged":
      return "Arquivo novo ainda não preparado.";
    case "staged_changed":
      return "O que está preparado mudou depois da sua revisão (outro programa preparou algo). Nada foi commitado: revise de novo.";
    case "nothing_staged":
      return "Nada preparado para o commit.";
    case "commit_blocked":
      return extra.detail || "As checagens do TermPad barraram o commit.";
    case "message_too_long":
      return "Mensagem longa demais (máximo 10 mil caracteres).";
    case "head_changed":
      return "O branch ou o último commit mudou desde que a tela foi carregada (outro programa fez commit?). Nada foi feito: toque em ↻.";
    case "repo_changed":
      return "O repositório mudou de lugar. Toque em ↻.";
    case "detached_head":
      return "HEAD destacado: troque para um branch no terminal antes de enviar.";
    case "no_remote":
      return "Este branch não tem remoto para enviar.";
    case "remote_changed":
      return "O destino do envio mudou desde que a tela foi carregada (outro programa trocou o remoto?). Nada foi enviado: toque em ↻ e confira para onde vai.";
    case "push_rejected":
      return "O remoto tem commits que você não tem. Nada foi forçado: puxe as mudanças no terminal (git pull) e tente de novo.";
    case "push_failed":
      return `O envio falhou${extra.detail ? `: ${extra.detail}` : "."}`;
    case "timeout":
      return "O git demorou demais e foi parado.";
    case "too_many_changes":
      return "Mudanças demais para conferir pelo iPad. Use o terminal.";
    case "invalid_path":
    case "invalid_request":
      return "Pedido inválido.";
    case "git_failed":
      return `O git recusou${extra.detail ? `: ${extra.detail}` : "."}`;
    default:
      if (status === 401) return "Token recusado.";
      if (status === 403) return "Caminho fora da pasta permitida.";
      if (status === 404) return "Não encontrado.";
      return `Erro ${status}.`;
  }
}
