// The CLI, schema generator and delivery matrix share these manifest fields.
// Keep this table independent of Studio, filesystem access and all format writers.
export const selectors = ['keepColors', 'omitColors', 'layers'];
export const VERSION = /^\d+\.\d+\.\d+(?:-[\w.-]+)?(?:\+[\w.-]+)?$/;
export const INPUTS = ['file', 'preset', 'module'];
export const OUTPUT_OPTIONS = {
  sheet: ['scale', 'columns', 'filename', 'background', 'godot', 'order', ...selectors],
  bundle: ['scale', 'columns', 'motionTrack', 'paper2d', 'plain'], gif: ['scale', 'background', 'animation', 'fps'],
  still: ['frame', 'scale', 'background', ...selectors],
  ico: ['frame', 'sizes'], svg: ['frame', 'blink'], aseprite: ['layers', 'swatches']
};
