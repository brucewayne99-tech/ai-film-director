// Visual Director pipeline step that runs after the spec exists and before anything is generated:
// contract (what must be right) → compile with the identity anchor → validate → autofix what the Studio can fix →
// validate again. Pure and free: no model is called. The result says plainly what was checked, fixed, or still
// needs the owner.
import { buildContract } from './contract.js';
import { compileSpec } from './compiler.js';
import { validate, autofix } from './validator.js';

// Safety net: every trait the owner wrote must still be in the prompt after an automatic fix.
export const ownerMissing = (contract, prompt) => contract.items.filter((it) => it.source === 'owner' && it.severity === 'critical')
  .filter((it) => !validate({ contract: { ...contract, items: [it] }, compiled: { prompt }, request: contract.request }).checks.every((c) => c.code !== 'missing'))
  .map((it) => it.attribute);

export function directVisual(request, spec, model, { rules = [], variants = {}, qwenOptions = null, seed = '', compileOpts = {}, approvedProfiles, allowTerms = [] } = {}) {
  const contract = buildContract(request, spec, { rules, seed, approvedProfiles });
  const opts = { ...compileOpts, contract, variants, qwenOptions };
  let compiled = compileSpec(spec, model, opts);
  const first = validate({ contract, compiled, spec, rules, request, allowTerms });
  let report = first, fixes = [], outSpec = spec, skipped = null;
  if (first.status === 'blocked' && first.checks.some((c) => c.severity === 'critical' && c.fixable)) {
    const fx = autofix(spec, first);
    if (fx.fixes.length) {
      const fixedCompiled = compileSpec(fx.spec, model, opts);
      const lost = ownerMissing(contract, fixedCompiled.prompt).filter((a) => !ownerMissing(contract, compiled.prompt).includes(a));
      if (lost.length) {
        // The fix would have removed something the owner asked for: undo it and keep the original prompt.
        skipped = { attributes: lost, message: `An automatic fix was skipped because it would have removed what you asked for (${lost.join(', ')}).` };
      } else {
        outSpec = fx.spec; fixes = fx.fixes; compiled = fixedCompiled;
        report = validate({ contract, compiled, spec: outSpec, rules, request, allowTerms });
      }
    }
  }
  const status = report.status === 'pass' ? (fixes.length || first.status === 'blocked' ? 'fixed' : 'pass') : 'blocked';
  return {
    spec: outSpec, contract, compiled,
    validation: { ...report, status, fixes, fix_skipped: skipped, allow_terms: allowTerms, before: { critical: first.critical, warnings: first.warnings, checks: first.checks } },
  };
}

// Targeted repair after a Critical failure: only the failed attributes move to a stronger phrasebook wording (and
// stay first in the prompt); every other word is kept. When an attribute is already at its strongest wording the
// repair says so instead of pretending, and suggests trying another model for this kind of subject.
export const MAX_VARIANT = 1;
export function repairVariants(variants = {}, attributes = []) {
  const next = { ...variants }, exhausted = [];
  for (const a of attributes) {
    if ((next[a] || 0) >= MAX_VARIANT) exhausted.push(a);
    else next[a] = (next[a] || 0) + 1;
  }
  return { variants: next, exhausted };
}

const sentences = (t) => String(t || '').split(/(?<=[.!?])\s+/).map((x) => x.trim()).filter(Boolean);
export function diffPrompts(before, after) {
  const a = sentences(before), b = sentences(after);
  return { removed: a.filter((x) => !b.includes(x)), added: b.filter((x) => !a.includes(x)), unchanged: b.filter((x) => a.includes(x)).length };
}

export function repair(request, spec, model, { failed = [], variants = {}, rules = [], qwenOptions = null, approvedProfiles, allowTerms = [] } = {}) {
  const before = directVisual(request, spec, model, { rules, variants, qwenOptions, seed: request, approvedProfiles, allowTerms });
  const plan = repairVariants(variants, failed);
  const after = directVisual(request, spec, model, { rules, variants: plan.variants, qwenOptions, seed: request, approvedProfiles, allowTerms });
  return { ...after, variants: plan.variants, exhausted: plan.exhausted, diff: diffPrompts(before.compiled.prompt, after.compiled.prompt) };
}
