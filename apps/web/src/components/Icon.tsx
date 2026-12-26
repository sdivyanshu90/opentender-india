const paths = {
  pin: "M20 10c0 5-8 12-8 12S4 15 4 10a8 8 0 1 1 16 0ZM15 10a3 3 0 1 1-6 0 3 3 0 1 1 6 0Z",
  search: "M17 10.5a6.5 6.5 0 1 1-13 0 6.5 6.5 0 1 1 13 0ZM15.5 15.5 21 21",
  x: "m6 6 12 12M6 18 18 6",
  arrowRight: "M4 12h16m-6-6 6 6-6 6",
  clock: "M21 12a9 9 0 1 1-18 0 9 9 0 1 1 18 0ZM12 7v5l3 2",
  bookmark: "M5 5q0-2 2-2h10q2 0 2 2v16l-7-4-7 4Z",
  home: "M3 10 12 3l9 7v10H3ZM9.5 20v-7h5v7",
  grid: "M3 3h7v7H3ZM14 3h7v7h-7ZM3 14h7v7H3ZM14 14h7v7h-7Z",
  table: "M3 4h18v16H3ZM3 9h18M3 14.5h18M9 9v11",
  file: "M5 3h9l5 5v13H5ZM14 3v5h5M9 12h6m-6 4h4",
  calendar: "M4 5h16v16H4ZM4 10h16M8 3v4m8-4v4m-8 8h3",
  refresh: "M4 10a8 8 0 0 1 14-4l2 3m0-5v5h-5m5 5a8 8 0 0 1-14 4l-2-3m0 5v-5h5",
  star: "m12 3 2.8 5.8 6.3 1-4.6 4.4 1.1 6.3-5.6-3-5.6 3 1.1-6.3-4.6-4.4 6.3-1Z",
  building: "M2 9 12 3l10 6ZM5 12v6m5-6v6m4-6v6m5-6v6M3 21h18",
  award: "M18 9a6 6 0 1 1-12 0 6 6 0 1 1 12 0ZM8 14l-1 7 5-3 5 3-1-7",
  globe: "M21 12a9 9 0 1 1-18 0 9 9 0 1 1 18 0ZM3 12h18M12 3q-8 9 0 18 8-9 0-18Z",
  sources: "M3 6c0-4 18-4 18 0s-18 4-18 0v12c0 4 18 4 18 0V6M3 12c0 4 18 4 18 0",
  settings: "M3 6h5m4 0h9M3 12h10m4 0h4M3 18h3m4 0h11M8 4h4v4H8Zm5 6h4v4h-4Zm-7 6h4v4H6Z",
  more: "M4 12h.5m7.25 0h.5m7.25 0h.5",
  link: "m10 14 4-4m-5 1 5-5a4 4 0 1 1 6 6l-3 3m-2-2-5 5a4 4 0 1 1-6-6l3-3",
  download: "M12 3v12m-5-5 5 5 5-5M4 16v4h16v-4",
};

export type IconName = keyof typeof paths;

export function Icon({ name, className = "h-5 w-5" }: { name: IconName; className?: string }) {
  return (
    <svg aria-hidden viewBox="0 0 24 24" className={className} fill="none" stroke="currentColor"
      strokeWidth={name === "more" ? 3.5 : 1.8} strokeLinecap="round" strokeLinejoin="round">
      <path d={paths[name]} />
    </svg>
  );
}
