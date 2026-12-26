import { execFileSync } from "node:child_process";
import { expect, it } from "vitest";

const refs = ["a1 refs/tags/v0.1.9", "a2 refs/tags/v0.1.93", "a3 refs/tags/v5.0.0"];
const choose = (version: string, commit: string, event: string, tags = refs) =>
  execFileSync("scripts/next-version.sh", [version, commit, event], { input: tags.map((ref) => `${ref.replace(" ", "\t")}\n`).join(""), encoding: "utf8", stdio: ["pipe", "pipe", "ignore"] });

it.each([
  ["a version set by hand", "5.1.0", "b1", "push", "5.1.0", "5.0.0"],
  ["the next push", "5.0.0", "b1", "push", "5.0.1", "5.0.0"],
  ["a re-run of the push that made the tag", "5.0.0", "a3", "push", "5.0.0", "0.1.93"],
  ["a start by hand", "5.0.0", "a3", "workflow_dispatch", "5.0.1", "5.0.0"],
])("chooses the version of a release for %s", (_, version, commit, event, next, previous) => {
  expect(choose(version, commit, event)).toBe(`version=${next}\nprevious=${previous}\n`);
});

it("goes on with the same version in a re-run whose bump has its tag", () => {
  expect(choose("5.0.0", "a3b", "push", [...refs, "a4 refs/tags/v5.0.1"])).toBe("version=5.0.1\nprevious=5.0.0\n");
});

it("names the version before it also when newer ones are out", () => {
  expect(choose("5.0.0", "a3", "push", [...refs, "a4 refs/tags/v5.0.1", "a5 refs/tags/v5.0.2"])).toBe("version=5.0.0\nprevious=0.1.93\n");
});

it("chooses nothing when it cannot see the tags", () => {
  expect(() => choose("5.0.0", "a3", "push", [])).toThrow();
});
