/**
 * TOOL: cms_read
 * Databron: Contentful Delivery API
 * Gebruik wanneer: je alle items uit een CMS-collectie wil ophalen (voor export of analyse)
 * Gebruik NIET voor: aanmaken of bijwerken van items
 * Input: { collectionId?: string, limit?: number }
 * Succes: { success: true, rows: object[], fields: string[], count: number }
 * Fout:   { success: false, error: string }
 */
import { tool } from '@langchain/core/tools';
import { z } from 'zod';

export const cmsReadTool = tool(
  async ({ collectionId, limit = 1000 }) => {
    const col = collectionId || '';
    let rows = [], fields = [];
    try {
      const spaceId = process.env.CONTENTFUL_SPACE_ID || '';
      const envId   = process.env.CONTENTFUL_ENVIRONMENT_ID || 'master';
      const typeId  = col || process.env.CONTENTFUL_CONTENT_TYPE_ID || '';
      const params  = new URLSearchParams({ limit: 1000, ...(typeId ? { content_type: typeId } : {}) });
      const res = await fetch('https://cdn.contentful.com/spaces/' + spaceId + '/environments/' + envId + '/entries?' + params, {
        headers: { 'Authorization': 'Bearer ' + process.env.Claude }
      });
      if (!res.ok) throw new Error('Contentful API fout: ' + res.status);
      const data = await res.json();
      rows   = (data.items || []).map(it => ({ _id: it.sys.id, ...Object.fromEntries(Object.entries(it.fields).map(([k,v]) => [k, typeof v === 'object' && v !== null && !Array.isArray(v) ? JSON.stringify(v) : v])) }));
      fields = rows.length ? Object.keys(rows[0]) : [];
      return JSON.stringify({ success: true, rows: rows.slice(0, limit), fields, count: rows.length });
    } catch (err) {
      return JSON.stringify({ success: false, error: err.message });
    }
  },
  {
    name: 'cms_read',
    description: 'Haal alle items op uit een CMS-collectie. Gebruik voor export of als basis voor bulk-bewerkingen.',
    schema: z.object({
      collectionId: z.string().optional().describe('CMS collectie-ID (optioneel als env var ingesteld is)'),
      limit:        z.number().optional().describe('Max. items, standaard 1000')
    })
  }
);