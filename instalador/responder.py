"""Roda um comando num terminal de verdade e responde às perguntas [S/n] e "Aperte Enter" (teste do instalador na CI).
Uso: RESPOSTA=s python3 responder.py <comando...>   (sem RESPOSTA: só Enter)
SAIDA_SEGURA=1 omite toda a saída capturada; EXIGIR_QR=1 também exige o QR no terminal.
RESPONDER_TIMEOUT define o limite em segundos (padrão: 120)."""
import os, pty, re, select, signal, sys, time

ANSI = re.compile(rb"\x1b\[[0-9;?]*[A-Za-z]")
answer = os.environ.get("RESPOSTA", "").encode() + b"\r"
timeout = int(os.environ.get("RESPONDER_TIMEOUT", "120"))
if not 1 <= timeout <= 1800:
    sys.exit("RESPONDER_TIMEOUT precisa estar entre 1 e 1800 segundos.")
pid, fd = pty.fork()
if pid == 0:
    os.execvp(sys.argv[1], sys.argv[1:])
out, done, end = b"", 0, time.time() + timeout
timed_out = False
while True:
    if time.time() > end:
        os.killpg(pid, signal.SIGKILL)
        timed_out = True
        print(f"\n❌ O comando não terminou em {timeout} segundos.")
        break
    if select.select([fd], [], [], 0.4)[0]:
        try:
            data = os.read(fd, 65536)
        except OSError:
            break
        if not data:
            break
        out += data
    elif re.search(rb"\[(S/n|s/N|Y/n|y/N)\]:?$|(Aperte|Press) Enter[^\n]*$", ANSI.sub(b"", out[done:]).rstrip()):
        os.write(fd, answer)
        done = len(out)
status = os.waitstatus_to_exitcode(os.waitpid(pid, 0)[1])
# O QR leva um código de acesso: fora do registro da CI.
text = ANSI.sub(b"", out).decode("utf8", "replace").replace("\r", "")
if os.environ.get("EXIGIR_QR") == "1":
    rows = [line for line in text.splitlines() if len(re.findall("[█▀▄]", line)) >= 8]
    heading = re.search(r"Aponte a câmera[^\n]*QR Code|Point the iPad camera[^\n]*QR code", text)
    if not heading or len(rows) < 8:
        print("❌ O comando não mostrou o QR no terminal; saída omitida.")
        sys.exit(1)
    if not status and not timed_out:
        print("✅ QR observado; saída do terminal omitida.")
if os.environ.get("SAIDA_SEGURA") == "1" or os.environ.get("EXIGIR_QR") == "1":
    if status or timed_out:
        print("❌ O comando falhou; saída do terminal omitida.")
    sys.exit(1 if status or timed_out else 0)
print("\n".join(l for l in text.split("\n") if not re.search("[█▀▄]|#p=", l)))
sys.exit(1 if status or timed_out else 0)
