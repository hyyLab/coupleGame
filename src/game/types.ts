import type { Cooperation, Job, Gesture, Incident } from "./coop";
import type { RoomSpec } from "./catalog";

export type Rarity = "common" | "uncommon" | "rare" | "epic" | "legendary";
export type BuildingKind = "turret" | "frost" | "repair" | "generator" | "wall" | "console" | "mine" | "laser";
export type GhostPath = "brute" | "shade" | "corrosive" | "frost";
/** 猛鬼召唤物类型：imp 小鬼（弱小快速）/ clone 分身（继承本体部分属性） */
export type GhostSummonKind = "imp" | "clone";
export type BoxKind = "normal" | "advanced" | "dream" | "team" | "abyss";

/** 大厅 → 守夜 → 结算（胜负见 endReason） */
export type MatchStatus = "lobby" | "playing" | "ended";
/** 单间宿舍状态：active 正常守夜 / failed 失守（床铺被毁或全员阵亡） */
export type DormStatus = "active" | "failed";
/** 地面奖励四档品质 */
export type LootQuality = "common" | "rare" | "epic" | "legendary";
export type GroundLootKind = "coins" | "tech" | "repair" | "tower" | "item" | "lightning";

export interface Building {
  paid?: { cost: number; bolt: number };
  builtBy?: DuoSeat;
  id: string;
  /** 双人模式下本设施剩余冻结秒数。 */
  frozen?: number;
  kind: BuildingKind;
  level: number;
  /** 全局地图格坐标（属于某一间宿舍的建筑位） */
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
  duoSeat?: DuoSeat;
  /** 双人模式专属个人钱包，旧存档仍使用宿舍资源。 */
  coins?: number;
  id: string;
  name: string;
  ready: boolean;
  alive: boolean;
  token?: string;
  connected?: boolean;
  lastSeen?: number;
  /** 系统控制的 AI 伙伴；不占真人席位、没有 token。 */
  isAI?: boolean;
  /** 本关已拾取的地面奖励数量（每关重置，额度随关卡提高）。 */
  pickupsThisWave?: number;
  /** 所在宿舍 id：准备阶段走进宿舍即写入（回走廊保留，可换房）；准备结束锁定；大厅为 null。AI 上床后才写入 */
  dormId?: string | null;
  /** AI 目标宿舍（AI 走向宿舍/床铺途中使用；上床后写入 dormId 并清空） */
  aiTargetDormId?: string | null;
  /** 阵亡后正在观战的宿舍 id（服务端记录，重连可恢复视角）。 */
  spectatingDormId?: string | null;
  /** 全局地图格坐标（浮点，格中心为 +0.5，服务端权威；客户端只发方向意图） */
  x?: number;
  y?: number;
  /** 是否已上床：上床后本关内不能再自由移动，过关重置/下一关复活时恢复可移动 */
  inBed?: boolean;
  /** 当前移动方向输入（服务端按真实时间积分，斜向归一化，长度 ≤1；键盘 WASD/方向键） */
  moveDx?: number;
  moveDy?: number;
  /** 点击移动的目标格（服务端 BFS 寻路后按真实时间推进；到达/被方向输入覆盖后清空） */
  moveTarget?: { x: number; y: number } | null;
  /** 上次移动积分的时间戳（毫秒，服务端记录） */
  moveAt?: number;
}

