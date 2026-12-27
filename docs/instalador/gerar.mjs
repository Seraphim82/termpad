// Desenhos das janelas do instalador (item 12). Rode: node docs/instalador/gerar.mjs
// Gera janelas.html e uma imagem por janela (mac-01.png, linux-01.png…) com o Chrome do Mac.
// São desenhos para aprovar textos e ordem: nada aqui instala, liga ou muda alguma coisa.
import { execFileSync } from "node:child_process";
import { mkdtempSync, readFileSync, rmSync, writeFileSync } from "node:fs";
import { tmpdir } from "node:os";
import { join } from "node:path";
import { fileURLToPath, pathToFileURL } from "node:url";
import QRCode from "qrcode";

const here = fileURLToPath(new URL(".", import.meta.url));
const icon = `<img class="ic" alt="" src="data:image/svg+xml;base64,${readFileSync(join(here, "../../public/icon.svg")).toString("base64")}">`;
const qr = await QRCode.toString("EXEMPLO: este QR não abre nada", { type: "svg", margin: 2 });
const qrText = await QRCode.toString("EXEMPLO", { type: "utf8", margin: 2 });

const btns = (list) => `<div class="btns">${list.map((b, i) => `<span class="b${i === list.length - 1 ? " p" : ""}">${b}</span>`).join("")}</div>`;
const alerta = (titulo, texto, botoes, ic = icon) => `<div class="win alerta">${ic}<h2>${titulo}</h2>${texto.map((t) => `<p>${t}</p>`).join("")}${btns(botoes)}</div>`;
const PASSOS = ["Introdução", "Tipo de Instalação", "Instalação", "Resumo"];
const pkg = (n, titulo, corpo, botoes) => `<div class="win pkg"><div class="bar"><i></i><i></i><i></i><b>Instalar o TermPad</b></div><div class="cols"><ol>${PASSOS.map((p, i) => `<li class="${i === n ? "on" : i < n ? "ok" : ""}">${p}</li>`).join("")}</ol><div class="main"><h2>${titulo}</h2><div class="box">${corpo}</div>${btns(botoes)}</div></div></div>`;
const term = (t) => `<div class="win term"><div class="bar"><i></i><i></i><i></i><b>Terminal do Linux</b></div><pre>${t}</pre></div>`;
const aviso = `<div class="ic aviso">!</div>`;

// Ícones desenhados aqui: os da Apple não entram no repositório. No instalador, a janela mostra os do próprio Mac.
const safari = `<svg viewBox="0 0 100 100"><rect width="100" height="100" rx="23" fill="#fff"/><circle cx="50" cy="50" r="42" fill="#1e8bf0"/><path d="M75 25 56 56 44 44z" fill="#ff4b3e"/><path d="M25 75 44 44 56 56z" fill="#fff"/></svg>`;
const xcode = `<svg viewBox="0 0 100 100"><rect width="100" height="100" rx="23" fill="#1673e6"/><path d="M28 80 58 34" stroke="#dfe6f0" stroke-width="10" stroke-linecap="round"/><path d="M40 24q22-12 40 10l-9 12-31-17z" fill="#fff"/></svg>`;
const cartao = (ic, nome, selo, explica, itens, on) => `<div class="card${on ? " on" : ""}">${ic}<h3>${nome}</h3><small>${selo}</small><p>${explica}</p><ul>${itens.map((i) => `<li>${i}</li>`).join("")}</ul></div>`;
const escolha = `<div class="win esc"><h2>Como você prefere instalar o TermPad no iPad?</h2><p>Escolha um. O instalador segue por esse caminho, e dá para mudar depois.</p><div class="cards">${cartao(safari, "Pelo Safari", "Recomendado", "Você lê um QR com o iPad e o TermPad vira um ícone na Tela de Início. Abre em tela cheia, como um app.", ["Pronto em poucos minutos", "Não vence", "Avisos com o iPad bloqueado", "Não precisa de cabo"], true)}${cartao(xcode, "Pelo Xcode", "Aplicativo nativo", "O Mac monta o aplicativo com o Xcode, o programa da Apple para criar apps, e instala no iPad.", ["Mais atalhos de teclado", "Precisa do Xcode neste Mac", "Cabo na primeira vez", "Com conta gratuita, reinstalar a cada 7 dias"], false)}</div>${btns(["Continuar com o Safari"])}</div>`;

