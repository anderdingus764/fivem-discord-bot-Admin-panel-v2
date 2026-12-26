export const Pick = ({ label, value, options, set }: { label: string; value: string; options: (readonly [string, string])[]; set: (v: string) => void }) => (
  <label>{label}<select value={value} onChange={(e) => set(e.target.value)}>{options.map(([v, t]) => <option key={v} value={v}>{t}</option>)}</select></label>
);

export const Game = () => (
  <svg className="game" viewBox="0 0 1600 900" preserveAspectRatio="xMidYMid slice" aria-hidden>
    <defs>
      <linearGradient id="sky" x2="0" y2="1"><stop stopColor="#26313a" /><stop offset=".62" stopColor="#6f6a66" /><stop offset="1" stopColor="#c08a5e" /></linearGradient>
      <linearGradient id="road" x2="0" y2="1"><stop stopColor="#37393b" /><stop offset="1" stopColor="#1c1e20" /></linearGradient>
    </defs>
    <path fill="url(#sky)" d="M0 0h1600v620H0z" />
    <path fill="#4a4b4d" d="M0 470 190 395l150 48 210-92 190 86 170-54 230 78 190-60 270 74v150H0z" />
    <path fill="#34373a" d="M0 430h70V300h95v90h60V220h110v190h70v-70h80v80h560v-60h75V250h100v130h60V190h120v210h70v-90h105v110h125v200H0z" />
    <g fill="#d8b27c" opacity=".55">{Array.from({ length: 70 }, (_, i) => <path key={i} d={`M${(i * 173) % 340 + ((i % 2) * 1060)} ${250 + ((i * 59) % 260)}h7v9h-7z`} />)}</g>
    <path fill="url(#road)" d="M0 600h1600v300H0z" />
    <path fill="#55585a" d="M0 588h1600v26H0z" />
    <g fill="#b9a26c">{[0, 1, 2, 3, 4, 5].map((i) => <path key={i} d={`M${60 + i * 280} 742h150l-8 12H${50 + i * 280}z`} />)}</g>
    {[90, 1490].map((x) => <g key={x}><path stroke="#1d2022" strokeWidth="13" fill="none" d={`M${x} 612q14-190-8-400`} /><path fill="#1d2622" d={`M${x - 8} 214q-86-62-134 22 64-30 132-12-92 14-98 92 44-66 108-78-40 60-10 122 6-74 26-120 52 40 60 108 26-76-36-118 72 0 112 62 0-82-104-86 60-26 116 6-52-76-172 2z`} /></g>)}
    <path fill="#121416" d="M610 800q8-60 60-66l60-42q20-14 60-14h110q40 0 62 20l44 40q74 6 80 62l-6 26H616z" /><path fill="#59626a" d="m726 736 34-30q12-10 38-10h40v40zm126 0v-40h44q26 0 40 14l28 26z" /><path fill="#c8563f" d="M612 772h34v14h-36zm430 0h36l3 14h-39z" />
  </svg>
);
