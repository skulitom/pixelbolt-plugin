// Node-side install of the pixel art skill on its own: a folder an agent loads skills from (Claude Code's
// ~/.claude/skills, or a project's .claude/skills) gets SKILL.md with every command run through npx at this
// package's version, and the guides, schemas and examples it names copied beside it. No checkout, no MCP server.
// --draw uses a separate skill with a short drawing example and the local engine. Both use the same protected installer.
// Both launchers share a script loader, shape command, clip search and single-clip exporter.
// Keep one starter on the first page. Move detailed options and examples
// into the offline guide, using the same clip instructions as the checkout.
// Optional preloading builds a snapshot before any writes. Leave plain installs free of pre-rendered data.
import { createHash } from 'node:crypto';
import { writeFailure, writeFileGroup } from './write-group.js';
import { lstat, readFile, readdir } from 'node:fs/promises';
import os from 'node:os';
import path from 'node:path';
import { fileURLToPath } from 'node:url';

const ROOT = fileURLToPath(new URL('..', import.meta.url));
export const SKILL_SOURCE = 'skills/pixelbolt-pixel-art/SKILL.md';
export const SKILL_NAME = 'pixelbolt-pixel-art';
const DRAW_SKILL = 'pixelbolt-draw';
export const SKILL_MANIFEST = '.pixelbolt-skill.json';
// The agent-facing guides the skill and the quick start cite; a test fails when the skill names one not listed here.
const DOCS = ['docs/agent-quick-start.md', 'docs/agent-craft.md', 'docs/agent-guide.md', 'docs/art-workflow.md', 'docs/animate-your-sprite.md', 'docs/wave-effects.md', 'docs/game-integration.md'];
const REPOSITORY = 'https://github.com/skulitom/Pixelbolt';
const sha256 = data => createHash('sha256').update(data).digest('hex');

export const skillCommand = version => `npx -y pixelbolt@${version}`;

async function filesUnder(folder) {
  const found = [];
  for (const entry of await readdir(path.join(ROOT, folder), { withFileTypes: true })) {
    const file = `${folder}/${entry.name}`;
    if (entry.isDirectory()) found.push(...await filesUnder(file)); else if (entry.isFile()) found.push(file);
  }
  return found;
}

