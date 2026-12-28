// Generated from the approved renderer pure trend functions. No connectors or source identifiers.
import Native from './native-contract-runtime.mjs';
import {deckLanguage,formatDeckNumber} from './deck-language.mjs';
const CSMNativeContract=Native;

/** Use the full-width trend layout while preserving the original native series targets. */
export function ticketTrendBand(slide) {
  const nodes=structuredClone(slide.nodes);
  const byKey=key=>nodes.find(node=>node.key===key);
  const byField=field=>nodes.find(node=>node.field===field);
  const bySeries=target=>nodes.find(node=>node.series?.field==='volume_trend_series'&&node.series.target===target);
  const move=(node,x,y,w,h)=>{
    node.transform={scaleX:w/node.size.width.magnitude,scaleY:h/node.size.height.magnitude,
      shearX:0,shearY:0,translateX:x,translateY:y,unit:'PT'};
    return node;
  };
  const align=(node,alignment)=>{
    node.text.paragraphStyle.alignment=alignment;
    return node;
  };

  const plotLeft=37,plotWidth=652,plotTop=121,zero=231;
  const center=index=>plotLeft+(index+0.5)*plotWidth/12;
  const barWidth=24.5;
  for(let i=0;i<12;i++){
    const bar=move(bySeries('point_'+(i+1)),center(i)-barWidth/2,plotTop+4,barWidth,zero-plotTop-4);
    bar.cornerRadiusPt=2.5;
    move(bySeries('value_'+(i+1)),center(i)-20,plotTop-14,40,14);
  }
  move(byKey('s05_slide_7'),399,98,8.5,8.5);
  move(byField('current_series_label'),412,94,126,18);
  move(bySeries('line_1'),543,102.5,14.5,0);
  move(byField('prior_series_label'),562,94,127,18);
  for(let i=0;i<4;i++)move(bySeries('line_'+(i+2)),plotLeft,zero-(i+1)*(zero-plotTop)/4,plotWidth,0);
  const baseline=move(structuredClone(bySeries('line_2')),plotLeft,zero,plotWidth,0);
  baseline.key='trend_band_baseline';
  delete baseline.series;
  nodes.splice(nodes.indexOf(bySeries('line_5'))+1,0,baseline);

  const reviewedMonths=[0,2,4,6,8,10,11];
  const monthTemplate=byField('period_label_1');
  for(let i=0;i<12;i++){
    const existingIndex=reviewedMonths.indexOf(i);
    const tick=existingIndex>=0?byField('period_label_'+(existingIndex+1)):structuredClone(monthTemplate);
    tick.trendPeriodIndex=i;
    align(move(tick,center(i)-20,236,40,16),'CENTER');
    if(existingIndex<0){
      tick.key='trend_band_month_'+(i+1);
      delete tick.field;
      nodes.push(tick);
    }
  }

  const total=align(move(bySeries('summary_value'),32,253,656,21),'END');
  const change=align(move(bySeries('summary_change'),342,269,346,12),'END');
  for(const node of [total,change])node.text.insets={left:0,right:0,top:0,bottom:0};
  move(byField('scale_note'),32,269,303,12);

  const takeawayBand=move(byKey('s05_slide_46'),32,282,656,88.5);
  takeawayBand.cornerRadiusPt=12;
  const takeawayBadge=move(byKey('s05_slide_47'),46,293,118.5,20.5);
  takeawayBadge.cornerRadiusPt=4.5;
  const heading=align(move(byKey('s05_slide_48'),46,293,118.5,20.5),'CENTER');
  heading.text.insets={left:0,right:0,top:0,bottom:0};
  heading.shapeProperties.shapeBackgroundFill={propertyState:'NOT_RENDERED'};
  heading.shapeProperties.outline={propertyState:'NOT_RENDERED'};
  for(let i=0;i<3;i++)move(bySeries('insight_'+(i+1)),46+i*214,322,200,43);
  const dividers=[247.5,461.5].map((x,index)=>{
    const divider=move(structuredClone(bySeries('line_1')),x,322,0,31.5);
    divider.key='trend_band_divider_'+(index+1);
    delete divider.series;
    divider.lineProperties.lineFill.solidFill.alpha=0.18;
    divider.lineProperties.weight.magnitude=0.65;
    return divider;
  });
  nodes.splice(nodes.indexOf(heading)+1,0,...dividers);
  move(byKey('s05_slide_49'),32,382,656,13);
  return {...slide,nodes,layoutVariant:'T-BAND'};
}

