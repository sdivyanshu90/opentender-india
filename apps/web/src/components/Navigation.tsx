import { useEffect, useRef } from "react";
import { Link, NavLink, useLocation } from "react-router-dom";
import { serviceUrl } from "../pages/PrivateNotices";
import { Icon, type IconName } from "./Icon";
import { formatDateTime, timeAgo } from "../lib/format";

type Item = [string, IconName, string];
const primary: Item[] = [
  ["/", "home", "Home"],
  ["/discover", "search", "Tender search"],
  ["/for-you", "star", "For you"],
  ["/saved", "bookmark", "Saved"],
];
const groups: { title: string; links: Item[] }[] = [
  { title: "Opportunities", links: [
    ["/new", "calendar", "New tenders"],
    ["/closing-soon", "clock", "Closing soon"],
    ["/changed", "refresh", "Corrigenda"],
    ...(serviceUrl ? [["/private", "file", "Private tenders"] as Item] : []),
  ] },
  { title: "Market", links: [
    ["/buyers", "building", "Buyers"],
    ["/awards", "award", "Indian awards"],
    ["/global", "globe", "Global notices"],
  ] },
  { title: "Tools", links: [
    ["/documents", "file", "PDF tools"],
    ["/map", "globe", "Map viewer"],
    ["/sources", "sources", "Sources"],
    ["/settings", "settings", "Settings"],
  ] },
];

function Brand({ compact = false }: { compact?: boolean }) {
  return (
    <Link to="/" aria-label="OpenTender India home" className="flex shrink-0 items-center gap-2 text-base font-bold tracking-tight text-ink-900">
      <img src={import.meta.env.BASE_URL + "favicon.svg"} width="32" height="32" alt="" />
      <span className={compact ? "hidden sm:inline" : ""}>OpenTender<span className="ml-1 text-accent-600">India</span></span>
    </Link>
  );
}

function navLink([url, icon, label]: Item) {
  return (
    <NavLink key={url} to={url} className={({ isActive }) =>
      "flex items-center gap-3 rounded-lg px-3 py-2 text-sm " +
      (isActive ? "bg-accent-50 font-semibold text-accent-700" : "font-medium text-ink-600 hover:bg-ink-50")}>
      <Icon name={icon} className="h-[18px] w-[18px]" />{label}
    </NavLink>
  );
}

function MoreLinks() {
  return groups.map(({ title, links }) => (
    <div key={title} className="mt-4 space-y-0.5">
      <h2 className="px-3 pb-1 text-[11px] font-semibold uppercase tracking-widest text-ink-500">{title}</h2>
      {links.map(navLink)}
    </div>
  ));
}

export function Sidebar() {
  return (
    <aside className="sticky top-0 hidden h-screen w-56 shrink-0 flex-col overflow-y-auto border-r border-ink-200 bg-white lg:flex">
      <div className="flex min-h-14 items-center border-b border-ink-100 px-4"><Brand /></div>
      <nav aria-label="Main" className="flex-1 p-3">
        {primary.map(navLink)}
        <MoreLinks />
      </nav>
      <p className="border-t border-ink-100 px-5 py-3 text-xs leading-relaxed text-ink-500">
        Independent, open source.<br />No government affiliation.
      </p>
    </aside>
  );
}

export function MobileNav() {
  const sheet = useRef<HTMLDialogElement>(null);
  const { pathname } = useLocation();
  useEffect(() => { sheet.current?.close(); }, [pathname]);
  return (
    <>
      <nav aria-label="Mobile" className="fixed inset-x-0 bottom-0 z-30 grid grid-cols-5 border-t border-ink-200 bg-white pb-safe lg:hidden">
        {primary.map(([url, icon, label]) => (
          <NavLink key={url} to={url} className={({ isActive }) =>
            "flex flex-col items-center gap-1 py-2 text-xs " + (isActive ? "font-bold text-accent-600" : "text-ink-500")}>
            <Icon name={icon} />{url === "/discover" ? "Search" : label}
          </NavLink>
        ))}
        <button aria-haspopup="dialog" className="flex flex-col items-center gap-1 py-2 text-xs text-ink-500" onClick={() => sheet.current?.showModal()}>
          <Icon name="more" />More
        </button>
      </nav>
      <dialog ref={sheet} aria-label="More destinations" className="mb-0 mt-auto max-h-[85dvh] w-full max-w-md overscroll-contain rounded-t-2xl backdrop:bg-ink-900/40"
        onClick={e => { if (e.target === e.currentTarget) sheet.current?.close(); }}>
        <div className="px-4 pb-6">
          <div className="sticky top-0 flex items-center justify-between border-b border-ink-100 bg-white py-2 pl-3">
            <h2 className="font-semibold">More</h2>
            <button className="p-2" aria-label="Close menu" onClick={() => sheet.current?.close()}><Icon name="x" /></button>
          </div>
          <nav onClick={e => { if ((e.target as Element).closest("a")) sheet.current?.close(); }}><MoreLinks /></nav>
        </div>
      </dialog>
    </>
  );
}

export function TopBar({ onOpenPalette, compareCount, generatedAt }: {
  onOpenPalette: () => void; compareCount: number; generatedAt: string | null;
}) {
  return (
    <header className="sticky top-0 z-20 border-b border-ink-200 bg-white">
      <div className="mx-auto flex h-14 max-w-6xl items-center gap-2 px-4 sm:gap-4 sm:px-6 lg:px-8">
        <div className="mr-auto lg:hidden"><Brand compact={compareCount > 0} /></div>
        <button aria-label="Quick search" onClick={onOpenPalette} className="flex shrink-0 items-center gap-2 rounded-md p-2 text-sm font-medium text-ink-600 hover:bg-ink-50 lg:mr-auto lg:pl-0">
          <Icon name="search" /><span className="hidden sm:block">Quick search</span>
          <kbd className="hidden rounded border border-ink-200 px-1.5 text-xs text-ink-500 lg:block">/</kbd>
        </button>
        {generatedAt && (
          <Link to="/sources" title={formatDateTime(generatedAt)} className="hidden items-center gap-2 text-xs text-ink-500 hover:text-accent-700 lg:flex">
            <Icon name="sources" className="h-4 w-4" /> Data updated {timeAgo(generatedAt)}
          </Link>
        )}
        {compareCount > 0 && (
          <Link to="/compare" className="btn whitespace-nowrap !px-2 text-xs">Compare ({compareCount})</Link>
        )}
      </div>
    </header>
  );
}
