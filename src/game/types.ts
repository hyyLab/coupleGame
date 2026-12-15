export type Rarity = "common" | "uncommon" | "rare" | "epic" | "legendary";
export type BuildingKind = "turret" | "frost" | "repair" | "generator" | "wall";
export type GhostPath = "brute" | "shade" | "corrosive" | "frost";
export type BoxKind = "normal" | "advanced" | "dream" | "team" | "abyss";

export interface Building {
  id: string;
  kind: BuildingKind;
  level: number;
  x: number;
  y: number;
  hp: number;
  maxHp: number;
}

export interface Loot {
  id: string;
  baseId: string;
  name: string;
  rarity: Rarity;
  description: string;
  kind: "resource" | "item" | "ghost" | "decor";
  value: number;
  dupCoins?: number;
}

export interface PlayerState {
  id: string;
  name: string;
  ready: boolean;
  alive: boolean;
  token?: string;
  connected?: boolean;
  lastSeen?: number;
  /** 系统控制的弱 AI 假人，仅用于补足六人对局展示。 */
  isAI?: boolean;
  pickupsThisWave?: number;
  /** 所在宿舍 id（六宿舍架构；大厅选房后写入，开局锁定）。 */
  dormId?: string | null;
}

export interface GhostState {
  hp: number;
  maxHp: number;
  attack: number;
  path: GhostPath;
  evolution: number;
  rage: number;
  x: number;
  y: number;
  speed: number;
  stun: number;
  boost: number;
  chill: number;
}

export interface GroundLoot {
  id: string;
  kind: "coins" | "tech" | "repair";
  amount: number;
  x: number;
  y: number;
  claimedBy?: string;
}

export interface GameState {
  roomId: string;
  status: "lobby" | "playing" | "won" | "lost";
  wave: number;
  elapsed: number;
  interLeft: number;
  doorHp: number;
  doorMaxHp: number;
  bedHp: number;
  bedMaxHp: number;
  bedLevel: number;
  coins: number;
  tech: number;
  teamEnergy: number;
  abyssShards: number;
  buildings: Building[];
  /** 本关地面奖励；claimedBy 由服务端首次拾取动作写入，避免重复领取。 */
  groundLoot: GroundLoot[];
  players: PlayerState[];
  /** 猛鬼始终存在：hp<=0 表示休整中/尚未现身 */
  ghost: GhostState;
  inventory: Loot[];
  collection: Record<string, number>;
  pity: { epic: number; legendary: number };
  rngState: number;
  dropSeq: number;
  lastDrops: Loot[];
  boxesOpened: number;
  log: string[];
}

export type ClientAction =
  | { type: "ready" }
  | { type: "start" }
  | { type: "upgrade-bed" }
  | { type: "upgrade-building"; x: number; y: number }
  | { type: "build"; kind: BuildingKind; x?: number; y?: number }
  | { type: "sell"; x: number; y: number }
  | { type: "use-item"; itemId: string }
  | { type: "open-box"; box: BoxKind }
  | { type: "pickup-loot"; lootId: string }
  | { type: "restart" };

export const rarityNames: Record<Rarity, string> = {
  common: "普通",
  uncommon: "优秀",
  rare: "稀有",
  epic: "史诗",
  legendary: "传说",
};

export const pathNames: Record<GhostPath, string> = {
  brute: "力量",
  shade: "诡影",
  corrosive: "腐蚀",
  frost: "寒冰",
};
