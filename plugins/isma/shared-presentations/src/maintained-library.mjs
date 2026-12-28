import { digest } from './review.mjs';

const searches = new WeakSet();
const reviews = new WeakSet();
const approvals = new WeakSet();

function stop(code, message) {
  throw Object.assign(new Error(message), { code });
}

const identifier = value => typeof value === 'string' && /^[A-Za-z0-9_-]{1,220}$/.test(value);
const language = value => typeof value === 'string' && /^[a-z]{2,3}(?:-[a-zA-Z0-9]{2,8})*$/.test(value);
const hasText = value => typeof value === 'string' && value.trim().length > 0;
const phaseNumber = value => Number.isInteger(value) && value >= 1 && value <= 4;
const normalized = value => String(value || '').normalize('NFD').replace(/\p{M}/gu, '')
  .toLowerCase().replace(/[^\p{L}\p{N}]+/gu, ' ').trim();

function freeze(value) {
  if (value && typeof value === 'object' && !Object.isFrozen(value)) {
    Object.values(value).forEach(freeze);
    Object.freeze(value);
  }
  return value;
}

function sourceSettings(source) {
  const skipSlideNumbers = source?.skipSlideNumbers ?? [];
  if (!identifier(source?.presentationId) || !hasText(source.label) || !language(source.language)
      || !Array.isArray(skipSlideNumbers) || skipSlideNumbers.some(number => !Number.isInteger(number) || number < 1)) {
    stop('MAINTAINED_SOURCE_INVALID', 'Choose an authorized source with a label, language and valid slide exclusions.');
  }
  return {
    presentationId: source.presentationId,
    label: source.label.trim(),
    language: source.language,
    skipSlideNumbers: [...new Set(skipSlideNumbers)],
  };
}

function phaseSettings(phase) {
  if (!phaseNumber(phase?.phase) || !hasText(phase.anchor) || !hasText(phase.title)
      || !Array.isArray(phase.terms) || !phase.terms.length || phase.terms.some(term => !hasText(term) || !normalized(term))) {
    stop('MAINTAINED_PHASE_INVALID', 'Choose a plan phase with a named evidence anchor and relevant search terms.');
  }
  return {
    phase: phase.phase,
    anchor: phase.anchor.trim(),
    title: phase.title.trim(),
    terms: [...new Map(phase.terms.map(term => [normalized(term), String(term).trim()])).values()],
  };
}

async function currentOutline(client, presentationId) {
  const outline = await client.getLibraryOutline(presentationId);
  if (!outline || (outline.revisionId != null && !hasText(outline.revisionId))
      || !hasText(outline.modifiedAt) || !Number.isFinite(Date.parse(outline.modifiedAt))
      || !Array.isArray(outline.slides)
      || outline.slides.some(slide => !identifier(slide?.objectId) || !Number.isInteger(slide.slideNumber) || slide.slideNumber < 1
        || (slide.title != null && typeof slide.title !== 'string')
        || (slide.text != null && typeof slide.text !== 'string'))
      || new Set(outline.slides.map(slide => slide.objectId)).size !== outline.slides.length
      || new Set(outline.slides.map(slide => slide.slideNumber)).size !== outline.slides.length) {
    stop('MAINTAINED_OUTLINE_INVALID', 'The approved source did not return a complete, current slide inventory.');
  }
  return {
    revisionId: outline.revisionId ?? null,
    modifiedAt: outline.modifiedAt,
    slides: outline.slides.map(({ objectId, slideNumber, title, text }) =>
      ({ objectId, slideNumber, title: title ?? '', text: text ?? '' })),
  };
}

// A viewer may not receive revisionId. Require the current Drive modified time and verify the exact page fingerprint as well.
const outlineState = outline => ({ revisionId: outline.revisionId, modifiedAt: outline.modifiedAt });
const sameOutline = (source, outline) => source.revisionId === outline?.revisionId && source.modifiedAt === outline?.modifiedAt;
const editorialTitle = /^(?:agenda|table of contents|thank you|gracias|obrigado|appendix|apendice|cover|portada|internal(?: only| use)?|solo uso interno)$/u;
const disallowedTitle = /(?:internal use only|uso interno|do not share|no compartir)/u;
const termsMatching = (text, terms) => terms.filter(term => (' ' + normalized(text) + ' ').includes(' ' + normalized(term) + ' '));

