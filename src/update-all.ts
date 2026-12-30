/** Atualização pelo app: preparação isolada, troca reversível e trabalhador fora do serviço. */
import { execFileSync, spawn } from 'node:child_process';
import { chmodSync, closeSync, cpSync, existsSync, mkdtempSync, openSync, readFileSync, realpathSync, rmSync, symlinkSync, writeFileSync } from 'node:fs';
import { delimiter, dirname, join, resolve } from 'node:path';
import { homedir } from 'node:os';
import { fileURLToPath } from 'node:url';
import { applyUpdate, stopPackageService, detachedCommand, downloadUpdate, installedMarker, RELEASE_URL, restartService, serviceEnv, UpdateError } from './package-update.ts';
import { Maintenance } from './maintenance.ts';
import type { RedeployStartResult } from './redeploy.ts';
import { applyGitUpdate, INTERRUPTED } from './git-update.ts';

const logNothing = (_line: string) => {};
/** Reserva no fim do PATH: o npm mora ao lado do Node em uso, e fora do serviço (systemd-run) essa pasta pode faltar (nvm, por exemplo). */
export const npmEnv = (env: NodeJS.ProcessEnv = process.env): NodeJS.ProcessEnv => ({ ...env, PATH: [env.PATH, dirname(process.execPath)].filter(Boolean).join(delimiter) });
/** Não modifica a cópia em uso, nem suas refs. O npm roda só na cópia candidata. */
export async function prepareGitUpdate(project: string, log = logNothing, install = (next: string) => {
  execFileSync('npm', ['ci'], { cwd: next, env: npmEnv(), stdio: 'ignore', timeout: 600_000 });
}): Promise<string | null> {
  if (existsSync(join(project, '.git', 'termpad-update.json'))) throw new UpdateError(INTERRUPTED);
  const git = (cwd: string, ...args: string[]) => execFileSync('git', args, { cwd, encoding: 'utf8', env: { ...process.env, GIT_TERMINAL_PROMPT: '0' }, stdio: ['ignore', 'pipe', 'pipe'], timeout: 120_000 }).trim();
  if (git(project, 'status', '--porcelain', '--untracked-files=no')) throw new UpdateError('Há alterações locais nesta cópia. Guarde-as antes de atualizar. Nada foi alterado.');
  const work = mkdtempSync(join(dirname(project), '.termpad-instalando.'));
  const next = join(work, 'termpad');
  try {
    const branch = git(project, 'symbolic-ref', '--short', 'HEAD');
    const remote = git(project, 'config', `branch.${branch}.remote`);
    const ref = git(project, 'config', `branch.${branch}.merge`);
    if (remote === '.' || !ref.startsWith('refs/heads/')) throw Error('upstream');
    const url = git(project, 'remote', 'get-url', remote);
    git(project, 'clone', '--no-hardlinks', '--', project, next);
    git(next, 'remote', 'set-url', 'origin', url);
    try { git(next, 'fetch', '--no-tags', 'origin', ref); }
    catch { throw new UpdateError('Não consegui baixar a atualização. Nada foi alterado.'); }
    const before = git(project, 'rev-parse', 'HEAD');
    const after = git(next, 'rev-parse', 'FETCH_HEAD');
    try { git(next, 'merge-base', '--is-ancestor', before, after); }
    catch { throw new UpdateError('O histórico local é diferente do publicado. Nada foi alterado.'); }
    if (before === after) { rmSync(work, { recursive: true, force: true }); return null; }
    git(next, 'checkout', '-B', branch, after);
    git(next, 'config', `branch.${branch}.remote`, 'origin');
    git(next, 'config', `branch.${branch}.merge`, ref);
    log('Preparando dependências da versão nova…');
    try { install(next); } catch { throw new UpdateError('A instalação das dependências falhou. A versão anterior continua funcionando.'); }
    // Outra ferramenta pode ter editado a cópia enquanto o download acontecia.
    if (git(project, 'rev-parse', 'HEAD') !== before || git(project, 'status', '--porcelain', '--untracked-files=no')) {
      throw new UpdateError('A cópia recebeu alterações locais durante a atualização. Nada foi alterado.');
    }
    writeFileSync(join(work, 'before'), before);
    return work;
  } catch (err) {
    rmSync(work, { recursive: true, force: true });
    throw err instanceof UpdateError ? err : new UpdateError('Não consegui conferir esta cópia Git e seu histórico. Nada foi alterado.');
  }
}

