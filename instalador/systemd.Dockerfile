ARG BASE
FROM ${BASE}
# Somente a imagem de teste: serviço real como PID 1, sem instalar ferramentas de build/Node.
RUN if command -v dnf >/dev/null; then \
      dnf install -y systemd systemd-pam dbus-broker curl-minimal python3 tar gzip shadow-utils util-linux coreutils libstdc++ diffutils && dnf clean all; \
    else \
      pacman -Syu --noconfirm --needed systemd dbus curl python tar gzip shadow util-linux coreutils gcc-libs diffutils && pacman -Scc --noconfirm; \
    fi
RUN useradd --create-home --shell /bin/bash termpad-systemd
ENV container=docker
STOPSIGNAL SIGRTMIN+3
CMD ["/usr/lib/systemd/systemd"]
