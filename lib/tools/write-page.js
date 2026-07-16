/**
 * TOOL: write_page
 * Databron: knowledge/-map (brand, seo, templates, knowledge)
 * Gebruik wanneer: je een nieuwe productieklare webpagina moet schrijven
 * Gebruik NIET voor: informatie ophalen of output valideren
 * Input: { brief, pageType, url, keywords }
 * Succes: { success: true, page: { meta_title, meta_description, slug, content } }
 * Fout:   { success: false, error }
 */
import { tool } from '@langchain/core/tools';
import { z } from 'zod';
import { ChatAnthropic } from '@langchain/anthropic';
import { readKnowledge, readTemplate, readBriefing, readTemplateSpec } from './load-knowledge.js';

const model = new ChatAnthropic({ apiKey: process.env.Claude ?? process.env.ANTHROPIC_API_KEY, model: 'claude-sonnet-4-6', maxTokens: 8192, temperature: null, topP: 1 });

// ── Contract-verificatie ────────────────────────────────────────────────
// Toetst gegenereerde velden programmatisch aan templates/Tnn.json:
// aanwezigheid, woord- én tekenlimieten, en velden buiten het contract.
// Limiet-notaties: "60 tekens" (alleen tekens — aanbevolen), "~8 (60 tekens)"
// (woorden als sturing + tekens als harde grens), "10" (alleen woorden),
// "5/25" (duo: eerste getal telt).
function parseMaxSpec(max) {
  const s = String(max || '');
  const tekens = (s.match(/(\d+)\s*(?:tekens|t\.)/) || [])[1];
  const kaal = s.replace(/\(.*?\)/g, '');
  const woorden = /\d+\s*(?:tekens|t\.)/.test(kaal) ? null : (kaal.match(/^\s*~?(\d+)/) || [])[1];
  return { woorden: woorden ? parseInt(woorden, 10) : null, tekens: tekens ? parseInt(tekens, 10) : null };
}

function checkContract(fields, spec) {
  const bare = k => k.replace(/\[\d+\]$/, '');
  const keys = Object.keys(fields || {});
  const velden = [];
  for (const sv of (spec.velden || [])) {
    const matches = keys.filter(k => bare(k) === sv.veld);
    const lim = parseMaxSpec(sv.max);
    if (!matches.length) {
      velden.push({ veld: sv.veld, type: sv.type, max: sv.max, status: sv.verplicht ? 'ontbreekt' : 'leeg_optioneel' });
      continue;
    }
    for (const k of matches) {
      const val = String(fields[k] == null ? '' : fields[k]);
      const woorden = val.trim() ? val.trim().split(/\s+/).length : 0;
      let status = 'ok';
      if (!val.trim()) status = sv.verplicht ? 'ontbreekt' : 'leeg_optioneel';
      else if (lim.tekens && val.length > lim.tekens) status = 'te_lang';
      else if (lim.woorden && woorden > lim.woorden) status = 'te_lang';
      velden.push({ veld: k, type: sv.type, max: sv.max, woorden, tekens: val.length, verplicht: sv.verplicht, status });
    }
  }
  const specSet = new Set((spec.velden || []).map(v => v.veld));
  for (const k of keys) if (!specSet.has(bare(k))) velden.push({ veld: k, status: 'buiten_contract' });
  const issues = velden.filter(v => ['te_lang', 'ontbreekt', 'buiten_contract'].indexOf(v.status) >= 0).length;
  return { template: spec.code, velden, issues, ok: velden.filter(v => v.status === 'ok').length };
}

