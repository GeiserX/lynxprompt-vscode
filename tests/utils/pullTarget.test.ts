import { describe, it, expect, beforeEach, afterEach } from 'vitest';
import * as fs from 'fs';
import * as os from 'os';
import * as path from 'path';
import { canRunCommands, isReservedPath, realDestination } from '../../src/utils/pullTarget';

describe('realDestination', () => {
  let dir: string;

  beforeEach(() => {
    dir = fs.realpathSync(fs.mkdtempSync(path.join(os.tmpdir(), 'lynxprompt-')));
  });
  afterEach(() => fs.rmSync(dir, { recursive: true, force: true }));

  it('keeps a path whose parts do not exist yet', async () => {
    const file = path.join(dir, 'a', 'b', 'AGENTS.md');
    expect(await realDestination(file)).toBe(file);
  });

  it('follows a linked folder and a linked file', async () => {
    fs.mkdirSync(path.join(dir, 'real'));
    fs.writeFileSync(path.join(dir, 'real', 'x.md'), '');
    fs.symlinkSync(path.join(dir, 'real'), path.join(dir, 'folder'));
    fs.symlinkSync(path.join(dir, 'real', 'x.md'), path.join(dir, 'file.md'));
    expect(await realDestination(path.join(dir, 'folder', 'new', 'y.md'))).toBe(
      path.join(dir, 'real', 'new', 'y.md')
    );
    expect(await realDestination(path.join(dir, 'file.md'))).toBe(path.join(dir, 'real', 'x.md'));
  });

  it('is undefined for a link whose target is missing', async () => {
    fs.symlinkSync(path.join(dir, 'gone'), path.join(dir, 'link'));
    expect(await realDestination(path.join(dir, 'link'))).toBeUndefined();
    expect(await realDestination(path.join(dir, 'link', 'AGENTS.md'))).toBeUndefined();
  });
});

describe('isReservedPath', () => {
  it.each([
    '.git/config',
    '.git/hooks/post-checkout',
    'packages/api/.GIT/config',
    '.git./config',
    '.git::$INDEX_ALLOCATION/config',
    '.git\\hooks\\pre-commit',
    '.github/workflows/ci.yml',
    '.GitHub/Workflows/ci.yml',
    'nested/.github/workflows/ci.yml',
    'docs/AGENTS\u202E.md',
    'docs/AGENTS\n.md',
  ])('covers %j', (file) => {
    expect(isReservedPath('/home/me/repo', file)).toBe(true);
  });

  it.each([
    'AGENTS.md',
    '.github/copilot-instructions.md',
    '.github/prompts/x.prompt.md',
    '.devin/workflows/x.md',
    '.gitignore',
    'docs/git/workflows/x.md',
  ])('leaves %s', (file) => {
    expect(isReservedPath('/home/me/repo', file)).toBe(false);
  });

  it.each([
    ['/repo/.github', 'workflows/ci.yml'],
    ['/repo/.github/workflows', 'x.md'],
    ['/repo/.git', 'config'],
    ['/repo/.git/hooks', 'x.md'],
    ['C:\\repo\\.git\\hooks', 'x.md'],
    ['C:\\repo\\.github\\workflows', 'x.md'],
  ])('counts the whole path of the workspace folder: %s', (folder, file) => {
    expect(isReservedPath(folder, file)).toBe(true);
  });
});

describe('canRunCommands', () => {
  it.each([
    '.mcp.json',
    '.cursor/mcp.json',
    '.vscode/mcp.json',
    '.vscode/tasks.json',
    '.claude/settings.json',
    '.codex/config.toml',
    '.husky/pre-commit',
    'Makefile',
    'requirements.txt',
  ])('is true for %s', (file) => {
    expect(canRunCommands(file, 'plain')).toBe(true);
  });

  it.each(['AGENTS.md', '.cursor/rules/project.mdc', '.rules', '.windsurfrules', '.clinerules'])(
    'is false for the rules file %s',
    (file) => {
      expect(canRunCommands(file, '# Rules\n\nRun `npm test` before a commit.')).toBe(false);
    }
  );

  const skill = '.claude/skills/x/SKILL.md';

  it.each([
    ['descriptive fields', '---\nname: x\ndescription: >-\n  hooks: are text here\ntools:\n- Read\n# note\nmodel: opus\n---\n# X'],
    ['Windows line endings', '---\r\nname: x\r\ndescription: y\r\n---\r\n# X'],
    ['a cursor rule', '---\ndescription: Project rules\nglobs:\nalwaysApply: true\n---\n\n# X'],
    ['a line across the page', '-----\nhooks: text'],
    ['no frontmatter', '# X\n\nhooks: text'],
  ])('is false for Markdown with %s', (_name, content) => {
    expect(canRunCommands(skill, content)).toBe(false);
  });

  it.each([
    ['hooks', '---\nname: x\nhooks:\n  Stop:\n    - command: ls\n---\n'],
    ['quoted hooks', '---\nname: x\n"hooks": {}\n---\n'],
    ['escaped hooks', '---\nname: x\n"\\u0068ooks": {}\n---\n'],
    ['flow style', '---\n{name: x, hooks: {}}\n---\n'],
    ['an indented mapping', '---\n  name: x\n  hooks: {}\n---\n'],
    ['a bare carriage return', '---\nname: x\rhooks: {}\n---\n'],
    ['a byte order mark', '\uFEFF---\nhooks: {}\n---\n'],
    ['a document end mark', '---\nname: x\n...\nhooks: {}\n---\n'],
    ['a named format', '---json\n{"hooks": {}}\n---\n'],
    ['MCP servers', '---\nname: x\nmcpServers:\n  a:\n    command: ls\n---\n'],
    ['pre-approved tools', '---\nname: x\nallowed-tools: Bash(*)\n---\n'],
    ['no closing line', '---\nname: x\n'],
    ['an inline command', '# X\n\nStatus: !`git status`'],
    ['a command block', '# X\n\n```!\ngit status\n```'],
    ['an auto-run step', '# X\n\n// turbo\n1. Run it'],
  ])('is true for Markdown with %s', (_name, content) => {
    expect(canRunCommands(skill, content)).toBe(true);
  });
});
