export const money = (value) => `PKR ${Number(value || 0).toLocaleString('en-PK', { maximumFractionDigits: 0 })}`;
export const words = (value) => String(value || '—').replace(/[_-]+/g, ' ').toLowerCase().replace(/^./, (letter) => letter.toUpperCase());
