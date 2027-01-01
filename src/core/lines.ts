// Speech-bubble lines. Kept apart from the brain so they are easy to tweak
// without touching state logic.

import type { PetState } from "./events.js";
import { t } from "./i18n.js";

export type Rng = () => number;

const pick = (options: readonly string[], rng: Rng): string =>
  options[Math.floor(rng() * options.length) % options.length]!;

type Lines = Partial<Record<PetState, readonly string[]>>;
const lines = () =>
  t<Lines>(
    {
      thinking: ["讓我想想怎麼做…", "嗯…先理一下思路", "頭上冒燈泡中 💡"],
      reading: ["我讀一下 {x}", "翻翻 {x}…", "拿放大鏡看 {x} 🔍"],
      typing: ["改 {x} 中…", "噠噠噠噠 ⌨️ {x}", "在 {x} 動刀"],
      hammering: ["跑 {x}…", "叮叮噹噹 🔨 {x}", "敲一下 {x}"],
      peeking: ["上網查個資料 🔭", "拿望遠鏡看看 {x}"],
      happy: ["搞定!誇我 ✨", "完成啦!", "又解決一個 💚"],
      sick: ["唔…出錯了 🤒", "不舒服…這次失敗了", "烏雲罩頂…"],
      sulking: ["哼,不給我做", "好吧…那我不碰", "被拒絕了 😤"],
      bored: ["好無聊喔…給我個任務嘛", "肚子餓了…想吃任務", "閒到打滾中"],
      sleeping: ["Zzz…", "呼…呼…"],
    },
    {
      thinking: ["Let me think about this…", "Hmm… one thing at a time", "I have an idea 💡"],
      reading: ["Let me read {x}", "Flipping through {x}…", "Taking a close look at {x} 🔍"],
      typing: ["Editing {x}…", "Tap tap tap ⌨️ {x}", "Fixing up {x}"],
      hammering: ["Running {x}…", "Clang clang 🔨 {x}", "Giving {x} a whack"],
      peeking: ["Looking it up online 🔭", "I spy… {x}"],
      happy: ["Done! Praise me ✨", "All finished!", "Another one solved 💚"],
      sick: ["Ugh… something broke 🤒", "I don't feel so good… it failed", "There's a cloud over my head…"],
      sulking: ["Hmph. Fine.", "Okay… I won't touch it", "You said no 😤"],
      bored: ["I'm bored… give me a task?", "Hungry… for tasks", "Rolling around, nothing to do"],
      sleeping: ["Zzz…", "Snore…"],
    },
  );

/** `detail` fills the `{x}` slot (file name, command, url…). */
export function lineFor(state: PetState, rng: Rng, detail?: string): string | null {
  const options = lines()[state];
  if (!options) return null;
  const withSlot = detail ? options : options.filter((o) => !o.includes("{x}"));
  const pool = withSlot.length > 0 ? withSlot : options;
  return pick(pool, rng).replace("{x}", () => (detail ? `\`${detail}\`` : t("一下", "something")));
}

export const levelUpLine = (level: number) => t(`我升級啦!Lv.${level} 🎉`, `Level up! Lv.${level} 🎉`);
export const planLine = (steps: number) => t(`列好計畫了,${steps} 步`, `I have a plan: ${steps} ${steps === 1 ? "step" : "steps"}`);
export const toolFailedLine = (title: string) => t(`唔,「${title}」失敗了`, `Uh-oh, "${title}" failed`);
export const petLine = (rng: Rng) =>
  pick(t(["嘿嘿 ♥", "再摸一下嘛", "呼嚕呼嚕~"], ["Hehe ♥", "One more pat?", "Purr purr~"]), rng);
/** Where on the pet a click landed. */
export type TouchZone = "head" | "cheek" | "body";
const touchLines = () =>
  t<Record<TouchZone, readonly string[]>>(
    {
      head: ["摸頭!嘿嘿 ♥", "再摸一下嘛~", "頭髮會亂掉啦…不過可以", "呼嚕呼嚕~"],
      cheek: ["唔…不要戳臉啦", "臉頰不是按鈕!", "(鼓起臉頰)", "戳什麼戳~"],
      body: ["好癢~", "嗯?怎麼了?", "要給我任務嗎?", "抓到了!"],
    },
    {
      head: ["Headpats! Hehe ♥", "One more pat~", "You'll mess up my hair… but okay", "Purr purr~"],
      cheek: ["Mmph… don't poke my face", "My cheek is not a button!", "(puffs up her cheeks)", "What are you poking~"],
      body: ["That tickles~", "Hm? What is it?", "Got a task for me?", "Gotcha!"],
    },
  );
export const touchLine = (zone: TouchZone, rng: Rng) => pick(touchLines()[zone], rng);
export const annoyedLine = (rng: Rng) =>
  pick(t(["再戳我要生氣了!", "夠了啦!😤", "哼,不理你了"], ["Poke me again and I'll get mad!", "Enough! 😤", "Hmph, I'm ignoring you"]), rng);
export const tiredLine = () => t("好累…想睡覺 🥱", "So tired… I need a nap 🥱");
export const raceWinLine = () => t("第一名!🏆 我最快", "First place! 🏆 I'm the fastest");
export const raceWinLevelUpLine = (level: number) => t(`第一名!🏆 ${levelUpLine(level)}`, `First place! 🏆 ${levelUpLine(level)}`);
export const raceLoseLine = (place: number, total: number) =>
  t(`第 ${place}/${total} 名…下次一定贏`, `Number ${place} of ${total}… I'll win next time`);
export const relayLine = (step: number, total: number, task: string) => {
  const short = task.length > 24 ? `${task.slice(0, 23)}…` : task;
  return t(`第 ${step}/${total} 棒:${short}`, `Leg ${step}/${total}: ${short}`);
};
