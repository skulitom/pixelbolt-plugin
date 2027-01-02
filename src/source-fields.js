// Primitive readers shared by the pose compiler and the motion templates it
// expands. Keep validation and error paths identical on either side.
import { fail } from './raster.js';

export function fields(value, keys, path, nullable = []) {
  if (!value || typeof value !== 'object' || Array.isArray(value)) fail(path, 'expected an object');
  for (const key of Object.keys(value)) if (!keys.includes(key) || (value[key] === null && !nullable.includes(key))) fail(`${path}.${key}`, 'unknown or null field');
}
export function point(value, path, bound = 4096) {
  if (!Array.isArray(value) || value.length !== 2) fail(path, `expected two integer coordinates within ±${bound}`);
  integer(value[0], `${path}[0]`, -bound, bound);
  integer(value[1], `${path}[1]`, -bound, bound);
  return value;
}
// What the source formats share when they read a number: one within bounds, a whole one, [x, y], and a value or a
// [min, max] range with the draw that samples it.
export function number(value, path, min, max) {
  if (typeof value !== 'number' || !Number.isFinite(value) || value < min || value > max) fail(path, `expected a number from ${min} to ${max}`);
  return value;
}
export function pair(value, path, min, max) {
  if (!Array.isArray(value) || value.length !== 2) fail(path, 'expected [x, y]');
  return [number(value[0], `${path}[0]`, min, max), number(value[1], `${path}[1]`, min, max)];
}
export function boolean(value, path) {
  if (typeof value !== 'boolean') fail(path, 'expected true or false');
  return value;
}
export function integer(value, path, min, max) {
  if (!Number.isInteger(value) || value < min || value > max) fail(path, `expected an integer from ${min} to ${max}`);
  return value;
}
export const identifier = (value, path) => {
  if (typeof value !== 'string' || !/^[A-Za-z][A-Za-z0-9_-]{0,63}$/.test(value)) fail(path, 'expected a named part, pose or marker');
  return value;
};
