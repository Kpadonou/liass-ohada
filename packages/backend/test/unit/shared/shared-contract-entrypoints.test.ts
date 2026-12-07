import { readdirSync, readFileSync } from "node:fs";
import path from "node:path";

function listTypeScriptFiles(directory: string): string[] {
  return readdirSync(directory, { withFileTypes: true }).flatMap((entry) => {
    const file = path.join(directory, entry.name);
    return entry.isDirectory()
      ? listTypeScriptFiles(file)
      : entry.isFile() && file.endsWith(".ts")
        ? [file]
        : [];
  });
}

describe("backend Lambda shared-contract entrypoints", () => {
  it("uses scoped shared entrypoints instead of the cross-domain root barrel", () => {
    const lambdaRoot = path.resolve(__dirname, "../../../lambda");
    const rootBarrelImports = listTypeScriptFiles(lambdaRoot).filter((file) =>
      /from\s*["']@liass-ohada\/shared["']/.test(readFileSync(file, "utf8")),
    );

    expect(rootBarrelImports).toEqual([]);
  });
});
