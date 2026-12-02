/**
 * Sprache der Oberfläche — Englisch ist die Vorgabe, Deutsch bleibt wählbar.
 *
 * ⚠️ **Der deutsche Text IST der Schlüssel.** Kein `menu.save`-Schema. Das hat
 * zwei Gründe, die beide zählen:
 *   1. Der deutsche Stand bleibt byte-genau so, wie er zwei Monate lang
 *      gewachsen ist — eine Umstellung auf Kunst-Schlüssel hätte jeden
 *      einzelnen Satz noch einmal anfassen müssen.
 *   2. Fehlt eine Übersetzung, erscheint der deutsche Satz. Nie ein leeres
 *      Menü, nie `menu.save.title` auf dem Bildschirm.
 *
 * ⚠️ Platzhalter sind `{0}`, `{1}` … — NICHT `${}`. Ein Template-Literal würde
 * schon beim Laden der Datei eingesetzt, also bevor die Sprache feststeht.
 */

export type Lang = "en" | "de";

/** Vorgabe: Englisch (Ansage 11.10.2026). */
let aktuell: Lang = "en";

export function setLang(lang: Lang): void {
  aktuell = lang === "de" ? "de" : "en";
}

export function getLang(): Lang {
  return aktuell;
}

/**
 * Übersetzt und setzt Platzhalter ein.
 *
 * `t("{0} Knoten kopiert", 3)` → „3 Knoten kopiert" bzw. „3 nodes copied".
 */
export function t(de: string, ...args: Array<string | number>): string {
  const roh = aktuell === "en" ? EN[de] ?? de : de;
  if (!args.length) return roh;
  return roh.replace(/\{(\d+)\}/g, (treffer, i: string) => {
    const wert = args[Number(i)];
    return wert === undefined ? treffer : String(wert);
  });
}

/**
 * Englische Fassung. Schlüssel = deutscher Text.
 *
 * ⚠️ Emoji und Platzhalter müssen 1:1 übernommen werden — das Emoji trägt im
 * Menü die Wiedererkennung, und ein fehlendes `{0}` verschluckt eine Zahl.
 */
