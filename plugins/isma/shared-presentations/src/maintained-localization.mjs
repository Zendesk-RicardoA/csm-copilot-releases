import { createHash } from 'node:crypto';

// Plan localization on the native copy. All three pages are read from Google Slides.
const elementTypes = ['shape', 'image', 'line', 'elementGroup', 'table', 'video', 'wordArt', 'sheetsChart', 'speakerSpotlight'];
const textStyleFields = new Set(['backgroundColor', 'foregroundColor', 'bold', 'italic', 'fontFamily',
  'fontSize', 'baselineOffset', 'link', 'strikethrough', 'smallCaps', 'underline', 'weightedFontFamily']);
const fitLimitPt = 18;

function requireMatch(condition, message) {
  if (!condition) throw new Error('Maintained slide localization: ' + message);
}

function canonical(value) {
  if (Array.isArray(value)) return value.map(canonical);
  if (!value || typeof value !== 'object') return value;
  return Object.fromEntries(Object.keys(value).sort().map(key => [key, canonical(value[key])]));
}

function same(a, b) {
  return JSON.stringify(canonical(a)) === JSON.stringify(canonical(b));
}

function points(value, unit) {
  requireMatch(Number.isFinite(value) && (unit === 'PT' || unit === 'EMU' || (value === 0 && !unit)), 'Invalid native geometry.');
  return unit === 'EMU' ? value / 12700 : value;
}

function frame(element) {
  const t = element.transform || {};
  const dimensions = element.size ? [element.size.width, element.size.height].map(d => points(d?.magnitude, d?.unit)) : [];
  const linear = [t.scaleX ?? 1, t.scaleY ?? 1, t.shearX ?? 0, t.shearY ?? 0];
  requireMatch(linear.every(Number.isFinite), 'Invalid native transform.');
  return { dimensions, linear, origin: [points(t.translateX ?? 0, t.unit), points(t.translateY ?? 0, t.unit)] };
}

function near(a, b, tolerance) {
  return a.length === b.length && a.every((value, i) => Math.abs(value - b[i]) <= tolerance);
}

function elementProperties(element, type) {
  const value = { ...element[type] };
  delete value.contentUrl; // Google issues temporary download URLs for native assets.
  delete value.sourceUrl;
  if (type === 'shape') {
    delete value.text;
    if (value.placeholder) {
      value.placeholder = { ...value.placeholder };
      delete value.placeholder.parentObjectId;
    }
  }
  if (type === 'elementGroup') delete value.children;
  return { title: element.title || '', description: element.description || '', value };
}

function sameElementProperties(element, other, type, allowAutofitReset) {
  const before = elementProperties(element, type), after = elementProperties(other, type);
  if (same(before, after)) return true;
  if (!allowAutofitReset || type !== 'shape' || before.value.shapeProperties?.autofit?.autofitType !== 'SHAPE_AUTOFIT'
    || after.value.shapeProperties?.autofit?.autofitType !== 'NONE' || shapeText(element) === shapeText(other)) return false;
  // Google Slides deactivates autofit as a side effect of editing text.
  const allowed = structuredClone(before);
  allowed.value.shapeProperties.autofit.autofitType = 'NONE';
  return same(allowed, after);
}

function walkCorresponding(left, right, visit, { parent = '', allowAutofitReset = false } = {}) {
  requireMatch(Array.isArray(left) && Array.isArray(right) && left.length === right.length, 'Native element counts differ.');
  left.forEach((element, index) => {
    const other = right[index], position = parent + (index + 1);
    const types = elementTypes.filter(type => element?.[type]);
    requireMatch(types.length === 1 && elementTypes.filter(type => other?.[type]).join() === types[0],
      'Native element type or order changed at ' + position + '.');
    const [type] = types;
    requireMatch(sameElementProperties(element, other, type, allowAutofitReset),
      'Native element properties changed at ' + position + '.');
    visit(element, other, type, position);
    if (type === 'elementGroup') walkCorresponding(element.elementGroup.children, other.elementGroup.children, visit,
      { parent: position + '.', allowAutofitReset });
  });
}

