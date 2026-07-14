import { writePageTool } from '../lib/tools/write-page.js';
import { fetchUrlTool } from '../lib/tools/fetch-url.js';
import { consolidateTool } from '../lib/tools/consolidate.js';
import { readFile } from 'fs/promises';
import { fileURLToPath } from 'url';
import path from 'path';
import { revisePageTool } from '../lib/tools/revise-page.js';
import { runReview } from '../lib/review.js';
import { ChatAnthropic } from '@langchain/anthropic';
import { readKnowledge, readTemplateSpec } from '../lib/tools/load-knowledge.js';
import { buildReadableFromFields, buildReadableFromKeys, checkContract } from '../lib/tools/write-page.js';

const __filename = fileURLToPath(import.meta.url);
const __dirname = path.dirname(__filename);
const SOURCES_DIR = path.resolve(__dirname, '..', 'knowledge', 'bronnen');

export const config = { maxDuration: 300 };

function checkAuth(req, res) {
  const key = process.env.AGENT_API_KEY;
  if (!key) return true;
  const token = (req.headers['authorization'] || '').replace('Bearer ', '');
  if (token !== key) { res.status(401).json({ error: 'Unauthorized' }); return false; }
  return true;
}

// Eén bron laden: "local:<bestandsnaam>" leest uit knowledge/bronnen/ (offline of
// goedgekeurd bronmateriaal, bijv. content die nog niet online staat), al het andere
// wordt via HTTP gefetcht. Zonder extensie wordt .md aangenomen.
async function loadSource(u) {
  if (u.startsWith('local:')) {
    const slug = u.slice(6).replace(/[^a-z0-9._-]/gi, '');
    const file = /\.[a-z0-9]+$/i.test(slug) ? slug : slug + '.md';
    const content = await readFile(path.join(SOURCES_DIR, file), 'utf8');
    return { u, r: { success: true, title: slug, content } };
  }
  return { u, r: JSON.parse(await fetchUrlTool.func({ url: u })) };
}

// Bronpagina's ophalen + consolideren tot één werkbare brief.
// Retourneert { brief, failed, consolidateFailed }.
// Geen sources → brief blijft zoals hij is.
// 1 source  → bronpagina als context aan brief toegevoegd.
// 2+ sources → consolidate_sources samenvatting + brief als aanvulling.
//             Bij consolidate-fout: fallback op simpele concatenatie (verlies geen content).
async function prepareBrief({ brief, sources, pageType, url }) {
  if (!sources || !sources.length) return { brief: brief || "", failed: [], consolidateFailed: false };
  // Parallelle source-fetches — voorkomt dat N sources × 10s sequentieel cumuleren.
  // Promise.allSettled zodat één faal-URL de andere niet meesleurt.
  const results = await Promise.allSettled(sources.map(u => loadSource(u)));
  const fetched = [];
  const failed = [];
  results.forEach((res, i) => {
    const u = sources[i];
    if (res.status === 'fulfilled' && res.value.r.success) {
      fetched.push({ url: u, title: res.value.r.title || "", content: res.value.r.content || "" });
    } else {
      failed.push(u);
    }
  });
  if (fetched.length === 0) return { brief: brief || "", failed, consolidateFailed: false };
  if (fetched.length === 1) {
    return { brief: "Bronpagina:\n" + fetched[0].content + (brief ? "\n\nAanvullende opdracht:\n" + brief : ""), failed, consolidateFailed: false };
  }
  // 2+ gefetcht → probeer consolideren
  let consolidateFailed = false;
  try {
    const c = JSON.parse(await consolidateTool.func({ sources: fetched, topic: pageType + " over " + url }));
    if (c.success) return { brief: c.brief + (brief ? "\n\nAanvullende opdracht:\n" + brief : ""), failed, consolidateFailed: false };
    consolidateFailed = true;
  } catch (_) { consolidateFailed = true; }
  // Fallback: concateneer ruwe content zodat de writer iets heeft om mee te werken.
  const concatenated = fetched.map(f => "## " + (f.title || f.url) + "\n" + f.content).join("\n\n---\n\n");
  return { brief: "Bronpagina's (consolidatie mislukt — ruwe inhoud):\n\n" + concatenated + (brief ? "\n\nAanvullende opdracht:\n" + brief : ""), failed, consolidateFailed };
}

