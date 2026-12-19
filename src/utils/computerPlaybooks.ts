import { selectActiveSkillPlugins } from './agentSkills.ts';
import type { SkillSelectionContext } from './agentSkills.ts';

export type PlaybookContext = SkillSelectionContext;

/**
 * Backwards-compatible wrapper that delegates to the Enterprise Skill & Plugin Registry.
 */
export function buildRelevantPlaybooks(ctx: PlaybookContext): string {
  return selectActiveSkillPlugins(ctx).promptBlock;
}