function plain(text) {
  return text.replace(/\u000b/g, '\u2028');
}

function appendRun(paragraph, content, style) {
  if (!content) return;
  const previous = paragraph.runs.at(-1), start = paragraph.text.length;
  paragraph.text += content;
  if (previous && same(previous.style, style)) previous.end = paragraph.text.length;
  else paragraph.runs.push({ start, end: paragraph.text.length, style });
}

function textStructure(element) {
  const paragraphs = [{ start: 0, text: '', runs: [] }], markers = [];
  let length = 0, endedWithNewline = false;
  for (const entry of element.shape.text?.textElements || []) {
    if (entry.paragraphMarker) {
      const { style, bullet } = entry.paragraphMarker;
      markers.push({ style: style || {}, bullet: bullet ? { nestingLevel: bullet.nestingLevel ?? 0, glyph: bullet.glyph || '', bulletStyle: bullet.bulletStyle || {} } : null,
        listId: bullet?.listId });
      continue;
    }
    const run = entry.textRun;
    requireMatch(typeof run?.content === 'string', 'Only ordinary native text runs can be localized.');
    const content = plain(run.content), style = run.style || {};
    requireMatch(Object.keys(style).every(key => textStyleFields.has(key)), 'Unsupported native text style.');
    requireMatch((entry.startIndex ?? length) === length
      && (entry.endIndex ?? length + content.length) === length + content.length, 'Native text indexes are not contiguous.');
    const lines = content.split('\n');
    for (const [index, segment] of lines.entries()) {
      if (index) {
        length++;
        paragraphs.push({ start: length, text: '', runs: [] });
      }
      appendRun(paragraphs.at(-1), segment, style);
      length += segment.length;
    }
    if (content) endedWithNewline = content.endsWith('\n');
  }
  if (endedWithNewline) paragraphs.pop(); // Slides adds an implicit final newline to the shape.
  const listOrder = new Map();
  const structure = markers.map(({ listId, ...marker }) => {
    if (listId && !listOrder.has(listId)) listOrder.set(listId, listOrder.size + 1);
    return { ...marker, list: listOrder.get(listId) || 0 };
  });
  requireMatch(!markers.length || markers.length === paragraphs.length, 'Native paragraph markers do not match the text.');
  return { paragraphs, structure };
}

function shapeText(element) {
  return textStructure(element).paragraphs.map(p => p.text).join('\n');
}

function linkTargets(layout) {
  return [...new Set(layout.paragraphs.flatMap(p => p.runs)
    .filter(run => run.style.link)
    .map(run => JSON.stringify(canonical(run.style.link))))].sort();
}

function range(startIndex, endIndex) {
  return { type: 'FIXED_RANGE', startIndex, endIndex };
}

function localizeShape(objectId, base, localized) {
  requireMatch(base.paragraphs.length === localized.paragraphs.length && same(base.structure, localized.structure),
    'The approved localization changed paragraph or bullet formatting.');
  requireMatch(same(linkTargets(base), linkTargets(localized)), 'The approved localization changed a hyperlink target.');
  const requests = [];
  for (let index = base.paragraphs.length - 1; index >= 0; index--) {
    const original = base.paragraphs[index], next = localized.paragraphs[index];
    if (original.text === next.text && same(original.runs, next.runs)) continue;
    if (original.text !== next.text) {
      requireMatch(!/[\u0000-\u0008\u000c-\u001f]/.test(next.text), 'The localized text contains unsupported characters.');
      // Insert before deleting so the native paragraph, bullets and styles remain in place.
      if (next.text) requests.push({ insertText: { objectId, insertionIndex: original.start, text: next.text } });
      if (original.text) requests.push({ deleteText: { objectId,
        textRange: range(original.start + next.text.length, original.start + next.text.length + original.text.length) } });
    }
    const previousStyles = original.runs.flatMap(run => Object.keys(run.style));
    for (const run of next.runs) {
      const fields = [...new Set([...previousStyles, ...Object.keys(run.style), 'link'])].sort().join(',');
      requests.push({ updateTextStyle: { objectId, textRange: range(original.start + run.start, original.start + run.end),
        style: run.style, fields } });
    }
  }
  return requests;
}

