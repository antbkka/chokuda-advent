import { safeBoxType, safeOpeningAnimation } from '../../lib/advent-style';

export function AdventBox({ boxType, animationType, state = 'closed', className = '' }: { boxType?: string | null; animationType?: string | null; state?: 'closed' | 'opening' | 'opened' | 'claimed' | 'redeemed'; className?: string }) {
  const type = safeBoxType(boxType);
  const animation = safeOpeningAnimation(animationType);
  return <span className={`advent-box advent-box--${type} advent-box--${animation} advent-box--${state} ${className}`} aria-hidden="true">
    <span className="advent-box__glow" />
    <span className="advent-box__contents"><i /><i /><i /></span>
    <span className="advent-box__body"><i className="advent-box__ribbon advent-box__ribbon--vertical" /><i className="advent-box__ribbon advent-box__ribbon--horizontal" /></span>
    <span className="advent-box__flap"><i className="advent-box__ribbon advent-box__ribbon--vertical" /><i className="advent-box__ribbon advent-box__ribbon--horizontal" /><i className="advent-box__bow advent-box__bow--left" /><i className="advent-box__bow advent-box__bow--right" /><i className="advent-box__bow-center" /></span>
    <span className="advent-box__perforation" />
    <span className="advent-box__spark advent-box__spark--one" /><span className="advent-box__spark advent-box__spark--two" />
  </span>;
}