export interface GhostState {
  treasure?: "gold" | "chest";
  /** 大招生效前剩余预警秒数。 */
  chargeLeft?: number;
  id: string;
  hp: number;
  maxHp: number;
  attack: number;
  path: GhostPath;
  evolution: number;
  rage: number;
  /** 全局地图格坐标（浮点，服务端权威） */
  x: number;
  y: number;
  speed: number;
  stun: number;
  boost: number;
  /** 当前攻击目标宿舍 id */
  targetDormId: string;
  /** 距离下次尝试切换目标还剩多少 tick */
  retargetCd: number;
  /** 在床边还需多少 tick 击杀一名角色 */
  killCd: number;
  /** 生成时的关卡 */
  level: number;
  /** 出生点格坐标（残血撤退回血的目的地） */
  homeX: number;
  homeY: number;
  /** 回血冷却（秒）：>0 时即使残血也不会再撤退回血 */
  healCd: number;
  /** 当前行为：attack 进攻 / retreat 残血撤回出生点 / heal 在出生点回血 */
  mode: "attack" | "retreat" | "heal";
  /** 战斗成长层数：每过一段战斗时间获得 1 层（小幅提升攻击/生命上限并回血；低级关卡更慢、更少） */
  growth: number;
  /** 距离下次战斗成长还剩多少 tick */
  growCd: number;
  /** 距离下次召唤还剩多少 tick */
  summonCd: number;
  /** 召唤物类型（普通猛鬼为 null/缺省） */
  summonKind?: GhostSummonKind | null;
  /** 召唤者 id（召唤物随召唤者被击退而消散；普通猛鬼为空） */
  summonerId?: string | null;
  /** 最近一次对本鬼造成伤害的宿舍 id（击退赏金归属） */
  lastHitDorm?: string | null;
}

export interface GroundLoot {
  equipment?: HallItem;
  id: string;
  kind: GroundLootKind;
  quality: LootQuality;
  amount: number;
  /** 全局地图格坐标（落在走廊公共区域，房间外） */
  x: number;
  y: number;
  claimedBy?: string | null;
  /** kind=item 时的道具 baseId */
  itemBaseId?: string;
}

export interface DormState {
  /** 腐蚀削弱防御的剩余秒数。 */
  corrosion?: number;
  id: string;
  name: string;
  index: number;
  status: DormStatus;
  /** 同宿舍玩家共享的局内资源 */
  coins: number;
  /** 闪电：由游戏机产出，可在房间里购买矿石机（矿石机产出金币） */
  lightning: number;
  tech: number;
  teamEnergy: number;
  abyssShards: number;
  /** 房门耐久：>0 时房门完好、可阻挡猛鬼进入宿舍；归零即被撞破，猛鬼可闯入 */
  doorHp: number;
  doorMaxHp: number;
  doorLevel: number;
  bedHp: number;
  bedMaxHp: number;
  bedLevel: number;
  /** 炮塔被冻结的剩余 tick（寒冰鬼技能） */
  frozen: number;
  /** 床铺是否已铺好：有人走进房间后才铺床；准备阶段结束仍无人入住的房间会把床收回（空房间没有床） */
  bedPlaced?: boolean;
  buildings: Building[];
  inventory: Loot[];
}

export type DuoSeat = 0 | 1;
export type DuoSkill = "guard" | "rapid";
export type DuoBoon = "sleep" | "thorns" | "double" | "ice" | "lastStand" | "sync" | "supply" | "shelter" | "rally";
export interface DuoStats {
  income: number;
  damage: number;
  repair: number;
  revives: number;
}

/** 按床位保留技能、贡献与救援，不随玩家数组顺序或重连改变。时间均为对局秒，联动额外核对服务端毫秒。 */
export interface DuoTeam {
  skills: [DuoSkill, DuoSkill];
  readyAt: Record<DuoSkill, number>;
  guardUntil: number;
  rapidUntil: number;
  comboReadyAt: number;
  lastCast?: { seat: DuoSeat; at: number; ms: number; skill: DuoSkill };
  comboAt?: number;
  swap?: { seat: DuoSeat; until: number };
  swapped: boolean;
  revives: number;
  crisisUntil: number;
  bedShieldUntil: number;
  offer?: { wave: number; seat: DuoSeat; choices: DuoBoon[]; until: number };
  picks: { seat: DuoSeat; boon: DuoBoon; wave: number; auto: boolean; name: string }[];
  lastStandUsed?: boolean;
  incomeTenths: [number, number];
  bedUp?: { seat: DuoSeat; from: number; to: number; until: number };
  stats: [DuoStats, DuoStats];
}

