import { test } from 'node:test';
import assert from 'node:assert/strict';
import { readFileSync } from 'node:fs';
import { buildUninstallPlan } from '../src/uninstall.ts';
import { collectServiceEnv } from '../src/launchd.ts';
import { windowsQuote, buildHiddenLauncher, taskNameForSid, PowerShell, matchesIdentity, stopOwnedTree, TASK_REGISTER, ACL_SCRIPT } from '../src/windows-service-tools.ts';
import { restartDelay, servicePlatform } from '../src/windows-supervisor.ts';

test('PowerShell uses absolute executable, encoded constant code and stdin data, never shell', () => {
  const calls: any[] = [];
  const ps = new PowerShell('C:\\Windows', (file, args, options) => {
    calls.push({ file, args, options });
    return { status: 0, stdout: '{"ok":true}', stderr: '' };
  });
  const value = 'João & $(oops) " x';
  assert.deepEqual(ps.json('test', { value }), { ok: true });
  assert.equal(calls[0].file, 'C:\\Windows\\System32\\WindowsPowerShell\\v1.0\\powershell.exe');
  assert.ok(calls[0].args.includes('-EncodedCommand'));
  assert.ok(!calls[0].args.join(' ').includes(value));
  assert.deepEqual(JSON.parse(calls[0].options.input), { value });
  assert.equal(calls[0].options.windowsHide, true);
  assert.equal(calls[0].options.shell, false);
});

test('localized errors, invalid JSON and command failures fail closed', () => {
  for (const result of [{ status: 1, stdout: 'SUCESSO', stderr: '' }, { status: null, stdout: '', stderr: '' }, { status: 0, stdout: 'Êxito', stderr: '' }]) {
    const ps = new PowerShell('C:\\Windows', () => result);
    assert.throws(() => ps.json('query', {}));
  }
});

test('CRT quoting and hidden launcher preserve spaces, accents, ampersand and trailing slash', () => {
  assert.equal(windowsQuote('C:\\João & Maria\\'), '"C:\\João & Maria\\\\"');
  assert.equal(windowsQuote('a"b'), '"a\\"b"');
  const launcher = buildHiddenLauncher('C:\\A & B\\powershell.exe', 'YWJj');
  assert.match(launcher, /, 0, True/);
  assert.doesNotMatch(launcher, /cmd\.exe|ExecutionPolicy|\.ps1/);
  assert.match(launcher, /C:\\A & B/);
});

test('one task per SID, battery and timeout settings, private ACL, no elevated account', () => {
  assert.equal(taskNameForSid('S-1-5-21-42'), taskNameForSid('S-1-5-21-42'));
  assert.notEqual(taskNameForSid('S-1-5-21-42'), taskNameForSid('S-1-5-21-43'));
  assert.match(TASK_REGISTER, /-AtLogOn/);
  assert.match(TASK_REGISTER, /-LogonType Interactive/);
  assert.match(TASK_REGISTER, /-RunLevel Limited/);
  assert.match(TASK_REGISTER, /-AllowStartIfOnBatteries/);
  assert.match(TASK_REGISTER, /-DontStopIfGoingOnBatteries/);
  assert.match(TASK_REGISTER, /-ExecutionTimeLimit \(\[TimeSpan\]::Zero\)/);
  assert.match(TASK_REGISTER, /-MultipleInstances IgnoreNew/);
  assert.match(ACL_SCRIPT, /SetAccessRuleProtection\(\$true,\s*\$false\)/);
});

const id = { pid: 8123, executable: 'C:\\Term Pad\\node.exe', started: '20261230010000.000000+000' };
test('PID reuse or missing executable/start cannot authorize termination', () => {
  assert.ok(matchesIdentity(id, { ...id, executable: id.executable.toUpperCase() }));
  for (const value of [null, { ...id, started: 'other' }, { ...id, executable: 'C:\\other\\node.exe' }, { ...id, pid: 1 }, { ...id, started: '' }]) assert.equal(matchesIdentity(id, value), false);
});

test('stop tree verifies identity again and confirms absence, never all node.exe', () => {
  const killed: number[] = [];
  let live = true;
  stopOwnedTree(id, () => live ? id : null, pid => { killed.push(pid); live = false; });
  assert.deepEqual(killed, [8123]);
  assert.throws(() => stopOwnedTree(id, () => id, () => {}), /stop|parar/i);
  stopOwnedTree(id, () => ({ ...id, started: 'reused' }), () => assert.fail('killed reused PID'));
});