function fitTransform(base, target, type, translated, objectId) {
  requireMatch(near(base.dimensions, target.dimensions, .01) && near(base.linear, target.linear, .000001),
    'The reviewed target changes the size, rotation, or scale of a native element.');
  if (near(base.origin, target.origin, .02)) return null;
  const delta = target.origin.map((value, i) => value - base.origin[i]);
  requireMatch(type === 'shape' && translated && Math.hypot(...delta) <= fitLimitPt,
    'The reviewed target moves an element beyond the allowed text fit adjustment.');
  const [scaleX, scaleY, shearX, shearY] = target.linear;
  const [translateX, translateY] = target.origin;
  return { updatePageElementTransform: { objectId, applyMode: 'ABSOLUTE',
    transform: { scaleX, scaleY, shearX, shearY, translateX, translateY, unit: 'PT' } } };
}

function verifyEquivalent(left, right) {
  walkCorresponding(left?.pageElements, right?.pageElements, (a, b, type, position) => {
    const aFrame = frame(a), bFrame = frame(b);
    requireMatch(near(aFrame.dimensions, bFrame.dimensions, .01) && near(aFrame.linear, bFrame.linear, .000001)
      && near(aFrame.origin, bFrame.origin, .02), 'Native element geometry differs at ' + position + '.');
    if (type === 'shape') requireMatch(same(textStructure(a), textStructure(b)), 'Native text or styles differ at ' + position + '.');
  });
}

export function buildMaintainedLocalization({ sourceSlide, importedSlide, localizedSlide }) {
  verifyEquivalent(sourceSlide, importedSlide);
  const requests = [], objectIds = new Set();
  walkCorresponding(importedSlide.pageElements, localizedSlide?.pageElements, (copied, localized, type) => {
    const objectId = copied.objectId;
    requireMatch(typeof objectId === 'string' && objectId && !objectIds.has(objectId), 'The copied element has no unique native ID.');
    objectIds.add(objectId);
    const edits = type === 'shape' ? localizeShape(objectId, textStructure(copied), textStructure(localized)) : [];
    const transform = fitTransform(frame(copied), frame(localized), type, edits.length > 0, objectId);
    requests.push(...edits);
    if (transform) requests.push(transform);
  }, { allowAutofitReset: true });
  return requests;
}

export function verifyMaintainedLocalization({ localizedSlide, renderedSlide }) {
  verifyEquivalent(localizedSlide, renderedSlide);
  return true;
}

export function buildMaintainedLocalizationApproval({ sourceSlide, localizedSlide, targetLanguage }) {
  requireMatch(typeof targetLanguage === 'string' && /^[a-z]{2,3}(?:-[A-Z]{2})?$/.test(targetLanguage), 'Supply the approved target language.');
  const requests = buildMaintainedLocalization({ sourceSlide, importedSlide: sourceSlide, localizedSlide });
  const replacements = [];
  walkCorresponding(sourceSlide.pageElements, localizedSlide.pageElements, (source, localized, type) => {
    if (type !== 'shape') return;
    const text = shapeText(localized);
    if (shapeText(source) !== text) replacements.push({ objectId: source.objectId, text });
  }, { allowAutofitReset: true });
  requireMatch(replacements.length > 0, 'No reviewed translation was found.');
  const layoutDigest = createHash('sha256').update(JSON.stringify(canonical(requests))).digest('hex');
  return { targetLanguage, replacements, layoutDigest };
}
