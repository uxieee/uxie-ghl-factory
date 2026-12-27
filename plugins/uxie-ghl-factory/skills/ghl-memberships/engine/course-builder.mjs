import { accessSync, constants, statSync } from 'node:fs';
import { extname, isAbsolute, resolve } from 'node:path';
import { GhlMembershipsApi, MATERIAL_ENDINGS, SOUNDS, VIDEO_ENDINGS, materialKind } from './api.mjs';
import { Assessments } from './assessments.mjs';
import { Credentials } from './credentials.mjs';
import { Members, grantMail } from './members.mjs';

const LESSON_TYPES = ['lesson', 'quiz', 'assignment'];

// Known spec keys, per level. An unrecognised key is REJECTED at validation rather than
// ignored — LIVE-CAUGHT 2026-07-21 (GROM AU): a spec whose lessons carried `body` instead
// of `text` previewed as `valid: true, errors: []`, then built two lessons with EMPTY
// bodies. The failure only surfaced in post-build verification, i.e. after the objects
// already existed on the account. A preview that green-lights a broken spec is worse than
// no preview: it is the confirm gate telling you it is safe to proceed.
// Derived from what the engine ACTUALLY reads (grep of `lesson.` / `chapter.` / `spec.` /
// `question.` across engine/*.mjs) cross-checked against references/course-spec.md and
// example-spec.json — NOT guessed. Guessing here is worse than not guarding: a key the
// engine honours but this list omits would be rejected as "unknown" and break valid specs.
const KNOWN_KEYS = {
  spec: ['locationId', 'course', 'theme', 'offer', 'credential', 'chapters', 'enroll'],
  course: ['title', 'description'],
  chapter: ['title', 'description', 'dripDays', 'lessons'],
  // `awardCredential` is authored in the shipped example spec but is consumed indirectly,
  // so a grep of `lesson.*` misses it — the example-spec regression test below is what
  // catches an over-strict list. Do not narrow this without re-running that test.
  lesson: ['title', 'text', 'type', 'video', 'audio', 'files', 'embed', 'questions',
    'visibility', 'awardCredential'],
  question: ['title', 'options', 'questionType', 'explanation'],
  // Sub-object keys, derived the same way (grep of engine reads cross-checked against
  // references/course-spec.md + example-spec.json). Without these, the same silent-typo
  // class this guard exists to stop still slips through the sub-objects — e.g.
  // `theme.brandColour` would no-op with no error (review MF2). `offer` also honours
  // `title`/`currency`, read by the engine though absent from the doc example.
  offer: ['type', 'title', 'currency', 'publish', 'amount', 'interval', 'intervalCount',
    'setupFee', 'trialDays', 'numberOfPayments', 'isLivePaymentMode'],
  theme: ['name', 'templateId', 'brandColor', 'heroTitleColor', 'instructor'],
  instructor: ['name', 'title', 'bio'],
  credential: ['title', 'type'],
};

// Friendly spec value -> the wire enum from models/Offer.ts. Both spellings accepted so
// existing specs keep working; `one_time`/`recurring` are aliases, not wire values.
const OFFER_TYPE_WIRE = {
  free: 'free',
  one_time: 'onetime',
  onetime: 'onetime',
  recurring: 'subscription',
  subscription: 'subscription',
  multiple: 'multiple',
};

function checkKeys(obj, allowed, at, errors, hints = {}) {
  if (!obj || typeof obj !== 'object' || Array.isArray(obj)) return;
  for (const key of Object.keys(obj)) {
    if (allowed.includes(key)) continue;
    const hint = hints[key] ? ` — did you mean "${hints[key]}"?` : '';
    errors.push(`${at} has unknown key "${key}"${hint}. Known keys: ${allowed.join(', ')}. `
      + 'Unknown keys are not silently ignored: they would build an object missing that content.');
  }
}

// Near-miss keys seen in the wild, mapped to what the author almost certainly meant.
const LESSON_KEY_HINTS = { body: 'text', html: 'text', content: 'text', description: 'text' };
const THEME_KEY_HINTS = { brandColour: 'brandColor', color: 'brandColor', accentColor: 'brandColor' };

