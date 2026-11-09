export const BOX_TYPES = ['classic', 'red', 'green', 'gold', 'cardboard', 'contrast'] as const;
export const ANIMATION_TYPES = ['gift_lid', 'cardboard_fold', 'lid_lift', 'festive_glow'] as const;
export type BoxType = typeof BOX_TYPES[number];
export type OpeningAnimation = typeof ANIMATION_TYPES[number];
export const DEFAULT_BOX_TYPE: BoxType = 'classic';
export const DEFAULT_ANIMATION: OpeningAnimation = 'gift_lid';

export function isBoxType(value: unknown): value is BoxType {
  return typeof value === 'string' && (BOX_TYPES as readonly string[]).includes(value);
}

export function isOpeningAnimation(value: unknown): value is OpeningAnimation {
  return typeof value === 'string' && (ANIMATION_TYPES as readonly string[]).includes(value);
}
