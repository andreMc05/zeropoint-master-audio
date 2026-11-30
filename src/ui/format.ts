export const fmtDb = (v: number, digits = 1, unit = ''): string =>
  Number.isFinite(v) ? `${v > 0 && unit !== 'LUFS' ? '+' : ''}${v.toFixed(digits)}${unit ? ` ${unit}` : ''}`.replace('-', '−') : '−∞';

export const fmtTime = (sec: number): string => {
  if (!Number.isFinite(sec) || sec < 0) sec = 0;
  const m = Math.floor(sec / 60);
  const s = Math.floor(sec % 60);
  return `${m}:${String(s).padStart(2, '0')}`;
};

export const fmtTimeSpoken = (sec: number): string => {
  const m = Math.floor(sec / 60);
  const s = Math.floor(sec % 60);
  return `${m} minute${m === 1 ? '' : 's'} ${s} second${s === 1 ? '' : 's'}`;
};

export const fmtBytes = (n: number): string => {
  if (n < 1024) return `${n} B`;
  if (n < 1024 ** 2) return `${(n / 1024).toFixed(1)} KB`;
  if (n < 1024 ** 3) return `${(n / 1024 ** 2).toFixed(1)} MB`;
  return `${(n / 1024 ** 3).toFixed(2)} GB`;
};

/** Describe an L−R loudness difference in words (screen-reader friendly). */
export const describeBalance = (lu: number): string => {
  if (!Number.isFinite(lu) || Math.abs(lu) < 0.05) return 'centred';
  return `${Math.abs(lu).toFixed(2)} LU ${lu > 0 ? 'left' : 'right'}-heavy`;
};