const mac = [
  ["O macOS bloqueia o arquivo", "Aparece porque o TermPad não paga a conta da Apple. É do macOS: o texto pode mudar um pouco.",
    alerta("“TermPad.pkg” não foi aberto", ["A Apple não pôde verificar se “TermPad.pkg” está livre de malware."], ["Mover para o Lixo", "OK"], aviso)],
  ["Liberar nos Ajustes", "Ajustes do Sistema → Privacidade e Segurança, no fim da página. O Mac pede a sua senha.",
    `<div class="win aj"><div class="bar"><i></i><i></i><i></i><b>Privacidade e Segurança</b></div><h3>Segurança</h3><div class="row"><span>“TermPad.pkg” foi bloqueado para proteger o seu Mac.</span><span class="b">Abrir Mesmo Assim</span></div></div>`],
  ["Introdução", "O assistente padrão do macOS, com o nosso texto.",
    pkg(0, "Bem-vindo ao TermPad", "<p>O TermPad leva o terminal deste Mac para o seu iPad.</p><p>Este instalador:</p><ul><li>copia o TermPad para a pasta <b>termpad</b> da sua conta;</li><li>já traz tudo o que ele precisa para funcionar;</li><li>não mexe em outras contas do Mac.</li></ul><p>No fim, algumas janelas perguntam como você quer usar.</p>", ["Voltar", "Continuar"])],
  ["Instalar", "Se a pasta termpad já for uma cópia do GitHub, ele para aqui, sem tocar em nada.",
    pkg(1, "Instalação Padrão", "<p>O TermPad será instalado só para você, na sua pasta pessoal.</p><p>Clique em Instalar para continuar.</p>", ["Voltar", "Instalar"])],
  ["Copiando", "",
    pkg(2, "Instalando o TermPad", '<p>Copiando os arquivos…</p><div class="prog"><u></u></div>', ["Continuar"])],
  ["Instalado", "Ao terminar, as perguntas abrem sozinhas.",
    pkg(3, "A instalação foi concluída", '<div class="feito">✓</div><p class="c">O TermPad foi copiado.</p><p class="c">Agora responda às perguntas nas janelas que vão abrir.</p>', ["Fechar"])],
  ["Como instalar no iPad", "Ideia do usuário. O botão acompanha o cartão escolhido.", escolha],
  ["Tailscale", "Só aparece se o Tailscale estiver faltando ou desligado.",
    alerta("Falta ligar o Tailscale", ["Ele cria um caminho protegido entre este Mac e o iPad, em casa ou na rua.", "Instale no Mac e no iPad e entre com a mesma conta. Depois volte aqui."], ["Seguir sem ele", "Baixar", "Já liguei"])],
  ["Conexão segura", "É o HTTPS do Tailscale.",
    alerta("Ativar a conexão segura?", ["O TermPad só abre nos aparelhos da sua conta do Tailscale.", "É preciso para receber avisos com o iPad bloqueado."], ["Agora não", "Ativar"])],
  ["Atalhos da nuvem", "Só aparece se houver iCloud, Google Drive, OneDrive ou Dropbox.",
    alerta("Criar atalhos para a nuvem?", ["Encontrei: iCloud Drive e Google Drive.", "Os atalhos ficam na pasta termpad-drives. Seus arquivos não saem do lugar."], ["Agora não", "Criar atalhos"])],
  ["Avisos do Claude Code", "Só aparece se o Claude Code estiver instalado. O Codex ganha uma janela igual.",
    alerta("Receber avisos do Claude Code?", ["O iPad avisa quando ele terminar ou pedir a sua aprovação.", "Nada é aprovado sozinho: só quando você tocar.", "O TermPad acrescenta 4 avisos à configuração do Claude Code e guarda uma cópia da atual."], ["Agora não", "Ligar avisos"])],
  ["Ligar com o Mac", "",
    alerta("Abrir o TermPad junto com o Mac?", ["Ele fica pronto para o iPad sem você abrir nada.", "Na tomada, o Mac não dorme enquanto o TermPad estiver ligado."], ["Agora não", "Sim, abrir sempre"])],
  ["QR para o iPad", "Quem escolheu o Safari. Abre no navegador, como já acontece hoje. O QR deste desenho é de mentira.",
    `<div class="win qrw"><h2>Aponte a câmera do iPad para este QR</h2><p>vale para <b>um</b> aparelho · some em <b class="v">3:00</b></p><div class="qr">${qr}</div></div>`],
  ["Pronto", "“Novo QR” gera outro, se o primeiro vencer.",
    alerta("Tudo pronto!", ["No iPad: leia o QR com a Câmera, toque em “Preparar ícone” e depois em “Ativar avisos”."], ["Novo QR", "Concluir"])],
];
const nativo = [
  ["Falta o Xcode", "Só aparece se o Xcode não estiver instalado.",
    alerta("Falta instalar o Xcode", ["Ele é grátis, da Apple, mas é grande e pode demorar para baixar.", "Se preferir não esperar, use o TermPad pelo Safari agora."], ["Usar o Safari", "Abrir a App Store", "Já instalei"])],
  ["Conta da Apple", "A senha é digitada só no Xcode. O TermPad nunca pede nem vê.",
    alerta("Entre com a sua conta da Apple no Xcode", ["No Xcode: Ajustes → Contas → botão +.", "A conta gratuita serve."], ["Usar o Safari", "Abrir o Xcode", "Já entrei"])],
  ["Preparar o iPad", "Só na primeira vez.",
    alerta("Ligue o iPad ao Mac com o cabo", ["1. Desbloqueie o iPad e toque em “Confiar”.", "2. No iPad: Ajustes → Privacidade e Segurança → Modo de Desenvolvedor → Ativar. Ele reinicia."], ["Usar o Safari", "Continuar"])],
  ["Instalando no iPad", "É o ios:deploy que já existe, por trás da janela.",
    alerta("Instalando no iPad…", ["Deixe o iPad ligado ao cabo e desbloqueado.", '</p><div class="prog"><u></u></div><p>'], ["Cancelar"])],
  ["Confiar e parear", "Depois, o app lê o mesmo QR da janela 13.",
    alerta("O app está no iPad", ["1. No iPad: Ajustes → Geral → VPN e Gerenciamento de Dispositivo → toque na sua conta → Confiar.", "2. Abra o TermPad e toque em “Escanear QR Code do Mac”."], ["Mostrar o QR"])],
];
const linux = [
  ["Colar uma linha", "Sem sudo. Não precisa mais de git, python3 nem compilador.",
    term(`<s>$</s> curl -fsSL https://raw.githubusercontent.com/Seraphim82/termpad/main/install-linux.sh | bash`)],
  ["Baixar e conferir", "Se a pasta termpad já for uma cópia do GitHub, continua valendo o caminho de hoje.",
    term(`=== Instalador do termpad (Linux) ===\n\n✅ Linux de 64 bits (x64)\nBaixando o TermPad…\n✅ Arquivo conferido (SHA-256)\n✅ Instalado em ~/termpad`)],
  ["Responder às perguntas", "As mesmas de hoje. Enter aceita a opção em letra maiúscula.",
    term(`=== Instalador Guiado do termpad ===\n\n1) Ambiente detectado:\n   - Tailscale: conectado ✅\n   - Serviço:   systemd ✅\n\n2) Ativar HTTPS automático? [S/n]: <s>S</s>\n   ✅ HTTPS ativo\n4) Ligar os avisos do Claude Code? [S/n]: <s>S</s>\n5) Instalar serviço automático? [S/n]: <s>S</s>`)],
  ["QR para o iPad", "O QR deste desenho é de mentira.",
    term(`Aponte a câmera do iPad (vale 3 minutos, um aparelho):\n<em>${qrText}</em>\nOutro QR:    termpad qr\nAtualizar:   termpad update`)],
];