function csmApprovedV3Fail_(message) { throw new Error(message); }
function csmApprovedV3SeriesBinding_(binding, role, field) {
  var roleBinding = binding && binding.roles && binding.roles[role];
  var slideId = roleBinding && roleBinding.nativeSlideId;
  var result = slideId && binding.slides && binding.slides[slideId] && binding.slides[slideId].fields && binding.slides[slideId].fields[field];
  if (!result || result.renderer !== 'series' || !result.seriesTargets) {
    csmApprovedV3Fail_('the approved ' + role + '.' + field + ' native-series binding is incomplete.');
  }
  return result;
}

function csmApprovedV3CloneSeriesUpdates_(fieldBinding) {
  var updates = {};
  Object.keys(fieldBinding.seriesTargets || {}).forEach(function (key) {
    var target = fieldBinding.seriesTargets[key];
    if (!target.geometry) csmApprovedV3Fail_('the approved native-series target ' + key + ' has no captured geometry.');
    var geometry = JSON.parse(JSON.stringify(target.geometry));
    // Blank native point shapes are geometry-only targets. Leaving an empty
    // `text` member would incorrectly turn them into a text update.
    if (typeof geometry.text === 'string' && !geometry.text.trim()) delete geometry.text;
    updates[key] = geometry;
  });
  return updates;
}

function csmApprovedV3NumericSeries_(values, label) {
  if (!Array.isArray(values) || values.length < 2 || values.length > 12 || values.filter(function (value) { return typeof value === 'number' && isFinite(value); }).length < 2 || values.some(function (value) { return value !== null && (typeof value !== 'number' || !isFinite(value)); })) {
    csmApprovedV3Fail_(label + ' requires two to twelve monthly positions, at least two measured values, and explicit nulls for gaps.');
  }
  return values.slice();
}

function csmApprovedV3ChartY_(value, minimum, maximum, top, bottom) {
  if (!(maximum > minimum) || !(bottom > top)) csmApprovedV3Fail_('the approved chart geometry is invalid.');
  return Number((bottom - ((value - minimum) / (maximum - minimum)) * (bottom - top)).toFixed(3));
}

function csmApprovedV3SetPoint_(updates, key, x, y) {
  if (!updates[key]) csmApprovedV3Fail_('the approved chart is missing ' + key + '.');
  delete updates[key].remove;
  updates[key].leftPt = Number((x - updates[key].widthPt / 2).toFixed(3));
  updates[key].topPt = Number((y - updates[key].heightPt / 2).toFixed(3));
}

function csmApprovedV3SetLine_(updates, key, leftX, leftY, rightX, rightY) {
  if (!updates[key]) csmApprovedV3Fail_('the approved chart is missing ' + key + '.');
  delete updates[key].remove;
  // Use the approved native line itself, but choose its vertical transform
  // from the evidence series.  This preserves the accepted styling without
  // requiring an invented data pattern to match the source exemplar.
  var requestedRising = rightY < leftY;
  updates[key].leftPt = Number(Math.min(leftX, rightX).toFixed(3));
  updates[key].topPt = Number(Math.min(leftY, rightY).toFixed(3));
  updates[key].widthPt = Number(Math.abs(rightX - leftX).toFixed(3));
  updates[key].heightPt = Number(Math.abs(rightY - leftY).toFixed(3));
  updates[key].lineDirectionY = requestedRising ? -1 : 1;
}

function csmApprovedV3SetSeriesLabel_(updates, key, text, x, y, options) {
  if (!updates[key]) csmApprovedV3Fail_('the approved chart is missing ' + key + '.');
  delete updates[key].remove;
  updates[key].text = text;
  if (options && typeof options.fontSize === 'number') updates[key].fontSize = options.fontSize;
  if (typeof x === 'number') updates[key].leftPt = Number((x - updates[key].widthPt / 2).toFixed(3));
  if (typeof y === 'number') updates[key].topPt = Number((y - updates[key].heightPt - 3).toFixed(3));
}

