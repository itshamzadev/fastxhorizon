/**
 * Renders a catalog template (plus an optional admin override) to subject,
 * HTML and plain text. Overrides are plain text with whitelisted
 * {{placeholders}}; they are escaped like every other value, so an override
 * can never inject markup or code.
 */
const { getTemplate } = require('./templates/catalog');
const { renderHtml, renderText } = require('./templates/layout');

class TemplateError extends Error {
  constructor(message, code = 'template_error') { super(message); this.code = code; this.status = 400; }
}

const LINE_BREAKS = new RegExp('[\r\n' + String.fromCharCode(0x2028, 0x2029) + ']+', 'g');
const headerSafe = (value) => String(value ?? '').replace(LINE_BREAKS, ' ').replace(/\s{2,}/g, ' ').trim();

function missingVars(template, vars) {
  return (template.requiredVars || []).filter((key) => {
    const value = vars?.[key];
    return value === undefined || value === null || (typeof value === 'string' && !value.trim()) || (Array.isArray(value) && !value.length && key !== 'items');
  });
}

/** Replaces {{name}} for whitelisted names only; unknown placeholders are left out. */
function fillPlaceholders(text, template, vars) {
  const allowed = new Set(template.placeholders || []);
  return String(text || '').replace(/\{\{\s*([a-zA-Z][a-zA-Z0-9]*)\s*\}\}/g, (match, name) => (allowed.has(name) && vars[name] !== undefined && vars[name] !== null ? String(vars[name]) : ''));
}

/** Validates an admin override before it is saved. */
function validateOverride(template, { subject = '', intro = '' }) {
  const problems = [];
  if (subject && headerSafe(subject).length < 3) problems.push('Subject must be at least 3 characters.');
  if (/[<>]/.test(subject) || /[<>]/.test(intro)) problems.push('Use plain text only (no < or >).');
  const used = `${subject} ${intro}`.match(/\{\{\s*([a-zA-Z0-9]+)\s*\}\}/g) || [];
  const allowed = new Set(template.placeholders || []);
  const unknown = used.map((item) => item.replace(/[{}\s]/g, '')).filter((name) => !allowed.has(name));
  if (unknown.length) problems.push(`Unknown placeholder(s): ${[...new Set(unknown)].join(', ')}. Allowed: ${[...allowed].join(', ') || 'none'}.`);
  return problems;
}

function render(templateId, vars = {}, { override = null, footer = {} } = {}) {
  const template = getTemplate(templateId);
  if (!template) throw new TemplateError(`Unknown template ${templateId}.`, 'unknown_template');
  const missing = missingVars(template, vars);
  if (missing.length) throw new TemplateError(`Missing template variables: ${missing.join(', ')}.`, 'missing_vars');
  const built = template.build(vars);
  let blocks = built.blocks.filter(Boolean);
  let subject = built.subject;
  if (override && override.active !== false) {
    if (override.subject) subject = fillPlaceholders(override.subject, template, vars) || subject;
    if (override.intro) {
      const intro = { type: 'paragraph', text: fillPlaceholders(override.intro, template, vars) };
      const index = blocks.findIndex((block) => block.intro);
      if (index >= 0) blocks = blocks.map((block, i) => (i === index ? intro : block));
      else {
        const heading = blocks.findIndex((block) => block.type === 'heading');
        blocks.splice(heading >= 0 ? heading + 1 : 0, 0, intro);
      }
    }
  }
  subject = headerSafe(subject).slice(0, 200);
  const footerOptions = { kind: template.footerKind, ...footer };
  return {
    subject,
    html: renderHtml({ subject, preheader: headerSafe(built.preheader), blocks, footer: footerOptions }),
    text: renderText({ blocks, footer: footerOptions }),
    template,
  };
}

module.exports = { render, missingVars, validateOverride, fillPlaceholders, headerSafe, TemplateError };