// Bouwt een leesbare markdown-preview uit de gegenereerde velden, in de
// volgorde en groepering van het contract. Deterministisch — geen model —
// zodat de review-weergave een echte pagina toont i.p.v. een JSON-dump.
function buildReadableFromFields(fields, spec) {
  const bare = k => k.replace(/\[\d+\]$/, '');
  // Kop-detectie: type met "kop"/"title"/"vraag" (maar niet "sub") telt, en op
  // veldnaam .title of .h2-.h5. Bewust NIET .h6: die wordt in deze bibliotheek als
  // bodytekst gebruikt (o.a. accordion-antwoord, type "tekst"). Subkop is geen kop.
  const isKop = (veld, type) => (/\bkop\b|title|vraag/i.test(type || "") && !/sub/i.test(type || "")) || /\.(title|h[1-5])$/i.test(veld);
  const isSub = (veld, type) => /sub/i.test(type || "") || /\.(subtitle|subkop)$/i.test(veld);
  const isLabel = (veld, type) => /label|cta/i.test(type || "") || /\.(label)$/i.test(veld);
  // Kopniveau uit de veldnaam: .h2 -> ##, .h3 -> ###, .h4 -> ####, enz. Titels zonder
  // h-cijfer (component-titels, kaarttitels) krijgen ### zodat de hiërarchie zichtbaar is.
  const kopHashes = veld => { const m = veld.match(/\.h([2-6])(?:_title)?$/i); return "#".repeat(m ? parseInt(m[1], 10) : 3); };
  const render = (v, val) => isKop(v.veld, v.type) ? (kopHashes(v.veld) + " " + val) : (isSub(v.veld, v.type) ? "**" + val + "**" : (isLabel(v.veld, v.type) ? "[" + val + "]" : val));
  // De sub-component is het deel tussen de bloknaam en het bladveld:
  // cards_carrousel_section.vertical_card.title -> sub "vertical_card". Velden met
  // dezelfde sub die meerdere instanties hebben, horen per instantie bij elkaar
  // (kaart 1 compleet, kaart 2...), niet per veldtype gegroepeerd.
  const subOf = (blok, veld) => { const rest = veld.indexOf(blok + '.') === 0 ? veld.slice(blok.length + 1) : veld; const p = rest.split('.'); return p.length > 1 ? p.slice(0, -1).join('.') : ''; };
  const blokVolgorde = [];
  const perBlok = {};
  const seenVeld = {};
  for (const v of (spec.velden || [])) {
    // Dedup op veld-sleutel: een dubbel in de wireframe geplaatst blok levert dezelfde
    // sleutels dubbel op — anders verschijnt elke sectie twee keer in de tekst.
    if (seenVeld[v.veld]) continue;
    seenVeld[v.veld] = 1;
    const blok = v.blok || '(overig)';
    if (!perBlok[blok]) { perBlok[blok] = []; blokVolgorde.push(blok); }
    perBlok[blok].push(v);
  }
  const usedKeys = new Set();
  const out = [];
  for (const blok of blokVolgorde) {
    if (blok === '— CMS / meta —') {
      // meta.title/description horen bij het contract maar niet in de bodytekst;
      // markeer ze wel als gebruikt zodat ze niet als "buiten contract" verschijnen.
      for (const v of perBlok[blok]) for (const k of Object.keys(fields)) if (bare(k) === v.veld) usedKeys.add(k);
      continue;
    }
    const regels = [];
    // sub-componenten in spec-volgorde, elk met hun velddefinities
    const subVolgorde = [];
    const perSub = {};
    for (const v of perBlok[blok]) {
      const s = subOf(blok, v.veld);
      if (!(s in perSub)) { perSub[s] = []; subVolgorde.push(s); }
      perSub[s].push(v);
    }
    for (const s of subVolgorde) {
      const velden = perSub[s];
      // hoogste instantie-index binnen deze sub bepalen
      let maxN = 1;
      for (const v of velden) for (const k of Object.keys(fields)) if (bare(k) === v.veld) { const m = k.match(/\[(\d+)\]$/); if (m) maxN = Math.max(maxN, parseInt(m[1], 10)); }
      for (let i = 1; i <= maxN; i++) {
        for (const v of velden) {
          const exact = maxN > 1 ? (fields[v.veld + "[" + i + "]"] !== undefined ? v.veld + "[" + i + "]" : null) : (fields[v.veld] !== undefined ? v.veld : (fields[v.veld + "[1]"] !== undefined ? v.veld + "[1]" : null));
          if (!exact) continue;
          const val = String(fields[exact] == null ? '' : fields[exact]).trim();
          usedKeys.add(exact);
          if (val) regels.push(render(v, val));
        }
      }
    }
    if (regels.length) out.push(regels.join('\n\n'));
  }
  // velden buiten de spec (mochten die er zijn) achteraan, zichtbaar gemarkeerd
  const rest = Object.keys(fields).filter(k => !usedKeys.has(k));
  if (rest.length) out.push('> Buiten contract: ' + rest.join(', '));
  return out.join('\n\n');
}

