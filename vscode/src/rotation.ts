// Which character comes on next. Pure, so it can be unit-tested without VS Code.

import { t } from "../../src/core/i18n.js";

/**
 * The entry after `current` in `list`, skipping ids that aren't installed.
 * Falls back to the first installed one; null when none of them are.
 */
export function nextCharacter(list: readonly string[], current: string | undefined, installed: ReadonlySet<string>): string | null {
  const usable = list.filter((id) => installed.has(id));
  if (usable.length === 0) return null;
  const at = current === undefined ? -1 : usable.indexOf(current);
  return usable[(at + 1) % usable.length]!;
}

/** Lines a character says when it takes over. */
const hello = () =>
  t<Record<string, string>>(
    {
      noren: "歡迎光臨~ 換我看店了!",
      caret: "…換我了。",
      kaji: "換我掌舵!",
      hikari: "換我值班了。",
      nozomi: "輪到ノゾミ啦~",
      deepseek: "主人,換我來服侍你了!",
      flandre: "姊姊說換我陪你玩!",
      remilia: "接下來由紅魔館的主人陪你。",
      miku: "初音ミク,上場囉!",
    },
    {
      noren: "Welcome~ I'm minding the shop now!",
      caret: "…My turn.",
      kaji: "I have the helm!",
      hikari: "My shift begins.",
      nozomi: "Nozomi's turn~",
      deepseek: "My turn to help you!",
      flandre: "Sister says it's my turn to play with you!",
      remilia: "The mistress of the Scarlet Devil Mansion will keep you company.",
      miku: "Hatsune Miku, on stage!",
    },
  );
export const helloFor = (id: string) => hello()[id.replace(/-.*$/, "")] ?? t("換我來陪你了~", "My turn to keep you company~");
