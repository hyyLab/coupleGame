import Phaser from "phaser";
import { GameScene } from "./GameScene";
import { VIEW_WIDTH, VIEW_HEIGHT } from "./catalog";

// Phaser 3.90 installs a document visibility listener for each Game. Keep one
// renderer per page. Only the detachable host survives a trip to the lobby,
// never the board, scene subscriptions, overlay textures or audio effects.
const host = document.createElement("div");
host.style.cssText = "width:100%;height:100%";
let game: Phaser.Game | undefined;
let active: GameScene | undefined;

function start(engine: Phaser.Game) {
  if (!active) return engine.loop.sleep();
  engine.scale.getParentBounds();
  engine.scene.add("board", active, true);
  engine.loop.wake();
}

function afterBoot(engine: Phaser.Game) {
  queueMicrotask(() => start(engine));
}

export function mountGame(parent: HTMLElement, scale: number, init: (scene: GameScene) => void) {
  parent.appendChild(host);
  const scene = active = new GameScene(scale);
  init(scene);
  if (!game) {
    game = new Phaser.Game({
      type: Phaser.AUTO, parent: host,
      width: VIEW_WIDTH * scale, height: VIEW_HEIGHT * scale,
      backgroundColor: "#0c1421", antialias: true, roundPixels: false,
      scale: { mode: Phaser.Scale.FIT, autoCenter: Phaser.Scale.CENTER_BOTH },
      // postBoot runs before the game loop starts. Handle exit during boot too.
      callbacks: { postBoot: afterBoot },
    });
  } else if (game.isRunning) start(game);

  return () => {
    if (active !== scene || !game) return;
    active = undefined;
    if (game.scene.getScene("board")) {
      game.scene.stop("board");
      game.scene.remove("board");
    }
    game.loop.sleep();
    host.remove();
  };
}
