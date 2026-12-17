import { atom } from "jotai";

/** 只在开发预览窗口启用比较入口，切换排版不改文档和用户设置。 */
export const documentComparisonAtom = atom(false);
export const documentRedesignAtom = atom(false);
