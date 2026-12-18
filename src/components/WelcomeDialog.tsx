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
    title: 'Добро пожаловать в адвент-календарь от CHOKUDA!',
    copy: 'В преддверии Нового года мы объединились с классными городскими проектами, чтобы в этот декабрь добавить щепотку волшебства✨ Открывай окошки, забирай подарки, знакомься с новыми местами и наполняй декабрь приятными сюрпризами!',
  },
  krasnodar: {
    eyebrow: 'Краснодар',
    title: 'Добро пожаловать в ChoKuda!',
    copy: 'В преддверии Нового года мы объединились с классными городскими проектами, чтобы подарить тебе немного больше праздничного настроения!Открывай окошки, забирай подарки, знакомься с новыми местами и наполняй декабрь приятными сюрпризами вместе с ChoKuda💛🎄',
  },
} satisfies Record<CityId, { eyebrow: string; title: string; copy: string }>;

export function WelcomeDialog({ cityId, open, onClose }: WelcomeDialogProps) {
  const content = cityWelcome[cityId];
  return (
    <Modal open={open} onOpenChange={(nextOpen) => { if (!nextOpen) onClose(); }} title="CHOKUDA · АДВЕНТ" className="welcome-dialog">
      <div className="welcome-dialog__card">
        <span className="welcome-dialog__spark" aria-hidden="true"><Snowflake size={27} strokeWidth={1.5} /></span>
        <span className="welcome-dialog__eyebrow">{content.eyebrow} · ПРИГЛАШЕНИЕ</span>
        <h2 className="welcome-dialog__title">{content.title}</h2>
        <p className="welcome-dialog__copy">{content.copy}</p>
        <Button size="lg" className="welcome-dialog__button" onClick={onClose}><Gift size={18} />Открыть календарь</Button>
      </div>
    </Modal>
  );
}
