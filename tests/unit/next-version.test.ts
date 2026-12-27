import { execFileSync } from "node:child_process";
import { readFileSync } from "node:fs";
import { expect, it } from "vitest";

const refs = ["a1 refs/tags/v0.1.9", "a2 refs/tags/v0.1.93", "a3 refs/tags/v5.0.0"];
const choose = (version: string, commit: string, tags = refs) =>
  execFileSync("scripts/next-version.sh", [version, commit], { input: tags.map((ref) => `${ref.replace(" ", "\t")}\n`).join(""), encoding: "utf8", stdio: ["pipe", "pipe", "ignore"] });

it.each([
  ["a version set by hand", "5.1.0", "b1", "5.1.0", "5.0.0"],
  ["the next push", "5.0.0", "b1", "5.0.1", "5.0.0"],
  // By push or by hand, first or again: nothing but the tag says whether this commit has its release
  ["a run on the commit that has the tag", "5.0.0", "a3", "5.0.0", "0.1.93"],
])("chooses the version of a release for %s", (_, version, commit, next, previous) => {
  expect(choose(version, commit)).toBe(`version=${next}\nprevious=${previous}\n`);
});

it("finds the commit of an annotated tag", () => {
  const annotated = [...refs.slice(0, 2), "o3 refs/tags/v5.0.0", "a3 refs/tags/v5.0.0^{}"];
  expect(choose("5.0.0", "a3", annotated)).toBe("version=5.0.0\nprevious=0.1.93\n");
  expect(choose("5.0.0", "b1", annotated)).toBe("version=5.0.1\nprevious=5.0.0\n");
});

it("goes on with the same version in a re-run whose bump has its tag", () => {
  expect(choose("5.0.0", "a3b", [...refs, "a4 refs/tags/v5.0.1"])).toBe("version=5.0.1\nprevious=5.0.0\n");
});

it("names the version before it also when newer ones are out", () => {
  expect(choose("5.0.0", "a3", [...refs, "a4 refs/tags/v5.0.1", "a5 refs/tags/v5.0.2"])).toBe("version=5.0.0\nprevious=0.1.93\n");
});

it("chooses nothing when it cannot see the tags", () => {
  expect(() => choose("5.0.0", "a3", [])).toThrow();
});

it("gives a file to a store only when its tag and its GitHub Release are there", () => {
  const publish = readFileSync(".github/workflows/publish.yml", "utf8").split("\n  openvsx:")[0];
  const steps = [...publish.matchAll(/^ {6}- name: (.+)$/gm)].map(([, name]) => name);
  expect(steps.slice(steps.indexOf("Commit version bump"))).toEqual([
    "Commit version bump", "Look for the file of an earlier run", "Package VSIX", "Tag and push", "Create GitHub Release", "Publish to VS Code Marketplace", "Publish to Open VSX Registry",
  ]);
  expect(publish).not.toContain("continue-on-error");
});

it("runs no job for another branch than main", () => {
  const jobs = readFileSync(".github/workflows/publish.yml", "utf8").split("\njobs:")[1].split(/\n {2}(?=\w+:\n)/).slice(1);
  expect(jobs).toHaveLength(2);
  for (const job of jobs) expect(job).toMatch(/^ {4}if: "?github\.ref == 'refs\/heads\/main' && /m);
});
