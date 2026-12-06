import * as React from 'react';

/** Campaign countdown (server-clock aware). Renders nothing once it ends. */
export default function Countdown({ endsAt, serverOffsetMs = 0 }) {
  const end = React.useMemo(() => new Date(endsAt).getTime(), [endsAt]);
  const [now, setNow] = React.useState(() => Date.now() + serverOffsetMs);
  React.useEffect(() => {
    const timer = window.setInterval(() => setNow(Date.now() + serverOffsetMs), 30000);
    return () => window.clearInterval(timer);
  }, [serverOffsetMs]);
  const remaining = Math.max(0, end - now);
  if (!Number.isFinite(end) || remaining <= 0) return null;
  const days = Math.floor(remaining / 86400000);
  const hours = Math.floor((remaining % 86400000) / 3600000);
  const minutes = Math.floor((remaining % 3600000) / 60000);
  const endLabel = new Intl.DateTimeFormat('en-PK', { timeZone: 'Asia/Karachi', dateStyle: 'medium', timeStyle: 'short' }).format(new Date(end));
  return (
    <div className="fx-countdown" role="timer" aria-label={`Ends ${endLabel} (Pakistan time)`}>
      <span className="fx-countdown__label">Ends in</span>
      {[[days, 'days'], [hours, 'hours'], [minutes, 'mins']].map(([value, unit]) => (
        <span key={unit} className="fx-countdown__unit"><span className="fx-countdown__value">{String(value).padStart(2, '0')}</span><span className="fx-countdown__unit-label">{unit}</span></span>
      ))}
    </div>
  );
}
