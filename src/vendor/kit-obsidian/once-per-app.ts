// vendored from obsidian-kit@0.169.0, src/obsidian/once-per-app.ts — do not hand-edit; re-vendor via tools/sync-kit.sh
// „Nur einmal je App“ zwischen Plugins (Welle 47): transmute und koda-agent melden beide die Prüfung „In der Notiz“ an; die Marken im Editor und die Warnung beim Tippen soll nur eines liefern.
// Jedes Plugin bündelt seine eigene Kopie des Kits, die Abstimmung läuft deshalb über ein gemeinsames Objekt: eine Tabelle am Wirt (`app.workspace`) unter `Symbol.for("obsidian-kit.elections.v1")`.
//
// **Die Form ist ein Vertrag zwischen Kit-Ständen und wird nie geändert** (wie `path-reservation`): `Map<Name, Set<{ rank: number; activate(on: boolean): void }>>`, das Set in Anmeldefolge.
// Aktiv ist das Mitglied mit dem höchsten `rank`, bei Gleichstand das zuerst angemeldete. Ein anderer Bedarf bekommt ein neues Symbol.
// Grenze: ein Plugin mit einem Kit-Stand vor diesem Modul nimmt nicht teil und liefert weiter selbst.

const KEY = Symbol.for("obsidian-kit.elections.v1");

export interface ElectionMember {
  /** Höher gewinnt; bei Gleichstand das zuerst angemeldete. */
  rank: number;
  /** Wird bei jeder Wahl gerufen, auch ohne Wechsel: das Mitglied schaltet nur, wenn sich für es etwas ändert. */
  activate(on: boolean): void;
}

function elect(members: ReadonlySet<ElectionMember>): void {
  let winner: ElectionMember | null = null;
  for (const m of members) if (winner === null || m.rank > winner.rank) winner = m;
  const call = (m: ElectionMember, on: boolean): void => {
    try {
      m.activate(on);
    } catch (error) {
      // Eine fremde Kopie, die wirft, darf die eigene nicht stumm lassen.
      console.warn("obsidian-kit: election member failed", error);
    }
  };
  // Erst alle übrigen aus, dann der Gewinner an: nie zwei zugleich.
  for (const m of members) if (m !== winner) call(m, false);
  if (winner !== null) call(winner, true);
}

/** Meldet `member` zur Wahl `name` am `host` an und wählt neu. Liefert das Abmelden (mehrfach harmlos): danach übernimmt das nächste Mitglied; das abgemeldete wird nicht mehr gerufen. */
export function joinElection(host: object, name: string, member: ElectionMember): () => void {
  const holder = host as { [KEY]?: Map<string, Set<ElectionMember>> };
  const table = (holder[KEY] ??= new Map<string, Set<ElectionMember>>());
  let members = table.get(name);
  if (members === undefined) table.set(name, (members = new Set()));
  members.add(member);
  elect(members);
  return () => {
    if (members.delete(member)) elect(members);
  };
}