export function validateCourseSpec(spec, { requireAbsoluteMediaPaths = false } = {}) {
  const errors = [];
  if (!spec || typeof spec !== 'object' || Array.isArray(spec)) {
    return ['spec must be an object'];
  }
  checkKeys(spec, KNOWN_KEYS.spec, 'spec', errors);
  checkKeys(spec.course, KNOWN_KEYS.course, 'spec.course', errors);
  if (!spec.course?.title) errors.push('course.title is required');
  if (!Array.isArray(spec.chapters) || !spec.chapters.length) {
    errors.push('chapters[] must be non-empty');
  }

  (spec.chapters || []).forEach((chapter, chapterIndex) => {
    checkKeys(chapter, KNOWN_KEYS.chapter, `chapters[${chapterIndex}]`, errors);
    if (!chapter.title) errors.push(`chapters[${chapterIndex}].title is required`);
    if (chapter.lessons !== undefined && !Array.isArray(chapter.lessons)) {
      errors.push(`chapters[${chapterIndex}].lessons must be an array`);
      return;
    }
    (chapter.lessons || []).forEach((lesson, lessonIndex) => {
      const at = `chapters[${chapterIndex}].lessons[${lessonIndex}]`;
      checkKeys(lesson, KNOWN_KEYS.lesson, at, errors, LESSON_KEY_HINTS);
      if (!lesson.title) errors.push(`${at}.title is required`);
      if (lesson.type && !LESSON_TYPES.includes(lesson.type)) {
        errors.push(`${at}.type must be ${LESSON_TYPES.join('|')} — content_type is a closed enum; embed/html/pdf/text are not lesson types`);
      }
      if (lesson.type === 'quiz' && lesson.questions) {
        if (!Array.isArray(lesson.questions)) errors.push(`${at}.questions must be an array`);
        else lesson.questions.forEach((question, questionIndex) => {
          const questionAt = `${at}.questions[${questionIndex}]`;
          checkKeys(question, KNOWN_KEYS.question, questionAt, errors);
          if (!question.title) errors.push(`${questionAt}.title is required`);
          if (!Array.isArray(question.options) || question.options.length < 2) {
            errors.push(`${questionAt}.options needs >= 2 entries`);
          } else if (!question.options.some((option) => option.isCorrect)) {
            errors.push(`${questionAt} has no correct option (set isCorrect on at least one)`);
          }
          if (question.questionType && !['single', 'multiple'].includes(question.questionType)) {
            errors.push(`${questionAt}.questionType must be single|multiple`);
          }
        });
      }
      if (lesson.embed && !lesson.embed.src && !lesson.embed.iframe) {
        errors.push(`${at}.embed needs either {src,width,height} or {iframe:"<iframe ...>"}`);
      }
      if (lesson.embed && (lesson.video || lesson.audio)) {
        errors.push(`${at} cannot combine embed with video or audio`);
      }
      if (lesson.video && lesson.audio) errors.push(`${at} cannot have both video and audio`);

      // One path is a text, several files are a list. Anything else went through the look and stopped the build in the middle.
      if (lesson.files !== undefined && lesson.files !== null && !Array.isArray(lesson.files)) errors.push(`${at}.files must be a list of paths`);
      for (const [key, endings] of [['video', VIDEO_ENDINGS], ['audio', Object.keys(SOUNDS)]]) {
        const path = lesson[key]; if (path === undefined || path === null || path === '') continue;
        if (typeof path !== 'string' || !path) errors.push(`${at}.${key} must be the path of one file, as a text`);
        else if (!endings.includes(extname(path).toLowerCase())) errors.push(`${at}.${key}: "${path}" is no ${key} file that this command knows; it takes ${endings.join(', ')}`);
      }
      for (const file of Array.isArray(lesson.files) ? lesson.files : []) {
        if (typeof file !== 'string' || !materialKind(file)) errors.push(`${at}.files: a lesson takes no file like ${JSON.stringify(file)}; it takes ${MATERIAL_ENDINGS.join(', ')}. Put another file in a media library and link it in the text`);
      }
      if (requireAbsoluteMediaPaths) {
        const paths = [lesson.video, lesson.audio, ...(Array.isArray(lesson.files) ? lesson.files : [])]
          .filter((value) => typeof value === 'string' && value.length > 0);
        for (const mediaPath of paths) {
          if (!isAbsolute(mediaPath)) {
            errors.push(`${at} local media path "${mediaPath}" must be an absolute local path when invoked through MCP`);
            continue;
          }
          // Looked at before anything is made: a missing file would stop the build in the middle, with half a course in the account.
          let bytes = -1;
          try { const s = statSync(mediaPath); accessSync(mediaPath, constants.R_OK); bytes = s.isFile() ? s.size : -1; } catch { /* not there, or nobody may read it */ }
          if (bytes < 0) errors.push(`${at} local file "${mediaPath}" is not there, it is no file, or this program may not read it`);
          else if (bytes === 0) errors.push(`${at} local file "${mediaPath}" is empty`);
        }
      }
    });
  });

  // Sub-object key guards (MF2). `offer: null` means "no offer" and checkKeys skips non-objects.
  checkKeys(spec.offer, KNOWN_KEYS.offer, 'spec.offer', errors);
  checkKeys(spec.theme, KNOWN_KEYS.theme, 'spec.theme', errors, THEME_KEY_HINTS);
  checkKeys(spec.theme?.instructor, KNOWN_KEYS.instructor, 'spec.theme.instructor', errors);
  checkKeys(spec.credential, KNOWN_KEYS.credential, 'spec.credential', errors);

  // Spec vocabulary is the friendly one; OFFER_TYPE_WIRE maps it to the enum the API
  // actually accepts. Paid offers were blocked here until 2026-08-24 with the reason
  // "returns 500 without a payment provider" — that was WRONG. The 500 came from sending
  // one_time/recurring, which are not the wire values. Live-proven both ways.
  const offerType = spec.offer?.type;
  if (offerType && !Object.hasOwn(OFFER_TYPE_WIRE, offerType)) {
    errors.push(`offer.type must be one of ${Object.keys(OFFER_TYPE_WIRE).join('|')}`);
  }
  if (offerType && offerType !== 'free' && !(spec.offer?.amount > 0)) {
    errors.push(`offer.type "${offerType}" requires offer.amount > 0`);
  }
  if (offerType && offerType !== 'free' && !spec.offer?.currency) {
    errors.push(`offer.type "${offerType}" requires offer.currency`);
  }
  if (spec.offer?.interval && OFFER_TYPE_WIRE[offerType] !== 'subscription') {
    errors.push('offer.interval only applies to a recurring/subscription offer');
  }
  if (spec.credential && !spec.credential.title) {
    errors.push('credential.title is required when credential is present');
  }
  if (spec.enroll && !Array.isArray(spec.enroll)) {
    errors.push('enroll must be an array of contactIds');
  }
  return errors;
}