test('bounded crash backoff resets only after a stable run', () => {
  assert.deepEqual([0,1,2,3,4].map(n => restartDelay(n, 10)), [1000,2000,4000,8000,16000]);
  assert.equal(restartDelay(8, 10), null);
  assert.equal(restartDelay(8, 120_000), 1000);
});

test('Mac and Linux dispatch, texts and environment collection stay on existing paths', () => {
  assert.equal(servicePlatform('darwin'), 'mac');
  assert.equal(servicePlatform('linux'), 'linux');
  assert.equal(servicePlatform('win32'), 'windows');
  const service = readFileSync(new URL('../src/service.ts', import.meta.url), 'utf8');
  assert.match(service, /linux \? installLinux\(\) : install\(\)/);
  assert.match(service, /Serviço \$\{SERVICE_LABEL\} parado e removido/);
  assert.deepEqual(collectServiceEnv({ TERMPAD_PORT: '8124' }, [], null, { TERMPAD_HOST: '100.64.0.9' }), { TERMPAD_PORT: '8124', TERMPAD_HOST: '100.64.0.9' });
  const base = { isMac: false, hasServicePlist: false, tailscaleServeUrl: null, hooksInstalled: false, stateDirExists: true };
  assert.deepEqual(buildUninstallPlan({ ...base, hasWindowsService: true }), ['service', 'state']);
  assert.deepEqual(buildUninstallPlan({ ...base, isMac: true, hasWindowsService: true }), ['state']);
});

import { mkdtempSync, rmSync, writeFileSync, existsSync } from 'node:fs';
import { tmpdir } from 'node:os';
import { join } from 'node:path';
import { WindowsService } from '../src/service-windows.ts';
import { CURRENT_SID, TASK_QUERY, TASK_REGISTER as REGISTER, TASK_START, TASK_DISABLE, TASK_DELETE, STOP_TREE, QUERY_PROCESS } from '../src/windows-service-tools.ts';
import { jobCommand, JOB_SOURCE } from '../src/windows-job.ts';

function fixture() {
  const home = mkdtempSync(join(tmpdir(), 'termpad-windows-'));
  const calls: {script: string; data: any; args: string[]}[] = [];
  let task: any = null;
  let stuck = false;
  let listening = true;
  const processes = new Map<number, typeof id>();
  const sid = 'S-1-5-21-4242';
  const ps = new PowerShell('C:\\Windows', (_file, args, options) => {
    const script = Buffer.from(args.at(-1)!, 'base64').toString('utf16le');
    const data = JSON.parse(options.input);
    calls.push({script, data, args});
    let out: any = true;
    if (script.endsWith(CURRENT_SID)) out = sid;
    else if (script.endsWith(TASK_QUERY)) out = task;
    else if (script.endsWith(REGISTER)) task = { state: 'Ready', execute: data.wscript, arguments: data.arguments, user: data.sid };
    else if (script.endsWith(TASK_DELETE)) task = null;
    else if (script.endsWith(QUERY_LISTENER)) out = listening;
    else if (script.endsWith(QUERY_PROCESS)) out = processes.get(data.pid) ?? null;
    else if (script.endsWith(STOP_TREE)) { if (!stuck) processes.clear(); }
    else if (script.endsWith(TASK_START)) {
      const c = service.config()!;
      const supervisor = { ...id, pid: 9001, executable: c.node };
      const server = { ...id, pid: 9002, executable: c.node };
      processes.set(9001, supervisor); processes.set(9002, server);
      writeFileSync(join(service.dir, 'runtime.json'), JSON.stringify({supervisor, server, state: 'running'}));
    }
    return { status: 0, stdout: JSON.stringify(out), stderr: '' };
  });
  const service = new WindowsService({ home, node: 'C:\\Program Files\\TermPad & João\\node.exe', project: 'C:\\TermPad & João', ps, sleep: async () => {} });
  return { service, calls, processes, setListening: (value: boolean) => { listening = value; }, setStuck: () => { stuck = true; }, setTask: (t: any) => { task = t; }, cleanup: () => rmSync(home, {recursive: true, force: true}) };
}

