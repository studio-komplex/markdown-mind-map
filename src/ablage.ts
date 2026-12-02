/**
 * Wohin Sicherungen geschrieben werden — in den Vault oder daneben.
 *
 * ⚠️ Obsidians Vault-Schnittstelle kann NUR innerhalb des Vaults schreiben.
 * Wer seine Sicherungen woanders haben will (andere Platte, Netzlaufwerk,
 * Cloud-Ordner), braucht Node — und das gibt es nur in der Rechner-Fassung von
 * Obsidian, nicht auf Android. Diese Datei kapselt genau diesen Unterschied,
 * damit `view.ts` nicht an zehn Stellen zwischen beiden Welten unterscheiden
 * muss.
 *
 * Die Regel für den ganzen Rest des Plugins:
 *   - Pfad ist RELATIV  -> Vault-Schnittstelle, funktioniert überall.
 *   - Pfad ist ABSOLUT  -> Node, nur am Rechner.
 */

/**
 * Ist das ein absoluter Pfad, also ausserhalb des Vaults?
 *
 * Erkannt werden `C:\…`, `C:/…`, UNC (`\\Server\…`) und Unix (`/…`).
 * Alles andere gilt als vault-relativ — das ist der Normalfall und bleibt
 * Vorgabe.
 */
export function istAusserhalb(pfad: string): boolean {
  const p = pfad.trim();
  if (!p) return false;
  return /^[a-zA-Z]:[\\/]/.test(p) || p.startsWith("\\\\") || p.startsWith("/");
}

/** Trennt Pfadteile einheitlich mit `/` — Node versteht das auch unter Windows. */
export function verbinde(...teile: string[]): string {
  return teile
    .map((t, i) => (i === 0 ? t.replace(/[\\/]+$/, "") : t.replace(/^[\\/]+|[\\/]+$/g, "")))
    .filter(Boolean)
    .join("/");
}

interface NodeFsPromises {
  mkdir(pfad: string, opts: { recursive: boolean }): Promise<unknown>;
  writeFile(pfad: string, inhalt: string | Uint8Array, kodierung?: string): Promise<void>;
  readFile(pfad: string, kodierung: string): Promise<string>;
  readdir(pfad: string, opts: { withFileTypes: true }): Promise<
    Array<{ name: string; isDirectory(): boolean; isFile(): boolean }>
  >;
}

/**
 * Node-Dateizugriff holen — oder `null`, wenn es ihn nicht gibt.
 *
 * ⚠️ Bewusst in `try/catch`: Auf Android existiert `window.require` gar nicht,
 * und ein ungefangener Fehler risse den ganzen Sicherungsvorgang mit.
 */
export function nodeDateien(): NodeFsPromises | null {
  try {
    const req = (window as unknown as { require?: (m: string) => unknown }).require;
    if (typeof req !== "function") return null;
    const fs = req("fs") as { promises?: NodeFsPromises };
    return fs?.promises ?? null;
  } catch {
    return null;
  }
}

/** Kann dieses Gerät ueberhaupt ausserhalb des Vaults schreiben? */
export function ausserhalbMoeglich(): boolean {
  return nodeDateien() !== null;
}

/** Fehlertext, wenn jemand am Handy einen Pfad ausserhalb des Vaults gesetzt hat. */
export const AUSSERHALB_NICHT_MOEGLICH =
  "Ein Sicherungsordner ausserhalb des Vaults geht nur am Rechner — " +
  "am Handy bitte einen Ordner IM Vault eintragen (z. B. MindMaps/Backups).";

/** Ordner ausserhalb des Vaults anlegen (alle Ebenen). */
export async function ordnerAussen(pfad: string): Promise<void> {
  const fs = nodeDateien();
  if (!fs) throw new Error(AUSSERHALB_NICHT_MOEGLICH);
  await fs.mkdir(pfad, { recursive: true });
}

/** Datei ausserhalb des Vaults schreiben. */
export async function schreibeAussen(pfad: string, inhalt: string | Uint8Array): Promise<void> {
  const fs = nodeDateien();
  if (!fs) throw new Error(AUSSERHALB_NICHT_MOEGLICH);
  // Text as UTF-8, pictures/PDF as raw bytes (since 1.30.0).
  await (typeof inhalt === "string" ? fs.writeFile(pfad, inhalt, "utf8") : fs.writeFile(pfad, inhalt));
}

/** Datei ausserhalb des Vaults lesen. */
export async function leseAussen(pfad: string): Promise<string> {
  const fs = nodeDateien();
  if (!fs) throw new Error(AUSSERHALB_NICHT_MOEGLICH);
  return fs.readFile(pfad, "utf8");
}

/**
 * Alle Dateien mit dieser Endung unter `wurzel` finden — eine Ebene tief.
 *
 * Genau so tief wie noetig: Der Sicherungsordner enthaelt je Tag einen
 * Unterordner und darin die Dateien. Tiefer zu suchen waere langsam und wuerde
 * fremde Ordner mit einbeziehen.
 */
