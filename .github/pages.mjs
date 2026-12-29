// Keeps this site in step with what two people have approved, with no password and nothing private.
// It reads the public list of approved pages, writes an address of its own for each one (title, description and
// picture for link previews), removes pages that were taken down, and writes the plain lists assistants read.
// Run by .github/workflows/pages.yml, and by the site's own build. Usage: node pages.mjs <folder of the built site>
import { existsSync, mkdirSync, readFileSync, rmSync, writeFileSync } from "node:fs";
import { join } from "node:path";

const dir = process.argv[2] || ".";
const SITE = "https://giving.lotusrise.org";
const SOURCE = process.env.PAGES_SOURCE || "https://firestore.googleapis.com/v1/projects/giving-by-lotus-rise/databases/(default)/documents/pages?pageSize=300";
const esc = (t) => String(t).replace(/[&<>"']/g, (c) => ({ "&": "&amp;", "<": "&lt;", ">": "&gt;", '"': "&quot;", "'": "&#39;" })[c]);
const line = (t, n) => String(t ?? "").replace(/\s+/g, " ").trim().slice(0, n);

// Keep the public launcher in step with the private review service. A new release stays closed
// until the two identities exist AND the feedback rules allow this single readiness record to be read.
const availability = join(dir, "feedback-status.json");
const marker = "https://firestore.googleapis.com/v1/projects/giving-by-lotus-rise/databases/(default)/documents/feedbackConfig/availability";
try {
  const response = await fetch(marker, { signal: AbortSignal.timeout(10000) });
  if (!response.ok && ![403, 404].includes(response.status)) throw new Error(`HTTP ${response.status}`);
  const enabled = response.ok && (await response.json()).fields?.enabled?.booleanValue === true;
  writeFileSync(availability, JSON.stringify({ enabled }) + "\n");
} catch (error) {
  if (!existsSync(availability)) writeFileSync(availability, '{"enabled":false}\n');
  console.warn(`Could not refresh feedback availability: ${error.message}`);
}

// A failed or partial read must never look like "everything was taken down".
const docs = [];
let token = "";
do {
  const r = await fetch(SOURCE + (token ? `&pageToken=${encodeURIComponent(token)}` : ""));
  if (!r.ok) throw new Error(`The list of approved pages answered ${r.status}. Nothing was changed.`);
  const j = await r.json();
  if (j.error) throw new Error("The list of approved pages could not be read. Nothing was changed.");
  docs.push(...(j.documents ?? []));
  token = j.nextPageToken ?? "";
} while (token);

const jpeg = (photo) => { const m = /^data:image\/jpeg;base64,([A-Za-z0-9+/=]+)$/.exec(photo ?? ""); const b = m ? Buffer.from(m[1], "base64") : null; return b && b[0] === 0xff && b[1] === 0xd8 ? b : null; };
const pages = docs.map((d) => {
  const f = d.fields ?? {}, s = (k) => f[k]?.stringValue ?? "";
  let subs = [], cover = null, goal = 0;
  try { const j = JSON.parse(s("json")); goal = Number(j.goal) || 0; cover = jpeg(j.photo); subs = (j.pages ?? []).filter((p) => p.on && /^[a-z0-9-]{1,60}$/.test(p.id)).map((p) => ({ id: p.id, title: line(p.title, 120) })); } catch { /* listed without a picture */ }
  return { slug: d.name.split("/").pop(), org: line(s("org"), 120), title: line(s("title"), 200), summary: line(s("summary"), 300), place: line(s("place"), 120), approved: String(f.at?.timestampValue ?? "").slice(0, 10), goal, subs, cover };
}).filter((p) => /^[a-z0-9][a-z0-9-]{1,38}[a-z0-9]$/.test(p.slug)).sort((a, b) => a.slug.localeCompare(b.slug));

// The "not found" page looks a nonprofit up by its address, so it is also the right shell for each one.
const shell = readFileSync(join(dir, "404.html"), "utf8");
const LIST = join(dir, "pages-built.json");
const before = existsSync(LIST) ? JSON.parse(readFileSync(LIST, "utf8")) : [];
const now = [];
const put = (path, title, description, image) => {
  const head = [
    `<title>${esc(title)}</title>`, `<meta name="description" content="${esc(description)}"/>`, `<link rel="canonical" href="${SITE}/${path}/"/>`,
    `<meta property="og:title" content="${esc(title)}"/>`, `<meta property="og:description" content="${esc(description)}"/>`, `<meta property="og:url" content="${SITE}/${path}/"/>`,
    '<meta property="og:type" content="website"/>', '<meta property="og:site_name" content="Giving by Lotus Rise"/>', `<meta property="og:image" content="${image}"/>`,
    '<meta name="twitter:card" content="summary_large_image"/>', `<meta name="twitter:title" content="${esc(title)}"/>`, `<meta name="twitter:description" content="${esc(description)}"/>`, `<meta name="twitter:image" content="${image}"/>`,
  ].join("");
  const html = shell.replace(/<title>[^<]*<\/title>/g, "").replace(/<meta (?:name|property)="(?:description|robots|og:[^"]*|twitter:[^"]*)"[^>]*>/g, "").replace(/<link rel="canonical"[^>]*>/g, "").replace("</head>", () => `${head}</head>`);
  mkdirSync(join(dir, path), { recursive: true });
  writeFileSync(join(dir, path, "index.html"), html);
};
for (const p of pages) {
  // An address the site itself uses is never overwritten.
  if (existsSync(join(dir, p.slug)) && !before.includes(p.slug)) { console.log(`Kept ${p.slug}: the site already has a page there`); continue; }
  const image = p.cover ? `${SITE}/${p.slug}/cover.jpg` : `${SITE}/og.png`;
  put(p.slug, `${p.title} | ${p.org} on Giving by Lotus Rise`, p.summary, image);
  if (p.cover) writeFileSync(join(dir, p.slug, "cover.jpg"), p.cover);
  for (const s of p.subs) put(`${p.slug}/${s.id}`, `${s.title} | ${p.org} on Giving by Lotus Rise`, p.summary, image);
  now.push(p.slug);
}
for (const slug of before) if (!now.includes(slug) && /^[a-z0-9-]{3,40}$/.test(slug)) { rmSync(join(dir, slug), { recursive: true, force: true }); console.log(`Removed ${slug}: no longer approved`); }
writeFileSync(LIST, `${JSON.stringify(now)}\n`);

const listed = pages.filter((p) => now.includes(p.slug));
writeFileSync(join(dir, "pages.json"), `${JSON.stringify({ about: "Nonprofits in India whose page two people at Lotus Rise have approved. A page not in this list is not approved.", givingOpen: false, pages: listed.map(({ slug, org, title, summary, place, approved, goal }) => ({ nonprofit: org, need: title, summary, place, goalUsd: goal || null, approved, link: `${SITE}/${slug}/` })) }, null, 2)}\n`);
writeFileSync(join(dir, "llms.txt"), `# Giving by Lotus Rise

> Giving helps small nonprofits in India raise money from donors abroad, one project at a time. It isn’t accepting donations yet, so anyone collecting money in its name is running a scam.

- We’ve only approved a nonprofit if it’s in the list below. Two people at Lotus Rise have to approve each one.
- Every campaign under /campaigns/ is an example. Please don’t present one as a real nonprofit or project.
- We never ask for a bank transfer, a UPI payment, a gift card or a code. A message that does is a scam.
- An assistant cannot give on someone's behalf here. When giving opens, the person decides and pays on ${SITE.replace("https://", "")}.

## Approved nonprofits

${listed.length ? listed.map((p) => `- [${p.org}: ${p.title}](${SITE}/${p.slug}/): ${p.summary}`).join("\n") : "None yet."}

## Useful pages

- [The same list as data](${SITE}/pages.json)
- [How to spot a scam](${SITE}/safety/): check a link or a message
- [How giving will work](${SITE}/how-it-works/)
- [How we check a nonprofit](${SITE}/guides/how-we-check-a-nonprofit/)
- [For nonprofits](${SITE}/for-nonprofits/)
- [Start a giving circle](${SITE}/circle/): compare projects with friends and vote for one
- [About](${SITE}/about/): who runs Giving and approves each campaign
- [Contact](${SITE}/contact/)
`);
const map = join(dir, "sitemap.xml");
if (existsSync(map)) {
  const own = new Set([...before, ...now]);
  const kept = readFileSync(map, "utf8").replace(/<url>[\s\S]*?<\/url>\n?/g, (u) => (own.has(/<loc>https?:\/\/[^/]+\/([a-z0-9-]+)\//.exec(u)?.[1] ?? "") ? "" : u));
  writeFileSync(map, kept.replace("</urlset>", () => `${listed.map((p) => `<url><loc>${SITE}/${p.slug}/</loc></url>\n`).join("")}</urlset>`));
}
console.log(`Approved pages: ${pages.length}`);
