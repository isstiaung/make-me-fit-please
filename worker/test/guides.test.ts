// The setup guides against each other: the index, the order, and every link in the documents.
import { existsSync, readdirSync, readFileSync } from "node:fs";
import { dirname, join } from "node:path";
import { describe, expect, it } from "vitest";

const root = join(__dirname, "../..");
const folder = join(root, "docs/runbooks");
const read = (path: string) => readFileSync(path, "utf8");
const field = (text: string, name: string) => new RegExp(`^${name}: (.+)$`, "m").exec(text)?.[1] ?? "";
const guides = readdirSync(folder)
  .filter((f) => f.endsWith(".md") && f !== "README.md")
  .map((file) => ({ file, text: read(join(folder, file)) }));

describe("the guides", () => {
  it("each say what they are, and are listed in the index the same way", () => {
    const index = read(join(folder, "README.md"));
    for (const { file, text } of guides) {
      const [title, about, order, group] = ["title", "description", "order", "group"].map((n) => field(text, n));
      expect(["Start here", "Extras", "Looking after it"], file).toContain(group);
      expect(text, file).toContain(`\n# ${title}\n`);
      expect(index, file).toContain(`| ${order} | [${title}](./${file}) | ${group} | ${about} |`);
    }
    expect(guides.map((g) => Number(field(g.text, "order"))).sort((a, b) => a - b)).toEqual(guides.map((_, i) => i + 1));
  });

  it("have no link to a file that is not there", () => {
    const pages = ["README.md", "CONTRIBUTING.md", "SECURITY.md", "THIRD-PARTY.md", "docs/how-it-works.md", "docs/development.md", "docs/runbooks/README.md", ...guides.map((g) => `docs/runbooks/${g.file}`)];
    const broken = pages.flatMap((page) =>
      [...read(join(root, page)).matchAll(/\]\((?!https?:|#)([^)#]+)/g)].map((m) => m[1]).filter((to) => !existsSync(join(root, dirname(page), to))).map((to) => `${page} -> ${to}`),
    );
    expect(broken).toEqual([]);
  });

  it("name only commands that exist", () => {
    const scripts = Object.keys(JSON.parse(read(join(root, "worker/package.json"))).scripts);
    const named = guides.flatMap((g) => [...g.text.matchAll(/npm run ([a-z-]+)/g)].map((m) => m[1]));
    expect(named.filter((n) => !scripts.includes(n))).toEqual([]);
  });
});