export function estimateCourseSeconds(spec) {
  let seconds = 10;
  for (const chapter of spec?.chapters || []) {
    seconds += 2;
    for (const lesson of chapter.lessons || []) {
      seconds += 2;
      if (lesson.video || lesson.audio) seconds += 12;
      seconds += (lesson.files || []).length * 5;
      if (lesson.questions?.length) seconds += 2;
    }
  }
  if (spec?.credential) seconds += 4;
  if (spec?.enroll?.length) seconds += 3 + spec.enroll.length;
  if (spec?.theme) seconds += 6;
  return seconds;
}

export function previewCourseSpec(spec, options = {}) {
  const errors = validateCourseSpec(spec, options);
  const chapters = Array.isArray(spec?.chapters) ? spec.chapters : [];
  const lessons = chapters.flatMap((chapter) => Array.isArray(chapter.lessons) ? chapter.lessons : []);
  const quizzes = lessons.filter((lesson) => lesson.type === 'quiz');
  const assignments = lessons.filter((lesson) => lesson.type === 'assignment');
  const ordinaryLessons = lessons.filter((lesson) => !['quiz', 'assignment'].includes(lesson.type));
  const localMedia = lessons.flatMap((lesson) => [
    lesson.video ? { kind: 'video', path: lesson.video, lesson: lesson.title } : null,
    lesson.audio ? { kind: 'audio', path: lesson.audio, lesson: lesson.title } : null,
    ...(Array.isArray(lesson.files)
      ? lesson.files.map((path) => ({ kind: 'material', path, lesson: lesson.title }))
      : []),
  ].filter(Boolean));

  return {
    valid: errors.length === 0,
    errors,
    estimatedSeconds: estimateCourseSeconds(spec),
    wouldCreate: {
      counts: {
        courses: spec?.course?.title ? 1 : 0,
        chapters: chapters.length,
        lessons: ordinaryLessons.length,
        quizzes: quizzes.length,
        assignments: assignments.length,
        offers: spec?.offer === null ? 0 : 1,
        credentialTemplates: spec?.credential ? 1 : 0,
        credentialAttachments: spec?.credential ? 1 : 0,
        themes: spec?.theme ? 1 : 0,
        enrollments: Array.isArray(spec?.enroll) ? spec.enroll.length : 0,
      },
      courseTitle: spec?.course?.title ?? null,
      chapterTitles: chapters.map((chapter) => chapter.title ?? null),
      lessonTitles: ordinaryLessons.map((lesson) => lesson.title ?? null),
      quizTitles: quizzes.map((lesson) => lesson.title ?? null),
      assignmentTitles: assignments.map((lesson) => lesson.title ?? null),
      offer: spec?.offer === null ? null : {
        type: spec?.offer?.type ?? 'free',
        wire: OFFER_TYPE_WIRE[spec?.offer?.type ?? 'free'] ?? null,
        publish: spec?.offer?.publish === true,
      },
      credential: spec?.credential
        ? { title: spec.credential.title ?? null, type: spec.credential.type ?? 'certificate' }
        : null,
      embeds: ordinaryLessons.filter((lesson) => lesson.embed).length,
      localMedia,
    },
    notes: [
      'Preview only: validation and counts perform no account calls.',
      'Paid offers use the wire enum onetime|subscription; one_time/recurring are spec aliases.',
      'Embeds are lesson.embed on a video post followed by PUT embedJson; embed is not a content_type.',
      ...(Array.isArray(spec?.enroll) && spec.enroll.length ? [`enroll: ${grantMail(spec.enroll.length === 1 ? '1 person' : `${spec.enroll.length} people`)}`] : []),
    ],
  };
}

