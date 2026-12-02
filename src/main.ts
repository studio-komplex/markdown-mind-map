/**
 * MarkDown MindMap — Plugin-Einstieg.
 *
 * Idee: Man baut die Mind Map visuell; das Plugin schreibt daraus in Echtzeit
 * EINE Markdown-Notiz (Mermaid-Mindmap + Sprungmarken-Gliederung + Maschinendaten).
 * Es werden keine Ordner angelegt und keine weiteren Notizen erzeugt.
 */

import {
  App,
  ItemView,
  Modal,
  Notice,
  Platform,
  Plugin,
  PluginSettingTab,
  Setting,
  TAbstractFile,
  TFile,
  TFolder,
  TextComponent,
  WorkspaceLeaf,
  editorLivePreviewField,
  finishRenderMath,
  loadMathJax,
  normalizePath,
  renderMath,
  setIcon,
} from "obsidian";
import { EditorState, StateEffect, StateField } from "@codemirror/state";
import { Decoration, DecorationSet, EditorView, WidgetType } from "@codemirror/view";
import { Lang, getLang, setLang, t } from "./i18n";

import { ausserhalbMoeglich, istAusserhalb, leseAussen, oeffnenDialog, ordnerDialog, schreibeAussen, speicherDialog } from "./ablage";
import { placeNew } from "./layout";
import { BRANCH_COLORS, LayoutMode, depthOf, emptyDoc } from "./model";
import { PALETTES, TextMeasurer, configureLook, paletteColor } from "./render";
import {
  ConflictError,
  DATA_MARKER,
  KONFLIKT_HINWEIS,
  applyToMarkdown,
  docToMarkdown,
  markdownToDoc,
  readable,
} from "./serialize";
import { configureNoteSync } from "./notesync";
import { Anordnung, BAR_STYLES, LEISTE, LEISTE_EXTRA, MENUE, MindMapStudioView, NotePickerModal, VIEW_TYPE_MINDMAP_STUDIO, ordne } from "./view";

interface MindMapStudioSettings {
  /** Zielordner fuer neu erstellte Mind-Map-Notizen. */
  folder: string;
  /** Anordnung, mit der eine frische Map startet. */
  defaultLayout: LayoutMode;
  /** Datei nach dem Anlegen sofort im Studio oeffnen. */
  openAfterCreate: boolean;
  /**
   * Handy/Tablet: Obsidians eigene Wischgesten innerhalb der Zeichenflaeche
   * unterdruecken. Ohne das deutet Obsidian jedes Wischen als „Seitenleiste
   * oeffnen" bzw. „Notiz wechseln" und die Karte laesst sich nicht schieben.
   */
  blockObsidianSwipes: boolean;
  /** Werkzeugleiste eingeklappt (mehr Platz für die Karte). */
  toolbarCollapsed: boolean;
  /**
   * Zielordner fuer Sicherungen (`📤 Sichern`). Darunter entsteht je Tag ein
   * Unterordner `YYYY-MM-DD`, damit man den Stand eines beliebigen Tages
   * zurueckholen kann, ohne den Ordner zuzumuellen.
   */
  backupFolder: string;
  /**
   * Sprache der Oberfläche.
   *
   * ⚠️ Vorgabe ist **Englisch** (Ansage 11.10.2026). Deutsch bleibt
   * gleichwertig erhalten und lässt sich hier oder direkt in der Karte
   * (unten rechts) umschalten.
   */
  language: Lang;
  /**
   * Abgeglichene Notizen auch dann nachziehen, wenn ihre Karte NICHT offen
   * ist: Wer in der Notiz schreibt, bekommt den Mermaid-Block unten aktuell —
   * auch für andere Markdown-Programme (Auftrag 12.10.2026).
   */
  liveMermaid: boolean;
  /** Lose Zweige im Text: 1 = unter „🌱 Lose Zweige" (bisher, Vorgabe) · 2 = je eine eigene `#`. */
  looseForm: 1 | 2;
  /** Main branches in the note of NEW maps (since 1.33.0): 2 = `##`, title the only `#` (standard) · 1 = `#` (before). */
  mainHeading: 1 | 2;
  /** Hervorheben (gefüllt / roter Rand, `==Text==`): "neu" (Vorgabe) · "alt" = wie vor 1.24. */
  highlight: "neu" | "alt";
  /** Größenstufen: "neu" (Vorgabe, Klein/Sehr groß echt kleiner/größer) · "alt" = wie vor 1.24. */
  sizes: "neu" | "alt";
  /** „✍️ Notiz-Blasen ausblenden" — Blasen, die nur aus dem Notiztext stammen. */
  hideNoteBubbles: boolean;
  /** Hide Obsidian's title bar (← → name ⋮) above the map — more room, PC and phone (since 1.38.0). */
  hideTitleBar: boolean;
  /**
   * Überschriften in der Notiz bis Ebene N (1–6, seit 1.25.0). Ein Zweig, der in
   * der KARTE neu angelegt wird und tiefer liegt, steht als Text in der Notiz.
   * 6 = wie bisher (alles Überschrift). Bestehende Zeilen bleiben unberührt.
   */
  headingMax: number;
  /** Motion on the map (since 1.36.0). false = everything appears at once, as before 1.34. */
  animations: boolean;
  /** Linking a bubble to a note writes a link back into that note (since 1.41.0). Website: on, Obsidian: off. */
  linkBack: boolean;
  /** Markdown in der Blase zeichnen (fett, Code, Links …) — seit 1.25.0, Vorgabe an. */
  mdText: boolean;
  /** Bilder in der Blase (`![[bild.png]]`, `![](url)`, `<img>`) — Vorgabe aus. */
  mdImages: boolean;
  /** Formeln `$…$` über Obsidians MathJax — Vorgabe aus. */
  mdMath: boolean;
  /** Werkzeugleiste: Reihenfolge + ausgeblendete Knöpfe (seit 1.27.0). Leer = Vorgabe. */
  bar: Anordnung;
  /** Blasen-Menü (Rechtsklick / langes Drücken): Reihenfolge + ausgeblendete Punkte. */
  menu: Anordnung;
  /** Toolbar style (since 1.28.0): key of BAR_STYLES, "standard" = labels as before. */
  barStyle: string;
  /** Since 1.43.0: rows of the toolbar on the phone (it scrolls sideways as one block). Text off → always one row. */
  barRows: number;
  /** Since 1.43.0: names next to the icons (switch "Aa" under the bar). Off = icons only, one row. */
  barText: boolean;
  /** Farbpalette der Äste (seit 1.27.3) — nur Darstellung, Dateien behalten die Standardfarben. */
  palette: string;
  /** Eigener Standard je Abschnitt der Einstellungen (💾, seit 1.27.1). */
  standards: Record<string, Partial<MindMapStudioSettings>>;
}

/** Running as the plain website (Front END) instead of inside Obsidian — set by its stand-in. */
const WEB = (Platform as { isWeb?: boolean }).isWeb === true;

const DEFAULT_SETTINGS: MindMapStudioSettings = {
  folder: "MindMaps",
  defaultLayout: "map",
  openAfterCreate: true,
  blockObsidianSwipes: true,
  toolbarCollapsed: false,
  backupFolder: "MindMaps/Backups",
  language: "en",
  liveMermaid: true,
  looseForm: 1,
  mainHeading: 2,
  highlight: "neu",
  sizes: "neu",
  hideNoteBubbles: false,
  hideTitleBar: true,
  animations: true,
  linkBack: WEB,
  headingMax: 2, // since 1.34.0: headings down to ## — a deeper branch made in the map is written as text
  mdText: true,
  mdImages: false,
  mdMath: false,
  // Toolbar default since 1.41.0 = his exported settings file (19.11.2026): "Main branches only" right after ↩ ↪ ✕.
  bar: {
    order: ["undo", "redo", "delete", "sep1", "fold", "note", "marquee", "rename", "emoji", "color", "branch", "sep2", "sibling", "tidy", "layout", "fitTouch", "noteBubbles", "fit", "zoomIn", "zoomOut", "copy", "cut", "paste", "spacer", "duplicate", "sync", "backup", "share", "source", "deleteNote", "help", "settings", "theme", "lang", "more"],
    hidden: [...LEISTE_EXTRA.filter((id) => id !== "tidy"), "fitTouch", "zoomOut", "zoomIn", "sep1", "branch", "sibling", "rename"],
  },
  menu: { order: [], hidden: [] },
  barStyle: "color", // since 1.42.0: coloured icons with their names (wish 19.11.2026)
  barRows: 2, // since 1.43.0: two rows on the phone (wish 19.11.2026)
  barText: true,
  palette: "erde", // since 1.45.0 (01.12.2026): his current look — earthy branch colours, "Rename" hidden in the bar (double-tap a bubble instead)
  standards: {},
};