// Plot data must stay within the source point band. The approved slides reuse
// line primitives for the legend and grid, so deriving a chart area from
// arbitrary line positions can send generated data into the legend or panel.
function csmApprovedV3NativePointBand_(updates, count, paddingPt) {
  var centers = [];
  for (var index = 1; index <= count; index += 1) {
    var point = updates['point_' + index];
    if (!point) csmApprovedV3Fail_('the approved chart must retain point_' + index + '.');
    centers.push(point.topPt + (point.heightPt / 2));
  }
  var top = Math.min.apply(null, centers) - paddingPt;
  var bottom = Math.max.apply(null, centers) + paddingPt;
  if (!(bottom > top)) csmApprovedV3Fail_('the approved chart has no usable native point band.');
  return { top: Number(top.toFixed(3)), bottom: Number(bottom.toFixed(3)) };
}

// The volume trend is a column chart, not a point chart. Its twelve native
// ROUND_RECTANGLE elements are intentionally different heights in the approved
// source, but they all share one chart baseline. Treating those rectangles as
// points moves their centres and leaves their source heights in place, which
// makes the bottoms drift apart in a customer render. Preserve their native
// widths, derive the common baseline from the reviewed source, and resize each
// bar from that baseline instead.
function csmApprovedV3NativeBarGeometry_(updates, count) {
  var bars = [];
  for (var index = 1; index <= count; index += 1) {
    var bar = updates['point_' + index];
    if (!bar || !isFinite(bar.leftPt) || !isFinite(bar.topPt) ||
        !isFinite(bar.widthPt) || !isFinite(bar.heightPt) ||
        bar.widthPt <= 0 || bar.heightPt <= 0) {
      csmApprovedV3Fail_('the approved volume chart is missing a usable native bar.');
    }
    bars.push(bar);
  }
  var bottoms = bars.map(function (bar) { return bar.topPt + bar.heightPt; }).sort(function (left, right) { return left - right; });
  var middle = Math.floor(bottoms.length / 2);
  var baseline = bottoms.length % 2 ? bottoms[middle] : (bottoms[middle - 1] + bottoms[middle]) / 2;
  var top = Math.min.apply(null, bars.map(function (bar) { return bar.topPt; })) - 4;
  if (!(baseline > top + 2)) csmApprovedV3Fail_('the approved volume chart has no usable bar height.');
  return { top: Number(top.toFixed(3)), baseline: Number(baseline.toFixed(3)), minimumHeightPt: 2 };
}

function csmApprovedV3SetBar_(updates, key, centerX, top, baseline, minimumHeightPt) {
  if (!updates[key]) csmApprovedV3Fail_('the approved volume chart is missing ' + key + '.');
  delete updates[key].remove;
  var bar = updates[key];
  var height = Math.max(minimumHeightPt, baseline - top);
  bar.leftPt = Number((centerX - bar.widthPt / 2).toFixed(3));
  bar.topPt = Number(top.toFixed(3));
  bar.heightPt = Number(height.toFixed(3));
}

function csmApprovedV3Format_(value, suffix, decimals, locale) {
  if(locale)return formatDeckNumber(value,locale,{maximumFractionDigits:decimals??1,useGrouping:false})+(suffix||'');
  var formatted = Number(value).toFixed(typeof decimals === 'number' ? decimals : 1);
  return formatted.replace(/\.0$/, '') + (suffix || '');
}

// Preserve the exact reviewed percentile and comparison definition.
function csmApprovedV3CustomerFacingBenchmarkText_(value) {
  return value;
}

function csmApprovedV3CompactPeriod_(period) {
  var text = String(period), iso = /^(\d{4})-(\d{2})(?:-\d{2})?$/.exec(text);
  if (iso) return iso[2] + '/' + iso[1].slice(2);
  var named = /^([A-Za-zÀ-ÿ]+)\s+(\d{4})$/.exec(text);
  return named ? named[1].slice(0,3) + '/' + named[2].slice(2) : text;
}

