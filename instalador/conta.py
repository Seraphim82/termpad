"""Inventário da conta para a CI: conteúdo, permissões e donos, sem datas de acesso.

O desinstalador preserva ~/termpad por contrato. Essa é a única árvore excluída;
pastas vazias, links (inclusive quebrados) e qualquer outra sobra contam.
Não imprime conteúdo dos arquivos nem tokens, apenas hashes.
"""
import hashlib
import json
import os
import stat
import sys
from pathlib import Path


def inventory(home):
    result = {}

    def visit(folder):
        for path in sorted(folder.iterdir()):
            relative = path.relative_to(home).as_posix()
            if relative == "termpad":
                continue
            info = path.lstat()
            entry = [info.st_mode, info.st_uid, info.st_gid]
            if stat.S_ISLNK(info.st_mode):
                entry.append(os.readlink(path))
            elif stat.S_ISREG(info.st_mode):
                entry.append(hashlib.sha256(path.read_bytes()).hexdigest())
            result[relative] = entry
            if stat.S_ISDIR(info.st_mode):
                visit(path)

    visit(home)
    return result


if __name__ == "__main__":
    print(json.dumps(inventory(Path(sys.argv[1])), sort_keys=True, indent=2))
