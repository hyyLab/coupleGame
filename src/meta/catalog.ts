export const slots = {
  bed: "双人床", pajamas: "睡衣", pet: "宠物", wall: "墙纸", floor: "地板", furniture: "家具", pose: "双人动作",
};

export const goods = {
  peach: { slot: "bed", name: "蜜桃心愿", cost: 0 },
  moon: { slot: "bed", name: "月牙云朵", cost: 12 },
  orbit: { slot: "bed", name: "星河列车", cost: 30 },
  coral: { slot: "pajamas", name: "珊瑚薄荷", cost: 0 },
  lemon: { slot: "pajamas", name: "柠檬汽水", cost: 8 },
  berry: { slot: "pajamas", name: "莓果牛奶", cost: 14 },
  none: { slot: "pet", name: "暂不带宠物", cost: 0 },
  tabby: { slot: "pet", name: "橘子猫", cost: 4 },
  puppy: { slot: "pet", name: "奶油小狗", cost: 4 },
  tuxedo: { slot: "pet", name: "燕尾服猫", cost: 16 },
  shiba: { slot: "pet", name: "赤豆柴犬", cost: 16 },
  grape: { slot: "wall", name: "葡萄格纹", cost: 0 },
  tide: { slot: "wall", name: "海盐条纹", cost: 6 },
  rose: { slot: "wall", name: "蔷薇花园", cost: 10 },
  oak: { slot: "floor", name: "蜂蜜橡木", cost: 0 },
  chess: { slot: "floor", name: "蓝莓棋盘", cost: 6 },
  cream: { slot: "floor", name: "焦糖奶砖", cost: 10 },
  books: { slot: "furniture", name: "晚安书架", cost: 0 },
  garden: { slot: "furniture", name: "小小温室", cost: 10 },
  radio: { slot: "furniture", name: "复古唱机", cost: 18 },
  sleep: { slot: "pose", name: "并肩入梦", cost: 0 },
  turn: { slot: "pose", name: "贴贴比心", cost: 8 },
  snore: { slot: "pose", name: "同步吹泡泡", cost: 12 },
} as const satisfies Record<string, { slot: keyof typeof slots; name: string; cost: number }>;

export type Item = keyof typeof goods;
export type Slot = keyof typeof slots;
export type Decor = { [K in Slot]: ExtractItem<K> };
type ExtractItem<K> = { [I in Item]: typeof goods[I]["slot"] extends K ? I : never }[Item];

export const defaults: Decor = {
  bed: "peach", pajamas: "coral", pet: "none", wall: "grape", floor: "oak", furniture: "books", pose: "sleep",
};
export const items = Object.keys(goods) as Item[];

export const achievements = {
  spend: ["败家情侣", "入住后 60 秒内，两人的金币同时归零"],
  stubborn: ["最后的倔强", "房门被撞破后，坚持到天亮"],
  lazy: ["今天不想上班", "从入住到结算前，两人始终在床上"],
  combo: ["一拍即合", "一起打出一次双人合击"],
  rescue: ["有我在呢", "成功救起一次搭档"],
  bloom: ["花开有时", "一起启动一次绯枝铃或它的进化形态"],
  victory: ["长夜如歌", "守到天亮或击退最终猛鬼"],
  carry: ["背你回家", "背起搭档"],
  chased: ["快跑快跑", "被猛鬼追逐"],
  sync: ["心照不宣", "完成一次默契配合"],
} as const;
export type Badge = keyof typeof achievements;
export type MetaEvent = "carry" | "chased" | "sync";
export const badges = Object.keys(achievements) as Badge[];

export const souvenirs = {
  shard: "月光碎片", key: "旧门钥匙", feather: "守护羽毛", sun: "晨曦徽章", crown: "星辉王冠", comet: "无尽彗星",
};
export type Souvenir = keyof typeof souvenirs;
export const keepsakes = Object.keys(souvenirs) as Souvenir[];
