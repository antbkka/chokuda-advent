import { Navigate, Route, Routes } from 'react-router-dom';
import type { CityId } from '../lib/api';
import CalendarPage from './CalendarPage';
import AdminPage from './AdminPage';
import PartnerPage from './PartnerPage';
import { previewOffers, previewPartners, previewUsers, previewCity } from '../mocks/preview';

export default function PreviewPage() {
  const cityId: CityId = window.location.pathname.includes('krasnodar') ? 'krasnodar' : 'rostov';
  const city = previewCity(cityId);
  return <Routes><Route path="calendar" element={<CalendarPage cityId={cityId} preview previewData={{ city, offers: previewOffers }} />} /><Route path="admin" element={<AdminPage cityId={cityId} preview previewData={{ offers: previewOffers, partners: previewPartners, users: previewUsers }} />} /><Route path="partner" element={<PartnerPage cityId={cityId} preview previewData={{ partner: previewPartners[0], offers: previewOffers.filter((offer) => offer.partner_id === previewPartners[0].id) }} />} /><Route path="*" element={<Navigate to="/preview/calendar" replace />} /></Routes>;
}