/**
 * Visibility of a chapter and of the items in it. DRAFT by default (w8-11, Xander approved): nothing is published unless the spec
 * says so. A chapter is published only when the spec publishes it or one of its lessons (bl-796 kept: a published lesson stays
 * published). An item (lesson, quiz, assignment) is published only when the spec marks it published; an unmarked item is a draft
 * even inside a published chapter.
 */
export function chapterVisibility(chapter) {
  const asked = chapter.visibility === 'published' || (chapter.lessons || []).some((lesson) => lesson.visibility === 'published');
  return asked ? 'published' : 'draft';
}
export function itemVisibility(chapter, item) {
  return item.visibility === 'published' ? 'published' : 'draft';
}

export async function buildCourse({
  gw,
  spec,
  specDir = process.cwd(),
  log = () => {},
  requireAbsoluteMediaPaths = false,
}) {
  const preview = previewCourseSpec(spec, { requireAbsoluteMediaPaths });
  const built = { locationId: gw?.loc ?? null, chapters: [] };
  const verification = { problems: 0, checks: [] };
  if (!preview.valid) {
    return {
      ok: false,
      preview,
      built,
      verification,
      failurePhase: 'validation',
      writeOutcomeAmbiguous: false,
      error: null,
    };
  }

  const api = new GhlMembershipsApi({ gw });
  const assessments = new Assessments(api);
  const credentials = new Credentials(api);
  const members = new Members(api);
  let failurePhase = 'initialize';
  let currentOperationWasWrite = false;
  const phase = (name, write = true) => {
    failurePhase = name;
    currentOperationWasWrite = write;
  };

  try {
    let certificateTemplateId = null;
    if (spec.credential) {
      phase('credential_template_create');
      const template = await credentials.createTemplate({
        title: spec.credential.title,
        type: spec.credential.type || 'certificate',
      });
      certificateTemplateId = template._id;
      built.credentialTemplateId = template._id;
      log(`+ credential template "${spec.credential.title}" -> ${template._id}`);
    }

    phase('product_create');
    const product = await api.createProduct(spec.course);
    built.productId = product.id;
    log(`+ course "${spec.course.title}" -> ${product.id}`);

    for (const [chapterIndex, chapter] of spec.chapters.entries()) {
      phase('category_create');
      const category = await api.createCategory({
        title: chapter.title,
        productId: product.id,
        sequenceNo: chapterIndex,
        dripDays: chapter.dripDays ?? 0,
        description: chapter.description ?? '',
        visibility: chapterVisibility(chapter),
      });
      const chapterOutput = { id: category.id, title: chapter.title, lessons: [] };
      built.chapters.push(chapterOutput);
      log(`  + chapter "${chapter.title}" -> ${category.id}${chapter.dripDays ? ` (drip ${chapter.dripDays}d)` : ''}`);

      for (const [lessonIndex, lesson] of (chapter.lessons || []).entries()) {
        const type = lesson.type || 'lesson';
        if (type === 'quiz') {
          phase('quiz_post_create');
          const post = await api.createPost({
            title: lesson.title,
            description: lesson.text || '',
            categoryId: category.id,
            productId: product.id,
            sequenceNo: lessonIndex,
            contentType: 'quiz',
            visibility: itemVisibility(chapter, lesson),
          });
          const output = { type, postId: post.id, quizId: null, title: lesson.title, questionCount: 0 };
          chapterOutput.lessons.push(output);
          phase('quiz_create');
          await api.req('POST', `${api.M}/assessments/quiz`, {
            title: lesson.title,
            postId: post.id,
            productId: product.id,
          });
          phase('quiz_read', false);
          const quiz = await assessments.getQuizByPost(post.id);
          output.quizId = quiz.id;
          if (lesson.questions?.length) {
            phase('quiz_questions_create');
            await assessments.addQuestions(quiz.id, lesson.questions);
            output.questionCount = lesson.questions.length;
          }
          log(`    + quiz "${lesson.title}" -> ${quiz.id} (${output.questionCount} question(s))`);
          continue;
        }

        if (type === 'assignment') {
          phase('assignment_post_create');
          const post = await api.createPost({
            title: lesson.title,
            description: lesson.text || '',
            categoryId: category.id,
            productId: product.id,
            sequenceNo: lessonIndex,
            contentType: 'assignment',
            visibility: itemVisibility(chapter, lesson),
          });
          const output = { type, postId: post.id, assignmentId: null, title: lesson.title };
          chapterOutput.lessons.push(output);
          phase('assignment_create');
          await api.req('POST', `${api.M}/assessments/assignment`, {
            title: lesson.title,
            postId: post.id,
            productId: product.id,
          });
          phase('assignment_read', false);
          const assignment = await assessments.getAssignmentByPost(post.id);
          output.assignmentId = assignment.id;
          log(`    + assignment "${lesson.title}" -> ${assignment.id}`);
          continue;
        }

        const contentType = lesson.video ? 'video' : (lesson.audio ? 'audio' : undefined);
        const embed = lesson.embed
          ? (lesson.embed.iframe ? GhlMembershipsApi.parseIframe(lesson.embed.iframe) : lesson.embed)
          : null;
        phase('lesson_create');
        const post = await api.createPost({
          title: lesson.title,
          description: lesson.text || '',
          categoryId: category.id,
          productId: product.id,
          sequenceNo: lessonIndex,
          contentType,
          visibility: itemVisibility(chapter, lesson),
          embed,
        });
        const output = { type, postId: post.id, title: lesson.title, embed: !!embed, hasText: !!lesson.text, fileCount: (lesson.files || []).length };   // bl-1402: verification checks text only when the spec wrote it
        chapterOutput.lessons.push(output);
        log(`    + lesson "${lesson.title}" -> ${post.id} (${embed ? 'embed' : (contentType || 'text')})`);

        if (embed) {
          phase('lesson_embed_put');
          const persisted = await api.setEmbed(post.id, embed);
          log(`        embed ${persisted.embedJson?.src ? 'OK' : 'FAILED'} (${embed.src})`);
        }

        const mediaPath = lesson.video || lesson.audio;
        if (mediaPath) {
          phase('media_upload');
          // Audio has its own rail (signed-url type audios + POST /audios); it is NOT the video rail (bl-1396).
          const { licenseId } = await (lesson.audio ? api.uploadAudio : api.uploadVideo).call(api, {
            filePath: resolve(specDir, mediaPath),
            postId: post.id,
            title: lesson.title,
          });
          output.licenseId = licenseId;
          output.mediaKind = lesson.audio ? 'audio' : 'video';   // bl-1398: verification checks the matching post field
          log(`        media ${mediaPath} uploaded (license ${licenseId})`);
        }
        for (const [fileIndex, filePath] of (lesson.files || []).entries()) {
          phase('material_upload');
          await api.uploadMaterial({
            filePath: resolve(specDir, filePath),
            postId: post.id,
            sequenceNo: fileIndex + 1,
          });
          log(`        file  ${filePath} attached`);
        }
      }
    }

    if (spec.offer !== null) {
      const offerSpec = spec.offer || {};
      phase('offer_create');
      const wireType = OFFER_TYPE_WIRE[offerSpec.type ?? 'free'];
      const offer = await api.createOffer({
        title: offerSpec.title || spec.course.title,
        productIds: [product.id],
        type: wireType,
        amount: offerSpec.amount ?? 0,
        currency: offerSpec.currency,   // no default for paid offers: api.createOffer refuses a paid offer without one (w8-7)
        interval: offerSpec.interval,
        intervalCount: offerSpec.intervalCount,
        setupFee: offerSpec.setupFee,
        trialDays: offerSpec.trialDays,
        numberOfPayments: offerSpec.numberOfPayments,
        isLivePaymentMode: offerSpec.isLivePaymentMode,
      });
      built.offerId = offer.id;
      if (offerSpec.publish === true) {
        phase('offer_publish');
        await members.publishOffer(offer.id);
        log(`+ offer (${offerSpec.type ?? 'free'}, published) -> ${offer.id}`);
      } else {
        log(`+ offer (free, draft) -> ${offer.id}`);
      }
    }

    if (spec.theme) {
      const { brandColor, heroTitleColor, instructor } = spec.theme;
      phase('theme_apply');
      const { themeId } = await api.applyTheme({
        productId: product.id,
        templateId: spec.theme.templateId || 'NeoClassic',
        name: spec.theme.name || `${spec.course.title} Theme`,
        mutate: (themeData) => {
          if (brandColor && themeData?.product?.layout?.colorTheme?.accentColor) {
            themeData.product.layout.colorTheme.accentColor.primaryAccent = brandColor;
          }
          if (heroTitleColor && themeData?.product?.hero?.courseInfo?.title) {
            themeData.product.hero.courseInfo.title.color = heroTitleColor;
          }
          if (instructor) {
            const block = (themeData?.product?.sidebar?.blocks || [])
              .find((candidate) => candidate.id === 'instructorBlock');
            if (block) {
              if (instructor.name) block.name.inputValue = instructor.name;
              if (instructor.title) block.title.inputValue = instructor.title;
              if (instructor.bio) block.bio.inputValue = instructor.bio;
            }
          }
        },
      });
      built.themeId = themeId;
      log(`+ theme applied -> ${themeId}`);
    }

    if (certificateTemplateId) {
      phase('credential_attachment_create');
      await credentials.attach({
        templateId: certificateTemplateId,
        productId: product.id,
        type: spec.credential.type || 'certificate',
        eventType: 'product_complete',
      });
      phase('credential_attachment_read', false);
      const attachments = await credentials.listAttachments(product.id);
      const count = (attachments.attachments || []).length;
      built.credentialAttached = count > 0;
      log(`+ credential auto-issue attached (event: product_complete) — ${count} attachment(s)`);
    }

    if (spec.enroll?.length && built.offerId) {
      // `attach-offer-user` answers 200 "successfully queued" for an empty body (live-proven —
      // see members.grantOffer), so what was ACCEPTED and what was ENROLLED are two different
      // lists and this reports them as two. `granted` is what we sent; `enrolled` is what the
      // user-progress read-back actually found, and only that one is a fact.
      built.granted = [];
      for (const contactId of spec.enroll) {
        phase('offer_grant');
        await members.grantOffer({ contactId, offerId: built.offerId });
        built.granted.push(contactId);
        log(`+ grant queued for contact ${contactId} (accepted — not yet proof)`);
      }
      phase('enrollment_read', false);
      let rows = [];
      try {
        rows = await members.waitForEnrollment(product.id, { timeoutMs: 25000, expectContactIds: built.granted });
      } catch (e) {
        // The wait names which contacts are missing; keep that rather than a bare count.
        rows = await members.productProgress(product.id).catch(() => []);
        if (!Array.isArray(rows)) rows = [];
        log(`  ⚠ ${e.message}`);
      }
      const present = new Set((rows).map(r => String(r?.contactId)));
      built.enrolled = built.granted.filter(id => present.has(String(id)));
      built.enrollmentUnconfirmed = built.granted.filter(id => !present.has(String(id)));
      built.enrollmentConfirmed = built.enrolled.length;
      log(built.enrollmentUnconfirmed.length === 0
        ? `  enrollment confirmed: ${built.enrolled.length} of ${built.granted.length} contact(s) present in user-progress`
        : `  enrollment CONFIRMED for ${built.enrolled.length} of ${built.granted.length}; still absent: ${built.enrollmentUnconfirmed.join(', ')} — the grant returns 200 whether or not it lands, so re-check user-progress rather than trusting it`);
    }

    for (const chapter of built.chapters) {
      for (const lesson of chapter.lessons) {
        if (lesson.type === 'quiz') {
          phase('quiz_questions_verify', false);
          const response = await assessments.getQuizQuestions(lesson.quizId);
          const count = Array.isArray(response) ? response.length : (response.questions || []).length;
          const passed = count === lesson.questionCount;
          verification.checks.push({ type: 'quiz', id: lesson.quizId, title: lesson.title, passed, expected: lesson.questionCount, observed: count });
          if (!passed) verification.problems++;
          continue;
        }
        if (lesson.type === 'assignment') {
          verification.checks.push({ type: 'assignment', id: lesson.assignmentId, title: lesson.title, passed: true });
          continue;
        }
        phase('lesson_verify', false);
        const full = await api.getPost(lesson.postId);
        // bl-1402 (live 2026-11-27, knowledge record 0e9f0a16b): a video-only lesson with its video bound answered ENGINE_ABORT.
        // (1) text: a lesson whose spec has no text stores description '', so text is only checked when the spec wrote text.
        // (2) playback: right after upload the media is bound but still transcoding, so the post has no asset_urls.url yet;
        //     a bound media object whose transcodingStatus is not finished/failed counts as playback pending, not failed.
        const boundMedia = lesson.mediaKind === 'audio' ? full.audio : full.video;
        const transcoding = String(boundMedia?.transcodingStatus ?? '').toLowerCase();
        const playbackPending = !!boundMedia?.id && transcoding !== '' && !/^(completed?|done|success|succeeded|ready|failed|error)$/.test(transcoding);
        const checks = {
          text: lesson.hasText === false ? true : !!full.description,
          // bl-1398: an audio lesson binds post.audio, not post.video (live 2026-11-27: every audio lesson failed 'media').
          media: lesson.licenseId ? !!boundMedia?.id : true,
          playback: lesson.licenseId ? (!!full.asset_urls?.url || playbackPending) : true,
          embed: lesson.embed ? !!full.embedJson?.src : true,
          files: lesson.fileCount ? (full.post_materials ?? []).length >= lesson.fileCount : true,
        };
        const failed = Object.entries(checks).filter(([, passed]) => !passed).map(([name]) => name);
        verification.checks.push({ type: 'lesson', id: lesson.postId, title: lesson.title, passed: failed.length === 0, failed, ...(lesson.licenseId && !full.asset_urls?.url && playbackPending ? { playbackPending: true, transcodingStatus: transcoding } : {}) });
        if (failed.length) verification.problems++;
      }
    }

    return {
      ok: verification.problems === 0,
      preview,
      built,
      verification,
      failurePhase: verification.problems ? 'verification' : null,
      writeOutcomeAmbiguous: false,
      error: null,
    };
  } catch (error) {
    return {
      ok: false,
      preview,
      built,
      verification,
      failurePhase,
      writeOutcomeAmbiguous: currentOperationWasWrite && !error?.gatewayResponse,
      error,
    };
  }
}