function csmApprovedV3BuildVolumeSeries_(fieldBinding, source, locale) {
  var updates = csmApprovedV3CloneSeriesUpdates_(fieldBinding);
  source = source || {};
  var contract = typeof CSMNativeContract !== 'undefined' ? CSMNativeContract : require('../../../plugins/csm-copilot-beta/mcp/approved-native-contract.js');
  var issue = contract.trendIssue(source, 'volume');
  if (issue) csmApprovedV3Fail_(issue);
  var values = csmApprovedV3NumericSeries_(contract.normalizedTrendValues(source), 'selected metric trend');
  var periods = source.periods;
  if (!Array.isArray(periods) || periods.length !== values.length) csmApprovedV3Fail_('volume trend periods must match its values.');
  var points = values.map(function (_value, index) { return updates['point_' + (index + 1)]; });
  if (points.some(function (point) { return !point; })) csmApprovedV3Fail_('the approved volume chart must retain twelve native points.');
  var xValues = points.map(function (point) { return point.leftPt + point.widthPt / 2; });
  var minimumLabelInterval=Math.min.apply(null,xValues.slice(1).map(function (x,index) {return x-xValues[index];}));
  var geometry = csmApprovedV3NativeBarGeometry_(updates, values.length);
  var top = geometry.top;
  var bottom = geometry.baseline - geometry.minimumHeightPt;
  var measured = values.filter(function (value) { return value !== null; });
  var minimum = 0;
  var priorValues = source.priorYear ? contract.normalizedTrendValues(source.priorYear) : [];
  var maximum = source.metricDefinition && source.metricDefinition.valueType==='percentage' ? 100 : Math.max.apply(null, measured.concat(priorValues.filter(function (v) { return v !== null; }))) * 1.1 || 1;
  if (measured.some(function (value) { return value < 0; })) csmApprovedV3Fail_('ticket volume cannot be negative.');
  Object.keys(updates).forEach(function (key) { if (/^(point_|value_|summary_|insight_)/.test(key) || /^line_/.test(key) && Number(key.slice(5)) >= 6) updates[key].remove = true; });
  // line_1 is the approved prior-year legend marker, not a grid line.
  if(!source.priorYear) updates.line_1.remove=true;
  var yValues = values.map(function (value) { return value === null ? null : csmApprovedV3ChartY_(value, minimum, maximum, top, bottom); });
  var priorY = priorValues.map(function (value) { return value === null ? null : csmApprovedV3ChartY_(value, minimum, maximum, top, bottom); });
  values.forEach(function (value, index) {
    if (value === null) return;
    csmApprovedV3SetBar_(updates, 'point_' + (index + 1), xValues[index], yValues[index], geometry.baseline, geometry.minimumHeightPt);
    var definition=source.metricDefinition;
    var countLabel = definition && definition.valueType!=='count' ? csmApprovedV3Format_(value,definition.valueType==='percentage'?'%':'h',1,locale) : value >= 1000 ? csmApprovedV3Format_(value / 1000, 'k', 1,locale) : String(value);
    // Keep the native font. The count label needs slightly more room than
    // the sample's three characters, but must stay within one bar interval.
    var label=updates['value_'+(index+1)];
    if(isFinite(minimumLabelInterval) && minimumLabelInterval>label.widthPt+1) label.widthPt=Number((minimumLabelInterval-1).toFixed(3));
    csmApprovedV3SetSeriesLabel_(updates, 'value_' + (index + 1), countLabel, xValues[index], yValues[index]);
    // Reserve enough clear space for the value label where the comparison
    // crosses its bar. Only adjacent line segments can reach this label.
    if (priorY[index] != null) {
      var lineBand = [priorY[index]];
      [index - 1, index + 1].forEach(function (neighbor) {
        if (priorY[neighbor] == null) return;
        var fraction = (label.widthPt / 2) / Math.abs(xValues[neighbor] - xValues[index]);
        lineBand.push(priorY[index] + (priorY[neighbor] - priorY[index]) * fraction);
      });
      var lineTop = Math.min.apply(null, lineBand), lineBottom = Math.max.apply(null, lineBand);
      if (lineTop < label.topPt + label.heightPt + 2 && lineBottom > label.topPt - 2) {
        var inside = Math.max(yValues[index], lineBottom) + 3;
        label.topPt = Number((index !== values.length - 1 && inside + label.heightPt < geometry.baseline ?
          inside : lineTop - label.heightPt - 3).toFixed(3));
      }
    }
  });
  // Only actual aligned prior-year observations may populate the comparison
  // line. Gaps remain gaps; current values are never substituted.
  priorValues.forEach(function (value, index) {
    if (index > 0 && value !== null && priorValues[index - 1] !== null) {
      csmApprovedV3SetLine_(updates, 'line_' + (index + 5), xValues[index - 1], priorY[index - 1], xValues[index], priorY[index]);
    }
  });
  if (source.summaryValue) csmApprovedV3SetSeriesLabel_(updates, 'summary_value', source.summaryValue);
  if (source.summaryChange) csmApprovedV3SetSeriesLabel_(updates, 'summary_change', source.summaryChange);
  (source.insights || []).forEach(function (text, index) { csmApprovedV3SetSeriesLabel_(updates, 'insight_' + (index + 1), csmApprovedV3CustomerFacingBenchmarkText_(text)); });
  return { updates: updates };
}

