import { isDeepStrictEqual } from "node:util";

/**
 * Runs a write, then `onWebsiteChange` once the write has returned and so its transaction has
 * committed. The write calls `changed()` when it changed something the Choir website shows.
 */
export function createWebsiteChangeNotice(onWebsiteChange: () => void = () => {}) {
  return async function noticeWebsiteChange<Result>(
    write: (changed: () => void) => Promise<Result>,
  ) {
    let websiteChanged = false;
    const result = await write(() => {
      websiteChanged = true;
    });
    if (websiteChanged) onWebsiteChange();
    return result;
  };
}

/** Whether `before` and `after` differ in any of `fields`. */
export function differsIn<Row>(before: Row, after: Row, fields: readonly (keyof Row)[]) {
  return fields.some((field) => !isDeepStrictEqual(before[field], after[field]));
}
