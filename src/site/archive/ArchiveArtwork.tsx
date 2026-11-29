import { SAMPLE_PR } from '../../lib/store';
import { finding, rule } from '../investigation/story';
import { useReaderMotion } from './useReaderMotion';

const filenames = SAMPLE_PR.files.map(({ path }) => path.split('/').at(-1));
const assignment = finding?.evidence.match(/\.(\w+)\s*=/)?.[1] ?? 'innerHTML';
const replacement = rule?.safer.after.match(/\.(\w+)\s*=/)?.[1] ?? 'textContent';

export function ReaderArtwork({ running, still }: { running: boolean; still: boolean }) {
  const artwork = useReaderMotion(running, still, filenames.length);
  return (
    <svg ref={artwork} className="archive-reader-art" viewBox="0 0 1200 342" aria-hidden="true">
      <defs>
        <linearGradient id="archive-beam" x2="0" y2="1">
          <stop stopColor="var(--market-accent)" stopOpacity=".7" />
          <stop offset="1" stopColor="var(--market-accent)" stopOpacity="0" />
        </linearGradient>
        <linearGradient id="archive-copper" x2=".1" y2="1">
          <stop stopColor="#f0bd95" />
          <stop offset=".44" stopColor="#cf906c" />
          <stop offset="1" stopColor="#8c524b" />
        </linearGradient>
        <linearGradient id="archive-rail-mask">
          <stop stopColor="#fff" stopOpacity="0" />
          <stop offset=".16" stopColor="#fff" />
          <stop offset=".84" stopColor="#fff" />
          <stop offset="1" stopColor="#fff" stopOpacity="0" />
        </linearGradient>
        <mask id="archive-rail-ends"><rect width="1200" height="342" fill="url(#archive-rail-mask)" /></mask>
      </defs>
      <g mask="url(#archive-rail-ends)">
        <path d="M0 252H1200V283H0Z" fill="var(--market-surface)" />
        <path d="M0 252H1200M0 283H1200" stroke="var(--market-outline)" strokeOpacity=".48" />
        <path d="M0 268H1200" stroke="#63737d" strokeDasharray="3 8" />
        <path className="reader-beam" d="M572 167H628L678 263H522Z" fill="url(#archive-beam)" />
        <path className="reader-aperture" d="M544 258v-9h15m82 0h15v9m-112 18v9h15m82 0h15v-9" fill="none" stroke="var(--market-accent)" strokeWidth="2" />
        <g transform="translate(600 267)">
          {filenames.map((name, index) => (
            <g key={name} className="reader-file" transform={`translate(${index * 232 - 696} 0)`}>
              <ellipse className="reader-file__shadow" rx="68" ry="8" cy="17" fill="var(--market-shadow)" opacity=".72" />
              <g className="reader-file__paper">
                <path d="M-72-16H-57L-49-25H-19L-12-16H67L76-7V20H-72Z" fill="#73838b" stroke="var(--market-ground)" strokeWidth="2" />
                <path d="M-74-16H65L73-8V16H-74Z" fill="#cad1d3" stroke="var(--market-ground)" strokeWidth="2" />
                <path className="reader-file__light" d="M-72-14H64L71-7V14H-72Z" fill="var(--market-accent)" opacity="0" />
                <path d="M-74 12H73M-59-10H-55" stroke="#82919a" />
                <text x="0" y="5" textAnchor="middle" fill="#202a31" className="archive-svg-code" fontSize="14">{name}</text>
              </g>
            </g>
          ))}
        </g>
      </g>
      <g className="reader-device" stroke="var(--market-ground)" strokeWidth="3" strokeLinejoin="round">
        <path d="M455 60H501V87H455Z" fill="#424f56" />
        <g className="reader-device__arm">
          <path d="M473 68C492 24 523 22 551 43L566 58" fill="none" stroke="var(--market-shadow)" strokeWidth="11" />
          <path d="M473 68C492 24 523 22 551 43L566 58" fill="none" stroke="#83716e" strokeWidth="4" />
          <path d="M459 76L515 30H552L579 55L562 76L537 58H525L476 96Z" fill="#855872" />
          <path d="M461 76L515 30H552L572 49H555L544 42H520L471 83Z" fill="#bc887e" />
          <circle cx="557" cy="61" r="10" fill="#d79a7d" />
          <g className="reader-device__head">
            <path d="M535 111Q554 66 596 61Q643 60 662 111L649 145H552Z" fill="url(#archive-copper)" />
            <path d="M596 61Q643 60 662 111L649 145H618L630 112Q625 75 596 61Z" fill="#8e5963" />
            <path d="M536 111H663L652 149H547Z" fill="#685354" />
            <path d="M535 111H663L654 123H545Z" fill="#b68181" />
            <path d="M551 143H649L635 164H565Z" fill="#ad7471" />
            <ellipse cx="600" cy="162" rx="34" ry="11" fill="#3c3d45" />
            <ellipse className="reader-lens" cx="600" cy="164" rx="24" ry="6" fill="var(--market-accent-hover)" stroke="#7197a4" strokeWidth="2" />
            <path d="M568 94Q578 77 596 76M605 76h7" stroke="#f9cbab" fill="none" strokeLinecap="round" strokeWidth="2" />
            <circle cx="555" cy="131" r="4" fill="#e5a470" strokeWidth="1.5" />
            <path d="M636 130h10m-12 5h10" stroke="#bd8c94" strokeWidth="2" strokeLinecap="round" />
          </g>
        </g>
        <circle cx="473" cy="82" r="13" fill="#d79775" />
        <circle cx="473" cy="82" r="5" fill="#5b3b50" />
      </g>
    </svg>
  );
}

