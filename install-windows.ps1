# Instalador do termpad em 1 linha (Windows 10 e 11 de 64 bits). Cole no PowerShell, sem administrador:
#
#   irm https://raw.githubusercontent.com/Seraphim82/termpad/main/install-windows.ps1 | iex
#
# O que ele faz, nesta ordem (e nada além disso):
#   1. confere que é Windows de 64 bits (x64) e que a janela NÃO é de administrador;
#   2. se você aceitar, baixa o pacote pronto da última versão (já traz o Node.js), confere o SHA-256 e testa;
#   3. instala em %LOCALAPPDATA%\TermPad. Já existe? Troca só o programa; se der errado, a versão anterior volta;
#   4. põe essa pasta no PATH da sua conta, para o comando termpad funcionar em qualquer janela;
#   5. abre o instalador guiado, que pergunta cada passo e termina no QR.
#
# Não pede administrador e não muda antivírus, firewall nem a política de execução do PowerShell.
# Pasta diferente: $env:TERMPAD_DIR = 'D:\TermPad' (antes da linha).
#
# Tudo fica dentro de uma função: se o download for cortado no meio, nada roda pela metade.

function Install-TermPad {
  $ErrorActionPreference = 'Stop'
  $ProgressPreference = 'SilentlyContinue' # a barra do PowerShell 5.1 deixa o download muito lento
  $langBefore = $env:TERMPAD_LANG
  if ($env:TERMPAD_LANG -notin 'pt', 'en') { $env:TERMPAD_LANG = if ((Get-UICulture).Name -like 'pt*') { 'pt' } else { 'en' } }

  # Textos em pares: português e depois inglês.
  function T([string]$pt, [string]$en) { if ($env:TERMPAD_LANG -eq 'en') { $en } else { $pt } }
  function Say([string]$pt, [string]$en) { Write-Host (T $pt $en) }
  function Fail([string]$pt, [string]$en) { throw [InvalidOperationException]::new((T $pt $en)) }
  function AskYes([string]$pt, [string]$en) {
    try { $answer = Read-Host ((T $pt $en) + ' ' + (T '[S/n]' '[Y/n]')) } catch { return $false } # sem teclado: não
    return $answer -match '^\s*($|[sSyY])'
  }
  # Programa externo sem mostrar a saída: devolve só o código.
  function Quiet([string]$file, [string[]]$arguments, [string]$folder) {
    $ErrorActionPreference = 'Continue'
    Push-Location -LiteralPath $folder
    try { & $file @arguments 2>&1 | Out-Null; return $LASTEXITCODE } finally { Pop-Location }
  }
  # O Windows não troca pasta com arquivo em uso, e o antivírus pode segurar um por instantes: tenta por 15 s.
  function MoveFolder([string]$from, [string]$to) {
    for ($i = 0; ; $i++) {
      try { [IO.Directory]::Move($from, $to); return } catch { if ($i -ge 60) { throw }; Start-Sleep -Milliseconds 250 }
    }
  }

  $work = $null
  $pending = $false # troca pela metade: a versão anterior está só em $work
  try {
    Write-Host ''
    Say '=== Instalador do termpad (Windows) ===' '=== termpad installer (Windows) ==='
    Write-Host ''

    if ($env:OS -ne 'Windows_NT') { Fail 'Este instalador é para Windows. No Mac use o install.sh; no Linux, o install-linux.sh.' 'This installer is for Windows. On a Mac use install.sh; on Linux, install-linux.sh.' }
    $arch = if ($env:PROCESSOR_ARCHITEW6432) { $env:PROCESSOR_ARCHITEW6432 } else { $env:PROCESSOR_ARCHITECTURE }
    if ($arch -ne 'AMD64') { Fail "O termpad para Windows precisa de um processador x64 de 64 bits (este é $arch)." "termpad for Windows needs a 64-bit x64 processor (this one is $arch)." }
    $me = [Security.Principal.WindowsPrincipal]::new([Security.Principal.WindowsIdentity]::GetCurrent())
    if ($me.IsInRole([Security.Principal.WindowsBuiltInRole]::Administrator)) { Fail 'Esta janela é de administrador. Abra o PowerShell normal e cole de novo: o termpad vive na sua conta.' 'This is an administrator window. Open a normal PowerShell and paste it again: termpad lives in your account.' }

    $dir = if ($env:TERMPAD_DIR) { $env:TERMPAD_DIR.TrimEnd('\') } else { Join-Path $env:LOCALAPPDATA 'TermPad' }
    if ($dir -notmatch '^[A-Za-z]:\\[^\\]') { Fail 'TERMPAD_DIR precisa ser um caminho completo, como D:\TermPad.' 'TERMPAD_DIR must be a full path, such as D:\TermPad.' }
    $installed = Test-Path -LiteralPath (Join-Path $dir 'pacote.json') -PathType Leaf
    if (Test-Path -LiteralPath $dir) {
      if ((Get-Item -LiteralPath $dir -Force).Attributes -band [IO.FileAttributes]::ReparsePoint) { Fail "$dir é um atalho para outra pasta. Escolha outra com TERMPAD_DIR." "$dir is a link to another folder. Choose another one with TERMPAD_DIR." }
      if (-not $installed -and @(Get-ChildItem -LiteralPath $dir -Force | Select-Object -First 1).Count) { Fail "$dir já existe e não é do termpad. Escolha outra pasta com TERMPAD_DIR." "$dir already exists and is not termpad. Choose another folder with TERMPAD_DIR." }
    }
    $service = Join-Path $HOME '.termpad\windows-service\config.json'
    $running = Test-Path -LiteralPath $service -PathType Leaf
    if ($running -and $env:TERMPAD) { Fail 'Esta é uma aba do termpad, e ela fecharia no meio da troca. Rode aqui o termpad.cmd update, ou cole a linha no PowerShell do próprio computador.' 'This is a termpad tab, and it would close halfway through. Run termpad.cmd update here, or paste the line in PowerShell on the computer itself.' }

    if ($installed) {
      Say "O termpad já está em $dir. As abas abertas nele vão fechar; a senha de acesso e as configurações ficam." "termpad is already in $dir. Its open tabs will close; the access token and the settings stay."
      $ok = AskYes 'Baixar a versão mais nova e trocar?' 'Download the newest version and replace it?'
    } else { $ok = AskYes "Baixar e instalar o termpad em ${dir}?" "Download and install termpad in ${dir}?" }
    if (-not $ok) { Fail 'Nada foi instalado.' 'Nothing was installed.' }

    # Ao lado do destino: a troca é só mudar nomes.
    $parent = Split-Path -Parent $dir
    New-Item -ItemType Directory -Path $parent -Force | Out-Null
    $work = Join-Path $parent ('.termpad-instalando-' + [Guid]::NewGuid().ToString('N').Substring(0, 8))
    New-Item -ItemType Directory -Path $work | Out-Null
    $base = if ($env:TERMPAD_PACOTE_URL) { $env:TERMPAD_PACOTE_URL } else { 'https://github.com/Seraphim82/termpad/releases/latest/download' } # TERMPAD_PACOTE_URL: só para os testes
    $file = 'termpad-win32-x64.zip'
    $zip = Join-Path $work $file

    Say 'Baixando o termpad…' 'Downloading termpad…'
    try {
      [Net.ServicePointManager]::SecurityProtocol = [Net.ServicePointManager]::SecurityProtocol -bor [Net.SecurityProtocolType]::Tls12
      Invoke-WebRequest -UseBasicParsing -Uri "$base/$file" -OutFile $zip
      Invoke-WebRequest -UseBasicParsing -Uri "$base/$file.sha256" -OutFile "$zip.sha256"
    } catch { Fail 'Não consegui baixar o termpad. Confira a internet e tente de novo. Nada foi alterado.' 'Could not download termpad. Check the internet and try again. Nothing was changed.' }
    $expected = ([IO.File]::ReadAllText("$zip.sha256").Trim() -split '\s+')[0]
    if ($expected -notmatch '^[0-9a-fA-F]{64}$' -or (Get-FileHash -LiteralPath $zip -Algorithm SHA256).Hash -ne $expected) { Fail 'O arquivo baixado não confere com o SHA-256. Nada foi instalado.' 'The downloaded file does not match its SHA-256. Nothing was installed.' }
    Say '✅ Arquivo conferido (SHA-256)' '✅ File checked (SHA-256)'

    $tar = Join-Path $env:SystemRoot 'System32\tar.exe'
    if (Test-Path -LiteralPath $tar) { if ((Quiet $tar @('-xf', $file) $work) -ne 0) { Fail 'Não consegui abrir o pacote. Nada foi instalado.' 'Could not open the package. Nothing was installed.' } }
    else { Expand-Archive -LiteralPath $zip -DestinationPath $work }
    $new = Join-Path $work 'termpad'
    $node = Join-Path $new 'runtime\node.exe'
    if (-not (Test-Path -LiteralPath $node) -or (Quiet $node @('-e', "require('node-pty')") $new) -ne 0) { Fail 'O pacote baixado não funciona neste Windows. Nada foi instalado.' 'The downloaded package does not run on this Windows. Nothing was installed.' }

    $old = $null
    if (Test-Path -LiteralPath $dir) {
      if ($running) {
        Say 'Parando o termpad…' 'Stopping termpad…'
        # Só para: a configuração do serviço (endereço e porta) fica para a versão nova.
        $stop = "const m = await import('./src/service-windows.ts'); await new m.WindowsService().stop(false)"
        if ((Quiet $node @('--input-type=module', '-e', $stop) $new) -ne 0) { Fail 'Não consegui parar o termpad que está ligado. Nada foi trocado.' 'Could not stop the running termpad. Nothing was replaced.' }
      }
      $old = Join-Path $work 'anterior'
      try { MoveFolder $dir $old; $pending = $true } catch {
        if ($running) { Quiet (Join-Path $dir 'runtime\node.exe') @('src\service.ts', 'install') $dir | Out-Null }
        Fail "Não consegui trocar $dir (algum programa está usando a pasta?). A versão anterior continua lá." "Could not replace $dir (is a program using the folder?). The previous version is still there."
      }
    }
    try { MoveFolder $new $dir } catch {
      if ($old) { MoveFolder $old $dir; $pending = $false; if ($running) { Quiet (Join-Path $dir 'runtime\node.exe') @('src\service.ts', 'install') $dir | Out-Null } }
      Fail "Não consegui criar $dir. Nada foi trocado." "Could not create $dir. Nothing was replaced."
    }
    $node = Join-Path $dir 'runtime\node.exe'
    if ($running) {
      Push-Location -LiteralPath $dir
      try { & $node 'src\service.ts' 'install'; $code = $LASTEXITCODE } finally { Pop-Location }
      if ($code -ne 0) {
        if ($old) {
          Quiet $node @('--input-type=module', '-e', $stop) $dir | Out-Null
          MoveFolder $dir (Join-Path $work 'falhou')
          MoveFolder $old $dir
          $pending = $false
          Quiet $node @('src\service.ts', 'install') $dir | Out-Null
          Fail 'A versão nova não ligou, e a anterior voltou para o lugar.' 'The new version did not start, and the previous one was put back.'
        }
        Fail 'O termpad foi instalado, mas não ligou. Veja ~\.termpad\server.err.log.' 'termpad was installed but did not start. See ~\.termpad\server.err.log.'
      }
      Say "✅ Atualizado em $dir" "✅ Updated in $dir"
    } else {
      Say "✅ Instalado em $dir" "✅ Installed in $dir"
      Write-Host ''
      Push-Location -LiteralPath $dir
      try { & $node 'src\setup.ts' } finally { Pop-Location }
    }

    $pending = $false
    if ($old) {
      $env:TP_DIR = $dir; $env:TP_WORK = $work
      $clean = "const m = await import('./src/package-windows.ts'); m.discardLeftover(process.env.TP_DIR, process.env.TP_WORK, console.log, 'committed')"
      Push-Location -LiteralPath $dir
      try { & $node '--input-type=module' '-e' $clean; $work = $null } finally { Pop-Location; Remove-Item Env:TP_DIR, Env:TP_WORK }
    }

    # O comando termpad em qualquer janela nova; e nesta, sem precisar reabrir.
    $env:TP_DIR = $dir
    $path = "const m = await import('./src/windows-path.ts'); m.setUserPath(process.env.TP_DIR, true)"
    $command = 'termpad'
    if ((Quiet $node @('--input-type=module', '-e', $path) $dir) -ne 0) { $command = "& `"$dir\termpad.cmd`"" }
    elseif (($env:Path -split ';') -notcontains $dir) { $env:Path = $env:Path.TrimEnd(';') + ';' + $dir }
    Remove-Item Env:TP_DIR
    Write-Host ''
    Say "Mostrar um QR novo:     $command qr" "Show a new QR:      $command qr"
    Say "Para atualizar depois:  $command update" "To update later:    $command update"
    Say "Para desinstalar:       $command uninstall" "To uninstall:       $command uninstall"
  } catch {
    Write-Host ''
    Write-Host ('❌ ' + $_.Exception.Message) -ForegroundColor Red
  } finally {
    if ($pending) { Say "⚠️ A versão anterior está guardada em $work\anterior. Não apague: mova essa pasta de volta para $dir." "⚠️ The previous version is kept in $work\anterior. Do not delete it: move that folder back to $dir." }
    elseif ($work -and (Test-Path -LiteralPath $work)) { Remove-Item -LiteralPath $work -Recurse -Force -ErrorAction SilentlyContinue }
    $env:TERMPAD_LANG = $langBefore
  }
}

Install-TermPad