/** 仅双人守夜存档携带。没有此字段的六宿舍和早期单间存档仍走原迁移逻辑。 */
export interface DuoState {
  run?: import("./run").Run;
  /** 两端都支持 P6 才创建。旧对局无此字段。 */
  night?: DuoNight;
  team: DuoTeam;
  endless: boolean;
  waveStartedAt: number;
  /** 主猛鬼第一次进化时确定，本局保留。 */
  path?: GhostPath;
  /** 私房中途补人延用空席的进度，离开再加入不能重复领钱或复活。 */
  vacancies: { coins: number; alive: boolean; seat?: DuoSeat }[];
}

/** 整局对局状态（服务端权威）。 */
export interface MatchState {
  roomId: string;
  status: MatchStatus;
  duo?: DuoState;
  endReason?: "all-humans-dead" | "bed-destroyed" | "dawn" | "boss-defeated" | null;
  /** 当前关卡（无尽） */
  wave: number;
  /** 本局到达过的最高关卡 */
  highestWave: number;
  elapsed: number;
  /** 下一关倒计时（秒）；0 表示战斗中 */
  interLeft: number;
  /** 每关准备阶段倒计时（秒）；>0 时为 30 秒准备阶段（无猛鬼，可走进宿舍/拾取奖励/上床），0 表示猛鬼已来袭 */
  pickLeft: number;
  dorms: DormState[];
  /** 本关随机生成的扩建房间规格（与六间固定宿舍一起组成本关地图；大厅与旧存档为空） */
  extraRooms?: RoomSpec[];
  /** 跨关累计的击退奖励（团队能量 / 深渊碎片）：每关开局同步到各宿舍，开盒消耗时所有宿舍一起扣 */
  bank?: { teamEnergy: number; abyssShards: number };
  /** 走廊公共地面奖励（房间外，先到先得；拾取后计入拾取者所在宿舍） */
  groundLoot: GroundLoot[];
  ghosts: GhostState[];
  players: PlayerState[];
  /** 永久图鉴：跨关、跨局保留 */
  collection: Record<string, number>;
  /** 盲盒保底计数：跨关、跨局保留 */
  pity: { epic: number; legendary: number };
  eventSecret?: { pool: Incident[]; danger?: boolean; vote?: number; tap?: number; code?: number[] };
  exploreClock?: { at: number; step: number };
  rngState: number;
  dropSeq: number;
  lastDrops: Loot[];
  boxesOpened: number;
  log: string[];
}

/** 兼容别名：根状态已升级为 MatchState，旧代码仍可用 GameState 名称引用。 */
export type GameState = MatchState;

/** 客户端只接收公开快照，玩家本人由单播 welcome 标识。 */
export type PublicMatchState = Omit<MatchState, "rngState" | "players" | "exploreClock" | "eventSecret"> & {
  players: Omit<PlayerState, "token" | "lastSeen">[];
  /** 0 表示未倒计时，3/2/1 由服务器下发。 */
  clue?: number;
  countdown: number;
  matched: boolean;
};

export type NightRoom = "nook" | "loft";
export type Mod = "power" | "speed" | "side" | "chase";
export type HallItem = "turret" | "console" | "mine" | "ice";
export interface NightSeat {
  carrying?: HallItem;
  advanced?: boolean;
  side?: DuoSeat;
  pickups: number;
  boxes: number;
  nextBoxAt?: number;
  /** 是否额外需要铃的格位，在上一盒成交或入住时确定。 */
  bell?: boolean;
  prize?: string;
}
export interface NeighborRoom {
  hp: number;
  towers: number;
  blocked: number;
  damage: number;
  lastHit?: number;
}
export interface Explorer {
  cell: number;
  target?: number;
  /** 预选路线只在抵达原目标后返程，途中改道或遇险取消。 */
  returnTrip?: boolean;
  bag: number[];
  treasure?: number;
  hidden?: boolean;
  downUntil?: number;
  // 背人时才有 carry。未冲刺时不设 burst，耗尽后固定为零。
  carry?: { burst?: number };
}
export type Relic = "needle" | "coil" | "lens";
export interface ExploreState {
  /** 仅双方协商 P10 后生成。随地图一起存档，组件为全队共享。 */
  p10?: { parts: number; levels: Record<Relic, number>; delivered: number };
  out: [Explorer | null, Explorer | null];
  patrol: number;
  goal: number;
  chase?: DuoSeat;
  stunnedUntil: number;
  openUntil: number;
  taken: number;
}

