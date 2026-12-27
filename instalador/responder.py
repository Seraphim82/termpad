"""Roda um comando num terminal de verdade e responde às perguntas [S/n] e "Aperte Enter" (teste do instalador na CI).
Uso: RESPOSTA=s python3 responder.py <comando...>   (sem RESPOSTA: só Enter)"""
import os, pty, re, select, signal, sys, time

ANSI = re.compile(rb"\x1b\[[0-9;?]*[A-Za-z]")
answer = os.environ.get("RESPOSTA", "").encode() + b"\r"
pid, fd = pty.fork()
if pid == 0:
    os.execvp(sys.argv[1], sys.argv[1:])
out, done, end = b"", 0, time.time() + 120
while True:
    if time.time() > end:
        os.kill(pid, signal.SIGKILL)
        print("\n❌ O comando não terminou em 2 minutos.")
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
print("\n".join(l for l in text.split("\n") if not re.search("[█▀▄]|#p=", l)))
sys.exit(1 if status else 0)