function csmApprovedV3BuildMetricSeries_(fieldBinding, metric, locale) {
  var updates = csmApprovedV3CloneSeriesUpdates_(fieldBinding);
  var values = csmApprovedV3NumericSeries_(metric.values, metric.name);
  var points = values.map(function (_value, index) { return updates['point_' + (index + 1)]; });
  if (points.some(function (point) { return !point; })) csmApprovedV3Fail_('the approved ' + metric.name + ' chart must retain twelve native points.');
  var xValues = points.map(function (point) { return point.leftPt + point.widthPt / 2; });
  var sourcePoints = points.map(function (point) { return point.topPt + point.heightPt / 2; });
  var top = Math.min.apply(null, sourcePoints) - 10;
  var bottom = Math.max.apply(null, sourcePoints) + 10;
  if (!Array.isArray(metric.periods) || metric.periods.length !== values.length) csmApprovedV3Fail_('metric periods must match values.');
  var all = values.concat([metric.average, metric.topPerformer]).filter(function (value) { return typeof value === 'number' && isFinite(value); });
  var minimum = Math.min.apply(null, all) - metric.pad;
  var maximum = Math.max.apply(null, all) + metric.pad;
  Object.keys(updates).forEach(function (key) { if (/^(point_|period_|insight_|average_label|top_performer_label|start_value|end_value)/.test(key) || /^line_/.test(key) && (Number(key.slice(5)) >= metric.dynamicLineOffset+1 || [metric.averageLine,metric.topLine].indexOf(Number(key.slice(5))) !== -1)) updates[key].remove = true; });
  var yValues = values.map(function (value) { return value === null ? null : csmApprovedV3ChartY_(value, minimum, maximum, top, bottom); });
  values.forEach(function (_value, index) {
    if (_value === null) return;
    csmApprovedV3SetPoint_(updates, 'point_' + (index + 1), xValues[index], yValues[index]);
    if (index > 0 && values[index-1] !== null) csmApprovedV3SetLine_(updates, 'line_' + (index + metric.dynamicLineOffset), xValues[index - 1], yValues[index - 1], xValues[index], yValues[index]);
  });
  var left = xValues[0]; var right = xValues[xValues.length - 1];
  var averageY = typeof metric.average === 'number' && isFinite(metric.average) ? csmApprovedV3ChartY_(metric.average, minimum, maximum, top, bottom) : null;
  var topY = typeof metric.topPerformer === 'number' && isFinite(metric.topPerformer) ? csmApprovedV3ChartY_(metric.topPerformer, minimum, maximum, top, bottom) : null;
  if (averageY !== null) csmApprovedV3SetLine_(updates, 'line_' + metric.averageLine, left, averageY, right, averageY);
  if (topY !== null) csmApprovedV3SetLine_(updates, 'line_' + metric.topLine, left, topY, right, topY);
  // Preserve each approved native label's horizontal anchor. Recentering it
  // on the final data point made the label extend into the commentary panel.
  if (averageY !== null) csmApprovedV3SetSeriesLabel_(updates, 'average_label', (metric.referenceLabel || 'Reference') + ' ' + csmApprovedV3Format_(metric.average, metric.suffix,1,locale), null, averageY);
  if (topY !== null) csmApprovedV3SetSeriesLabel_(updates, 'top_performer_label', (metric.currentLabel || 'Current') + ' ' + csmApprovedV3Format_(metric.topPerformer, metric.suffix,1,locale), null, topY);
  if (values[0] !== null) csmApprovedV3SetSeriesLabel_(updates, 'start_value', metric.periods[0] + ' ' + csmApprovedV3Format_(values[0], metric.suffix,1,locale), xValues[0], yValues[0]);
  if (values[values.length-1] !== null) csmApprovedV3SetSeriesLabel_(updates, 'end_value', metric.periods[metric.periods.length - 1] + ' ' + csmApprovedV3Format_(values[values.length - 1], metric.suffix,1,locale), xValues[values.length - 1], yValues[yValues.length - 1]);
  var labelIndexes = values.length === 12 ? [0, 2, 4, 6, 8, 10, 11] : Array.from({ length: Math.min(values.length,7) }, function (_v,i) { return Math.round(i*(values.length-1)/(Math.min(values.length,7)-1)); });
  labelIndexes.forEach(function (valueIndex, labelIndex) {
    var period = metric.periods[valueIndex];
    csmApprovedV3SetSeriesLabel_(updates, 'period_' + (labelIndex + 1), period, null, null,
      period === 'May' ? { fontSize: 6 } : null);
  });
  (metric.insights || []).forEach(function (text, index) { csmApprovedV3SetSeriesLabel_(updates, 'insight_' + (index + 1), csmApprovedV3CustomerFacingBenchmarkText_(text)); });
  return { updates: updates };
}

