import { expect, test } from "bun:test";
import { WORDS } from "../../contract/words.ts";
import { FACES } from "../faces.ts";
import { SCREEN_WORDS } from "../words.ts";

test("W1 a word of the screen stands nowhere twice, and each has its English and its Korean", () => {
  const own = Object.keys(SCREEN_WORDS), faces = FACES.flatMap((f) => Object.keys(f.words ?? {}));
  expect([...own, ...faces].filter((k) => Object.hasOwn(WORDS, k))).toEqual([]);
  expect([...own, ...faces].filter((k, i, l) => l.indexOf(k) !== i)).toEqual([]);
  for (const [k, [en, ko]] of Object.entries(SCREEN_WORDS)) expect([k, /[가-힣]/.test(en), /[가-힣]|%/.test(ko)]).toEqual([k, false, true]);
});