// Relative Markdown links keep working when their target is copied; any other file in the repository becomes a link
// to it on GitHub at this version's tag.
export function relink(text, from, to, copied, version) {
  return text.replace(/\]\(([^)\s]+)\)/g, (link, target) => {
    if (/^(?:[a-z][a-z0-9+.-]*:|#)/i.test(target)) return link;
    const [file, anchor = ''] = target.split(/(?=#)/);
    const source = path.posix.normalize(path.posix.join(path.posix.dirname(from), file));
    if (copied.has(source)) return `](${path.posix.relative(path.posix.dirname(to), copied.get(source)) || path.posix.basename(source)}${anchor})`;
    // A folder whose files are copied (examples/) stays a relative link; copied folders keep their place.
    const folder = source.replace(/\/$/, '');
    if ([...copied.values()].some(copy => copy.startsWith(`${folder}/`))) return `](${path.posix.relative(path.posix.dirname(to), folder) || '.'}/${anchor})`;
    return `](${REPOSITORY}/blob/v${version}/${source.replace(/^(?:\.\.\/)+/, '')}${anchor})`;
  });
}
// Checkout commands and bare `pixelbolt <command>` mentions both run through npx at this version; a contributor
// script (node scripts/...) is not in the copy, so it says where one is.
export const runThrough = (text, command) => text.replace(/node bin\/pixel(?:bolt|forge)\.js/g, command).replace(/(`|^)pixelbolt (?=[a-z])/gm, `$1${command} `)
  .replace(/`node (scripts\/[^`]+)`(?! in a clone of)/g, `\`node $1\` in a clone of [Pixelbolt](${REPOSITORY})`);

const installedIntro = version => {
  const command = skillCommand(version);
  return `Installed with Pixelbolt ${version}. Run the CLI through \`${command}\` (Node.js 20+, npm downloads on first use). Guides, examples and schemas are beside this file. Copy referenced assets with each example.`;
};
// The skill as shipped assumes the package two directories above it. Its standalone copy says where things are: in
// the installed copy's words, or in the MCP server's, which ships no files beside it (mcp-skills.js).
export function standaloneSkill(text, version, intro = installedIntro(version)) {
  const end = text.startsWith('---') ? text.indexOf('\n---', 3) + 4 : 0;
  const head = text.slice(0, end), paragraphs = text.slice(end).split(/\n{2,}/);
  const body = [];
  for (const paragraph of paragraphs) {
    // The plugin's server, the portable build and the SKILL.md-only copy (`npx skills add`) don't apply to this copy.
    if (/^In (?:the (?:Claude Code plugin|portable Pixelbolt Studio build)|a copy of this file alone),/.test(paragraph)) continue;
    if (paragraph.startsWith("Pixelbolt lives at the project root two directories above this skill's directory.")) continue;
    body.push(paragraph
      .replace(/\(in the Pixelbolt folder two directories above this skill's directory\)/g, "(copied into this skill's `examples/` folder)"));
    if (/^# /.test(paragraph)) {
      body.push(intro);
      // npx puts the CLI on PATH, but Node resolves an import from the script's folder.
      body.push(`For \`pixelbolt/draw\`, run \`npm install --prefix . --no-save pixelbolt@${version}\` beside the script in a new folder.`);
    }
  }
  return head + body.join('\n\n');
}

// What the copy is checked for: anything still pointing into a checkout would send the agent to a missing file.
// Relative links in the copied guides point only at copied files (relink), so only SKILL.md, at the top, can escape.
export function standaloneProblems(text, { skill = true } = {}) {
  return [[/two directories above/, 'a path two directories above the skill'], [/bin\/pixel(?:bolt|forge)\.js/, 'a checkout command'], [/`node scripts\/[^`]*`(?! in a clone of)/, 'a checkout script'], ...(skill ? [[/\]\(\.\.\//, 'a relative link outside the skill']] : []), [/plugin's server/, "the plugin's server"]]
    .filter(([pattern]) => pattern.test(text)).map(([, problem]) => problem);
}

// Every installed file: its path inside the skill folder and its bytes.
export async function skillFiles(version) {
  const { files } = JSON.parse(await readFile(path.join(ROOT, 'package.json'), 'utf8'));
  const schemas = files.filter(file => /(?:^|\.)schema\.json$/.test(file)).sort();
  // The examples the package ships: an entry starting with "!" names a folder it leaves out, in a checkout too.
  const left = files.filter(file => file.startsWith('!')).map(file => `${file.slice(1)}/`);
  const sources = [...DOCS, ...schemas, ...(await filesUnder('examples')).filter(file => file.endsWith('.json') && !left.some(folder => file.startsWith(folder))).sort(), 'LICENSE'];
  const copied = new Map([[SKILL_SOURCE, 'SKILL.md'], ...sources.map(file => [file, file])]), command = skillCommand(version), out = new Map();
  for (const [source, target] of copied) {
    let data = await readFile(path.join(ROOT, source));
    if (source.endsWith('.md')) {
      // A package packed from a CRLF tree would otherwise hide the paragraphs standaloneSkill drops.
      let text = data.toString('utf8').replace(/\r\n/g, '\n');
      if (source === SKILL_SOURCE) text = standaloneSkill(text, version);
      text = runThrough(relink(text, source, target, copied, version), command);
      const problems = standaloneProblems(text, { skill: source === SKILL_SOURCE });
      if (problems.length) throw new Error(`The skill in Pixelbolt ${version} could not be made standalone: ${target} still has ${problems.join(', ')}. Please report this at ${REPOSITORY}/issues; nothing was written.`);
      data = Buffer.from(text, 'utf8');
    }
    out.set(target, data);
  }
  return out;
}

// Keep the offline copy relocatable. The launcher resolves the script from the caller's
// working directory and the engine from its own folder. Scripts need no imports or globals.
const LAUNCHER = 'node "<skill-folder>/run.mjs"';
const DRAW_COMMAND = LAUNCHER + ' draw.mjs';
const enginePath = name => JSON.stringify('./src/' + name + '.js');
const launcher = (engine, scripts) => `// Draw with the local engine. Run only scripts you trust.
import {runDrawing} from ${enginePath('draw-script')}
await runDrawing(${JSON.stringify(DRAW_COMMAND)}, () => import(${enginePath(engine)}),
  () => (${JSON.stringify(scripts, null, 2)}))
`;
// Replace just the script. The closing Markdown fence must start on its own line.
const localExample = text => text.replaceAll('node draw.mjs', DRAW_COMMAND)
  .replaceAll(' in a checkout or local install', '')
  .replace(/^import (\{[^\n]+\}) from 'pixelbolt\/draw'\n([\s\S]+?)(?=\n```$)/gm, (_, names, body) =>
    body.startsWith('await ') ? `export default (${names})=>${body.slice(6)}`
      : `export default async (${names})=>{\n${body.replace(/^/gm, '  ')}\n}`);

async function drawingFiles(version, preload) {
  const { helpText, drawingScripts } = await import('./help.js');
  const { presetReply, drawingFacts } = await import('./preset-catalog.js');
  const section = async name => localExample((await helpText('craft', name, 'cli')).replace(/^# .+\n+/, '').trim());
  const scripts = await drawingScripts();
  const starter = scripts.sheet.replace(/^\/\/ once .+\n/m, '');
  const clips = [await section('One preset clip'), await section('Drawing over a clip')].join('\n\n')
    .replace(" or the offline launcher's `run.mjs --help stamp`", '')
    .replace(" or the offline launcher's `run.mjs --find walking fox`", '')
    .replaceAll('node bin/draw.mjs', LAUNCHER);
  const more = await Promise.all(['Brushes', 'Sketch', 'Still', 'GIF', 'Footsteps', 'Drawing in Node', 'Ink', 'Saving a drawing', 'Drawing tools', 'Drawing with a preset'].map(section));
  const skill = `---
name: ${DRAW_SKILL}
description: Pixel art and animated sprites offline with Node 20+.
---

Use fresh paths. Run \`${DRAW_COMMAND}\`.

\`\`\`js
${starter}
\`\`\`

GIF/APNG take \`[80,120]\`. Omit timing for PNG. Try \`--help glyph\` or \`--find walking fox\` then \`fox.gif --preset fox walk\`.

[Examples](DRAWING.md) · [Presets](PRESETS.txt)
`;
  const { kinds } = await presetReply({ brief: true });
  const names = Object.entries(kinds).map(([kind, list]) => `${kind}: ${list.join(' ')}`).join('\n');
  const out = new Map([
    ['SKILL.md', Buffer.from(skill)],
    ['run.mjs', Buffer.from(launcher(preload ? 'draw-library' : 'draw', scripts))],
    ['DRAWING.md', Buffer.from(`# Drawing with Pixelbolt\n\nUse this folder's \`run.mjs\` with your drawing script. Export the array in SKILL.md or a function that receives the drawing tools. The launcher prints notes returned by that function. Use fresh paths.\n\nFor a simple PNG try \`${LAUNCHER} badge.png 16 16 box 2288ff 1 1 14 14 3 oval clear 7 7 3\`. Use \`--help glyph\` for the argument order.\n\n${clips}\n\n${more.join('\n\n')}\n`)],
    ['PRESETS.txt', Buffer.from(names + '\n')],
    ['package.json', Buffer.from(JSON.stringify({ private: true, type: 'module', version }) + '\n')]
  ]);
  if (preload) {
    const { prepareLibrary } = await import('./draw-library.js');
    out.set('src/poses.bin', await prepareLibrary());
  }
  // The drawing API uses the preset compilers and export modules. Match the top-level
  // engine and example files in the MCP bundle, without its executable or server.
  const direct = async (folder, suffix) => (await readdir(path.join(ROOT, folder), { withFileTypes: true }))
    .filter(file => file.isFile() && file.name.endsWith(suffix)).map(file => `${folder}/${file.name}`);
  const sources = ['LICENSE', 'studio/effects-controls.js', 'studio/fluid-controls.js', 'studio/powder-controls.js',
    ...await direct('examples', '.json'), ...(await direct('src', '.js')).filter(file => file !== 'src/server.js')];
  for (const file of sources.sort()) {
    if (!plainPath(file)) throw new Error(`Unsupported drawing skill file: ${file}. Nothing was written.`);
    out.set(file, await readFile(path.join(ROOT, file)));
  }
  if (!preload) {
    const listing = await drawingFacts(out);
    if (listing) out.set('src/preset-facts.json', Buffer.from(JSON.stringify(listing) + '\n'));
  }
  return out;
}


const lstatOrNull = async file => { try { return await lstat(file); } catch (error) { if (error.code === 'ENOENT') return null; throw error; } };
const hashOf = async file => { const stats = await lstatOrNull(file); return stats?.isFile() ? sha256(await readFile(file)) : stats ? 'not a file' : null; };
// A manifest name is a plain relative path of ordinary names: never .. or a hidden name, a drive, a backslash or a
// Windows device name, so a manifest someone else wrote can't point an update or a removal outside the skill.
const plainPath = file => typeof file === 'string' && file.length <= 200 && file.split('/').every(part => /^[A-Za-z0-9_][A-Za-z0-9._-]{0,99}$/.test(part) && !/^(?:con|prn|aux|nul|com\d|lpt\d)(?:\.|$)/i.test(part));
async function readManifest(folder) {
  const file = path.join(folder, SKILL_MANIFEST), stats = await lstatOrNull(file);
  if (!stats?.isFile()) return null;
  try {
    const manifest = JSON.parse(await readFile(file, 'utf8')), files = manifest?.files;
    const valid = files && typeof files === 'object' && !Array.isArray(files) && Object.entries(files).every(([name, hash]) => plainPath(name) && /^[0-9a-f]{64}$/.test(hash));
    return valid ? manifest : null;
  } catch { return null; }
}
// What changed since an earlier install wrote the folder: files it wrote that were edited or replaced, and files this
// version ships that it didn't write but that are already there with other bytes (the user's own). A file that already
// holds this version's bytes is unchanged, and a missing one holds nothing to lose, so an interrupted update finishes
// without --force. `missing` lists this version's files that aren't there; `kept`, the changed files this version no
// longer ships, which even --force leaves alone (and stops listing as its own).
async function changedSince(folder, manifest, hashes) {
  const changed = [], missing = [], matching = new Set(), shipped = new Set(Object.keys(hashes).map(file => file.toLowerCase()));
  for (const file of new Set([...Object.keys(manifest.files), ...Object.keys(hashes)])) {
    const now = await hashOf(path.join(folder, ...file.split('/')));
    if (now === null) { if (Object.hasOwn(hashes, file)) missing.push(file); continue; }
    if (now === hashes[file]) { matching.add(file); continue; }
    if (!Object.hasOwn(manifest.files, file) || now !== manifest.files[file]) changed.push(file);
  }
  return { changed: changed.sort(), missing, matching, kept: changed.filter(file => !shipped.has(file.toLowerCase())).sort() };
}
// Recognize temporary files from earlier versions that replaced each installed file separately.
const leftover = (file, ours) => { const match = /^(.+)\.[0-9a-f]{12}\.tmp$/.exec(file); return match !== null && ours.has(match[1]); };
// Every file under a folder, or null when it holds anything but folders and files (a link).
async function filesIn(folder, prefix = '') {
  const found = [];
  for (const entry of await readdir(folder, { withFileTypes: true })) {
    const name = `${prefix}${entry.name}`;
    if (entry.isDirectory()) { const inner = await filesIn(path.join(folder, entry.name), `${name}/`); if (!inner) return null; found.push(...inner); } else if (entry.isFile()) found.push(name); else return null;
  }
  return found;
}
// Each folder on the way to these files, inside the skill folder.
const foldersOf = files => [...new Set(files.flatMap(file => file.split('/').slice(0, -1).map((part, i, parts) => parts.slice(0, i + 1).join('/'))))].sort();

export function skillsFolder({ dir, project, cwd = process.cwd(), home = os.homedir() } = {}) {
  if (dir !== undefined && project) throw new Error('Choose one of --project and --dir');
  return dir !== undefined ? path.resolve(cwd, dir) : path.join(project ? cwd : home, '.claude', 'skills');
}

export async function installSkill({ version, force = false, draw = false, preload = false, ...where }) {
  if (preload && !draw) throw new Error('--preload needs --draw. Nothing was written.');
  const folder = path.join(skillsFolder(where), draw ? DRAW_SKILL : SKILL_NAME);
  const files = draw ? await drawingFiles(version, preload) : await skillFiles(version);
  try { return await installFiles(folder, files, version, force, draw); }
  catch (error) {
    if (!error.code) throw error;
    const target = error.output ?? error.path ?? folder;
    throw Object.assign(new Error(`Cannot install the skill at ${target}: ${writeFailure(error)}. Choose a writable skills folder with --dir.`), { path: target });
  }
}
async function installFiles(folder, files, version, force, draw) {
  const list = [...files.keys()].sort();
  const usage = 'Pass --force to replace it, or --dir to install somewhere else; nothing was written.';
  const stats = await lstatOrNull(folder);
  // lstat: a link is never a folder here, whatever it points at.
  if (stats && !stats.isDirectory()) throw new Error(`${folder} is ${stats.isSymbolicLink() ? 'a link' : 'not a folder'}, so the skill is not installed through it, even with --force. Remove it or pass --dir; nothing was written.`);
  const manifest = stats ? await readManifest(folder) : null, previous = manifest ? Object.keys(manifest.files) : [];
  const hashes = Object.fromEntries(list.map(file => [file, sha256(files.get(file))]));
  // Folders inside the skill must be real folders too, or a write or a removal would land wherever they point.
  for (const sub of foldersOf([...list, ...previous])) {
    const inner = await lstatOrNull(path.join(folder, ...sub.split('/')));
    if (inner && !inner.isDirectory()) throw new Error(`${path.join(folder, ...sub.split('/'))} is ${inner.isSymbolicLink() ? 'a link' : 'not a folder'}; remove it and install again. Nothing was written.`);
  }
  let changed = [], missing = [], matching = new Set(), kept = [], status = stats ? 'updated' : 'installed';
  const own = new Set([...list, ...previous, SKILL_MANIFEST]), present = stats ? await filesIn(folder) : [];
  const leftovers = (present ?? []).filter(file => leftover(file, own));
  if (stats && !manifest) {
    // A first install cut short before its manifest left only this version's files, byte for byte, and perhaps the
    // temporary file it was writing: it finishes.
    const differ = present && (await Promise.all(present.map(async file => Object.hasOwn(hashes, file) && await hashOf(path.join(folder, ...file.split('/'))) !== hashes[file] ? file : null))).filter(Boolean);
    const ours = present && present.every(file => leftovers.includes(file) || (Object.hasOwn(hashes, file) && !differ.includes(file)));
    if (ours) status = 'installed';
    else if (!force) throw new Error(`${folder} already holds files this command didn't write. ${usage}`);
    else { status = 'replaced'; changed = (differ ?? []).sort(); }
  } else if (manifest) {
    ({ changed, missing, matching, kept } = await changedSince(folder, manifest, hashes));
    if (changed.length && !force) throw new Error(`${folder} has changes since Pixelbolt ${manifest.version ?? 'an earlier version'} installed it (${changed.slice(0, 5).join(', ')}${changed.length > 5 ? `, and ${changed.length - 5} more` : ''}). ${usage}`);
    // --force replaces the changed files this version ships; the ones it no longer ships stay as they are.
    changed = changed.filter(file => !kept.includes(file));
    if (changed.length) status = 'replaced';
  }
  for (const file of list) {
    const target = path.join(folder, ...file.split('/')), existing = await lstatOrNull(target);
    if (existing?.isDirectory()) throw new Error(`${target} is a folder; remove it and install again. Nothing was written.`);
  }
  // Files the earlier version wrote and this one doesn't ship go, unless edited or, on a file system that ignores
  // case, the same file as one this version writes.
  const shipped = new Set(list.map(file => file.toLowerCase()));
  const stale = previous.filter(file => !shipped.has(file.toLowerCase()) && !kept.includes(file));
  const same = manifest && !changed.length && !missing.length && !stale.length && !leftovers.length && manifest.version === version && JSON.stringify(manifest.files) === JSON.stringify(hashes);
  const command = draw ? DRAW_COMMAND : skillCommand(version), result = { skill: folder, version, command, files: list.length };
  // From a checkout, npx fetches the released version of the same number, which lacks the checkout's later changes.
  if (!draw && await lstatOrNull(path.join(ROOT, '.git'))) result.warning = `Installed from a Pixelbolt checkout: the copy runs ${command} from npm, which may lack this checkout's unreleased changes. For a released copy, run npx -y pixelbolt@latest skill install.`;
  if (same) return { status: 'unchanged', ...result };
  const target = file => path.join(folder, ...file.split('/')), removed = [];
  // Replace installed entries by name, including an edited link. Its destination belongs to its owner.
  // Keep exact matches in place. Windows can refuse to replace a loaded module even
  // when an update only changes the guides or removes the preloaded library.
  const writes = list.filter(file => !matching.has(file)).map(file => ({ file: target(file), data: files.get(file), replaceLink: true }));
  for (const file of stale) if (await lstatOrNull(target(file))) removed.push(file);
  for (const file of [...removed, ...leftovers]) writes.push({ file: target(file), remove: true });
  writes.push({ file: target(SKILL_MANIFEST), replaceLink: true,
    data: JSON.stringify({ installedBy: draw ? 'pixelbolt skill install --draw' + (files.has('src/poses.bin') ? ' --preload' : '') : 'pixelbolt skill install', version, command, files: hashes }, null, 2) + '\n' });
  await writeFileGroup(writes, true);
  return { status, ...result, ...(manifest?.version && manifest.version !== version && { from: manifest.version }), ...(changed.length && { overwrote: changed }), ...(removed.length && { removed }), ...(kept.length && { kept }) };
}