function csmApprovedV3BuildTrendSeries_(binding, source, {locale}={}) {
  source = source || {};
  const spanish=locale&&deckLanguage(locale)==='es';
  const reference=spanish?'Referencia':'Reference',comparison=spanish?'Comparación':'Comparison';
  var contract = typeof CSMNativeContract !== 'undefined' ? CSMNativeContract : require('../../../plugins/csm-copilot-beta/mcp/approved-native-contract.js');
  ['frt','csat'].forEach(function (metric) { var issue = source[metric] && contract.trendIssue(source[metric], metric); if (issue) csmApprovedV3Fail_(issue); });
  return {
    volume_trend_series: source.primary || source.volume ? csmApprovedV3BuildVolumeSeries_(csmApprovedV3SeriesBinding_(binding, 'volume_trend', 'volume_trend_series'), source.primary || source.volume,locale) : null,
    frt_series: source.frt ? csmApprovedV3BuildMetricSeries_(csmApprovedV3SeriesBinding_(binding, 'speed_quality_trend', 'frt_series'), {
      name: 'first reply time', values: source.frt.values,
      periods: source.frt.periods, average: source.frt.average, topPerformer: source.frt.topPerformer,
      suffix: 'h', referenceLabel: source.frt.referenceLabel || reference, currentLabel: source.frt.topPerformerLabel || comparison, pad: 1.5, dynamicLineOffset: 6, averageLine: 5, topLine: 6,
      insights: source.frt.insights || []
    },locale) : null,
    csat_series: source.csat ? csmApprovedV3BuildMetricSeries_(csmApprovedV3SeriesBinding_(binding, 'speed_quality_trend', 'csat_series'), {
      name: 'CSAT', values: source.csat.values,
      periods: source.csat.periods, average: source.csat.average, topPerformer: source.csat.topPerformer,
      suffix: '%', referenceLabel: source.csat.referenceLabel || reference, currentLabel: source.csat.topPerformerLabel || comparison, pad: 1.0, dynamicLineOffset: 2, averageLine: 1, topLine: 2, insights: source.csat.insights || []
    },locale) : null
  };
}


export { csmApprovedV3BuildTrendSeries_ as buildNativeTrendUpdates };
