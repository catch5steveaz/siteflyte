import { Building2, CalendarDays, Eye, Layers, MapPin, Settings2 } from "lucide-react";
import { useState } from "react";
import { shortDay, viewsText } from "@/client/lib/projects";

export type Project = {
  code: string;
  name: string;
  client: string | null;
  place: string;
  flights: number;
  latest: string | null;
  /** The latest flight's picture, or null while there is none. */
  thumb: string | null;
  closedAt: string | null;
  /** Visits from share links, and the last day with one. */
  views: number;
  lastViewed: string | null;
  manage: boolean;
};

/** Every project as a card: its latest flight from above, its company, and what is in it. */
export function ProjectCards({ projects }: { projects: Project[] }) {
  return (
    <ul className="project-cards">
      {projects.map((p) => (
        <ProjectCard key={p.code} p={p} />
      ))}
    </ul>
  );
}

function ProjectCard({ p }: { p: Project }) {
  const [broken, setBroken] = useState(false);
  const manage = `/manage/${p.code.toLowerCase()}`;
  // With no flight there is no map yet: the card leads to where the first one is uploaded.
  const open = p.flights > 0 || !p.manage ? `/sites/${p.code.toLowerCase()}` : manage;
  return (
    <li className="project-card">
      <div className="project-photo">
        {p.thumb && !broken ? (
          <img src={p.thumb} alt="" loading="lazy" onError={() => setBroken(true)} />
        ) : (
          <Contours />
        )}
        {p.client && (
          <span className="project-company" title={p.client}>
            <Building2 aria-hidden />
            <span>{p.client}</span>
          </span>
        )}
        {p.closedAt && <span className="project-closed">Closed</span>}
      </div>
      <div className="project-body">
        <h2>
          {/* Stretched over the whole card (app.css). */}
          <a href={open}>{p.name}</a>
        </h2>
        <p>
          <CalendarDays aria-hidden />
          <span>{p.latest ? shortDay(p.latest) : "No flights yet"}</span>
          {p.place && (
            <>
              <MapPin aria-hidden />
              <span className="project-place" title={p.place}>
                {p.place}
              </span>
            </>
          )}
        </p>
        <div className="project-foot">
          <span title={`${p.flights} ${p.flights === 1 ? "flight" : "flights"}`}>
            <Layers aria-hidden />
            {p.flights} {p.flights === 1 ? "flight" : "flights"}
          </span>
          <span title={viewsText(p.views, p.lastViewed)}>
            <Eye aria-hidden />
            {p.views.toLocaleString("en-US")} {p.views === 1 ? "view" : "views"}
          </span>
          {p.manage && (
            <a className="project-manage" href={manage} aria-label={`Manage ${p.name}`}>
              <Settings2 aria-hidden />
              Manage
            </a>
          )}
        </div>
      </div>
    </li>
  );
}

/** Contour lines, for a project with no picture yet. */
function Contours() {
  return (
    <svg className="project-contours" viewBox="0 0 320 160" preserveAspectRatio="xMidYMid slice" aria-hidden>
      {[0, 1, 2, 3, 4, 5, 6].map((i) => (
        <path
          key={i}
          d={`M${-20 + i * 6} ${150 - i * 17} C ${50 + i * 5} ${100 - i * 15}, ${92 + i * 4} ${172 - i * 21}, ${150 + i * 3} ${128 - i * 16} S ${236 - i * 4} ${52 + i * 5}, ${345 - i * 5} ${96 - i * 17}`}
        />
      ))}
      {[10, 20, 31, 43].map((r) => (
        <ellipse key={r} cx="236" cy="122" rx={r * 1.5} ry={r * 0.75} transform="rotate(-14 236 122)" />
      ))}
    </svg>
  );
}
