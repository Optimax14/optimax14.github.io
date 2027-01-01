import { describe, expect, it } from "vitest";
import { existsSync, readFileSync } from "node:fs";
import { resolve } from "node:path";
import {
  PublicationStatus,
  research,
  software,
  threads,
} from "../client/src/data/research";
import { pages, legacyPaths, pageMetadata } from "../client/src/data/pages";
import { eliminate } from "../client/src/lib/plates/elimination";

describe("Research content integrity", () => {
  it("has unique slugs, Itay exactly once, https links and real media", () => {
    expect(new Set(research.map(r => r.slug)).size).toBe(research.length);
    for (const record of research) {
      expect(record.authors.filter(a => a.name === "Itay Kadosh")).toHaveLength(1);
      expect(new Set(record.authors.map(a => a.name)).size).toBe(record.authors.length);
      expect(Object.values(PublicationStatus)).toContain(record.status);
      expect(threads.map(t => t.id)).toContain(record.thread);
      for (const link of record.links)
        if (link.href.startsWith("/papers/"))
          expect(readFileSync("client/public" + link.href).subarray(0, 5).toString()).toBe("%PDF-");
        else expect(new URL(link.href).protocol).toBe("https:");
      if (record.media)
        expect(existsSync(resolve("client/public", record.media.src))).toBe(true);
    }
  });
  it("matches the CV's nine papers and statuses", () => {
    expect(research).toHaveLength(9);
    expect(research.filter(r => r.status === PublicationStatus.Accepted).map(r => r.slug)).toEqual([
      "pathpack",
      "autox-semmap",
    ]);
    expect(research.find(r => r.slug === "rpx")!.status).toBe(PublicationStatus.Preprint);
    expect(research.find(r => r.slug === "minimum-degree")!.status).toBe(PublicationStatus.Preprint);
    // nothing unreleased gets a paper link
    for (const r of research.filter(
      r => r.status === PublicationStatus.UnderReview || r.status === PublicationStatus.InPreparation
    ))
      expect(r.links.some(l => l.label === "Paper")).toBe(false);
  });
  it("keeps the RPX equal-contribution marks", () => {
    const r = research.find(r => r.slug === "rpx")!;
    expect(r.authors).toHaveLength(9);
    expect(r.authors.filter(a => a.equal).map(a => a.name)).toEqual([
      "Jishnu Jaykumar P",
      "Itay Kadosh",
      "Narendhiran Vijayakumar",
    ]);
  });
  it("publishes no link for unreleased software", () => {
    expect(software.find(s => s.slug === "emendo")!.links).toHaveLength(0);
  });
});

describe("Elimination playground", () => {
  it("computes the known fill ordering ranking on an 8×8 grid", () => {
    const fill = (o: Parameters<typeof eliminate>[1]) => eliminate(8, o).totalFill;
    expect(fill("minimum-degree")).toBeLessThan(fill("natural"));
    expect(fill("nested-dissection")).toBeLessThan(fill("natural"));
    expect(fill("random")).toBeGreaterThan(fill("minimum-degree"));
    const e = eliminate(8, "natural");
    expect(new Set(e.order).size).toBe(64);
  });
});

describe("GitHub Pages build output", () => {
  it("serves each route as useful HTML with unique metadata and intact local URLs", () => {
    for (const route of [...Object.keys(pages), ...legacyPaths]) {
      const meta = pageMetadata(route);
      const html = readFileSync(resolve("dist/public", "." + route, "index.html"), "utf8");
      expect(html).toContain('<main id="main"');
      expect(html).toContain(meta.title.replace(/&/g, "&amp;"));
      expect(html).toContain("https://optimax14.github.io" + route);
      for (const match of html.matchAll(/(?:href|src|data)="(\/[^"#?]*)/g)) {
        const path = match[1];
        const local = resolve("dist/public", "." + path);
        expect(existsSync(local) || existsSync(resolve(local, "index.html")), path).toBe(true);
      }
    }
  });
  it("ships the current CV and offers it from the home page", () => {
    const pdf = readFileSync("dist/public/cv.pdf");
    expect(pdf.subarray(0, 5).toString()).toBe("%PDF-");
    expect(readFileSync("dist/public/cv/index.html", "utf8")).toContain("December 2026");
    expect(readFileSync("dist/public/index.html", "utf8")).toMatch(/href="\/cv\.pdf"/);
  });
  it("includes a sitemap, crawler policy, fallback and social preview", () => {
    for (const file of ["sitemap.xml", "robots.txt", "404.html", "social-preview.png"])
      expect(existsSync("dist/public/" + file)).toBe(true);
  });
});
