// Visuals that break the long text run below the tool (QA: 448 words over
// 2,300 px with no picture, figure, table or tool to land on). Everything here
// is drawn in code from the approved copy's own facts — no stock photography,
// no fabricated result images (P38). The steps' list, the use-case texts, the
// privacy items and the FAQ answers above/below keep every fact word for word;
// these only show the same facts as tables and diagrams.
import type { ReactNode } from "react";

export function SwapGlance() {
  return (
    <table>
      <tbody>
        <tr>
          <th scope="row">The photo</th>
          <td>JPG, PNG or WebP, one person facing the camera.</td>
        </tr>
        <tr>
          <th scope="row">The outfit</th>
          <td>One of the three presets, a photo of a garment, or a written description.</td>
        </tr>
        <tr>
          <th scope="row">The wait</th>
          <td>Half a minute or so on a recent device; the first swap fetches a 16 MB on-device model, once.</td>
        </tr>
        <tr>
          <th scope="row">The download</th>
          <td>PNG download on every swap — free results are watermarked at 720px; Pro and pack downloads are full-size HD without the watermark.</td>
        </tr>
        <tr>
          <th scope="row">If it fails</th>
          <td>Nothing uploads and nothing is spent — run it again.</td>
        </tr>
      </tbody>
    </table>
  );
}

/** One drawn icon per use case, in the how-it-works figure's stroke style. */
const useCaseIcons = [
  // a price tag: see an outfit before you buy it
  <g key="tag">
    <path d="M20.6 13.4 13.4 20.6a2 2 0 0 1-2.8 0L3.4 13.4A2 2 0 0 1 2.8 12V4a1.2 1.2 0 0 1 1.2-1.2h8a2 2 0 0 1 1.4.6l7.2 7.2a2 2 0 0 1 0 2.8Z" />
    <circle cx="7.6" cy="7.6" r="1.6" />
  </g>,
  // a person: refresh a profile photo
  <g key="person">
    <circle cx="12" cy="8" r="4" />
    <path d="M4.5 20.5c1.6-4.2 13.4-4.2 15 0" strokeLinecap="round" />
  </g>,
  // a calendar: plan an event outfit
  <g key="calendar">
    <rect x="3.5" y="5" width="17" height="15.5" rx="2" />
    <path d="M3.5 10h17M8 2.8V7M16 2.8V7" strokeLinecap="round" />
  </g>,
  // a spark: try a style you wouldn't buy
  <g key="spark">
    <path d="M12 3.5l2 5.2 5.2 2-5.2 2-2 5.2-2-5.2-5.2-2 5.2-2Z" strokeLinejoin="round" />
    <path d="M19 16.5v4M17 18.5h4" strokeLinecap="round" />
  </g>,
];

export function UseCaseList({ items }: { items: { key?: string; title?: ReactNode; text?: ReactNode }[] }) {
  return (
    <div className="ss-set">
      <ul className="ss-points" data-columns="2">
        {items.map((item, index) => (
          <li key={item.key}>
            <div className="ss-point cs-point-icon">
              <svg viewBox="0 0 24 24" aria-hidden="true" fill="none" stroke="var(--text-quiet)" strokeWidth="1.6">
                {useCaseIcons[index % useCaseIcons.length]}
              </svg>
              {item.title ? <strong className="ss-point-title">{item.title}</strong> : null}
              {item.text ? <span>{item.text}</span> : null}
            </div>
          </li>
        ))}
      </ul>
    </div>
  );
}

