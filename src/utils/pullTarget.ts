import * as fs from "fs/promises";
import * as path from "path";

/**
 * Where a write to `file` lands once symbolic links are followed. Parts that
 * do not exist yet are kept as they are. Undefined when the path goes through
 * a link whose target is missing, because a write would create that target.
 */
export async function realDestination(file: string): Promise<string | undefined> {
  const missing: string[] = [];
  let current = file;
  for (;;) {
    try {
      return path.join(await fs.realpath(current), ...missing);
    } catch (error) {
      if ((error as NodeJS.ErrnoException).code !== "ENOENT") {
        throw error;
      }
    }
    if (await isLink(current)) {
      return undefined;
    }
    const parent = path.dirname(current);
    if (parent === current) {
      return undefined;
    }
    missing.unshift(path.basename(current));
    current = parent;
  }
}

async function isLink(file: string): Promise<boolean> {
  try {
    return (await fs.lstat(file)).isSymbolicLink();
  } catch {
    return false;
  }
}

/**
 * Paths a pull never writes: anything of git's own (.git at any depth),
 * GitHub workflow files, and names with invisible characters, which a prompt
 * cannot show. `folder` is the full path of the workspace folder, so a window
 * opened anywhere inside .git or .github/workflows follows the same rule.
 */
export function isReservedPath(folder: string, relativePath: string): boolean {
  if (/[\p{Cc}\p{Cf}]/u.test(relativePath)) {
    return true;
  }
  // Windows ignores a ":stream" suffix and trailing dots and spaces
  const segments = `${folder}/${relativePath}`
    .split(/[\\/]/)
    .map((s) => s.toLowerCase().replace(/:.*$/, "").replace(/[. ]+$/, ""));
  return segments.some(
    (s, i) => s === ".git" || (s === ".github" && segments[i + 1] === "workflows")
  );
}

/** Rules files without a Markdown extension; tools read them as plain text. */
const PLAIN_RULE_FILES = new Set([
  ".rules",
  ".windsurfrules",
  ".cursorrules",
  ".clinerules",
  ".goosehints",
]);

/** Frontmatter fields that only describe a rule, skill, agent or command. */
const DESCRIPTIVE_FIELDS = new Set([
  "name", "title", "description", "version", "license", "author", "tags", "metadata",
  "model", "color", "mode", "effort", "context", "agent", "tools", "argument-hint",
  "disable-model-invocation", "user-invocable",
  "globs", "alwaysApply", "paths", "applyTo", "trigger", "inclusion", "fileMatchPattern",
]);

/**
 * Whether a pulled file can make a tool run commands. Only Markdown and plain
 * rules files are taken as text to read; anything else (MCP configs, settings,
 * tasks, scripts) counts. So does Markdown that has frontmatter beyond the
 * descriptive fields (hooks, mcpServers, allowed-tools), the "!`command`"
 * syntax that skills and slash commands run, or a workflow's "// turbo" mark.
 */
export function canRunCommands(relativePath: string, content: string): boolean {
  const name = path.basename(relativePath).toLowerCase();
  if (!/\.(md|mdc|markdown)$/.test(name) && !PLAIN_RULE_FILES.has(name)) {
    return true;
  }
  return /!`|```!|\/\/\s*turbo/i.test(content) || !hasPlainFrontmatter(content);
}

function hasPlainFrontmatter(content: string): boolean {
  const lines = content.replace(/^\uFEFF/, "").trimStart().split(/\r\n|[\r\n\u0085\u2028\u2029]/);
  if (!/^---\s*$/.test(lines[0])) {
    // "-----" is a line across the page; "---json" is frontmatter to some tools
    return !lines[0].startsWith("---") || /^-+\s*$/.test(lines[0]);
  }
  let inField = false;
  for (const line of lines.slice(1)) {
    if (/^---\s*$/.test(line)) {
      return true;
    }
    if (line.trim() === "" || line.startsWith("#")) {
      continue;
    }
    // An indented line or a list item belongs to the field above it
    if (inField && /^(\s|-\s)/.test(line)) {
      continue;
    }
    const field = /^([A-Za-z][\w-]*)\s*:(\s|$)/.exec(line);
    if (!field || !DESCRIPTIVE_FIELDS.has(field[1])) {
      return false;
    }
    inField = true;
  }
  // Never closed: tools disagree on what this is, so it is not taken as plain
  return false;
}