export async function searchMaintainedLibrary({ sources, phases, client }) {
  if (!Array.isArray(sources) || !Array.isArray(phases) || !phases.length) {
    stop('MAINTAINED_SEARCH_INVALID', 'Provide authorized library sources and the customer plan phases to search.');
  }
  const eligibleSources = sources.map(sourceSettings);
  const targetPhases = phases.map(phaseSettings);
  if (new Set(eligibleSources.map(source => source.presentationId)).size !== eligibleSources.length
      || new Set(targetPhases.map(phase => phase.phase)).size !== targetPhases.length) {
    stop('MAINTAINED_SEARCH_DUPLICATE', 'Search each source and plan phase once.');
  }

  const examined = await Promise.all(eligibleSources.map(async source => ({
    ...source, ...await currentOutline(client, source.presentationId),
  })));
  const candidates = [];
  for (const source of examined) {
    for (const slide of source.slides) {
      const title = slide.title.trim() || slide.text.split(/\r?\n/).find(hasText)?.trim() || '';
      const normalizedTitle = normalized(title);
      if (!title || source.skipSlideNumbers.includes(slide.slideNumber)
          || editorialTitle.test(normalizedTitle) || disallowedTitle.test(normalizedTitle)) continue;
      for (const phase of targetPhases) {
        const titleMatches = termsMatching(title, phase.terms);
        const bodyMatches = termsMatching(slide.text, phase.terms);
        const matched = new Set([...titleMatches, ...bodyMatches]);
        if (!matched.size) continue;
        candidates.push({
          candidateRef: digest([source.presentationId, slide.objectId, phase.phase]),
          presentationId: source.presentationId, slideId: slide.objectId,
          sourceLabel: source.label, sourceLanguage: source.language,
          slideNumber: slide.slideNumber, title, phase: phase.phase, anchor: phase.anchor,
          matchedTerms: phase.terms.filter(term => matched.has(term)),
          score: matched.size + titleMatches.length * 3,
        });
      }
    }
  }
  candidates.sort((a, b) => a.phase - b.phase || b.score - a.score
    || a.sourceLabel.localeCompare(b.sourceLabel) || a.slideNumber - b.slideNumber);
  const result = freeze({
    sources: examined.map(({ slides, ...source }) => source), phases: targetPhases, candidates,
  });
  searches.add(result);
  return result;
}

export function publicMaintainedSearch(search) {
  if (!searches.has(search)) stop('MAINTAINED_SEARCH_REQUIRED', 'Run a current search of the approved library first.');
  return search.candidates.map(({ presentationId, slideId, score, ...card }) => card);
}

function stableValue(value) {
  if (Array.isArray(value)) return value.map(stableValue);
  if (!value || typeof value !== 'object') return value;
  return Object.fromEntries(Object.entries(value).flatMap(([key, child]) =>
    child === undefined || key === 'contentUrl' || key === 'thumbnailUrl' ? [] : [[key, stableValue(child)]]));
}

export function fingerprintMaintainedSlide(slide) {
  if (!slide || !identifier(slide.objectId) || !Array.isArray(slide.pageElements)
      || !slide.slideProperties || typeof slide.slideProperties !== 'object') {
    stop('MAINTAINED_SLIDE_INVALID', 'The source did not return the exact complete slide.');
  }
  const { objectId, pageElements, pageProperties, slideProperties } = slide;
  return 'sha256:' + digest(stableValue({ objectId, pageElements, pageProperties, slideProperties }));
}

function textTargets(slide) {
  const targets = [];
  function walk(elements) {
    for (const element of elements || []) {
      const text = (element.shape?.text?.textElements || [])
        .map(part => part.textRun?.content || '').join('').replace(/\n$/, '');
      if (text.trim()) targets.push({ objectId: element.objectId, label: element.title?.trim() || 'Text ' + (targets.length + 1), text });
      walk(element.elementGroup?.children);
    }
  }
  walk(slide.pageElements);
  return targets;
}