// write_page direct aanroepen (niet via agent.invoke). Voorkomt schema-mismatches:
// LangChain liet de LLM tool-args invullen op basis van natuurlijke taal,
// waarbij verplichte velden incidenteel ontbraken. Direct aanroepen passeert
// alle gestructureerde velden 1-op-1.
async function callWritePage({ brief, pageType, url, keywords, templateCode, style, deadline }) {
  const styledBrief = (brief || "") + (style ? "\n\nStijl: " + style : "");
  const out = JSON.parse(await writePageTool.func({
    brief: styledBrief, pageType, url, keywords: keywords || "", templateCode: templateCode || null, deadline: deadline || null
  }));
  if (!out.success) throw new Error(out.error || "write_page faalde");
  return out.page;
}

function collectFeedback(reports) {
  const flags = [];
  Object.entries(reports || {}).forEach(([role, rep]) => (rep.flags || []).forEach(f => {
    if (f.severity === "blocker" || f.severity === "revise") flags.push("[" + role + "] " + f.issue + (f.suggestion ? " — " + f.suggestion : ""));
  }));
  return flags.join("\n") || "Verwerk de aandachtspunten uit de review.";
}

async function reviseFromFeedback({ page, reports, templateCode, url, pageType, keywords, style }) {
  const feedback = collectFeedback(reports);
  if (page && page.is_component_contract && page.fields) {
    const spec = await readTemplateSpec(templateCode);
    const { brand, seo, knowledge } = await readKnowledge();
    const model = new ChatAnthropic({ apiKey: process.env.Claude ?? process.env.ANTHROPIC_API_KEY, model: 'claude-sonnet-4-6', maxTokens: 4096, temperature: null, topP: 1 });
    const limieten = ((spec && spec.velden) || []).map(v => "- " + v.veld + (v.max ? " [max " + v.max + "]" : "")).join("\n");
    const sys = brand + "\n\n---\n\n" + seo + "\n\n---\n\n" + knowledge + "\n\nJe verbetert bestaande componentvelden op basis van review-feedback. Behoud elk veld dat niet geflagd is exact. Respecteer de limieten strikt. Geen em-dashes, geen nieuwe informatie verzinnen.";
    const usr = "HUIDIGE VELDEN (JSON):\n" + JSON.stringify(page.fields, null, 1) + "\n\nREVIEW-FEEDBACK:\n" + feedback + "\n\nLIMIETEN PER VELD:\n" + limieten + "\n\nGeef ALLEEN een JSON-object terug met UITSLUITEND de te wijzigen sleutels: {\"<sleutel>\":\"<nieuwe tekst>\"}. Wijzig geen andere velden en voeg geen sleutels toe.";
    let patch = {};
    try {
      const resp = await model.invoke([{ role: 'system', content: sys }, { role: 'user', content: usr }]);
      const raw = typeof resp.content === 'string' ? resp.content : (resp.content[0]?.text || '');
      const m = raw.match(/{[\s\S]*}/);
      if (m) patch = JSON.parse(m[0]) || {};
    } catch (_) { /* geen geldige patch → velden blijven ongewijzigd */ }
    const fields = { ...page.fields };
    let changed = 0;
    for (const k of Object.keys(patch)) if (k in fields && typeof patch[k] === 'string' && patch[k].trim()) { fields[k] = patch[k].trim(); changed++; }
    const content = spec ? buildReadableFromFields(fields, spec) : buildReadableFromKeys(fields);
    const contract = spec ? checkContract(fields, spec) : null;
    return { ...page, fields, content, ...(contract ? { contract } : {}), revised_from_feedback: true, revised_fields: changed };
  }
  // Proza-pagina: bestaande content-revise.
  const reviseRaw = await revisePageTool.func({ pageType, url, keywords: keywords + (style ? ", stijl=" + style : ""), v1Content: page.content || "", criticFeedback: feedback, allowedNewUrls: [] });
  const out = JSON.parse(reviseRaw);
  if (!out.success) throw new Error(out.error || "revise faalde");
  return { ...out.page, revised_from_feedback: true };
}

