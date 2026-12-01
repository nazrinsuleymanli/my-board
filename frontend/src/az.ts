import { parseIso } from "./api";

// Browsers often ship without Azerbaijani date names, so format by hand.
export const AZ_MONTHS = ["Yanvar", "Fevral", "Mart", "Aprel", "May", "İyun", "İyul", "Avqust", "Sentyabr", "Oktyabr", "Noyabr", "Dekabr"];
export const AZ_DAYS = ["Bazar", "Bazar ertəsi", "Çərşənbə axşamı", "Çərşənbə", "Cümə axşamı", "Cümə", "Şənbə"];
export const AZ_DAYS_SHORT = ["B", "B.e", "Ç.a", "Ç", "C.a", "C", "Ş"];

export const azDate = (s: string) => {
  const d = parseIso(s);
  return `${d.getDate()} ${AZ_MONTHS[d.getMonth()]}, ${AZ_DAYS[d.getDay()]}`;
};
export const azShortDate = (s: string) => {
  const d = parseIso(s);
  return `${d.getDate()} ${AZ_MONTHS[d.getMonth()]}`;
};

/** 3 saat 20 dəq */
/** [{minutes: 50, count: 3}, {minutes: 20, count: 2}] -> "3 × 50 dəq, 2 × 20 dəq" */
export const fmtLengths = (lengths: { minutes: number; count: number }[]) =>
  lengths.map((l) => `${l.count} × ${fmtAz(l.minutes * 60)}`).join(", ");

export const fmtAz = (seconds: number) => {
  const m = Math.floor(seconds / 60);
  const h = Math.floor(m / 60);
  const r = m % 60;
  return h && r ? `${h} saat ${r} dəq` : h ? `${h} saat` : `${m} dəq`;
};
