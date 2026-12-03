// Immutable recipe snapshots. Publish complete files atomically; never replace an existing revision.
import { access, readFile, open, mkdtemp, link, rename, rm, unlink, readdir } from 'node:fs/promises';
import { createHash, randomUUID } from 'node:crypto';
import path from 'node:path';
import { PixelError } from './core.js';
import { ensureOutputFolder, removeEmptyOutputFolders } from './write-group.js';

export const revisionIdFromText = text => createHash('sha256').update(text).digest('hex').slice(0, 12);
const fail = message => { throw new PixelError('revision', message); };
const readText = async file => {
  try { return await readFile(file, 'utf8'); }
  catch (error) { if (error.code === 'ENOENT') return undefined; throw error; }
};

function checkId(id) {
  if (typeof id !== 'string' || !/^[a-f0-9]{12}$/.test(id)) fail('expected a 12-character revision id from a Pixelbolt response');
}
const snapshotName = 'recipe.json';

// A volume without hard links stores a complete, nonempty directory under the ID. A directory rename cannot
// replace another nonempty directory, so even two processes saving the same short ID cannot clobber each other.
export async function revisionFile(directory, id) {
  checkId(id);
  const folder = path.resolve(directory, '.revisions'), nested = path.join(folder, id, snapshotName);
  try { await access(nested); return nested; }
  catch (error) { if (error.code !== 'ENOENT') throw error; }
  return path.join(folder, id + '.json');
}
const verifyText = (id, actual, expected) => {
  if (actual !== expected) fail(`stored revision ${id} differs from this recipe; refusing to overwrite it`);
};
async function publishDirectory(folder, id, temporary, text) {
  const staging = await mkdtemp(path.join(folder, '.publish-')), target = path.join(folder, id);
  try {
    await rename(temporary, path.join(staging, snapshotName));
    try { await rename(staging, target); }
    catch (error) {
      const existing = await readText(path.join(target, snapshotName));
      if (existing === undefined) throw error;
      verifyText(id, existing, text);
    }
  } finally { await rm(staging, { recursive: true, force: true }); }
}

async function openSnapshot(temporary, parents) {
  const folder = path.dirname(temporary);
  for (;;) {
    await ensureOutputFolder(folder, parents);
    try { return await open(temporary, 'wx'); }
    catch (error) {
      // A different first writer may have rolled back the still-empty store between mkdir and open.
      // Recreate a vanished directory. Preserve an open error if the directory is still there.
      if (error.code !== 'ENOENT') throw error;
      try { await access(folder); }
      catch (cause) { if (cause.code === 'ENOENT') continue; throw cause; }
      throw error;
    }
  }
}

export function createRevisionStore(directory) {
  const root = path.resolve(directory), folder = path.join(root, '.revisions');
  async function remember(recipe) {
    const text = JSON.stringify(recipe), id = revisionIdFromText(text), file = path.join(folder, `${id}.json`);
    const existing = await readText(await revisionFile(root, id));
    if (existing !== undefined) {
      verifyText(id, existing, text);
      return id;
    }
    const parents = new Set();
    try {
      const temporary = path.join(folder, `.${randomUUID()}.tmp`);
      const handle = await openSnapshot(temporary, parents);
      try {
        try { await handle.writeFile(text); await handle.sync(); }
        finally { await handle.close(); }
        try { await link(temporary, file); }
        catch (error) {
          if (error.code === 'EEXIST') verifyText(id, await readText(file), text);
          else if (['EACCES', 'EPERM', 'ENOTSUP', 'EOPNOTSUPP', 'ENOSYS', 'EMLINK', 'EXDEV', 'EINVAL'].includes(error.code)) {
            await publishDirectory(folder, id, temporary, text);
          } else throw error;
        }
      } finally { await unlink(temporary).catch(error => { if (error.code !== 'ENOENT') throw error; }); }
    } catch (error) {
      await removeEmptyOutputFolders(parents);
      throw error;
    }
    return id;
  }
  async function read(id) {
    const text = await readText(await revisionFile(root, id));
    if (text !== undefined) {
      if (revisionIdFromText(text) !== id) fail(`stored revision ${id} is damaged; send the original project again using a fresh output directory`);
      try { return JSON.parse(text); }
      catch { fail(`stored revision ${id} is not valid JSON`); }
    }
    // Older versions saved recipes only in render bundles. Recover their ids without rewriting the bundles.
    let entries;
    try { entries = await readdir(root, { withFileTypes: true }); }
    catch (error) { if (error.code !== 'ENOENT') throw error; entries = []; }
    for (const entry of entries) {
      if (!entry.isDirectory() || entry.name.startsWith('.')) continue;
      const bundle = path.join(root, entry.name);
      let files;
      try { files = await readdir(bundle, { withFileTypes: true }); }
      catch { continue; }
      for (const file of files) {
        if (!file.isFile() || !file.name.endsWith('.pixel.json')) continue;
        let recipe;
        try { recipe = JSON.parse(await readFile(path.join(bundle, file.name), 'utf8')); }
        catch (error) { if (error instanceof SyntaxError || error.code === 'ENOENT') continue; throw error; }
        if (revisionIdFromText(JSON.stringify(recipe)) === id) { await remember(recipe); return recipe; }
      }
    }
    fail(`unknown revision ${id} in ${root}; use the same MCP --out directory or send the saved project`);
  }
  return { remember, read };
}