export async function findeAussen(
  wurzel: string,
  endung: string
): Promise<Array<{ pfad: string; ordner: string; name: string }>> {
  const fs = nodeDateien();
  if (!fs) throw new Error(AUSSERHALB_NICHT_MOEGLICH);
  const gefunden: Array<{ pfad: string; ordner: string; name: string }> = [];
  let oben: Awaited<ReturnType<NodeFsPromises["readdir"]>>;
  try {
    oben = await fs.readdir(wurzel, { withFileTypes: true });
  } catch {
    return gefunden; // Ordner gibt es noch nicht — das ist kein Fehler
  }
  const schau = async (ordner: string, name: string) => {
    let eintraege: Awaited<ReturnType<NodeFsPromises["readdir"]>>;
    try {
      eintraege = await fs.readdir(ordner, { withFileTypes: true });
    } catch {
      return;
    }
    for (const e of eintraege) {
      if (e.isFile() && e.name.toLowerCase().endsWith(endung)) {
        gefunden.push({ pfad: verbinde(ordner, e.name), ordner: name, name: e.name });
      }
    }
  };
  for (const e of oben) {
    if (e.isDirectory()) await schau(verbinde(wurzel, e.name), e.name);
    else if (e.isFile() && e.name.toLowerCase().endsWith(endung))
      gefunden.push({ pfad: verbinde(wurzel, e.name), ordner: "", name: e.name });
  }
  return gefunden;
}

/**
 * Ordner-Auswahldialog des Betriebssystems — nur am Rechner.
 *
 * ⚠️ Gibt `null` zurueck, wenn es ihn nicht gibt oder der Nutzer abbricht.
 * Obsidian bringt Electron mit, aber der Weg zum Dialog hat sich zwischen den
 * Versionen mehrfach geaendert; deshalb werden beide bekannten Wege probiert
 * und im Zweifel still aufgegeben — dann tippt man den Pfad eben ein.
 */
/**
 * "Save as" dialog of the operating system (since 1.29.0) — desktop only, same
 * way into Electron as `ordnerDialog`. Returns the chosen path or null.
 */
export async function speicherDialog(name: string, title: string): Promise<string | null> {
  const req = (window as unknown as { require?: (m: string) => unknown }).require;
  if (typeof req !== "function") return null;
  type Dialog = { showSaveDialog?: (o: unknown) => Promise<{ canceled: boolean; filePath?: string }> };
  for (const weg of ["@electron/remote", "electron"]) {
    try {
      const modul = req(weg) as { dialog?: Dialog; remote?: { dialog?: Dialog } };
      const dialog = modul?.dialog ?? modul?.remote?.dialog;
      if (!dialog?.showSaveDialog) continue;
      const r = await dialog.showSaveDialog({ title, defaultPath: name });
      return r.canceled || !r.filePath ? null : r.filePath;
    } catch {
      /* try the next way */
    }
  }
  return null;
}

/** "Open file" dialog of the operating system (since 1.39.1) — desktop only, same way into Electron. */
export async function oeffnenDialog(title: string, endungen: string[]): Promise<string | null> {
  const req = (window as unknown as { require?: (m: string) => unknown }).require;
  if (typeof req !== "function") return null;
  type Dialog = { showOpenDialog?: (o: unknown) => Promise<{ canceled: boolean; filePaths: string[] }> };
  for (const weg of ["@electron/remote", "electron"]) {
    try {
      const modul = req(weg) as { dialog?: Dialog; remote?: { dialog?: Dialog } };
      const dialog = modul?.dialog ?? modul?.remote?.dialog;
      if (!dialog?.showOpenDialog) continue;
      const r = await dialog.showOpenDialog({ title, properties: ["openFile"], filters: [{ name: endungen.join(", "), extensions: endungen }] });
      return r.canceled || !r.filePaths?.length ? null : r.filePaths[0];
    } catch {
      /* try the next way */
    }
  }
  return null;
}

export async function ordnerDialog(): Promise<string | null> {
  const req = (window as unknown as { require?: (m: string) => unknown }).require;
  if (typeof req !== "function") return null;
  const wege = ["@electron/remote", "electron"];
  for (const weg of wege) {
    try {
      const modul = req(weg) as {
        dialog?: { showOpenDialog?: (o: unknown) => Promise<{ canceled: boolean; filePaths: string[] }> };
        remote?: { dialog?: { showOpenDialog?: (o: unknown) => Promise<{ canceled: boolean; filePaths: string[] }> } };
      };
      const dialog = modul?.dialog ?? modul?.remote?.dialog;
      if (!dialog?.showOpenDialog) continue;
      const ergebnis = await dialog.showOpenDialog({
        title: "Ordner für Sicherungen wählen",
        properties: ["openDirectory", "createDirectory"],
      });
      if (ergebnis.canceled || !ergebnis.filePaths?.length) return null;
      return ergebnis.filePaths[0];
    } catch {
      /* naechsten Weg probieren */
    }
  }
  return null;
}
