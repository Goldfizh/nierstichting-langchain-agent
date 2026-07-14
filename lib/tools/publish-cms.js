/**
 * TOOL: publish_to_cms
 * Databron: CMS API (Contentful Management API)
 * Gebruik wanneer: een gevalideerde pagina als concept gepubliceerd moet worden
 * Gebruik NIET voor: pagina's die validate_output niet hebben doorstaan
 * Input: { slug, content, meta_title?, meta_description? }
 * Succes: { success: true, ...platform-specifiek }
 * Fout:   { success: false, error }
 */
import { tool } from '@langchain/core/tools';
import { z } from 'zod';

export const publishCmsTool = tool(
  async ({ slug, content, meta_title = '', meta_description = '' }) => {
    try {
      // Contentful Management API
      // Vereist: CONTENTFUL_SPACE_ID en CONTENTFUL_ENVIRONMENT_ID
      const spaceId = process.env.CONTENTFUL_SPACE_ID || 'VULL_IN';
      const envId   = process.env.CONTENTFUL_ENVIRONMENT_ID || 'master';
      const res = await fetch('https://api.contentful.com/spaces/' + spaceId + '/environments/' + envId + '/entries', {
        method: 'POST',
        headers: {
          'Authorization': 'Bearer ' + process.env.Claude,
          'Content-Type': 'application/vnd.contentful.management.v1+json',
          'X-Contentful-Content-Type': 'page',
        },
        body: JSON.stringify({ fields: { title: { 'nl-NL': slug }, body: { 'nl-NL': content } } })
      });
      if (!res.ok) throw new Error('Contentful API fout: ' + res.status);
      const data = await res.json();
      return JSON.stringify({ success: true, entryId: data.sys.id });
    } catch (err) {
      return JSON.stringify({ success: false, error: err.message });
    }
  },
  {
    name: 'publish_to_cms',
    description: 'Publiceer een gevalideerde pagina als concept naar het CMS. Gebruik dit ALLEEN na validate_output met passed: true.',
    schema: z.object({
      slug:             z.string().describe('URL-slug van de pagina'),
      content:          z.string().describe('Volledige paginatekst in Markdown'),
      meta_title:       z.string().optional().describe('SEO-titel (max 65 tekens)'),
      meta_description: z.string().optional().describe('SEO-beschrijving (max 155 tekens)')
    })
  }
);