export function ChangedArtwork() {
  return (
    <svg className="archive-feature-art feature-art--changed" viewBox="0 0 540 204" aria-hidden="true">
      <defs>
        <linearGradient id="archive-intake-frame" x2=".45" y2="1">
          <stop stopColor="#869fa1" /><stop offset=".64" stopColor="#53757c" /><stop offset="1" stopColor="#435d65" />
        </linearGradient>
        <linearGradient id="archive-intake-light" x2="0" y2="1">
          <stop stopColor="var(--market-accent-hover)" stopOpacity=".8" /><stop offset="1" stopColor="var(--market-accent)" stopOpacity=".15" />
        </linearGradient>
      </defs>
      <path d="M-10 141H551V175H-10Z" fill="#31464c" />
      <path d="M-10 141H551M0 175H540" stroke="#6b8489" />
      <path d="M9 158H520m-8-5 8 5-8 5" fill="none" stroke="#a4bcbf" strokeDasharray="4 6" />
      <path d="M228 173H415L435 184H237Z" fill="var(--market-shadow)" opacity=".63" />
      <g className="art-intake-file">
        <path d="M93 165H240L252 171H105Z" fill="var(--market-shadow)" opacity=".58" />
        <path d="M94 109L104 96H136L148 108H237L249 117V165H94Z" fill="#738f87" stroke="var(--market-ground)" strokeWidth="3" />
        <path d="M89 118H244V165H89Z" fill="#d7d5aa" stroke="var(--market-ground)" strokeWidth="3" />
        <text x="103" y="139" className="archive-svg-code" fontSize="13" fill="#2c4d43">{`+ .${assignment}`}</text>
        <path d="M105 149h85" stroke="#607e6c" strokeWidth="3" />
        <path d="M97 109H109M219 156H230" stroke="#f7edbd" />
      </g>
      <path d="M233 175V88Q233 49 275 40H356Q383 40 399 68V175H367V93Q365 76 344 76H287Q265 80 265 96V175Z" fill="url(#archive-intake-frame)" stroke="var(--market-ground)" strokeWidth="3" />
      <path d="M288 41H356Q383 40 399 68V175H415V71Q403 44 379 38H303Z" fill="#394f58" stroke="var(--market-ground)" strokeWidth="3" />
      <path d="M236 104V88Q236 54 275 43H355Q382 43 395 68" fill="none" stroke="#9bb6ba" strokeWidth="3" />
      <path d="M281 72H347V86H281Z" fill="#253b42" stroke="var(--market-ground)" strokeWidth="3" />
      <path className="art-intake-beam" d="M286 85H342L368 165H258Z" fill="url(#archive-intake-light)" opacity=".57" />
      <circle cx="376" cy="59" r="6" fill="#f7d389" stroke="var(--market-ground)" strokeWidth="2" />
      <path d="M227 178h44m91 0h60" stroke="var(--market-shadow)" strokeWidth="5" />
    </svg>
  );
}

