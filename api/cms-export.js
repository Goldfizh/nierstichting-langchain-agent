import * as XLSX from 'xlsx';

export const config = { maxDuration: 60 };

function checkAuth(req, res) {
  const key = process.env.AGENT_API_KEY;
  if (!key) return true;
  const token = (req.headers['authorization'] || '').replace('Bearer ', '');
  if (token !== key) { res.status(401).json({ error: 'Unauthorized' }); return false; }
  return true;
}

export default async function handler(req, res) {
  if (req.method !== 'POST') return res.status(405).json({ error: 'Method not allowed' });
  if (!checkAuth(req, res)) return;
  let rows = [];
  try {
    const spaceId = process.env.CONTENTFUL_SPACE_ID || '';
    const envId   = process.env.CONTENTFUL_ENVIRONMENT_ID || 'master';
    const typeId  = req.body?.collectionId || process.env.CONTENTFUL_CONTENT_TYPE_ID || '';
    const params  = new URLSearchParams({ limit: 1000, ...(typeId ? { content_type: typeId } : {}) });
    const r = await fetch('https://cdn.contentful.com/spaces/' + spaceId + '/environments/' + envId + '/entries?' + params, {
      headers: { 'Authorization': 'Bearer ' + process.env.Claude }
    });
    if (!r.ok) return res.status(500).json({ error: 'Contentful fout: ' + r.status });
    const d = await r.json();
    rows = (d.items || []).map(it => ({ _id: it.sys.id, ...Object.fromEntries(Object.entries(it.fields).map(([k,v]) => [k, typeof v === 'object' && v !== null && !Array.isArray(v) ? JSON.stringify(v) : v])) }));
    if (!rows.length) return res.status(200).json({ base64: '', filename: 'export.xlsx', rows: 0, columns: [] });
    const wb = XLSX.utils.book_new();
    XLSX.utils.book_append_sheet(wb, XLSX.utils.json_to_sheet(rows), 'Export');
    const base64 = XLSX.write(wb, { type: 'base64', bookType: 'xlsx' });
    return res.status(200).json({ base64, filename: 'cms-export.xlsx', rows: rows.length, columns: Object.keys(rows[0]) });
  } catch (err) {
    return res.status(500).json({ error: err.message });
  }
}