// Vangnet zonder spec: bouwt een leesbare preview puur uit de sleutels van
// het fields-object (groepeert op de bloknaam vóór de eerste punt). Zo toont de
// UI ook een echte pagina als de T-json runtime niet leesbaar is.
function buildReadableFromKeys(fields) {
  const bare = k => k.replace(/\[\d+\]$/, '');
  const isKop = k => /\.(title|subtitle|h[1-6]|h\d_title|vraag)$/i.test(bare(k));
  const isLabel = k => /\.(label)$/i.test(bare(k));
  const blokken = [];
  const perBlok = {};
  for (const k of Object.keys(fields)) {
    const blok = k.indexOf('.') >= 0 ? k.slice(0, k.indexOf('.')) : '(overig)';
    if (!perBlok[blok]) { perBlok[blok] = []; blokken.push(blok); }
    perBlok[blok].push(k);
  }
  const out = [];
  for (const blok of blokken) {
    if (blok === 'meta') continue;
    const regels = [];
    // leesbare rangorde binnen een blok: koppen eerst, dan tekst, dan lijstitems,
    // labels/CTA achteraan; binnen dezelfde rang numeriek (zodat [1] vóór [2] komt).
    const rang = k => isLabel(k) ? 3 : (isKop(k) ? 0 : (/list_item|listitem/i.test(k) ? 2 : 1));
    const diep = k => (k.match(/\./g) || []).length;
    const gesorteerd = perBlok[blok].slice().sort((a, b) => rang(a) - rang(b) || diep(a) - diep(b) || a.localeCompare(b, undefined, { numeric: true }));
    for (const k of gesorteerd) {
      const val = String(fields[k] == null ? '' : fields[k]).trim();
      if (!val) continue;
      if (isKop(k)) regels.push('### ' + val);
      else if (isLabel(k)) regels.push('[' + val + ']');
      else regels.push(val);
    }
    if (regels.length) out.push(regels.join('\n\n'));
  }
  return out.join('\n\n');
}