export function LensArtwork() {
  return (
    <svg className="archive-feature-art feature-art--lens" viewBox="0 0 540 204" aria-hidden="true">
      <defs>
        <clipPath id="archive-optical-aperture"><circle cx="310" cy="82" r="43" /></clipPath>
        <linearGradient id="archive-optical-brass" x2=".7" y2="1">
          <stop stopColor="#ffcc96" /><stop offset=".43" stopColor="#dba07e" /><stop offset="1" stopColor="#a66568" />
        </linearGradient>
      </defs>
      <path d="M72 26H381L420 62V191H72Z" fill="var(--market-shadow)" opacity=".57" />
      <g id="archive-optical-source">
        <path d="M61 17H369L405 53V184H61Z" fill="#d9d9d1" stroke="var(--market-ground)" strokeWidth="3" />
        <path d="M369 17V53H405" fill="#a3aeb4" stroke="var(--market-ground)" strokeWidth="3" />
        <path d="M89 56H180M89 132H213M89 150H157" stroke="#89959c" strokeWidth="4" strokeLinecap="round" />
        <path d="M88 71H347M88 114H347" stroke="#a7afb1" />
        <rect className="art-line-glow" x="87" y="77" width="224" height="31" rx="2" fill="#efb6af" />
        <text x="93" y="99" className="archive-svg-code" fontSize="16" fill="#3d292b">{`.${assignment} = profile.bio;`}</text>
      </g>
      <g className="art-lens">
        <path d="M349 122L423 174L440 153L364 103Z" fill="#995c61" stroke="var(--market-ground)" strokeWidth="4" strokeLinejoin="round" />
        <path d="M368 120L428 162" stroke="#e4a178" strokeWidth="3" strokeLinecap="round" />
        <g clipPath="url(#archive-optical-aperture)">
          <g transform="translate(310 82) scale(1.53) translate(-310 -82)">
            <g className="art-lens-refract"><use href="#archive-optical-source" /></g>
          </g>
          <circle cx="310" cy="82" r="43" fill="var(--market-accent)" fillOpacity=".13" />
        </g>
        <circle cx="310" cy="85" r="49" fill="none" stroke="var(--market-ground)" strokeWidth="12" />
        <circle cx="310" cy="82" r="47" fill="none" stroke="url(#archive-optical-brass)" strokeWidth="8" />
        <circle cx="310" cy="82" r="42" fill="none" stroke="#72605b" strokeWidth="2" />
        <path d="M279 68Q288 52 307 51" fill="none" stroke="#fff1cf" strokeWidth="3" strokeLinecap="round" />
        <path d="M341 93l-4 7" fill="none" stroke="#ecc99f" strokeWidth="2" strokeLinecap="round" />
      </g>
    </svg>
  );
}

export function SaferArtwork() {
  return (
    <svg className="archive-feature-art feature-art--safer" viewBox="0 0 540 204" aria-hidden="true">
      <path d="M0 56H540M0 143H540" stroke="#a2b6c046" />
      <g className="art-original-expression">
        <g transform="translate(42 35) rotate(-5 140 30)">
          <path d="M0 0H277L267 8L277 16L267 24L277 32L267 40L277 48L267 56H0Z" fill="#8c4f55" stroke="var(--market-ground)" strokeWidth="3" />
          <path d="M17 13H76" stroke="var(--market-risk)" />
          <text x="18" y="39" className="archive-svg-code" fontSize="17" fill="var(--market-ink)">{`−  .${assignment} = profile.bio;`}</text>
        </g>
      </g>
      <path className="art-suggestion-path" d="M338 50Q391 52 391 90V102m-8-8 8 8 8-8" fill="none" stroke="var(--market-ink-soft)" strokeDasharray="5 5" strokeWidth="2" strokeLinecap="round" />
      <g className="art-substitution">
        <g transform="translate(181 105) rotate(4 144 32)">
          <path d="M0 7L19 0H314V63H0Z" fill="#d6ddc9" stroke="var(--market-ground)" strokeWidth="3" />
          <path d="M0 63H314V70H0Z" fill="#6a7b6e" stroke="var(--market-ground)" strokeWidth="3" />
          <path d="M14 17H160V48H14Z" className="art-replacement-mark" fill="var(--market-success)" />
          <text x="20" y="38" className="archive-svg-code" fontSize="15.5" fill="#293d31">{`+  .${replacement} = profile.bio;`}</text>
        </g>
      </g>
    </svg>
  );
}