const EN: Record<string, string> = {
  /* --- Verlauf: die Beschriftungen landen in der Statuszeile ------------- */
  "Farben neu verteilt": "Branch colours reassigned",
  "Farbe geerbt": "Colour inherited",
  "Ausgeschnitten": "Cut",
  "Eingefügt": "Pasted",
  "Zettel angelegt": "Sticky note created",
  "Loser Zweig": "Loose branch",
  "Mit der Wurzel verbunden": "Attached to the root",
  "Vom Baum gelöst": "Detached from the tree",
  "Ein-/ausgeklappt": "Collapsed / expanded",
  "Neuer Hauptzweig": "New main branch",
  "Querverbindung angelegt": "Cross-connection created",
  "Querverbindung gelöst": "Cross-connection removed",
  "Querverbindungen gelöst": "Cross-connections removed",
  "Ast-Text entfernt": "Branch text removed",
  "Ast beschriftet": "Branch labelled",
  "Verbindungstext gesetzt": "Connection text set",
  "Verbindungstext entfernt": "Connection text removed",
  "Richtung umgekehrt": "Direction reversed",
  "Ast gelöscht": "Branch deleted",
  "Unterzweig angelegt": "Sub-branch added",
  "Nachbarzweig angelegt": "Sibling branch added",
  "Ast dupliziert": "Branch duplicated",
  "Verknüpft": "Linked",
  "Verknüpfung entfernt": "Link removed",
  "Notiz gespeichert": "Note saved",
  "Notiz entfernt": "Note removed",
  "Notiz eingetragen": "Note added",
  "Leerer Zweig verworfen": "Empty branch discarded",
  "Text geändert": "Text changed",
  "Zeichen entfernt": "Symbol removed",
  "Auf Hauptzweige eingeklappt": "Collapsed to main branches",
  "Alles ausgeklappt": "Everything expanded",
  "Nach links ausgerichtet": "Aligned to the left",
  "Nach rechts ausgerichtet": "Aligned to the right",
  "Seite automatisch": "Side automatic",
  "Überlappungen aufgelöst": "Overlaps resolved",

  /* --- Menüpunkte, die als Ternär-Zweig standen -------------------------- */
  "▸ Ausklappen": "▸ Expand",
  "▾ Einklappen": "▾ Collapse",
  "⬭ Form: rund": "⬭ Shape: round",
  "▭ Form: eckig": "▭ Shape: square",
  "😊 Zeichen …": "😊 Symbol …",
  "{0} Zeichen ändern …": "{0} Change symbol …",
  "🔗 Mit einer Notiz verknüpfen …": "🔗 Link to a note …",
  "🔗 Verknüpfung ändern …": "🔗 Change the link …",
  "↔️ Querverbindung ziehen …": "↔️ Draw a cross-connection …",
  "✖️ Querverbindung abbrechen": "✖️ Cancel the cross-connection",
  "✏️ Text auf diesen Ast schreiben …": "✏️ Write text on this branch …",
  "✏️ Text auf die Verbindung schreiben …": "✏️ Write text on the connection …",
  "✏️ Text ändern: „{0}“": "✏️ Change text: “{0}”",
  "Alle Notizen zeigen": "Show all notes",
  "Nur Mind Maps zeigen": "Show mind maps only",

  /* --- Statuszeile -------------------------------------------------------- */
  "Jetzt den Zielknoten anklicken": "Now click the target node",
  "Querverbindung abgebrochen": "Cross-connection cancelled",
  "Nichts im Rahmen": "Nothing inside the frame",
  "Zeichen: {0}": "Symbol: {0}",
  "Anordnung: {0}": "Layout: {0}",
  " unter „{0}“": " under “{0}”",
  "Zweige einklappen oder eine andere Anordnung wählen.":
    "Collapse some branches or pick a different layout.",

  /* --- Befehle und Auswahl-Fenster ---------------------------------------- */
  "Mind Map öffnen oder anlegen (Studio)": "Open or create a mind map (Studio)",
  "Mind Map öffnen oder neue anlegen": "Open a mind map or create a new one",
  "Aktive Notiz im MarkDown MindMap öffnen":
    "Open the active note in MarkDown MindMap",
  "Nichts gefunden — die Eingabetaste legt eine neue Karte mit diesem Titel an.":
    "Nothing found — Enter creates a new map with this title.",
  "Noch keine Mind Maps im Vault.": "No mind maps in the vault yet.",

  /* --- Einstellungen: zweite Satzhälften ----------------------------------- */
  "neu geschrieben: Mermaid-Mindmap zum Anschauen, Gliederung als Sprungmarken, ":
    "Mermaid mind map to look at, an outline as jump marks, ",
  "dazu ein Datenblock mit Positionen und Farben.":
    "plus a data block with positions and colours.",
  "(z. B. .../2026-08-27), damit der Stand eines beliebigen Tages erhalten bleibt.":
    "(e.g. .../2026-08-27), so that any given day’s state is kept.",
  "und die Karte lässt sich nicht schieben. Betrifft nur die Zeichenfläche — außerhalb ":
    "and the map cannot be panned. Only affects the canvas — outside it ",
  "(Werkzeugleiste, Ränder) funktionieren Obsidians Gesten weiter. ":
    "(toolbar, edges) Obsidian’s gestures keep working. ",
  "Nach dem Umschalten den Mind-Map-Tab neu öffnen.":
    "Reopen the mind map tab after switching.",
  "Doppeltipp = umbenennen (auf freier Fläche: neuer Hauptzweig) · ":
    "Double-tap = rename (on empty space: new main branch) · ",
  "Ziehen auf freier Fläche = Karte schieben · zwei Finger = zoomen · ":
    "Drag on empty space = pan · two fingers = zoom · ",
  "langes Drücken = Menü · ＋-Griff antippen = Unterzweig.":
    "long press = menu · tap the ＋ handle = sub-branch.",

  /* --- Werkzeugleiste ------------------------------------------------ */
  "Rückgängig (Strg+Z)": "Undo (Ctrl+Z)",
  "Wiederherstellen (Strg+Umschalt+Z)": "Redo (Ctrl+Shift+Z)",
  "Umbenennen (F2 oder Doppelklick)": "Rename (F2 or double-click)",
  "Alles ins Bild holen": "Bring everything into view",
  "Ausgewählten Ast löschen (Entf)": "Delete the selected branch (Del)",
  "Farbe des Astes wählen": "Pick the branch colour",
  "Hineinzoomen": "Zoom in",
  "Herauszoomen": "Zoom out",
  "Tastenkürzel & Bedienung": "Shortcuts & handling",
  "＋ Zweig": "＋ Branch",
  "Neuen Unterzweig am ausgewählten Knoten anlegen (Tab)":
    "Add a sub-branch to the selected node (Tab)",
  "＋ Nachbar": "＋ Sibling",
  "Geschwisterzweig anlegen (Enter)": "Add a sibling branch (Enter)",
  "✏️ Umbenennen": "✏️ Rename",
  "⬚ Auswahl": "⬚ Select",
  "Rahmen über mehrere Blasen ziehen (am Rechner auch: Umschalt + ziehen)":
    "Drag a frame across several bubbles (on desktop also: Shift + drag, or hold Alt)",
  "🗑 Ast löschen": "🗑 Delete branch",
  "🎨 Farbe": "🎨 Colour",
  "🧭 Anordnung": "🧭 Layout",
  "Auto-Layout wählen": "Choose an automatic layout",
  "⊟ Nur Hauptzweige": "⊟ Main branches only",
  "Alle Unterzweige einklappen": "Collapse all sub-branches",
  "⊞ Alles ausklappen": "⊞ Expand everything",
  "Alle Zweige wieder aufklappen": "Expand all branches again",
  "Alle Unterzweige einklappen — nur die Hauptzweige bleiben sichtbar":
    "Collapse all sub-branches — only the main branches stay visible",
  "⤢ Einpassen": "⤢ Fit",
  "⤢ Alles einpassen": "⤢ Fit everything",
  "Alles ins Bild holen (F)": "Bring everything into view (F)",
  "📤 Sichern": "📤 Back up",
  "Karte als Markdown, Daten oder Bild wegsichern":
    "Back the map up as Markdown, data or an image",
  "👁 Quelltext": "👁 Source",
  "Den Markdown-Text daneben mitlesen und bearbeiten":
    "Read and edit the Markdown text next to the map",
  "📄 Notiz": "📄 Note",
  "Die erzeugte Markdown-Notiz in einem Tab öffnen":
    "Open the generated Markdown note in a tab",
  "Werkzeugleiste ausblenden — mehr Platz für die Karte":
    "Hide the toolbar — more room for the map",
  "Werkzeugleiste einblenden": "Show the toolbar",

  /* --- Anordnungen, Farben, Größen ----------------------------------- */
  "✋ Frei (Handarbeit)": "✋ Free (by hand)",
  "🧠 Klassisch (beidseitig)": "🧠 Classic (both sides)",
  "➡️ Baum nach rechts": "➡️ Tree to the right",
  "⬇️ Baum nach unten": "⬇️ Tree downwards",
  "☀️ Stern (radial)": "☀️ Star (radial)",
  "🌈 Astfarben neu verteilen": "🌈 Reassign branch colours",
  Rot: "Red",
  Orange: "Orange",
  Gelb: "Yellow",
  "Grün": "Green",
  "Türkis": "Turquoise",
  Blau: "Blue",
  Violett: "Violet",
  Magenta: "Magenta",
  Braun: "Brown",
  Schiefer: "Slate",
  "↺ Farbe erben": "↺ Inherit colour",
  "Farbe: {0}": "Colour: {0}",
  "▫️ Klein": "▫️ Small",
  "◽ Normal": "◽ Normal",
  "◻️ Groß": "◻️ Large",
  "⬜ Sehr groß": "⬜ Extra large",
  "↔ Automatisch (nach Ebene)": "↔ Automatic (by level)",
  "📏 Größe: {0}": "📏 Size: {0}",
  "Größe: {0}": "Size: {0}",
  "Größe: automatisch": "Size: automatic",
  automatisch: "automatic",

  /* --- Formen --------------------------------------------------------- */
  "⬭ Rund (Standard)": "⬭ Round (default)",
  "▭ Eckig": "▭ Square",
  "📑 Zettel (Sticky Note)": "📑 Sticky note",
  "Form: {0}": "Shape: {0}",
  rund: "round",
  eckig: "square",
  Zettel: "sticky note",

  /* --- Knotenmenü ------------------------------------------------------ */
  "＋ Unterzweig": "＋ Sub-branch",
  "＋ Nachbarzweig": "＋ Sibling branch",
  "📋 Kopieren (mit Unterzweigen)": "📋 Copy (with sub-branches)",
  "✂️ Ausschneiden": "✂️ Cut",
  "📥 Hier einfügen": "📥 Paste here",
  "⧉ Ast duplizieren": "⧉ Duplicate branch",
  "◀ Nach links ausrichten": "◀ Align to the left",
  "▶ Nach rechts ausrichten": "▶ Align to the right",
  "↔ Seite automatisch (zurzeit {0})": "↔ Side automatic (currently {0})",
  links: "left",
  rechts: "right",
  "✂️ Vom Baum lösen (loser Zweig)": "✂️ Detach from the tree (loose branch)",
  "🔗 Mit der Wurzel verbinden": "🔗 Attach to the root",
  "✒️ Text auf den Ast von „{0}“ …": "✒️ Text on the branch from “{0}” …",
  "✒️ Ast von „{0}“: „{1}“": "✒️ Branch from “{0}”: “{1}”",

  /* --- Ast- und Querverbindungsmenü ------------------------------------ */
  "✒️ {0} → {1}": "✒️ {0} → {1}",
  "✖️ Text entfernen": "✖️ Remove text",
  "✂️ Ast hier trennen (wird ein loser Zweig)":
    "✂️ Cut the branch here (becomes a loose branch)",
  "↔️ {0} → {1}": "↔️ {0} → {1}",
  "✏️ Text ändern: „{0}\"": "✏️ Change text: “{0}”",
  "🔄 Richtung umkehren": "🔄 Reverse direction",
  "✖️ Verbindung lösen": "✖️ Remove connection",
  "✖️ {0} Querverbindung(en) lösen": "✖️ Remove {0} cross-connection(s)",
  "✒️ Text auf dem Ast": "✒️ Text on the branch",
  "Steht auf dem Ast von „{0}\" nach „{1}\".":
    "Appears on the branch from “{0}” to “{1}”.",
  "z. B. führt zu, nur wenn …, danach": "e.g. leads to, only if …, then",
  "✏️ Text auf der Verbindung": "✏️ Text on the connection",
  "z. B. verstärkt, folgt aus, widerspricht …":
    "e.g. reinforces, follows from, contradicts …",

  /* --- Hintergrundmenü -------------------------------------------------- */
  "🌱 Loser Zweig hier (nicht verbunden)": "🌱 Loose branch here (not connected)",
  "📑 Zettel hier (Sticky Note)": "📑 Sticky note here",
  "📥 Hier einfügen (als loser Zweig)": "📥 Paste here (as a loose branch)",
  "＋ Neuer Hauptzweig hier (an der Wurzel)": "＋ New main branch here (at the root)",
  "🧩 Überlappungen auflösen ({0} {1})": "🧩 Resolve overlaps ({0} {1})",
  "🧩 Überlappungen auflösen — nichts liegt übereinander":
    "🧩 Resolve overlaps — nothing is overlapping",
  Stelle: "spot",
  Stellen: "spots",

  /* --- Notizen und Verknüpfungen ---------------------------------------- */
  "🔗 Mit einer Notiz verknüpfen": "🔗 Link to a note",
  "🔗 Andere Notiz verknüpfen …": "🔗 Link a different note …",
  "🔗 „{0}“ verknüpfen mit …": "🔗 Link “{0}” to …",
  "✖️ Verknüpfung entfernen": "✖️ Remove link",
  "📖 „{0}\" in neuem Tab öffnen": "📖 Open “{0}” in a new tab",
  "… in MarkDown MindMap öffnen": "… open in MarkDown MindMap",
  "↔️ … daneben öffnen (geteilte Ansicht)": "↔️ … open beside it (split view)",
  "📝 Notiz zum Knoten …": "📝 Note for this node …",
  "📝 Notiz zu „{0}“": "📝 Note for “{0}”",
  "Landet in der Datei unter „📝 Knoten-Notizen“. Leer lassen entfernt sie.":
    "Goes into the file under “📝 Knoten-Notizen”. Leave empty to remove it.",
  "📄 Eingetragen in „{0}“ — dorthin springen":
    "📄 Added to “{0}” — jump there",
  "📤 In bestehende Notiz eintragen …": "📤 Add to an existing note …",
  "📤 Notiz in bestehende Notiz eintragen …":
    "📤 Add this note to an existing note …",
  "📤 „{0}“ eintragen in …": "📤 Add “{0}” to …",
  "Eingetragen in „{0}“.": "Added to “{0}”.",
  "Notiz eingetragen in {0}": "Note added to {0}",
  "Verknüpft mit „{0}“.": "Linked to “{0}”.",
  "Notiztitel ohne [[…]]. Leer lassen entfernt die Verknüpfung.":
    "Note title without [[…]]. Leave empty to remove the link.",
  "✏️ Namen tippen …": "✏️ Type a name …",
  "📂 Ordner durchblättern …": "📂 Browse folders …",
  "Notiz suchen … (leer lassen = Ordner durchblättern)":
    "Search notes … (leave empty to browse folders)",
  "{0} Notizen — Ordner antippen zum Aufklappen":
    "{0} notes — tap a folder to expand it",
  "{0} Treffer — die ersten {1} werden gezeigt, Suche verfeinern":
    "{0} matches — showing the first {1}, refine your search",
  "{0} {1}": "{0} {1}",
  Treffer: "matches",
  "Nichts gefunden.": "Nothing found.",
  "／ (Vault-Wurzel)": "／ (vault root)",

  /* --- Zeichen-Auswahl --------------------------------------------------- */
  "😊 Zeichen für „{0}“": "😊 Symbol for “{0}”",
  Blase: "bubble",
  "Das Zeichen steht ÜBER der Blase und ist grösser als der Text — ":
    "The symbol sits ABOVE the bubble and is larger than the text — ",
  "damit man ohne Lesen sieht, worum es geht. Es gehört nicht zum Text.":
    "so you can see what it is about without reading. It is not part of the text.",
  Zustand: "State",
  Arbeit: "Work",
  "Menschen & Ort": "People & place",
  Wissen: "Knowledge",
  "Eigenes Zeichen": "Your own symbol",
  "z. B. 🦉 — auch die Tastatur-Auswahl geht hier":
    "e.g. 🦉 — the keyboard picker works here too",
  "✖️ Zeichen entfernen": "✖️ Remove symbol",

  /* --- Sichern und Wiederherstellen -------------------------------------- */
  "📁 Ziel: {0}": "📁 Target: {0}",
  "📄 Diese Karte als Markdown sichern": "📄 Back this map up as Markdown",
  "🧩 Diese Karte als Daten (JSON) sichern": "🧩 Back this map up as data (JSON)",
  "🖼 Diese Karte als Bild (SVG) sichern": "🖼 Back this map up as an image (SVG)",
  "📄 Notiz aus dieser Karte erzeugen …": "📄 Create a note from this map …",
  "📥 Aus Daten (JSON) wiederherstellen": "📥 Restore from data (JSON)",
  "📥 Aus Daten (JSON) wiederherstellen …": "📥 Restore from data (JSON) …",
  "🗂 ALLE Mind Maps als Markdown sichern": "🗂 Back up ALL mind maps as Markdown",
  "Markdown gesichert → {0}": "Markdown backed up → {0}",
  "Daten gesichert → {0}": "Data backed up → {0}",
  "Bild gesichert → {0}": "Image backed up → {0}",
  "Gesichert: {0}": "Backed up: {0}",
  "Sichere {0} Karten …": "Backing up {0} maps …",
  "{0} Mind Maps gesichert nach {1}": "{0} mind maps backed up to {1}",
  "{0} Karten gesichert → {1}": "{0} maps backed up → {1}",
  "Sichern fehlgeschlagen — siehe Konsole.": "Backup failed — see the console.",
  "Diese Karte hat noch keine Datei — erst speichern.":
    "This map has no file yet — save it first.",
  "Keine JSON-Sicherungen gefunden — erst „🧩 Diese Karte als Daten (JSON) sichern“.":
    "No JSON backups found — use “🧩 Back this map up as data (JSON)” first.",
  "Offen ist „{0}“ mit {1} Knoten. ": "“{0}” is open with {1} nodes. ",
  "Der jetzige Stand wird vorher automatisch gesichert; Strg+Z holt ihn zurück.":
    "The current state is backed up automatically first; Ctrl+Z brings it back.",
  "Suchen … (Titel, Datum oder Dateiname)":
    "Search … (title, date or file name)",
  "📅 {0}": "📅 {0}",
  "🧩 {0}": "🧩 {0}",
  "{0} Knoten": "{0} nodes",
  "Wiederhergestellt: {0} Knoten vom {1}.\n": "Restored: {0} nodes from {1}.\n",
  "Stand davor gesichert: {0}": "Previous state backed up: {0}",
  "Wiederhergestellt aus {0} — Strg+Z macht es rückgängig":
    "Restored from {0} — Ctrl+Z undoes it",
  "Wiederherstellen fehlgeschlagen — siehe Konsole.":
    "Restore failed — see the console.",
  "Notiz erzeugt: {0}": "Note created: {0}",
  "Notiz erzeugt → {0}": "Note created → {0}",
  "Notiz erzeugen fehlgeschlagen — siehe Konsole.":
    "Creating the note failed — see the console.",

  /* --- Statusmeldungen ---------------------------------------------------- */
  Bereit: "Ready",
  "Gespeichert · {0} Knoten": "Saved · {0} nodes",
  "Aus dem Text der Notiz aufgebaut — Positionen werden jetzt gespeichert":
    "Rebuilt from the note’s text — positions are being saved now",
  "Von außen geändert — Ansicht aktualisiert":
    "Changed elsewhere — view refreshed",
  "MarkDown MindMap: Speichern fehlgeschlagen — siehe Konsole.":
    "MarkDown MindMap: saving failed — see the console.",
  "Nichts zum Rückgängigmachen": "Nothing to undo",
  "Nichts zum Wiederherstellen": "Nothing to redo",
  "Rückgängig": "Undone",
  Wiederhergestellt: "Redone",
  "Ast verschoben": "Branch moved",
  "{0} Ast/Äste umgehängt": "{0} branch(es) re-attached",
  "Ast umgehängt": "Branch re-attached",
  "Zuerst einen Knoten auswählen.": "Select a node first.",
  "Nichts ausgewählt — erst einen Zweig antippen.":
    "Nothing selected — tap a branch first.",
  "Die Wurzel bleibt — sie ist der Titel der Notiz.":
    "The root stays — it is the note’s title.",
  "Die Wurzel lässt sich nicht ausschneiden.": "The root cannot be cut.",
  "{0} {1} kopiert": "{0} {1} copied",
  Knoten: "nodes",
  "{0} Knoten eingefügt{1}": "{0} nodes pasted{1}",
  " (loser Zweig)": " (loose branch)",
  "In der Zwischenablage liegt kein kopierter Zweig.":
    "There is no copied branch on the clipboard.",
  "Kopieren nicht möglich": "Copying is not possible",
  Kopieren: "Copy",
  "Quelltext kopiert": "Source copied",
  "Quelltext wird mitgeschrieben": "Source is being written along",
  "Quelltext ausgeblendet": "Source hidden",
  "Zoom {0} %": "Zoom {0} %",
  "{0} Blase(n) ausgewählt — Farbe, Größe, Löschen und Kopieren gelten für alle":
    "{0} bubble(s) selected — colour, size, delete and copy apply to all of them",
  "Auswahl-Rahmen an — über die Blasen ziehen. Nochmal tippen beendet ihn.":
    "Selection frame on — drag across the bubbles. Tap again to end it.",
  "Auswahl-Rahmen aus — Ziehen schiebt wieder die Karte.":
    "Selection frame off — dragging pans the map again.",
  "Querverbindung angelegt — Doppelklick darauf beschriftet sie":
    "Cross-connection created — double-click it to label it",
  "Querverbindung: auf eine andere Blase ziehen und dort loslassen.":
    "Cross-connection: drag onto another bubble and release there.",
  "Diese Querverbindung gibt es schon.": "That cross-connection already exists.",
  "⇢ ziehen, nicht tippen: auf eine andere Blase ziehen = Querverbindung.":
    "⇢ drag, don’t tap: drag onto another bubble = cross-connection.",
  "Ast: „{0}\" — Doppelklick ändert den Text, Rechtsklick gibt mehr":
    "Branch: “{0}” — double-click changes the text, right-click gives more",
  "Doppelklick auf den Ast schreibt Text darauf":
    "Double-click the branch to write text on it",
  "{0} Knoten verschoben — {1} Stellen bleiben eng":
    "{0} nodes moved — {1} spots are still tight",
  "{0} Knoten verschoben — nichts überdeckt sich mehr":
    "{0} nodes moved — nothing overlaps any more",
  "Es bleibt eng: Für so viele Knoten ist zu wenig Platz. ":
    "Still tight: there is too little room for this many nodes. ",
  "Nichts lag übereinander": "Nothing was overlapping",
  "{0} Ast/Äste gelöscht": "{0} branch(es) deleted",
  "Dieser Zweig ist mit keiner Notiz verknüpft.":
    "This branch is not linked to any note.",
  "Dieser Knoten hat noch keine Notiz — erst Text schreiben.":
    "This node has no note yet — write some text first.",
  "Notiz „{0}\" konnte nicht geöffnet werden.": "Note “{0}” could not be opened.",
  "„{0}“ gibt es nicht — keine Datei zum Öffnen.":
    "“{0}” does not exist — no file to open.",
  "„{0}“ gibt es nicht mehr.": "“{0}” no longer exists.",
  "„{0}“ konnte nicht beschrieben werden — siehe Konsole.":
    "“{0}” could not be written — see the console.",

  /* --- Hilfe -------------------------------------------------------------- */
  "📱 Handy & Tablet": "📱 Phone & tablet",
  "Bedienung mit dem Finger: Tippen = auswählen · Ziehen = Ast verschieben · ":
    "Touch handling: tap = select · drag = move a branch · ",
  "Tippen — Ast auswählen": "Tap — select a branch",
  // Hilfe am Rechner — bis 1.27.1 fehlte die englische Fassung
  "＋-Griff ziehen — neuen Zweig aufziehen": "Drag the ＋ handle — pull out a new branch",
  "Doppelklick auf leere Fläche — neuer Hauptzweig": "Double-click on empty space — new main branch",
  "Mausrad — zoomen · Rechtsklick — Menü": "Mouse wheel — zoom · right-click — menu",
  "Strg+Z / Strg+Umschalt+Z — rückgängig / wiederholen": "Ctrl+Z / Ctrl+Shift+Z — undo / redo",
  "Strg+D — Ast duplizieren": "Ctrl+D — duplicate branch",
  "F — alles einpassen": "F — fit everything",
  "Rechtsklick → ◀ ▶ — Ast nach links/rechts ausrichten": "Right-click → ◀ ▶ — align branch left/right",
  "Ziehen — Ast verschieben": "Drag — move a branch",
  "Ziehen auf freier Fläche — Karte schieben": "Drag on empty space — pan the map",
  "Zwei Finger — zoomen und schieben": "Two fingers — zoom and pan",
  "Doppeltipp auf einen Ast — umbenennen": "Double-tap a branch — rename",
  "Doppeltipp auf freie Fläche — neuer Hauptzweig":
    "Double-tap empty space — new main branch",
  "Langes Drücken — Menü (statt Rechtsklick)": "Long press — menu (instead of right-click)",
  "＋-Griff antippen — Unterzweig anlegen": "Tap the ＋ handle — add a sub-branch",
  "＋-Griff ziehen — Zweig frei aufziehen": "Drag the ＋ handle — pull out a branch",
  "＋-Griff auf einen Ast ziehen — Querverbindung":
    "Drag the ＋ handle onto a branch — cross-connection",
  "− am Ast — ein- und ausklappen": "− on the branch — collapse and expand",
  "⊟ Nur Hauptzweige — alle Unterzweige einklappen":
    "⊟ Main branches only — collapse all sub-branches",
  "Langes Drücken → ◀ ▶ — Ast nach links/rechts ausrichten":
    "Long press → ◀ ▶ — align the branch left/right",
  "Tab — Unterzweig anlegen": "Tab — add a sub-branch",
  "Enter — Nachbarzweig anlegen": "Enter — add a sibling branch",
  "F2 / Doppelklick — umbenennen": "F2 / double-click — rename",
  "Entf — Ast löschen": "Del — delete a branch",
  "Pfeiltasten — zum Nachbarknoten springen": "Arrow keys — jump to the next node",
  "Ziehen — Ast frei verschieben": "Drag — move a branch freely",
  "Auf einen Knoten fallen lassen — umhängen": "Drop onto a node — re-attach",
  "↪ … oder auf einen Knoten ziehen": "↪ … or drag onto a node",

  /* --- Eingabefenster ------------------------------------------------------ */
  "Neuer Zweig": "New branch",
  "Zweig umbenennen": "Rename branch",
  "Text des Zweigs …": "Branch text …",
  "Freier Text …": "Free text …",
  Abbrechen: "Cancel",
  "Übernehmen": "Apply",
  "＋ Anlegen": "＋ Create",
  "🧹 Text entfernen": "🧹 Remove text",
  "Bitte einen Titel eingeben.": "Please enter a title.",
  "MarkDown MindMap": "MarkDown MindMap",
  "Jede Mind Map ist genau eine Markdown-Notiz. Beim Zeichnen wird sie fortlaufend ":
    "Every mind map is exactly one Markdown note. It is written continuously as you draw — ",
  "Karte suchen oder Titel für eine neue eingeben …":
    "Search for a map or type a title for a new one …",
  "Eingabetaste legt an · ↑ ↓ wählt eine bestehende Karte":
    "Enter creates · ↑ ↓ picks an existing map",
  "{0} (wird angelegt)": "{0} (will be created)",
  "Keine Mind Maps im Vault gefunden.": "No mind maps found in the vault.",
  Notizen: "notes",
  Karten: "maps",
  " gefunden": " found",
  "Mind Map angelegt: {0}": "Mind map created: {0}",
  "MarkDown MindMap: Notiz konnte nicht angelegt werden — siehe Konsole.":
    "MarkDown MindMap: the note could not be created — see the console.",
  "Neue Mind Map hier": "New mind map here",
  "In MarkDown MindMap öffnen": "Open in MarkDown MindMap",
  "z. B. TENERIFFA FILM": "e.g. TENERIFE FILM",

  /* --- Einstellungen -------------------------------------------------------- */
  Sprache: "Language",
  "Sprache der Oberfläche. Deutsch lässt sich auch direkt in der Karte unten rechts umschalten.":
    "Interface language. German can also be switched directly in the map, bottom right.",
  "Ordner für neue Mind Maps": "Folder for new mind maps",
  "Überschriften in der Notiz bis": "Headings in the note down to",
  "Animationen": "Animations",
  "Blasen wachsen aus ihrem Ast, wandern beim Einklappen zurück und gleiten an neue Plätze. Aus: alles erscheint sofort.":
    "Bubbles grow out of their branch, travel back when folded and glide to new places. Off: everything appears at once.",
  "Ein Zweig, den du in der Karte neu anlegst und der tiefer liegt, steht in einer ":
    "A branch you newly create in the map that sits deeper is written in a ",
  "abgeglichenen Notiz als Text statt als Überschrift. Vorhandene Zeilen bleiben, wie sie sind.":
    "synced note as text instead of a heading. Existing lines stay as they are.",
  "{0} — tiefer als Text": "{0} — deeper as text",
  "###### — alles Überschrift (bisher)": "###### — all headings (current)",
  "✒️ Markdown in der Blase": "✒️ Markdown in bubbles",
  // Leiste und Menü anpassen (1.27.0)
  "Bearbeiten ({0} sichtbar von {1})": "Edit ({0} of {1} visible)",
  "nach oben": "move up",
  "nach unten": "move down",
  "Zurücksetzen": "Reset",
  "Standard für diesen Abschnitt": "Default for this section",
  "💾 Als Standard speichern": "💾 Save as default",
  "Als Standard gespeichert.": "Saved as default.",
  "↺ Mein Standard": "↺ My default",
  "🏭 Werkseinstellung": "🏭 Factory setting",
  "📂 Ordner wählen …": "📂 Choose folder …",
  "🎨 Farben": "🎨 Colours",
  "📥 Speichern unter": "📥 Save as",
  "▁ Linie (Text auf dem Ast)": "▁ Line (text on the branch)",
  "▁ Form: Linie": "▁ Shape: line",
  // Section headings of new maps (1.31.0)
  "🔖 Gliederung (Sprungmarken)": "🔖 Outline (jump marks)",
  "📝 Knoten-Notizen": "📝 Node notes",
  "🔗 Querverbindungen": "🔗 Cross-connections",
  "Hell/Dunkel nur für diese Karte — nochmal = wie das System": "Light/dark for this map only — again = like the system",
  "Speichern unter: PDF, Markdown, SVG oder PNG": "Save as: PDF, Markdown, SVG or PNG",
  "📄 PDF (Bild der Karte)": "📄 PDF (picture of the map)",
  "🖼 SVG (Vektorbild)": "🖼 SVG (vector image)",
  "🖼 PNG (Bild)": "🖼 PNG (image)",
  "📄 PDF der Notiz (Obsidian)": "📄 PDF of the note (Obsidian)",
  "Speichern unter": "Save as",
  "Gespeichert: {0}": "Saved: {0}",
  "Ordner zum Speichern wählen": "Choose a folder to save to",
  "Speichern fehlgeschlagen — siehe Konsole.": "Saving failed — see console.",
  "Diese Mind-Map-Notiz löschen (in den Papierkorb)": "Delete this mind map note (to the trash)",
  "„{0}“ löschen?": "Delete “{0}”?",
  "Die Notiz kommt in den Papierkorb (wie in Obsidian eingestellt) und lässt sich von dort zurückholen.":
    "The note goes to the trash (as set in Obsidian) and can be restored from there.",
  "Die Notiz wird aus diesem Browser gelöscht — endgültig.":
    "The note is deleted from this browser — for good.",
  "🗑 Löschen": "🗑 Delete",
  "Notiz „{0}“ gelöscht.": "Note “{0}” deleted.",
  "Stil der Werkzeugleiste": "Toolbar style",
  "Standard = Knöpfe mit Text wie bisher. Die anderen sind schlanke Symbol-Leisten; der Name steht beim Draufzeigen.":
    "Standard = buttons with text as before. The others are slim icon bars; the name shows when you point at a button.",
  "Linien-Icons": "Line icons",
  Emoji: "Emoji",
  "Farbige Icons": "Coloured icons",
  Farbpalette: "Colour palette",
  "Andere Farbtöne bei gleichem Kontrast. Die Karten speichern weiter die Standardfarben — „Standard“ stellt alles wieder her.":
    "Different hues with the same contrast. Maps keep storing the standard colours — “Standard” restores everything.",
  Standard: "Standard",
  Trendfarben: "Trend colours",
  "Erde & Garten": "Earth & garden",
  Juwelen: "Jewels",
  Retro: "Retro",
  "Ordner suchen … (leer lassen = durchblättern)": "Search folders … (leave empty = browse)",
  "{0} Ordner gefunden": "{0} folders found",
  "{0} Treffer": "{0} matches",
  "Antippen klappt auf · „Wählen“ übernimmt den Ordner": "Tap to expand · “Choose” takes the folder",
  Wählen: "Choose",
  "🧰 Werkzeugleiste": "🧰 Toolbar",
  "Reihenfolge mit ▲ ▼, Häkchen = sichtbar. Oben siehst du die Leiste, wie sie in der Karte erscheint.":
    "Order with ▲ ▼, tick = visible. Above you see the toolbar as it appears in the map.",
  "── Trennlinie ──": "── Separator ──",
  "⟷ Ab hier rechtsbündig": "⟷ Right-aligned from here",
  "nur am Handy/Tablet": "phone/tablet only",
  "📋 Menü (Rechtsklick / langes Drücken)": "📋 Menu (right-click / long press)",
  "Dasselbe Menü am Rechner und am Handy. Punkte mit Hinweis erscheinen nur in diesem Fall.":
    "The same menu on computer and phone. Entries with a note only appear in that case.",
  Trennlinie: "Separator",
  "📋 Kopieren": "📋 Copy",
  "Kopieren (mit Unterzweigen, Strg+C)": "Copy (with sub-branches, Ctrl+C)",
  "Ausschneiden (Strg+X)": "Cut (Ctrl+X)",
  "📥 Einfügen": "📥 Paste",
  "Einfügen (Strg+V)": "Paste (Ctrl+V)",
  "Ast duplizieren (Strg+D)": "Duplicate branch (Ctrl+D)",
  "🧹 Aufräumen": "🧹 Clean up",
  "Aufräumen (Auswahl oder dieser Ast)": "Clean up (selection or this branch)",
  "Ab hier rechtsbündig": "Right-aligned from here",
  "EN|DE": "EN|DE",
  "Sprache der Oberfläche": "Interface language",
  "nur bei losem Zweig": "only for a loose branch",
  "nicht an der Wurzel": "not on the root",
  "nur mit Hervorheben „neu“": "only with highlight “new”",
  "nur bei abgeglichener Notiz": "only in a synced note",
  "nur bei verknüpfter Blase": "only for a linked bubble",
  "nur bei verknüpfter Blase, am Rechner": "only for a linked bubble, on the computer",
  "nur an der Wurzel einer eingebetteten Karte": "only on the root of an embedded map",
  "nur mit Querverbindungen": "only with cross-connections",
  "nur wenn die Blase eine Notiz hat": "only if the bubble has a note",
  "Auszeichnung zeigen": "Show formatting",
  "**fett**, *kursiv*, ~~durchgestrichen~~, `Code`, ==markiert== und Links so zeigen wie in der Notiz. Links öffnen per Tipp auf die schon gewählte Blase. Aus = wie bisher.":
    "Show **bold**, *italic*, ~~strikethrough~~, `code`, ==highlights== and links as in the note. Links open with a tap on an already selected bubble. Off = as before.",
  "Bilder zeigen": "Show images",
  "![[bild.png]], ![](Adresse) und <img> als kleines Bild in der Blase.":
    "![[image.png]], ![](address) and <img> as a small picture in the bubble.",
  "Formeln zeigen": "Show formulas",
  "$…$ mit Obsidians Formel-Darstellung. Im SVG-Export fehlen Formeln.":
    "$…$ with Obsidian's formula rendering. Formulas are missing in the SVG export.",
  "Leer lassen = Vault-Wurzel. Der Ordner wird bei Bedarf angelegt.":
    "Leave empty for the vault root. The folder is created when needed.",
  "Neue Karte anlegen in": "Create new maps in",
  "Nach dem Anlegen direkt öffnen": "Open right after creating",
  "Einstellungen sichern": "Back up settings",
  "Alle Einstellungen exportieren": "Export all settings",
  "Öffnet das Speichern-Fenster des Systems.": "Opens the system’s save window.",
  "Legt die Datei in den Ordner der offenen Notiz: {0}": "Saves the file in the folder of the open note: {0}",
  "Exportieren …": "Export …",
  "Öffnet das Öffnen-Fenster des Systems.": "Opens the system’s open window.",
  "Zeigt die JSON-Dateien im Tresor zur Auswahl.": "Lists the JSON files in the vault to pick from.",
  "Keine JSON-Datei im Tresor gefunden — erst exportieren.": "No JSON file found in the vault — export first.",
  "Lädt eine JSON-Datei herunter.": "Downloads a JSON file.",
  "Legt „{0}“ oben im Tresor ab.": "Saves “{0}” at the top of the vault.",
  "Exportieren": "Export",
  "Einstellungen gesichert: {0}": "Settings saved in: {0}",
  "Einstellungen importieren": "Import settings",
  "Eine exportierte JSON-Datei wählen — ersetzt die aktuellen Einstellungen.": "Pick an exported JSON file — it replaces the current settings.",
  "Importieren …": "Import …",
  "Einstellungen importiert.": "Settings imported.",
  "Diese Datei ist keine Einstellungen-Datei von MarkDown MindMap.": "This file is not a MarkDown MindMap settings file.",
  "Obsidian-Titelleiste über der Karte ausblenden": "Hide Obsidian's title bar above the map",
  "Mehr Platz für die Karte (PC und Handy). Aus = die Leiste mit ← → Name ⋮ ist wieder da.": "More room for the map (PC and phone). Off = the bar with ← → name ⋮ is back.",
  "Ordner für Sicherungen": "Folder for backups",
  "Ziel von „📤 Sichern“. Darunter entsteht je Tag ein Unterordner ":
    "Target of “📤 Back up”. A sub-folder per day is created inside ",
  "Ordner wählen …": "Choose a folder …",
  "Einen Ordner ausserhalb des Vaults wählen": "Choose a folder outside the vault",
  "Kein Ordner gewählt — du kannst den Pfad auch eintippen.":
    "No folder chosen — you can also type the path.",
  "Zurück auf MindMaps/Backups": "Back to MindMaps/Backups",
  "✅ Im Vault: {0}/<Datum> — wird mitsynchronisiert.":
    "✅ Inside the vault: {0}/<date> — synced along.",
  "✅ Ausserhalb des Vaults: {0}/<Datum> — wird NICHT mitsynchronisiert. ":
    "✅ Outside the vault: {0}/<date> — NOT synced along. ",
  "Am Handy funktioniert dieser Pfad nicht.": "This path does not work on the phone.",
  "⚠️ {0} liegt ausserhalb des Vaults — das geht nur am Rechner. ":
    "⚠️ {0} is outside the vault — that only works on the desktop. ",
  "Auf diesem Gerät schlägt Sichern damit fehl.":
    "Backing up will fail on this device.",
  "Anordnung für neue Mind Maps": "Layout for new mind maps",
  "Startform. Sobald ein Ast von Hand gezogen wird, schaltet die Map auf „Frei“.":
    "Starting layout. As soon as a branch is dragged by hand, the map switches to “Free”.",
  "Obsidians Wischgesten in der Zeichenfläche unterdrücken":
    "Suppress Obsidian’s swipe gestures on the canvas",
  "Nötig auf Android: sonst versteht Obsidian jedes Wischen als „Seitenleiste öffnen“ ":
    "Needed on Android: otherwise Obsidian reads every swipe as “open sidebar” ",
  "und die Karte lässt sich nicht verschieben.": "and the map cannot be panned.",
  /* --- 1.24: Varianten, Hervorheben, Notiz-Blasen, Kartendaten ---------- */
  "Einstellungen von MarkDown MindMap öffnen":
    "Open MarkDown MindMap settings",
  "✨ Hervorheben (ganz gefüllt)":
    "✨ Highlight (filled)",
  "🔴 Hervorheben (roter Rand)":
    "🔴 Highlight (red border)",
  "Hervorgehoben":
    "Highlighted",
  "Hervorhebung entfernt":
    "Highlight removed",
  "✍️ Notiz-Blasen ausblenden":
    "✍️ Hide note bubbles",
  "✍️ Notiz-Blasen zeigen":
    "✍️ Show note bubbles",
  "Blasen, die aus dem Text der Notiz kamen, aus- und einblenden — die Notiz bleibt, wie sie ist":
    "Hide or show bubbles that came from the note's text — the note stays as it is",
  "Blasen aus dem Notiztext ausgeblendet — die Notiz bleibt, wie sie ist":
    "Bubbles from the note text hidden — the note stays as it is",
  "Alle Blasen werden wieder gezeigt":
    "All bubbles are shown again",
  "🗃️ Kartendaten (ausgeblendet) — antippen zum Zeigen":
    "🗃️ Map data (hidden) — tap to show",
  "🧪 Varianten (1 = bisher · 2 = neu)":
    "🧪 Variants (1 = current · 2 = new)",
  "Lose Zweige in der Notiz":
    "Loose branches in the note",
  "Gilt beim nächsten Speichern einer abgeglichenen Karte mit losen Zweigen.":
    "Applies the next time a synced map with loose branches is saved.",
  "1 — unter „🌱 Lose Zweige“ (bisher)":
    "1 — under “🌱 Loose branches” (current)",
  "2 — jeder lose Zweig eine eigene #, darunter ##":
    "2 — each loose branch its own #, its children ##",
  "Emoji einfügen — beim Bearbeiten einer Blase an der Schreibmarke":
    "Insert emoji — at the cursor while editing a bubble",
  "Erst eine Blase antippen oder bearbeiten — dann kommt das Zeichen in ihren Text.":
    "Tap or edit a bubble first — the emoji goes into its text.",
  "Hauptäste in der Notiz (neue Karten)": "Main branches in the note (new maps)",
  "Bestehende Karten behalten ihre Form.": "Existing maps keep their form.",
  "2 — Hauptäste ##, der Titel ist das einzige # (Standard)": "2 — main branches ##, the title is the only # (standard)",
  "1 — Hauptäste # wie der Titel (bisher)": "1 — main branches # like the title (before)",
  "Gesichter": "Faces",
  "Gesten & Menschen": "Gestures & people",
  "Natur": "Nature",
  "Essen": "Food",
  "Dinge & Arbeit": "Things & work",
  "Zeichen": "Symbols",
  "Hervorheben":
    "Highlight",
  "Neu: Häkchen „ganz gefüllt“ und „roter Rand“ im Menü, in der Notiz ==Text==. Ein neuer loser Zweig ist angehakt.":
    "New: tick boxes “filled” and “red border” in the menu, ==text== in the note. A new loose branch starts ticked.",
  "1 — bisher: lose Zweige immer gefüllt, kein ==":
    "1 — current: loose branches always filled, no ==",
  "2 — neu: Häkchen, in der Notiz ==Text==":
    "2 — new: tick boxes, ==text== in the note",
  "Größenstufen":
    "Size levels",
  "Bestehende Blasen behalten ihre Größe; die Stufe gilt für neu gewählte.":
    "Existing bubbles keep their size; the level applies to newly chosen ones.",
  "1 — bisher":
    "1 — current",
  "2 — neu: „Klein“ kleiner, „Sehr groß“ deutlich größer":
    "2 — new: “Small” smaller, “Extra large” much larger",

  /* --- 1.20: jede Seite schaltet nur, was sie zeigt --------------------- */
  "Äste von dort ausgeblendet — dort bleibt alles, wie es ist":
    "Branches from there hidden — nothing changes there",

  /* --- 1.19: die eingebettete Karte entscheidet mit --------------------- */
  "🔁 Einbetten — Äste aus „{0}“ hier zeigen":
    "🔁 Embed — show the branches from “{0}” here",
  "Äste der einbettenden Notizen ausgeblendet — dort bleibt alles, wie es ist":
    "Branches of the embedding notes hidden — nothing changes there",
  "Äste der einbettenden Notizen werden wieder gezeigt":
    "Branches of the embedding notes are shown again",

  /* --- 1.17: Auswahl anordnen, Form in der Notiz ------------------------ */
  "➡️ Auswahl: Baum nach rechts": "➡️ Selection: tree to the right",
  "⬅️ Auswahl: Baum nach links": "⬅️ Selection: tree to the left",
  "⬇️ Auswahl: Baum nach unten": "⬇️ Selection: tree downwards",
  "☀️ Auswahl: Stern (radial)": "☀️ Selection: star (radial)",
  "🧭 Auswahl anders anordnen …": "🧭 Arrange selection differently …",
  "📄 In der Notiz: {0} …": "📄 In the note: {0} …",
  "Überschrift (#)": "Heading (#)",
  "Text (ohne #)": "Plain text (no #)",
  "Listenpunkt (-)": "List item (-)",
  "In der Notiz jetzt: {0}": "In the note now: {0}",
  "Unter einem Text oder Listenpunkt gibt es in Markdown nur Listenpunkte.":
    "Below plain text or a list item, Markdown only allows list items.",

  /* --- 1.16.1: Aufraeumen ---------------------------------------------- */
  "🧹 Aufräumen (Auswahl oder dieser Ast)": "🧹 Clean up (selection or this branch)",
  "🧹 Auswahl aufräumen": "🧹 Clean up selection",
  "Aufgeräumt": "Cleaned up",
  "Aufgeräumt — {0} Blasen verschoben, nichts überdeckt sich mehr":
    "Cleaned up — {0} bubbles moved, nothing overlaps any more",
  "Hier lag schon alles sauber": "Everything was tidy here already",
  "Zuerst die Blasen auswählen, die aufgeräumt werden sollen (⬚ Auswahl).":
    "First select the bubbles to clean up (⬚ Select).",

  /* --- 1.16: Kaestchen, leere Karte, Mermaid bei geschlossener Karte --- */
  "Aufgabe abgehakt / wieder offen": "Task ticked / reopened",
  "☑ Aufgabe mit Kästchen (zum Abhaken)": "☑ Task with a checkbox (to tick off)",
  "Kästchen gesetzt": "Checkbox added",
  "Kästchen entfernt": "Checkbox removed",
  "Neue Mind Map — sofort loslegen": "New mind map — start right away",
  "Neue leere Mind Map (heutiges Datum)": "New blank mind map (today’s date)",
  "Mermaid-Block aktuell halten, auch wenn die Karte zu ist":
    "Keep the Mermaid block current even when the map is closed",
  "Schreibst du in einer abgeglichenen Notiz, zieht das Plugin nach 3 Sekunden Ruhe ":
    "When you write in a synced note, the plugin waits for 3 quiet seconds and then ",
  "den Mermaid-Block unten nach — auch ohne geöffnete Karte. ":
    "updates the Mermaid block at the bottom — even without the map open. ",
  "Betrifft nur Notizen, die schon eine abgeglichene Karte sind.":
    "Only affects notes that already are a synced map.",

  /* --- 1.15: Abgleich Notiz <-> Karte, eingebettete Notizen ------------ */
  "Aus der Notiz übernommen": "Taken over from the note",
  "↔️ Abgleich": "↔️ Sync",
  "Notiz ↔ Karte: Überschriften und Text der Notiz sind die Äste — in beide Richtungen (an/aus)":
    "Note ↔ map: the note’s headings and text are the branches — both ways (on/off)",
  "Abgleich aus — der Text der Notiz bleibt stehen": "Sync off — the note text stays as it is",
  "Abgleich an — Notiz und Karte sind jetzt dasselbe": "Sync on — note and map are now one",
  "Vorher gesichert: {0}": "Backed up first: {0}",
  "Abgleich NICHT eingeschaltet — die Sicherung davor ist fehlgeschlagen.":
    "Sync NOT switched on — the backup before it failed.",
  "„{0}“ konnte nicht abgeglichen werden — siehe Konsole.":
    "“{0}” could not be synced — see console.",
  "Mind Map Studio: „{0}“ enthält einen Git-Konflikt (<<<<<<< … >>>>>>>) oder unlesbare Kartendaten. Die Karte fasst die Notiz nicht an, bis das in der Notiz gelöst ist.":
    "Mind Map Studio: “{0}” contains a Git conflict (<<<<<<< … >>>>>>>) or unreadable map data. The map won’t touch this note until that is resolved in the note.",
  "Aus der eingebetteten Notiz übernommen": "Taken over from the embedded note",
  "Einbettung gelöst — jede Notiz hat wieder nur ihre eigenen Äste":
    "Embed removed — each note has only its own branches again",
  "Eine Karte kann sich nicht selbst einbetten.": "A map cannot embed itself.",
  "NICHT eingebettet — die Sicherung davor ist fehlgeschlagen.":
    "NOT embedded — the backup before it failed.",
  "Eingebettet — „{0}“ und dieser Ast gehören jetzt zusammen":
    "Embedded — “{0}” and this branch now belong together",
  "🔁 Einbetten (![[…]]) — beide Notizen bekommen die Äste der anderen":
    "🔁 Embed (![[…]]) — both notes get each other’s branches",
  // 1.41.0
  "Schritt zurück": "Undo",
  "Schritt vor": "Redo",
  "Ast löschen": "Delete",
  "Umbenennen": "Rename",
  "Astfarbe": "Colour",
  "Ins Bild": "Fit",
  "Größer": "Zoom in",
  "Kleiner": "Zoom out",
  "Notiz löschen": "Delete note",
  "Hilfe": "Help",
  "Einstellungen": "Settings",
  "Hell/Dunkel": "Light/dark",
  "Farbige Icons mit Text": "Coloured icons with labels",
  "Rücklink in der verknüpften Notiz": "Link back in the linked note",
  "Verknüpft eine Blase eine Notiz, bekommt diese Notiz eine Zeile mit Link zurück zu dieser Karte.":
    "When a bubble links to a note, that note gets a line linking back to this map.",
  // 1.42.0
  "⚙️ Menü": "⚙️ Menu",
  "Menü": "Menu",
  "Hell/Dunkel, Speichern, Hilfe, Einstellungen, Sprache": "Light/dark, save, help, settings, language",
  "Als Mind Map öffnen": "Open as mind map",
  // 1.43.0
  "Text in der Leiste ausblenden — nur Symbole, eine Reihe": "Hide the text in the bar — icons only, one row",
  "Text in der Leiste wieder zeigen": "Show the text in the bar again",
  "Text in der Werkzeugleiste": "Text in the toolbar",
  "Aus = nur Symbole, alles in einer Reihe. Umschalten auch mit „Aa“ unter der Leiste.":
    "Off = icons only, everything in one row. Also switch with “Aa” under the bar.",
  "Reihen der Werkzeugleiste am Handy": "Toolbar rows on the phone",
  // 1.44.0
  "Nur Hauptzweige": "Main branches only",
  "Alle Zweige zeigen": "Show all branches",
  "Weitere Knöpfe": "More buttons",
  "Hell": "Light",
  "Dunkel": "Dark",
  "Die Reihen schieben sich zusammen seitlich. Mit ausgeschaltetem Text immer eine Reihe.":
    "The rows slide sideways together. With the text off, always one row.",
};
