// vendored from obsidian-kit@0.150.0, src/apps/transmute/core/vault/labels.ts — do not hand-edit; re-vendor via tools/sync-kit.sh
import type { ScopeKind } from "../settings";

/** Ein Schluessel je Variante — damit der Waechter-Record ueberhaupt etwas pruefen kann. */
export function scopeKindKey(kind: ScopeKind): string {
  return `view.scope.${kind}`;
}