/* ------------------------------------------------------------------ */
/* Kartendaten im Editor einklappen (Wunsch 22.10.2026)                */
/* ------------------------------------------------------------------ */

/**
 * Der Datenblock (`%%` + `mindmap-studio:v1` … `%%`) ist in der Lese-Ansicht
 * ohnehin unsichtbar. In der Bearbeiten-Ansicht (Live Preview) steht an seiner
 * Stelle ein schmaler Balken; antippen zeigt ihn. Die DATEI bleibt, wie sie ist —
 * andere Geräte und ältere Fassungen lesen sie weiter. Quelltext-Modus: unverändert.
 */
const DATEN_KOPF = /(^|\n)%%[ \t]*\r?\n[ \t]*mindmap-studio:v1[ \t]*\r?\n/;
const zeigeDaten = StateEffect.define<null>();

class DatenBalken extends WidgetType {
  eq(): boolean {
    return true;
  }
  toDOM(view: EditorView): HTMLElement {
    const el = document.createElement("div");
    el.className = "mms-data-fold";
    el.textContent = t("🗃️ Kartendaten (ausgeblendet) — antippen zum Zeigen");
    el.onclick = () => view.dispatch({ effects: zeigeDaten.of(null) });
    return el;
  }
  ignoreEvent(): boolean {
    return false;
  }
}

function datenDeko(state: EditorState, zeigen: boolean): DecorationSet {
  // ⚠️ Ein Fehler hier stoert JEDEN Editor — dann lieber den Datenblock zeigen wie bisher.
  try {
    if (zeigen || !state.field(editorLivePreviewField, false)) return Decoration.none;
    const text = state.doc.toString();
    const m = text.match(DATEN_KOPF);
    if (!m || m.index === undefined) return Decoration.none;
    const von = m.index + m[1].length;
    const schluss = text.indexOf("\n%%", m.index + m[0].length - 1);
    if (schluss < 0) return Decoration.none;
    return Decoration.set(
      Decoration.replace({ widget: new DatenBalken(), block: true }).range(
        state.doc.lineAt(von).from,
        state.doc.lineAt(schluss + 1).to
      )
    );
  } catch (e) {
    console.error("[MarkDown MindMap] Kartendaten einklappen fehlgeschlagen", e);
    return Decoration.none;
  }
}

const datenFalte = StateField.define<{ zeigen: boolean; deko: DecorationSet }>({
  create: (state) => ({ zeigen: false, deko: datenDeko(state, false) }),
  update(wert, tr) {
    const zeigen = wert.zeigen || tr.effects.some((e) => e.is(zeigeDaten));
    const modus = tr.startState.field(editorLivePreviewField, false) !== tr.state.field(editorLivePreviewField, false);
    if (!tr.docChanged && !modus && zeigen === wert.zeigen) return wert;
    return { zeigen, deko: datenDeko(tr.state, zeigen) };
  },
  provide: (f) => EditorView.decorations.from(f, (wert) => wert.deko),
});