export default async function handler(req, res) {
  if (req.method !== 'POST') return res.status(405).json({ error: 'Method not allowed' });
  if (!checkAuth(req, res)) return;

  const {
    url, pageType = "dienstpagina", keywords = "",
    brief = "", sources = [], style = "feitelijk",
    templateCode = null,
    mode = "full", page: inPage = null, reports: inReports = null,
  } = req.body || {};
  // mode: "generate" (alleen schrijven), "review" (alleen critics), "revise"
  //       (feedback verwerken), of "full" (legacy: alles in één call). De frontend
  //       gebruikt de losse stappen; "full" blijft voor backward compat.
  // Invoerlimieten — voorkomt onverwacht grote Claude-calls en kostenoverschrijding.
  const safeBrief    = String(brief    || "").slice(0, 8000);
  const safeKeywords = String(keywords || "").slice(0, 500);
  const safeSources  = Array.isArray(sources) ? sources.slice(0, 5) : [];

  // Tijdsbudget-bewaking — de functie mag nooit in een platform-timeout (504) lopen.
  // Budget: AGENT_TIME_BUDGET_MS (env, in ms) of 270s (30s marge onder maxDuration 300).
  // Draait de agent op een plan met een lager plafond (bv. 60s), zet dan
  // AGENT_TIME_BUDGET_MS=50000: optionele stappen worden dan overgeslagen mét melding.
  const deadline = Date.now() + (Number(process.env.AGENT_TIME_BUDGET_MS) || 270000);
  const timeLeft = () => deadline - Date.now();

  try {
    // ── mode=review: alleen de critics draaien op een al gegenereerde pagina ──
    if (mode === "review") {
      const content = inPage && inPage.content ? inPage.content : String(brief || "");
      const review = await runReview({ content, brief: { url, pageType, keywords: safeKeywords, brief: safeBrief, style } });
      return res.status(200).json({ success: true, verdict: review.verdict, reports: review.reports, summary: review.summary });
    }

    // ── mode=revise: feedback verwerken. Component-pagina → fields-native ──
    if (mode === "revise") {
      if (!inPage) return res.status(400).json({ success: false, error: "revise vereist page in de body" });
      const revisedPage = await reviseFromFeedback({ page: inPage, reports: inReports, templateCode, url, pageType, keywords: safeKeywords, style });
      return res.status(200).json({ success: true, content: revisedPage.content || "", page: revisedPage });
    }

    // 1. Brief verrijken (sources fetch + consolidate)
    const { brief: enrichedBrief, failed: sourcesFailed, consolidateFailed } = await prepareBrief({ brief: safeBrief, sources: safeSources, pageType, url });

    // 2. Writer → v1 (krijgt de deadline mee: FAQ en contract-herstel schalen af bij tijdnood)
    const pageV1 = await callWritePage({ brief: enrichedBrief, pageType, url, keywords, templateCode, style, deadline });
    const contentV1 = pageV1.content || "";

    // ── mode=generate: alleen schrijven + contract-check, geen review/revise. ──
    // De frontend haalt review en revise daarna als losse stappen op.
    if (mode === "generate") {
      const genWarnings = [];
      if (sourcesFailed.length) genWarnings.push("Niet bereikbare bronpagina's: " + sourcesFailed.join(", "));
      if (consolidateFailed) genWarnings.push("Consolidatie mislukt — ruwe inhoud gebruikt.");
      return res.status(200).json({ success: true, content: contentV1, page: pageV1, style, ...(genWarnings.length ? { warnings: genWarnings } : {}), ...(sourcesFailed.length ? { sourceWarnings: sourcesFailed } : {}) });
    }

    // 3. Review (graceful: als review-pipeline faalt of het tijdsbudget op is, lever v1 + warning)
    let review = null;
    let reviewWarning = null;
    if (timeLeft() < 60000) {
      reviewWarning = "Review overgeslagen: tijdsbudget bijna op (" + Math.round(timeLeft() / 1000) + "s over). Pagina geleverd zonder automatische review.";
    } else {
      try {
        review = await runReview({ content: contentV1, brief: { url, pageType, keywords: safeKeywords, brief: safeBrief, style } });
      } catch (reviewErr) {
        reviewWarning = "Review-pipeline tijdelijk niet beschikbaar — pagina geleverd zonder automatische review: " + reviewErr.message;
      }
    }

    let finalPage = pageV1;
    let finalContent = contentV1;
    let revised = false;
    let reviseWarning = null;
    let urlHallucinationWarning = null;

    // Component-contract? Dan is het fields-object de bron van waarheid. De proza-
    // revise-tool kent geen fields en zou ze bij het herschrijven weggooien — daarom
    // NOOIT auto-reviseren op component-pagina's. De critics draaien wel (informatief:
    // de brand/legal/strategy-flags blijven zichtbaar), maar de gebruiker verwerkt ze
    // handmatig per veld. Zo blijven fields en review consistent.
    const isComponentPage = !!(pageV1 && pageV1.is_component_contract);

    // 4. Auto-revise bij oranje OF rood (max 1x) — ALLEEN voor proza-pagina's.
    const shouldRevise = !isComponentPage && review && (review.verdict === "orange" || review.verdict === "red");
    if (isComponentPage && review && (review.verdict === "orange" || review.verdict === "red")) {
      reviseWarning = "Component-pagina: de review-punten zijn informatief en NIET automatisch verwerkt (de velden blijven exact zoals gegenereerd). Loop de flags per veld na en pas handmatig aan waar nodig.";
    }
    if (shouldRevise && timeLeft() < 60000) {
      reviseWarning = "Automatische revisie overgeslagen: tijdsbudget bijna op (" + Math.round(timeLeft() / 1000) + "s over). Controleer de review-punten handmatig.";
    } else if (shouldRevise) {
      try {
        // Verzamel alle blocker + revise flags per critic.
        const allFlags = [];
        Object.entries(review.reports || {}).forEach(([role, rep]) => {
          (rep.flags || []).forEach(f => {
            if (f.severity === "blocker" || f.severity === "revise") {
              allFlags.push({ role, severity: f.severity, issue: f.issue, suggestion: f.suggestion || "" });
            }
          });
        });
        const flagsList = allFlags.map((f, i) =>
          (i + 1) + ". [" + f.role.toUpperCase() + " · " + f.severity + "] " + f.issue + (f.suggestion ? "\n   Suggestie: " + f.suggestion : "")
        ).join("\n");
        const criticFeedback = review.revisionPrompt
          ? review.revisionPrompt + "\n\nDETAILS PER PUNT:\n" + flagsList
          : flagsList || "Verwerk alle aandachtspunten uit de critic-rapporten.";

        // Extracteer URL-suggesties uit critic-flags — V2 mag deze introduceren.
        const allowedNewUrls = [];
        const urlRe = /https?:\/\/[^\s)\]"']+|\/[a-z0-9][a-z0-9\/-]*/gi;
        allFlags.forEach(f => {
          const text = (f.issue || "") + " " + (f.suggestion || "");
          const matches = text.match(urlRe);
          if (matches) matches.forEach(u => allowedNewUrls.push(u));
        });

        // Roep revisePageTool aan — alleen V1-tekst + critic-feedback nodig.
        const reviseStyledKeywords = safeKeywords + (style ? ", stijl=" + style : "");
        const reviseRaw = await revisePageTool.func({
          pageType, url,
          keywords: reviseStyledKeywords,
          v1Content: contentV1,
          criticFeedback,
          allowedNewUrls,
        });
        const reviseOut = JSON.parse(reviseRaw);
        if (!reviseOut.success) throw new Error(reviseOut.error || "revise_page faalde");
        finalPage = reviseOut.page;
        finalContent = reviseOut.page.content || "";
        revised = true;
        if (reviseOut.warnings && reviseOut.warnings.length) {
          urlHallucinationWarning = reviseOut.warnings.join(" | ");
        }
      } catch (reviseErr) {
        reviseWarning = "Automatische revisie mislukt — eerste versie geleverd: " + reviseErr.message;
      }
    }

    // 5. Re-review alleen bij ROOD verdict — daar zaten blockers die mogelijk nog open staan.
    //    Bij oranje is V2 doorgaans voldoende; we besparen ~10-20s door post-review over te slaan.
    //    De UI gebruikt V1-flags als basis en toont V2-state via diff (initialReports vs reports).
    let postReview = null;
    if (revised && review.verdict === "red" && timeLeft() > 45000) {
      try {
        postReview = await runReview({ content: finalContent, brief: { url, pageType, keywords: safeKeywords, brief: safeBrief, style } });
      } catch (postErr) {
        // Niet kritisch — V1-review blijft beschikbaar voor de UI.
      }
    }

    // Geaggregeerde warnings — alle silent failures expliciet maken voor de gebruiker.
    const warnings = [];
    if (sourcesFailed.length) warnings.push("Niet bereikbare bronpagina's (403/timeout/DNS): " + sourcesFailed.join(", "));
    if (consolidateFailed)    warnings.push("Consolidatie van bronpagina's mislukt — ruwe inhoud is gebruikt in plaats van AI-samenvatting.");
    if (reviewWarning)        warnings.push(reviewWarning);
    if (reviseWarning)        warnings.push(reviseWarning);
    if (urlHallucinationWarning) warnings.push(urlHallucinationWarning);

    // Effective verdict = de review die hoort bij de finale tekst (V2 indien herzien, anders V1).
    const effective = postReview || review;

    return res.status(200).json({
      success: true,
      content: finalContent,
      page: finalPage,
      ...(effective ? { verdict: effective.verdict, reports: effective.reports, summary: effective.summary, revised } : {}),
      ...(review && postReview ? { initialReports: review.reports, initialVerdict: review.verdict } : {}),
      style,
      ...(warnings.length ? { warnings } : {}),
      // Legacy compat — frontend kan beide lezen.
      ...(reviewWarning ? { reviewWarning } : {}),
      ...(sourcesFailed.length ? { sourceWarnings: sourcesFailed } : {}),
    });
  } catch (err) {
    return res.status(500).json({ success: false, error: err.message });
  }
}