test('install/start/status/restart/uninstall use injected executables; secrets only in protected config', async () => {
  const f = fixture();
  try {
    const secret = 'fixture-only-service-value';
    await f.service.install({ TERMPAD_HOST: '127.0.0.1', TERMPAD_PORT: '18991', TERMPAD_TOKEN: secret });
    assert.equal(f.service.config()!.env.TERMPAD_TOKEN, secret);
    assert.equal((await f.service.status()).running, true);
    for (const call of f.calls) {
      assert.ok(!call.args.join(' ').includes(secret));
      assert.ok(!JSON.stringify(call.data).includes(secret));
    }
    const acl = f.calls.findIndex(c => c.script.endsWith(ACL_SCRIPT));
    const register = f.calls.findIndex(c => c.script.endsWith(REGISTER));
    assert.ok(acl >= 0 && acl < register);
    const launcher = readFileSync(join(f.service.dir, 'launch.vbs'));
    assert.equal(launcher.readUInt16LE(0), 0xfeff, 'Unicode WScript source');
    assert.ok(!launcher.toString('utf16le').includes(secret));
    await f.service.restart();
    assert.equal((await f.service.status()).running, true);
    const disabled = f.calls.findIndex(c => c.script.endsWith(TASK_DISABLE));
    const killed = f.calls.findIndex(c => c.script.endsWith(STOP_TREE));
    assert.ok(disabled < killed);
    await f.service.stop(true);
    assert.equal(existsSync(f.service.configPath), false);
    assert.deepEqual(await f.service.status(), { installed: false, running: false, state: 'not-installed', pid: undefined });
  } finally { f.cleanup(); }
});

test('hung service prevents removal of config and process identities', async () => {
  const f = fixture();
  try {
    await f.service.install({}); f.setStuck();
    await assert.rejects(f.service.stop(true), /ainda está rodando|still running/);
    assert.ok(existsSync(f.service.configPath));
    assert.ok(!f.calls.some(c => c.script.endsWith(TASK_DELETE)));
  } finally { f.cleanup(); }
});

test('PID reuse is not a running service and is never killed', async () => {
  const f = fixture();
  try {
    await f.service.install({});
    for (const [pid, process] of f.processes) f.processes.set(pid, {...process, started: 'reused'});
    assert.equal((await f.service.status()).running, false);
    await f.service.stop(true);
    assert.ok(!f.calls.some(c => c.script.endsWith(STOP_TREE)));
  } finally { f.cleanup(); }
});

test('task collision refuses install before config/ACL changes', async () => {
  const f = fixture();
  try {
    f.setTask({state: 'Running', execute: 'C:\\other.exe', arguments: 'something', user: 'S-1-5-21-4242'});
    await assert.rejects(f.service.install({}), /outra instalação|another installation/);
    assert.equal(existsSync(f.service.configPath), false);
    assert.ok(!f.calls.some(c => c.script.endsWith(ACL_SCRIPT)));
  } finally { f.cleanup(); }
});

