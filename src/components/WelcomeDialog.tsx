import { Gift, Snowflake } from 'lucide-react';
import { Button, Modal } from './ui';
import type { CityId } from '../lib/api';

type WelcomeDialogProps = {
  cityId: CityId;
  open: boolean;
  onClose: () => void;
  userName?: string;
};

const cityWelcome = {
  rostov: {
    eyebrow: 'Ростов-на-Дону',
    title: 'Город, в котором случаются маленькие чудеса',
    copy: 'Впереди — календарь с подарками, приятными предложениями и новогодними открытиями от местных заведений. Заглядывайте в новые окошки и находите поводы порадовать себя.',
  },
  krasnodar: {
    eyebrow: 'Краснодар',
    title: 'Твой декабрь начинается с приятных сюрпризов',
    copy: 'Мы собрали для тебя новогодний календарь с подарками, специальными предложениями и маленькими открытиями от заведений Краснодара. Открывай окошки и забирай свои сюрпризы.',
  },
} satisfies Record<CityId, { eyebrow: string; title: string; copy: string }>;

export function WelcomeDialog({ cityId, open, onClose, userName }: WelcomeDialogProps) {
  const content = cityWelcome[cityId];
  const firstName = userName?.trim().split(/\\s+/)[0];
  return (
    <Modal open={open} onOpenChange={(nextOpen) => { if (!nextOpen) onClose(); }} title="CHOKUDA · АДВЕНТ" className="welcome-dialog">
      <div className="welcome-dialog__card">
        <span className="welcome-dialog__spark" aria-hidden="true"><Snowflake size={27} strokeWidth={1.5} /></span>
        <span className="welcome-dialog__eyebrow">{content.eyebrow} · ПРИГЛАШЕНИЕ</span>
        <h2 className="welcome-dialog__title">{firstName ? <>{firstName}, <span>добро пожаловать!</span></> : content.title}</h2>
        <p className="welcome-dialog__copy">{content.copy}</p>
        <Button size="lg" className="welcome-dialog__button" onClick={onClose}><Gift size={18} />Открыть календарь</Button>
      </div>
    </Modal>
  );
}
