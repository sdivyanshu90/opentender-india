/** Architectural linework for the search banner. */
export default function Skyline() {
  return (
    <svg aria-hidden viewBox="0 0 420 260" className="pointer-events-none absolute -right-5 bottom-0 hidden h-full text-blue-200 sm:block">
      <defs>
        <pattern id="grid" width="20" height="20" patternUnits="userSpaceOnUse">
          <circle fill="currentColor" cx="1" cy="1" r="0.85" />
        </pattern>
        <pattern id="windows" width="11" height="14" patternUnits="userSpaceOnUse">
          <path d="M2 12V3h5v9" fill="none" stroke="currentColor" />
        </pattern>
        <g id="pillar" fill="#174399" stroke="currentColor">
          <path d="M0 0h13v5H0zM2 5h9v49H2zM0 54h13v5H0zM5 9v41m3-41v41"/>
        </g>
        <g id="tower">
          <path d="M-10 0v-60h20V0M-13-60H13v-4h-26ZM-9-64v-9q9-19 18 0v9M0-82v-8M-5-64v-10m10 10v-10M-5-51h10v23H-5Z"/>
        </g>
      </defs>
      <rect x="60" width="360" height="260" fill="url(#grid)" opacity=".23"/>
      <g stroke="currentColor" fill="none" strokeWidth="1" opacity=".35">
        <circle cx="253" cy="163" r="121"/><circle cx="253" cy="163" r="113" strokeDasharray="3 5"/>
        <path d="M36 236h357M49 229h70V121H80v108M62 222v-63h18m17-38v-15m-14 45h34m229 37V95l33-11v147m5 0V132h26m-62-31 33-10m-13 5v87"/>
        <path fill="url(#windows)" d="M82 125h33v100H82zM347 107h23v119h-23z"/>
        <path d="M120 75h49q-1-6-10-6-7-14-19-4-7-4-10 5h-10m208-12h61q-3-7-14-7-6-15-21-4-14-3-16 7h-10"/>
      </g>
      <g stroke="currentColor" strokeLinejoin="round" fill="#174399" opacity=".68">
        <path d="M253 76V16m0 2q10-5 26 1v13q-16-6-26-1"/>
        <path d="M253 22q10-5 26 1m-26 4q10-5 26 1M249 74l4-17 4 17"/>
        <path d="M204 130q0-41 49-58 49 17 49 58Z"/>
        {[12, 25, 37].map(r => <path key={r} d={`M253 72q-${r} 18 -${r} 58M253 72q${r} 18 ${r} 58`} />)}
        <path d="M200 128h106v6H200zM204 134h98v27h-98zM240 77h26v5h-26zM195 160h116v6H195Z"/>
        {Array.from({ length: 10 }, (_, i) => <path key={i} d={`M${209 + 9*i} 156v-13q3-8 6 0v13Z`} />)}
        <path d="M68 244v-62h370v62zM66 182h376v6H66z" />
        <use href="#tower" x="160" y="200"/><use href="#tower" x="346" y="200"/>
        {Array.from({ length: 20 }, (_, i) => <use key={i} href="#pillar" x={80 + 18*i} y="188"/>)}
        <path d="M168 178h170v65H168zM156 177l97-28 97 28v5H156Zm18-2h158l-79-22Z"/>
        {Array.from({ length: 8 }, (_, i) => <use key={i} href="#pillar" x={173 + 21*i} y="182"/>)}
        <path d="M69 247h363v13H69zm90 0v-6h188v6zm-7 0h202v6H152zm-8 6h218v6H144z"/>
      </g>
    </svg>
  );
}
