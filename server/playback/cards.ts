import { renameSync, rmSync, writeFileSync } from "node:fs";
import { join } from "node:path";
import type { Screen } from "../network/provisioning.js";
import type { Engine } from "./engine.js";
import { renderCard } from "./artwork.js";

export { renderCard };

function replace(path: string, data: Buffer) {
  writeFileSync(path + ".tmp", data, { mode: 0o640 });
  renameSync(path + ".tmp", path);
}

export class Cards {
  private timeout?: NodeJS.Timeout;
  private current: Screen = null;
  constructor(
    private engine: Engine,
    private directory: string,
  ) {}

  get visible() {
    return !!this.current;
  }

  show(card: Screen, rotation: number, empty = false) {
    clearTimeout(this.timeout);
    this.current = card;
    const image = join(this.directory, "screen.png");
    const panel = join(this.directory, "panel.bgra");
    if (!card) {
      this.engine.present();
      rmSync(image, { force: true });
      rmSync(panel, { force: true });
      return;
    }
    replace(image, renderCard(card).asPng());
    if (card.kind === "setup" && card.recovery) {
      const { pixels, width, height } = renderCard(card, true, rotation);
      for (let i = 0; i < pixels.length; i += 4) {
        const red = pixels[i];
        pixels[i] = pixels[i + 2];
        pixels[i + 2] = red;
      }
      replace(panel, pixels);
      this.engine.present({ image, overlay: { path: panel, width, height } });
    } else {
      rmSync(panel, { force: true });
      this.engine.present({ image });
    }
    if (
      card.kind === "factory" ||
      card.kind === "access" ||
      (card.kind === "home" && !empty)
    ) {
      this.timeout = setTimeout(() => this.show(null, 0), 120_000);
    } else if (card.kind === "progress" && card.step === "rejected") {
      this.timeout = setTimeout(() => this.show(null, 0), 12_000);
    }
  }

  dismiss() {
    if (this.current?.kind === "home") this.show(null, 0);
  }

  close() {
    clearTimeout(this.timeout);
  }
}
