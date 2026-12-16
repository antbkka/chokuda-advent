import { Tooltip } from '../ui';
import { AdventBox } from './AdventBox';

export function DayCard({ day, title, opened, viewed, claimed, redeemed, opening, boxType, animationType, today, backlog, disabled, onClick, lockedHint }: {
  day: number; title?: string; opened: boolean; viewed?: boolean; claimed?: boolean; redeemed?: boolean; opening?: boolean; boxType?: string | null; animationType?: string | null; today?: boolean; backlog?: boolean;
  disabled?: boolean; onClick: () => void; lockedHint: string;
}) {
  const card = <button
    type="button"
    className={`day-tile ${opened ? 'day-tile--open' : 'day-tile--locked'} ${today ? 'is-today' : ''} ${backlog ? 'is-backlog' : ''} ${redeemed ? 'is-redeemed' : ''}`}
    disabled={disabled}
    onClick={onClick}
    aria-label={`Окошко ${day}${opened && viewed && title ? `, ${title}` : ''}${redeemed ? ', получено' : ''}${disabled ? `, ${lockedHint}` : ''}`} 
  >
    <span className="day-tile__number">{String(day).padStart(2, '0')}</span>
    <AdventBox boxType={boxType} animationType={animationType} state={opening ? 'opening' : redeemed ? 'redeemed' : claimed ? 'claimed' : viewed ? 'opened' : 'closed'} className="day-tile__box" />
    {title && viewed && <span className="day-tile__title">{title}</span>}
    {backlog && <span className="day-tile__backlog">Earlier</span>}
    {today && <span className="day-tile__today" aria-hidden="true" />}
  </button>;
  return disabled ? <Tooltip content={lockedHint}>{card}</Tooltip> : card;
}