export function DecisionArtwork() {
  return (
    <svg className="archive-feature-art feature-art--decision" viewBox="0 0 540 204" aria-hidden="true">
      <path d="M48 136H141Q156 136 166 126L216 81Q229 70 245 70H500M216 81L267 143Q281 158 303 158H502" fill="none" stroke="var(--market-outline)" strokeWidth="3" strokeDasharray="3 7" />
      <path className="art-review-trace" d="M141 136Q156 136 166 126L216 81Q229 70 245 70H324" fill="none"
        stroke="#9fbfc8" strokeWidth="2" strokeLinecap="round" pathLength="1" />
      <g className="art-review-slip">
        <path d="M62 62H155L174 81V142H62Z" fill="#e2b097" stroke="var(--market-ground)" strokeWidth="3" />
        <path d="M155 62V82H174" fill="#b17a7c" stroke="var(--market-ground)" strokeWidth="3" />
        <path d="M75 108H148M75 122H123" stroke="#915b68" strokeWidth="3" />
        <text x="74" y="92" fill="#43243d" className="archive-svg-code" fontSize="14">{finding?.line ? `Line ${finding.line}` : 'Finding'}</text>
      </g>
      <g className="art-review-choice">
        <path d="M338 49H374L383 58H497V107H324V58Z" fill="#ab795e" stroke="var(--market-ground)" strokeWidth="3" />
        <path d="M324 64H498V107H324Z" fill="#e2ae84" stroke="var(--market-ground)" strokeWidth="3" />
        <path d="M332 100H491" stroke="#ae755e" />
        <text x="342" y="91" fill="#442637" className="archive-svg-code" fontSize="15">In review</text>
      </g>
      <path d="M338 123H378L386 132H497V181H324V132Z" fill="#647986" stroke="var(--market-ground)" strokeWidth="3" />
      <path d="M324 138H498V181H324Z" fill="#a5b6c1" stroke="var(--market-ground)" strokeWidth="3" />
      <text x="342" y="165" fill="#222d35" className="archive-svg-code" fontSize="15">Accepted risk</text>
      <g className="art-review-pointer" fill="#fbdab3" stroke="#231724" strokeWidth="2">
        <path d="M267 92L302 111L286 114L281 129Z" />
      </g>
    </svg>
  );
}