export interface UpdateAllDeps {
  platform?: NodeJS.Platform;
  prepare?: () => Promise<string | null>;
  apply?: (work: string) => Promise<boolean>;
  deploy?: () => void;
  log?: (line: string) => void;
  /** Terminou sem fazer tudo (voltou atrás, o app não foi reinstalado) ou não havia nada novo: a próxima tentativa espera menos. */
  onFailed?: () => void;
}
export async function performUpdateAll(project: string, deps: UpdateAllDeps = {}): Promise<string> {
  const log = deps.log ?? logNothing;
  const packaged = installedMarker(project);
  const work = await (deps.prepare ?? (() => packaged ? downloadUpdate(project, RELEASE_URL, log) : prepareGitUpdate(project, log)))();
  if (work) {
    // Servidor aberto à mão (npm start): reiniciar aqui instalaria um serviço que a pessoa não pediu, talvez por cima de outro.
    if (!deps.apply && serviceEnv(project) === null) {
      rmSync(work, { recursive: true, force: true });
      throw new UpdateError('Este servidor foi aberto à mão, sem o serviço. Atualize pelo computador com npm run update. Nada foi alterado.');
    }
    const apply = deps.apply ?? ((dir: string) => {
      const previousEnv = serviceEnv(project);
      const restart = () => restartService(project, { previousEnv, nodePath: packaged ? join(project, 'runtime', 'bin', 'node') : process.execPath });
      return packaged ? applyUpdate(project, dir, restart, log, () => null, () => stopPackageService()) : applyGitUpdate(project, dir, restart);
    });
    const ok = await apply(work);
    if (!ok) deps.onFailed?.();
    if (!ok) return 'A versão nova não ligou, então o TermPad ficou na versão anterior. Pode continuar usando e tentar de novo mais tarde.';
  }
  const server = work ? 'Servidor atualizado' : 'O servidor já está na versão mais nova';
  if ((deps.platform ?? process.platform) !== 'darwin') {
    if (!work) deps.onFailed?.();
    return `${server}. O app do iPad é reinstalado pelo Mac.`;
  }
  try {
    (deps.deploy ?? (() => execFileSync(packaged ? join(project, 'runtime', 'bin', 'node') : process.execPath,
      [join(project, 'src', 'ios-deploy.ts')], { cwd: project, stdio: 'ignore', timeout: 15 * 60_000 })))();
    return `${server}. Tudo certo: app reinstalado.`;
  } catch { deps.onFailed?.(); return `${server}, mas a reinstalação do app falhou. Deixe o iPad desbloqueado, no mesmo Wi-Fi do Mac, e tente reinstalar o app.`; }
}

/** Reutiliza a saída do cgroup já usada pelo atualizador de pacotes. */
export function updateAllCommand(platform: NodeJS.Platform, node: string, script: string, state: string): [string, string[]] {
  const [command, args] = detachedCommand(platform, node, script, state, join(state, 'update-all.log'));
  return [command, args.map((arg) => arg === '--aplicar' ? '--worker' : arg)];
}
export interface UpdateAllRunner {
  start(): Promise<RedeployStartResult>;
  takeResult(): { message: string; finishedAt: number } | null;
}
export function createUpdateAllRunner(project: string, state: string, maintenance = new Maintenance(state), deps: {
  platform?: NodeJS.Platform;
  launchWindows?: typeof import('./package-windows.ts').launchWindowsUpdate;
} = {}): UpdateAllRunner {
  return {
    takeResult: () => maintenance.takeResult(),
    async start() {
      const lock = maintenance.acquire();
      if (!lock.started) return lock;
      maintenance.takeResult(); // resultado de um pedido anterior que ninguém leu: não responde a este
      let worker: string | undefined;
      try {
        if ((deps.platform ?? process.platform) === 'win32' && installedMarker(project)) {
          const launch = deps.launchWindows ?? (await import('./package-windows.ts')).launchWindowsUpdate;
          launch(project,{state,owner:maintenance.owner});
          return {started:true};
        }
        // Os módulos do trabalhador ficam fora da pasta que será trocada/removida.
        worker = mkdtempSync(join(state, 'update-worker-'));
        cpSync(join(project, 'src'), join(worker, 'src'), { recursive: true });
        writeFileSync(join(worker, 'package.json'), '{"type":"module"}', { mode: 0o600 });
        symlinkSync(join(project, 'node_modules'), join(worker, 'node_modules'), 'dir');
        writeFileSync(join(worker, 'job.json'), JSON.stringify({ project: resolve(project), owner: maintenance.owner }), { mode: 0o600 });
        const logFile = join(state, 'update-all.log');
        const fd = openSync(logFile, 'w', 0o600);
        chmodSync(logFile, 0o600);
        const [command, args] = updateAllCommand(process.platform, process.execPath, join(worker, 'src', 'update-all.ts'), state);
        const accepted = await new Promise<boolean>((resolve) => {
          try {
            const child = spawn(command, args, { cwd: homedir(), detached: true, stdio: ['ignore', fd, fd] });
            child.once('error', () => resolve(false));
            if (process.platform === 'linux') child.once('exit', (code) => resolve(code === 0));
            else child.once('spawn', () => { child.unref(); resolve(true); });
          } catch { resolve(false); }
          finally { closeSync(fd); }
        });
        if (accepted) return { started: true };
      } catch { /* mensagem fixa abaixo: nunca retornar saída de comandos */ }
      if (worker) rmSync(worker, { recursive: true, force: true });
      maintenance.finish('Não consegui iniciar a atualização. Nada foi alterado.', true);
      return { started: false, reason: 'spawn_failed' };
    },
  };
}

if (process.argv[2] === '--worker' && process.argv[1] && realpathSync(process.argv[1]) === fileURLToPath(import.meta.url)) {
  const state = process.argv[3]!;
  const maintenance = new Maintenance(state);
  process.env.GIT_TERMINAL_PROMPT = '0';
  const worker = dirname(dirname(fileURLToPath(import.meta.url)));
  try {
    const { project, owner } = JSON.parse(readFileSync(join(worker, 'job.json'), 'utf8')) as { project: string; owner: string };
    maintenance.owner = owner;
    maintenance.claim();
    process.chdir(homedir());
    let failed = false;
    const message = await performUpdateAll(project, { onFailed: () => { failed = true; } });
    maintenance.finish(message, failed);
  } catch (err) {
    maintenance.finish(err instanceof UpdateError ? err.message : 'A atualização falhou. Confira o serviço no computador antes de tentar de novo.', true);
    process.exitCode = 1;
  } finally { rmSync(worker, { recursive: true, force: true }); }
}
