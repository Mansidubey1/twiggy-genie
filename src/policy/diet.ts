import type { DietType, DishDietType, PolicyViolation } from '../shared/types.js';

/**
 * Enforces the user's stored diet strictly against structured dish metadata.
 * Never infers diet suitability from dish names or untrusted descriptions.
 *
 * Policy:
 * - veg: allows ONLY `veg` dishes (rejects `eggetarian` and `nonveg`).
 * - eggetarian: allows `veg` and `eggetarian` dishes (rejects `nonveg`).
 * - jain: allows ONLY `veg` dishes where `isJainFriendly === true`.
 * - nonveg: allows `veg`, `eggetarian`, and `nonveg` dishes.
 */
export function checkDietSafety(
  userDiet: DietType,
  dishDiet: DishDietType,
  isJainFriendly: boolean,
  dishName: string
): PolicyViolation | null {
  if (userDiet === 'jain') {
    if (dishDiet !== 'veg' || !isJainFriendly) {
      return {
        code: 'JAIN_VIOLATION',
        message: `"${dishName}" is not marked Jain-friendly in the restaurant catalog (diet: ${dishDiet}, jain_friendly: ${isJainFriendly}).`,
        details: { userDiet, dishDiet, isJainFriendly },
      };
    }
    return null;
  }

  if (userDiet === 'veg') {
    if (dishDiet !== 'veg') {
      return {
        code: 'DIET_VIOLATION',
        message: `"${dishName}" is classified as ${dishDiet}, which conflicts with your vegetarian profile (egg dishes are excluded for veg profiles).`,
        details: { userDiet, dishDiet },
      };
    }
    return null;
  }

  if (userDiet === 'eggetarian') {
    if (dishDiet === 'nonveg') {
      return {
        code: 'DIET_VIOLATION',
        message: `"${dishName}" is non-vegetarian (meat/fish), which conflicts with your eggetarian profile.`,
        details: { userDiet, dishDiet },
      };
    }
    return null;
  }

  // nonveg allows all dish diet types
  return null;
}

/**
 * When a user passes explicit filter flags (e.g. vegetarian=true or jain_friendly=true),
 * combine with their stored profile diet so requests can ONLY tighten restrictions, never weaken them.
 */
export function resolveEffectiveDiet(
  profileDiet: DietType,
  requestedVegetarian?: boolean,
  requestedJainFriendly?: boolean
): { effectiveDiet: DietType; requireJain: boolean } {
  const requireJain = profileDiet === 'jain' || requestedJainFriendly === true;
  if (requireJain) {
    return { effectiveDiet: 'jain', requireJain: true };
  }
  if (requestedVegetarian === true && (profileDiet === 'nonveg' || profileDiet === 'eggetarian')) {
    return { effectiveDiet: 'veg', requireJain: false };
  }
  return { effectiveDiet: profileDiet, requireJain: false };
}