const secoes = [["mac", "Mac", mac], ["xcode", "Mac · se escolher o Xcode", nativo], ["linux", "Linux", linux]];
const css = `*{box-sizing:border-box}body{margin:0;background:#dfe4ee;color:#1d1d1f;font:15px/1.45 -apple-system,"Helvetica Neue",Arial,sans-serif}
h1{text-align:center;margin:40px 0 0}section{width:900px;min-height:720px;margin:0 auto;padding:36px;display:flex;flex-direction:column;align-items:center}
header{text-align:center;margin-bottom:28px}header b{font-size:24px}header p{margin:6px 0 0;color:#50586b}
.win{background:#f6f6f8;border-radius:14px;box-shadow:0 18px 50px #2338,0 0 0 1px #0002;overflow:hidden}.win h2{font-size:18px;margin:0 0 10px}.win p{margin:0 0 9px}
.bar{height:38px;display:flex;align-items:center;gap:8px;padding:0 14px;background:#e8e8ec;border-bottom:1px solid #0002;position:relative}.bar i{width:12px;height:12px;border-radius:50%;background:#ff5f57}.bar i:nth-child(2){background:#febc2e}.bar i:nth-child(3){background:#28c840}.bar b{position:absolute;left:0;right:0;text-align:center;font-size:14px}
.alerta{width:420px;padding:26px;text-align:center}.ic{width:68px;height:68px;border-radius:15px;margin:0 auto 14px;display:block}.aviso{background:#ffcc00;color:#fff;font:bold 46px/68px Arial}
.btns{display:flex;gap:10px;justify-content:flex-end;margin-top:18px}.alerta .btns{justify-content:center}.b{background:#fff;border-radius:7px;padding:6px 14px;box-shadow:0 0 0 1px #0003;white-space:nowrap}.b.p{background:#0a6cff;color:#fff;box-shadow:none}
.pkg{width:720px}.cols{display:flex;height:400px}.pkg ol{list-style:none;margin:0;padding:26px 18px;width:190px;color:#8a8a92}.pkg li{margin-bottom:14px}.pkg li:before{content:"● ";color:#c4c4cc}.pkg li.on{color:#111;font-weight:600}.pkg li.on:before,.pkg li.ok:before{color:#0a6cff}
.main{flex:1;padding:22px 24px;display:flex;flex-direction:column}.box{flex:1;background:#fff;border:1px solid #0002;padding:18px}.box ul{margin:0 0 9px;padding-left:20px}.box ul li{list-style:disc;margin:0 0 3px;color:#1d1d1f}.box ul li:before{content:none}.c{text-align:center}.feito{width:74px;height:74px;border-radius:50%;background:#28b446;color:#fff;font:bold 44px/74px Arial;text-align:center;margin:26px auto 16px}
.prog{height:8px;border-radius:4px;background:#ddd;margin-top:20px}.prog u{display:block;width:62%;height:8px;border-radius:4px;background:#0a6cff}
.aj{width:680px;padding-bottom:26px}.aj h3{margin:24px 26px 10px}.row{margin:0 26px;background:#fff;border-radius:10px;padding:16px;display:flex;gap:16px;align-items:center;justify-content:space-between}
.qrw{background:#0b0d12;color:#e9ecf5;padding:26px;text-align:center;width:520px}.qrw p{color:#a3aac0}.v{color:#4cd685}.qr{background:#fff;border-radius:14px;width:320px;height:320px;margin:14px auto 0;padding:8px}.qr svg{width:100%;height:100%}
.esc{width:680px;padding:28px;text-align:center}.cards{display:flex;gap:18px;margin-top:18px}.card{flex:1;background:#fff;border-radius:14px;padding:20px;box-shadow:0 0 0 1px #0002}.card.on{box-shadow:0 0 0 3px #0a6cff}.card svg{width:84px;height:84px;filter:drop-shadow(0 3px 6px #0003)}.card h3{margin:8px 0 2px;font-size:18px}.card small{color:#50586b;font-size:13px}.card p{text-align:left;margin:10px 0 0;font-size:14px}.card.on small{color:#0a6cff;font-weight:600}.card ul{text-align:left;margin:12px 0 0;padding-left:20px}
.term{width:800px;background:#10131a;color:#dfe5f2}.term .bar{background:#232936}.term pre{margin:0;padding:20px;font:14px/1.5 Menlo,monospace;white-space:pre-wrap;word-break:break-word}.term s{text-decoration:none;color:#4cd685}.term em{font-style:normal;line-height:1.15;display:block}`;
const js = `const j=new URLSearchParams(location.search).get("janela");if(j)document.body.replaceChildren(document.getElementById(j))`;
const html = `<!doctype html><html lang="pt-BR"><meta charset="utf-8"><title>TermPad · janelas do instalador</title><style>${css}</style><body>${secoes
  .map(([id, nome, js]) => `<h1>${nome}</h1>${js.map(([t, nota, w], i) => `<section id="${id}-${String(i + 1).padStart(2, "0")}"><header><b>Janela ${i + 1} · ${t}</b><p>${nota}</p></header>${w}</section>`).join("")}`)
  .join("")}<script>${js}</script></body></html>\n`;
writeFileSync(join(here, "janelas.html"), html);

const perfil = mkdtempSync(join(tmpdir(), "termpad-janelas-"));
try {
  for (const [id, , lista] of secoes) {
    for (let i = 1; i <= lista.length; i++) {
      const nome = `${id}-${String(i).padStart(2, "0")}`;
      execFileSync("/Applications/Google Chrome.app/Contents/MacOS/Google Chrome", ["--headless", "--disable-gpu", `--user-data-dir=${perfil}`, "--window-size=900,720", "--hide-scrollbars", `--screenshot=${join(here, `${nome}.png`)}`, `${pathToFileURL(join(here, "janelas.html"))}?janela=${nome}`], { stdio: "ignore", timeout: 60_000 });
    }
  }
} finally {
  rmSync(perfil, { recursive: true, force: true });
}
