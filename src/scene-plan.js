// Optional authoring passes lower resolved sources to ordinary scenes.
// Reports are evidence, never executable input. Recompute a supplied plan
// against its resolved sources before accepting it. No file or solver state.
import { fail, isObject } from './core.js';
import { prepareScene } from './scene.js';
import { planReactions } from './reactions.js';
import { planScatter } from './scatter.js';
import { planFields } from './field-routes.js';

// A cheap change detector over the resolved JSON (including palettes and
// referenced children). Equality of ids alone never authorizes a replay.
export function sourceId(source) {
  const text = JSON.stringify(source);
  let a = 2166136261, b = 0;
  for (let i = 0; i < text.length; i++) {
    const c = text.charCodeAt(i);
    a = Math.imul(a ^ c, 16777619);
    b = Math.imul(b, 65599) + c | 0;
  }
  return [text.length, a >>> 0, b >>> 0].map(x => x.toString(16)).join('-');
}

export function needsPlan(source) {
  return source?.reactions !== undefined || source?.scatter !== undefined || source?.fieldRoutes !== undefined;
}

export function lowerScene(source, expected) {
  if (!needsPlan(source)) {
    if (expected !== undefined) fail('scene.plan', 'the source no longer has authoring rules');
    return { document: source, warnings: [] };
  }
  if (!isObject(source.assets) || Object.keys(source.assets).length > 64) fail('scene.assets', 'expected up to 64 assets');
  if (!Array.isArray(source.instances) || source.instances.length > 256) fail('scene.instances', 'expected up to 256 placements');
  const { reactions, scatter, fieldRoutes, ...base } = source;
  const plan = { version: 1, sourceId: sourceId(source) }, warnings = [];
  let document = base;
  if (scatter !== undefined) document = planScatter(document, scatter, plan);
  if (fieldRoutes !== undefined) document = planFields(document, fieldRoutes, plan, warnings);
  if (reactions !== undefined) document = planReactions(document, reactions, plan, warnings);
  if (expected !== undefined && JSON.stringify(expected) !== JSON.stringify(plan))
    fail('scene.plan', 'stale or altered plan, regenerate it from the resolved source');
  return { document, plan, warnings };
}

export function planScene(source, { expected, sourceWarnings = [] } = {}) {
  const result = lowerScene(source, expected);
  const scene = prepareScene(result.document, { sourceWarnings: [...sourceWarnings, ...result.warnings] });
  return { ...result, scene, warnings: scene.warnings };
}
