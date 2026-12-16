import { Line, LineChart, ResponsiveContainer } from 'recharts';

type ActivityPoint = { date: string; count: number };

export default function AdminActivityChart({ data }: { data: ActivityPoint[] }) {
  return (
    <div style={{ width: '100%', height: 210 }}>
      <ResponsiveContainer width="100%" height="100%">
        <LineChart data={data}>
          <Line
            type="monotone"
            dataKey="count"
            stroke="var(--accent)"
            strokeWidth={2}
            dot={false}
            activeDot={{ r: 4 }}
          />
        </LineChart>
      </ResponsiveContainer>
    </div>
  );
}