test('native job assigns suspended child before resume and keeps kill-on-close handle noninheritable', () => {
  assert.match(JOB_SOURCE, /limits.Basic.Flags=0x2000/);
  assert.match(JOB_SOURCE, /CreateJobObject\(IntPtr.Zero,null\)/);
  assert.match(JOB_SOURCE, /0x08000004/); // CREATE_NO_WINDOW | CREATE_SUSPENDED
  assert.ok(JOB_SOURCE.indexOf('AssignProcessToJobObject(job,child.process)') < JOB_SOURCE.indexOf('public static void Resume()'));
  const command = jobCommand({ executable: 'C:\\Nó & de\\node.exe', commandLine: '"node.exe" "main.ts"', cwd: 'C:\\A & B', pipe: false, record: 'record.json', stop: 'stop', config: 'config.json' });
  assert.ok(command.length < 32767, `Windows command line too long: ${command.length}`);
  const script = Buffer.from(command, 'base64').toString('utf16le');
  assert.match(script, /finally \{ \[TermPadJob\]::Close\(\)/);
  assert.ok(script.indexOf('WriteAllText') < script.indexOf('[TermPadJob]::Resume()'));
  assert.equal((script.match(/Test-Path -LiteralPath \$d.stop/g) ?? []).length, 2);
});

import { rotateWindowsToken } from '../src/service-windows.ts';
import { readJson } from '../src/windows-supervisor.ts';

test('rotation stops verified processes before generating and restarts with private token', async () => {
  const f = fixture();
  try {
    await f.service.install({});
    const result = await rotateWindowsToken(f.service, file => {
      assert.equal(f.processes.size, 0, 'old token cannot remain in a running server');
      writeFileSync(file, 'fixture-new-value');
      return 'fixture-new-value';
    }, {});
    assert.equal(result.token, 'fixture-new-value');
    assert.equal(result.restarted, true);
    assert.equal((await f.service.status()).running, true);
  } finally { f.cleanup(); }
});

test('rotation refuses fixed service/environment token before generation or stopping', async () => {
  for (const fixedInService of [true, false]) {
    const f = fixture();
    try {
      await f.service.install(fixedInService ? { TERMPAD_TOKEN: 'fixture-fixed-value' } : {});
      const before = f.calls.length;
      await assert.rejects(rotateWindowsToken(f.service, () => assert.fail('generated token'), fixedInService ? {} : { TERMPAD_TOKEN: 'fixture-env-value' }), /TERMPAD_TOKEN/);
      assert.equal(f.calls.length, before);
    } finally { f.cleanup(); }
  }
});

test('rotation fails closed if the old server cannot stop', async () => {
  const f = fixture();
  try {
    await f.service.install({}); f.setStuck();
    await assert.rejects(rotateWindowsToken(f.service, () => assert.fail('generated token'), {}));
  } finally { f.cleanup(); }
});

test('malformed private JSON does not disclose token excerpts in errors', () => {
  const f = fixture();
  try {
    f.service.preparePrivateState();
    writeFileSync(f.service.configPath, '{"TERMPAD_TOKEN":"fixture-secret-value", broken');
    assert.throws(() => readJson(f.service.configPath), error => {
      assert.ok(!String(error).includes('fixture-secret-value'));
      return true;
    });
  } finally { f.cleanup(); }
});

import { PS_PREFIX, QUERY_LISTENER } from '../src/windows-service-tools.ts';

test('stdin JSON is decoded as UTF-8 regardless of Windows console code page', () => {
  assert.match(PS_PREFIX, /StreamReader.*OpenStandardInput.*UTF8Encoding/);
  assert.doesNotMatch(PS_PREFIX, /Console\]::In\.ReadToEnd/);
});

test('a live Node process without its listening socket is starting, not running', async () => {
  const f = fixture();
  try {
    await f.service.install({ TERMPAD_PORT: '18991' });
    f.setListening(false);
    const status = await f.service.status();
    assert.equal(status.running, false);
    assert.equal(status.state, 'starting');
    const request = f.calls.filter(c => c.script.endsWith(QUERY_LISTENER)).at(-1)!;
    assert.equal(request.data.port, 18991);
    assert.equal(request.data.pid, 9002);
  } finally { f.cleanup(); }
});

test('scheduler retries an unexpected supervisor crash, while a deliberate crash-loop cutoff is final', () => {
  assert.match(TASK_REGISTER, /-RestartCount 3 -RestartInterval \(New-TimeSpan -Minutes 1\)/);
  const supervisor = readFileSync(new URL('../src/windows-supervisor.ts', import.meta.url), 'utf8');
  assert.match(supervisor, /if \(delay === null\) \{[\s\S]*?process.exitCode = 0/);
  assert.match(supervisor, /if \(!matchesIdentity\(bootstrap, self\)\)/);
});

import { statusWindows } from '../src/service-windows.ts';
import { idioma, setIdioma } from '../src/idioma.ts';

test('status describes Windows states in Portuguese and English with no raw state identifiers', async () => {
  const previous = idioma();
  const exitCode = process.exitCode;
  const original = console.log;
  const messages: string[] = [];
  console.log = (message: string) => { messages.push(message); };
  try {
    for (const language of ['pt', 'en'] as const) {
      setIdioma(language);
      await statusWindows({ status: async () => ({ installed: false, running: false, state: 'not-installed' }) });
      assert.equal(process.exitCode, 1);
    }
    assert.match(messages[0]!, /não instalado/);
    assert.match(messages[1]!, /not installed/);
    assert.ok(messages.every(message => !message.includes('not-installed')));
  } finally {
    console.log = original; process.exitCode = exitCode; setIdioma(previous);
  }
});
