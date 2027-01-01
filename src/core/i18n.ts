// Two languages, Traditional Chinese and English, written side by side where
// they are used: t("離開", "Quit"). Every bundle (main process, renderer, the
// VS Code parts) has its own copy of the current language and sets it at start.
// Call t() when the text is shown, not when a module loads, or switching the
// language in the menu won't reach it.

export type Lang = "zh-TW" | "en";
export type LangSetting = "auto" | Lang;

let lang: Lang = "zh-TW";

export const setLang = (next: Lang): void => void (lang = next);
export const getLang = (): Lang => lang;

/** "auto" follows the system: Chinese for any Chinese locale, English for the rest. */
export const resolveLang = (setting: LangSetting, system: string): Lang =>
  setting !== "auto" ? setting : /^zh\b/i.test(system) ? "zh-TW" : "en";

export const t = <T>(zh: T, en: T): T => (lang === "en" ? en : zh);