export type Fixture = Relic | "mirror";
export interface DuoNight {
  /** 双端 field 局按地板下标定位。被动等级与铃的形态沿用原字段。 */
  fixtures?: Partial<Record<Fixture, number>>;
  coop?: Cooperation;
  explore?: ExploreState;
  neighbors?: NeighborRoom[];
  /** P7 起支持行走。P8 到选门时才生成房型与宽度。 */
  widths?: Partial<Record<NightRoom, number>>;
  blind?: boolean;
  gate?: NightRoom;
  room?: NightRoom;
  seats: [NightSeat, NightSeat];
  gear: { console: number; ice: number; ore: number };
  mods: Mod[];
  mirror: 0 | 1 | 2 | 3;
  readyAt: number;
  treeUntil: number;
  caster?: DuoSeat;
  helper?: { at: number; target?: string; amount: number };
  helperDamage: number;
  helperRepair: number;
}

export type ClientAction =
  | { type: "check-in"; room: NightRoom; side?: DuoSeat }
  | { type: "night-box"; expected: number }
  | { type: "upgrade-relic"; relic: Relic; expectedLevel: number }
  | { type: "mirror" | "evolve-mirror" }
  | { type: "relocate"; id: string; x: number; y: number; fromX: number; fromY: number }
  | { type: "skill"; skill: DuoSkill }
  | { type: "swap-skill" }
  | { type: "pick-boon"; wave: number; boon: DuoBoon }
  | { type: "revive" }
  | { type: "ready" }
  | { type: "start"; night?: boolean; blind?: boolean; p9?: boolean; p9b?: boolean; p10?: boolean; p12?: boolean; mix?: boolean; field?: boolean }
  | { type: "job"; job: Job }
  | { type: "gesture"; kind: Gesture; building?: string }
  | { type: "event"; at: number; value: number; step?: number }
  | { type: "leave-bed"; site?: number }
  | { type: "carry" | "sprint" }
  | { type: "explore-move"; cell: number; wide?: boolean }
  | { type: "spectate"; dormId: string | null }
  // 旧版指令不带等级。双人守夜强制比较玩家点按时看到的等级。
  | { type: "upgrade-bed"; expectedLevel?: number }
  | { type: "upgrade-door"; expectedLevel?: number }
  | { type: "upgrade-building"; x: number; y: number; expectedLevel?: number; expectedId?: string }
  | { type: "endless" }
  | { type: "build"; kind: BuildingKind; x: number; y: number }
  | { type: "sell"; x: number; y: number; dormId?: string; expectedId?: string; expectedLevel?: number }
  | { type: "summon"; wave: number }
  | { type: "market"; op: "focus"; revision: number; focus: import("./run").Focus }
  | { type: "market"; revision: number; op: "roll" | "lock" | "buy"; slot?: number; replace?: number }
  | { type: "use-item"; itemId: string }
  | { type: "open-box"; box: BoxKind }
  | { type: "pickup-loot"; lootId: string }
  | { type: "move"; dx: number; dy: number }
  /** 点击移动：走到指定格（服务端自动寻路，不可站立的格会走到最近可达位置） */
  | { type: "move-to"; x: number; y: number }
  | { type: "bed" }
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

export const lootQualityNames: Record<LootQuality, string> = {
  common: "普通",
  rare: "稀有",
  epic: "史诗",
  legendary: "传说",
};

export const lootKindNames: Record<GroundLootKind, string> = {
  coins: "金币",
  tech: "科技",
  repair: "维修物资",
  tower: "免费炮塔",
  item: "道具",
  lightning: "闪电",
};
