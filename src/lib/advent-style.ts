export const boxDesigns = [
  { id: 'classic', labelKey: 'boxClassic' },
  { id: 'red', labelKey: 'boxRed' },
  { id: 'green', labelKey: 'boxGreen' },
  { id: 'gold', labelKey: 'boxGold' },
  { id: 'cardboard', labelKey: 'boxCardboard' },
  { id: 'contrast', labelKey: 'boxContrast' },
] as const;
export const openingAnimations = [
  { id: 'gift_lid', labelKey: 'animationGiftLid', descriptionKey: 'animationGiftLidHint' },
  { id: 'cardboard_fold', labelKey: 'animationCardboard', descriptionKey: 'animationCardboardHint' },
  { id: 'lid_lift', labelKey: 'animationLift', descriptionKey: 'animationLiftHint' },
  { id: 'festive_glow', labelKey: 'animationGlow', descriptionKey: 'animationGlowHint' },
] as const;
export type BoxType = typeof boxDesigns[number]['id'];
export type OpeningAnimation = typeof openingAnimations[number]['id'];
export const defaultBoxType: BoxType = 'classic';
export const defaultOpeningAnimation: OpeningAnimation = 'gift_lid';
export function safeBoxType(value?: string | null): BoxType { return boxDesigns.some((item) => item.id === value) ? value as BoxType : defaultBoxType; }
export function safeOpeningAnimation(value?: string | null): OpeningAnimation { return openingAnimations.some((item) => item.id === value) ? value as OpeningAnimation : defaultOpeningAnimation; }