function reviewedLocalization(localization, sourceLanguage, targets) {
  if (localization === undefined || localization === null) return null;
  if (!language(localization.targetLanguage) || localization.targetLanguage.toLowerCase() === sourceLanguage.toLowerCase()
      || !Array.isArray(localization.replacements) || !localization.replacements.length
      || (localization.layoutDigest !== undefined && !/^(?:sha256:)?[a-f0-9]{64}$/.test(localization.layoutDigest))
      || Object.keys(localization).some(key => !['targetLanguage', 'replacements', 'layoutDigest'].includes(key))) {
    stop('MAINTAINED_LOCALIZATION_INVALID', 'Review the exact translation and its target language before selecting this slide.');
  }
  const originals = new Map(targets.map(target => [target.objectId, target.text]));
  const seen = new Set();
  for (const replacement of localization.replacements) {
    if (!replacement || Object.keys(replacement).some(key => !['objectId', 'text'].includes(key))
        || !originals.has(replacement.objectId) || seen.has(replacement.objectId)
        || !hasText(replacement.text) || /[\u0000-\u0008\u000b-\u001f]/u.test(replacement.text)
        || replacement.text.trim() === originals.get(replacement.objectId).trim()) {
      stop('MAINTAINED_LOCALIZATION_INVALID', 'Change only exact, distinct source text shapes and show the full replacement wording.');
    }
    seen.add(replacement.objectId);
  }
  return structuredClone(localization);
}

function reviewDigestOf({ baseRevision, selections, emptyReason }) {
  return digest({
    baseRevision, emptyReason,
    selections: selections.map(({ source, phase, anchor, reason, localization }) => ({ source, phase, anchor, reason, localization })),
  });
}

export async function prepareMaintainedReview({ search, selections, client, baseRevision, emptyReason = null }) {
  if (!searches.has(search)) stop('MAINTAINED_SEARCH_REQUIRED', 'Run a current search of the approved library first.');
  if (!Array.isArray(selections) || !(hasText(baseRevision) || Number.isInteger(baseRevision) && baseRevision >= 0)) {
    stop('MAINTAINED_REVIEW_INVALID', 'Review the selected slides for the current plan revision.');
  }
  if (emptyReason !== null && (selections.length || !hasText(emptyReason) || emptyReason.trim().length > 1500)) {
    stop('MAINTAINED_REVIEW_INVALID', 'Explain an empty selection only when the reviewed plan uses no maintained slides.');
  }
  const sourceById = new Map(search.sources.map(source => [source.presentationId, source]));
  const selectedPages = new Set();
  const inputs = selections.map(selection => {
    const candidate = search.candidates.find(item => item.presentationId === selection?.presentationId
      && item.slideId === selection.slideId && item.phase === selection.phase);
    const candidateKey = JSON.stringify([selection?.presentationId, selection?.slideId]);
    if (!candidate || !hasText(selection.reason) || selection.reason.trim().length > 1500 || selectedPages.has(candidateKey)) {
      stop('MAINTAINED_SELECTION_INVALID', 'Choose a distinct source slide from the current phase search and explain its relevance.');
    }
    selectedPages.add(candidateKey);
    return { candidate, reason: selection.reason.trim(), localization: selection.localization };
  });
  const selectedSources = [...new Set(inputs.map(({ candidate }) => candidate.presentationId))];
  await verifyOutlines(selectedSources.map(id => sourceById.get(id)), client);

  const reviewed = await Promise.all(inputs.map(async ({ candidate, reason, localization }) => {
    const source = sourceById.get(candidate.presentationId);
    const slide = await currentSlide(client, candidate.presentationId, candidate.slideId);
    const sourceText = textTargets(slide);
    return {
      source: {
        presentationId: candidate.presentationId, slideId: candidate.slideId,
        sourceLabel: source.label, sourceLanguage: source.language,
        slideNumber: candidate.slideNumber, title: candidate.title,
        ...outlineState(source), fingerprint: fingerprintMaintainedSlide(slide),
      },
      candidateRef: candidate.candidateRef, phase: candidate.phase, anchor: candidate.anchor,
      reason, localization: reviewedLocalization(localization, source.language, sourceText), sourceText, slide,
    };
  }));
  await verifyOutlines(selectedSources.map(id => sourceById.get(id)), client);
  const pending = { baseRevision, selections: reviewed, emptyReason: emptyReason?.trim() ?? null };
  const result = freeze({ ...pending, reviewDigest: reviewDigestOf(pending) });
  reviews.add(result);
  return result;
}

