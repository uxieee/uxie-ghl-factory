// A picture or a font of this computer to the one place of HighLevel that takes it (read in the public code of the app on 2026-12-26):
//   dish_photo:  POST /restaurants/menus/items/{id}/photo?locationId=  (form data, part "photo")   read back: GET /restaurants/menus/items/{id}
//   blog_comment: POST /blogs/comments/attachments, then the bytes to the signed address of the answer; no read shows the picture before a comment names it
//   form_picture and pdf_document: core/place-more.mjs
//   brand_font:  POST /brand-boards/custom-fonts/{location}            (form data, part "file")    read back: GET /brand-boards/custom-fonts/{location}
import { z } from 'zod';
import { ok, fail, fromHttp, CODES } from './errors.mjs';
import { FILE_KINDS, fileOf } from './media-upload.mjs';
import { FORM_PARTS, formPicture, pdfDocument } from './place-more.mjs';

const BACKEND = 'https://backend.leadconnectorhq.com', SERVICES = 'https://services.leadconnectorhq.com', SAFE_ID = /^[A-Za-z0-9_-]{1,64}$/, e = encodeURIComponent;
const only = (...ends) => Object.fromEntries(ends.map((x) => [x, FILE_KINDS[x]]));
export const FONT_KINDS = { ttf: ['font/ttf', /^(00010000|74727565)/], otf: ['font/otf', /^4f54544f/], woff: ['font/woff', /^774f4646/], woff2: ['font/woff2', /^774f4632/] };
const inner = (j) => j?.data ?? j ?? {}, no = (why, next = 'Nothing was sent.') => fail(CODES.VALIDATION_FAILED, why, next), MOST = { dish_photo: 10_000_000, brand_font: 5_000_000, blog_comment: 5_000_000, form_picture: 10_000_000, pdf_document: 15_000_000 };