/** Windows-taugliche Dateinamen (Vault-Regel: kein ? : " < > | * ). */
function safeFileName(name: string): string {
  return (
    name
      .replace(/[\\/:*?"<>|#^[\]]/g, " ")
      .replace(/\s+/g, " ")
      .trim()
      .slice(0, 80) || "Mind Map"
  );
}

function isoToday(): string {
  const d = new Date();
  const p = (n: number) => String(n).padStart(2, "0");
  return `${d.getFullYear()}-${p(d.getMonth() + 1)}-${p(d.getDate())}`;
}

export default class MindMapStudioPlugin extends Plugin {
  settings: MindMapStudioSettings = { ...DEFAULT_SETTINGS };

  async onload(): Promise<void> {
    await this.loadSettings();
    this.registerEditorExtension(datenFalte);

    this.registerView(
      VIEW_TYPE_MINDMAP_STUDIO,
      (leaf: WorkspaceLeaf) => new MindMapStudioView(leaf, this)
    );

    // Ein Klick, leere Fläche: kein Fenster, kein Titel (Auftrag 12.10.2026).
    // Bestehende Karten öffnet weiter der Befehl darunter bzw. das Datei-Menü.
    this.addRibbonIcon("git-fork", t("Neue Mind Map — sofort loslegen"), () => void this.newBlankMap());

    this.addCommand({
      id: "mindmap-studio-blank",
      name: t("Neue leere Mind Map (heutiges Datum)"),
      callback: () => void this.newBlankMap(),
    });

    this.addCommand({
      id: "mindmap-studio-new",
      name: t("Mind Map öffnen oder neue anlegen"),
      callback: () => this.promptNewMap(),
    });

    this.addCommand({
      id: "mindmap-studio-open-active",
      name: t("Aktive Notiz im MarkDown MindMap öffnen"),
      checkCallback: (checking: boolean) => {
        const file = this.app.workspace.getActiveFile();
        if (!file || file.extension !== "md") return false;
        if (!checking) void this.openInStudio(file);
        return true;
      },
    });

    // Datei-Kontextmenue
    this.registerEvent(
      this.app.workspace.on("file-menu", (menu, file: TAbstractFile) => {
        if (file instanceof TFile && file.extension === "md") {
          menu.addItem((item) =>
            item
              .setTitle(t("In MarkDown MindMap öffnen"))
              .setIcon("git-fork")
              .onClick(() => void this.openInStudio(file))
          );
        }
        if (file instanceof TFolder) {
          menu.addItem((item) =>
            item
              .setTitle(t("Neue Mind Map hier"))
              .setIcon("git-fork")
              .onClick(() => this.promptNewMap(file.path))
          );
        }
      })
    );

    // Aenderungen von aussen an offene Views weiterreichen
    this.registerEvent(
      this.app.vault.on("modify", (file: TAbstractFile) => {
        if (!(file instanceof TFile)) return;
        let offen = false;
        for (const leaf of this.app.workspace.getLeavesOfType(VIEW_TYPE_MINDMAP_STUDIO)) {
          const view = leaf.view;
          if (!(view instanceof MindMapStudioView)) continue;
          if (view.file?.path === file.path) offen = true;
          void view.onExternalChange(file);
        }
        // Karte zu: Die View kann nichts nachziehen — das Plugin tut es.
        if (!offen && file.extension === "md" && this.settings.liveMermaid) this.refreshLater(file);
      })
    );
    this.register(() => this.wartet.forEach((id) => window.clearTimeout(id)));

    // 🧠 in the top bar of every mind-map note: one tap to its map (since 1.42.0, wish 19.11.2026 — phone).
    if (!WEB) {
      type NotizView = ItemView & { file?: TFile | null };
      const knoepfe = new Map<NotizView, HTMLElement>();
      const pruefe = () => {
        const gesehen = new Set<NotizView>();
        this.app.workspace.iterateAllLeaves((leaf) => {
          const v = leaf.view as NotizView;
          gesehen.add(v);
          const karte = v.getViewType() === "markdown" && !!v.file && this.isMapNote(v.file);
          const da = knoepfe.get(v);
          if (karte && !da) {
            knoepfe.set(v, v.addAction("brain", t("Als Mind Map öffnen"), () => {
              if (v.file) void this.openInStudio(v.file);
            }));
          } else if (!karte && da) {
            da.remove();
            knoepfe.delete(v);
          }
        });
        for (const v of [...knoepfe.keys()]) if (!gesehen.has(v)) knoepfe.delete(v); // closed tabs
      };
      this.app.workspace.onLayoutReady(pruefe);
      this.registerEvent(this.app.workspace.on("layout-change", pruefe));
      this.registerEvent(this.app.workspace.on("file-open", pruefe));
      this.registerEvent(this.app.metadataCache.on("changed", pruefe));
      this.register(() => knoepfe.forEach((b) => b.remove()));
    }

    this.addSettingTab(new MindMapStudioSettingTab(this.app, this));
  }

  onunload(): void {
    // Obsidian raeumt die Views selbst ab; onClose() der View speichert noch.
    document.body.classList.remove("mms-hide-title");
  }

  async loadSettings(): Promise<void> {
    this.settings = Object.assign({}, DEFAULT_SETTINGS, (await this.loadData()) as Partial<MindMapStudioSettings> | null);
    // ⚠️ Sofort setzen, BEVOR irgendeine Ansicht baut — sonst steht die erste
    // Werkzeugleiste in der falschen Sprache da.
    setLang(this.settings.language);
    this.applyLook();
  }

  /** Einstellungen an die Bausteine weitergeben, die ohne Obsidian laufen (seit 1.24.0). */
  applyLook(): void {
    document.body.classList.toggle("mms-hide-title", this.settings.hideTitleBar !== false); // map tabs only (styles.css)
    const neu = this.settings.highlight !== "alt";
    configureNoteSync({ looseForm: this.settings.looseForm === 2 ? 2 : 1, highlight: neu });
    const s = this.settings;
    configureLook({
      highlight: neu,
      sizes: s.sizes === "alt" ? "alt" : "neu",
      md: s.mdText,
      img: s.mdText && s.mdImages,
      res: (src) => this.bildAdresse(src),
      // Bis MathJax geladen ist, steht `$…$` wie bisher als Text da.
      math: s.mdText && s.mdMath && this.mathReady,
      tex: (tex, px) => this.formel(tex, px),
      palette: s.palette,
    });
    if (s.mdText && s.mdMath && !this.mathLoad && typeof loadMathJax === "function")
      this.mathLoad = loadMathJax().then(() => {
        this.mathReady = true;
        this.applyLook();
        this.refreshViews();
      });
  }

  private mathReady = false;
  private mathLoad: Promise<void> | null = null;
  private formeln = new Map<string, { el: HTMLElement; w: number; h: number } | null>();

  /** `bild.png`, Pfad oder Webadresse → ladbare Adresse; unbekannt = null (Text bleibt). */
  private bildAdresse(src: string): string | null {
    if (/^(https?:|data:)/i.test(src)) return src;
    const f = this.app.metadataCache.getFirstLinkpathDest(src.replace(/%20/g, " "), "");
    return f ? this.app.vault.getResourcePath(f) : null;
  }

  /**
   * Formel einmal mit Obsidians MathJax setzen und messen (je Text und Größe
   * gemerkt). Gemessen wird kurz unsichtbar im Dokument — anders kennt der
   * Browser die Maße nicht.
   */
  private formel(tex: string, px: number): { el: HTMLElement; w: number; h: number } | null {
    if (!this.mathReady) return null;
    const key = px + "|" + tex;
    let hit = this.formeln.get(key);
    if (hit !== undefined) return hit;
    try {
      const el = renderMath(tex, false);
      const box = document.body.createDiv({ attr: { style: `position:absolute;visibility:hidden;font-size:${px}px` } });
      box.appendChild(el);
      const r = el.getBoundingClientRect();
      el.style.fontSize = px + "px";
      box.remove();
      hit = r.width ? { el, w: Math.ceil(r.width) + 2, h: Math.ceil(r.height) + 2 } : null;
      void finishRenderMath();
    } catch {
      hit = null;
    }
    this.formeln.set(key, hit);
    return hit;
  }

  async saveSettings(): Promise<void> {
    await this.saveData(this.settings);
  }

  /* ---------------------------------------------------------------- */

  /** Wartende Nachzüge je Datei. */
  private wartet = new Map<string, number>();
  private messer: TextMeasurer | null = null;

  /** Erst wenn in der Notiz 3 Sekunden lang nichts mehr geschrieben wurde. */
  private refreshLater(file: TFile): void {
    const alt = this.wartet.get(file.path);
    if (alt !== undefined) window.clearTimeout(alt);
    this.wartet.set(
      file.path,
      window.setTimeout(() => {
        this.wartet.delete(file.path);
        void this.refreshClosed(file);
      }, 3000)
    );
  }

  /**
   * Hält Mermaid-Block und Daten einer **abgeglichenen** Notiz aktuell,
   * während ihre Karte nicht offen ist.
   *
   * Derselbe Weg wie in der View — lesen, Text übernehmen, neue Blasen
   * hinsetzen, schreiben — nur ohne Zeichenfläche. Angefasst werden allein
   * Notizen, die schon eine abgeglichene Karte sind; der Text selbst bleibt,
   * wie er ist, geändert wird nur der Bereich darunter.
   */
  private async refreshClosed(file: TFile): Promise<void> {
    try {
      const md = await this.app.vault.read(file);
      if (!md.includes(DATA_MARKER) || !md.includes('"sync":true')) return;
      const p = markdownToDoc(md, file.basename);
      this.gewarnt.delete(file.path); // wieder lesbar: beim nächsten Konflikt erneut warnen
      // Ein harmloser Git-Konflikt (nur die Datumszeile) wird gleich mit weggeschrieben.
      if (!p.doc.sync || (!p.changed && readable(md) === md)) return;
      const messer = this.messer ?? (this.messer = new TextMeasurer());
      placeNew(p.doc, p.added ?? [], (n) => messer.layout(n, depthOf(p.doc, n.id)).size);
      const out = applyToMarkdown(md, p.doc, {
        existingFrontmatter: p.frontmatter,
        today: isoToday(),
        mirror: p.mirror,
      });
      // Inzwischen weitergeschrieben? Dann kommt gleich das nächste Ereignis.
      if (out === md || (await this.app.vault.read(file)) !== md) return;
      await this.app.vault.modify(file, out);
    } catch (e) {
      if (e instanceof ConflictError) this.warnConflict(file);
      else console.error("[MarkDown MindMap] Nachziehen bei geschlossener Karte fehlgeschlagen", e);
    }
  }

  /** Dateien, zu denen in dieser Sitzung schon gewarnt wurde — Obsidian Git schreibt oft mehrmals. */
  private gewarnt = new Set<string>();

  /** Git-Konflikt in einer Karten-Notiz: einmal deutlich sagen, sonst nichts tun. */
  warnConflict(file: TFile): void {
    if (this.gewarnt.has(file.path)) return;
    this.gewarnt.add(file.path);
    new Notice(t(KONFLIKT_HINWEIS, file.basename), 0); // 0 = bleibt stehen, bis man sie wegklickt
  }

  /**
   * Sofort loslegen: eine leere Karte, benannt nach dem heutigen Tag
   * (TTMMJJJJ HH-MM) — ohne Fenster, ohne Titel.
   *
   * Ist die jüngste Karte von heute noch leer, wird sie wieder geöffnet statt
   * eine weitere anzulegen; sonst läge nach fünf Klicks ein Stapel leerer
   * Notizen im Ordner.
   */
  async newBlankMap(): Promise<void> {
    const d = new Date();
    const zwei = (n: number) => String(n).padStart(2, "0");
    // Date + time (since 1.28.1): always a NEW map — the old rule reopened today's
    // last map when it was still empty. "/" and ":" are not allowed in file names,
    // so "10112026 11-48"; createMapNote() appends " 2" within the same minute.
    const titel = `${zwei(d.getDate())}${zwei(d.getMonth() + 1)}${d.getFullYear()} ${zwei(d.getHours())}-${zwei(d.getMinutes())}`;
    const file = await this.createMapNote(titel);
    if (file) await this.openInStudio(file);
  }

  /**
   * Das Fenster zum Öffnen **und** Anlegen.
   *
   * `folderOverride` kommt vom Ordner-Kontextmenü („🧠 Neue Mind Map hier") —
   * dann ist der Ordner schon gesetzt. Sonst greift der Standardordner aus den
   * Einstellungen, sodass ein Titel plus Eingabetaste genügt.
   */
  private promptNewMap(folderOverride?: string): void {
    new MindMapChooserModal(this.app, {
      defaultFolder: folderOverride ?? this.settings.folder ?? "",
      onOpenExisting: async (file) => {
        await this.openInStudio(file);
      },
      onCreate: async (title, folder) => {
        const file = await this.createMapNote(title, folder);
        if (file && this.settings.openAfterCreate) await this.openInStudio(file);
      },
    }).open();
  }

  /** Legt die Notiz an (Ordner wird bei Bedarf erzeugt) und gibt sie zurueck. */
  async createMapNote(rawTitle: string, folderOverride?: string): Promise<TFile | null> {
    const title = rawTitle.trim() || "Neue Mind Map";
    const folder = normalizePath(folderOverride ?? this.settings.folder ?? "");

    if (folder && folder !== "/" && !this.app.vault.getAbstractFileByPath(folder)) {
      try {
        await this.app.vault.createFolder(folder);
      } catch {
        /* existiert bereits — egal */
      }
    }

    const base = safeFileName(title);
    let path = folder && folder !== "/" ? `${folder}/${base}.md` : `${base}.md`;
    let i = 2;
    while (this.app.vault.getAbstractFileByPath(path)) {
      path = folder && folder !== "/" ? `${folder}/${base} ${i}.md` : `${base} ${i}.md`;
      i++;
    }

    const doc = emptyDoc(title);
    doc.layout = this.settings.defaultLayout;
    doc.sync = true; // neue Karten: Text der Notiz und Karte sind dasselbe
    if (this.settings.mainHeading !== 1) doc.headStart = 2; // main branches `##` (since 1.33.0)
    const md = docToMarkdown(doc, { existingFrontmatter: null, today: isoToday() });

    try {
      const file = await this.app.vault.create(path, md);
      new Notice(t("Mind Map angelegt: {0}", file.basename));
      return file;
    } catch (e) {
      console.error("[MarkDown MindMap] Anlegen fehlgeschlagen", e);
      new Notice(t("MarkDown MindMap: Notiz konnte nicht angelegt werden — siehe Konsole."));
      return null;
    }
  }

  /**
   * Alle offenen Karten neu beschriften — nach einem Sprachwechsel.
   *
   * ⚠️ Nur die Oberflaeche wird neu gebaut, das Dokument bleibt unangetastet.
   * Ein Neuladen der Datei wuerde ungesicherte Zuege verwerfen.
   */
  refreshViews(): void {
    for (const leaf of this.app.workspace.getLeavesOfType(VIEW_TYPE_MINDMAP_STUDIO)) {
      const view = leaf.view;
      if (view instanceof MindMapStudioView) view.rebuildUi();
    }
  }

  /** A note that holds a mind map (property `mindmap-studio: true` or `typ: mindmap`) — same test as the map chooser. */
  isMapNote(file: TFile): boolean {
    const fm = this.app.metadataCache.getFileCache(file)?.frontmatter;
    return fm?.["mindmap-studio"] === true || fm?.["typ"] === "mindmap";
  }

  /** Oeffnet eine bestehende Notiz im visuellen Editor (bestehender Tab wird wiederverwendet). */
  async openInStudio(file: TFile): Promise<void> {
    // ⚠️ since 1.42.0: also tabs Obsidian has not loaded yet (many tabs, phone) — their
    // view is only a placeholder without `file`, the note's path is in the saved state.
    // And really switch there: revealLeaf alone left the phone where it was ("nothing happens").
    const existing = this.app.workspace.getLeavesOfType(VIEW_TYPE_MINDMAP_STUDIO).find((l) => {
      const v = l.view;
      if (v instanceof MindMapStudioView && v.file) return v.file.path === file.path;
      return (l.getViewState().state as { file?: string } | undefined)?.file === file.path;
    });
    if (existing) {
      await this.app.workspace.revealLeaf(existing);
      this.app.workspace.setActiveLeaf(existing, { focus: true });
      return;
    }

    const leaf = this.app.workspace.getLeaf("tab");
    await leaf.setViewState({
      type: VIEW_TYPE_MINDMAP_STUDIO,
      active: true,
      state: { file: file.path },
    });
    const view = leaf.view;
    if (view instanceof MindMapStudioView && view.file?.path !== file.path) {
      await view.loadFile(file);
    }
    void this.app.workspace.revealLeaf(leaf);
  }
}

/* ------------------------------------------------------------------ */
/* Modal: bestehende Karte öffnen ODER neue anlegen                    */
/* ------------------------------------------------------------------ */

interface ChooserOptions {
  /** Zielordner, mit dem die Ordnerwahl vorbelegt wird. */
  defaultFolder: string;
  onOpenExisting: (file: TFile) => void | Promise<void>;
  onCreate: (title: string, folder: string) => void | Promise<void>;
}

/**
 * Ein Fenster für beides:
 *
 *  · **schnell anlegen** — Titel tippen, Eingabetaste; der Ordner ist mit dem
 *    Standard aus den Einstellungen vorbelegt, es muss nichts gewählt werden;
 *  · **gezielt anlegen** — Ordner im Ausklappfeld wählen, dann landet die
 *    Karte sofort dort statt im Sammelordner;
 *  · **bestehende öffnen** — die Liste zeigt vorhandene Karten nach Ordner
 *    gruppiert, das Suchfeld filtert sie.
 */
class MindMapChooserModal extends Modal {
  private opts: ChooserOptions;
  private query = "";
  private folder: string;
  private listEl!: HTMLElement;
  private countEl!: HTMLElement;
  private karten: TFile[] = [];
  private treffer: TFile[] = [];
  private markiert = -1;
  private alleNotizen = false;

  constructor(app: App, opts: ChooserOptions) {
    super(app);
    this.opts = opts;
    this.folder = opts.defaultFolder;
  }

  /** Alle Notizen, die eine Mind Map enthalten. */
  private sammleKarten(): TFile[] {
    const files = this.app.vault.getMarkdownFiles();
    if (this.alleNotizen) return files.sort((a, b) => a.path.localeCompare(b.path, "de"));
    return files
      .filter((f) => {
        const cache = this.app.metadataCache.getFileCache(f);
        const fm = cache?.frontmatter;
        return fm?.["mindmap-studio"] === true || fm?.["typ"] === "mindmap";
      })
      .sort((a, b) => a.path.localeCompare(b.path, "de"));
  }

  onOpen(): void {
    const { contentEl } = this;
    contentEl.addClass("mms-chooser");
    contentEl.createEl("h3", { text: t("MarkDown MindMap") });

    // --- Suchfeld: filtert die Liste UND liefert den Titel für eine neue Karte
    const suche = contentEl.createEl("input", {
      type: "text",
      cls: "mms-modal-input",
      placeholder: t("Karte suchen oder Titel für eine neue eingeben …"),
    });
    suche.addEventListener("input", () => {
      this.query = suche.value;
      this.markiert = -1;
      this.zeichneListe();
    });
    suche.addEventListener("keydown", (ev: KeyboardEvent) => {
      if (ev.key === "ArrowDown" || ev.key === "ArrowUp") {
        ev.preventDefault();
        if (!this.treffer.length) return;
        this.markiert =
          ev.key === "ArrowDown"
            ? Math.min(this.markiert + 1, this.treffer.length - 1)
            : Math.max(this.markiert - 1, -1);
        this.zeichneListe();
        return;
      }
      if (ev.key === "Enter") {
        ev.preventDefault();
        // Markierter Treffer öffnet; sonst wird angelegt.
        if (this.markiert >= 0 && this.treffer[this.markiert]) this.oeffne(this.treffer[this.markiert]);
        else this.anlegen();
      }
    });

    this.countEl = contentEl.createDiv({ cls: "mms-chooser-count" });
    this.listEl = contentEl.createDiv({ cls: "mms-chooser-list" });

    // --- Zeile „neu anlegen": Ordnerwahl + Knopf
    const neu = contentEl.createDiv({ cls: "mms-chooser-new" });
    neu.createSpan({ cls: "mms-chooser-label", text: t("Neue Karte anlegen in") });

    const select = neu.createEl("select", { cls: "mms-chooser-folder" });
    for (const [value, text] of folderOptions(this.app, this.folder)) select.createEl("option", { value, text });
    select.value = this.folder;
    select.addEventListener("change", () => (this.folder = select.value));

    const anlegenBtn = neu.createEl("button", { text: t("＋ Anlegen"), cls: "mod-cta" });
    anlegenBtn.onclick = () => this.anlegen();

    // --- Fußzeile
    const fuss = contentEl.createDiv({ cls: "mms-chooser-foot" });
    const umschalter = fuss.createEl("button", { text: t("Alle Notizen zeigen") });
    umschalter.onclick = () => {
      this.alleNotizen = !this.alleNotizen;
      umschalter.setText(this.alleNotizen ? t("Nur Mind Maps zeigen") : t("Alle Notizen zeigen"));
      this.karten = this.sammleKarten();
      this.zeichneListe();
    };
    fuss.createSpan({
      cls: "mms-modal-hint",
      text: t("Eingabetaste legt an · ↑ ↓ wählt eine bestehende Karte"),
    });

    this.karten = this.sammleKarten();
    this.zeichneListe();
    window.setTimeout(() => suche.focus(), 0);
  }

  private zeichneListe(): void {
    const q = this.query.trim().toLowerCase();
    this.treffer = q
      ? this.karten.filter((f) => f.path.toLowerCase().includes(q))
      : this.karten;
    this.treffer = this.treffer.slice(0, 200);

    this.listEl.empty();
    this.countEl.setText(
      this.treffer.length
        ? `${this.treffer.length} ${this.alleNotizen ? "Notizen" : "Karten"}${q ? " gefunden" : ""}`
        : q
        ? t("Nichts gefunden — die Eingabetaste legt eine neue Karte mit diesem Titel an.")
        : t("Noch keine Mind Maps im Vault.")
    );

    // Nach Ordner gruppieren — das sind die „Kategorien"
    const gruppen = new Map<string, TFile[]>();
    for (const f of this.treffer) {
      const ordner = f.parent?.path && f.parent.path !== "/" ? f.parent.path : "／ Vault-Wurzel";
      if (!gruppen.has(ordner)) gruppen.set(ordner, []);
      (gruppen.get(ordner) as TFile[]).push(f);
    }

    let index = 0;
    for (const [ordner, dateien] of gruppen) {
      this.listEl.createDiv({ cls: "mms-chooser-group", text: `📁 ${ordner}` });
      for (const f of dateien) {
        const eigen = index;
        const zeile = this.listEl.createDiv({
          cls: "mms-chooser-item" + (eigen === this.markiert ? " is-active" : ""),
        });
        zeile.createSpan({ cls: "mms-chooser-name", text: f.basename });
        zeile.onclick = () => this.oeffne(f);
        if (eigen === this.markiert) window.setTimeout(() => zeile.scrollIntoView({ block: "nearest" }), 0);
        index++;
      }
    }
  }

  private oeffne(file: TFile): void {
    this.close();
    void this.opts.onOpenExisting(file);
  }

  private anlegen(): void {
    const titel = this.query.trim();
    if (!titel) {
      new Notice(t("Bitte einen Titel eingeben."));
      return;
    }
    this.close();
    void this.opts.onCreate(titel, this.folder);
  }

  onClose(): void {
    this.contentEl.empty();
  }
}

/* ------------------------------------------------------------------ */
/* Einstellungen                                                       */
/* ------------------------------------------------------------------ */

/**
 * Alle Ordner des Vaults für eine Auswahlliste (Wert → Anzeige), Wurzel zuerst.
 * `jetzt` steht auch drin, wenn es den Ordner noch nicht gibt — er wird beim
 * Anlegen erzeugt. Genutzt im Anlege-Fenster und in den Einstellungen.
 */
function folderOptions(app: App, jetzt: string): Array<[string, string]> {
  const pfade = app.vault
    .getAllLoadedFiles()
    .filter((f): f is TFolder => f instanceof TFolder && !!f.path && f.path !== "/")
    .map((f) => f.path)
    .sort((a, b) => a.localeCompare(b, "de"));
  const opts: Array<[string, string]> = [["", t("／ (Vault-Wurzel)")], ...pfade.map((p): [string, string] => [p, p])];
  if (jetzt && !pfade.includes(jetzt)) opts.push([jetzt, t("{0} (wird angelegt)", jetzt)]);
  return opts;
}

class MindMapStudioSettingTab extends PluginSettingTab {
  plugin: MindMapStudioPlugin;

  constructor(app: App, plugin: MindMapStudioPlugin) {
    super(app, plugin);
    this.plugin = plugin;
  }

  /**
   * Liste zum Umordnen und Ein-/Ausblenden (Leiste, Menü — seit 1.27.0).
   * ▲ ▼ statt Ziehen: Ziehen mit dem Finger ist in Obsidians Einstellungen am
   * Handy unzuverlässig. Baut nur den eigenen Abschnitt neu, die Seite springt
   * nicht nach oben. `knopf` gesetzt = es gibt eine Vorschau wie in der Karte.
   */
  private reihen(
    titel: string,
    desc: string,
    eintraege: Array<{ id: string; name: string; knopf?: string; icon?: string; hinweis?: string }>,
    lies: () => Anordnung,
    schreib: (a: Anordnung) => void
  ): void {
    new Setting(this.containerEl).setName(titel).setHeading();
    this.containerEl.createEl("p", { text: desc, cls: "setting-item-description" });
    const box = this.containerEl.createDiv({ cls: "mms-reihen" });
    const info = new Map(eintraege.map((e) => [e.id, e]));
    const vorschau = eintraege.some((e) => e.knopf);
    const zeichne = (offen: boolean) => {
      box.empty();
      const order = ordne(lies().order, eintraege.map((e) => e.id));
      const aus = new Set(lies().hidden);
      const speichere = async (o: string[], h: Set<string>) => {
        schreib({ order: o, hidden: [...h] });
        await this.plugin.saveSettings();
        this.plugin.refreshViews();
        zeichne(true);
      };
      if (vorschau) {
        const v = box.createDiv({ cls: "mms-reihen-vorschau" });
        for (const id of order) {
          if (aus.has(id)) continue;
          const { knopf: k, icon } = info.get(id) ?? {};
          if (icon) setIcon(v.createSpan({ cls: "mms-reihen-chip" }), icon); // preview in the line-icon styles
          else if (k) v.createSpan({ cls: "mms-reihen-chip", text: k });
          else v.createSpan({ cls: id === "spacer" ? "mms-reihen-luecke" : "mms-reihen-trenn" });
        }
      }
      const liste = box.createEl("details", { cls: "mms-reihen-liste" });
      liste.open = offen;
      liste.createEl("summary", { text: t("Bearbeiten ({0} sichtbar von {1})", order.length - aus.size, order.length) });
      order.forEach((id, i) => {
        const e = info.get(id);
        if (!e) return;
        const zeile = liste.createDiv({ cls: "mms-reihen-zeile" + (aus.has(id) ? " is-aus" : "") });
        const an = zeile.createEl("input", { type: "checkbox" });
        an.checked = !aus.has(id);
        an.onchange = () => {
          if (an.checked) aus.delete(id);
          else aus.add(id);
          void speichere(order, aus);
        };
        const text = zeile.createDiv({ cls: "mms-reihen-name", text: e.name });
        if (e.hinweis) text.createDiv({ cls: "mms-reihen-hinweis", text: e.hinweis });
        const tausch = (j: number) => {
          const o = [...order];
          [o[i], o[j]] = [o[j], o[i]];
          void speichere(o, aus);
        };
        const hoch = zeile.createEl("button", { text: "▲", attr: { "aria-label": t("nach oben") } });
        hoch.disabled = i === 0;
        hoch.onclick = () => tausch(i - 1);
        const runter = zeile.createEl("button", { text: "▼", attr: { "aria-label": t("nach unten") } });
        runter.disabled = i === order.length - 1;
        runter.onclick = () => tausch(i + 1);
      });
    };
    zeichne(false);
  }

  /**
   * Knopfreihe am Ende eines Abschnitts (seit 1.27.1): 💾 jetzigen Stand als
   * eigenen Standard merken · ↺ ihn zurückholen (nur wenn gemerkt) · 🏭
   * Werkseinstellung. Wirkt nur auf die Felder dieses Abschnitts.
   */
  private standardKnoepfe(id: string, felder: Array<keyof MindMapStudioSettings>): void {
    const s = this.plugin.settings;
    const auszug = (q: Partial<MindMapStudioSettings>) =>
      JSON.parse(JSON.stringify(felder.reduce<Record<string, unknown>>((o, f) => ((o[f] = q[f]), o), {}))) as Partial<MindMapStudioSettings>;
    const setze = async (werte: Partial<MindMapStudioSettings>) => {
      Object.assign(s, JSON.parse(JSON.stringify(werte)));
      await this.plugin.saveSettings();
      setLang(s.language);
      this.plugin.applyLook();
      this.plugin.refreshViews();
      this.neuZeichnen();
    };
    const eigener = s.standards[id];
    const reihe = new Setting(this.containerEl).setName(t("Standard für diesen Abschnitt"));
    reihe.addButton((b) =>
      b.setButtonText(t("💾 Als Standard speichern")).onClick(async () => {
        s.standards = { ...s.standards, [id]: auszug(s) };
        await this.plugin.saveSettings();
        new Notice(t("Als Standard gespeichert."));
        this.neuZeichnen();
      })
    );
    if (eigener) reihe.addButton((b) => b.setButtonText(t("↺ Mein Standard")).onClick(() => void setze(eigener)));
    reihe.addButton((b) => b.setButtonText(t("🏭 Werkseinstellung")).onClick(() => void setze(auszug(DEFAULT_SETTINGS))));
  }

  /** Seite neu zeichnen, ohne nach oben zu springen (am Handy wichtig). */
  private neuZeichnen(): void {
    const rollt = this.containerEl.closest(".vertical-tab-content") ?? this.containerEl;
    const y = rollt.scrollTop;
    this.display();
    rollt.scrollTop = y;
  }

  display(): void {
    const { containerEl } = this;
    containerEl.empty();
    containerEl.createEl("p", {
      text:
        t("Jede Mind Map ist genau eine Markdown-Notiz. Beim Zeichnen wird sie fortlaufend ") +
        t("neu geschrieben: Mermaid-Mindmap zum Anschauen, Gliederung als Sprungmarken, ") +
        t("dazu ein Datenblock mit Positionen und Farben."),
      cls: "setting-item-description",
    });

    new Setting(containerEl)
      .setName(t("Sprache"))
      .setDesc(
        t(
          "Sprache der Oberfläche. Deutsch lässt sich auch direkt in der Karte unten rechts umschalten."
        )
      )
      .addDropdown((dd) =>
        dd
          .addOptions({ en: "English", de: "Deutsch" })
          .setValue(this.plugin.settings.language)
          .onChange(async (wert) => {
            this.plugin.settings.language = wert === "de" ? "de" : "en";
            setLang(this.plugin.settings.language);
            await this.plugin.saveSettings();
            this.plugin.refreshViews();
            this.display(); // Einstellungsseite selbst neu beschriften
          })
      );

    // Folders exist only in Obsidian — the website (Front END) has no vault folders.
    if (!WEB) {
      let ordnerFeld: TextComponent | null = null;
      new Setting(containerEl)
        .setName(t("Ordner für neue Mind Maps"))
        .setDesc(t("Leer lassen = Vault-Wurzel. Der Ordner wird bei Bedarf angelegt."))
        // Pfad tippen ODER im Ordnerbaum wählen (wie Obsidians Dateiliste links, seit 1.27.2).
        .addText((feld) => {
          feld
            .setPlaceholder("MindMaps")
            .setValue(this.plugin.settings.folder)
            .onChange(async (value) => {
              this.plugin.settings.folder = value.trim().replace(/^\/+|\/+$/g, "");
              await this.plugin.saveSettings();
            });
          ordnerFeld = feld;
        })
        .addButton((b) =>
          b
            .setButtonText(t("📂 Ordner wählen …"))
            .onClick(() =>
              new NotePickerModal(this.app, {
                title: t("Ordner für neue Mind Maps"),
                onChoose: () => undefined,
                ordnerWahl: async (pfad) => {
                  this.plugin.settings.folder = pfad;
                  await this.plugin.saveSettings();
                  ordnerFeld?.setValue(pfad);
                },
              }).open()
            )
        );

      const sicherungSetting = new Setting(containerEl)
        .setName(t("Ordner für Sicherungen"))
        .setDesc(
          t("Ziel von „📤 Sichern“. Darunter entsteht je Tag ein Unterordner ") +
            t("(z. B. .../2026-08-27), damit der Stand eines beliebigen Tages erhalten bleibt.")
        );

      // Zeigt in einfachen Worten, wohin es wirklich geht — der Unterschied
      // zwischen „im Vault“ und „daneben“ ist an einem Pfad nicht abzulesen.
      const hinweis = containerEl.createDiv({ cls: "setting-item-description mms-backup-hint" });
      const zeigeHinweis = () => {
        const wert = this.plugin.settings.backupFolder || "MindMaps/Backups";
        if (!istAusserhalb(wert)) {
          hinweis.setText(t("✅ Im Vault: {0}/<Datum> — wird mitsynchronisiert.", wert));
          return;
        }
        hinweis.setText(
          ausserhalbMoeglich()
            ? t("✅ Ausserhalb des Vaults: {0}/<Datum> — wird NICHT mitsynchronisiert. ", wert) +
                t("Am Handy funktioniert dieser Pfad nicht.")
            : t("⚠️ {0} liegt ausserhalb des Vaults — das geht nur am Rechner. ", wert) +
                t("Auf diesem Gerät schlägt Sichern damit fehl.")
        );
      };

      sicherungSetting.addText((text) =>
        text
          .setPlaceholder("MindMaps/Backups")
          .setValue(this.plugin.settings.backupFolder)
          .onChange(async (value) => {
            this.plugin.settings.backupFolder = value.trim();
            await this.plugin.saveSettings();
            zeigeHinweis();
          })
      );

      // Der Ordner-Dialog des Betriebssystems — nur am Rechner vorhanden.
      if (ausserhalbMoeglich()) {
        sicherungSetting.addButton((b) =>
          b
            .setButtonText(t("Ordner wählen …"))
            .setTooltip(t("Einen Ordner ausserhalb des Vaults wählen"))
            .onClick(async () => {
              const gewaehlt = await ordnerDialog();
              if (!gewaehlt) {
                new Notice(t("Kein Ordner gewählt — du kannst den Pfad auch eintippen."));
                return;
              }
              this.plugin.settings.backupFolder = gewaehlt;
              await this.plugin.saveSettings();
              this.display();
            })
        );
      }

      sicherungSetting.addExtraButton((b) =>
        b
          .setIcon("rotate-ccw")
          .setTooltip(t("Zurück auf MindMaps/Backups"))
          .onClick(async () => {
            this.plugin.settings.backupFolder = DEFAULT_SETTINGS.backupFolder;
            await this.plugin.saveSettings();
            this.display();
          })
      );

      zeigeHinweis();
    }

    new Setting(containerEl)
      .setName(t("Anordnung für neue Mind Maps"))
      .setDesc(t("Startform. Sobald ein Ast von Hand gezogen wird, schaltet die Map auf „Frei“."))
      .addDropdown((dd) =>
        dd
          .addOptions({
            map: t("🧠 Klassisch (beidseitig)"),
            right: t("➡️ Baum nach rechts"),
            down: t("⬇️ Baum nach unten"),
            radial: t("☀️ Stern (radial)"),
            free: t("✋ Frei (Handarbeit)"),
          })
          .setValue(this.plugin.settings.defaultLayout)
          .onChange(async (value) => {
            this.plugin.settings.defaultLayout = value as LayoutMode;
            await this.plugin.saveSettings();
          })
      );

    new Setting(containerEl)
      .setName(t("Obsidian-Titelleiste über der Karte ausblenden"))
      .setDesc(t("Mehr Platz für die Karte (PC und Handy). Aus = die Leiste mit ← → Name ⋮ ist wieder da."))
      .addToggle((t) =>
        t.setValue(this.plugin.settings.hideTitleBar !== false).onChange(async (value) => {
          this.plugin.settings.hideTitleBar = value;
          this.plugin.applyLook();
          await this.plugin.saveSettings();
        })
      );

    new Setting(containerEl)
      .setName(t("Nach dem Anlegen direkt öffnen"))
      .addToggle((t) =>
        t.setValue(this.plugin.settings.openAfterCreate).onChange(async (value) => {
          this.plugin.settings.openAfterCreate = value;
          await this.plugin.saveSettings();
        })
      );

    new Setting(containerEl)
      .setName(t("Mermaid-Block aktuell halten, auch wenn die Karte zu ist"))
      .setDesc(
        t("Schreibst du in einer abgeglichenen Notiz, zieht das Plugin nach 3 Sekunden Ruhe ") +
          t("den Mermaid-Block unten nach — auch ohne geöffnete Karte. ") +
          t("Betrifft nur Notizen, die schon eine abgeglichene Karte sind.")
      )
      .addToggle((schalter) =>
        schalter.setValue(this.plugin.settings.liveMermaid).onChange(async (value) => {
          this.plugin.settings.liveMermaid = value;
          await this.plugin.saveSettings();
        })
      );

    const stufen: Record<string, string> = {};
    for (let i = 1; i < 6; i++) stufen[i] = t("{0} — tiefer als Text", "#".repeat(i));
    stufen[6] = t("###### — alles Überschrift (bisher)");
    new Setting(containerEl)
      .setName(t("Überschriften in der Notiz bis"))
      .setDesc(
        t("Ein Zweig, den du in der Karte neu anlegst und der tiefer liegt, steht in einer ") +
          t("abgeglichenen Notiz als Text statt als Überschrift. Vorhandene Zeilen bleiben, wie sie sind.")
      )
      .addDropdown((dd) =>
        dd
          .addOptions(stufen)
          .setValue(String(this.plugin.settings.headingMax))
          .onChange(async (w) => {
            this.plugin.settings.headingMax = Number(w);
            await this.plugin.saveSettings();
          })
      );
    new Setting(containerEl)
      .setName(t("Animationen"))
      .setDesc(t("Blasen wachsen aus ihrem Ast, wandern beim Einklappen zurück und gleiten an neue Plätze. Aus: alles erscheint sofort."))
      .addToggle((w) =>
        w.setValue(this.plugin.settings.animations).onChange(async (an) => {
          this.plugin.settings.animations = an;
          await this.plugin.saveSettings();
        })
      );
    new Setting(containerEl)
      .setName(t("Rücklink in der verknüpften Notiz"))
      .setDesc(t("Verknüpft eine Blase eine Notiz, bekommt diese Notiz eine Zeile mit Link zurück zu dieser Karte."))
      .addToggle((w) =>
        w.setValue(this.plugin.settings.linkBack).onChange(async (an) => {
          this.plugin.settings.linkBack = an;
          await this.plugin.saveSettings();
        })
      );
    this.standardKnoepfe("allgemein", ["language", "folder", "backupFolder", "defaultLayout", "openAfterCreate", "liveMermaid", "headingMax", "animations", "linkBack"]);

    new Setting(containerEl).setName(t("✒️ Markdown in der Blase")).setHeading();
    const md = (name: string, desc: string, an: boolean, setze: (v: boolean) => void) =>
      new Setting(containerEl)
        .setName(name)
        .setDesc(desc)
        .addToggle((s) =>
          s.setValue(an).onChange(async (v) => {
            setze(v);
            await this.plugin.saveSettings();
            this.plugin.applyLook();
            this.plugin.refreshViews();
          })
        );
    md(
      t("Auszeichnung zeigen"),
      t("**fett**, *kursiv*, ~~durchgestrichen~~, `Code`, ==markiert== und Links so zeigen wie in der Notiz. Links öffnen per Tipp auf die schon gewählte Blase. Aus = wie bisher."),
      this.plugin.settings.mdText,
      (v) => (this.plugin.settings.mdText = v)
    );
    md(
      t("Bilder zeigen"),
      t("![[bild.png]], ![](Adresse) und <img> als kleines Bild in der Blase."),
      this.plugin.settings.mdImages,
      (v) => (this.plugin.settings.mdImages = v)
    );
    md(
      t("Formeln zeigen"),
      t("$…$ mit Obsidians Formel-Darstellung. Im SVG-Export fehlen Formeln."),
      this.plugin.settings.mdMath,
      (v) => (this.plugin.settings.mdMath = v)
    );
    this.standardKnoepfe("markdown", ["mdText", "mdImages", "mdMath"]);

    new Setting(containerEl).setName(t("🎨 Farben")).setHeading();
    let proben: HTMLElement | null = null;
    const zeigeProben = () => {
      if (!proben) return;
      proben.empty();
      for (const h of BRANCH_COLORS) proben.createSpan({ cls: "mms-swatch", attr: { style: `background:${paletteColor(h)}` } });
    };
    new Setting(containerEl)
      .setName(t("Farbpalette"))
      .setDesc(t("Andere Farbtöne bei gleichem Kontrast. Die Karten speichern weiter die Standardfarben — „Standard“ stellt alles wieder her."))
      .addDropdown((dd) => {
        for (const [id, p] of Object.entries(PALETTES)) dd.addOption(id, t(p.name));
        dd.setValue(this.plugin.settings.palette).onChange(async (w) => {
          this.plugin.settings.palette = w;
          await this.plugin.saveSettings();
          this.plugin.applyLook();
          this.plugin.refreshViews();
          zeigeProben();
        });
      });
    proben = containerEl.createDiv({ cls: "mms-palette-proben" });
    zeigeProben();
    this.standardKnoepfe("farben", ["palette"]);

    const kurz = (s: string) => [...s].length <= 2; // nur ein Zeichen als Beschriftung
    const style = this.plugin.settings.barStyle;
    const iconStyle = style === "line" || style === "color";
    this.reihen(
      t("🧰 Werkzeugleiste"),
      t("Reihenfolge mit ▲ ▼, Häkchen = sichtbar. Oben siehst du die Leiste, wie sie in der Karte erscheint."),
      LEISTE.map((k) => ({
        id: k.id,
        name: k.id.startsWith("sep")
          ? t("── Trennlinie ──")
          : k.id === "spacer"
          ? t("⟷ Ab hier rechtsbündig")
          : kurz(k.label)
          ? `${k.label}  ${t(k.title)}`
          : t(k.label),
        knopf:
          k.id.startsWith("sep") || k.id === "spacer"
            ? undefined
            : k.id === "lang"
            ? "EN | DE"
            : style === "emoji" && k.emoji
            ? k.emoji
            : t(k.label),
        icon: iconStyle ? k.icon : undefined,
        hinweis: k.touch ? t("nur am Handy/Tablet") : undefined,
      })),
      () => this.plugin.settings.bar,
      (a) => (this.plugin.settings.bar = a)
    );
    new Setting(containerEl)
      .setName(t("Stil der Werkzeugleiste"))
      .setDesc(t("Standard = Knöpfe mit Text wie bisher. Die anderen sind schlanke Symbol-Leisten; der Name steht beim Draufzeigen."))
      .addDropdown((dd) => {
        for (const [id, name] of Object.entries(BAR_STYLES)) dd.addOption(id, t(name));
        dd.setValue(style).onChange(async (w) => {
          this.plugin.settings.barStyle = w;
          await this.plugin.saveSettings();
          this.plugin.refreshViews();
          this.neuZeichnen(); // preview follows the style
        });
      });
    new Setting(containerEl)
      .setName(t("Text in der Werkzeugleiste"))
      .setDesc(t("Aus = nur Symbole, alles in einer Reihe. Umschalten auch mit „Aa“ unter der Leiste."))
      .addToggle((w) =>
        w.setValue(this.plugin.settings.barText).onChange(async (an) => {
          this.plugin.settings.barText = an;
          await this.plugin.saveSettings();
          this.plugin.refreshViews();
        })
      );
    new Setting(containerEl)
      .setName(t("Reihen der Werkzeugleiste am Handy"))
      .setDesc(t("Die Reihen schieben sich zusammen seitlich. Mit ausgeschaltetem Text immer eine Reihe."))
      .addDropdown((dd) => {
        for (const n of ["1", "2", "3"]) dd.addOption(n, n);
        dd.setValue(String(this.plugin.settings.barRows)).onChange(async (w) => {
          this.plugin.settings.barRows = Number(w);
          await this.plugin.saveSettings();
          this.plugin.refreshViews();
        });
      });
    this.standardKnoepfe("leiste", ["bar", "barStyle", "barText", "barRows"]);
    this.reihen(
      t("📋 Menü (Rechtsklick / langes Drücken)"),
      t("Dasselbe Menü am Rechner und am Handy. Punkte mit Hinweis erscheinen nur in diesem Fall."),
      MENUE.map((m) => ({
        id: m.id,
        name: /^s\d/.test(m.id) ? t("── Trennlinie ──") : t(m.name, "…"),
        hinweis: m.wenn ? t(m.wenn) : undefined,
      })),
      () => this.plugin.settings.menu,
      (a) => (this.plugin.settings.menu = a)
    );
    this.standardKnoepfe("menue", ["menu"]);

    new Setting(containerEl).setName(t("🧪 Varianten (1 = bisher · 2 = neu)")).setHeading();
    const variante = (name: string, desc: string, werte: Record<string, string>, jetzt: string, setze: (w: string) => void) =>
      new Setting(containerEl)
        .setName(name)
        .setDesc(desc)
        .addDropdown((dd) =>
          dd
            .addOptions(werte)
            .setValue(jetzt)
            .onChange(async (w) => {
              setze(w);
              await this.plugin.saveSettings();
              this.plugin.applyLook();
              this.plugin.refreshViews();
            })
        );
    variante(
      t("Hauptäste in der Notiz (neue Karten)"),
      t("Bestehende Karten behalten ihre Form."),
      { "2": t("2 — Hauptäste ##, der Titel ist das einzige # (Standard)"), "1": t("1 — Hauptäste # wie der Titel (bisher)") },
      String(this.plugin.settings.mainHeading),
      (w) => (this.plugin.settings.mainHeading = w === "1" ? 1 : 2)
    );
    variante(
      t("Lose Zweige in der Notiz"),
      t("Gilt beim nächsten Speichern einer abgeglichenen Karte mit losen Zweigen."),
      { "1": t("1 — unter „🌱 Lose Zweige“ (bisher)"), "2": t("2 — jeder lose Zweig eine eigene #, darunter ##") },
      String(this.plugin.settings.looseForm),
      (w) => (this.plugin.settings.looseForm = w === "2" ? 2 : 1)
    );
    variante(
      t("Hervorheben"),
      t("Neu: Häkchen „ganz gefüllt“ und „roter Rand“ im Menü, in der Notiz ==Text==. Ein neuer loser Zweig ist angehakt."),
      { alt: t("1 — bisher: lose Zweige immer gefüllt, kein =="), neu: t("2 — neu: Häkchen, in der Notiz ==Text==") },
      this.plugin.settings.highlight,
      (w) => (this.plugin.settings.highlight = w === "alt" ? "alt" : "neu")
    );
    variante(
      t("Größenstufen"),
      t("Bestehende Blasen behalten ihre Größe; die Stufe gilt für neu gewählte."),
      { alt: t("1 — bisher"), neu: t("2 — neu: „Klein“ kleiner, „Sehr groß“ deutlich größer") },
      this.plugin.settings.sizes,
      (w) => (this.plugin.settings.sizes = w === "alt" ? "alt" : "neu")
    );
    this.standardKnoepfe("varianten", ["mainHeading", "looseForm", "highlight", "sizes"]);

    new Setting(containerEl).setName(t("📱 Handy & Tablet")).setHeading();
    new Setting(containerEl)
      .setName(t("Obsidians Wischgesten in der Zeichenfläche unterdrücken"))
      .setDesc(
        t("Nötig auf Android: sonst versteht Obsidian jedes Wischen als „Seitenleiste öffnen“ ") +
          t("und die Karte lässt sich nicht schieben. Betrifft nur die Zeichenfläche — außerhalb ") +
          t("(Werkzeugleiste, Ränder) funktionieren Obsidians Gesten weiter. ") +
          t("Nach dem Umschalten den Mind-Map-Tab neu öffnen.")
      )
      .addToggle((t) =>
        t.setValue(this.plugin.settings.blockObsidianSwipes).onChange(async (value) => {
          this.plugin.settings.blockObsidianSwipes = value;
          await this.plugin.saveSettings();
        })
      );
    this.standardKnoepfe("handy", ["blockObsidianSwipes"]);

    containerEl.createEl("p", {
      cls: "setting-item-description",
      text:
        t("Bedienung mit dem Finger: Tippen = auswählen · Ziehen = Ast verschieben · ") +
        t("Ziehen auf freier Fläche = Karte schieben · zwei Finger = zoomen · ") +
        t("Doppeltipp = umbenennen (auf freier Fläche: neuer Hauptzweig) · ") +
        t("langes Drücken = Menü · ＋-Griff antippen = Unterzweig."),
    });

    // All settings as one JSON file — to move them to another device or keep a copy (since 1.39.0).
    // The website brings its own two buttons (main-web.js) — this section is for Obsidian only.
    if (WEB) return;
    new Setting(containerEl).setName(t("Einstellungen sichern")).setHeading();
    const NAME = "MarkDown MindMap settings.json";
    // Phone: no file window of the system — the file goes into the folder of the open note (or the vault's top).
    const ordner = () => this.app.workspace.getActiveFile()?.parent?.path ?? "";
    const wo = (p: string) => `${this.app.vault.getName()}/${p}`;
    const imTresor = () => normalizePath(ordner() && ordner() !== "/" ? `${ordner()}/${NAME}` : NAME);
    const uebernehmen = async (text: string) => {
      try {
        const data: unknown = JSON.parse(text);
        if (!data || typeof data !== "object" || Array.isArray(data)) throw new Error("not an object");
        // only known settings are taken over; anything else in the file is ignored
        const known = Object.fromEntries(Object.entries(data).filter(([k]) => k in DEFAULT_SETTINGS));
        if (!Object.keys(known).length) throw new Error("no settings");
        this.plugin.settings = Object.assign({}, DEFAULT_SETTINGS, known);
        setLang(this.plugin.settings.language);
        this.plugin.applyLook();
        await this.plugin.saveSettings();
        this.plugin.refreshViews();
        new Notice(t("Einstellungen importiert."));
        this.display();
      } catch {
        new Notice(t("Diese Datei ist keine Einstellungen-Datei von MarkDown MindMap."));
      }
    };
    new Setting(containerEl)
      .setName(t("Alle Einstellungen exportieren"))
      .setDesc(ausserhalbMoeglich() ? t("Öffnet das Speichern-Fenster des Systems.") : t("Legt die Datei in den Ordner der offenen Notiz: {0}", wo(imTresor())))
      .addButton((b) =>
        b.setButtonText(t("Exportieren …")).onClick(async () => {
          const json = JSON.stringify(this.plugin.settings, null, 2);
          if (ausserhalbMoeglich()) {
            const pfad = await speicherDialog(NAME, t("Alle Einstellungen exportieren"));
            if (!pfad) return; // window closed
            await schreibeAussen(pfad, json);
            new Notice(t("Einstellungen gesichert: {0}", pfad));
            return;
          }
          const pfad = imTresor();
          const f = this.app.vault.getAbstractFileByPath(pfad);
          if (f instanceof TFile) await this.app.vault.modify(f, json);
          else await this.app.vault.create(pfad, json);
          new Notice(t("Einstellungen gesichert: {0}", wo(pfad)), 10000);
        })
      );
    new Setting(containerEl)
      .setName(t("Einstellungen importieren"))
      .setDesc(ausserhalbMoeglich() ? t("Öffnet das Öffnen-Fenster des Systems.") : t("Zeigt die JSON-Dateien im Tresor zur Auswahl."))
      .addButton((b) =>
        b.setButtonText(t("Importieren …")).onClick(async () => {
          if (ausserhalbMoeglich()) {
            const pfad = await oeffnenDialog(t("Einstellungen importieren"), ["json"]);
            if (pfad) await uebernehmen(await leseAussen(pfad));
            return;
          }
          // Phone: the vault's JSON files in the same folder tree as on the left in Obsidian — search field, ▸/▾ folders.
          new NotePickerModal(this.app, {
            title: t("Einstellungen importieren"),
            files: this.app.vault.getFiles().filter((x) => x.extension === "json"),
            onChoose: async (x) => uebernehmen(await this.app.vault.read(x)),
          }).open();
        })
      );
  }
}