async function verifyOutlines(sources, client) {
  // A refresh only needs source versions. The selected native page is read separately.
  const current=await Promise.all(sources.map(source=>client.getLibraryVersion
    ?client.getLibraryVersion(source.presentationId)
    :currentOutline(client,source.presentationId)));
  if (sources.some((source, index) => !sameOutline(source, current[index]))) {
    stop('MAINTAINED_SOURCE_STALE', 'A maintained source revision changed. Search and review the current source again.');
  }
}

async function currentSlide(client, presentationId, slideId) {
  const slide = await client.getLibrarySlide(presentationId, slideId);
  if (slide?.objectId !== slideId) stop('MAINTAINED_SLIDE_INVALID', 'The source returned a different slide than the one selected.');
  fingerprintMaintainedSlide(slide);
  return structuredClone(slide);
}

export function publicMaintainedReview(review) {
  if (!reviews.has(review) && !approvals.has(review)) stop('MAINTAINED_REVIEW_REQUIRED', 'Prepare the exact source slides before review.');
  return {
    baseRevision: review.baseRevision, reviewDigest: review.reviewDigest, approved: approvals.has(review),
    emptyReason: review.emptyReason,
    selections: review.selections.map(({ candidateRef, source, phase, anchor, reason, sourceText, localization }) => {
      const { sourceLabel, sourceLanguage, slideNumber, title, modifiedAt, fingerprint } = source;
      const changes = new Map((localization?.replacements || []).map(({ objectId, text }) => [objectId, text]));
      return {
        candidateRef, sourceLabel, sourceLanguage, slideNumber, title, modifiedAt, fingerprint,
        phase, anchor, reason, targetLanguage: localization?.targetLanguage ?? null, layoutDigest: localization?.layoutDigest ?? null,
        sourceText: sourceText.map(({ objectId, label, text }) => ({
          label, text, replacement: changes.get(objectId) ?? null,
        })),
      };
    }),
  };
}

export function approveMaintainedReview({ review, approvedDigest }) {
  if (!reviews.has(review) || approvedDigest !== review.reviewDigest) {
    stop('MAINTAINED_REVIEW_APPROVAL_REQUIRED', 'Approve the exact reviewed slide selections, wording and source revisions.');
  }
  const result = freeze({ ...review, approvedDigest });
  approvals.add(result);
  return result;
}

export async function recheckMaintainedReview({ approval, client, baseRevision = approval?.baseRevision }) {
  if (!approvals.has(approval) || approval.approvedDigest !== reviewDigestOf(approval)) {
    stop('MAINTAINED_REVIEW_APPROVAL_REQUIRED', 'Use the exact reviewed and approved maintained slides.');
  }
  if (baseRevision !== approval.baseRevision) {
    stop('MAINTAINED_PLAN_CHANGED', 'The customer plan changed. Review these maintained slides against its current revision.');
  }
  const sources = [...new Map(approval.selections.map(selection => [selection.source.presentationId, selection.source])).values()];
  await verifyOutlines(sources, client);
  const selections = await Promise.all(approval.selections.map(async selection => {
    const { presentationId, slideId, fingerprint } = selection.source;
    const slide = await currentSlide(client, presentationId, slideId);
    if (fingerprintMaintainedSlide(slide) !== fingerprint) {
      stop('MAINTAINED_SLIDE_CHANGED', 'A selected slide changed. Review the current wording and design before importing.');
    }
    return { ...selection, slide };
  }));
  await verifyOutlines(sources, client);
  const result = freeze({ ...approval, selections });
  approvals.add(result);
  return result;
}