/** The photo's life through one swap, drawn in code: in, swapped on the server, then deleted. */
export function PrivacyFigure() {
  return (
    <figure className="cs-how-figure">
      <svg viewBox="0 0 340 200" role="img" aria-label="Your photo goes to the server for one swap, the result waits behind a private link, and the copy is then deleted">
        {/* Stage 1: the photo arrives */}
        <rect x="14" y="30" width="92" height="112" rx="12" fill="var(--surface-alt)" stroke="var(--line)" strokeWidth="1.5" />
        <circle cx="60" cy="72" r="16" fill="none" stroke="var(--text-quiet)" strokeWidth="1.8" />
        <path d="M36 116c4-20 44-20 48 0" fill="none" stroke="var(--text-quiet)" strokeWidth="1.8" strokeLinecap="round" />
        <text x="60" y="164" textAnchor="middle" fill="var(--text-quiet)" fontSize="12">Your photo</text>
        <path d="M112 84h22m0 0-7-4.5M134 84l-7 4.5" fill="none" stroke="var(--line)" strokeWidth="1.8" strokeLinecap="round" strokeLinejoin="round" />
        {/* Stage 2: the swap runs on the server */}
        <rect x="142" y="30" width="92" height="112" rx="12" fill="var(--surface-alt)" stroke="var(--line)" strokeWidth="1.5" />
        <path d="M188 50a7 7 0 1 1 7 7c-2.6 1-7 3.4-7 8v4" fill="none" stroke="var(--text-quiet)" strokeWidth="1.8" strokeLinecap="round" />
        <path d="M188 69 160 94q-3 3 1.5 3h53q4.5 0 1.5-3L188 69Z" fill="none" stroke="var(--text-quiet)" strokeWidth="1.8" strokeLinejoin="round" />
        <text x="188" y="126" textAnchor="middle" fill="var(--text-quiet)" fontSize="12">The swap runs</text>
        <text x="188" y="142" textAnchor="middle" fill="var(--text-quiet)" fontSize="12">on the server</text>
        <path d="M240 84h22m0 0-7-4.5M262 84l-7 4.5" fill="none" stroke="var(--line)" strokeWidth="1.8" strokeLinecap="round" strokeLinejoin="round" />
        {/* Stage 3: private link, then deleted */}
        <rect x="272" y="30" width="54" height="112" rx="12" fill="var(--surface-alt)" stroke="var(--accent)" strokeWidth="2" />
        <circle cx="299" cy="74" r="15" fill="none" stroke="var(--accent)" strokeWidth="1.8" />
        <path d="M299 66v9l6 4" fill="none" stroke="var(--accent)" strokeWidth="1.8" strokeLinecap="round" strokeLinejoin="round" />
        <text x="299" y="126" textAnchor="middle" fill="var(--text-quiet)" fontSize="12">Private</text>
        <text x="299" y="142" textAnchor="middle" fill="var(--text-quiet)" fontSize="12">link, deleted</text>
      </svg>
      <figcaption>
        Your photo is never published. The switch beside the upload control decides when the kept copy goes — off, it is deleted as soon as the swap finishes; the <a href="/privacy/">privacy policy</a> sets the deadline.
      </figcaption>
    </figure>
  );
}

export function AllowanceTable() {
  return (
    <table>
      <thead>
        <tr>
          <th scope="col">How you use the tool</th>
          <th scope="col">What it costs and gives</th>
        </tr>
      </thead>
      <tbody>
        <tr>
          <th scope="row">On your own device</th>
          <td>Free, no account — your photo never uploads.</td>
        </tr>
        <tr>
          <th scope="row">Pro</th>
          <td>$5 a month for 13 cloud uses.</td>
        </tr>
        <tr>
          <th scope="row">Pro yearly</th>
          <td>$50 a year for 13 cloud uses a month.</td>
        </tr>
        <tr>
          <th scope="row">Credit pack</th>
          <td>$2.99 once for 3 cloud uses that never expire.</td>
        </tr>
        <tr>
          <th scope="row">A swap that fails</th>
          <td>Never spends a credit.</td>
        </tr>
      </tbody>
    </table>
  );
}

/** The free-and-cloud section's own facts, drawn as a table (QA: that screen
    ran 252 words with nothing to land on). Same facts the section and the FAQ
    state, one row per device-versus-cloud difference. */
export function DeviceCloudTable() {
  return (
    <table>
      <thead>
        <tr>
          <th scope="col">How the swap runs</th>
          <th scope="col">What that means for you</th>
        </tr>
      </thead>
      <tbody>
        <tr>
          <th scope="row">On your device (free)</th>
          <td>Free, no account. Your photo never leaves your browser; your hardware decides the speed.</td>
        </tr>
        <tr>
          <th scope="row">Cloud use (paid plans)</th>
          <td>Your picture goes to the site's server for that one request, and a stronger model finishes it.</td>
        </tr>
        <tr>
          <th scope="row">Either way</th>
          <td>Free results are watermarked 720px PNGs; paid HD downloads are full-size with no watermark.</td>
        </tr>
      </tbody>
    </table>
  );
}

/** The acceptable-use page's zero-tolerance facts, drawn as a table (QA: over
    three screens of plain text below the first with nothing to land on). The
    same four uses the section states, one row each — no new facts. */
export function ZeroToleranceTable() {
  return (
    <table>
      <thead>
        <tr>
          <th scope="col">Zero-tolerance use</th>
          <th scope="col">What it gets</th>
        </tr>
      </thead>
      <tbody>
        <tr>
          <th scope="row">Child sexual abuse material (CSAM)</th>
          <td>Immediate, permanent action</td>
        </tr>
        <tr>
          <th scope="row">Terrorist content</th>
          <td>Immediate, permanent action</td>
        </tr>
        <tr>
          <th scope="row">Instructions for weapons of mass destruction</th>
          <td>Immediate, permanent action</td>
        </tr>
        <tr>
          <th scope="row">Deepfakes of real individuals (whether or not the person depicted consents)</th>
          <td>Immediate, permanent action</td>
        </tr>
      </tbody>
    </table>
  );
}
