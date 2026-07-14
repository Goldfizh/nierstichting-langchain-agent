import { writePageTool } from './lib/tools/write-page.js';
import { fetchUrlTool } from './lib/tools/fetch-url.js';
import { consolidateTool } from './lib/tools/consolidate.js';
import { revisePageTool } from './lib/tools/revise-page.js';
import { runReview } from './lib/review.js';

// Gebruik: node profile-agent.mjs <url> [pageType] [keywords] [templateCode] [style]
const [,, url, pageTypeArg, keywordsArg, templateCodeArg, styleArg] = process.argv;
if (!url) {
  console.error('Gebruik: node profile-agent.mjs <url> [pageType] [keywords] [templateCode] [style]');
  process.exit(1);
}
const pageType = pageTypeArg || 'dienstpagina';
const keywords = keywordsArg || '';
const templateCode = templateCodeArg || null;
const style = styleArg || 'feitelijk';
const brief = '';
const sources = [];

const now = () => Number(process.hrtime.bigint() / 1000000n);
const timings = [];

async function prepareBrief({ brief, sources, pageType, url }) {
  const start = now();
  if (!sources || !sources.length) {
    timings.push({ step: 'prepareBrief', durationMs: now() - start });
    return { brief: brief || '', failed: [], consolidateFailed: false };
  }
  const results = await Promise.allSettled(sources.map(u => fetchUrlTool.func({ url: u }).then(r => ({ u, r: JSON.parse(r) }))));
  const fetched = [];
  const failed = [];
  results.forEach((res, i) => {
    const u = sources[i];
    if (res.status === 'fulfilled' && res.value.r.success) {
      fetched.push({ url: u, title: res.value.r.title || '', content: res.value.r.content || '' });
    } else {
      failed.push(u);
    }
  });
  if (fetched.length === 0) {
    timings.push({ step: 'prepareBrief', durationMs: now() - start });
    return { brief: brief || '', failed, consolidateFailed: false };
  }
  if (fetched.length === 1) {
    timings.push({ step: 'prepareBrief', durationMs: now() - start });
    return { brief: 'Bronpagina:\n' + fetched[0].content + (brief ? '\n\nAanvullende opdracht:\n' + brief : ''), failed, consolidateFailed: false };
  }
  let consolidateFailed = false;
  try {
    const c = JSON.parse(await consolidateTool.func({ sources: fetched, topic: pageType + ' over ' + url }));
    timings.push({ step: 'prepareBrief', durationMs: now() - start });
    if (c.success) return { brief: c.brief + (brief ? '\n\nAanvullende opdracht:\n' + brief : ''), failed, consolidateFailed: false };
    consolidateFailed = true;
  } catch (_) { consolidateFailed = true; }
  const concatenated = fetched.map(f => '## ' + (f.title || f.url) + '\n' + f.content).join('\n\n---\n\n');
  timings.push({ step: 'prepareBrief', durationMs: now() - start });
  return { brief: 'Bronpagina\'s (consolidatie mislukt — ruwe inhoud):\n\n' + concatenated + (brief ? '\n\nAanvullende opdracht:\n' + brief : ''), failed, consolidateFailed };
}

async function callWritePage({ brief, pageType, url, keywords, templateCode, style }) {
  const start = now();
  const styledBrief = (brief || '') + (style ? '\n\nStijl: ' + style : '');
  const out = JSON.parse(await writePageTool.func({ brief: styledBrief, pageType, url, keywords: keywords || '', templateCode: templateCode || null }));
  timings.push({ step: 'writePage', durationMs: now() - start });
  if (!out.success) throw new Error(out.error || 'write_page faalde');
  return out.page;
}

async function runTest() {
  const overallStart = now();
  try {
    const briefResult = await prepareBrief({ brief, sources, pageType, url });
    timings.push({ step: 'briefLength', detail: briefResult.brief.length });
    const pageV1 = await callWritePage({ brief: briefResult.brief, pageType, url, keywords, templateCode, style });
    const contentV1 = pageV1.content || '';
    const startReview = now();
    const review = await runReview({ content: contentV1, brief: { url, pageType, keywords, brief, style } });
    timings.push({ step: 'runReview', durationMs: now() - startReview });
    let reviseResult = null;
    if (review && (review.verdict === 'orange' || review.verdict === 'red')) {
      const startRevise = now();
      const allFlags = [];
      Object.entries(review.reports || {}).forEach(([role, rep]) => {
        (rep.flags || []).forEach(f => {
          if (f.severity === 'blocker' || f.severity === 'revise') {
            allFlags.push({ role, severity: f.severity, issue: f.issue, suggestion: f.suggestion || '' });
          }
        });
      });
      const flagsList = allFlags.map((f, i) => (i + 1) + '. [' + f.role.toUpperCase() + ' · ' + f.severity + '] ' + f.issue + (f.suggestion ? '\n   Suggestie: ' + f.suggestion : '')).join('\n');
      const criticFeedback = review.revisionPrompt ? review.revisionPrompt + '\n\nDETAILS PER PUNT:\n' + flagsList : flagsList || 'Verwerk alle aandachtspunten uit de critic-rapporten.';
      const reviseRaw = await revisePageTool.func({ pageType, url, keywords: keywords + (style ? ', stijl=' + style : ''), v1Content: contentV1, criticFeedback, allowedNewUrls: [] });
      const reviseOut = JSON.parse(reviseRaw);
      timings.push({ step: 'revisePage', durationMs: now() - startRevise });
      if (!reviseOut.success) throw new Error(reviseOut.error || 'revise_page faalde');
      reviseResult = reviseOut.page;
    }
    const overallDuration = now() - overallStart;
    console.log(JSON.stringify({ url, timings, overallDuration, review: review?.verdict, revised: !!reviseResult, pageV1: { title: pageV1.title, slug: pageV1.slug, contentLength: contentV1.length }, revisePage: reviseResult ? { contentLength: reviseResult.content.length } : null }, null, 2));
    if (reviseResult) {
      console.log('\n=== Revised page excerpt ===\n');
      console.log(reviseResult.content.slice(0, 1200));
    } else {
      console.log('\n=== Page excerpt ===\n');
      console.log(contentV1.slice(0, 1200));
    }
  } catch (err) {
    const overallDuration = now() - overallStart;
    console.error(JSON.stringify({ url, timings, overallDuration, error: err.message }, null, 2));
    process.exit(1);
  }
}

runTest();