// Serve the package's pixel art skill as one immutable Markdown resource. Listing, getting and reading it must
// describe the same bytes. A missing skill or frontmatter outside our plain-string subset leaves the tools usable.
import { createHash } from 'node:crypto';
import { readFile } from 'node:fs/promises';
import path from 'node:path';
import { fileURLToPath } from 'node:url';
import { SKILL_NAME, SKILL_SOURCE, relink, runThrough, skillCommand, standaloneSkill } from './skill.js';

const folder = fileURLToPath(new URL(`../skills/${SKILL_NAME}/`, import.meta.url));
const uri = `skill://${SKILL_NAME}/SKILL.md`, mimeType = 'text/markdown';

// Fail closed on YAML's implicit types, including spellings understood by YAML 1.1 readers.
function typedScalar(value) {
  return /^(?:~|null|true|false|yes|no|on|off|y|n|<<|=|[-+]?\.(?:nan|inf))$/i.test(value)
    || /^[-+]?(?:\d[\d_]*(?:\.[\d_]*)?|\.[\d_]+)(?:e[-+]?\d[\d_]*)?$/i.test(value)
    || /^[-+]?0(?:b[01_]+|o[0-7_]+|x[\da-f_]+)$/i.test(value)
    || /^[-+]?\d[\d_]*(?::[0-5]?\d)+(?:\.[\d_]*)?$/.test(value)
    || /^\d{4}-\d\d?-\d\d?(?:$|[Tt ])/.test(value);
}

export function parseFrontmatter(text) {
  const header = /^---\n([\s\S]*?)\n---(?:\n|$)/.exec(text);
  if (!header) throw new Error('Expected YAML frontmatter between --- lines');
  const fields = new Map();
  for (const line of header[1].split('\n')) {
    const field = /^([A-Za-z_][\w-]*): +(\S.*)$/.exec(line);
    if (!field) throw new Error('Expected one key: plain scalar per line');
    const [, key, value] = field;
    if (value !== value.trimEnd() || /^[-?:,\[\]{}#&*!|>'"%@`]/.test(value) || /:(?:\s|$)|\s#|[\x00-\x1f\x7f-\x9f\u2028\u2029\ufeff\ufffe\uffff]/.test(value)
        || typedScalar(key) || typedScalar(value)) throw new Error(`Expected a plain string for ${key}`);
    if (fields.has(key)) throw new Error(`Duplicate frontmatter key: ${key}`);
    fields.set(key, value);
  }
  return Object.fromEntries(fields);
}

export async function loadSkill(version, skillFolder = folder) {
  try {
    const source = (await readFile(path.join(skillFolder, 'SKILL.md'), 'utf8')).replace(/\r\n?/g, '\n');
    const frontmatter = parseFrontmatter(source);
    if (frontmatter.name !== SKILL_NAME || !frontmatter.description) return null;
    const intro = `This copy of the skill came from Pixelbolt ${version}'s own MCP server, so its tools are connected: use them. Where the text below gives a command with a tool equivalent, \`compile\` is \`pixel_compile\` (\`compile --preset <name>\` is its \`preset\`), \`validate\` is \`pixel_validate\`, \`inspect\` is \`pixel_inspect\`, \`patch\` is \`pixel_patch\`, \`render\` is \`pixel_render\` (its \`gif\` makes the GIF and its \`sequence\` the video frames), \`scene\` is \`pixel_scene\`, \`import\` is \`pixel_import\` and \`autotile\` is \`pixel_compile\` with the template as \`source\`. \`help <topic> "<section>"\` is \`pixel_help\` with \`topic\` and \`name\` (\`help quickstart\` is \`pixel_help\` alone), \`presets --find <word>\` is its topic \`presets\` with \`find\`, and \`presets <name>\` its topic \`preset\` with \`name\`, which also takes a file name from \`examples/\`. Send recipe JSON as \`project\` where the text names a recipe file, then reuse the \`revision\` returned by recipe tools. The pictures it tells you to look at (\`look.png\`, the \`--sheet\` image) come back in the replies of \`pixel_render\` and \`pixel_inspect\`, so there is no \`--look\` to pass. A command no tool covers, such as \`build\`, runs as \`${skillCommand(version)} <command>\` (Node.js 20 or newer) if you have a shell, or with the \`pixelbolt\` launcher in a portable Pixelbolt Studio folder. The files it names don't come with this copy: \`pixel_help\` returns the guides and schemas by topic and most \`examples/\` files by name, and the rest are under https://raw.githubusercontent.com/skulitom/Pixelbolt/v${version}/.`;
    // Only the body is rewritten: the host compares the header with the entry. The intro already says to use the tools,
    // so the sentence that puts the command line first goes.
    const standalone = standaloneSkill(source, version, intro), end = /^---\n[\s\S]*?\n---\n/.exec(source)[0].length;
    const body = standalone.slice(end).replace(/ Run its CLI with Node\.js \(20 or newer\) as `[^`]+`, or use its MCP tools if configured\./, '');
    const text = source.slice(0, end) + runThrough(relink(body, SKILL_SOURCE, 'SKILL.md', new Map(), version), skillCommand(version));
    const size = Buffer.byteLength(text), digest = 'sha256:' + createHash('sha256').update(text).digest('hex');
    const entry = { uri, frontmatter, resources: [{ uri, digest, size }] };
    return {
      resource: { uri, name: frontmatter.name, description: frontmatter.description, mimeType, size },
      answer(method, requested, result, error) {
        if (method === 'skills/list') result({ skills: [entry] });
        else if (method === 'skills/get') {
          if (requested !== uri) error(-32602, 'Unknown skill URI');
          else result({ skill: entry });
        } else if (method === 'resources/read' && requested === uri) result({ contents: [{ uri, mimeType, text }] });
        else return false;
        return true;
      }
    };
  } catch { return null; }
}
