// vendored from obsidian-kit@0.161.0, src/obsidian/critic-review-view.ts — do not hand-edit; re-vendor via tools/sync-kit.sh
// „In der Notiz prüfen“ fertig verdrahtet (Welle 42, K-C): eine Ansicht in der Seitenleiste mit den Karten (`critic-review-panel`), ein Befehl, die Marken im Editor (`critic-editor`),
// Klick auf eine Marke hebt die Karte hervor, und die Warnung beim Tippen in eine Notiz mit offener Prüfung. Ein Plugin ruft einmal `registerCriticReview(this, {...})` in `onload`.
//
// **Nicht im Barrel** (wie `critic-editor`): wer es vendort, führt `@codemirror/state` und `@codemirror/view` als `external`. CSS in die `styles.css`: `REVIEW_LIST_CSS`, `REDLINE_CSS`,
// `CRITIC_REVIEW_CSS`, `CRITIC_EDITOR_CSS`.
//
// **Zweimal im selben Vault** (zwei Plugins mit diesem Baustein): Marken, Klick und Warnung beim Tippen liefert nur eines (`once-per-app`, Welle 47), das mit `revise`, sonst das zuerst geladene; wird es
// entladen, übernimmt das andere. Ansicht und Befehl behält jedes Plugin. Ein Plugin mit `editorMarks: false` nimmt nicht teil. Daneben Diachronic oder ein älterer Kit-Stand dekoriert weiter doppelt.

import type { Extension } from "@codemirror/state";
import { debounce, ItemView, Notice, type App, type Plugin, type WorkspaceLeaf } from "obsidian";
import { criticEditorExtension } from "./critic-editor";
import { criticReviewDefaults, CriticReviewPanel, type DefaultCriticReviewOptions } from "./critic-review-panel";
import { resolveCriticReviewStrings, type CriticReviewStrings } from "./critic-review-strings";
import { mainMarkdownView } from "./main-markdown-view";
import { joinElection } from "./once-per-app";
import { openSidebarView } from "./sidebar-view";

export interface RegisterCriticReviewOptions extends Omit<DefaultCriticReviewOptions, "pluginId"> {
  /** Vorgabe: `<manifest.id>-critic-review`. */
  viewType?: string;
  /** Marken im Editor dekorieren, Klick auf eine Marke, Warnung beim Tippen. Vorgabe an; bei mehreren Plugins liefert sie nur eines (Kopf des Moduls). */
  editorMarks?: boolean;
  /** Warnung beim ersten Tippen in eine Notiz mit offener Prüfung. Vorgabe an. */
  typingWarning?: boolean;
}

export interface CriticReviewHandle {
  readonly viewType: string;
  /** Öffnet die Ansicht in der rechten Seitenleiste und zeichnet sie; `offset` hebt die Karte an dieser Stelle der Notiz hervor. */
  reveal(offset?: number): Promise<void>;
  refresh(): void;
}

class CriticReviewView extends ItemView {
  constructor(leaf: WorkspaceLeaf, private readonly type: string, private readonly strings: () => CriticReviewStrings, readonly panel: CriticReviewPanel<"critic-review">) { super(leaf); }
  getViewType(): string { return this.type; }
  getDisplayText(): string { return this.strings().title; }
  override getIcon(): string { return "check-check"; }
  override async onOpen(): Promise<void> {
    this.contentEl.empty();
    this.panel.mount(this.contentEl);
    await this.panel.onShow();
  }
  override onClose(): Promise<void> {
    this.panel.destroy();
    return Promise.resolve();
  }
}

const currentPath = (app: App): string | null => mainMarkdownView(app)?.file.path ?? null;

export function registerCriticReview(plugin: Plugin, opts: RegisterCriticReviewOptions = {}): CriticReviewHandle {
  const { app } = plugin;
  const pluginId = plugin.manifest.id;
  const viewType = opts.viewType ?? `${pluginId}-critic-review`;
  const strings = (): CriticReviewStrings => resolveCriticReviewStrings(typeof opts.strings === "function" ? opts.strings() : opts.strings);
  const panelOptions = criticReviewDefaults(app, { ...opts, pluginId });

  const views = (): CriticReviewView[] => app.workspace.getLeavesOfType(viewType).map((l) => l.view).filter((v): v is CriticReviewView => v instanceof CriticReviewView);
  // Nur neu zeichnen, wenn sich die Notiz geändert hat oder eine andere ist: ein Neubau beim bloßen Wechsel in die Seitenleiste nähme den Klick mit, der ihn ausgelöst hat.
  let shown: string | null = null;
  const refresh = (): void => { shown = currentPath(app); for (const v of views()) void v.panel.refresh(); };
  const followNote = (): void => { if (currentPath(app) !== shown) refresh(); };
  const soon = debounce(refresh, 300, true);

  const reveal = async (offset?: number): Promise<void> => {
    const leaf = await openSidebarView(app.workspace, viewType);
    const view = leaf?.view;
    if (!(view instanceof CriticReviewView)) return;
    shown = currentPath(app);
    await view.panel.refresh();
    const id = offset === undefined ? null : view.panel.idAt(offset);
    if (id !== null) view.panel.highlight(id);
  };

  plugin.registerView(viewType, (leaf) => new CriticReviewView(leaf, viewType, strings, new CriticReviewPanel(panelOptions)));
  plugin.addCommand({ id: "review-note-changes", name: strings().command, callback: () => { void reveal(); } });
  if (opts.editorMarks !== false) {
    const extension = criticEditorExtension({
      onMarkClick: (mark) => { void reveal(mark.start); },
      ...(opts.typingWarning === false ? {} : { onTypingWithOpenChanges: () => { new Notice(strings().typingWarning); } }),
    });
    // Das angemeldete Feld bleibt dasselbe; ob es die Erweiterung trägt, entscheidet die Wahl zwischen den Plugins (`updateOptions` liest es neu).
    const slot: Extension[] = [];
    plugin.registerEditorExtension(slot);
    plugin.register(joinElection(app.workspace, "critic-editor-marks", {
      rank: opts.revise === undefined ? 0 : 1,
      activate: (on) => {
        if (on === slot.length > 0) return;
        slot.splice(0, slot.length, ...(on ? [extension] : []));
        app.workspace.updateOptions();
      },
    }));
  }
  plugin.registerEvent(app.workspace.on("file-open", followNote));
  plugin.registerEvent(app.workspace.on("active-leaf-change", followNote));
  plugin.registerEvent(app.workspace.on("editor-change", (_editor, info) => { if (info.file?.path === shown) soon(); }));
  plugin.registerEvent(app.vault.on("modify", (file) => { if (file.path === shown) soon(); }));

  return { viewType, reveal, refresh };
}
