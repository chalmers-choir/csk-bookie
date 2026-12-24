import { expect, test } from "bun:test";
import en from "../../../messages/en.json";
import sv from "../../../messages/sv.json";

type Catalogue = { [key: string]: string | Catalogue };

/** Every message with the placeholders and tags the code fills in. */
function shape(catalogue: Catalogue, path = ""): Record<string, string[]> {
  return Object.assign(
    {},
    ...Object.entries(catalogue).map(([key, value]) => {
      const name = path + key;
      if (typeof value !== "string") return shape(value, `${name}.`);
      const used = [...value.matchAll(/\{(\w+)(?=[,}])|<(\w+)>/g)].map(([match]) => match);
      return { [name]: [...new Set(used)].sort() };
    }),
  );
}

test("both languages have the same staff messages, with the same placeholders", () => {
  expect(shape(sv)).toEqual(shape(en));
});
