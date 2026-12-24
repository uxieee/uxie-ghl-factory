// The structured data (JSON-LD, "schema") of a page, through a save and a publish (bl-1107, bl-1525).
//
// A version of a page names its schema: schemaMarkupId. The page builder reads the id of the newest version and sends it with each save. A save
// without it makes a version without a schema; then the publish lets the AI of HighLevel write one, from the text that it finds, which can be
// the old text, and it can write over the schema of the page (measured on 28 client pages). With the id, 22 of 22 pages kept their own.
import { readBack, readCall, sameValue } from './read-back.mjs';

const enc = encodeURIComponent;

/** The id of the schema that the page has now, from its record. The newest version that says something decides, also when it says "none": somebody
 *  took it away. A version without the key was saved by our own tool before it knew this. The search ends at the live version: what stands behind it
 *  is what the page had once. */
export function schemaIdOf(record) {
  // A page record has its times as text (45,000 recorded rows); the list of versions beside it has {_seconds}. Both are read.
  const timeOf = (v) => { const t = v?.updatedAt ?? v?.updated_at; return (typeof t?._seconds === 'number' ? t._seconds * 1000 + (t._nanoseconds ?? 0) / 1e6 : Date.parse(t)) || 0; };
  const rows = [...(record?.versionHistory ?? [])].filter(Boolean).sort((a, b) => timeOf(b) - timeOf(a)); const live = rows.findIndex((v) => v.pageType === 'live');
  return (live === -1 ? rows : rows.slice(0, live + 1)).find((v) => 'schemaMarkupId' in v)?.schemaMarkupId || null;
}

/**
 * { body, before(), after() } for one save of a page. body goes into the save. before() reads the schema, for a publish.
 * after({versionId, answers, waits}): what is there after the publish: { attention } (a sentence for the start of the answer), or { schemaMarkup },
 * or {} for a page without one. answers: what HighLevel answered to the save and to the publish.
 */
export function schemaThrough({ gw, args, record }) {
  const id = schemaIdOf(record); let was;
  const pathOf = (schema) => `/schema-markup/schemas/${enc(schema)}?locationId=${enc(args.locationId)}`; const pagePath = `/funnels/page/${enc(args.pageId)}`;
  const readOf = (path) => readCall({ tool: 'raw_request', args: { locationId: args.locationId, method: 'GET', path } });
  // A page that was copied from another account can bring its schema along (bl-1600). Our publish would show it, so it stops, with these words.
  const ifForeign = { detail: `this page carries the schema (JSON-LD, its data for search engines) of another account (${id}), so it is not published`,
    remediation: 'Nothing was written. A page that was copied from another account can bring it along. In the page builder, open the SEO panel, Schema markup: delete it or write your own, and save the page there. Then send the same call again. Nobody has tried this yet with a schema of another account.' };
  const content = async (schema) => { const r = await gw.call('GET', pathOf(schema), undefined, { ifForeign }); if (!r.ok || r.json?.jsonLd === undefined) throw new Error(`HTTP ${r.status}`); return r.json.jsonLd; };
  const look = `Read it: ${readOf(pagePath)} names it in versionHistory (schemaMarkupId), then ${readOf(pathOf('<id>'))}`;
  return {
    body: id ? { schemaMarkupId: id } : {},
    before: async () => { if (id) was = await content(id).catch(() => undefined); },
    after: async ({ versionId, answers, waits }) => {
      const isWriting = answers.some((a) => a?.isSchemaMarkupAutoGenTriggered === true);
      if (id && isWriting) return { attention: `The page had a schema (${id}), and the AI of HighLevel writes another one now, from the text that it finds. ${look}, in a minute.` };
      if (!id) return isWriting ? { attention: `The AI of HighLevel writes a schema (JSON-LD) for this page now, from the text that it finds: it can describe the old content. ${look}, in a minute.` } : {};
      let now;
      const read = async () => {
        const r = await gw.call('GET', pagePath); const row = r.ok ? (r.json?.versionHistory ?? []).find((v) => v.versionId === versionId) : null;
        if (!row) throw new Error('no such version');
        now = { id: row.schemaMarkupId ?? null }; if (now.id === id) now.jsonLd = await content(id);
        return now;
      };
      const isKept = (v) => v.id === id && was !== undefined && sameValue(v.jsonLd, was);
      const { answer, value } = await readBack({ ...waits(), read, saved: isKept });
      if (answer === 'saved') return { schemaMarkup: { id, kept: true } };
      const had = `The page had a schema (${id})`;
      if (!value || (value.id === id && (was === undefined || value.jsonLd === undefined))) return { attention: `It is not known if the page still has its schema (${id}): it could not be read. ${look}.` };
      if (value.id === id) return { attention: `${had}, and HighLevel wrote other content into it with this publish. ${look}.` };
      return { attention: `${had}, and after the publish it has ${value.id ? `another one (${value.id})` : 'no schema'}. ${look}.` };
    },
  };
}