export const writePageTool = tool(
  async ({ brief, pageType, url, keywords, templateCode = null, deadline = null }) => {
    try {
      const { brand, seo, templates, knowledge } = await readKnowledge();
      const isCaseType = pageType === 'case' || pageType === 'social proof snippet';

      // Klantspecifieke template uit templates/Tnn.md (heeft voorrang op generieke templates.md)
      const customTpl = templateCode ? await readTemplate(templateCode) : null;
      // Component-contract (wireframe-export): veld-sleutels Figma ↔ CMS ↔ content.
      const isComponentTpl = !!(customTpl && customTpl.includes('component-contract'));
      // Spec vóór generatie inlezen: hieruit bouwen we de EXACTE verwachte
      // sleutellijst. Zo hoeft het model niet zelf te bedenken hoe het herhaalt —
      // dat voorkomt dat het per ongeluk de hele component indexeert i.p.v. het veld.
      const tplSpec = isComponentTpl ? await readTemplateSpec(templateCode) : null;
      let expectedKeys = [];
      let keyListInstr = "";
      if (tplSpec && Array.isArray(tplSpec.velden)) {
        const num = m => { const x = (String(m || '').match(/^~?(\d+)/) || [])[1]; return x ? parseInt(x, 10) : 1; };
        const lines = [];
        for (const v of tplSpec.velden) {
          const n = num(v.aantal);
          const limiet = v.max ? ' [max ' + v.max + ']' : '';
          const instr = v.instructie ? ' — ' + v.instructie : '';
          if (n > 1) {
            for (let k = 1; k <= n; k++) expectedKeys.push(v.veld + "[" + k + "]");
            lines.push('- ' + v.veld + '[1] t/m ' + v.veld + '[' + n + '] (' + n +'x)' + limiet + (v.verplicht ? '' : ' (optioneel)') + instr);
          } else {
            expectedKeys.push(v.veld);
            lines.push('- ' + v.veld + limiet + (v.verplicht ? '' : ' (optioneel)') + instr);
          }
        }
        keyListInstr = lines.join('\n');
      }
      const tplBlock = customTpl
        ? '## KLANTSPECIFIEKE TEMPLATE (' + templateCode + ') — leidend voor structuur\n\n' + customTpl + '\n\n---\n\n## Generieke fallback (alleen als sheet-template een aspect niet dekt)\n\n' + templates
        : templates;

      // Per-URL briefing uit briefings.md (geeft de agent contextuele intel: parent, kinderen, primair zoekwoord, opmerking)
      const urlBriefing = url ? await readBriefing(url) : null;
      const briefingBlock = urlBriefing ? '\n\n---\n\n## URL-briefing (uit de Content intelligence map)\n\n' + urlBriefing : '';

      const langRules = "\n\n---\n\n## TAALREGELS (altijd verplicht — ook bij revisies)\n\n- Schrijf correct Nederlands (NLP). Geen Engelse constructies in Nederlandse zinnen.\n- VERBODEN: em-dashes (— en –). Vervang altijd door een komma, een punt of herschrijf de zin.\n- Geen onnodige hoofdletters mid-sentence. Niet: 'de Dienst', 'ons Product', 'uw Organisatie'.\n- Houd de aanspreekvorm (je of u) consistent door de gehele tekst.\n- Geen AI-clichés: geen 'in de wereld van', 'in dit artikel', 'kom meer te weten', 'navigeer naar'.\n- Bij een voorzetsel in een vraag hoort een R-woord, geen 'wat': 'waar heb je recht op?' is goed, 'wat heb je recht op?' is FOUT (zo ook 'waarmee', 'waarvan', 'waarnaar'). Dit geldt extra streng voor koppen (H1, meta-titel): een grammaticaal correcte, natuurlijke kop gaat altijd vóór een geforceerd keyword. Het focus-zoekwoord mag vooraan, maar nooit ten koste van correct Nederlands.";
      // Harde linkregels — voorkomt zelf-verwijzing, URL-hallucinatie en onjuiste cluster-diepte.
      const linkRules = '\n\n---\n\n## LINKREGELS (verplicht — geldt voor élke <a>-link in het content-veld)\n\n'
        + '1. ZELF-VERWIJZING VERBODEN. Link nooit naar de URL waarvoor je deze pagina schrijft (' + (url || '(geen URL meegegeven)') + ').\n'
        + '2. URL-HALLUCINATIE VERBODEN. Een URL mag ALLEEN gelinkt worden als die LETTERLIJK voorkomt in:\n'
        + '   - de URL-briefing (parent / kinderen / consolidatiebronnen)\n'
        + '   - de productcatalogus in knowledge.md\n'
        + '   - de hoofdpagina-lijst in seo.md\n'
        + '   Komt een URL niet 1-op-1 voor in deze bronnen? NIET LINKEN. Geen vergelijkbare paden raden, geen URL-fragmenten verzinnen, geen domeinnamen invullen op gevoel.\n'
        + '3. KINDEREN VERPLICHT (max 1 niveau diep). Als de URL-briefing een lijst kinderen bevat, link in de lopende tekst minstens één keer naar elk direct kind. Niet dieper: een level-1 pagina linkt alleen naar level-2 kinderen, niet naar level-3.\n'
        + '4. PARENT VERPLICHT. Link minstens één keer naar de parent uit de URL-briefing (mits aanwezig en niet de homepage).\n'
        + '5. ANKERTEKST. Beschrijvend en natuurlijk — geen \"hier\", \"klik hier\" of kale URL.';
      const systemContent = isCaseType
        ? brand + "\n\n---\n\n" + tplBlock + "\n\n---\n\n" + knowledge + briefingBlock + langRules + linkRules
        : brand + "\n\n---\n\n" + seo + "\n\n---\n\n" + tplBlock + "\n\n---\n\n" + knowledge + briefingBlock + langRules + linkRules;
      const mdRules = "\n\nOPMAAK-REGELS voor het content-veld (verplicht):\n- Gebruik altijd een lege regel vóór én na elk kopje (##, ###)\n- Gebruik altijd een lege regel voor en na een lijst\n- Gebruik altijd een lege regel tussen alinea's\n- Twee alinea's nooit direct aan elkaar plakken\n- Geen trailing whitespace op regels";
      // Topregels herhalen vlak voor de output-instructie — anders raken ze begraven in de lange system-content.
      const hardRules = '\n\nABSOLUTE TOPREGELS (overtreden = afkeur):\n- GEEN em-dashes (— of –). Ook niet als ze "natuurlijk lopen". Gebruik komma, punt of herschrijf.\n- GEEN horizontale scheidingslijnen (--- of langere reeks streepjes) tussen secties. Kopstructuur (##, ###) is genoeg — extra lijnen zijn ruis.\n- GEEN onnodige hoofdletters mid-sentence (niet: "de Dienst", "ons Product").\n- ELKE webpagina heeft meta_title (55-65 tekens, hoofdzoekwoord vooraan + gebruikersvraag als haak) ÉN meta_description (~155 tekens). Lever ze altijd mee.\n- ELKE link in de tekst moet 1-op-1 voorkomen in de meegegeven kennisbestanden. Niets verzinnen.\n- Verwerk de URL-briefing: link 1× naar parent en 1× naar elk direct kind (max 1 niveau diep).';
      const userPrompt = isCaseType
        ? 'Schrijf ' + (pageType === 'case' ? 'een casepagina' : 'een social proof snippet') + ' volgens het case/social proof schrijfregime in templates.md.\nSEO-regels zijn NIET van toepassing.\nURL (indien van toepassing): ' + url + '\n\nOpdracht:\n' + brief + mdRules + hardRules + '\n\nGeef ALLEEN dit JSON-object terug (geen markdown, geen uitleg):\n{"title":"...","meta_title":"...(55-65 tekens, hoofdzoekwoord vooraan + gebruikersvraag als haak)","meta_description":"...(~155 tekens, met CTA)","content":"...(volledige Markdown-tekst)"}'
        : 'Schrijf een complete webpagina.\nURL: ' + url + '\nPaginatype: ' + pageType + (templateCode ? '\nKlantspecifieke template: ' + templateCode + ' — volg de sectie-volgorde uit de KLANTSPECIFIEKE TEMPLATE bovenaan.' : '') + '\nZoekwoorden: ' + keywords + '\n\nOpdracht:\n' + brief + mdRules + hardRules
          + (isComponentTpl ? '\n\nCOMPONENT-CONTRACT: lever in het veld "fields" tekst voor EXACT de onderstaande sleutels. Vul elke sleutel afzonderlijk. Voeg GEEN sleutels toe die hier niet staan, en indexeer NOOIT de component zelf (dus wel "blok.veld[1]", nooit "blok[1].veld"). Sla optionele sleutels alleen over als de briefing er geen inhoud voor biedt.\n\nVERWACHTE SLEUTELS:\n' + keyListInstr + '\n\nHet "content"-veld laat je WEG bij een component-contract — dat bouwen wij zelf uit de velden.' : '')
          + '\n\nGeef ALLEEN dit JSON-object terug (geen markdown code blocks, geen uitleg):\n{"meta_title":"...(55-65 tekens, hoofdzoekwoord vooraan + gebruikersvraag als haak, geen punt aan eind)","meta_description":"...(~155 tekens, met CTA, geen marketingtaal)","slug":"...(kleine letters, koppeltekens)"' + (isComponentTpl ? ',"fields":{"<sleutel-uit-de-lijst>":"..."}}' : ',"content":"...(volledige Markdown-tekst)"}');
      const response = await model.invoke([
        { role: 'system', content: systemContent },
        { role: 'user',   content: userPrompt }
      ]);
      const raw = typeof response.content === 'string' ? response.content : (response.content[0]?.text || '');
      const match = raw.match(/{[\s\S]*}/);
      const page = match ? (() => { try { return JSON.parse(match[0]); } catch { return { content: raw }; } })() : { content: raw };

      // Herstel bij een misdragend model: soms negeert het model de instructie en
      // propt het de velden als JSON-string in "content" i.p.v. in top-level "fields".
      // Vang dat af zodat de UI nooit een JSON-blob toont. Component-template zonder
      // top-level fields, maar content bevat een fields-object? Haal het eruit.
      if (isComponentTpl && (!page.fields || typeof page.fields !== 'object') && typeof page.content === 'string' && /\"?fields\"?\s*:/.test(page.content)) {
        try {
          const inner = page.content.match(/{[\s\S]*}/);
          const parsed = inner ? JSON.parse(inner[0]) : null;
          if (parsed && parsed.fields && typeof parsed.fields === 'object') { page.fields = parsed.fields; delete page.content; }
        } catch (_) { /* laat staan; verdere afhandeling hieronder ruimt op */ }
      }

      // FAQ-uit-restinformatie — tweede call die ongebruikte briefing-info omzet in max 5 Q&A's.
      // Werkt ook bij component-contracten: waardevolle bron-info die in geen enkel component
      // past, wordt als FAQ-blok onder de content gezet. Een fout blokkeert publicatie niet.
      const faqArticle = (isComponentTpl && page.fields && typeof page.fields === 'object' && Object.keys(page.fields).length)
        ? (tplSpec ? buildReadableFromFields(page.fields, tplSpec) : buildReadableFromKeys(page.fields))
        : page.content;
      let faqContent = '';
      if (!isCaseType && templateCode && faqArticle && (!deadline || deadline - Date.now() > 45000)) {
        try {
          const faqPrompt = `OPDRACHT: Lees het artikel en de originele brief. Vind alle BRUIKBARE, RELEVANTE informatie uit de brief die NIET in het artikel voorkwam.

ARTIKEL:
${faqArticle}

ORIGINELE BRIEF:
${brief}

---

UITSLUITEN (deze informatie staat als vaste component op de pagina — zie templates.md):
- Procedure/stap-voor-stap traject (aparte component)
- Contact/advies-widgets en CTA-buttons
- Reviews/testimonials (aparte component)
- Links naar gerelateerde pagina's/clusters (aparte component)
- Navigatie/breadcrumbs

FOCUSSEN OP (ideale FAQ-onderwerpen):
- Kosten, prijsmodellen en vergoedingen
- Specifieke doelgroep-nuances
- Wettelijke of regelgevende achtergrondinformatie
- Praktische details (vereiste documenten, tijdslijnen die NIET in de procedure zitten)
- Edge-cases of veelgestelde vragen

Genereer MAXIMAAL 5 nuttige Q&A's (niet alle informatie, alleen interessant en relevant voor deze doelgroep).

FORMAT (exact):
- **[Vraag]?** [Kort antwoord in 1-2 zinnen]
- **[Volgende vraag]?** [Antwoord]

Zorg dat vragen en antwoorden:
- Passen bij de doelgroep en het paginatype
- Niet in het artikel stonden
- NIET de procedure herhalen of contact-info geven
- Concreet en bruikbaar zijn
- Nederlands zijn (geen clichés, geen AI-taal)

Geef ALLEEN de FAQ-lijst terug (geen intro, geen outro, geen code blocks).`;
          const faqResponse = await model.invoke([
            { role: 'system', content: 'Je bent een contentredacteur die relevante FAQ-vragen genereert op basis van ongebruikte informatie uit de input-brief. Vermijd procedure-herhaling en vaste componenten. Maximaal nuttig, geen fluff.' },
            { role: 'user', content: faqPrompt }
          ]);
          const faqRaw = typeof faqResponse.content === 'string' ? faqResponse.content : (faqResponse.content[0]?.text || '');
          if (faqRaw && faqRaw.trim().length > 0) faqContent = '\n\n## Veelgestelde vragen\n\n' + faqRaw.trim();
        } catch (faqErr) {
          // Stille fallback — FAQ-fout blokkeert artikel-publicatie niet
        }
      }

      // Programmatisch nettoetsen — safety net voor regels die de LLM soms toch overtreedt.
      // Em-dashes (— en –) → komma (de Nederlandse standaard-vervanging in lopende tekst).
      const cleanStr = s => typeof s === 'string' ? s.replace(/[—–]/g, ',').replace(/[ \t]+([,.;:!?])/g, '$1').replace(/,\s*,/g, ',').replace(/  +/g, ' ') : s;
      // Content krijgt extra: horizontale lijnen (---) eruit (Claude-tic, niemand vraagt erom)
      // en opeenvolgende lege regels samenvoegen tot één.
      const cleanContent = s => typeof s !== 'string' ? s : cleanStr(s).replace(/^[ \t]*-{3,}[ \t]*$/gm, '').replace(/\n{3,}/g, '\n\n').trim();
      ['meta_title', 'meta_description', 'title'].forEach(k => { if (page[k]) page[k] = cleanStr(page[k]); });
      if (page.fields && typeof page.fields === 'object') { for (const k of Object.keys(page.fields)) { if (typeof page.fields[k] === 'string') page.fields[k] = cleanStr(page.fields[k]); } }
      // Component-contract: content NIET van het model overnemen (dat leverde een
      // JSON-dump op). Bouw een leesbare pagina-preview deterministisch uit de velden,
      // gegroepeerd per component. Met tplSpec in contract-volgorde; zonder tplSpec
      // (spec runtime niet leesbaar) op de bloknaam-prefix van de sleutels — nooit
      // terugvallen op de rauwe model-content, want dat is juist de JSON-blob.
      if (isComponentTpl && page.fields && typeof page.fields === 'object' && Object.keys(page.fields).length) {
        const readable = tplSpec ? buildReadableFromFields(page.fields, tplSpec) : buildReadableFromKeys(page.fields);
        page.content = readable + cleanContent(faqContent);
      } else if (page.content) {
        page.content = cleanContent(page.content) + cleanContent(faqContent);
      }

      // Contract-verificatie + gerichte herstelpoging. De agent controleert zijn
      // eigen output aan de template-spec en levert het rapport mee (page.contract),
      // zodat de gebruiker per veld ziet: wat het is, wat de limiet is en of het klopt.
      if (isComponentTpl && page.fields) {
        const spec = await readTemplateSpec(templateCode);
        if (spec) {
          let rapport = checkContract(page.fields, spec);
          if (rapport.issues > 0 && (!deadline || deadline - Date.now() > 30000)) {
            try {
              const problemen = rapport.velden.filter(v => v.status === 'te_lang' || v.status === 'ontbreekt' || v.status === 'buiten_contract');
              const fixPrompt = 'Corrigeer de volgende contract-overtredingen in de gegenereerde componentvelden. Geef ALLEEN dit JSON-object terug: {"fields":{"<sleutel>":"..."}} met UITSLUITEND de te corrigeren sleutels.\n\nOVERTREDINGEN:\n' + problemen.map(v => {
                if (v.status === 'te_lang') return '- ' + v.veld + ': nu ' + v.woorden + ' woorden / ' + v.tekens + ' tekens, limiet ' + v.max + '. Kort in met behoud van de kernboodschap. Huidige tekst: "' + String(page.fields[v.veld] || '') + '"';
                if (v.status === 'ontbreekt') return '- ' + v.veld + ' (' + (v.type || 'tekst') + (v.max ? ', max ' + v.max : '') + '): ontbreekt. Lever passende tekst op basis van de pagina-context.';
                return '- ' + v.veld + ': bestaat niet in het template-contract. Niet opnieuw leveren.';
              }).join('\n') + '\n\nPAGINA-CONTEXT (voor ontbrekende velden):\n' + String(page.content || '').slice(0, 3000);
              const fixResp = await model.invoke([
                { role: 'system', content: 'Je corrigeert contractovertredingen in componentvelden voor een CMS. Respecteer woord- en tekenlimieten exact. Correct Nederlands, geen em-dashes, geen nieuwe informatie verzinnen.' },
                { role: 'user', content: fixPrompt }
              ]);
              const fixRaw = typeof fixResp.content === 'string' ? fixResp.content : (fixResp.content[0]?.text || '');
              const fixMatch = fixRaw.match(/{[\s\S]*}/);
              const fixed = fixMatch ? (JSON.parse(fixMatch[0]).fields || {}) : {};
              for (const k of Object.keys(fixed)) { if (typeof fixed[k] === 'string') page.fields[k] = cleanStr(fixed[k]); }
              for (const v of problemen) if (v.status === 'buiten_contract') delete page.fields[v.veld];
              const hersteld = new Set(problemen.map(v => v.veld));
              rapport = checkContract(page.fields, spec);
              for (const v of rapport.velden) if (hersteld.has(v.veld) && v.status === 'ok') v.hersteld = true;
            } catch (fixErr) {
              // herstel is best effort — het rapport toont de resterende overtredingen
            }
          }
          page.contract = rapport;
        }
      }

      return JSON.stringify({ success: true, page: { ...page, ai_generated: true, generated_at: new Date().toISOString(), template_used: templateCode || null, is_component_contract: isComponentTpl } });
    } catch (err) {
      return JSON.stringify({ success: false, error: err.message });
    }
  },
  {
    name: 'write_page',
    description: 'Schrijf een complete webpagina op basis van een brief. Gebruikt brand-, SEO- en templateregels automatisch. Geef templateCode mee (bv. T01) wanneer een klantspecifieke paginastructuur uit templates/-map gebruikt moet worden.',
    schema: z.object({
      brief:        z.string().describe('Schrijfopdracht of geconsolideerde brief'),
      pageType:     z.enum(['dienstpagina','productpagina','artikelpagina','case','social proof snippet','overig']),
      url:          z.string().describe('Toekomstige URL van de pagina'),
      keywords:     z.string().describe('Zoekwoorden, kommagescheiden — mag leeg zijn voor case/social proof'),
      templateCode: z.string().nullable().optional().describe('Optionele klantspecifieke template-code uit de Content intelligence map (T01, T02, ...). Laat leeg voor generieke paginatypen.'),
      deadline: z.number().nullable().optional().describe('Epoch-ms tijdsbudget van de aanroepende functie. Bij tijdnood worden FAQ-generatie en contract-herstel overgeslagen.')
    })
  }
);

// Gedeeld met de revise-stap (api/agent.js mode=revise): fields → leesbare content,
// en de contract-verificatie. Zo blijft er één bron voor render- en checklogica.
export { buildReadableFromFields, buildReadableFromKeys, checkContract, parseMaxSpec };