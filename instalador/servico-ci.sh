#!/bin/bash
# Funções compartilhadas pelos novos roteiros. Não instala nada ao ser carregado.
# Só prepara contas descartáveis da CI; nunca substitui systemd por processo manual.

falha() { echo "❌ $*" >&2; exit 1; }
responde() { curl --max-time 2 -s -o /dev/null -w '%{http_code}' "http://127.0.0.1:7681$1" || true; }
ctl() { systemctl --user "$@"; }
foto() { python3 "$aqui/conta.py" "$HOME"; }

preparar_conta() {
  [ "${GITHUB_ACTIONS:-}" = true ] || falha "só roda no GitHub Actions"
  [ "$(uname -s)" = Linux ] || falha "exige Linux"
  [ "$(id -u)" -ne 0 ] || falha "não rode como root"
  [ "$(cat /proc/1/comm)" = systemd ] || falha "PID 1 precisa ser systemd de verdade"
  [ -S "${XDG_RUNTIME_DIR:-/nao-existe}/bus" ] || falha "faltou o barramento da conta"
  ctl show-environment >/dev/null || falha "systemd da conta não respondeu"
  app="$HOME/termpad"
  unit="$HOME/.config/systemd/user/termpad.service"
  [ ! -e "$app" ] && [ ! -L "$app" ] || falha "a conta já tem termpad"
  [ ! -e "$HOME/.termpad" ] && [ ! -L "$HOME/.termpad" ] || falha "a conta já tem estado"
  [ ! -e "$HOME/.local/bin/termpad" ] && [ ! -L "$HOME/.local/bin/termpad" ] || falha "atalho já existe"
  [ ! -e "$unit" ] && [ ! -L "$unit" ] || falha "unit já existe"
  [ "$(responde /)" = 000 ] || falha "porta ocupada"
  # Diretórios da infraestrutura já existem no inventário inicial. Não removemos sobras depois.
  # Sem default.target.wants: o systemd apaga essa pasta vazia no disable, e a comparação falharia.
  mkdir -p "$HOME/.local/bin" "$HOME/.config/systemd/user"
  printf 'arquivo preexistente\n' > "$HOME/.local/bin/controle-ci"
  obra="$(mktemp -d)"
  site=""
  trap 'limpar_ci' EXIT
  foto > "$obra/antes.json"
  export TERMPAD_LANG=pt TERMPAD_PORT=7681 TERMPAD_QR_WINDOW=0
  # Nenhum token/QR/pareamento da instalação ou remoção chega ao log.
  export SAIDA_SEGURA=1 RESPONDER_TIMEOUT=600
}

limpar_ci() {
  ctl stop termpad.service >/dev/null 2>&1 || true
  if [ -n "$site" ]; then kill "$site" 2>/dev/null || true; wait "$site" 2>/dev/null || true; fi
  rm -rf "$obra"
}

no_ar() {
  local pronto=false
  for _ in $(seq 90); do
    if ctl is-active --quiet termpad.service && [ "$(responde /)" = 200 ]; then pronto=true; break; fi
    sleep 0.5
  done
  [ "$pronto" = true ] || falha "serviço não respondeu GET / = 200"
  [ "$(responde /api/version)" = 401 ] || falha "GET /api/version sem senha não respondeu 401"
  echo "✅ Serviço ativo; GET / = 200; API sem senha = 401"
}

conferir_instalacao() {
  [ -f "$app/pacote.json" ] && [ ! -e "$app/.git" ] || falha "não instalou pelo pacote pronto"
  [ -x "$HOME/.local/bin/termpad" ] || falha "faltou o atalho"
  [ -s "$HOME/.termpad/token" ] || falha "faltou estado da instalação"
  [ -f "$unit" ] || falha "faltou a unit"
  ctl is-enabled --quiet termpad.service || falha "serviço não foi habilitado"
  no_ar
}

conferir_reinicio() {
  local anterior atual reinicios_antes reinicios_depois pronto=false
  anterior="$(ctl show termpad.service -p MainPID --value)"
  reinicios_antes="$(ctl show termpad.service -p NRestarts --value)"
  [[ "$anterior" =~ ^[1-9][0-9]*$ ]] || falha "MainPID inválido"
  [[ "$reinicios_antes" =~ ^[0-9]+$ ]] || falha "NRestarts inválido"
  # Mata o processo principal, sem stop/restart: o systemd precisa recuperá-lo sozinho.
  ctl kill --signal=SIGKILL --kill-whom=main termpad.service
  for _ in $(seq 90); do
    atual="$(ctl show termpad.service -p MainPID --value)"
    reinicios_depois="$(ctl show termpad.service -p NRestarts --value)"
    if [[ "$atual" =~ ^[1-9][0-9]*$ && "$reinicios_depois" =~ ^[0-9]+$ ]] &&
      [ "$atual" != "$anterior" ] && [ "$reinicios_depois" -gt "$reinicios_antes" ] &&
      ctl is-active --quiet termpad.service; then pronto=true; break; fi
    sleep 0.5
  done
  [ "$pronto" = true ] || falha "systemd não reiniciou sozinho após SIGKILL"
  no_ar
  echo "✅ Reinício automático confirmado por MainPID novo e NRestarts maior"
}

conferir_desinstalacao() {
  RESPOSTA=s python3 "$aqui/responder.py" "$app/termpad" uninstall
  [ "$(responde /)" = 000 ] || falha "servidor continuou no ar"
  if ctl is-active --quiet termpad.service; then falha "serviço continuou ativo"; fi
  if ctl is-enabled --quiet termpad.service; then falha "serviço continuou habilitado"; fi
  # Ainda deve ser possível falar com o gerenciador, senão as recusas acima seriam falsos positivos.
  ctl show-environment >/dev/null || falha "systemd da conta parou de responder"
  [ ! -e "$unit" ] && [ ! -L "$unit" ] || falha "sobrou unit"
  [ -f "$app/pacote.json" ] || falha "desinstalador deveria preservar o pacote"
  foto > "$obra/depois.json"
  cmp -s "$obra/antes.json" "$obra/depois.json" || falha "a conta mudou fora de ~/termpad, preservado por contrato"
  echo "✅ Serviço removido e conta restaurada; pacote preservado por contrato"
}
