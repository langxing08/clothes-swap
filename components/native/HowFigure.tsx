// The "how it works" figure, drawn in code from the tool's real flow: the
// photo goes in, one outfit is chosen, the mirror shows the swap. The
// design's media slot stays a diagram until real sample outputs exist —
// the site shows no picture its own pipeline has not produced (P38).
export function HowFigure() {
  return (
    <figure className="cs-how-figure">
      <svg viewBox="0 0 340 208" role="img" aria-label="One photo and one outfit choice become a swapped photo in the mirror">
        {/* Step 1: the photo */}
        <rect x="14" y="30" width="92" height="118" rx="12" fill="var(--surface-alt)" stroke="var(--line)" strokeWidth="1.5" />
        <circle cx="60" cy="74" r="16" fill="none" stroke="var(--text-quiet)" strokeWidth="1.8" />
        <path d="M36 120c4-20 44-20 48 0" fill="none" stroke="var(--text-quiet)" strokeWidth="1.8" strokeLinecap="round" />
        <text x="60" y="172" textAnchor="middle" fill="var(--text-quiet)" fontSize="12">Your photo</text>
        {/* arrow */}
        <path d="M112 88h22m0 0-7-4.5M134 88l-7 4.5" fill="none" stroke="var(--line)" strokeWidth="1.8" strokeLinecap="round" strokeLinejoin="round" />
        {/* Step 2: the outfit */}
        <rect x="142" y="30" width="92" height="118" rx="12" fill="var(--surface-alt)" stroke="var(--line)" strokeWidth="1.5" />
        <path d="M188 52a7 7 0 1 1 7 7c-2.6 1-7 3.4-7 8v4" fill="none" stroke="var(--text-quiet)" strokeWidth="1.8" strokeLinecap="round" />
        <path d="M188 71 160 96q-3 3 1.5 3h53q4.5 0 1.5-3L188 71Z" fill="none" stroke="var(--text-quiet)" strokeWidth="1.8" strokeLinejoin="round" />
        <text x="188" y="172" textAnchor="middle" fill="var(--text-quiet)" fontSize="12">One outfit</text>
        {/* arrow */}
        <path d="M240 88h22m0 0-7-4.5M262 88l-7 4.5" fill="none" stroke="var(--line)" strokeWidth="1.8" strokeLinecap="round" strokeLinejoin="round" />
        {/* Step 3: the mirror with the result */}
        <path d="M272 152V64a28 28 0 0 1 56 0v88q0 14-14 14h-28q-14 0-14-14Z" fill="var(--surface-alt)" stroke="var(--accent)" strokeWidth="2" />
        <circle cx="300" cy="86" r="12" fill="none" stroke="var(--accent)" strokeWidth="1.8" />
        <path d="M281 122c3.5-16 34.5-16 38 0" fill="none" stroke="var(--accent)" strokeWidth="1.8" strokeLinecap="round" />
        <text x="300" y="196" textAnchor="middle" fill="var(--text-quiet)" fontSize="12">The swap</text>
      </svg>
      <figcaption>Your photo, one outfit, the mirror — three steps, no editing skills.</figcaption>
    </figure>
  );
}
