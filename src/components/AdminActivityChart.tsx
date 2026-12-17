import { Bar, BarChart, CartesianGrid, LabelList, ResponsiveContainer, Tooltip, XAxis, YAxis } from 'recharts';

type ActivityPoint = { date: string; count: number };

export default function AdminActivityChart({ data }: { data: ActivityPoint[] }) {
  return (
    <div style={{ width: '100%', height: 230 }}>
      <ResponsiveContainer width="100%" height="100%">
        <BarChart data={data} margin={{ top: 22, right: 12, left: -18, bottom: 4 }}>
          <CartesianGrid strokeDasharray="3 3" vertical={false} stroke="var(--border)" />
          <XAxis dataKey="date" tickFormatter={(value: string) => value.slice(5)} tick={{ fill: 'var(--text-muted)', fontSize: 11 }} axisLine={false} tickLine={false} />
          <YAxis allowDecimals={false} width={34} tick={{ fill: 'var(--text-muted)', fontSize: 11 }} axisLine={false} tickLine={false} />
          <Tooltip formatter={(value) => [`${Number(value ?? 0)} подарков`, 'Открыто']} labelFormatter={(label) => `Дата: ${label}`} />
          <Bar dataKey="count" name="Открыто подарков" fill="var(--accent)" radius={[5, 5, 0, 0]}>
            <LabelList dataKey="count" position="top" fill="var(--text)" fontSize={11} />
          </Bar>
        </BarChart>
      </ResponsiveContainer>
    </div>
  );
}
