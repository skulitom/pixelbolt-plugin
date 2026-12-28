// Shared recipe validation and project summaries for the CLI and MCP. Ordinary validation renders
// the recipe and reports its animations without starting any source compiler or preset measurement.
import { renderProject } from './core.js';
import { describeAnimations } from './export.js';
import { frameGrid } from './frame-rate.js';

// Shared project summary fields returned by validate, inspect, compile and render.
export const projectSummary = (project, recipe) => ({
  name: project.name,
  width: project.width,
  height: project.height,
  frames: project.frames.length,
  ...describeAnimations(project, recipe),
  warnings: project.warnings,
  ...(project.visibility && { visibility: {
    issues: project.visibility.length,
    ...(project.visibility.length && {
      coveredFrames: new Set(project.visibility.filter(item => item.covered).map(item => item.frame)).size,
      clippedFrames: new Set(project.visibility.filter(item => item.clipped).map(item => item.frame)).size,
      examples: project.visibility.slice(0, 8).map(issue =>
      issue.covered?.length > 4 ? { ...issue, covered: issue.covered.slice(0, 4), omittedBlockers: issue.covered.length - 4 } : issue) })
  } }),
  ...clippingShown(project)
});

// What a scene loses past its canvas is mostly meant (recipe.js gives no warning of it), so a long list is noise. Three
// places and a count still show a thing drawn off the canvas by mistake.
function clippingShown({ clipping, clippingOmitted = 0, warnings }) {
  if (!clipping) return {};
  const shown = warnings.some(text => text.includes('falls outside the canvas')) ? clipping : clipping.slice(0, 3), omitted = clippingOmitted + clipping.length - shown.length;
  return { clipping: shown, ...(omitted && { clippingOmitted: omitted }) };
}

// Validates and renders a recipe, optionally checking frame durations against a video frame rate.
export function validateAction(recipe, { fps } = {}) {
  const project = renderProject(recipe);
  return {
    project,
    summary: { ...projectSummary(project, recipe), ...(project.jitter && { jitter: project.jitter }) },
    ...(fps !== undefined && { frameGrid: frameGrid(project, fps) })
  };
}
