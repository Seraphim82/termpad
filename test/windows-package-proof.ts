/** Manual Windows proof fixtures; never publishes or changes the installed package/service.
 * node test/windows-package-proof.ts prepare <zip> <output>
 * node test/windows-package-proof.ts serve <output>   (loopback :18765)
 */
import { execFileSync } from 'node:child_process';
import { createHash } from 'node:crypto';
import { createServer } from 'node:http';
import { cpSync, mkdirSync, mkdtempSync, readFileSync, rmSync, writeFileSync } from 'node:fs';
import { tmpdir } from 'node:os';
import { join, resolve } from 'node:path';
import { pathToFileURL } from 'node:url';
import { PowerShell } from '../src/windows-service-tools.ts';

const name = 'termpad-win32-x64.zip';
const [mode, input, output] = process.argv.slice(2);
if (mode === 'prepare' && input && output) {
  const work = mkdtempSync(join(tmpdir(),'termpad-proof-'));
  const zip = resolve(input), dest = resolve(output);
  try {
    if(process.platform === 'win32') new PowerShell().json(`Add-Type -AssemblyName System.IO.Compression.FileSystem; [IO.Compression.ZipFile]::ExtractToDirectory($d.zip,$d.dest); $true | ConvertTo-Json`,{zip,dest:work},120000);
    else execFileSync('/usr/bin/unzip',['-q',zip,'-d',work]);
    const app=join(work,'termpad');
    const pkg=JSON.parse(readFileSync(join(app,'package.json'),'utf8'));
    const marker=JSON.parse(readFileSync(join(app,'pacote.json'),'utf8'));
    for(const [i,kind] of ['good','broken','bad-sum'].entries()) {
      const dir=join(dest,kind); mkdirSync(dir,{recursive:true});
      const version=`9.0.${i+1}`;
      writeFileSync(join(app,'pacote.json'),JSON.stringify({...marker,version,commit:String(i+1).repeat(40)}));
      writeFileSync(join(app,'package.json'),JSON.stringify({...pkg,version}));
      if(kind==='broken') writeFileSync(join(app,'src','main.ts'),"throw new Error('Broken package proof');\n");
      const archive=join(dir,name); rmSync(archive,{force:true});
      if(process.platform==='win32')new PowerShell().json(`Add-Type -AssemblyName System.IO.Compression.FileSystem; [IO.Compression.ZipFile]::CreateFromDirectory($d.app,$d.zip,[IO.Compression.CompressionLevel]::Optimal,$true); $true | ConvertTo-Json`,{app,zip:archive},120000);
      else execFileSync('/usr/bin/zip',['-qr',archive,'termpad'],{cwd:work});
      cpSync(join(app,'pacote.json'),join(dir,'termpad-win32-x64.json'));
      const sum=kind==='bad-sum'?'0'.repeat(64):createHash('sha256').update(readFileSync(archive)).digest('hex');
      writeFileSync(archive+'.sha256',`${sum}  ${name}\n`);
    }
    console.log(dest);
  } finally {rmSync(work,{recursive:true,force:true});}
} else if(mode==='ui' && input && output && ['good','broken','bad-sum','release'].includes(output)) {
  if(process.platform!=='win32')throw new Error('UI proof: Windows only');
  // Run with the copied Node outside the installation, from an independent PowerShell window.
  const {WindowsService}=await import(pathToFileURL(join(resolve(input),'src','service-windows.ts')).href);
  const service=new WindowsService();
  const config=service.config();
  if(!config || resolve(config.cwd).toLowerCase()!==resolve(input).toLowerCase())throw new Error('Service folder mismatch');
  await service.stop(false);
  if(output==='release')delete config.env.TERMPAD_PACOTE_URL;
  else config.env.TERMPAD_PACOTE_URL=`http://127.0.0.1:18765/${output}`;
  writeFileSync(service.configPath,JSON.stringify(config),{flush:true});
  await service.start();
  console.log('Canal de prova configurado; serviço reiniciado.');
} else if(mode==='serve' && input) {
  const root=resolve(input);
  createServer((req,res)=>{
    const match=/^\/(good|broken|bad-sum)\/(termpad-win32-x64\.(?:json|zip(?:\.sha256)?))$/.exec(req.url??'');
    if(!match)return void res.writeHead(404).end();
    try {res.end(readFileSync(join(root,match[1]!,match[2]!)));} catch {res.writeHead(404).end();}
  }).listen(18765,'127.0.0.1',()=>console.log('http://127.0.0.1:18765/{good,broken,bad-sum} (Ctrl+C para parar)'));
} else throw new Error('Uso: prepare <zip> <output> | serve <output> | ui <app> <good|broken|bad-sum|release>');
