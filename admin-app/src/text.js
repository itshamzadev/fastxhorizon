export const money = (value) => `PKR ${Number(value || 0).toLocaleString('en-PK', { maximumFractionDigits: 0 })}`;
export const time = (value) => new Date(value).toLocaleString('en-GB', { day: 'numeric', month: 'short', hour: '2-digit', minute: '2-digit' });
export const words = (value) => String(value || '—').replace(/[_-]+/g, ' ').toLowerCase().replace(/^./, (letter) => letter.toUpperCase());
