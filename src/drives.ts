/**
 * Detecta drives em nuvem sincronizados no Mac (iCloud Drive, Google Drive, OneDrive, Dropbox)
 * e cria atalhos limpos em ~/termpad-drives/ para acesso direto pelo terminal do iPad.
 * Uso: `npm run drives:setup`
 */
import { existsSync, lstatSync, mkdirSync, readdirSync, symlinkSync, unlinkSync } from "node:fs";
import { homedir } from "node:os";
import { join } from "node:path";
import { fileURLToPath } from "node:url";

export interface DetectedDrive {
  slug: string;
  label: string;
  targetPath: string;
}

/**
 * Descobre drives em nuvem instalados sob `homeDir` (sem efeitos colaterais).
 * Suporta iCloud Drive, Google Drive, OneDrive e Dropbox no macOS.
 */
export function detectCloudDrives(homeDir: string): DetectedDrive[] {
  const found: DetectedDrive[] = [];

  const icloud = join(homeDir, "Library", "Mobile Documents", "com~apple~CloudDocs");
  if (existsSync(icloud)) {
    found.push({ slug: "icloud", label: "iCloud Drive", targetPath: icloud });
  }

  const cloudStorage = join(homeDir, "Library", "CloudStorage");
  if (existsSync(cloudStorage)) {
    const entries = readdirSync(cloudStorage).sort();
    for (const entry of entries) {
      const full = join(cloudStorage, entry);
      if (entry.startsWith("GoogleDrive")) {
        const myDrive = join(full, "My Drive");
        const meuDrive = join(full, "Meu Drive");
        const target = existsSync(myDrive) ? myDrive : existsSync(meuDrive) ? meuDrive : full;
        found.push({ slug: uniqueSlug(found, "gdrive"), label: `Google Drive (${entry})`, targetPath: target });
      } else if (entry.startsWith("OneDrive")) {
        found.push({ slug: uniqueSlug(found, "onedrive"), label: `OneDrive (${entry})`, targetPath: full });
      } else if (entry.startsWith("Dropbox")) {
        found.push({ slug: uniqueSlug(found, "dropbox"), label: "Dropbox", targetPath: full });
      }
    }
  }

  // Dropbox clássico em ~/Dropbox (caso não esteja em CloudStorage)
  const legacyDropbox = join(homeDir, "Dropbox");
  if (existsSync(legacyDropbox) && !found.some((d) => d.slug.startsWith("dropbox"))) {
    found.push({ slug: "dropbox", label: "Dropbox", targetPath: legacyDropbox });
  }

  return found;
}

function uniqueSlug(existing: DetectedDrive[], base: string): string {
  if (!existing.some((d) => d.slug === base)) return base;
  let i = 2;
  while (existing.some((d) => d.slug === `${base}-${i}`)) i++;
  return `${base}-${i}`;
}

/** Cria symlinks limpos em `linksDir` (padrão ~/termpad-drives) para cada drive encontrado. */
export function linkCloudDrives(homeDir: string, linksDir = join(homeDir, "termpad-drives")): DetectedDrive[] {
  const drives = detectCloudDrives(homeDir);
  if (drives.length === 0) return [];
  mkdirSync(linksDir, { recursive: true, mode: 0o700 });
  for (const d of drives) {
    const linkPath = join(linksDir, d.slug);
    try {
      const stat = lstatSync(linkPath);
      if (stat.isSymbolicLink()) unlinkSync(linkPath);
      else continue; // nunca sobrescreve pasta/arquivo real do usuário
    } catch {
      // não existe ainda
    }
    symlinkSync(d.targetPath, linkPath);
  }
  return drives;
}

// Execução direta via CLI (`npm run drives:setup`)
if (process.argv[1] === fileURLToPath(import.meta.url)) {
  const home = homedir();
  const linksDir = join(home, "termpad-drives");
  const drives = linkCloudDrives(home, linksDir);
  if (drives.length === 0) {
    console.log("Nenhum drive em nuvem detectado neste computador (iCloud Drive, Google Drive, OneDrive ou Dropbox).");
    console.log("Você ainda pode enviar qualquer arquivo do iPad usando o botão 📎 na barra do Termpad!");
  } else {
    console.log(`Drives vinculados em ${linksDir}:\n`);
    for (const d of drives) {
      console.log(`  ${join(linksDir, d.slug)}  →  ${d.label}`);
    }
    console.log("\nNo terminal do iPad, basta usar: cd ~/termpad-drives/icloud (ou gdrive, onedrive, dropbox).");
  }
}