export function ArchiveFolder({ compact = false }: { compact?: boolean }) {
  if (compact) return (
    <svg className="archive-sample-art" viewBox="0 0 316 198" aria-hidden="true">
      <path d="M20 157L106 188L289 132L220 104Z" fill="#0f0a16" opacity=".58" />
      <g transform="rotate(-10 150 96)" stroke="#241628" strokeWidth="3" strokeLinejoin="round">
        <path d="M45 58H102L119 75H278V153H45Z" fill="#a37169" />
        <path d="M75 34H244V134H75Z" fill="#e5c6a1" />
        <path d="M89 56H226M89 71H163M89 85H206" stroke="#a67476" />
        <path d="M40 91H276L264 158H52Z" fill="#d5a17d" />
        <path d="M53 148H260" stroke="#a47167" />
        <path d="M133 107H226V132H133Z" fill="#f4d6ac" stroke="#aa786a" />
        <text x="179" y="124" textAnchor="middle" stroke="none" fill="#623d47" fontSize="13" className="archive-svg-code">PR #{SAMPLE_PR.number}</text>
      </g>
    </svg>
  );
  return (
    <svg className="archive-closing-art" viewBox="0 0 650 520" aria-hidden="true">
      <defs>
        <pattern id="archive-cap-plaid" width="29" height="28" patternUnits="userSpaceOnUse" patternTransform="rotate(22)">
          <rect width="29" height="28" fill="#754658" />
          <path d="M0 5H29M4 0V28" stroke="#a3686e" strokeWidth="6" />
          <path d="M0 17H29M17 0V28" stroke="#472c49" strokeWidth="5" />
          <path d="M0 11H29M10 0V28" stroke="#c3847d" strokeWidth="1" />
        </pattern>
        <linearGradient id="archive-lens-glass" x2="1" y2="1">
          <stop stopColor="#fff1c1" stopOpacity=".42" />
          <stop offset=".72" stopColor="#fbb19b" stopOpacity=".07" />
          <stop offset="1" stopColor="#512745" stopOpacity=".33" />
        </linearGradient>
      </defs>
      <path d="M70 391L350 471L611 385L401 325Z" fill="#120d1b" opacity=".63" />
      <g transform="rotate(12 370 263)" stroke="#211528" strokeWidth="4" strokeLinejoin="round">
        <path d="M162 140H321L345 161H539V390H162Z" fill="#72485e" />
        <path d="M175 149H319L340 165H527V383" fill="none" stroke="#b47d87" strokeWidth="2" />
        <path d="M173 189H538V391H162Z" fill="#a66d75" />
        <path d="M179 378H520" stroke="#c88e8e" strokeWidth="2" />
      </g>
      <g transform="rotate(-12 285 286)" stroke="#231627" strokeWidth="4" strokeLinejoin="round">
        <path d="M83 194H203L231 219H477V414H83Z" fill="#9a615d" />
        <path d="M133 143H402L434 175V380H133Z" fill="#e8c6a3" />
        <path d="M402 142V176H433" fill="#c79988" />
        <path d="M159 184H253M159 199H319M159 224H411M159 250H401M159 276H365M159 302H403" stroke="#b68a88" strokeWidth="2" />
        <path d="M159 229H335V247H159Z" fill="#f4a37d" stroke="none" />
        <text x="164" y="243" fill="#54314a" stroke="none" fontSize="13" className="archive-svg-code">{`.${assignment} = profile.bio;`}</text>
        <path d="M76 293H487L461 415H97Z" fill="#d4a077" />
        <path d="M105 401H451" stroke="#a87566" strokeWidth="2" />
        <path d="M119 312H255V358H119Z" fill="#f1d5ac" stroke="#9b6964" strokeWidth="2" />
        <text x="137" y="341" fill="#633f4c" stroke="none" fontSize="16" letterSpacing="2" className="archive-svg-code">EVIDENCE</text>
      </g>
      <g transform="rotate(14 450 147)" stroke="#211528" strokeWidth="4" strokeLinejoin="round">
        <path d="M301 146Q324 78 385 66Q461 53 514 109L535 144Q452 176 301 146Z" fill="url(#archive-cap-plaid)" />
        <path d="M389 69Q368 83 364 112L366 153M446 73Q490 101 494 154" fill="none" stroke="#55304a" />
        <path d="M301 146Q406 158 531 138L546 153Q502 183 404 183Q333 179 294 161Z" fill="#56374f" />
        <path d="M299 157Q401 182 536 148" stroke="#956470" strokeWidth="2" strokeDasharray="4 5" fill="none" />
        <path d="M417 112l-8 5 8 5m6 4 6-16m6 2 8 5-8 5" stroke="#f2c398" strokeWidth="2.5" strokeLinecap="round" fill="none" />
      </g>
      <g className="archive-closing-lens" stroke="#211528" strokeWidth="4" strokeLinejoin="round">
        <path d="M426 317L530 416Q548 427 559 413Q566 405 553 391L451 292Z" fill="#8b535b" />
        <path d="M445 314L549 411" stroke="#db9b76" strokeWidth="5" strokeLinecap="round" />
        <path d="M455 309L432 333L420 319L443 295Z" fill="#d39a73" />
        <circle cx="391" cy="273" r="76" fill="none" stroke="#432841" strokeWidth="14" />
        <circle cx="391" cy="266" r="73" fill="url(#archive-lens-glass)" stroke="#231526" strokeWidth="13" />
        <circle cx="391" cy="266" r="71" fill="none" stroke="#cb8d6f" strokeWidth="8" />
        <circle cx="391" cy="266" r="64" fill="none" stroke="#ffca93" strokeWidth="2" />
        <path d="M350 247Q358 225 383 221M430 277l-4 8" fill="none" stroke="#ffebbb" strokeWidth="4" strokeLinecap="round" />
      </g>
    </svg>
  );
}