export function makePlaceFileTools({ describe, schema, guard }) {
  const cap = (method, path, origin = BACKEND) => ({ method, path, origin });
  return [{
    name: 'upload_file_to_place',
    description: describe('upload_file_to_place', 'Put a file of this computer in the one place of HighLevel that does not take it from the media library. place "dish_photo": the photo of a dish of a restaurant menu (menuItemId; png, jpg, gif or webp, up to 10 MB); a photo that stands there is replaced, and guests see the new one at once when the dish is on. place "brand_font": a font for the brand kit (ttf, otf, woff or woff2, up to 5 MB), for all pages and emails of the sub-account; pass fontRights: true only when the user said that they may use this font on websites. place "blog_comment": a picture for a comment of the team under a blog post (png, jpg, gif or webp, up to 5 MB); the answer gives attachments, ready for the body of POST /blogs/comments. place "form_picture": a picture for a form, a survey or a quiz (formId or surveyId; formPart picture, header or background; up to 10 MB); the answer gives the address that the form has to name, and the form itself does not change. place "pdf_document": a PDF (up to 15 MB) becomes a new draft under Documents & Contracts, one page for each page of the PDF (documentName, or the name of the file); nobody gets it. The answer says what a read after it shows, or that no read can show it yet. Without confirm:true it says what would go out and sends nothing. For the media library take upload_media_file; for a field of a contact, an opportunity or a record take attach_file_to_field. (Seen live, December 2026: each of the five places; of a form only the picture between the questions.)'),
    inputSchema: schema({ locationId: z.string(), place: z.enum(['dish_photo', 'brand_font', 'blog_comment', 'form_picture', 'pdf_document']), filePath: z.string(), menuItemId: z.string().optional(), formId: z.string().optional(), surveyId: z.string().optional(), formPart: z.enum(FORM_PARTS).optional(), documentName: z.string().optional(), fontRights: z.boolean().optional(), confirm: z.boolean().default(false) }),
    capabilities: [cap('POST', '/restaurants/menus/items/{id}/photo'), cap('GET', '/restaurants/menus/items/{id}'), cap('POST', '/brand-boards/custom-fonts/{locationId}', SERVICES), cap('GET', '/brand-boards/custom-fonts/{locationId}', SERVICES), cap('POST', '/blogs/comments/attachments'),
      cap('GET', '/forms/{id}'), cap('GET', '/surveys/{id}'), cap('POST', '/forms/image'), cap('POST', '/surveys/image'), cap('POST', '/proposals/document', SERVICES), cap('POST', '/proposals/{locationId}/upload-pdf', SERVICES), cap('POST', '/proposals/process-pdf', SERVICES), cap('GET', '/proposals/check-pdf-status/{id}', SERVICES), cap('GET', '/proposals/document/{id}', SERVICES)],
    handler: async (args, h) => guard(async () => {
      const { locationId: loc, place, menuItemId: dish } = args, isDish = place === 'dish_photo', isTalk = place === 'blog_comment', isForm = place === 'form_picture', isPdf = place === 'pdf_document'; if (!SAFE_ID.test(String(loc ?? ''))) return no('locationId must be a plain id', 'Pass the sub-account id.');
      if (isDish ? !SAFE_ID.test(String(dish ?? '')) : dish !== undefined) return no(isDish ? 'dish_photo needs menuItemId, the id of the dish' : 'menuItemId belongs to dish_photo only'); if (place !== 'brand_font' && args.fontRights !== undefined) return no('fontRights belongs to brand_font only');
      const odd = [['formId', isForm], ['surveyId', isForm], ['formPart', isForm], ['documentName', isPdf]].find(([k, fits]) => args[k] !== undefined && !fits); if (odd) return no(`${odd[0]} does not belong to ${place}`);
      const f = fileOf({ filePath: args.filePath }, isPdf ? only('pdf') : isDish || isTalk || isForm ? only('png', 'jpg', 'jpeg', 'gif', 'webp') : FONT_KINDS); if (f.failure) return f.failure; if (f.bytes.length > MOST[place]) return no(`the file has ${(f.bytes.length / 1e6).toFixed(1)} MB; this place takes at most ${MOST[place] / 1e6} MB here`);
      const about = { place, name: f.name, contentType: f.contentType, bytes: f.bytes.length, from: f.from }, gw = h.makeGw({ loc, rail: 'jwt', state: h.state }), host = { base: isDish ? BACKEND : SERVICES };
      if (isForm) return formPicture(args, { loc, file: f, about, gw });
      if (isPdf) return pdfDocument(args, { loc, file: f, about, gw, sleep: h.sleep });
      if (isTalk) {
        if (!args.confirm) return ok({ preview: true, ...about, note: 'Nothing was sent. With confirm:true the picture goes to the store of HighLevel, and everybody who has its address can open it. It stands under no post before a comment names it. This tool did not look at what the file shows.' });
        const asked = await gw.call('POST', '/blogs/comments/attachments', { locationId: loc, contentType: f.contentType, size: f.bytes.length }, { base: BACKEND }); if (!asked.ok) return fromHttp(asked.status, asked.json);
        const { uploadUrl, url, contentType } = inner(asked.json); if (typeof uploadUrl !== 'string' || typeof url !== 'string' || !/^https:\/\//.test(url)) return fail(CODES.ENGINE_ABORT, 'HighLevel gave no place for the picture. Nothing was sent.', 'Try again once.');
        if (contentType !== undefined && contentType !== f.contentType) return fail(CODES.ENGINE_ABORT, `HighLevel wants this picture as ${contentType}, and it is ${f.contentType}. Nothing was sent.`, 'Send the picture in another form.');
        let sent; try { sent = await gw.call('PUT', uploadUrl, f.bytes, { signedUpload: true, headers: { 'content-type': f.contentType } }); } catch { return fail(CODES.ENGINE_ABORT, 'The picture did not go through to the store of HighLevel. No comment was changed.', 'Try again once.'); }
        if (!sent.ok) return fail(CODES.ENGINE_ABORT, `The store of HighLevel did not take the picture (HTTP ${sent.status}). No comment was changed.`, 'Try again once.');
        return ok({ uploaded: true, ...about, attachments: [{ mediaType: 'IMAGE', url }], note: 'The store of HighLevel took the picture. No comment has it yet, so no read can show it: put attachments in the body of POST /blogs/comments, and read the comment after it (GET /blogs/comments/thread).' });
      }
      const at = isDish ? `/restaurants/menus/items/${e(dish)}?locationId=${e(loc)}` : `/brand-boards/custom-fonts/${e(loc)}`;
      const read = async () => { const a = await gw.call('GET', at, undefined, host); if (!a.ok) return { failure: fromHttp(a.status, a.json) }; const d = inner(a.json); return { it: isDish ? d.item ?? d : [d, d.fonts, d.customFonts, d.items, a.json?.data].find(Array.isArray) ?? null }; };
      const before = await read(); if (before.failure) return before.failure; if (isDish ? before.it.id !== dish && before.it._id !== dish : before.it === null) return no(isDish ? 'HighLevel does not show this dish in the sub-account' : 'HighLevel does not show the fonts of the sub-account in a way that this tool knows');
      if (isDish && before.it.locationId !== loc) return no('HighLevel does not say that this dish belongs to the sub-account');
      const now = isDish ? { dish: before.it.name ?? dish, photoNow: Boolean(before.it.photoUrl), dishIsOn: before.it.active ?? null } : { fontsNow: before.it.length };
      if (!args.confirm) return ok({ preview: true, ...about, ...now, note: `Nothing was sent. ${isDish ? `With confirm:true the file becomes the photo of the dish${before.it.photoUrl ? ', in the place of the one that stands there' : ''}. Everybody who has its address can open it.` : 'With confirm:true the font stands in the brand kit, for everybody who builds a page. HighLevel asks whether you may use it: pass fontRights: true when the user said so.'} This tool did not look at what the file shows.` });
      if (!isDish && args.fontRights !== true) return no('HighLevel takes a font only from somebody who may use it, and nobody said so', 'Ask the user whether they may use this font on websites. Then pass fontRights: true.');

      const form = new FormData(); form.append(isDish ? 'photo' : 'file', new Blob([f.bytes], { type: f.contentType }), f.name);
      const up = await gw.call('POST', isDish ? `/restaurants/menus/items/${e(dish)}/photo?locationId=${e(loc)}` : `/brand-boards/custom-fonts/${e(loc)}`, form, host); if (!up.ok) return fromHttp(up.status, up.json);
      const after = await read(); if (after.failure) return fail(CODES.VERIFY_UNCLEAR, 'HighLevel took the file, and nobody could read the place after it.', 'Look at the place in HighLevel before you send it again.');
      const plain = (u) => String(u ?? '').split('?')[0];
      // A new signature in the address of the old photo is no new photo.
      if (isDish && after.it.photoUrl && after.it.photoUrl !== before.it.photoUrl && plain(after.it.photoUrl) === plain(before.it.photoUrl)) return fail(CODES.VERIFY_UNCLEAR, 'HighLevel took the file, and the photo of the dish has the same address as before, only with another ending. So nobody can say from the read that it is the new one.', 'Look at the dish in HighLevel before you send it again.');
      if (isDish) { const url = after.it.photoUrl; return url && url !== before.it.photoUrl ? ok({ uploaded: true, ...about, dish: now.dish, photoUrl: url, note: 'The read after it shows a new photo at the dish.' }) : fail(CODES.VERIFY_FAILED, 'HighLevel took the file, and the read after it shows no new photo at the dish.', 'Look at the dish in HighLevel before you send it again.'); }
      const had = new Set(before.it.map((x) => x.id ?? x._id)), told = [inner(up.json), inner(up.json).font, inner(up.json).customFont].map((x) => x?.id ?? x?._id).find((x) => typeof x === 'string'), all = (after.it ?? []).filter((x) => !had.has(x.id ?? x._id)), fresh = told === undefined ? all : all.filter((x) => (x.id ?? x._id) === told);      // the answer of the upload names our font, when it names one
      if (fresh.length !== 1) return fail(CODES.VERIFY_UNCLEAR, `HighLevel took the font, and the read after it shows ${told === undefined ? `${fresh.length} new fonts, not one` : 'no font with the id that the upload gave'}.`, 'Look at the fonts in the brand kit before you send it again.');
      return ok({ uploaded: true, ...about, fontId: fresh[0].id ?? fresh[0]._id, shown: { name: fresh[0].name ?? null, family: fresh[0].family ?? null, format: fresh[0].format ?? null }, note: 'The read after it shows the new font. HighLevel takes its name from the file itself, not from the name of the file.' });
    }, args),
  }];
}
