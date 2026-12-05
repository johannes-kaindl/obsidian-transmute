// Transmute — Einstieg. Das Plugin traegt nur Manifest, diese Verdrahtung und `styles.css`; alles andere ist die App `transmute` im obsidian-kit (`src/apps/transmute`), hier vendort nach `src/vendor/kit-app/transmute/`.
import { Plugin } from "obsidian";
import { mountTransmute } from "./vendor/kit-app/transmute";

export default class TransmutePlugin extends Plugin {
  async onload(): Promise<void> {
    await mountTransmute(this);
  }
}
